const api = window.codexBridge;
let state = null;
let draftSelection = [];
let dragSlotIndex = null;
let editingCustomPresetId = null;
let onboardingStepIndex = 0;
let snapshotDetail = null;

const els = {
  routerStatus: document.querySelector("#routerStatus"),
  modeStatus: document.querySelector("#modeStatus"),
  rootDir: document.querySelector("#rootDir"),
  selectedCount: document.querySelector("#selectedCount"),
  maxModels: document.querySelector("#maxModels"),
  keySummary: document.querySelector("#keySummary"),
  keySummaryDetail: document.querySelector("#keySummaryDetail"),
  healthStatus: document.querySelector("#healthStatus"),
  bypassSystemProxy: document.querySelector("#bypassSystemProxy"),
  claudeFileProxyMode: document.querySelector("#claudeFileProxyMode"),
  claudeFileProxyHint: document.querySelector("#claudeFileProxyHint"),
  claudeCompatibleCount: document.querySelector("#claudeCompatibleCount"),
  claudeFileProxySummary: document.querySelector("#claudeFileProxySummary"),
  claudeReasoningSummary: document.querySelector("#claudeReasoningSummary"),
  claudeExcludedCount: document.querySelector("#claudeExcludedCount"),
  claudeRouteWarnings: document.querySelector("#claudeRouteWarnings"),
  claudeRouteDiagnostics: document.querySelector("#claudeRouteDiagnostics"),
  secretStorageStatus: document.querySelector("#secretStorageStatus"),
  secretStorageHint: document.querySelector("#secretStorageHint"),
  migrateSecrets: document.querySelector("#migrateSecrets"),
  copyDiagnostics: document.querySelector("#copyDiagnostics"),
  exportDiagnostics: document.querySelector("#exportDiagnostics"),
  latestUsage: document.querySelector("#latestUsage"),
  updateCurrentVersion: document.querySelector("#updateCurrentVersion"),
  updateSourceHost: document.querySelector("#updateSourceHost"),
  updateSourceDetail: document.querySelector("#updateSourceDetail"),
  updateStatusLabel: document.querySelector("#updateStatusLabel"),
  updateStatusDetail: document.querySelector("#updateStatusDetail"),
  updateAssetName: document.querySelector("#updateAssetName"),
  updateAssetDetail: document.querySelector("#updateAssetDetail"),
  updateRecoveryHint: document.querySelector("#updateRecoveryHint"),
  providerGrid: document.querySelector("#providerGrid"),
  providerMatrix: document.querySelector("#providerMatrix"),
  selectedModels: document.querySelector("#selectedModels"),
  modelPool: document.querySelector("#modelPool"),
  configPreview: document.querySelector("#configPreview"),
  configChangeAction: document.querySelector("#configChangeAction"),
  configChangeDetail: document.querySelector("#configChangeDetail"),
  configRollbackTitle: document.querySelector("#configRollbackTitle"),
  configRollbackHint: document.querySelector("#configRollbackHint"),
  statCalls: document.querySelector("#statCalls"),
  statTokens: document.querySelector("#statTokens"),
  statPrompt: document.querySelector("#statPrompt"),
  statCompletion: document.querySelector("#statCompletion"),
  usageChart: document.querySelector("#usageChart"),
  usageTable: document.querySelector("#usageTable"),
  logOutput: document.querySelector("#logOutput"),
  toast: document.querySelector("#toast"),
  customModelForm: document.querySelector("#customModelForm"),
  customFormTitle: document.querySelector("#customFormTitle"),
  customFormDescription: document.querySelector("#customFormDescription"),
  customSubmitButton: document.querySelector("#customSubmitButton"),
  customImageInput: document.querySelector("#customImageInput"),
  customApiType: document.querySelector("#customApiType"),
  customCapabilitySummary: document.querySelector("#customCapabilitySummary"),
  customCapabilityDetail: document.querySelector("#customCapabilityDetail"),
  customCapabilityWarnings: document.querySelector("#customCapabilityWarnings"),
  cancelCustomEdit: document.querySelector("#cancelCustomEdit"),
  routerToggle: document.querySelector("#routerToggle"),
  checkUpdates: document.querySelector("#checkUpdates"),
  openUpdatesFolder: document.querySelector("#openUpdatesFolder"),
  openConfigFolderDashboard: document.querySelector("#openConfigFolderDashboard"),
  exportConfigSnapshot: document.querySelector("#exportConfigSnapshot"),
  rollbackLastConfig: document.querySelector("#rollbackLastConfig"),
  openSnapshotsFolder: document.querySelector("#openSnapshotsFolder"),
  onboardingNotice: document.querySelector("#onboardingNotice"),
  onboardingTitle: document.querySelector("#onboardingTitle"),
  onboardingCopy: document.querySelector("#onboardingCopy"),
  onboardingSteps: document.querySelector("#onboardingSteps"),
  onboardingPrev: document.querySelector("#onboardingPrev"),
  onboardingNext: document.querySelector("#onboardingNext"),
  onboardingJump: document.querySelector("#onboardingJump"),
  dismissOnboarding: document.querySelector("#dismissOnboarding"),
  snapshotList: document.querySelector("#snapshotList"),
  snapshotDetailPanel: document.querySelector("#snapshotDetailPanel"),
  snapshotDetailTitle: document.querySelector("#snapshotDetailTitle"),
  snapshotDetailMeta: document.querySelector("#snapshotDetailMeta"),
  snapshotDiff: document.querySelector("#snapshotDiff"),
  closeSnapshotDetail: document.querySelector("#closeSnapshotDetail"),
};

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active"));
    document.querySelectorAll(".section-panel").forEach((section) => section.classList.add("hidden"));
    button.classList.add("active");
    document.querySelector(`#${button.dataset.section}`).classList.remove("hidden");
  });
});

document.querySelectorAll(".mode-card").forEach((button) => {
  button.addEventListener("click", () =>
    runAction(button, async () => {
      state = await api.selectMode(button.dataset.mode);
      draftSelection = [...state.selectedModelIds];
      render();
      showToast("计费模式已切换，模型配置已按该模式更新。");
    }),
  );
});

document.querySelector("#initializeCodex").addEventListener("click", (event) =>
  runAction(event.currentTarget, async () => {
    await api.initializeCodex();
    await refresh();
    showToast("CodexBridge 配置已更新：模型目录和 config.toml 都已写入。");
  }),
);

document.querySelector("#initializeClaude").addEventListener("click", (event) =>
  runAction(event.currentTarget, async () => {
    const result = await api.initializeClaude();
    await refresh();
    const count = result?.claude?.compatibleModels?.length || state?.claudeDiagnostics?.compatibleRouteIds?.length || 0;
    showToast(`Claude Code 配置已更新：本地网关和 ${count} 个 API 模型已写入 settings.json。`);
  }),
);

document.querySelector("#restoreCodexConfig").addEventListener("click", (event) =>
  runAction(event.currentTarget, async () => {
    if (!window.confirm("这会把 Codex 配置恢复到备份版本。是否继续？")) {
      showToast("已取消恢复 Codex 配置。");
      return;
    }
    const result = await api.restoreCodexConfig();
    await refresh();
    showToast(result?.backup ? "已恢复为 CodexBridge 写入前的 Codex 配置。" : "Codex 配置无需恢复。");
  }),
);

document.querySelector("#recoverHistoryAccess").addEventListener("click", (event) =>
  runAction(event.currentTarget, async () => {
    const result = await api.recoverHistoryAccess();
    await refresh();
    showToast(result?.message || "已开启历史对话显示；当前 CodexBridge 配置保持不变。");
  }),
);

els.routerToggle.addEventListener("click", () =>
  runAction(els.routerToggle, async () => {
    if (state?.routerRunning) {
      await api.stopRouter();
      showToast("Router 已关闭。");
    } else {
      await api.startRouter();
      showToast("Router 已启动。");
    }
    await refresh();
  }),
);

els.bypassSystemProxy.addEventListener("change", () =>
  runAction(null, async () => {
    state = await api.saveOptions({
      bypassSystemProxy: els.bypassSystemProxy.checked,
      claudeFileProxyMode: els.claudeFileProxyMode.value,
    });
    render();
    showToast(
      els.bypassSystemProxy.checked
        ? "已开启代理绕过；重新启动 Router 后生效。"
        : "已关闭代理绕过；重新启动 Router 后生效。",
    );
  }),
);

els.claudeFileProxyMode.addEventListener("change", () =>
  runAction(null, async () => {
    state = await api.saveOptions({
      bypassSystemProxy: els.bypassSystemProxy.checked,
      claudeFileProxyMode: els.claudeFileProxyMode.value,
    });
    render();
    showToast(
      els.claudeFileProxyMode.value === "strict"
        ? "Claude 文件代理已切到严格模式；不兼容文件块会直接拒绝。"
        : "Claude 文件代理已切到兼容模式；文件块会尽量保留元信息转发。",
    );
  }),
);

els.copyDiagnostics.addEventListener("click", () =>
  runAction(els.copyDiagnostics, async () => {
    const summary = await api.copyDiagnostics();
    await refresh();
    showToast(`诊断信息已复制。最近错误 ${summary?.errorCount || 0} 条，发给我就能排查。`);
  }),
);

els.exportDiagnostics.addEventListener("click", () =>
  runAction(els.exportDiagnostics, async () => {
    const result = await api.exportDiagnostics();
    await refresh();
    showToast(`诊断快照已导出到 logs：${result?.fileName || "diagnostics.txt"}`);
  }),
);

els.migrateSecrets.addEventListener("click", () =>
  runAction(els.migrateSecrets, async () => {
    const result = await api.migrateSecrets();
    await refresh();
    showToast(
      result?.migrated
        ? "本地密钥已迁移到加密存储。"
        : "当前不需要迁移：已经是加密存储，或系统加密后端不可用。",
    );
  }),
);

els.exportConfigSnapshot.addEventListener("click", () =>
  runAction(els.exportConfigSnapshot, async () => {
    const result = await api.exportConfigSnapshot();
    await refresh();
    showToast(`配置快照已导出：${result?.fileName || "snapshot.json"}`);
  }),
);

els.rollbackLastConfig.addEventListener("click", () =>
  runAction(els.rollbackLastConfig, async () => {
    if (!window.confirm("这会把最近一次带备份的 Codex 或 Claude 配置变更直接回滚。是否继续？")) {
      showToast("已取消回滚。");
      return;
    }
    const result = await api.rollbackLastConfigChange();
    await refresh();
    showToast(`已从最近备份回滚配置：${result?.sourceBackup || "backup"}`);
  }),
);

