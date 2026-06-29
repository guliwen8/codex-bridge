const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("codexBridge", {
  getState: () => ipcRenderer.invoke("state:get"),
  selectMode: (mode) => ipcRenderer.invoke("mode:select", mode),
  saveSecrets: (secrets) => ipcRenderer.invoke("secrets:save", secrets),
  migrateSecrets: () => ipcRenderer.invoke("secrets:migrate"),
  saveOptions: (options) => ipcRenderer.invoke("options:save", options),
  saveModelSelection: (selectedModelIds) => ipcRenderer.invoke("models:saveSelection", selectedModelIds),
  saveModelImageInput: (payload) => ipcRenderer.invoke("models:saveImageInput", payload),
  saveModelImageGeneration: (payload) => ipcRenderer.invoke("models:saveImageGeneration", payload),
  saveCustomModel: (model) => ipcRenderer.invoke("customModel:save", model),
  removeCustomModel: (presetId) => ipcRenderer.invoke("customModel:remove", presetId),
  generateCatalog: () => ipcRenderer.invoke("catalog:generate"),
  applyCodexConfig: () => ipcRenderer.invoke("codex:apply"),
  initializeCodex: () => ipcRenderer.invoke("codex:initialize"),
  restoreCodexConfig: () => ipcRenderer.invoke("codex:restore"),
  applyClaudeConfig: () => ipcRenderer.invoke("claude:apply"),
  initializeClaude: () => ipcRenderer.invoke("claude:initialize"),
  restoreClaudeConfig: () => ipcRenderer.invoke("claude:restore"),
  recoverHistoryAccess: () => ipcRenderer.invoke("codex:recover-history"),
  startRouter: () => ipcRenderer.invoke("router:start"),
  stopRouter: () => ipcRenderer.invoke("router:stop"),
  copyDiagnostics: () => ipcRenderer.invoke("diagnostics:copy"),
  exportDiagnostics: () => ipcRenderer.invoke("diagnostics:export"),
  exportConfigSnapshot: () => ipcRenderer.invoke("config:exportSnapshot"),
  rollbackLastConfigChange: () => ipcRenderer.invoke("config:rollbackLast"),
  restoreConfigSnapshot: (payload) => ipcRenderer.invoke("config:restoreSnapshot", payload),
  getConfigSnapshot: (fileName) => ipcRenderer.invoke("config:getSnapshot", fileName),
  checkForUpdates: () => ipcRenderer.invoke("updates:check"),
  installUpdate: () => ipcRenderer.invoke("updates:install"),
  openFolder: (target) => ipcRenderer.invoke("folder:open", target),
  openExternal: (url) => ipcRenderer.invoke("external:open", url),
  openGitHub: () => ipcRenderer.invoke("github:open"),
  onLogs: (callback) => {
    ipcRenderer.on("logs:update", (_event, logs) => callback(logs));
  },
  onState: (callback) => {
    ipcRenderer.on("state:update", (_event, state) => callback(state));
  },
  onUsage: (callback) => {
    ipcRenderer.on("usage:update", (_event, usage) => callback(usage));
  },
});
