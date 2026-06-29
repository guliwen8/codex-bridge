const { app, BrowserWindow, Menu, Tray, clipboard, dialog, ipcMain, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const {
  legacyPortableDataCandidates,
  migrateLegacyPortableData,
  resolveDataRootDir,
} = require("./data-dir.cjs");

if (shouldDisableChromiumSandbox()) {
  app.commandLine.appendSwitch("no-sandbox");
  app.commandLine.appendSwitch("disable-gpu-sandbox");
}

const appRootDir = path.resolve(__dirname, "..");
const appIconPath = path.join(__dirname, "assets", "codexbridge-icon.png");
const trayIconPath = process.platform === "win32"
  ? path.join(__dirname, "assets", "codexbridge-icon.ico")
  : appIconPath;
const dataRootDir = resolveDataRootDir({
  appRootDir,
  env: process.env,
  execPath: process.execPath,
  isPackaged: app.isPackaged,
  platform: process.platform,
});
const legacyDataMigration = app.isPackaged && !process.env.CODEXBRIDGE_DATA_DIR
  ? migrateLegacyPortableData({
      targetDir: dataRootDir,
      legacyDirs: legacyPortableDataCandidates({
        execPath: process.execPath,
        targetDir: dataRootDir,
      }),
    })
  : { copiedFiles: 0, skippedFiles: 0, sourceDirs: [], messages: [] };
const runtimeLogPath = path.join(dataRootDir, "logs", "desktop-runtime.log");
const usageEventsPath = path.join(dataRootDir, "logs", "usage.local.json");
let settingsPromise;
let updaterPromise;
let mainWindow;
let routerProcess = null;
let logLines = [];
let smokeErrors = [];
let usageStore = null;
let lastHealth = null;
let lastUpdateStatus = null;
let lastConfigChange = null;
let tray = null;
let isQuitting = false;

function shouldDisableChromiumSandbox() {
  if (process.env.CODEXBRIDGE_CHROMIUM_SANDBOX === "0") {
    return true;
  }
  if (process.env.CODEXBRIDGE_NO_SANDBOX === "1") {
    return true;
  }
  return false;
}

for (const message of legacyDataMigration.messages) {
  appendRuntimeLog(message);
}

import("./usage.mjs")
  .then(({ createUsageStore }) => {
    usageStore = createUsageStore({ initialEvents: readUsageEvents() });
    if (mainWindow && !mainWindow.isDestroyed()) {
      broadcastState().catch((error) => appendRuntimeLog(formatError("usageBroadcast", error)));
    }
  })
  .catch((error) => {
    appendRuntimeLog(formatError("usageStore", error));
  });

if (process.env.CODEXBRIDGE_DESKTOP_SMOKE === "1") {
  app.disableHardwareAcceleration();
}

process.on("uncaughtException", (error) => {
  const message = formatError("uncaughtException", error);
  appendRuntimeLog(message);
  try {
    dialog.showErrorBox("CodexBridge crashed", message);
  } catch {
    // The app may not be ready enough to show a dialog.
  }
  app.exit(1);
});

process.on("unhandledRejection", (reason) => {
  const message = formatError("unhandledRejection", reason);
  appendRuntimeLog(message);
  if (process.env.CODEXBRIDGE_DESKTOP_SMOKE === "1") {
    console.error(message);
    app.exit(1);
  }
});

function loadSettings() {
  if (!settingsPromise) {
    settingsPromise = import("./settings.mjs");
  }
  return settingsPromise;
}

function loadUpdater() {
  if (!updaterPromise) {
    updaterPromise = import("./updater.mjs");
  }
  return updaterPromise;
}

async function loadRouterHealth() {
  return import("./router-health.mjs");
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 980,
    minHeight: 640,
    title: "CodexBridge",
    backgroundColor: "#f5f7f9",
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: !shouldDisableChromiumSandbox(),
    },
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    recordDesktopError(`Window failed to load ${validatedURL}: ${errorCode} ${errorDescription}`);
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    recordDesktopError(`Renderer process gone: ${details.reason} exitCode=${details.exitCode}`);
  });

  mainWindow.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    if (level >= 2) {
      recordDesktopError(`Renderer console error: ${message} (${sourceId}:${line})`);
    }
  });

  mainWindow.on("close", (event) => {
    if (isQuitting || process.env.CODEXBRIDGE_DESKTOP_SMOKE === "1") {
      return;
    }
    event.preventDefault();
    mainWindow.hide();
  });

  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
}

app.whenReady().then(() => {
  if (process.platform === "win32") {
    app.setAppUserModelId("com.codexbridge.app");
  }
  if (process.env.CODEXBRIDGE_DESKTOP_SMOKE !== "1") {
    createTray();
  }
  createWindow();
  if (process.env.CODEXBRIDGE_DESKTOP_SMOKE === "1") {
    const timeout = setTimeout(() => {
      console.error("Desktop smoke test timed out.");
      app.exit(1);
    }, 15000);
    mainWindow.webContents.once("did-finish-load", () => {
      clearTimeout(timeout);
      runDesktopSmokeChecks();
    });
  }
});

app.on("before-quit", () => {
  isQuitting = true;
  stopRouter({ silent: true });
});

app.on("window-all-closed", () => {
  // Keep CodexBridge alive in the tray after the main window is closed.
});

app.on("activate", () => {
  showMainWindow();
});

function createTray() {
  if (tray) {
    return tray;
  }
  tray = new Tray(trayIconPath);
  tray.setToolTip("CodexBridge");
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: "打开 CodexBridge",
      click: () => showMainWindow(),
    },
    {
      type: "separator",
    },
    {
      label: "退出 CodexBridge",
      click: () => {
        isQuitting = true;
        stopRouter({ silent: true });
        app.quit();
      },
    },
  ]));
  tray.on("click", () => showMainWindow());
  return tray;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  mainWindow.show();
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}