els.dismissOnboarding.addEventListener("click", () =>
  runAction(els.dismissOnboarding, async () => {
    state = await api.saveOptions({
      bypassSystemProxy: els.bypassSystemProxy.checked,
      claudeFileProxyMode: els.claudeFileProxyMode.value,
      onboardingDismissedVersion: state.appVersion || "",
    });
    render();
    showToast("已收起首次使用提示。之后这个版本里不会再重复显示。");
  }),
);

els.onboardingPrev.addEventListener("click", () => {
  onboardingStepIndex = Math.max(0, onboardingStepIndex - 1);
  renderOnboarding();
});

els.onboardingNext.addEventListener("click", () => {
  onboardingStepIndex = Math.min(onboardingSteps().length - 1, onboardingStepIndex + 1);
  renderOnboarding();
});

els.onboardingJump.addEventListener("click", () => {
  const step = onboardingSteps()[Math.min(onboardingStepIndex, onboardingSteps().length - 1)];
  if (!step?.section) {
    return;
  }
  navigateToSection(step.section, step.focusId);
});

els.closeSnapshotDetail.addEventListener("click", () => {
  snapshotDetail = null;
  els.snapshotDetailPanel.classList.add("hidden");
});

document.querySelector("#generateCatalog").addEventListener("click", (event) =>
  runAction(event.currentTarget, async () => {
    const result = await api.generateCatalog();
    if (!result.ok) {
      throw new Error(result.output || "生成模型目录失败");
    }
    await refresh();
    showToast("模型目录已生成。");
  }),
);

document.querySelector("#applyCodex").addEventListener("click", (event) =>
  runAction(event.currentTarget, async () => {
    const summary = draftDiffSummary(state.selectedModelIds || [], draftSelection || []);
    if (!window.confirm(`这会覆盖当前 Codex 配置并写入本地 Router。\n\n${summary}\n\n是否继续？`)) {
      showToast("已取消写入 Codex 配置。");
      return;
    }
    const result = await api.applyCodexConfig();
    await refresh();
    showToast(result.backup ? "Codex 配置已写入，旧配置已备份。" : "Codex 配置已写入。");
  }),
);

document.querySelector("#applyClaude").addEventListener("click", (event) =>
  runAction(event.currentTarget, async () => {
    const claudeModels = draftSelection
      .map((id) => modelMap().get(id))
      .filter((model) => model?.api === "chat_completions" && model?.authMode === "api_key");
    if (!window.confirm(`这会覆盖当前 Claude Code 配置，并暴露 ${claudeModels.length} 个 API 模型给 Claude。\n\n是否继续？`)) {
      showToast("已取消写入 Claude 配置。");
      return;
    }
    const result = await api.applyClaudeConfig();
    await refresh();
    showToast(
      result.backup
        ? "Claude Code 配置已写入，旧配置已备份。"
        : "Claude Code 配置已写入。",
    );
  }),
);

document.querySelector("#restoreClaudeConfig").addEventListener("click", (event) =>
  runAction(event.currentTarget, async () => {
    if (!window.confirm("这会把 Claude Code 配置恢复到备份版本。是否继续？")) {
      showToast("已取消恢复 Claude 配置。");
      return;
    }
    const result = await api.restoreClaudeConfig();
    await refresh();
    showToast(result?.backup ? "已恢复 Claude Code 的旧配置。" : "Claude Code 配置无需恢复。");
  }),
);

document.querySelector("#saveModelSelectionPanel").addEventListener("click", (event) =>
  saveModelSelection(event.currentTarget),
);

els.customModelForm.addEventListener("submit", (event) => {
  event.preventDefault();
  runAction(els.customSubmitButton, async () => {
    const editingModel = editingCustomPresetId ? modelMap().get(editingCustomPresetId) : null;
    const wasEditing = Boolean(editingCustomPresetId);
    const model = {
      presetId: editingCustomPresetId || undefined,
      providerName: value("#customProviderName"),
      displayName: value("#customDisplayName"),
      model: value("#customModelName"),
      baseUrl: value("#customBaseUrl"),
      keyUrl: value("#customKeyUrl"),
      api: value("#customApiType"),
      keyEnv: editingModel?.keyEnv || editingModel?.apiKeyEnv,
      inputModalities: els.customImageInput.checked ? ["text", "image"] : ["text"],
      docsUrl: editingModel?.docsUrl,
      contextWindow: editingModel?.contextWindow,
    };
    await api.saveCustomModel(model);
    resetCustomModelForm();
    await refresh();
    showToast(
      wasEditing
        ? "自定义模型已更新，已保留原来的 API Key 槽位。"
        : "自定义模型已添加。去“密钥”页保存它的 API Key，再在模型池里选中它。",
    );
  });
});

["#customProviderName", "#customDisplayName", "#customModelName", "#customBaseUrl", "#customKeyUrl"].forEach((selector) => {
  document.querySelector(selector).addEventListener("input", () => renderCustomFormState());
});
els.customApiType.addEventListener("change", () => renderCustomFormState());
els.customImageInput.addEventListener("change", () => renderCustomFormState());

els.cancelCustomEdit.addEventListener("click", () => resetCustomModelForm());

document.querySelector("#openConfigFolder").addEventListener("click", () => api.openFolder("config"));
els.openConfigFolderDashboard.addEventListener("click", () => api.openFolder("config"));
els.openSnapshotsFolder.addEventListener("click", () => api.openFolder("snapshots"));
document.querySelector("#openCodexFolder").addEventListener("click", () => api.openFolder("codex"));
document.querySelector("#openClaudeFolder").addEventListener("click", () => api.openFolder("claude"));
els.openUpdatesFolder.addEventListener("click", () => api.openFolder("updates"));
document.querySelector("#openGitHub").addEventListener("click", () => api.openGitHub());
els.checkUpdates.addEventListener("click", () =>
  runAction(els.checkUpdates, async () => {
    const updatePlan = await api.checkForUpdates();
    await refresh();
    if (!updatePlan.ok) {
      throw new Error(updatePlan.message || "检查更新失败。");
    }
    if (!updatePlan.updateAvailable) {
      showToast(updatePlan.message || "当前已经是最新版。");
      return;
    }
    const assetText = updatePlan.asset
      ? `\n更新包：${updatePlan.asset.name} · ${formatBytes(updatePlan.asset.size)}`
      : "";
    const accepted = window.confirm(
      `发现新版本 v${updatePlan.latestVersion}，是否现在下载并重启更新？${assetText}`,
    );
    if (!accepted) {
      showToast("已取消更新。");
      return;
    }
    const result = await api.installUpdate();
    showToast(result.message || "更新已开始，CodexBridge 将自动重启。");
    await refresh();
  }),
);

api.onLogs((logs) => renderLogs(logs));
api.onUsage((usage) => {
  if (!state) {
    return;
  }
  state = {
    ...state,
    usageEvents: usage.usageEvents || [],
    usageSummary: usage.usageSummary || emptyUsageSummary(),
  };
  renderUsage();
  renderOverviewUsage();
});
api.onState((nextState) => {
  state = nextState;
  draftSelection = [...(state.selectedModelIds || [])];
  render();
});

refresh();

async function refresh() {
  state = await api.getState();
  draftSelection = [...(state.selectedModelIds || [])];
  render();
}

function render() {
  if (!state) {
    return;
  }

  els.routerStatus.textContent = state.routerRunning ? "Router 运行中" : "Router 未启动";
  els.routerStatus.classList.toggle("muted", !state.routerRunning);
  els.modeStatus.textContent = state.mode === "hybrid" ? "混合模式" : "全部 API";
  els.modeStatus.classList.toggle("muted", false);
  els.rootDir.textContent = state.rootDir;
  els.selectedCount.textContent = String(draftSelection.length);
  els.maxModels.textContent = String(state.maxModels || 5);
  const keySummary = keySummaryInfo();
  els.keySummary.textContent = keySummary.text;
  els.keySummaryDetail.textContent = keySummary.detail;
  els.bypassSystemProxy.checked = Boolean(state.desktopOptions?.bypassSystemProxy);
  els.claudeFileProxyMode.value = state.desktopOptions?.claudeFileProxyMode || "compat";

  document.querySelectorAll(".mode-card").forEach((button) => {
    button.classList.toggle("active", button.dataset.mode === state.mode);
  });

  renderRouterToggle();
  renderHealthStatus();
  renderOnboarding();
  renderProviders();
  renderSelectedModels();
  renderModelPool();
  renderCustomFormState();
  renderUsage();
  renderOverviewUsage();
  renderUpdateStatus();
  renderConfigChangeStatus();
  renderSnapshotList();
  renderConfigPreview();
  renderProviderMatrix();
  renderSecretStorage();
  renderClaudeDiagnostics();
  renderLogs(state.logs || []);
}

function renderHealthStatus() {
  const health = state.lastHealth;
  const isStarting = Boolean(health?.starting);
  els.healthStatus.classList.toggle("ok", Boolean(health?.ok));
  els.healthStatus.classList.toggle("bad", Boolean(health && !health.ok && !isStarting));
  els.healthStatus.classList.toggle("starting", isStarting);
  if (!health) {
    els.healthStatus.textContent = "Router 健康检查：尚未检查";
    return;
  }
  const checkedAt = health.checkedAt ? ` · ${formatTime(health.checkedAt)}` : "";
  if (isStarting) {
    els.healthStatus.textContent = `Router 正在启动，等待健康检查${checkedAt}`;
    return;
  }
  els.healthStatus.textContent = health.ok
    ? `Router 健康检查通过：${health.models?.length || 0} 个模型已加载${checkedAt}`
    : `Router 健康检查失败：${health.message || "未知错误"}${checkedAt}`;
}

function renderOnboarding() {
  const dismissedVersion = state.desktopOptions?.onboardingDismissedVersion || "";
  const visible = dismissedVersion !== (state.appVersion || "");
  els.onboardingNotice.classList.toggle("hidden", !visible);
  if (!visible) {
    return;
  }
  const steps = onboardingSteps();
  const step = steps[Math.min(onboardingStepIndex, steps.length - 1)];
  els.onboardingTitle.textContent = `首次使用向导：${step.title}`;
  els.onboardingCopy.textContent = step.copy;
  els.onboardingSteps.innerHTML = steps.map((item, index) => `
    <span class="tag ${index === onboardingStepIndex ? "ok" : ""}">${index + 1}. ${escapeHtml(item.short)}</span>
  `).join("");
  els.onboardingPrev.disabled = onboardingStepIndex === 0;
  els.onboardingNext.disabled = onboardingStepIndex >= steps.length - 1;
  els.onboardingJump.textContent = step.sectionLabel ? `打开：${step.sectionLabel}` : "打开对应页面";
}

