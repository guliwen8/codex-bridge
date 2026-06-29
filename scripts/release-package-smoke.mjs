import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const platform = normalizePlatform(process.env.CODEXBRIDGE_SMOKE_PLATFORM || process.platform);
const releaseVersion = process.env.CODEXBRIDGE_RELEASE_VERSION || "";

await runProcessOrThrow({
  title: "打包应用",
  command: process.execPath,
  args: [packageScript(platform)],
  env: {
    ...process.env,
    ...(releaseVersion ? { CODEXBRIDGE_RELEASE_VERSION: releaseVersion } : {}),
  },
});

await runProcessOrThrow({
  title: "运行 release:smoke",
  command: process.execPath,
  args: [path.join(repoRoot, "scripts", "release-smoke-checklist.mjs")],
  env: {
    ...process.env,
    CODEXBRIDGE_SMOKE_PLATFORM: platform,
  },
});

console.log("release package + smoke passed.");

function normalizePlatform(value) {
  if (value === "darwin" || value === "win32") {
    return value;
  }
  throw new Error(`当前脚本只支持 darwin / win32，收到：${value}`);
}

function packageScript(platform) {
  const script = platform === "darwin"
    ? path.join(repoRoot, "scripts", "package-macos.mjs")
    : path.join(repoRoot, "scripts", "package-windows.mjs");
  assert.ok(fs.existsSync(script), `missing package script: ${script}`);
  return script;
}

function runProcessOrThrow({ title, command, args, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      env,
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
      reject(new Error(`${title} 启动失败：${error.message}\n${output}`));
    });
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${title} 失败（exit ${code}）：\n${output}`));
    });
  });
}