ipcMain.handle("state:get", async () => {
  const settings = await loadSettings();
  const config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  const diagnostics = settings.routerConfigDiagnostics(dataRootDir, config);
  return {
    rootDir: dataRootDir,
    appRootDir,
    appVersion: app.getVersion(),
    packaged: app.isPackaged,
    mode,
    routerRunning: Boolean(routerProcess),
    configExists: Boolean(config),
    models: config?.models || [],
    providers: settings.providerCatalog(dataRootDir),
    modelPresets: settings.modelCatalog(dataRootDir),
    selectedModelIds: settings.readSelection(dataRootDir, mode),
    maxModels: settings.CODEX_MODEL_SLOTS?.length || 5,
    modelSlots: settings.CODEX_MODEL_SLOTS || [],
    customModels: settings.readCustomModels(dataRootDir),
    imageGenerationOverrides: settings.readModelImageGenerationOverrides(dataRootDir),
    secretStatus: settings.secretStatus(dataRootDir),
    secretStorage: settings.secretStorageInfo(dataRootDir),
    desktopOptions: settings.loadDesktopOptions(dataRootDir),
    diagnostics,
    claudeDiagnostics: settings.claudeConfigDiagnostics(dataRootDir, config),
    chromiumSandboxEnabled: !shouldDisableChromiumSandbox(),
    updateStatus: currentUpdateStatus(),
    configChange: currentConfigChange(),
    configSnapshots: listConfigSnapshots(),
    lastHealth,
    usageEvents: usageStore?.events() || [],
    usageSummary: usageStore?.summary() || emptyUsageSummary(),
    legacyDataMigration,
    logs: logLines,
  };
});

ipcMain.handle("mode:select", async (_event, mode) => {
  const settings = await loadSettings();
  settings.saveSelection(dataRootDir, settings.defaultSelectedModelIds(mode), mode);
  settings.writeRouterConfigFromSelection(dataRootDir, mode);
  recordConfigChange({
    action: "select_mode",
    detail: `已切换到${mode === settings.MODE_HYBRID ? "混合模式" : "全部 API"}，模型草稿已按该模式重置。`,
    rollbackHint: "如果这不是你想要的组合，可以马上切回另一种模式，或重新调整模型栏后再保存。",
  });
  appendLog(`Selected ${mode === settings.MODE_HYBRID ? "Hybrid" : "All API"} mode.`);
  broadcastState();
  return getStatePayload(settings);
});

ipcMain.handle("secrets:save", async (_event, secrets) => {
  const settings = await loadSettings();
  const saved = settings.saveSecrets(dataRootDir, secrets);
  appendLog(`Saved API key settings: ${Object.keys(saved).join(", ") || "none"}.`);
  broadcastState();
  return settings.secretStatus(dataRootDir);
});

ipcMain.handle("secrets:migrate", async () => {
  const settings = await loadSettings();
  const before = settings.secretStorageInfo(dataRootDir);
  const secrets = settings.loadSecrets(dataRootDir);
  if (!before.migrationRecommended) {
    return {
      ok: true,
      migrated: false,
      info: before,
    };
  }
  settings.saveSecrets(dataRootDir, secrets);
  const after = settings.secretStorageInfo(dataRootDir);
  appendLog("Migrated local secrets to encrypted storage.");
  broadcastState();
  return {
    ok: true,
    migrated: true,
    info: after,
  };
});

ipcMain.handle("options:save", async (_event, options) => {
  const settings = await loadSettings();
  const previous = settings.loadDesktopOptions(dataRootDir);
  const saved = settings.saveDesktopOptions(dataRootDir, options || {});
  appendLog(
    saved.bypassSystemProxy
      ? "System proxy bypass enabled for Router process."
      : "System proxy bypass disabled for Router process.",
  );
  if (saved.claudeFileProxyMode !== previous.claudeFileProxyMode) {
    appendLog(
      saved.claudeFileProxyMode === "strict"
        ? "Claude file proxy mode set to strict."
        : "Claude file proxy mode set to compat.",
    );
  }
  recordConfigChange({
    action: "save_options",
    detail: `已保存桌面选项：代理绕过 ${saved.bypassSystemProxy ? "开启" : "关闭"}，Claude 文件代理 ${saved.claudeFileProxyMode}.`,
    rollbackHint: "如果效果不符合预期，可以把选项切回原值；这里只影响后续 Router / Claude 的行为，不会改写你的历史对话。",
  });
  broadcastState();
  return getStatePayload(settings);
});

ipcMain.handle("models:saveSelection", async (_event, selectedModelIds) => {
  const settings = await loadSettings();
  const config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  const saved = settings.saveSelection(dataRootDir, selectedModelIds, mode);
  settings.writeRouterConfigFromSelection(dataRootDir, mode);
  recordConfigChange({
    action: "save_selection",
    detail: `已保存 ${saved.length} 个模型到当前草稿，并已更新 Router 配置。`,
    rollbackHint: "如果模型栏顺序不对，可以继续拖动并再次保存；Codex / Claude 的客户端配置要在对应页面重新写入才会更新。",
  });
  appendLog(`Saved model selection: ${saved.join(", ")}.`);
  broadcastState();
  return getStatePayload(settings);
});

ipcMain.handle("models:saveImageInput", async (_event, payload) => {
  const settings = await loadSettings();
  const presetId = String(payload?.presetId || "");
  const saved = settings.saveModelImageInputOverride(dataRootDir, presetId, Boolean(payload?.imageInput));
  const config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  settings.writeRouterConfigFromSelection(dataRootDir, mode);
  const catalogResult = await runNodeScript([
    scriptPath("scripts/generate-catalog.js"),
    settings.catalogPath(dataRootDir),
  ]);
  if (!catalogResult.ok) {
    throw new Error(catalogResult.output || "Failed to generate model catalog.");
  }
  appendLog(
    `Updated image upload support: ${saved.presetId} ${saved.imageInput ? "enabled" : "disabled"}.`,
  );
  broadcastState();
  return getStatePayload(settings);
});

ipcMain.handle("models:saveImageGeneration", async (_event, payload) => {
  const settings = await loadSettings();
  const presetId = String(payload?.presetId || "");
  const saved = settings.saveModelImageGenerationOverride(
    dataRootDir,
    presetId,
    payload?.imageGeneration || {},
  );
  const config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  settings.writeRouterConfigFromSelection(dataRootDir, mode);
  appendLog(
    `Updated image generation provider: ${saved.presetId} -> ${saved.imageGeneration.mode}.`,
  );
  broadcastState();
  return getStatePayload(settings);
});

ipcMain.handle("customModel:save", async (_event, model) => {
  const settings = await loadSettings();
  const saved = settings.saveCustomModel(dataRootDir, model);
  appendLog(`Saved custom model: ${saved.displayName}.`);
  broadcastState();
  return saved;
});

ipcMain.handle("customModel:remove", async (_event, presetId) => {
  const settings = await loadSettings();
  settings.removeCustomModel(dataRootDir, presetId);
  appendLog(`Removed custom model: ${presetId}.`);
  broadcastState();
  return getStatePayload(settings);
});

ipcMain.handle("catalog:generate", async () => {
  const settings = await loadSettings();
  const config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  settings.writeRouterConfigFromSelection(dataRootDir, mode);
  const result = await runNodeScript([
    scriptPath("scripts/generate-catalog.js"),
    settings.catalogPath(dataRootDir),
  ]);
  appendLog(result.ok ? "Generated model-catalog.json." : `Catalog generation failed: ${result.output}`);
  return result;
});