function onboardingSteps() {
  return [
    {
      short: "选模型",
      title: "先确定模型栏",
      copy: "先在“模型”页把 Codex 模型栏顺好。推荐先保留 2 到 4 个常用模型，不要第一次就塞满 5 个位置。",
      section: "models",
      sectionLabel: "模型",
      focusId: "saveModelSelectionPanel",
    },
    {
      short: "填密钥",
      title: "再补 API Key",
      copy: state.secretStorage?.migrationRecommended
        ? "到“密钥”页保存 API Key，并优先把现有明文回退密钥迁移到加密存储。"
        : "到“密钥”页保存 API Key；如果某个 provider 不需要 Key，这里会直接显示无需填写。",
      section: "providers",
      sectionLabel: "密钥",
    },
    {
      short: "写配置",
      title: "把配置写进客户端",
      copy: "回到概览或进入 Codex / Claude 页，先写入对应配置。写入前会确认，写入后也会保留回滚提示。",
      section: "dashboard",
      sectionLabel: "概览",
      focusId: "initializeCodex",
    },
    {
      short: "启 Router",
      title: "最后再启动 Router",
      copy: "配置写好后再启动 Router。对外交付前，建议再导出一次配置快照和诊断快照，方便回退和排障。",
      section: "dashboard",
      sectionLabel: "概览",
      focusId: "routerToggle",
    },
  ];
}

function navigateToSection(section, focusId = "") {
  const targetButton = document.querySelector(`.nav-item[data-section="${escapeAttributeSelector(section)}"]`);
  if (targetButton) {
    targetButton.click();
  }
  if (!focusId) {
    return;
  }
  const focusEl = document.querySelector(`#${escapeAttributeSelector(focusId)}`);
  if (focusEl && typeof focusEl.scrollIntoView === "function") {
    focusEl.scrollIntoView({ block: "center" });
    focusEl.classList.add("focus-highlight");
    setTimeout(() => focusEl.classList.remove("focus-highlight"), 1200);
  }
}

function renderRouterToggle() {
  els.routerToggle.classList.toggle("running", Boolean(state.routerRunning));
  els.routerToggle.setAttribute("aria-pressed", state.routerRunning ? "true" : "false");
  els.routerToggle.querySelector("strong").textContent = state.routerRunning ? "Router 运行中" : "Router 已关闭";
  els.routerToggle.querySelector("small").textContent = state.routerRunning ? "点击关闭本地网关" : "点击启动本地网关";
}

function renderProviders() {
  const cards = state.providers.map((provider) => {
    const saved = provider.keyEnv ? Boolean(state.secretStatus?.[provider.keyEnv]) : true;
    const status = provider.keyEnv ? (saved ? "已保存" : "未保存") : "无需 Key";
    const keyControl = provider.keyEnv
      ? `
        <label>
          <span>${escapeHtml(provider.keyLabel || "API Key")}</span>
          <div class="secret-row">
            <input type="password" data-key-env="${escapeHtml(provider.keyEnv)}" placeholder="${saved ? "已保存，输入新值可覆盖" : "sk-..."}" />
            <button class="ghost-button light small" type="button" data-toggle-secret>${saved ? "显示输入" : "显示"}</button>
          </div>
        </label>
      `
      : `<div class="no-key">使用 Codex/OpenAI 登录态，无需在这里填写 API Key。</div>`;
    const saveButton = provider.keyEnv
      ? `<button class="primary-button small" data-save-provider="${escapeHtml(provider.id)}">保存这个 Key</button>`
      : "";
    const keyButton = provider.keyUrl
      ? `<button class="plain-button small" data-open-url="${escapeHtml(provider.keyUrl)}">获取 API Key</button>`
      : "";
    return `
      <article class="provider-card" data-provider-id="${escapeHtml(provider.id)}">
        <div class="provider-head">
          <div>
            <h3>${escapeHtml(provider.name)}</h3>
            <p>${escapeHtml(provider.description || "")}</p>
          </div>
          <span class="tag ${saved ? "ok" : ""}">${status}</span>
        </div>
        ${keyControl}
        <div class="provider-actions">
          ${saveButton}
          ${keyButton}
          ${provider.docsUrl ? `<button class="ghost-button light small" data-open-url="${escapeHtml(provider.docsUrl)}">文档</button>` : ""}
        </div>
      </article>
    `;
  });
  els.providerGrid.innerHTML = cards.join("");

  els.providerGrid.querySelectorAll("[data-open-url]").forEach((button) => {
    button.addEventListener("click", () => api.openExternal(button.dataset.openUrl));
  });
  els.providerGrid.querySelectorAll("[data-toggle-secret]").forEach((button) => {
    button.addEventListener("click", () => runAction(button, async () => {
      const input = button.closest(".secret-row").querySelector("input");
      const showing = input.type === "text";
      if (showing) {
        input.type = "password";
        button.textContent = input.value ? "显示" : "显示输入";
        return;
      }
      input.type = "text";
      button.textContent = "隐藏";
    }));
  });
  els.providerGrid.querySelectorAll("[data-save-provider]").forEach((button) => {
    button.addEventListener("click", () => saveProviderSecret(button));
  });
}

function saveProviderSecret(button) {
  return runAction(button, async () => {
    const card = button.closest(".provider-card");
    const input = card.querySelector("[data-key-env]");
    if (!input?.value.trim()) {
      throw new Error("请输入新的 API Key。空输入不会覆盖旧密钥。");
    }
    await api.saveSecrets({ [input.dataset.keyEnv]: input.value.trim() });
    input.value = "";
    await refresh();
    showToast("这个 API Key 已保存到本机；已保存的明文不会回显，输入新值可覆盖。");
  });
}

function renderSelectedModels() {
  const modelsById = modelMap();
  els.selectedModels.innerHTML = (state.modelSlots || [])
    .map((slot, index) => {
      const model = modelsById.get(draftSelection[index]);
      return `
        <div class="slot-card ${model ? "filled" : ""}" draggable="${model ? "true" : "false"}" data-slot-index="${index}">
          <span>${escapeHtml(slot.label)}</span>
          <strong>${model ? escapeHtml(model.displayName) : "未选择"}</strong>
          <small>${model ? escapeHtml(providerName(model.providerId)) : "拖动已选模型到这里可调整顺序"}</small>
        </div>
      `;
    })
    .join("");

  els.selectedModels.querySelectorAll(".slot-card").forEach((card) => {
    card.addEventListener("dragstart", (event) => {
      dragSlotIndex = Number(card.dataset.slotIndex);
      event.dataTransfer.effectAllowed = "move";
      card.classList.add("dragging");
    });
    card.addEventListener("dragend", () => {
      dragSlotIndex = null;
      card.classList.remove("dragging");
      els.selectedModels.querySelectorAll(".slot-card").forEach((item) => item.classList.remove("drop-target"));
    });
    card.addEventListener("dragover", (event) => {
      if (dragSlotIndex === null) {
        return;
      }
      event.preventDefault();
      card.classList.add("drop-target");
    });
    card.addEventListener("dragleave", () => card.classList.remove("drop-target"));
    card.addEventListener("drop", (event) => {
      event.preventDefault();
      const targetIndex = Number(card.dataset.slotIndex);
      reorderDraftSelection(dragSlotIndex, targetIndex);
      dragSlotIndex = null;
      render();
      showToast("顺序已调整，点“保存选择”后写入 Codex 模型栏。");
    });
  });
}

function reorderDraftSelection(fromIndex, targetSlotIndex) {
  if (!Number.isInteger(fromIndex) || fromIndex < 0 || fromIndex >= draftSelection.length) {
    return;
  }
  const next = [...draftSelection];
  const [moved] = next.splice(fromIndex, 1);
  const insertIndex = Math.max(0, Math.min(targetSlotIndex, next.length));
  next.splice(insertIndex, 0, moved);
  draftSelection = next;
}

function renderModelPool() {
  const selected = new Set(draftSelection);
  const max = Number(state.maxModels || 5);
  const grouped = groupByProvider(state.modelPresets || []);
  els.modelPool.innerHTML = grouped
    .map(([providerId, models]) => {
      const provider = providerFor(providerId);
      return `
        <section class="model-group">
          <div class="model-group-title">
            <h3>${escapeHtml(provider?.name || providerId)}</h3>
            <span>${models.length} 个模型</span>
          </div>
          <div class="model-card-grid">
            ${models.map((model) => modelCard(model, selected, max)).join("")}
          </div>
        </section>
      `;
    })
    .join("");

  els.modelPool.querySelectorAll("[data-model-id]").forEach((button) => {
    button.addEventListener("click", () => toggleModel(button.dataset.modelId));
  });
  els.modelPool.querySelectorAll("[data-image-input-toggle]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      runAction(button, async () => {
        const model = modelMap().get(button.dataset.imageInputToggle);
        const next = !modelSupportsImage(model);
        state = await api.saveModelImageInput({
          presetId: button.dataset.imageInputToggle,
          imageInput: next,
        });
        draftSelection = [...state.selectedModelIds];
        render();
        showToast(next ? "图片上传已开启。" : "图片上传已关闭。");
      });
    });
  });
  els.modelPool.querySelectorAll("[data-image-gen-mode]").forEach((select) => {
    select.addEventListener("click", (event) => event.stopPropagation());
    select.addEventListener("change", () => {
      renderImageGenerationPanelMode(select.closest("[data-image-gen-config]"));
    });
  });
  els.modelPool.querySelectorAll("[data-image-gen-save]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      saveImageGenerationSettings(button);
    });
  });
  els.modelPool.querySelectorAll("[data-image-gen-toggle-secret]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      runAction(button, async () => {
        const panel = button.closest("[data-image-gen-config]");
        const input = panel.querySelector("[data-image-gen-api-key]");
        const keyEnv = panel.querySelector("[data-image-gen-key-env]")?.value.trim();
        if (input.type === "text") {
          input.type = "password";
          button.textContent = input.value ? "显示" : "显示输入";
          return;
        }
        input.type = "text";
        button.textContent = "隐藏";
      });
    });
  });
  els.modelPool.querySelectorAll("[data-edit-custom]").forEach((button) => {
    button.addEventListener("click", () => startCustomModelEdit(button.dataset.editCustom));
  });
  els.modelPool.querySelectorAll("[data-remove-custom]").forEach((button) => {
    button.addEventListener("click", () =>
      runAction(button, async () => {
        if (editingCustomPresetId === button.dataset.removeCustom) {
          resetCustomModelForm();
        }
        state = await api.removeCustomModel(button.dataset.removeCustom);
        draftSelection = [...state.selectedModelIds];
        render();
        showToast("自定义模型已删除。");
      }),
    );
  });
}

