import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const releaseDir = path.join(repoRoot, "release");
const targetPlatform = normalizePlatform(process.env.CODEXBRIDGE_SMOKE_PLATFORM || process.platform);
const stamp = new Date()
  .toISOString()
  .replaceAll(":", "")
  .replaceAll(".", "")
  .replace("T", "-")
  .replace("Z", "");
const reportPath = path.join(releaseDir, `release-smoke-checklist-${targetPlatform}-${stamp}.md`);

fs.mkdirSync(releaseDir, { recursive: true });

const automatedSteps = [
  {
    id: "packaged-smoke",
    title: "运行现有打包产物 smoke",
    command: packagedSmokeCommand(targetPlatform),
  },
];

const results = [];

for (const step of automatedSteps) {
  const result = await runStep(step);
  results.push(result);
  console.log(`${result.ok ? "PASS" : "FAIL"} ${step.title}`);
  if (!result.ok) {
    break;
  }
}

const report = renderReport({
  targetPlatform,
  results,
  manualChecklist: manualChecklist(targetPlatform),
});
fs.writeFileSync(reportPath, report, "utf8");

const failed = results.find((item) => !item.ok);
if (failed) {
  console.error(`\n打包 smoke checklist 失败，报告已写入：${reportPath}`);
  console.error(failed.output.trim() || failed.error || "unknown error");
  process.exit(1);
}

console.log(`\n打包 smoke checklist 已完成，报告已写入：${reportPath}`);

function normalizePlatform(value) {
  if (value === "darwin" || value === "win32") {
    return value;
  }
  throw new Error(`当前脚本只支持 darwin / win32，收到：${value}`);
}

function packagedSmokeCommand(platform) {
  const script = platform === "darwin"
    ? path.join(repoRoot, "scripts", "smoke-packaged-macos.mjs")
    : path.join(repoRoot, "scripts", "smoke-packaged-windows.mjs");
  assert.ok(fs.existsSync(script), `missing packaged smoke script: ${script}`);
  return {
    command: process.execPath,
    args: [script],
  };
}

function runStep(step) {
  return new Promise((resolve) => {
    const child = spawn(step.command.command, step.command.args, {
      cwd: repoRoot,
      env: process.env,
      windowsHide: true,
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      resolve({
        id: step.id,
        ok: false,
        output,
        error: String(error?.message || error || "spawn failed"),
      });
    });
    child.on("exit", (code) => {
      resolve({
        id: step.id,
        ok: code === 0,
        output,
        error: code === 0 ? "" : `exit code ${code}`,
      });
    });
  });
}

function manualChecklist(platform) {
  const common = [
    "打开打包后的应用，确认主窗口能正常显示，左侧导航与顶部状态正常渲染。",
    "点击“检查更新”，确认更新来源、目标安装包、最近状态都会留在界面上，不只是弹窗。",
    "在“配置变更与回滚”里点击“导出配置快照”，确认 `snapshots` 目录里出现新的快照文件。",
    "对某个快照点击“查看详情”，确认模型 / 选项 / 自定义模型的差异预览能正常显示。",
    "勾选仅恢复“模型”区块执行一次恢复，确认模型栏顺序恢复，但桌面选项与自定义模型不被误覆盖。",
    "到“日志”页执行“导出诊断快照”，确认 `logs` 目录中生成新的诊断文件。",
    "运行一次“恢复 Codex 配置”或“恢复 Claude Code 备份”，确认回滚提示与备份线索仍然可用。",
  ];
  if (platform === "darwin") {
    return [
      ...common,
      "如果当前确实有新版本可用，执行一次应用内更新，确认 `logs/update.log` 有记录，应用退出后能重新启动。",
      "如更新失败，确认“更新状态”面板会保留失败原因，并且 `updates` 目录里不会留下损坏的半成品包。",
    ];
  }
  return [
    ...common,
    "在 Windows 打包版中执行一次应用内更新，确认 PowerShell 更新脚本与下载包会出现在 `updates` 目录中。",
    "如更新失败，确认界面仍可打开，且“打开更新目录”后能看到便于排障的脚本与日志。",
  ];
}

function renderReport({ targetPlatform, results, manualChecklist }) {
  const automated = results.map((item) => {
    const status = item.ok ? "PASS" : "FAIL";
    const details = item.output.trim()
      ? `\n\n\`\`\`\n${item.output.trim()}\n\`\`\`\n`
      : "";
    return `## ${status} ${item.id}\n${details}`;
  }).join("\n");

  return `# 打包产物 smoke checklist\n
平台：\`${targetPlatform}\`\n
生成时间：\`${new Date().toISOString()}\`\n
## 自动化结果\n
${automated || "暂无自动化结果。"}\n
## 人工验收清单\n
${manualChecklist.map((item, index) => `${index + 1}. ${item}`).join("\n")}
`;
}