ipcMain.handle("codex:apply", async () => {
  const settings = await loadSettings();
  let config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  config = settings.writeRouterConfigFromSelection(dataRootDir, mode);
  const result = settings.applyCodexConfig({
    rootDir: dataRootDir,
    mode,
    port: config?.port || 15722,
  });
  appendLog(`Applied Codex config: ${result.target}`);
  if (result.backup) {
    appendLog(`Backup created: ${result.backup}`);
  }
  recordConfigChange({
    action: "apply_codex",
    detail: `已写入 Codex 配置到 ${result.target}${result.backup ? "，并创建了备份" : ""}。`,
    backupPath: result.backup || result.currentBackup || "",
    rollbackHint: result.backup
      ? "如果 Codex 打开后效果不对，可以点击顶部“初始化 Codex 配置”恢复到写入前版本。"
      : "当前没有新的 Codex 备份；如需回退，请先确认现有配置目录里的备份文件。",
  });
  appendHistorySyncLog(result.historySync);
  return result;
});

ipcMain.handle("codex:initialize", async () => {
  const settings = await loadSettings();
  let config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  config = settings.writeRouterConfigFromSelection(dataRootDir, mode);
  const catalogResult = await runNodeScript([
    scriptPath("scripts/generate-catalog.js"),
    settings.catalogPath(dataRootDir),
  ]);
  if (!catalogResult.ok) {
    throw new Error(catalogResult.output || "Failed to generate model catalog.");
  }
  const codexResult = settings.applyCodexConfig({
    rootDir: dataRootDir,
    mode,
    port: config?.port || 15722,
  });
  appendLog(`Initialized Codex config: ${codexResult.target}`);
  if (codexResult.backup) {
    appendLog(`Backup created: ${codexResult.backup}`);
  }
  recordConfigChange({
    action: "initialize_codex",
    detail: `已初始化 Codex 配置：模型目录和 config.toml 已更新${codexResult.backup ? "，旧配置已备份" : ""}。`,
    backupPath: codexResult.backup || codexResult.currentBackup || "",
    rollbackHint: codexResult.backup
      ? "如果需要撤回，可以使用顶部“初始化 Codex 配置”旁边的恢复入口。"
      : "当前没有生成新的 Codex 备份，建议先检查配置目录里的历史备份。",
  });
  appendHistorySyncLog(codexResult.historySync);
  broadcastState();
  return {
    ok: true,
    catalog: catalogResult,
    codex: codexResult,
  };
});

ipcMain.handle("codex:restore", async () => {
  const settings = await loadSettings();
  const result = settings.restoreCodexConfig();
  appendLog(`Restored Codex config from backup: ${result.backup}`);
  if (result.currentBackup) {
    appendLog(`Current config backed up before restore: ${result.currentBackup}`);
  }
  recordConfigChange({
    action: "restore_codex",
    detail: `已从备份恢复 Codex 配置：${result.backup || "已恢复"}.`,
    backupPath: result.currentBackup || "",
    rollbackHint: result.currentBackup
      ? "本次恢复前的当前配置也已另存备份；如果恢复错了，可以再从配置目录里切回。"
      : "如果恢复后还要继续调整，重新写入 Codex 配置即可。",
  });
  broadcastState();
  return result;
});

ipcMain.handle("claude:apply", async () => {
  const settings = await loadSettings();
  let config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  config = settings.writeRouterConfigFromSelection(dataRootDir, mode);
  const result = settings.applyClaudeConfig({
    rootDir: dataRootDir,
    mode,
    port: config?.port || 15722,
  });
  appendLog(`Applied Claude Code config: ${result.target}`);
  if (result.backup) {
    appendLog(`Backup created: ${result.backup}`);
  }
  recordConfigChange({
    action: "apply_claude",
    detail: `已写入 Claude Code 配置到 ${result.target}${result.backup ? "，并创建了备份" : ""}。`,
    backupPath: result.backup || result.currentBackup || "",
    rollbackHint: result.backup
      ? "如果 Claude Code 打开后不符合预期，可以点击当前页的“恢复 Claude Code 备份”。"
      : "当前没有新的 Claude 备份；建议先确认 Claude 目录里的历史备份。",
  });
  broadcastState();
  return result;
});

ipcMain.handle("claude:initialize", async () => {
  const settings = await loadSettings();
  let config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  config = settings.writeRouterConfigFromSelection(dataRootDir, mode);
  const result = settings.applyClaudeConfig({
    rootDir: dataRootDir,
    mode,
    port: config?.port || 15722,
  });
  appendLog(`Initialized Claude Code config: ${result.target}`);
  if (result.backup) {
    appendLog(`Backup created: ${result.backup}`);
  }
  recordConfigChange({
    action: "initialize_claude",
    detail: `已初始化 Claude Code 配置${result.backup ? "，旧配置已备份" : ""}。`,
    backupPath: result.backup || result.currentBackup || "",
    rollbackHint: result.backup
      ? "如果需要撤回，可以在 Claude 页面点击“恢复 Claude Code 备份”。"
      : "当前没有新的 Claude 备份，建议先检查 Claude 目录里的历史备份。",
  });
  broadcastState();
  return {
    ok: true,
    claude: result,
  };
});

ipcMain.handle("claude:restore", async () => {
  const settings = await loadSettings();
  const result = settings.restoreClaudeConfig();
  appendLog(`Restored Claude Code config from backup: ${result.backup}`);
  if (result.currentBackup) {
    appendLog(`Current Claude Code config backed up before restore: ${result.currentBackup}`);
  }
  recordConfigChange({
    action: "restore_claude",
    detail: `已从备份恢复 Claude Code 配置：${result.backup || "已恢复"}.`,
    backupPath: result.currentBackup || "",
    rollbackHint: result.currentBackup
      ? "本次恢复前的当前配置也已另存备份；如果恢复错了，可以再从 Claude 目录里切回。"
      : "如果恢复后还要继续调整，重新写入 Claude 配置即可。",
  });
  broadcastState();
  return result;
});

ipcMain.handle("codex:recover-history", async () => {
  const settings = await loadSettings();
  const result = settings.recoverCodexHistoryAccess();
  appendLog(`Updated Codex history access: ${result.target}`);
  if (result.currentBackup) {
    appendLog(`Current CodexBridge config backed up before history access update: ${result.currentBackup}`);
  }
  appendHistorySyncLog(result.historySync);
  appendLog(result.nextStep);
  broadcastState();
  return result;
});