function modelCard(model, selected, max) {
  const isSelected = selected.has(model.presetId);
  const supportsImage = modelSupportsImage(model);
  const isNativeDisabled = state.mode === "all_api" && model.authMode === "codex_openai";
  const isMaxed = !isSelected && draftSelection.length >= max;
  const disabled = isNativeDisabled || isMaxed;
  const reason = isNativeDisabled
    ? "全部 API 模式不能选择订阅模型"
    : isMaxed
      ? "已选满 5 个"
      : providerName(model.providerId);
  return `
    <div class="model-card-shell">
      <button class="model-card ${isSelected ? "selected" : ""}" data-model-id="${escapeHtml(model.presetId)}" ${disabled ? "disabled" : ""}>
        <span class="model-title">${escapeHtml(model.displayName)}</span>
        <span class="model-meta">${escapeHtml(model.model)} · ${escapeHtml(model.api)}</span>
        <span class="model-foot">${escapeHtml(reason)}</span>
      </button>
      <button
        class="capability-toggle ${supportsImage ? "enabled" : ""}"
        type="button"
        data-image-input-toggle="${escapeHtml(model.presetId)}"
        aria-pressed="${supportsImage ? "true" : "false"}"
        title="${supportsImage ? "点击关闭图片上传" : "点击开启图片上传"}"
      >
        <span>图片上传</span>
        <strong>${supportsImage ? "开" : "关"}</strong>
      </button>
      ${imageGenerationControl(model)}
      ${
        model.custom
          ? `<div class="model-card-actions">
              <button class="text-button edit-model" data-edit-custom="${escapeHtml(model.presetId)}">编辑</button>
              <button class="text-button remove-model" data-remove-custom="${escapeHtml(model.presetId)}">删除</button>
            </div>`
          : ""
      }
    </div>
  `;
}

function imageGenerationControl(model) {
  const settings = imageGenerationSettingsForModel(model);
  const mode = settings.mode || "official";
  const custom = mode === "custom";
  const saved = Boolean(settings.apiKeyEnv && state.secretStatus?.[settings.apiKeyEnv]);
  return `
    <div class="image-generation-panel ${custom ? "custom" : ""}" data-image-gen-config data-preset-id="${escapeHtml(model.presetId)}">
      <div class="image-generation-head">
        <label>
          <span>图片生成</span>
          <select data-image-gen-mode>
            <option value="official" ${mode === "official" ? "selected" : ""}>官方 OpenAI</option>
            <option value="custom" ${mode === "custom" ? "selected" : ""}>自定义生图</option>
            <option value="off" ${mode === "off" ? "selected" : ""}>关闭</option>
          </select>
        </label>
        <button class="ghost-button light small" type="button" data-image-gen-save>保存生图设置</button>
      </div>
      <div class="image-generation-note" data-image-gen-note>
        ${mode === "official"
          ? "默认走 OpenAI 官方图片生成。订阅和 OpenAI API 模型建议保持这一项。"
          : mode === "off"
            ? "关闭后，这个模型遇到生图请求会按普通文本请求发给当前模型。"
            : "这个模型的生图请求会转发到下面填写的图片生成接口。"}
      </div>
      <div class="image-generation-fields ${custom ? "" : "hidden"}">
        <label>
          <span>服务名</span>
          <input data-image-gen-display-name value="${escapeHtml(settings.displayName || "Custom Image Generation")}" placeholder="例如 My Image API" />
        </label>
        <label>
          <span>Base URL</span>
          <input data-image-gen-base-url value="${escapeHtml(settings.baseUrl || "")}" placeholder="例如 https://api.example.com/v1" />
        </label>
        <label>
          <span>Endpoint</span>
          <input data-image-gen-endpoint value="${escapeHtml(settings.endpoint || "/images/generations")}" placeholder="/images/generations" />
        </label>
        <label>
          <span>模型名</span>
          <input data-image-gen-model value="${escapeHtml(settings.model || "")}" placeholder="例如 image-model-v1" />
        </label>
        <label>
          <span>尺寸</span>
          <input data-image-gen-size value="${escapeHtml(settings.size || "1024x1024")}" placeholder="1024x1024" />
        </label>
        <label>
          <span>Key 名</span>
          <input data-image-gen-key-env value="${escapeHtml(settings.apiKeyEnv || "IMAGE_GENERATION_API_KEY")}" placeholder="IMAGE_GENERATION_API_KEY" />
        </label>
        <label class="wide-field">
          <span>API Key ${saved ? "（已保存）" : ""}</span>
          <div class="secret-row">
            <input type="password" data-image-gen-api-key placeholder="${saved ? "已保存，留空不修改" : "sk-..."}" />
            ${saved ? `<button class="ghost-button light small" type="button" data-image-gen-toggle-secret>显示输入</button>` : ""}
          </div>
        </label>
      </div>
    </div>
  `;
}

function imageGenerationSettingsForModel(model) {
  const override = state.imageGenerationOverrides?.[model.presetId];
  if (override?.mode === "custom" || override?.mode === "off") {
    return override;
  }
  if (override?.mode === "official" && modelAllowsOfficialImageGeneration(model)) {
    return override;
  }
  if (!modelAllowsOfficialImageGeneration(model)) {
    return { mode: "off" };
  }
  return {
    enabled: true,
    mode: "official",
    displayName: "OpenAI Image Generation",
    baseUrl: "https://api.openai.com/v1",
    endpoint: "/images/generations",
    model: "gpt-image-1",
    size: "1024x1024",
    apiKeyEnv: "OPENAI_API_KEY",
  };
}

function modelAllowsOfficialImageGeneration(model = {}) {
  const providerId = String(model.providerId || model.provider || "").toLowerCase();
  const authMode = String(model.authMode || "").toLowerCase();
  return providerId === "codex" || providerId === "openai" || authMode === "codex_openai";
}

function renderImageGenerationPanelMode(panel) {
  if (!panel) {
    return;
  }
  const mode = panel.querySelector("[data-image-gen-mode]")?.value || "official";
  panel.classList.toggle("custom", mode === "custom");
  panel.querySelector(".image-generation-fields")?.classList.toggle("hidden", mode !== "custom");
  const note = panel.querySelector("[data-image-gen-note]");
  if (note) {
    note.textContent = mode === "official"
      ? "默认走 OpenAI 官方图片生成。订阅和 OpenAI API 模型建议保持这一项。"
      : mode === "off"
        ? "关闭后，这个模型遇到生图请求会按普通文本请求发给当前模型。"
        : "这个模型的生图请求会转发到下面填写的图片生成接口。";
  }
}

function saveImageGenerationSettings(button) {
  return runAction(button, async () => {
    const panel = button.closest("[data-image-gen-config]");
    const imageGeneration = imageGenerationPayload(panel);
    if (imageGeneration.mode === "custom") {
      const apiKey = panel.querySelector("[data-image-gen-api-key]")?.value.trim();
      if (apiKey) {
        await api.saveSecrets({ [imageGeneration.apiKeyEnv]: apiKey });
      }
    }
    state = await api.saveModelImageGeneration({
      presetId: panel.dataset.presetId,
      imageGeneration,
    });
    draftSelection = [...state.selectedModelIds];
    render();
    showToast("图片生成设置已保存，只影响这一张模型卡。");
  });
}

function imageGenerationPayload(panel) {
  const mode = panel.querySelector("[data-image-gen-mode]")?.value || "official";
  const model = modelMap().get(panel.dataset.presetId);
  if (mode === "off") {
    return { mode: "off" };
  }
  if (mode !== "custom") {
    if (!modelAllowsOfficialImageGeneration(model)) {
      return { mode: "off" };
    }
    return { mode: "official" };
  }
  return {
    mode: "custom",
    displayName: panel.querySelector("[data-image-gen-display-name]")?.value.trim(),
    baseUrl: panel.querySelector("[data-image-gen-base-url]")?.value.trim(),
    endpoint: panel.querySelector("[data-image-gen-endpoint]")?.value.trim(),
    model: panel.querySelector("[data-image-gen-model]")?.value.trim(),
    size: panel.querySelector("[data-image-gen-size]")?.value.trim(),
    apiKeyEnv: panel.querySelector("[data-image-gen-key-env]")?.value.trim(),
  };
}

function modelSupportsImage(model) {
  return Array.isArray(model?.inputModalities) && model.inputModalities.includes("image");
}

function toggleModel(presetId) {
  const max = Number(state.maxModels || 5);
  if (draftSelection.includes(presetId)) {
    draftSelection = draftSelection.filter((id) => id !== presetId);
  } else if (draftSelection.length < max) {
    draftSelection = [...draftSelection, presetId];
  } else {
    showToast("Codex 模型栏最多只能显示 5 个。", "error");
  }
  render();
}

function saveModelSelection(button) {
  return runAction(button, async () => {
    const summary = draftDiffSummary(state.selectedModelIds || [], draftSelection || []);
    if (!window.confirm(`确认保存当前模型草稿？\n\n${summary}`)) {
      showToast("已取消保存模型草稿。");
      return;
    }
    state = await api.saveModelSelection(draftSelection);
    draftSelection = [...state.selectedModelIds];
    render();
    showToast("模型选择已保存，并已更新 Router 配置。");
  });
}

function startCustomModelEdit(presetId) {
  const model = modelMap().get(presetId);
  if (!model?.custom) {
    showToast("没有找到这个自定义模型。", "error");
    return;
  }
  editingCustomPresetId = presetId;
  setValue("#customProviderName", model.providerName || providerName(model.providerId));
  setValue("#customDisplayName", model.displayName || "");
  setValue("#customModelName", model.model || "");
  setValue("#customBaseUrl", model.baseUrl || "");
  setValue("#customKeyUrl", model.keyUrl || "");
  setValue("#customApiType", model.api === "responses" ? "responses" : "chat_completions");
  els.customImageInput.checked = modelSupportsImage(model);
  renderCustomFormState();
  els.customModelForm.scrollIntoView({ behavior: "smooth", block: "start" });
}