ipcMain.handle("router:start", async () => {
  if (routerProcess) {
    return { ok: true, message: "Router is already running." };
  }

  const settings = await loadSettings();
  const config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  appendDiagnosticsLog(settings.routerConfigDiagnostics(dataRootDir, config));
  const prepared = settings.prepareRouterStartConfig({
    rootDir: dataRootDir,
    mode,
  });
  appendLog(
    prepared.codex.unchanged
      ? `Codex config already current: ${prepared.codex.target}`
      : `Updated Codex config before Router start: ${prepared.codex.target}`,
  );
  if (prepared.codex.backup) {
    appendLog(`Backup created: ${prepared.codex.backup}`);
  }
  appendHistorySyncLog(prepared.codex.historySync);
  const catalogResult = await runNodeScript([
    scriptPath("scripts/generate-catalog.js"),
    settings.catalogPath(dataRootDir),
  ]);
  if (!catalogResult.ok) {
    throw new Error(catalogResult.output || "Failed to generate model catalog.");
  }
  const nodePath = nodeExecutable();
  routerProcess = spawn(nodePath, [scriptPath("src/server.js")], {
    cwd: appRootDir,
    env: runtimeEnv(settings),
    windowsHide: true,
  });

  appendLog(`Starting router with ${nodePath}.`);
  routerProcess.stdout.on("data", (chunk) => appendLog(chunk.toString("utf8").trimEnd()));
  routerProcess.stderr.on("data", (chunk) => appendLog(chunk.toString("utf8").trimEnd()));
  routerProcess.on("exit", (code) => {
    if (isQuitting) {
      routerProcess = null;
      return;
    }
    appendLog(`Router stopped with code ${code ?? "unknown"}.`);
    routerProcess = null;
    lastHealth = {
      ok: false,
      status: 0,
      models: [],
      message: `Router stopped with code ${code ?? "unknown"}.`,
      checkedAt: new Date().toISOString(),
    };
    broadcastState();
  });

  lastHealth = {
    ok: false,
    status: 0,
    models: [],
    message: "Router is starting; waiting for health check...",
    checkedAt: new Date().toISOString(),
    starting: true,
  };
  broadcastState();
  await refreshRouterHealth(prepared.config);
  broadcastState();
  return { ok: true, message: "Router started." };
});

ipcMain.handle("router:stop", async () => {
  stopRouter();
  appendLog("Router stop requested.");
  lastHealth = {
    ok: false,
    status: 0,
    models: [],
    message: "Router is stopped.",
    checkedAt: new Date().toISOString(),
  };
  broadcastState();
  return { ok: true };
});

ipcMain.handle("diagnostics:copy", async () => {
  const settings = await loadSettings();
  const config = settings.readRouterConfig(dataRootDir);
  const diagnostics = settings.supportDiagnostics(dataRootDir, {
    appVersion: app.getVersion(),
    routerRunning: Boolean(routerProcess),
    lastHealth,
    config,
    logs: logLines,
    chromiumSandboxEnabled: !shouldDisableChromiumSandbox(),
  });
  clipboard.writeText(diagnostics.text);
  appendLog("Copied sanitized diagnostics to clipboard.");
  broadcastState();
  return diagnostics.summary;
});

ipcMain.handle("diagnostics:export", async () => {
  const settings = await loadSettings();
  const config = settings.readRouterConfig(dataRootDir);
  const diagnostics = settings.supportDiagnostics(dataRootDir, {
    appVersion: app.getVersion(),
    routerRunning: Boolean(routerProcess),
    lastHealth,
    config,
    logs: logLines,
    chromiumSandboxEnabled: !shouldDisableChromiumSandbox(),
  });
  const targetDir = path.join(dataRootDir, "logs");
  fs.mkdirSync(targetDir, { recursive: true });
  const fileName = `diagnostics-${new Date().toISOString().replaceAll(":", "-")}.txt`;
  const filePath = path.join(targetDir, fileName);
  fs.writeFileSync(filePath, diagnostics.text, "utf8");
  appendLog(`Exported sanitized diagnostics snapshot: ${fileName}`);
  broadcastState();
  return {
    ...diagnostics.summary,
    path: filePath,
    fileName,
  };
});

ipcMain.handle("config:exportSnapshot", async () => {
  const settings = await loadSettings();
  const config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  const diagnostics = settings.routerConfigDiagnostics(dataRootDir, config);
  const snapshotsDir = path.join(dataRootDir, "snapshots");
  fs.mkdirSync(snapshotsDir, { recursive: true });
  const fileName = `config-snapshot-${new Date().toISOString().replaceAll(":", "-")}.json`;
  const filePath = path.join(snapshotsDir, fileName);
  const snapshot = {
    createdAt: new Date().toISOString(),
    appVersion: app.getVersion(),
    mode,
    rootDir: dataRootDir,
    desktopOptions: redactDesktopOptions(settings.loadDesktopOptions(dataRootDir)),
    selection: settings.readSelection(dataRootDir, mode),
    customModels: settings.readCustomModels(dataRootDir),
    imageInputOverrides: settings.readModelImageInputOverrides(dataRootDir),
    imageGenerationOverrides: settings.readModelImageGenerationOverrides(dataRootDir),
    secretStorage: settings.secretStorageInfo(dataRootDir),
    diagnostics,
    claudeDiagnostics: settings.claudeConfigDiagnostics(dataRootDir, config),
    configChange: currentConfigChange(),
    routerConfig: redactRouterConfig(config),
    files: {
      routerConfigPath: settings.routerConfigPath(dataRootDir),
      codexConfigPath: settings.codexConfigPath(),
      claudeConfigPath: settings.claudeConfigPath(),
      routerConfigExists: Boolean(config),
      codexConfigExists: fs.existsSync(settings.codexConfigPath()),
      claudeConfigExists: fs.existsSync(settings.claudeConfigPath()),
    },
  };
  fs.writeFileSync(filePath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  appendLog(`Exported configuration snapshot: ${fileName}`);
  broadcastState();
  return { ok: true, path: filePath, fileName };
});

ipcMain.handle("config:rollbackLast", async () => {
  const settings = await loadSettings();
  const change = currentConfigChange();
  if (!change.backupPath) {
    throw new Error("最近一次配置变更没有可直接回滚的备份。");
  }
  const target = rollbackTargetForChange(change.action, settings);
  if (!target) {
    throw new Error("最近一次配置变更不支持一键回滚。");
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let currentBackup = "";
  if (fs.existsSync(target)) {
    currentBackup = `${target}.before-rollback.${Date.now()}.bak`;
    fs.copyFileSync(target, currentBackup);
  }
  fs.copyFileSync(change.backupPath, target);
  recordConfigChange({
    action: `${change.action}_rollback`,
    detail: `已从最近备份回滚配置：${change.backupPath}`,
    rollbackHint: currentBackup
      ? "回滚前的当前配置也已另存一份备份；如果退错了，可以从配置目录再切回来。"
      : "如果还要继续调整，重新执行写入动作即可。",
    backupPath: currentBackup,
  });
  appendLog(`Rolled back config from backup: ${change.backupPath}`);
  broadcastState();
  return {
    ok: true,
    target,
    sourceBackup: change.backupPath,
    currentBackup,
  };
});

ipcMain.handle("config:restoreSnapshot", async (_event, payload) => {
  const settings = await loadSettings();
  const fileName = String(payload?.fileName || "");
  const sections = Array.isArray(payload?.sections) ? payload.sections.map((item) => String(item || "")) : [];
  const available = listConfigSnapshots();
  const matched = available.find((item) => item.fileName === fileName);
  if (!matched) {
    throw new Error("找不到指定的配置快照。");
  }
  const snapshot = readConfigSnapshotFile(matched.path);
  const restored = [];
  const mode = snapshot.mode || settings.MODE_HYBRID;

  if (sections.includes("selection")) {
    settings.saveSelection(dataRootDir, snapshot.selection || [], mode);
    settings.writeRouterConfigFromSelection(dataRootDir, mode);
    restored.push("模型草稿");
  }
  if (sections.includes("desktopOptions")) {
    settings.saveDesktopOptions(dataRootDir, {
      ...snapshot.desktopOptions,
      routerAuthToken: settings.loadDesktopOptions(dataRootDir).routerAuthToken,
    });
    restored.push("桌面选项");
  }
  if (sections.includes("customModels")) {
    const customModelsPath = settings.customModelsPath(dataRootDir);
    const modelCapabilitiesPath = settings.modelCapabilitiesPath(dataRootDir);
    const modelImageGenerationPath = settings.modelImageGenerationPath(dataRootDir);
    fs.mkdirSync(path.dirname(customModelsPath), { recursive: true });
    fs.mkdirSync(path.dirname(modelCapabilitiesPath), { recursive: true });
    fs.mkdirSync(path.dirname(modelImageGenerationPath), { recursive: true });
    fs.writeFileSync(
      customModelsPath,
      `${JSON.stringify(snapshot.customModels || [], null, 2)}\n`,
      "utf8",
    );
    fs.writeFileSync(
      modelCapabilitiesPath,
      `${JSON.stringify(snapshot.imageInputOverrides || {}, null, 2)}\n`,
      "utf8",
    );
    fs.writeFileSync(
      modelImageGenerationPath,
      `${JSON.stringify(snapshot.imageGenerationOverrides || {}, null, 2)}\n`,
      "utf8",
    );
    restored.push("自定义模型与图片能力");
  }

  if (!restored.length) {
    throw new Error("请选择至少一个要恢复的配置区块。");
  }

  const nextConfig = settings.readRouterConfig(dataRootDir);
  const nextMode = settings.detectModeFromConfig(nextConfig);
  settings.writeRouterConfigFromSelection(dataRootDir, nextMode);

  recordConfigChange({
    action: "restore_snapshot",
    detail: `已从快照 ${fileName} 恢复：${restored.join("、")}。`,
    rollbackHint: "如果恢复后不满意，可以重新应用最新草稿，或从快照列表再选别的快照恢复。",
    backupPath: matched.path,
  });
  appendLog(`Restored config snapshot: ${fileName} -> ${restored.join(", ")}`);
  broadcastState();
  return {
    ok: true,
    fileName,
    restored,
  };
});

ipcMain.handle("config:getSnapshot", async (_event, fileName) => {
  const target = String(fileName || "");
  const available = listConfigSnapshots();
  const matched = available.find((item) => item.fileName === target);
  if (!matched) {
    throw new Error("找不到指定的配置快照。");
  }
  const snapshot = readConfigSnapshotFile(matched.path);
  return {
    fileName: matched.fileName,
    path: matched.path,
    createdAt: snapshot.createdAt || matched.createdAt || "",
    appVersion: snapshot.appVersion || matched.appVersion || "",
    mode: snapshot.mode || matched.mode || "",
    desktopOptions: snapshot.desktopOptions || {},
    selection: Array.isArray(snapshot.selection) ? snapshot.selection : [],
    customModels: Array.isArray(snapshot.customModels) ? snapshot.customModels : [],
    imageInputOverrides: snapshot.imageInputOverrides || {},
    imageGenerationOverrides: snapshot.imageGenerationOverrides || {},
  };
});

ipcMain.handle("updates:check", async () => {
  try {
    const updater = await loadUpdater();
    const release = await updater.fetchLatestRelease();
    const plan = updater.planReleaseUpdate({
      currentVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      release,
    });
    lastUpdateStatus = buildUpdateStatus({
      phase: plan.updateAvailable ? "available" : plan.ok ? "up_to_date" : "unsupported",
      plan,
      releaseApiUrl: updater.GITHUB_LATEST_RELEASE_URL,
      checkedAt: new Date().toISOString(),
      detail: plan.message,
    });
    appendLog(`Update check: ${plan.message}`);
    broadcastState();
    return {
      ...plan,
      currentVersion: app.getVersion(),
      packaged: app.isPackaged,
    };
  } catch (error) {
    lastUpdateStatus = buildUpdateStatus({
      phase: "error",
      releaseApiUrl: (await loadUpdater()).GITHUB_LATEST_RELEASE_URL,
      checkedAt: new Date().toISOString(),
      detail: String(error?.message || error || "检查更新失败"),
    });
    broadcastState();
    throw error;
  }
});

ipcMain.handle("updates:install", async () => {
  try {
    if (!app.isPackaged) {
      throw new Error("开发模式不能直接替换程序目录，请使用打包版测试更新。");
    }
    const updater = await loadUpdater();
    const release = await updater.fetchLatestRelease();
    const plan = updater.planReleaseUpdate({
      currentVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      release,
    });
    if (!plan.ok) {
      throw new Error(plan.message || "当前平台无法更新。");
    }
    if (!plan.updateAvailable) {
      throw new Error("当前已经是最新版本。");
    }
    lastUpdateStatus = buildUpdateStatus({
      phase: "downloading",
      plan,
      releaseApiUrl: updater.GITHUB_LATEST_RELEASE_URL,
      checkedAt: new Date().toISOString(),
      detail: `正在准备下载并安装 ${plan.latestVersion}`,
    });
    broadcastState();
    const prepared = await preparePortableUpdate(updater, plan);
    lastUpdateStatus = buildUpdateStatus({
      phase: "ready_to_install",
      plan,
      releaseApiUrl: updater.GITHUB_LATEST_RELEASE_URL,
      checkedAt: new Date().toISOString(),
      detail: `安装包已准备完成，等待重启替换到 ${plan.latestVersion}`,
    });
    appendLog(`Update package downloaded: ${prepared.downloadPath}`);
    appendLog(`Starting updater script: ${prepared.scriptPath}`);
    broadcastState();
    setTimeout(() => {
      launchPortableUpdater(prepared.scriptPath);
      isQuitting = true;
      stopRouter({ silent: true });
      app.quit();
    }, 500);
    return {
      ok: true,
      message: `已下载 ${plan.latestVersion}，CodexBridge 将退出、替换程序目录并自动重启。`,
      latestVersion: plan.latestVersion,
      downloadPath: prepared.downloadPath,
      scriptPath: prepared.scriptPath,
    };
  } catch (error) {
    lastUpdateStatus = buildUpdateStatus({
      phase: "error",
      releaseApiUrl: (await loadUpdater()).GITHUB_LATEST_RELEASE_URL,
      checkedAt: new Date().toISOString(),
      detail: String(error?.message || error || "安装更新失败"),
    });
    broadcastState();
    throw error;
  }
});

ipcMain.handle("folder:open", async (_event, target) => {
  const settings = await loadSettings();
  const folder =
    target === "codex"
      ? path.dirname(settings.codexConfigPath())
      : target === "claude"
        ? path.dirname(settings.claudeConfigPath())
      : target === "config"
        ? path.join(dataRootDir, "config")
        : target === "updates"
          ? path.join(dataRootDir, "updates")
        : target === "snapshots"
          ? path.join(dataRootDir, "snapshots")
        : dataRootDir;
  await shell.openPath(folder);
  return { ok: true };
});

ipcMain.handle("github:open", async () => {
  await shell.openExternal("https://github.com/wangzhezbz/codex-bridge");
  return { ok: true };
});

ipcMain.handle("external:open", async (_event, url) => {
  const target = String(url || "");
  if (!/^https?:\/\//i.test(target)) {
    throw new Error("Only http(s) links can be opened.");
  }
  await shell.openExternal(target);
  return { ok: true };
});

ipcMain.handle("dialog:error", async (_event, message) => {
  dialog.showErrorBox("CodexBridge", String(message || "Unknown error"));
});

function stopRouter(options = {}) {
  if (!routerProcess) {
    return;
  }
  if (options.silent) {
    routerProcess.removeAllListeners("exit");
  }
  routerProcess.kill();
  routerProcess = null;
}

async function preparePortableUpdate(updater, plan) {
  const updatesDir = path.join(dataRootDir, "updates");
  const downloadsDir = path.join(updatesDir, "downloads");
  const logsDir = path.join(dataRootDir, "logs");
  fs.mkdirSync(downloadsDir, { recursive: true });
  fs.mkdirSync(logsDir, { recursive: true });
  const stamp = new Date()
    .toISOString()
    .replaceAll(":", "")
    .replaceAll(".", "")
    .replace("T", "-")
    .replace("Z", "");
  const downloadPath = path.join(downloadsDir, `${stamp}-${plan.asset.name}`);
  await downloadFile(plan.asset.downloadUrl, downloadPath, { expectedSize: plan.asset.size });

  const logPath = path.join(logsDir, "update.log");
  if (process.platform === "win32") {
    const scriptFile = path.join(updatesDir, `apply-update-${stamp}.ps1`);
    const script = updater.generateWindowsPortableUpdateScript({
      parentPid: process.pid,
      zipPath: downloadPath,
      currentAppDir: path.dirname(process.execPath),
      exeName: path.basename(process.execPath),
      workDir: updatesDir,
      logPath,
    });
    fs.writeFileSync(scriptFile, script, "utf8");
    return { downloadPath, scriptPath: scriptFile };
  }
  if (process.platform === "darwin") {
    const scriptFile = path.join(updatesDir, `apply-update-${stamp}.sh`);
    const script = updater.generateMacPortableUpdateScript({
      parentPid: process.pid,
      zipPath: downloadPath,
      currentAppBundle: currentMacAppBundle(),
      workDir: updatesDir,
      logPath,
    });
    fs.writeFileSync(scriptFile, script, { encoding: "utf8", mode: 0o755 });
    return { downloadPath, scriptPath: scriptFile };
  }
  throw new Error(`当前系统暂不支持应用内更新：${process.platform} ${process.arch}`);
}

async function downloadFile(url, targetPath, { expectedSize = 0 } = {}) {
  const response = await fetch(url, {
    headers: {
      "user-agent": "CodexBridge",
    },
  });
  if (!response.ok) {
    throw new Error(`更新包下载失败：HTTP ${response.status}`);
  }
  if (!response.body) {
    throw new Error("更新包下载失败：响应体为空。");
  }
  try {
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(targetPath));
  } catch (error) {
    try {
      fs.unlinkSync(targetPath);
    } catch {
      // ignore cleanup errors
    }
    throw error;
  }
  if (expectedSize > 0) {
    const actualSize = fs.statSync(targetPath).size;
    if (actualSize !== expectedSize) {
      try {
        fs.unlinkSync(targetPath);
      } catch {
        // ignore cleanup errors
      }
      throw new Error(`更新包下载失败：文件大小不匹配（期望 ${expectedSize}，实际 ${actualSize}）。`);
    }
  }
}

function launchPortableUpdater(scriptFile) {
  const child = process.platform === "win32"
    ? spawn("powershell.exe", [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        scriptFile,
      ], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      })
    : spawn("/bin/sh", [scriptFile], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
  child.unref();
}

function currentMacAppBundle() {
  let current = process.execPath;
  while (current && current !== path.dirname(current)) {
    if (current.endsWith(".app")) {
      return current;
    }
    current = path.dirname(current);
  }
  throw new Error("无法定位当前 CodexBridge.app。");
}

async function runNodeScript(args) {
  const settings = await loadSettings();
  const nodePath = nodeExecutable();
  return new Promise((resolve) => {
    const child = spawn(nodePath, args, {
      cwd: appRootDir,
      env: runtimeEnv(settings),
      windowsHide: true,
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      output += text;
      appendLog(text.trimEnd());
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      output += text;
      appendLog(text.trimEnd());
    });
    child.on("exit", (code) => {
      resolve({ ok: code === 0, code, output: output.trim() });
    });
  });
}

function nodeExecutable() {
  if (app.isPackaged) {
    return process.execPath;
  }
  return process.env.npm_node_execpath || "node";
}

function runtimeEnv(settings) {
  const env = settings.routerRuntimeEnv(dataRootDir, process.env);
  if (app.isPackaged) {
    env.ELECTRON_RUN_AS_NODE = "1";
  }
  return env;
}

function scriptPath(relativePath) {
  return path.join(appRootDir, relativePath);
}

function appendLog(line) {
  if (!line) {
    return;
  }
  for (const entry of String(line).split(/\r?\n/)) {
    usageStore?.recordLine(entry);
    logLines.push(`[${new Date().toLocaleTimeString()}] ${entry}`);
  }
  persistUsageEvents();
  logLines = logLines.slice(-300);
  sendToRenderer("logs:update", logLines);
  sendToRenderer("usage:update", usagePayload());
}

function sendToRenderer(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  const { webContents } = mainWindow;
  if (!webContents || webContents.isDestroyed()) {
    return;
  }
  webContents.send(channel, payload);
}

function appendHistorySyncLog(historySync) {
  if (!historySync) {
    return;
  }
  const hasHistoryChanges = (
    historySync.totalImportedThreads > 0 ||
    historySync.totalUpdatedThreads > 0 ||
    historySync.totalNormalizedThreads > 0
  );
  if (historySync.totalImportedThreads > 0) {
    appendLog(
      `Merged Codex history: ${historySync.totalImportedThreads} missing conversation(s) restored from Codex state backups.`,
    );
  }
  if (historySync.totalUpdatedThreads > 0) {
    appendLog(
      `Merged Codex history: ${historySync.totalUpdatedThreads} legacy CodexBridge conversation(s) moved into the built-in OpenAI history provider.`,
    );
  }
  if (historySync.totalNormalizedThreads > 0) {
    appendLog(
      `Merged Codex history: ${historySync.totalNormalizedThreads} conversation metadata record(s) normalized for Codex visibility.`,
    );
  }
  if (!hasHistoryChanges) {
    if (historySync.skipped && historySync.reason) {
      appendLog(`Codex history sync skipped: ${historySync.reason}.`);
    } else {
      appendLog("Codex history sync checked: no legacy CodexBridge conversations found.");
    }
  }
  for (const database of historySync.databases || []) {
    if (database.backup) {
      appendLog(`Codex history database backup created: ${database.backup}`);
    }
    if (!database.ok && database.error) {
      appendLog(`Codex history sync warning: ${database.path}: ${database.error}`);
    }
  }
}

function appendDiagnosticsLog(diagnostics) {
  if (!diagnostics) {
    return;
  }
  if (diagnostics.ok) {
    appendLog("Preflight OK: selected model keys and base URLs are ready.");
    return;
  }
  if (diagnostics.invalidBaseUrls?.length) {
    appendLog(
      `Preflight invalid base URLs: ${diagnostics.invalidBaseUrls
        .map((item) => `${item.displayName || item.id} -> ${item.baseUrl || "(empty)"}`)
        .join("; ")}`,
    );
  }
  if (diagnostics.missingApiKeys?.length) {
    appendLog(
      `Preflight missing API keys: ${diagnostics.missingApiKeys
        .map((item) => `${item.displayName || item.id} -> ${item.apiKeyEnv || "API Key"}`)
        .join("; ")}`,
    );
  }
}

function recordDesktopError(message) {
  const line = String(message || "Unknown desktop error");
  appendRuntimeLog(line);
  appendLog(line);
  smokeErrors.push(line);
}

function appendRuntimeLog(line) {
  try {
    fs.mkdirSync(path.dirname(runtimeLogPath), { recursive: true });
    fs.appendFileSync(runtimeLogPath, `[${new Date().toISOString()}] ${line}\n`, "utf8");
  } catch {
    // Logging must never crash the desktop app.
  }
}

function readUsageEvents() {
  try {
    if (!fs.existsSync(usageEventsPath)) {
      return [];
    }
    const parsed = JSON.parse(fs.readFileSync(usageEventsPath, "utf8"));
    return Array.isArray(parsed?.events) ? parsed.events : [];
  } catch (error) {
    appendRuntimeLog(formatError("readUsageEvents", error));
    return [];
  }
}

function persistUsageEvents() {
  if (!usageStore) {
    return;
  }
  try {
    fs.mkdirSync(path.dirname(usageEventsPath), { recursive: true });
    const events = usageStore.events().slice().reverse();
    fs.writeFileSync(
      usageEventsPath,
      `${JSON.stringify({ version: 1, events }, null, 2)}\n`,
      "utf8",
    );
  } catch (error) {
    appendRuntimeLog(formatError("persistUsageEvents", error));
  }
}

function formatError(prefix, error) {
  const details = error?.stack || error?.message || String(error);
  return `${prefix}: ${details}`;
}

async function broadcastState() {
  const settings = await loadSettings();
  sendToRenderer("state:update", await getStatePayload(settings));
}

async function getStatePayload(settings) {
  const config = settings.readRouterConfig(dataRootDir);
  const mode = settings.detectModeFromConfig(config);
  const diagnostics = settings.routerConfigDiagnostics(dataRootDir, config);
  return {
    rootDir: dataRootDir,
    appRootDir,
    appVersion: app.getVersion(),
    packaged: app.isPackaged,
    mode,
    routerRunning: Boolean(routerProcess),
    configExists: Boolean(config),
    models: config?.models || [],
    providers: settings.providerCatalog(dataRootDir),
    modelPresets: settings.modelCatalog(dataRootDir),
    selectedModelIds: settings.readSelection(dataRootDir, mode),
    maxModels: settings.CODEX_MODEL_SLOTS?.length || 5,
    modelSlots: settings.CODEX_MODEL_SLOTS || [],
    customModels: settings.readCustomModels(dataRootDir),
    imageGenerationOverrides: settings.readModelImageGenerationOverrides(dataRootDir),
    secretStatus: settings.secretStatus(dataRootDir),
    secretStorage: settings.secretStorageInfo(dataRootDir),
    desktopOptions: settings.loadDesktopOptions(dataRootDir),
    diagnostics,
    claudeDiagnostics: settings.claudeConfigDiagnostics(dataRootDir, config),
    chromiumSandboxEnabled: !shouldDisableChromiumSandbox(),
    updateStatus: currentUpdateStatus(),
    configChange: currentConfigChange(),
    configSnapshots: listConfigSnapshots(),
    lastHealth,
    usageEvents: usageStore?.events() || [],
    usageSummary: usageStore?.summary() || emptyUsageSummary(),
    legacyDataMigration,
    logs: logLines,
  };
}

function currentUpdateStatus() {
  return lastUpdateStatus || buildUpdateStatus({
    phase: "idle",
    detail: "尚未检查更新。",
  });
}

function currentConfigChange() {
  return lastConfigChange || {
    action: "idle",
    detail: "最近还没有执行配置写入或恢复操作。",
    rollbackHint: "写入 Codex 或 Claude 配置后，这里会显示最近一次动作以及如何回退。",
    backupPath: "",
    updatedAt: "",
  };
}

function listConfigSnapshots() {
  const snapshotsDir = path.join(dataRootDir, "snapshots");
  if (!fs.existsSync(snapshotsDir)) {
    return [];
  }
  return fs.readdirSync(snapshotsDir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const filePath = path.join(snapshotsDir, name);
      let parsed = {};
      try {
        parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      } catch {
        parsed = {};
      }
      return {
        fileName: name,
        path: filePath,
        createdAt: parsed.createdAt || "",
        mode: parsed.mode || "",
        appVersion: parsed.appVersion || "",
        selectionCount: Array.isArray(parsed.selection) ? parsed.selection.length : 0,
        customModelCount: Array.isArray(parsed.customModels) ? parsed.customModels.length : 0,
        hasDesktopOptions: Boolean(parsed.desktopOptions),
      };
    })
    .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
    .slice(0, 20);
}