function resetCustomModelForm() {
  editingCustomPresetId = null;
  els.customModelForm.reset();
  renderCustomFormState();
}

function renderCustomFormState() {
  const editing = Boolean(editingCustomPresetId);
  els.customFormTitle.textContent = editing ? "编辑自定义模型" : "添加自定义模型";
  els.customFormDescription.textContent = editing
    ? "修改后会覆盖当前自定义模型，并保留原来的 API Key 槽位。"
    : "用于接入任何 OpenAI-compatible 服务商。显示名给 Codex 看，真实模型名发给服务商。";
  els.customSubmitButton.textContent = editing ? "保存修改" : "添加模型";
  els.cancelCustomEdit.classList.toggle("hidden", !editing);
  renderCustomCapabilityHint();
}

function renderUpdateStatus() {
  const status = state.updateStatus || {};
  els.updateCurrentVersion.textContent = status.currentVersion || state.appVersion || "-";
  els.updateSourceHost.textContent = status.sourceHost && status.sourceHost !== "-" ? status.sourceHost : "GitHub Releases";
  els.updateSourceDetail.textContent = status.releaseUrl
    ? `发布页：${status.releaseHost || "-"}`
    : status.sourceApiUrl
      ? `API：${status.sourceHost || "-"}`
      : "尚未检查";
  els.updateStatusLabel.textContent = updatePhaseLabel(status.phase);
  els.updateStatusDetail.textContent = status.checkedAt
    ? `${status.detail || "最近一次更新检查完成。"} · ${formatTime(status.checkedAt)}`
    : (status.detail || "点击左侧“检查更新”后，这里会保留最近一次结果。");
  els.updateAssetName.textContent = status.asset?.name || (status.latestVersion ? `v${status.latestVersion}` : "-");
  els.updateAssetDetail.textContent = status.asset
    ? `${formatBytes(status.asset.size)} · 下载源 ${status.asset.downloadHost || "-"}`
    : (status.latestVersion ? `目标版本 v${status.latestVersion}` : "会显示平台匹配的便携包名与大小。");
  els.updateRecoveryHint.textContent = updateRecoveryHint(status);
}

function renderConfigChangeStatus() {
  const change = state.configChange || {};
  const rollbackSupported = Boolean(change.backupPath && /(codex|claude)/.test(String(change.action || "")));
  els.configChangeAction.textContent = configChangeLabel(change.action);
  els.configChangeDetail.textContent = change.updatedAt
    ? `${change.detail || "最近一次配置动作已完成。"} · ${formatTime(change.updatedAt)}`
    : (change.detail || "执行写入或恢复后，这里会显示最近一次变更摘要。");
  els.configRollbackTitle.textContent = change.backupPath ? "已有备份可退回" : "按提示继续操作";
  els.configRollbackHint.textContent = change.backupPath
    ? `${change.rollbackHint || "可按提示退回。"} 备份线索：${change.backupPath}`
    : (change.rollbackHint || "写入 Codex 或 Claude 配置后，这里会告诉你下一步如何撤回或继续调整。");
  els.rollbackLastConfig.disabled = !rollbackSupported;
}

function renderSnapshotList() {
  const snapshots = Array.isArray(state.configSnapshots) ? state.configSnapshots : [];
  if (!snapshots.length) {
    els.snapshotList.innerHTML = `
      <div class="usage-row">
        <span>暂无快照</span><span>-</span><span>先点击“导出配置快照”</span><span>-</span><span>-</span>
      </div>
    `;
    return;
  }
  els.snapshotList.innerHTML = snapshots.map((item) => `
    <div class="usage-row">
      <span>${escapeHtml(item.fileName)}</span>
      <span>${escapeHtml(item.createdAt ? formatTime(item.createdAt) : "-")}</span>
      <span>${escapeHtml(`模式 ${item.mode || "-"} · 模型 ${item.selectionCount} · 自定义 ${item.customModelCount}`)}</span>
      <span>
        <label><input type="checkbox" data-snapshot-section="selection" data-file-name="${escapeHtml(item.fileName)}" checked /> 模型</label>
        <label><input type="checkbox" data-snapshot-section="desktopOptions" data-file-name="${escapeHtml(item.fileName)}" /> 选项</label>
        <label><input type="checkbox" data-snapshot-section="customModels" data-file-name="${escapeHtml(item.fileName)}" /> 自定义</label>
      </span>
      <span>
        <button class="ghost-button light small" data-snapshot-detail="${escapeHtml(item.fileName)}">查看详情</button>
        <button class="ghost-button light small" data-restore-snapshot="${escapeHtml(item.fileName)}">按勾选恢复</button>
      </span>
    </div>
  `).join("");
  els.snapshotList.querySelectorAll("[data-restore-snapshot]").forEach((button) => {
    button.addEventListener("click", () => restoreSnapshot(button.dataset.restoreSnapshot));
  });
  els.snapshotList.querySelectorAll("[data-snapshot-detail]").forEach((button) => {
    button.addEventListener("click", () => showSnapshotDetail(button.dataset.snapshotDetail));
  });
}