function readConfigSnapshotFile(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function rollbackTargetForChange(action, settings) {
  if (String(action || "").includes("codex")) {
    return settings.codexConfigPath();
  }
  if (String(action || "").includes("claude")) {
    return settings.claudeConfigPath();
  }
  return "";
}

function redactDesktopOptions(options = {}) {
  return {
    ...options,
    routerAuthToken: options.routerAuthToken ? "[redacted]" : "",
  };
}

function redactRouterConfig(config) {
  if (!config || typeof config !== "object") {
    return null;
  }
  const copy = JSON.parse(JSON.stringify(config));
  if (copy.authToken) {
    copy.authToken = "[redacted]";
  }
  return copy;
}

function recordConfigChange({
  action = "unknown",
  detail = "",
  rollbackHint = "",
  backupPath = "",
} = {}) {
  lastConfigChange = {
    action,
    detail,
    rollbackHint,
    backupPath,
    updatedAt: new Date().toISOString(),
  };
}

function buildUpdateStatus({
  phase = "idle",
  plan = null,
  releaseApiUrl = "",
  checkedAt = "",
  detail = "",
} = {}) {
  const sourceApiUrl = String(releaseApiUrl || "");
  const releaseUrl = String(plan?.releaseUrl || "");
  const asset = plan?.asset || null;
  return {
    phase,
    currentVersion: app.getVersion(),
    packaged: app.isPackaged,
    checkedAt,
    detail,
    sourceApiUrl,
    sourceHost: hostForUrl(sourceApiUrl),
    releaseUrl,
    releaseHost: hostForUrl(releaseUrl),
    latestVersion: plan?.latestVersion || "",
    asset: asset
      ? {
          name: asset.name,
          size: Number(asset.size || 0),
          downloadUrl: asset.downloadUrl,
          downloadHost: hostForUrl(asset.downloadUrl),
        }
      : null,
  };
}

function hostForUrl(value) {
  try {
    return new URL(String(value || "")).host || "-";
  } catch {
    return "-";
  }
}

async function refreshRouterHealth(config) {
  const { waitForRouterHealth } = await loadRouterHealth();
  const host = config?.host || "127.0.0.1";
  const port = config?.port || 15722;
  const origin = `http://${host}:${port}`;
  const result = await waitForRouterHealth({
    origin,
    timeoutMs: 1500,
    maxWaitMs: 20000,
    intervalMs: 500,
    isStillStarting: () => Boolean(routerProcess),
  });
  lastHealth = result;
  appendLog(
    result.ok
      ? `Health OK: ${result.models.join(", ") || "no models listed"}.`
      : `Health failed after ${result.attempts || 1} attempt(s): ${result.message}`,
  );
  return result;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function usagePayload() {
  return {
    usageEvents: usageStore?.events() || [],
    usageSummary: usageStore?.summary() || emptyUsageSummary(),
  };
}

function emptyUsageSummary() {
  return {
    totalCalls: 0,
    totalTokens: 0,
    promptTokens: 0,
    completionTokens: 0,
    statusCounts: {},
    byModel: [],
    latest: null,
  };
}

async function runDesktopSmokeChecks() {
  try {
    const result = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const required = [
          "#initializeCodex",
          "#restoreCodexConfig",
          "#recoverHistoryAccess",
          "#routerToggle",
          "#healthStatus",
          "#bypassSystemProxy",
          "#saveModelSelectionPanel",
          "#providerGrid",
          "#stats",
          "#usageChart",
          "#copyDiagnostics",
          "#checkUpdates"
        ];
        for (const selector of required) {
          if (!document.querySelector(selector)) {
            throw new Error("Missing UI element: " + selector);
          }
        }
        const waitFor = (fn) => new Promise((resolve, reject) => {
          const started = Date.now();
          const timer = setInterval(() => {
            if (fn()) {
              clearInterval(timer);
              resolve(true);
              return;
            }
            if (Date.now() - started > 5000) {
              clearInterval(timer);
              reject(new Error("Timed out waiting for UI render"));
            }
          }, 80);
        });
        await waitFor(() => document.querySelectorAll(".provider-card").length >= 3);
        document.querySelector('[data-section="providers"]').click();
        if (document.querySelector("#providers").classList.contains("hidden")) {
          throw new Error("Providers nav did not activate");
        }
        if (!document.querySelector("[data-save-provider]")) {
          throw new Error("Provider save button missing");
        }
        if (!document.querySelector("[data-toggle-secret]")) {
          throw new Error("Provider reveal button missing");
        }
        document.querySelector('[data-section="stats"]').click();
        if (document.querySelector("#stats").classList.contains("hidden")) {
          throw new Error("Stats nav did not activate");
        }
        return {
          providers: document.querySelectorAll(".provider-card").length,
          nav: document.querySelector(".nav-item.active")?.textContent?.trim()
        };
      })()
    `);
    if (smokeErrors.length) {
      console.error(`CodexBridge desktop smoke saw ${smokeErrors.length} renderer error(s).`);
      for (const error of smokeErrors) {
        console.error(error);
      }
      app.exit(1);
      return;
    }
    console.log(`CodexBridge desktop smoke loaded. providers=${result.providers} nav=${result.nav}`);
    app.quit();
  } catch (error) {
    console.error(formatError("Desktop smoke interaction failed", error));
    app.exit(1);
  }
}