function renderConfigPreview() {
  const currentIds = state.selectedModelIds || [];
  const nextIds = draftSelection || [];
  const nextModels = nextIds.map((id) => modelMap().get(id)).filter(Boolean);
  const nextClaudeCompatible = nextModels.filter((model) => model.api === "chat_completions" && model.authMode === "api_key");
  const rows = [
    {
      label: "待写入状态",
      value: currentIds.join("|") === nextIds.join("|") ? "没有未保存改动" : "有未保存改动",
      detail: draftDiffSummary(currentIds, nextIds),
    },
    {
      label: "保存后 Codex 模型栏",
      value: nextModels.length ? nextModels.map((model) => model.displayName).join("、") : "未选择",
      detail: `当前草稿会写入 ${nextModels.length}/${state.maxModels || 5} 个模型。`,
    },
    {
      label: "保存后 Claude 可见模型",
      value: nextClaudeCompatible.length ? nextClaudeCompatible.map((model) => model.displayName).join("、") : "无",
      detail: `符合 chat_completions + api_key 的共有 ${nextClaudeCompatible.length} 个。`,
    },
    {
      label: "当前桌面选项",
      value: [
        state.desktopOptions?.bypassSystemProxy ? "绕过系统代理：开" : "绕过系统代理：关",
        `Claude 文件代理：${state.desktopOptions?.claudeFileProxyMode === "strict" ? "strict" : "compat"}`,
      ].join(" · "),
      detail: "模型草稿保存不会改动这里；这里会影响后续写入 Router / Claude 配置的行为。",
    },
  ];
  els.configPreview.innerHTML = `
    <div class="usage-table-block">
      <div class="usage-grid">
        <div class="usage-row header">
          <span>项目</span><span>预览</span><span>说明</span>
        </div>
        ${rows.map((row) => `
          <div class="usage-row">
            <span>${escapeHtml(row.label)}</span>
            <span>${escapeHtml(row.value)}</span>
            <span>${escapeHtml(row.detail)}</span>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

function renderCustomCapabilityHint() {
  const diag = customProviderDiagnostics();
  els.customCapabilitySummary.textContent = diag.summary;
  els.customCapabilityDetail.textContent = diag.detail;
  els.customCapabilityWarnings.innerHTML = diag.warnings.length
    ? `<ul>${diag.warnings.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
    : "";
}

function renderProviderMatrix() {
  const providerRows = providerMatrixRows();
  if (!providerRows.length) {
    els.providerMatrix.innerHTML = `<div class="empty-state">当前还没有 provider 数据。</div>`;
    return;
  }
  els.providerMatrix.innerHTML = `
    <div class="usage-table-block">
      <div class="usage-grid">
        <div class="usage-row header">
          <span>Provider</span><span>协议</span><span>鉴权</span><span>Claude 可见</span><span>图片输入</span><span>模型示例</span>
        </div>
        ${providerRows.map((row) => `
          <div class="usage-row">
            <span>${escapeHtml(row.name)}</span>
            <span>${escapeHtml(row.apis)}</span>
            <span>${escapeHtml(row.authModes)}</span>
            <span>${escapeHtml(row.claudeVisibility)}</span>
            <span>${escapeHtml(row.imageSupport)}</span>
            <span>${escapeHtml(row.examples)}</span>
          </div>
        `).join("")}
      </div>
    </div>
  `;
}

async function restoreSnapshot(fileName) {
  const sections = Array.from(
    els.snapshotList.querySelectorAll(`input[data-file-name="${escapeAttributeSelector(fileName)}"]:checked`),
  ).map((input) => input.dataset.snapshotSection);
  if (!sections.length) {
    showToast("请至少勾选一个要恢复的配置区块。");
    return;
  }
  if (!window.confirm(`确认从快照 ${fileName} 恢复：${sections.join("、")}？`)) {
    showToast("已取消恢复快照。");
    return;
  }
  const result = await api.restoreConfigSnapshot({ fileName, sections });
  await refresh();
  showToast(`已从快照恢复：${(result?.restored || []).join("、")}`);
}

async function showSnapshotDetail(fileName) {
  snapshotDetail = await api.getConfigSnapshot(fileName);
  els.snapshotDetailPanel.classList.remove("hidden");
  renderSnapshotDetail();
}

function renderSnapshotDetail() {
  if (!snapshotDetail) {
    return;
  }
  const selectionDiff = diffSelection(snapshotDetail.selection || [], state.selectedModelIds || []);
  const optionsDiff = diffDesktopOptions(snapshotDetail.desktopOptions || {}, state.desktopOptions || {});
  const customDiff = diffCustomModels(snapshotDetail.customModels || [], state.customModels || []);
  const changedCount = [selectionDiff, optionsDiff, customDiff].filter((item) => item.changed).length;

  els.snapshotDetailTitle.textContent = `快照详情：${snapshotDetail.fileName || "snapshot"}`;
  els.snapshotDetailMeta.textContent = [
    snapshotDetail.createdAt ? `时间 ${formatTime(snapshotDetail.createdAt)}` : "",
    snapshotDetail.appVersion ? `版本 ${snapshotDetail.appVersion}` : "",
    snapshotDetail.mode ? `模式 ${snapshotDetail.mode}` : "",
    `差异区块 ${changedCount}/3`,
  ].filter(Boolean).join(" · ");

  const rows = [
    renderDiffRow("模型草稿", selectionDiff),
    renderDiffRow("桌面选项", optionsDiff),
    renderDiffRow("自定义模型", customDiff),
  ].join("");

  els.snapshotDiff.innerHTML = `
    <div class="usage-table-block">
      <div class="usage-grid">
        <div class="usage-row header">
          <span>区块</span><span>是否变化</span><span>差异预览</span><span>建议</span>
        </div>
        ${rows}
      </div>
    </div>
  `;
}

function renderDiffRow(label, diff) {
  const status = diff.changed ? "有变化" : "一致";
  const tagClass = diff.changed ? "" : "ok";
  return `
    <div class="usage-row">
      <span>${escapeHtml(label)}</span>
      <span><span class="tag ${tagClass}">${escapeHtml(status)}</span></span>
      <span class="diff-cell">${escapeHtml(diff.preview)}</span>
      <span>${escapeHtml(diff.hint)}</span>
    </div>
  `;
}

function diffSelection(snapshotIds = [], currentIds = []) {
  const snapshot = snapshotIds.map((id) => modelMap().get(id)?.displayName || id).filter(Boolean);
  const current = currentIds.map((id) => modelMap().get(id)?.displayName || id).filter(Boolean);
  const changed = snapshot.join("|") !== current.join("|");
  return {
    changed,
    preview: changed
      ? `当前：${current.join("、") || "未选择"} → 快照：${snapshot.join("、") || "未选择"}`
      : `均为：${current.join("、") || "未选择"}`,
    hint: "如果模型栏顺序乱了，只恢复“模型”区块即可。",
  };
}

function diffDesktopOptions(snapshot = {}, current = {}) {
  const rows = [
    {
      key: "bypassSystemProxy",
      label: "代理绕过",
      format: (value) => (Boolean(value) ? "开" : "关"),
    },
    {
      key: "claudeFileProxyMode",
      label: "Claude 文件代理",
      format: (value) => (String(value || "compat") === "strict" ? "strict" : "compat"),
    },
  ];
  const diffs = rows.filter((row) => row.format(snapshot?.[row.key]) !== row.format(current?.[row.key]));
  const changed = diffs.length > 0;
  const preview = rows
    .map((row) => {
      const from = row.format(current?.[row.key]);
      const to = row.format(snapshot?.[row.key]);
      const marker = from === to ? " " : "*";
      return `${marker} ${row.label}: 当前 ${from} → 快照 ${to}`;
    })
    .join("\n");
  return {
    changed,
    preview,
    hint: "只想恢复本应用行为时，勾选“选项”即可；不会改动你的历史对话。",
  };
}

function diffCustomModels(snapshotModels = [], currentModels = []) {
  const snapshotList = Array.isArray(snapshotModels) ? snapshotModels : [];
  const currentList = Array.isArray(currentModels) ? currentModels : [];
  const snapshotById = new Map(snapshotList.map((m) => [String(m?.presetId || ""), m]).filter(([id]) => id));
  const currentById = new Map(currentList.map((m) => [String(m?.presetId || ""), m]).filter(([id]) => id));

  const added = [];
  const removed = [];
  const modified = [];

  for (const [id, model] of snapshotById) {
    if (!currentById.has(id)) {
      added.push(displayNameForCustomModel(model));
      continue;
    }
    const currentModel = currentById.get(id);
    const before = fingerprintCustomModel(currentModel);
    const after = fingerprintCustomModel(model);
    if (before !== after) {
      modified.push(displayNameForCustomModel(model));
    }
  }
  for (const [id, model] of currentById) {
    if (!snapshotById.has(id)) {
      removed.push(displayNameForCustomModel(model));
    }
  }

  const changed = added.length > 0 || removed.length > 0 || modified.length > 0;
  const previewLines = [];
  previewLines.push(`当前 ${currentList.length} 个 → 快照 ${snapshotList.length} 个`);
  previewLines.push(`新增: ${added.length ? added.join("、") : "无"}`);
  previewLines.push(`删除: ${removed.length ? removed.join("、") : "无"}`);
  previewLines.push(`变更: ${modified.length ? modified.join("、") : "无"}`);
  return {
    changed,
    preview: previewLines.join("\n"),
    hint: "适合恢复自定义 provider 或图片输入开关等能力配置。",
  };
}

function displayNameForCustomModel(model = {}) {
  return String(model.displayName || model.model || model.presetId || "未命名").trim();
}

function fingerprintCustomModel(model = {}) {
  const baseUrl = String(model.baseUrl || "").trim();
  const api = String(model.api || "").trim();
  const upstreamModel = String(model.model || "").trim();
  const displayName = String(model.displayName || "").trim();
  const modalities = Array.isArray(model.inputModalities) ? model.inputModalities.slice().sort().join(",") : "";
  return [displayName, upstreamModel, baseUrl, api, modalities].join("|");
}

function escapeAttributeSelector(value) {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(String(value || ""));
  }
  return String(value || "").replace(/["\\]/g, "\\$&");
}

function renderSecretStorage() {
  const info = state.secretStorage || {};
  const encrypted = Boolean(info.encrypted);
  const available = Boolean(info.available);
  const migrationRecommended = Boolean(info.migrationRecommended);
  const backend = info.backend || "plain-json";

  els.secretStorageStatus.textContent = encrypted
    ? `当前密钥已使用 ${backend} 加密保存`
    : available
      ? "检测到当前密钥仍是明文回退存储"
      : "当前环境没有可用的系统加密存储";
  els.secretStorageHint.textContent = encrypted
    ? "新的 API Key 会继续落到本机加密后端。导出的诊断快照不会包含明文密钥。"
    : available
      ? "建议点击“迁移到加密存储”，把已有明文 secrets 重新写入本机加密后端。"
      : "如果以后在完整 Electron 环境中启用了 safeStorage，可以再迁移到系统级加密存储。";
  els.migrateSecrets.classList.toggle("hidden", !migrationRecommended);
}

function renderClaudeDiagnostics() {
  const diagnostics = state.claudeDiagnostics || {};
  const compatibleRoutes = Array.isArray(diagnostics.compatibleRoutes) ? diagnostics.compatibleRoutes : [];
  const excludedRoutes = Array.isArray(diagnostics.excludedRoutes) ? diagnostics.excludedRoutes : [];
  const directReasoningRoutes = compatibleRoutes.filter(supportsStructuredReasoningRoute);
  const warnings = claudeRouteWarnings(compatibleRoutes);

  els.claudeCompatibleCount.textContent = formatNumber(compatibleRoutes.length);
  els.claudeExcludedCount.textContent = formatNumber(excludedRoutes.length);
  els.claudeFileProxySummary.textContent = diagnostics.fileProxyMode === "strict" ? "严格" : "兼容";
  els.claudeReasoningSummary.textContent = `${formatNumber(directReasoningRoutes.length)} / ${formatNumber(compatibleRoutes.length || 0)}`;
  els.claudeFileProxyHint.textContent = diagnostics.fileProxyMode === "strict"
    ? "严格模式会在 Router 侧直接拒绝不兼容的 document / file / image(file_id) 输入，适合安全边界要求更高的团队。"
    : "兼容模式会尽量保留 document / file 的元信息并继续转发，适合先把企业网关跑通。";
  els.claudeRouteWarnings.innerHTML = warnings.length
    ? `<div class="notice"><strong>需要留意的配置</strong><ul>${warnings.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul></div>`
    : "";

  if (!compatibleRoutes.length) {
    els.claudeRouteDiagnostics.innerHTML = `<div class="empty-state">当前没有可供 Claude Code 使用的 API 路由。请先选择并保存至少一个 API 模型。</div>`;
    return;
  }

  const cards = compatibleRoutes.map((route) => {
    const aliases = Array.isArray(route.aliases) && route.aliases.length ? route.aliases.join("、") : "无";
    const inputModalities = Array.isArray(route.inputModalities) && route.inputModalities.length
      ? route.inputModalities.join(" / ")
      : "text";
    const reasoningMode = supportsStructuredReasoningRoute(route)
      ? "结构化 reasoning"
      : "兼容保真文本";
    const fileProxyMode = route.anthropicFileProxy?.mode === "strict" ? "严格" : "兼容";
    const providerLabel = route.provider || route.providerId || "-";
    const extra = [
      route.maxToolContinuationTurns ? `工具续转 ${route.maxToolContinuationTurns} 回合` : "",
      route.contextWindow ? `上下文 ${formatNumber(route.contextWindow)}` : "",
    ].filter(Boolean).join(" · ");
    return `
      <article class="panel">
        <div class="panel-header">
          <div>
            <h3>${escapeHtml(route.displayName || route.id)}</h3>
            <p>${escapeHtml(providerLabel)} · ${escapeHtml(route.model || "-")} · ${escapeHtml(route.api || "-")}</p>
          </div>
          <span class="tag ok">${escapeHtml(fileProxyMode)}</span>
        </div>
        <div class="usage-table-block">
          <div class="usage-grid">
            <div class="usage-row header">
              <span>Claude 别名</span><span>文件代理</span><span>Reasoning</span><span>输入模态</span><span>补充</span>
            </div>
            <div class="usage-row">
              <span>${escapeHtml(aliases)}</span>
              <span>${escapeHtml(fileProxyMode)}</span>
              <span>${escapeHtml(reasoningMode)}</span>
              <span>${escapeHtml(inputModalities)}</span>
              <span>${escapeHtml(extra || "-")}</span>
            </div>
          </div>
        </div>
      </article>
    `;
  });

  const excluded = excludedRoutes.length
    ? `
      <article class="panel">
        <div class="panel-header">
          <div>
            <h3>当前排除的路由</h3>
            <p>这些路由不会暴露给 Claude Code，用来避免误走订阅模型或不兼容接口。</p>
          </div>
        </div>
        <div class="usage-table-block">
          <div class="usage-grid">
            <div class="usage-row header">
              <span>显示名</span><span>接口</span><span>认证</span><span>原因</span><span>上游模型</span>
            </div>
            ${excludedRoutes.map((route) => `
              <div class="usage-row">
                <span>${escapeHtml(route.displayName || route.id)}</span>
                <span>${escapeHtml(route.api || "-")}</span>
                <span>${escapeHtml(route.authMode || "-")}</span>
                <span>${escapeHtml(claudeExcludeReason(route))}</span>
                <span>${escapeHtml(route.model || "-")}</span>
              </div>
            `).join("")}
          </div>
        </div>
      </article>
    `
    : "";

  els.claudeRouteDiagnostics.innerHTML = `${cards.join("")}${excluded}`;
}

function renderUsage() {
  const summary = state.usageSummary || emptyUsageSummary();
  const events = state.usageEvents || [];
  els.statCalls.textContent = formatNumber(summary.totalCalls || 0);
  els.statTokens.textContent = formatNumber(summary.totalTokens || 0);
  els.statPrompt.textContent = formatNumber(summary.promptTokens || 0);
  els.statCompletion.textContent = formatNumber(summary.completionTokens || 0);
  renderUsageChart(summary.byModel || []);
  renderUsageTableStable(summary.byModel || [], events);
}

function renderOverviewUsage() {
  const latest = state.usageSummary?.latest;
  if (!latest) {
    els.latestUsage.textContent = "暂无";
    return;
  }
  els.latestUsage.textContent = `${displayRoute(latest.route || latest.codexModel)} · ${latest.status || "unknown"} · ${formatNumber(latest.totalTokens || 0)} token`;
}

function renderUsageChart(rows) {
  if (!rows.length) {
    els.usageChart.innerHTML = `<div class="empty-state">还没有调用记录。启动 Router 后，在 Codex 里对话一次，这里会显示每个模型的调用量。</div>`;
    return;
  }
  const maxTokens = Math.max(...rows.map((row) => row.totalTokens || 0));
  const maxCalls = Math.max(...rows.map((row) => row.calls || 0), 1);
  els.usageChart.innerHTML = rows
    .map((row) => {
      const value = maxTokens > 0 ? row.totalTokens : row.calls;
      const max = maxTokens > 0 ? maxTokens : maxCalls;
      const width = Math.max(5, Math.ceil(((value / max) * 100) / 5) * 5);
      const label = maxTokens > 0 ? `${formatNumber(row.totalTokens)} token` : `${formatNumber(row.calls)} 次`;
      return `
        <div class="usage-bar">
          <div class="usage-bar-head">
            <strong>${escapeHtml(displayRoute(row.route))}</strong>
            <span>${escapeHtml(row.upstreamModel || "-")} · ${label}</span>
          </div>
          <div class="bar-track"><span class="w-${width}"></span></div>
        </div>
      `;
    })
    .join("");
}

function renderUsageTable(rows, events) {
  const modelRows = rows.length
    ? rows
        .map(
          (row) => `
            <div class="usage-row">
              <span>${escapeHtml(displayRoute(row.route))}</span>
              <span>${escapeHtml(row.upstreamModel || "-")}</span>
              <span>${escapeHtml(row.api || "-")}</span>
              <span>${formatNumber(row.calls)}</span>
              <span>${formatNumber(row.promptTokens)}</span>
              <span>${formatNumber(row.completionTokens)}</span>
              <span>${formatNumber(row.totalTokens)}</span>
              <span>${row.errors ? `${row.errors} 错误：${escapeHtml(row.lastError || row.lastStatus || "")}` : row.lastStatus || "-"}</span>
              <span>${formatTime(row.lastAt)}</span>
            </div>
          `,
        )
        .join("")
    : `<div class="empty-state">暂无模型汇总。</div>`;
  const eventRows = events.length
    ? events
        .slice(0, 40)
        .map(
          (event) => `
            <div class="usage-row recent">
              <span>${escapeHtml(displayRoute(event.route))}</span>
              <span>${escapeHtml(event.upstreamModel || "-")}</span>
              <span>${escapeHtml(event.api || "-")}</span>
              <span>${event.status && event.status >= 400 ? `${event.status} ${escapeHtml(event.error || "")}` : event.status || "-"}</span>
              <span>${formatNumber(event.promptTokens)}</span>
              <span>${formatNumber(event.completionTokens)}</span>
              <span>${formatNumber(event.totalTokens)}</span>
              <span>${formatDuration(event.durationMs)}</span>
              <span>${formatTime(event.finishedAt || event.startedAt)}</span>
            </div>
          `,
        )
        .join("")
    : `<div class="empty-state">暂无明细记录。</div>`;
  els.usageTable.innerHTML = `
    <h3>按模型汇总</h3>
    <div class="usage-grid header">
      <span>当前显示名</span><span>实际上游模型</span><span>接口</span><span>次数</span><span>输入</span><span>输出</span><span>总量</span><span>状态</span><span>最近时间</span>
    </div>
    <div class="usage-grid">${modelRows}</div>
    <h3>最近请求</h3>
    <div class="usage-grid header">
      <span>当前显示名</span><span>实际上游模型</span><span>接口</span><span>状态</span><span>输入</span><span>输出</span><span>总量</span><span>耗时</span><span>时间</span>
    </div>
    <div class="usage-grid">${eventRows}</div>
  `;
}

function renderUsageTableStable(rows, events) {
  const modelRows = rows.length
    ? rows
        .map(
          (row) => `
            <div class="usage-row">
              <span>${escapeHtml(displayRoute(row.route))}</span>
              <span>${escapeHtml(row.upstreamModel || "-")}</span>
              <span>${escapeHtml(row.api || "-")}</span>
              <span>${formatNumber(row.calls)}</span>
              <span>${formatNumber(row.promptTokens)}</span>
              <span>${formatNumber(row.completionTokens)}</span>
              <span>${formatNumber(row.totalTokens)}</span>
              <span>${row.errors ? `${row.errors} 错误：${escapeHtml(row.lastError || row.lastStatus || "")}` : row.lastStatus || "-"}</span>
              <span>${formatTime(row.lastAt)}</span>
            </div>
          `,
        )
        .join("")
    : `<div class="empty-state">暂无模型汇总。</div>`;
  const eventRows = events.length
    ? events
        .slice(0, 40)
        .map(
          (event) => `
            <div class="usage-row recent">
              <span>${escapeHtml(displayRoute(event.route))}</span>
              <span>${escapeHtml(event.upstreamModel || "-")}</span>
              <span>${escapeHtml(event.api || "-")}</span>
              <span>${event.status && event.status >= 400 ? `${event.status} ${escapeHtml(event.error || "")}` : event.status || "-"}</span>
              <span>${formatNumber(event.promptTokens)}</span>
              <span>${formatNumber(event.completionTokens)}</span>
              <span>${formatNumber(event.totalTokens)}</span>
              <span>${formatDuration(event.durationMs)}</span>
              <span>${formatTime(event.finishedAt || event.startedAt)}</span>
            </div>
          `,
        )
        .join("")
    : `<div class="empty-state">暂无明细记录。</div>`;
  els.usageTable.innerHTML = `
    <h3>按模型汇总</h3>
    <div class="usage-table-block">
      <div class="usage-grid">
        <div class="usage-row header">
          <span>当前显示名</span><span>实际上游模型</span><span>接口</span><span>次数</span><span>输入</span><span>输出</span><span>总量</span><span>状态</span><span>最近时间</span>
        </div>
        ${modelRows}
      </div>
    </div>
    <h3>最近请求</h3>
    <div class="usage-table-block">
      <div class="usage-grid">
        <div class="usage-row header">
          <span>当前显示名</span><span>实际上游模型</span><span>接口</span><span>状态</span><span>输入</span><span>输出</span><span>总量</span><span>耗时</span><span>时间</span>
        </div>
        ${eventRows}
      </div>
    </div>
  `;
}

async function runAction(button, fn) {
  try {
    if (button) {
      button.disabled = true;
      button.classList.add("loading");
    }
    await fn();
  } catch (error) {
    const message = error?.message || String(error);
    showToast(message, "error");
    console.error(error);
  } finally {
    if (button) {
      button.disabled = false;
      button.classList.remove("loading");
    }
  }
}

function keySummaryInfo() {
  const diagnostics = state.diagnostics;
  if (diagnostics) {
    const invalidBaseUrls = diagnostics.invalidBaseUrls || [];
    const missingApiKeys = diagnostics.missingApiKeys || [];
    if (invalidBaseUrls.length) {
      return {
        needed: diagnostics.apiKeyRoutes || 0,
        saved: diagnostics.savedApiKeyRoutes || 0,
        text: `发现 ${invalidBaseUrls.length} 个地址错误`,
        detail: invalidBaseUrls
          .map((item) => `${item.displayName || item.id}: ${item.baseUrl || "Base URL 为空"}`)
          .join("；"),
      };
    }
    if (missingApiKeys.length) {
      return {
        needed: diagnostics.apiKeyRoutes || 0,
        saved: diagnostics.savedApiKeyRoutes || 0,
        text: `还缺 ${missingApiKeys.length} 个 API Key`,
        detail: missingApiKeys
          .map((item) => `${item.displayName || item.id}: ${item.apiKeyEnv || "API Key"}`)
          .join("；"),
      };
    }
    if (!diagnostics.apiKeyRoutes) {
      return {
        needed: 0,
        saved: 0,
        text: "当前选择无需 API Key",
        detail: "GPT 订阅模型会使用 Codex/OpenAI 登录态。",
      };
    }
    return {
      needed: diagnostics.apiKeyRoutes,
      saved: diagnostics.savedApiKeyRoutes,
      text: "所需 API Key 已全部保存",
      detail: `已选 ${diagnostics.apiKeyRoutes} 个 API 模型，密钥已准备好。`,
    };
  }

  const needed = new Set();
  const modelsById = modelMap();
  for (const id of draftSelection) {
    const model = modelsById.get(id);
    const provider = providerFor(model?.providerId);
    if (model?.authMode === "api_key" && (model.apiKeyEnv || model.keyEnv || provider?.keyEnv)) {
      needed.add(model.apiKeyEnv || model.keyEnv || provider.keyEnv);
    }
  }
  const saved = [...needed].filter((key) => state.secretStatus?.[key]).length;
  const missing = needed.size - saved;
  const text = needed.size === 0
    ? "当前选择无需 API Key"
    : missing === 0
      ? "所需 API Key 已全部保存"
      : `还缺 ${missing} 个 API Key`;
  return {
    needed: needed.size,
    saved,
    text,
    detail:
      needed.size === 0
        ? "GPT 订阅模型会使用 Codex/OpenAI 登录态。"
        : "只看当前模型栏里 DeepSeek、Kimi 等 API 模型需要的密钥。",
  };
}

function supportsStructuredReasoningRoute(route = {}) {
  const text = [
    route.provider,
    route.providerId,
    route.model,
    route.id,
    route.baseUrl,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return ["deepseek", "minimax", "zhipu", "glm", "bigmodel"].some((token) => text.includes(token));
}

function claudeExcludeReason(route = {}) {
  if (route.authMode === "codex_openai") {
    return "订阅路由不会暴露给 Claude";
  }
  if (route.api !== "chat_completions") {
    return "Claude 本地入口当前只接 Chat Completions";
  }
  return "不满足 Claude 可用条件";
}

function claudeRouteWarnings(routes = []) {
  const warnings = [];
  const aliasOwners = new Map();
  const modelOwners = new Map();

  for (const route of routes) {
    const label = route.displayName || route.id || "未命名路由";
    const modelKey = String(route.model || "").trim().toLowerCase();
    if (modelKey) {
      if (modelOwners.has(modelKey)) {
        warnings.push(`路由 “${label}” 和 “${modelOwners.get(modelKey)}” 指向同一个上游模型 ${route.model}，对外展示时容易让用户误以为它们不同。`);
      } else {
        modelOwners.set(modelKey, label);
      }
    }
    for (const alias of Array.isArray(route.aliases) ? route.aliases : []) {
      const key = String(alias || "").trim().toLowerCase();
      if (!key) {
        continue;
      }
      if (aliasOwners.has(key)) {
        warnings.push(`Claude 别名 “${alias}” 同时落在 “${aliasOwners.get(key)}” 和 “${label}” 上，建议只保留一个。`);
      } else {
        aliasOwners.set(key, label);
      }
    }
  }

  return warnings;
}

function customProviderDiagnostics() {
  const providerLabel = value("#customProviderName");
  const displayName = value("#customDisplayName");
  const modelName = value("#customModelName");
  const baseUrl = value("#customBaseUrl");
  const apiType = value("#customApiType");
  const imageInput = els.customImageInput.checked;
  const keyUrl = value("#customKeyUrl");
  const warnings = [];
  const currentPresetId = editingCustomPresetId;
  const others = (state.modelPresets || []).filter((model) => model.presetId !== currentPresetId);

  if (!providerLabel || !displayName || !modelName || !baseUrl) {
    return {
      summary: "先把服务商名称、显示名、模型名和 Base URL 填完整",
      detail: "填完整后，这里会估算它更适合给 Codex、Claude 还是仅建议实验接入。",
      warnings,
    };
  }

  if (!/^https?:\/\//i.test(baseUrl)) {
    warnings.push("Base URL 看起来不是 http(s) 地址，保存后大概率无法正常请求。");
  } else {
    try {
      const url = new URL(baseUrl);
      if (url.protocol !== "https:") {
        warnings.push("当前 Base URL 不是 https；如果要对外给用户使用，建议优先换成 https。");
      }
      if (!/\/v\d?$/i.test(url.pathname) && !/\/v1\//i.test(url.pathname)) {
        warnings.push("Base URL 末尾看起来不像常见的 OpenAI-compatible `/v1` 路径，建议再确认一次。");
      }
    } catch {
      warnings.push("Base URL 当前无法解析，请检查格式。");
    }
  }
  if (!keyUrl) {
    warnings.push("建议补一个获取 API Key 的链接，方便后续交给别人维护。");
  }
  const duplicateDisplay = others.find((model) => model.displayName === displayName);
  if (duplicateDisplay) {
    warnings.push(`显示名 “${displayName}” 已被现有模型使用，模型栏里容易混淆。`);
  }
  const duplicateBaseUrl = others.find((model) => String(model.baseUrl || "").trim() === baseUrl);
  if (duplicateBaseUrl) {
    warnings.push(`Base URL 与现有模型 “${duplicateBaseUrl.displayName}” 相同，建议确认是否真的要作为独立 provider 暴露。`);
  }
  if (apiType === "responses") {
    warnings.push("Responses 类型更适合给 Codex；Claude 本地入口当前不会直接暴露这类自定义模型。");
  }
  if (!imageInput) {
    warnings.push("当前会把它当作纯文本模型；如果服务商支持图片输入，记得勾上“允许图片上传”。");
  }

  return {
    summary: apiType === "chat_completions"
      ? "预估：可以接入 Codex，并有机会暴露给 Claude"
      : "预估：更适合作为 Codex 专用自定义模型",
    detail: [
      `接口类型：${apiType === "chat_completions" ? "Chat Completions" : "Responses"}`,
      `图片输入：${imageInput ? "开" : "关"}`,
      `Claude 可见性：${apiType === "chat_completions" ? "潜在可见" : "不可见"}`,
    ].join(" · "),
    warnings,
  };
}

function draftDiffSummary(currentIds = [], nextIds = []) {
  const current = currentIds.map((id) => modelMap().get(id)?.displayName || id).filter(Boolean);
  const next = nextIds.map((id) => modelMap().get(id)?.displayName || id).filter(Boolean);
  if (current.join("|") === next.join("|")) {
    return "当前草稿和已保存配置一致。";
  }
  return `当前：${current.join("、") || "未选择"} → 保存后：${next.join("、") || "未选择"}`;
}

function updatePhaseLabel(phase = "idle") {
  if (phase === "available") {
    return "发现新版本";
  }
  if (phase === "up_to_date") {
    return "已是最新";
  }
  if (phase === "downloading") {
    return "正在准备";
  }
  if (phase === "ready_to_install") {
    return "等待重启安装";
  }
  if (phase === "unsupported") {
    return "当前平台不支持";
  }
  if (phase === "error") {
    return "检查失败";
  }
  return "未检查";
}

function configChangeLabel(action = "idle") {
  if (action === "save_selection") {
    return "已保存模型草稿";
  }
  if (action === "save_options") {
    return "已保存桌面选项";
  }
  if (action === "apply_codex") {
    return "已写入 Codex 配置";
  }
  if (action === "initialize_codex") {
    return "已初始化 Codex 配置";
  }
  if (action === "restore_codex") {
    return "已恢复 Codex 配置";
  }
  if (action === "apply_claude") {
    return "已写入 Claude 配置";
  }
  if (action === "initialize_claude") {
    return "已初始化 Claude 配置";
  }
  if (action === "restore_claude") {
    return "已恢复 Claude 配置";
  }
  if (action === "apply_codex_rollback" || action === "initialize_codex_rollback" || action === "restore_codex_rollback") {
    return "已回滚 Codex 配置";
  }
  if (action === "apply_claude_rollback" || action === "initialize_claude_rollback" || action === "restore_claude_rollback") {
    return "已回滚 Claude 配置";
  }
  if (action === "select_mode") {
    return "已切换模型模式";
  }
  return "尚无配置变更";
}

function updateRecoveryHint(status = {}) {
  if (status.phase === "error") {
    return "如果检查或安装失败，先确认网络能访问发布源，再打开更新目录查看已下载文件；问题仍在时，重新点一次“检查更新”，并把导出的诊断快照一起发出来。";
  }
  if (status.phase === "ready_to_install") {
    return "安装包已经准备好。接下来程序会自动退出并重启；如果中途被拦截，先打开更新目录确认脚本和压缩包都在。";
  }
  if (status.phase === "downloading") {
    return "正在准备更新。若长时间停留在这个状态，可以稍后重试，或打开更新目录查看是否已有下载残留。";
  }
  if (status.phase === "available") {
    return "如果决定更新，建议先导出一份诊断快照并确认当前模型配置已保存，再执行安装。";
  }
  if (status.phase === "up_to_date") {
    return "当前已经是最新版本；如果你怀疑更新异常，可以重新检查一次，确认来源主机和目标安装包是否正常。";
  }
  return "更新失败时，这里会显示建议的恢复和重试路径。";
}

function providerMatrixRows() {
  const groups = new Map();
  for (const model of state.modelPresets || []) {
    const key = model.providerId || model.providerName || model.provider || "unknown";
    if (!groups.has(key)) {
      groups.set(key, {
        name: model.providerName || providerName(model.providerId) || key,
        apis: new Set(),
        authModes: new Set(),
        claudeVisible: 0,
        imageSupport: 0,
        examples: [],
      });
    }
    const row = groups.get(key);
    row.apis.add(model.api === "responses" ? "Responses" : "Chat");
    row.authModes.add(model.authMode === "codex_openai" ? "登录态" : "API Key");
    if (model.api === "chat_completions" && model.authMode === "api_key") {
      row.claudeVisible += 1;
    }
    if (modelSupportsImage(model)) {
      row.imageSupport += 1;
    }
    if (row.examples.length < 3) {
      row.examples.push(model.displayName);
    }
  }
  return Array.from(groups.values()).map((row) => ({
    name: row.name,
    apis: Array.from(row.apis).join(" / "),
    authModes: Array.from(row.authModes).join(" / "),
    claudeVisibility: row.claudeVisible ? `${row.claudeVisible} 个模型可见` : "不可见",
    imageSupport: row.imageSupport ? `${row.imageSupport} 个支持` : "无",
    examples: row.examples.join("、"),
  }));
}

function renderLogs(logs) {
  els.logOutput.textContent = logs.length
    ? logs.join("\n")
    : "暂无日志。启动 Router 或点击操作按钮后，这里会显示执行结果。";
  els.logOutput.scrollTop = els.logOutput.scrollHeight;
}

function showToast(message, type = "success") {
  els.toast.textContent = message;
  els.toast.className = `toast ${type}`;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    els.toast.classList.add("hidden");
  }, 3600);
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

function groupByProvider(models) {
  const groups = new Map();
  for (const model of models) {
    if (!groups.has(model.providerId)) {
      groups.set(model.providerId, []);
    }
    groups.get(model.providerId).push(model);
  }
  return [...groups.entries()];
}

function providerFor(providerId) {
  return (state.providers || []).find((provider) => provider.id === providerId);
}

function providerName(providerId) {
  return providerFor(providerId)?.shortName || providerFor(providerId)?.name || providerId || "-";
}

function modelMap() {
  return new Map((state.modelPresets || []).map((model) => [model.presetId, model]));
}

function displayRoute(route) {
  const configured = (state.models || []).find((item) => item.id === route);
  if (configured?.displayName) {
    return configured.displayName;
  }
  const slot = (state.modelSlots || []).find((item) => item.id === route);
  return slot?.label || route || "-";
}

function value(selector) {
  return document.querySelector(selector).value.trim();
}

function setValue(selector, value) {
  document.querySelector(selector).value = value || "";
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("zh-CN");
}

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "大小未知";
  }
  const units = ["B", "KB", "MB", "GB"];
  let size = bytes;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function formatTime(value) {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString("zh-CN", { hour12: false });
}

function formatDuration(value) {
  if (!Number.isFinite(value)) {
    return "-";
  }
  if (value < 1000) {
    return `${value} ms`;
  }
  return `${(value / 1000).toFixed(1)} s`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
