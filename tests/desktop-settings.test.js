import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  __setSecretStorageForTests,
  MODE_ALL_API,
  MODE_HYBRID,
  MODEL_PRESETS,
  applyClaudeConfig,
  applyCodexConfig,
  buildClaudeSettings,
  buildRouterConfigFromSelection,
  buildCodexToml,
  claudeConfigDiagnostics,
  claudeConfigPath,
  detectModeFromConfig,
  ensureRouterConfig,
  loadDesktopOptions,
  providerCatalog,
  prepareRouterStartConfig,
  readRouterConfig,
  readCustomModels,
  recoverCodexHistoryAccess,
  removeCustomModel,
  restoreClaudeConfig,
  restoreCodexConfig,
  routerConfigPath,
  routerConfigDiagnostics,
  routerRuntimeEnv,
  readModelImageGenerationOverrides,
  saveModelImageInputOverride,
  saveModelImageGenerationOverride,
  saveCustomModel,
  saveDesktopOptions,
  saveSelection,
  saveSecrets,
  secretStorageInfo,
  secretValue,
  secretStatus,
  supportDiagnostics,
  syncCodexBridgeConversationProviders,
  writeRouterConfigFromSelection,
} from "../desktop/settings.mjs";

test("detectModeFromConfig distinguishes all-api and hybrid", () => {
  assert.equal(detectModeFromConfig({}), MODE_ALL_API);
  assert.equal(detectModeFromConfig({ mode: MODE_ALL_API, clientAuth: { allowOpenAiBearer: true } }), MODE_ALL_API);
  assert.equal(detectModeFromConfig({ mode: MODE_HYBRID, clientAuth: { allowOpenAiBearer: false } }), MODE_HYBRID);
  assert.equal(
    detectModeFromConfig({ clientAuth: { allowOpenAiBearer: true } }),
    MODE_HYBRID,
  );
});

test("buildCodexToml uses built-in OpenAI provider in all-api mode", () => {
  const rootDir = path.join(os.tmpdir(), "codex-bridge-router");
  const toml = buildCodexToml({
    rootDir,
    mode: MODE_ALL_API,
    port: 15722,
  });

  const expectedCatalogPath = path.resolve(rootDir, "model-catalog.json").replaceAll("\\", "/");
  assert.match(toml, /model_provider = "openai"/);
  assert.match(toml, /openai_base_url = "http:\/\/localhost:15722\/v1"/);
  assert.doesNotMatch(toml, /experimental_bearer_token/);
  assert.doesNotMatch(toml, /requires_openai_auth/);
  assert.doesNotMatch(toml, /supports_websockets/);
  assert.doesNotMatch(toml, /\[model_providers\.codex-bridge]/);
  assert.match(toml, new RegExp(`model_catalog_json = "${escapeRegExp(expectedCatalogPath)}"`));
});

test("buildCodexToml keeps the built-in OpenAI provider in hybrid mode", () => {
  const toml = buildCodexToml({
    rootDir: path.join(os.tmpdir(), "codex-bridge-router"),
    mode: MODE_HYBRID,
    port: 15722,
  });

  assert.match(toml, /model_provider = "openai"/);
  assert.match(toml, /openai_base_url = "http:\/\/localhost:15722\/v1"/);
  assert.doesNotMatch(toml, /requires_openai_auth/);
  assert.doesNotMatch(toml, /supports_websockets/);
  assert.doesNotMatch(toml, /\[model_providers\.codex-bridge]/);
  assert.doesNotMatch(toml, /experimental_bearer_token/);
});

test("buildCodexToml keeps Codex desktop history on the built-in provider", () => {
  const toml = buildCodexToml({
    rootDir: path.join(os.tmpdir(), "codex-bridge-router"),
    mode: MODE_HYBRID,
    port: 15722,
  });

  assert.match(toml, /model_provider = "openai"/);
  assert.doesNotMatch(toml, /model_provider = "codex-bridge"/);
  assert.doesNotMatch(toml, /\[model_providers\.codex-bridge]/);
});

test("buildCodexToml keeps Codex response storage enabled for history", () => {
  const toml = buildCodexToml({
    rootDir: path.join(os.tmpdir(), "codex-bridge-router"),
    mode: MODE_HYBRID,
    port: 15722,
  });

  assert.match(toml, /disable_response_storage = false/);
  assert.doesNotMatch(toml, /disable_response_storage = true/);
});

test("saveSecrets records only non-empty values", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "",
    MINIMAX_API_KEY: "  minimax-key  ",
  });

  assert.deepEqual(secretStatus(rootDir), {
    DEEPSEEK_API_KEY: false,
    MINIMAX_API_KEY: true,
    OPENAI_API_KEY: false,
    ZHIPUAI_API_KEY: false,
  });

  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "deepseek-key",
    MINIMAX_API_KEY: "",
  });

  assert.deepEqual(secretStatus(rootDir), {
    DEEPSEEK_API_KEY: true,
    MINIMAX_API_KEY: true,
    OPENAI_API_KEY: false,
    ZHIPUAI_API_KEY: false,
  });
});

test("routerConfigDiagnostics reports selected API routes missing provider keys", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "deepseek-key",
  });
  const diagnostics = routerConfigDiagnostics(rootDir, {
    models: [
      {
        id: "gpt-5.5",
        displayName: "GPT-5.5",
        api: "responses",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-5.5",
        authMode: "codex_openai",
      },
      {
        id: "gpt-5.4-mini",
        displayName: "DeepSeek V4 Pro",
        api: "chat_completions",
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-v4-pro",
        authMode: "api_key",
        apiKeyEnv: "DEEPSEEK_API_KEY",
      },
      {
        id: "gpt-5.2",
        displayName: "MiniMax M3",
        api: "chat_completions",
        baseUrl: "https://api.minimaxi.com/v1",
        model: "MiniMax-M3",
        authMode: "api_key",
        apiKeyEnv: "MINIMAX_API_KEY",
      },
    ],
  });

  assert.equal(diagnostics.ok, false);
  assert.equal(diagnostics.apiKeyRoutes, 2);
  assert.equal(diagnostics.savedApiKeyRoutes, 1);
  assert.deepEqual(diagnostics.missingApiKeys.map((item) => item.apiKeyEnv), ["MINIMAX_API_KEY"]);
  assert.match(diagnostics.missingApiKeys[0].displayName, /MiniMax/);
});

test("routerConfigDiagnostics reports invalid upstream base URLs", () => {
  const rootDir = makeTempProject();
  const diagnostics = routerConfigDiagnostics(rootDir, {
    models: [
      {
        id: "bad-url",
        displayName: "Bad URL",
        api: "chat_completions",
        baseUrl: "api.example.com/v1",
        model: "bad-model",
        authMode: "api_key",
        apiKey: "inline-key",
      },
    ],
  });

  assert.equal(diagnostics.ok, false);
  assert.deepEqual(diagnostics.invalidBaseUrls.map((item) => item.id), ["bad-url"]);
});

test("desktop options persist proxy bypass setting", () => {
  const rootDir = makeTempProject();

  assert.equal(loadDesktopOptions(rootDir).bypassSystemProxy, false);
  assert.match(loadDesktopOptions(rootDir).routerAuthToken, /^sk-local-codex-router-/);
  const saved = saveDesktopOptions(rootDir, {
    bypassSystemProxy: true,
    onboardingDismissedVersion: "0.1.0",
  });

  assert.equal(saved.bypassSystemProxy, true);
  assert.equal(loadDesktopOptions(rootDir).bypassSystemProxy, true);
  assert.equal(loadDesktopOptions(rootDir).onboardingDismissedVersion, "0.1.0");
  assert.equal(saved.routerAuthToken, loadDesktopOptions(rootDir).routerAuthToken);
});

test("routerRuntimeEnv disables system proxy when desktop option is enabled", () => {
  const rootDir = makeTempProject();
  saveDesktopOptions(rootDir, { bypassSystemProxy: true });

  const env = routerRuntimeEnv(rootDir, {
    PATH: "base-path",
    CODEXBRIDGE_DISABLE_SYSTEM_PROXY: "0",
  });

  assert.equal(env.PATH, "base-path");
  assert.equal(env.ROUTER_CONFIG, path.join(rootDir, "config", "router.config.json"));
  assert.equal(env.CODEXBRIDGE_SECRETS_FILE, path.join(rootDir, "config", "secrets.local.json"));
  assert.equal(env.CODEXBRIDGE_DISABLE_SYSTEM_PROXY, "1");
});

test("supportDiagnostics redacts keys and summarizes current config", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-bridge-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_hidden_history",
      modelProvider: "openai",
      title: "Hidden migrated thread",
      source: "vscode",
      threadSource: "user",
      archived: 1,
      hasUserEvent: 0,
    },
  ]);
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "sk-secret-value",
  });
  saveDesktopOptions(rootDir, { bypassSystemProxy: true });

  const diagnostics = supportDiagnostics(rootDir, {
    appVersion: "0.1.18",
    routerRunning: true,
    lastHealth: { ok: false, message: "connect ECONNREFUSED 127.0.0.1:15722" },
    config: {
      port: 15722,
      models: [
        {
          id: "gpt-5.4-mini",
          displayName: "DeepSeek V4 Pro",
          api: "chat_completions",
          baseUrl: "https://api.deepseek.com/v1",
          model: "deepseek-v4-pro",
          authMode: "api_key",
          apiKeyEnv: "DEEPSEEK_API_KEY",
        },
        {
          id: "gpt-5.2",
          displayName: "MiniMax M3",
          api: "chat_completions",
          baseUrl: "https://user:pass@api.minimaxi.com/v1?token=secret-token-123456",
          model: "MiniMax-M3",
          authMode: "api_key",
          apiKeyEnv: "MINIMAX_API_KEY",
        },
      ],
    },
    logs: [
      "[10:00:00] access POST /v1/responses host=localhost:15722 ua=Codex",
      "[10:00:01] req_a1234567 !! upstream route=gpt-5.2 status=502 error=fetch failed cause=UND_ERR_CONNECT_TIMEOUT",
      "[10:00:02] authorization=Bearer sk-sensitive-token",
    ],
    homeDir,
    chromiumSandboxEnabled: true,
  });

  assert.match(diagnostics.text, /CodexBridge Diagnostics/);
  assert.match(diagnostics.text, /version: 0\.1\.18/);
  assert.match(diagnostics.text, /routerRunning: true/);
  assert.match(diagnostics.text, /bypassSystemProxy: true/);
  assert.match(diagnostics.text, /chromiumSandboxEnabled: true/);
  assert.match(diagnostics.text, /Secrets diagnostics/);
  assert.match(diagnostics.text, /backend: plain-json/);
  assert.match(diagnostics.text, /DEEPSEEK_API_KEY: saved/);
  assert.match(diagnostics.text, /MINIMAX_API_KEY: missing/);
  assert.match(diagnostics.text, /MiniMax M3 -> MiniMax-M3/);
  assert.match(diagnostics.text, /Codex history diagnostics/);
  assert.match(diagnostics.text, /state_5\.sqlite: threads=1/);
  assert.match(diagnostics.text, /hiddenCandidates=1/);
  assert.match(diagnostics.text, /thread_hidden_history/);
  assert.match(diagnostics.text, /archived=1/);
  assert.match(diagnostics.text, /hasUserEvent=0/);
  assert.match(diagnostics.text, /UND_ERR_CONNECT_TIMEOUT/);
  assert.doesNotMatch(diagnostics.text, /sk-secret-value/);
  assert.doesNotMatch(diagnostics.text, /sk-sensitive-token/);
  assert.doesNotMatch(diagnostics.text, /user:pass/);
  assert.doesNotMatch(diagnostics.text, /secret-token-123456/);
  assert.match(diagnostics.text, /api\.minimaxi\.com/);
});

test("saveSecrets uses encrypted envelope when secret storage is available", () => {
  const rootDir = makeTempProject();
  __setSecretStorageForTests({
    backend: "fake-safe-storage",
    encryptString(value) {
      return Buffer.from(`enc:${value}`, "utf8").toString("base64");
    },
    decryptString(value) {
      const plaintext = Buffer.from(String(value || ""), "base64").toString("utf8");
      return plaintext.replace(/^enc:/, "");
    },
  });

  try {
    saveSecrets(rootDir, {
      DEEPSEEK_API_KEY: "deepseek-secret",
    });
    const raw = JSON.parse(fs.readFileSync(path.join(rootDir, "config", "secrets.local.json"), "utf8"));
    const info = secretStorageInfo(rootDir);

    assert.equal(raw.format, "codexbridge-secrets-v2");
    assert.equal(raw.backend, "fake-safe-storage");
    assert.equal(raw.encrypted, true);
    assert.notEqual(raw.ciphertext, "deepseek-secret");
    assert.equal(secretValue(rootDir, "DEEPSEEK_API_KEY"), "deepseek-secret");
    assert.equal(info.backend, "fake-safe-storage");
    assert.equal(info.encrypted, true);
    assert.equal(info.available, true);
  } finally {
    __setSecretStorageForTests(null);
  }
});

test("secretStorageInfo recommends migration for legacy plaintext secrets when encryption is available", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "legacy-plain-secret",
  });

  __setSecretStorageForTests({
    backend: "fake-safe-storage",
    encryptString(value) {
      return Buffer.from(`enc:${value}`, "utf8").toString("base64");
    },
    decryptString(value) {
      const plaintext = Buffer.from(String(value || ""), "base64").toString("utf8");
      return plaintext.replace(/^enc:/, "");
    },
  });

  try {
    const info = secretStorageInfo(rootDir);
    assert.equal(info.available, true);
    assert.equal(info.encrypted, false);
    assert.equal(info.plaintextDetected, true);
    assert.equal(info.migrationRecommended, true);
  } finally {
    __setSecretStorageForTests(null);
  }
});

test("secretValue returns only known provider secrets", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "deepseek-key",
    UNKNOWN_API_KEY: "unknown-key",
  });

  assert.equal(secretValue(rootDir, "DEEPSEEK_API_KEY"), "deepseek-key");
  assert.throws(() => secretValue(rootDir, "UNKNOWN_API_KEY"), /Unknown API key env/);
});

test("provider catalog uses the current GLM API endpoint", () => {
  const glm = providerCatalog(makeTempProject()).find((provider) => provider.id === "zhipu");

  assert.equal(glm.keyEnv, "ZHIPUAI_API_KEY");
  assert.equal(glm.baseUrl, "https://open.bigmodel.cn/api/paas/v4");
});

test("provider catalog uses the domestic MiniMax platform", () => {
  const minimax = providerCatalog(makeTempProject()).find((provider) => provider.id === "minimax");

  assert.equal(minimax.keyUrl, "https://www.minimaxi.com/");
  assert.equal(minimax.docsUrl, "https://platform.minimaxi.com/docs/api-reference/text-openai-api");
  assert.equal(minimax.baseUrl, "https://api.minimaxi.com/v1");
  assert.equal(minimax.keyUrl.includes("minimax.io"), false);
  assert.equal(minimax.docsUrl.includes("minimax.io"), false);
  assert.equal(minimax.baseUrl.includes("minimax.io"), false);
});

test("provider catalog focuses on the built-in domestic providers for phase one", () => {
  const providers = providerCatalog(makeTempProject());
  const byId = new Map(providers.map((provider) => [provider.id, provider]));

  assert.equal(byId.get("codex")?.authMode, "codex_openai");
  assert.equal(byId.get("deepseek")?.baseUrl, "https://api.deepseek.com/v1");
  assert.equal(byId.get("minimax")?.baseUrl, "https://api.minimaxi.com/v1");
  assert.equal(byId.get("zhipu")?.baseUrl, "https://open.bigmodel.cn/api/paas/v4");
  assert.equal(byId.get("qwen"), undefined);
  assert.equal(byId.get("hunyuan"), undefined);
});

test("model presets include the phase-one domestic models", () => {
  const presetIds = new Set(MODEL_PRESETS.map((model) => model.presetId));

  assert.ok(presetIds.has("deepseek-v4-pro"));
  assert.ok(presetIds.has("minimax-m3"));
  assert.ok(presetIds.has("glm-5-1"));
  assert.equal(presetIds.has("kimi-k2-7-code"), false);
});

test("vision-capable presets advertise image input and text-only presets stay text-only", () => {
  const byId = new Map(MODEL_PRESETS.map((model) => [model.presetId, model]));

  assert.deepEqual(byId.get("codex-gpt-5-5")?.inputModalities, ["text", "image"]);
  assert.deepEqual(byId.get("codex-gpt-5-4")?.inputModalities, ["text", "image"]);
  assert.deepEqual(byId.get("codex-gpt-5-4-mini")?.inputModalities, ["text", "image"]);
  assert.deepEqual(byId.get("minimax-m3")?.inputModalities, ["text", "image"]);
  assert.deepEqual(byId.get("glm-4-6v")?.inputModalities, ["text", "image"]);
  assert.equal(byId.get("deepseek-v4-pro")?.inputModalities, undefined);
  assert.equal(byId.get("glm-5-1")?.inputModalities, undefined);
});

test("native GPT subscription presets advertise Codex fast mode", () => {
  const byId = new Map(MODEL_PRESETS.map((model) => [model.presetId, model]));
  const fastTier = [
    {
      id: "priority",
      name: "Fast",
      description: "1.5x speed, increased usage",
    },
  ];

  for (const presetId of ["codex-gpt-5-5", "codex-gpt-5-4"]) {
    assert.deepEqual(byId.get(presetId)?.additionalSpeedTiers, ["fast"]);
    assert.deepEqual(byId.get(presetId)?.serviceTiers, fastTier);
  }
  assert.equal(byId.get("codex-gpt-5-4-mini")?.serviceTiers, undefined);
  assert.equal(byId.get("deepseek-v4-pro")?.serviceTiers, undefined);
});

test("native GPT subscription presets use the Codex desktop context window", () => {
  const byId = new Map(MODEL_PRESETS.map((model) => [model.presetId, model]));

  assert.equal(byId.get("codex-gpt-5-5")?.contextWindow, 258400);
  assert.equal(byId.get("codex-gpt-5-4")?.contextWindow, 258400);
  assert.equal(byId.get("codex-gpt-5-4-mini")?.contextWindow, 258400);
});

test("built-in catalog does not recommend the private Fenno GPT provider", () => {
  const providers = providerCatalog(makeTempProject());
  const providerIds = new Set(providers.map((provider) => provider.id));
  const presetIds = new Set(MODEL_PRESETS.map((model) => model.presetId));

  assert.equal(providerIds.has("fenno"), false);
  assert.equal(Array.from(presetIds).some((id) => id.startsWith("fenno-")), false);
});

test("buildRouterConfigFromSelection maps selected models into five Codex slots", () => {
  const rootDir = makeTempProject();
  saveSelection(rootDir, [
    "codex-gpt-5-5",
    "codex-gpt-5-4",
    "deepseek-v4-pro",
    "minimax-m3",
    "glm-5-1",
    "glm-4-6v",
  ]);

  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);

  assert.equal(config.mode, MODE_HYBRID);
  assert.equal(config.clientAuth.allowOpenAiBearer, true);
  assert.equal(config.models.length, 5);
  assert.deepEqual(config.models.map((model) => model.id), [
    "gpt-5.5",
    "gpt-5.4",
    "gpt-5.4-mini",
    "gpt-5.3-codex",
    "gpt-5.2",
  ]);
  assert.equal(config.models[2].displayName, "DeepSeek V4 Pro");
  assert.equal(config.models[3].displayName, "MiniMax M3");
  assert.equal(config.models[4].displayName, "GLM-5.1");
});

test("buildRouterConfigFromSelection preserves native GPT speed tiers", () => {
  const rootDir = makeTempProject();
  saveSelection(rootDir, ["codex-gpt-5-5", "codex-gpt-5-4"]);

  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);

  assert.deepEqual(config.models[0].additionalSpeedTiers, ["fast"]);
  assert.deepEqual(config.models[0].serviceTiers, [
    {
      id: "priority",
      name: "Fast",
      description: "1.5x speed, increased usage",
    },
  ]);
  assert.deepEqual(config.models[1].additionalSpeedTiers, ["fast"]);
  assert.equal(config.models[0].id, "gpt-5.5");
  assert.equal(config.models[1].id, "gpt-5.4");
});

test("chat completion routes get a conservative default tool guard", () => {
  const rootDir = makeTempProject();
  saveSelection(rootDir, ["deepseek-v4-pro", "minimax-m3"], MODE_HYBRID);

  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);

  assert.equal(config.models[0].api, "chat_completions");
  assert.equal(config.models[0].maxToolContinuationTurns, 2);
  assert.equal(config.models[1].api, "chat_completions");
  assert.equal(config.models[1].maxToolContinuationTurns, 2);
});

test("phase-one domestic model presets route with their own provider keys", () => {
  const rootDir = makeTempProject();
  saveSelection(rootDir, [
    "deepseek-v4-pro",
    "minimax-m3",
    "glm-5-1",
    "glm-4-6v",
    "deepseek-v4-flash",
  ]);

  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);

  assert.deepEqual(
    config.models.map((model) => model.apiKeyEnv),
    [
      "DEEPSEEK_API_KEY",
      "MINIMAX_API_KEY",
      "ZHIPUAI_API_KEY",
      "ZHIPUAI_API_KEY",
      "DEEPSEEK_API_KEY",
    ],
  );
  assert.equal(config.models[0].displayName, "DeepSeek V4 Pro");
  assert.equal(config.models[1].model, "MiniMax-M3");
  assert.equal(config.models[2].baseUrl, "https://open.bigmodel.cn/api/paas/v4");
});

test("all-api defaults use public API presets only", () => {
  const rootDir = makeTempProject();
  const config = buildRouterConfigFromSelection(rootDir, MODE_ALL_API);

  assert.equal(config.mode, MODE_ALL_API);
  assert.equal(config.clientAuth.allowOpenAiBearer, true);
  assert.equal(config.models.length, 4);
  assert.equal(config.models.some((model) => model.baseUrl.includes("fenno.ai")), false);
  assert.equal(config.models.some((model) => model.apiKeyEnv === "FENNO_API_KEY"), false);
  assert.equal(config.models[0].apiKeyEnv, "DEEPSEEK_API_KEY");
});

test("bundled all-api router template does not contain private Fenno routes", () => {
  const template = fs.readFileSync(
    path.join(process.cwd(), "config", "router.config.example.json"),
    "utf8",
  );

  assert.doesNotMatch(template, /fenno/i);
  assert.doesNotMatch(template, /FENNO_API_KEY/);
});

test("custom models can be saved and routed with their own API key env", () => {
  const rootDir = makeTempProject();
  const custom = saveCustomModel(rootDir, {
    providerName: "My Provider",
    displayName: "My Coder",
    model: "my-coder-v1",
    baseUrl: "https://api.example.com/v1",
    api: "chat_completions",
  });
  saveSelection(rootDir, [custom.presetId]);

  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);

  assert.equal(config.models.length, 1);
  assert.equal(config.models[0].id, "gpt-5.5");
  assert.equal(config.models[0].displayName, "My Coder");
  assert.equal(config.models[0].apiKeyEnv, "MY_PROVIDER_API_KEY");
  assert.deepEqual(config.models[0].inputModalities, ["text", "image"]);
});

test("preset image upload support can be overridden per model", () => {
  const rootDir = makeTempProject();
  saveSelection(rootDir, ["deepseek-v4-pro"]);

  const defaultConfig = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  assert.equal(defaultConfig.models[0].inputModalities, undefined);

  saveModelImageInputOverride(rootDir, "deepseek-v4-pro", true);
  const enabledConfig = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  assert.deepEqual(enabledConfig.models[0].inputModalities, ["text", "image"]);

  saveModelImageInputOverride(rootDir, "deepseek-v4-pro", false);
  const disabledConfig = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  assert.deepEqual(disabledConfig.models[0].inputModalities, ["text"]);
});

test("image generation provider can be configured per model", () => {
  const rootDir = makeTempProject();
  saveSelection(rootDir, ["codex-gpt-5-5", "deepseek-v4-pro"]);

  const defaultConfig = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  assert.equal(defaultConfig.models[0].imageGeneration.mode, "official");
  assert.equal(defaultConfig.models[0].imageGeneration.apiKeyEnv, "OPENAI_API_KEY");
  assert.equal(defaultConfig.models[1].imageGeneration.mode, "off");

  saveModelImageGenerationOverride(rootDir, "deepseek-v4-pro", {
    mode: "custom",
    displayName: "My Image API",
    baseUrl: "https://images.example.com/v1",
    endpoint: "/images/generations",
    model: "image-model-v1",
    size: "768x768",
    apiKeyEnv: "MY_IMAGE_API_KEY",
  });

  const overrides = readModelImageGenerationOverrides(rootDir);
  assert.equal(overrides["deepseek-v4-pro"].mode, "custom");

  const customConfig = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  assert.deepEqual(customConfig.models[1].imageGeneration, {
    enabled: true,
    mode: "custom",
    displayName: "My Image API",
    baseUrl: "https://images.example.com/v1",
    endpoint: "/images/generations",
    model: "image-model-v1",
    size: "768x768",
    apiKeyEnv: "MY_IMAGE_API_KEY",
  });
});

test("legacy official image generation overrides are ignored for non OpenAI models", () => {
  const rootDir = makeTempProject();
  saveSelection(rootDir, ["deepseek-v4-pro"]);
  saveModelImageGenerationOverride(rootDir, "deepseek-v4-pro", {
    mode: "official",
  });

  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  assert.equal(config.models[0].imageGeneration.mode, "off");
  assert.equal(config.models[0].imageGeneration.enabled, false);
  assert.equal(config.models[0].imageGeneration.apiKeyEnv, "");
});

test("legacy false image overrides do not disable built-in vision presets", () => {
  const rootDir = makeTempProject();
  const capabilitiesPath = path.join(rootDir, "config", "model-capabilities.json");
  fs.mkdirSync(path.dirname(capabilitiesPath), { recursive: true });
  fs.writeFileSync(
    capabilitiesPath,
    `${JSON.stringify({
      version: 1,
      imageInput: {
        "codex-gpt-5-5": false,
        "deepseek-v4-pro": true,
      },
    }, null, 2)}\n`,
    "utf8",
  );
  saveSelection(rootDir, ["codex-gpt-5-5", "deepseek-v4-pro"]);

  const migratedConfig = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  assert.deepEqual(migratedConfig.models[0].inputModalities, ["text", "image"]);
  assert.deepEqual(migratedConfig.models[1].inputModalities, ["text", "image"]);

  saveModelImageInputOverride(rootDir, "codex-gpt-5-5", false);
  const explicitConfig = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  assert.deepEqual(explicitConfig.models[0].inputModalities, ["text"]);
});

test("custom models can disable image upload support", () => {
  const rootDir = makeTempProject();
  const custom = saveCustomModel(rootDir, {
    providerName: "Text Provider",
    displayName: "Text Coder",
    model: "text-coder-v1",
    baseUrl: "https://api.example.com/v1",
    api: "chat_completions",
    inputModalities: ["text"],
  });
  saveSelection(rootDir, [custom.presetId]);

  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);

  assert.deepEqual(config.models[0].inputModalities, ["text"]);
});

test("editing a custom model preserves its existing API key slot", () => {
  const rootDir = makeTempProject();
  const custom = saveCustomModel(rootDir, {
    providerName: "Original Provider",
    displayName: "Original Coder",
    model: "original-coder-v1",
    baseUrl: "https://api.original.example/v1",
    api: "chat_completions",
  });

  const edited = saveCustomModel(rootDir, {
    presetId: custom.presetId,
    providerName: "Renamed Provider",
    displayName: "Renamed Coder",
    model: "renamed-coder-v2",
    baseUrl: "https://api.renamed.example/v1",
    api: "responses",
  });
  const saved = readCustomModels(rootDir);

  assert.equal(saved.length, 1);
  assert.equal(edited.presetId, custom.presetId);
  assert.equal(edited.displayName, "Renamed Coder");
  assert.equal(edited.keyEnv, custom.keyEnv);
  assert.equal(edited.apiKeyEnv, custom.apiKeyEnv);
});

test("legacy custom models without saved modalities default to image input", () => {
  const rootDir = makeTempProject();
  fs.mkdirSync(path.join(rootDir, "config"), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, "config", "custom-models.json"),
    JSON.stringify([
      {
        presetId: "custom-legacy-vision",
        providerId: "custom-legacy",
        providerName: "Legacy Provider",
        displayName: "Legacy Vision",
        api: "chat_completions",
        baseUrl: "https://api.example.com/v1",
        model: "legacy-vision",
        authMode: "api_key",
        apiKeyEnv: "LEGACY_PROVIDER_API_KEY",
        keyEnv: "LEGACY_PROVIDER_API_KEY",
        custom: true,
      },
    ], null, 2),
    "utf8",
  );
  saveSelection(rootDir, ["custom-legacy-vision"]);

  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);

  assert.deepEqual(config.models[0].inputModalities, ["text", "image"]);
});

test("ensureRouterConfig copies the selected example", () => {
  const rootDir = makeTempProject();
  fs.mkdirSync(path.join(rootDir, "config"), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, "config", "router.config.example.json"),
    '{"clientAuth":{"allowOpenAiBearer":false},"models":[{"id":"a"}]}',
  );
  fs.writeFileSync(
    path.join(rootDir, "config", "router.config.hybrid.example.json"),
    '{"clientAuth":{"allowOpenAiBearer":true},"models":[{"id":"b"}]}',
  );

  ensureRouterConfig(rootDir, MODE_HYBRID);
  const copied = JSON.parse(
    fs.readFileSync(path.join(rootDir, "config", "router.config.json"), "utf8"),
  );
  assert.equal(copied.clientAuth.allowOpenAiBearer, true);
});

test("ensureRouterConfig can copy bundled templates into a separate data directory", () => {
  const dataRootDir = makeTempProject();
  const templateRootDir = makeTempProject();
  fs.mkdirSync(path.join(templateRootDir, "config"), { recursive: true });
  fs.writeFileSync(
    path.join(templateRootDir, "config", "router.config.example.json"),
    '{"clientAuth":{"allowOpenAiBearer":false},"models":[{"id":"api"}]}',
  );
  fs.writeFileSync(
    path.join(templateRootDir, "config", "router.config.hybrid.example.json"),
    '{"clientAuth":{"allowOpenAiBearer":true},"models":[{"id":"hybrid"}]}',
  );

  const target = ensureRouterConfig(dataRootDir, MODE_HYBRID, templateRootDir);
  const copied = JSON.parse(fs.readFileSync(target, "utf8"));

  assert.equal(target, path.join(dataRootDir, "config", "router.config.json"));
  assert.equal(copied.models[0].id, "hybrid");
});

test("writeRouterConfigFromSelection commits config with atomic rename", () => {
  const rootDir = makeTempProject();
  saveSelection(rootDir, ["deepseek-v4-pro"], MODE_HYBRID);
  let renameCalls = 0;
  const originalRenameSync = fs.renameSync;
  fs.renameSync = function renameSyncSpy(...args) {
    renameCalls += 1;
    return originalRenameSync.apply(this, args);
  };

  try {
    writeRouterConfigFromSelection(rootDir, MODE_HYBRID);
  } finally {
    fs.renameSync = originalRenameSync;
  }

  assert.equal(renameCalls, 1);
  assert.doesNotThrow(() => JSON.parse(fs.readFileSync(routerConfigPath(rootDir), "utf8")));
});

test("saving a selected custom model refreshes router config", () => {
  const rootDir = makeTempProject();
  const custom = saveCustomModel(rootDir, {
    providerName: "Original Provider",
    displayName: "Original Coder",
    model: "original-coder-v1",
    baseUrl: "https://api.original.example/v1",
    api: "chat_completions",
  });
  saveSelection(rootDir, [custom.presetId], MODE_HYBRID);
  writeRouterConfigFromSelection(rootDir, MODE_HYBRID);

  saveCustomModel(rootDir, {
    presetId: custom.presetId,
    providerName: "Renamed Provider",
    displayName: "Renamed Coder",
    model: "renamed-coder-v2",
    baseUrl: "https://api.renamed.example/v1",
    api: "responses",
  });

  const config = readRouterConfig(rootDir);
  assert.equal(config.models[0].displayName, "Renamed Coder");
  assert.equal(config.models[0].model, "renamed-coder-v2");
  assert.equal(config.models[0].api, "responses");
});

test("removing a selected custom model refreshes router config and selection", () => {
  const rootDir = makeTempProject();
  const custom = saveCustomModel(rootDir, {
    providerName: "Temporary Provider",
    displayName: "Temporary Coder",
    model: "temporary-coder-v1",
    baseUrl: "https://api.temporary.example/v1",
    api: "chat_completions",
  });
  saveSelection(rootDir, [custom.presetId, "deepseek-v4-pro"], MODE_HYBRID);
  writeRouterConfigFromSelection(rootDir, MODE_HYBRID);

  removeCustomModel(rootDir, custom.presetId);

  const config = readRouterConfig(rootDir);
  assert.equal(config.models.length, 1);
  assert.equal(config.models[0].sourcePresetId, "deepseek-v4-pro");
});

test("applyCodexConfig writes config and creates backup", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(target, 'model = "old"\n', "utf8");

  const result = applyCodexConfig({
    rootDir,
    mode: MODE_HYBRID,
    homeDir,
  });

  const written = fs.readFileSync(target, "utf8");
  assert.match(written, /model_provider = "openai"/);
  assert.match(written, /openai_base_url = "http:\/\/localhost:15722\/v1"/);
  assert.doesNotMatch(written, /\[model_providers\.codex-bridge]/);
  assert.equal(result.target, target);
  assert.equal(fs.existsSync(result.backup), true);
});

test("applyCodexConfig preserves existing Codex user settings while adding CodexBridge", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(
    target,
    [
      'sandbox_mode = "danger-full-access"',
      'approval_policy = "never"',
      "",
      "[history]",
      'persistence = "save-all"',
      "",
      "[desktop]",
      'appearanceTheme = "dark"',
      "",
      "[projects.'f:\\game_code\\demo']",
      'trust_level = "trusted"',
      "",
    ].join("\n"),
    "utf8",
  );

  applyCodexConfig({ rootDir, mode: MODE_HYBRID, homeDir });
  const written = fs.readFileSync(target, "utf8");

  assert.match(written, /model_provider = "openai"/);
  assert.match(written, /openai_base_url = "http:\/\/localhost:15722\/v1"/);
  assert.doesNotMatch(written, /\[model_providers\.codex-bridge]/);
  assert.match(written, /sandbox_mode = "danger-full-access"/);
  assert.match(written, /\[history]\s+persistence = "save-all"/);
  assert.match(written, /\[desktop]\s+appearanceTheme = "dark"/);
  assert.match(written, /\[projects\.'f:\\game_code\\demo']\s+trust_level = "trusted"/);
});

test("applyCodexConfig writes stable sandbox defaults when Codex has none", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(target, 'model = "old"\n', "utf8");

  applyCodexConfig({ rootDir, mode: MODE_HYBRID, homeDir });
  const written = fs.readFileSync(target, "utf8");

  assert.match(written, /sandbox_mode = "workspace-write"/);
  assert.match(written, /approval_policy = "on-request"/);
});

test("applyCodexConfig preserves current sandbox and approval settings", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(
    target,
    [
      'sandbox_mode = "workspace-write"',
      'approval_policy = "on-request"',
      'model = "gpt-5.2"',
      "",
    ].join("\n"),
    "utf8",
  );

  applyCodexConfig({ rootDir, mode: MODE_HYBRID, homeDir });
  const written = fs.readFileSync(target, "utf8");

  assert.match(written, /sandbox_mode = "workspace-write"/);
  assert.match(written, /approval_policy = "on-request"/);
});

test("applyCodexConfig preserves the current Codex model selection", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(
    target,
    [
      'model_provider = "openai"',
      'model = "gpt-5.2"',
      'model_reasoning_effort = "high"',
      "",
      "[history]",
      'persistence = "save-all"',
      "",
    ].join("\n"),
    "utf8",
  );

  applyCodexConfig({ rootDir, mode: MODE_HYBRID, homeDir });
  const written = fs.readFileSync(target, "utf8");

  assert.match(written, /model_provider = "openai"/);
  assert.match(written, /model = "gpt-5\.2"/);
  assert.match(written, /model_reasoning_effort = "high"/);
  assert.match(written, /openai_base_url = "http:\/\/localhost:15722\/v1"/);
  assert.match(written, /\[history]\s+persistence = "save-all"/);
});

test("applyCodexConfig skips backup when Codex config is already current", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(target, buildCodexToml({ rootDir, mode: MODE_HYBRID }), "utf8");

  const result = applyCodexConfig({
    rootDir,
    mode: MODE_HYBRID,
    homeDir,
  });

  assert.equal(result.target, target);
  assert.equal(result.backup, null);
  assert.equal(fs.readdirSync(codexDir).filter((name) => name.includes(".bak")).length, 0);
});

test("applyCodexConfig syncs legacy CodexBridge conversations even when config is current", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(target, buildCodexToml({ rootDir, mode: MODE_HYBRID }), "utf8");
  const dbPath = createCodexStateDb(codexDir, [
    ["thread_bridge", "codex-bridge", "gpt-5.5", "Bridge thread"],
    ["thread_openai", "openai", "gpt-5.5", "OpenAI thread"],
  ]);

  const result = applyCodexConfig({
    rootDir,
    mode: MODE_HYBRID,
    homeDir,
  });

  assert.equal(result.unchanged, true);
  assert.equal(result.historySync.totalUpdatedThreads, 1);
  assert.equal(providerCount(dbPath, "codex-bridge"), 0);
  assert.equal(providerCount(dbPath, "openai"), 2);
});

test("buildClaudeSettings pins Claude Code to local gateway and API-backed models only", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "deepseek-key",
    MINIMAX_API_KEY: "minimax-key",
    ZHIPUAI_API_KEY: "glm-key",
  });
  saveSelection(rootDir, [
    "codex-gpt-5-5",
    "deepseek-v4-pro",
    "minimax-m3",
    "glm-5-1",
  ], MODE_HYBRID);
  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);

  const settings = buildClaudeSettings({
    rootDir,
    config,
    existingSettings: {
      permissions: { deny: ["Read(./.env)"] },
      env: { KEEP_ME: "1" },
    },
  });
  const expectedModels = config.models
    .filter((route) => route.api === "chat_completions" && route.authMode === "api_key")
    .map((route) => route.id);

  assert.equal(settings.env.KEEP_ME, "1");
  assert.equal(settings.env.ANTHROPIC_BASE_URL, "http://localhost:15722");
  assert.match(settings.env.ANTHROPIC_AUTH_TOKEN, /^sk-local-codex-router-/);
  assert.deepEqual(settings.availableModels, expectedModels);
  assert.equal(settings.model, expectedModels[0]);
  assert.equal(settings.env.ANTHROPIC_MODEL, expectedModels[0]);
  assert.equal(settings.env.ANTHROPIC_DEFAULT_SONNET_MODEL, expectedModels[0]);
  assert.equal(settings.env.ANTHROPIC_DEFAULT_OPUS_MODEL, expectedModels[1] || expectedModels[0]);
  assert.equal(
    settings.env.ANTHROPIC_DEFAULT_HAIKU_MODEL,
    expectedModels[2] || expectedModels[1] || expectedModels[0],
  );
  assert.deepEqual(settings.permissions, { deny: ["Read(./.env)"] });
});

test("applyClaudeConfig writes Claude Code settings and backups previous file", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "deepseek-key",
    MINIMAX_API_KEY: "minimax-key",
    ZHIPUAI_API_KEY: "glm-key",
  });
  saveSelection(rootDir, [
    "codex-gpt-5-5",
    "deepseek-v4-pro",
    "minimax-m3",
    "glm-5-1",
  ], MODE_HYBRID);
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-home-"));
  const claudeDir = path.join(homeDir, ".claude");
  fs.mkdirSync(claudeDir, { recursive: true });
  const target = claudeConfigPath(homeDir);
  fs.writeFileSync(
    target,
    `${JSON.stringify({
      env: {
        ANTHROPIC_BASE_URL: "https://api.anthropic.com",
      },
      permissions: {
        deny: ["Read(./secrets/**)"],
      },
    }, null, 2)}\n`,
    "utf8",
  );

  const result = applyClaudeConfig({
    rootDir,
    mode: MODE_HYBRID,
    homeDir,
  });
  const written = JSON.parse(fs.readFileSync(target, "utf8"));
  const expectedModels = buildRouterConfigFromSelection(rootDir, MODE_HYBRID).models
    .filter((route) => route.api === "chat_completions" && route.authMode === "api_key")
    .map((route) => route.id);

  assert.equal(result.target, target);
  assert.ok(result.backup);
  assert.equal(written.env.ANTHROPIC_BASE_URL, "http://localhost:15722");
  assert.match(written.env.ANTHROPIC_AUTH_TOKEN, /^sk-local-codex-router-/);
  assert.deepEqual(written.availableModels, expectedModels);
  assert.equal(written.model, expectedModels[0]);
  assert.deepEqual(written.permissions, { deny: ["Read(./secrets/**)"] });
});

test("restoreClaudeConfig restores the last non-bridge backup", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "deepseek-key",
  });
  saveSelection(rootDir, ["deepseek-v4-pro"], MODE_HYBRID);
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "claude-home-"));
  applyClaudeConfig({ rootDir, mode: MODE_HYBRID, homeDir });
  const target = claudeConfigPath(homeDir);

  fs.writeFileSync(
    target,
    `${JSON.stringify({
      env: {
        ANTHROPIC_BASE_URL: "https://api.anthropic.com",
      },
      model: "claude-sonnet-4-5",
    }, null, 2)}\n`,
    "utf8",
  );
  applyClaudeConfig({ rootDir, mode: MODE_HYBRID, homeDir });

  const result = restoreClaudeConfig({ homeDir });
  const restored = JSON.parse(fs.readFileSync(target, "utf8"));

  assert.ok(result.backup);
  assert.equal(restored.env.ANTHROPIC_BASE_URL, "https://api.anthropic.com");
  assert.equal(restored.model, "claude-sonnet-4-5");
});

test("claudeConfigDiagnostics exposes compatible and excluded routes", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "deepseek-key",
    MINIMAX_API_KEY: "minimax-key",
    ZHIPUAI_API_KEY: "glm-key",
  });
  saveSelection(rootDir, [
    "codex-gpt-5-5",
    "deepseek-v4-pro",
    "minimax-m3",
    "glm-5-1",
  ], MODE_HYBRID);
  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  const diagnostics = claudeConfigDiagnostics(rootDir, config);
  const expectedCompatible = config.models
    .filter((route) => route.api === "chat_completions" && route.authMode === "api_key")
    .map((route) => route.id);
  const expectedExcluded = config.models
    .filter((route) => !(route.api === "chat_completions" && route.authMode === "api_key"))
    .map((route) => route.id);

  assert.equal(diagnostics.ok, true);
  assert.equal(diagnostics.fileProxyMode, "compat");
  assert.deepEqual(diagnostics.compatibleRouteIds, expectedCompatible);
  assert.deepEqual(diagnostics.excludedRoutes.map((route) => route.id), expectedExcluded);
});

test("buildRouterConfigFromSelection assigns Claude alias groups to API chat routes", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "deepseek-key",
    MINIMAX_API_KEY: "minimax-key",
    ZHIPUAI_API_KEY: "glm-key",
  });
  saveSelection(rootDir, [
    "codex-gpt-5-5",
    "deepseek-v4-pro",
    "minimax-m3",
    "glm-5-1",
  ], MODE_HYBRID);
  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);
  const compatible = config.models.filter((route) => route.api === "chat_completions" && route.authMode === "api_key");

  assert.deepEqual(compatible[0].aliases, ["default", "sonnet", "sonnet[1m]"]);
  assert.deepEqual(compatible[1].aliases, ["opus", "best", "opusplan", "opus[1m]"]);
  assert.deepEqual(compatible[2].aliases, ["haiku"]);
  assert.equal(Array.isArray(config.models[0].aliases), false);
});

test("buildRouterConfigFromSelection carries configured Claude file proxy mode", () => {
  const rootDir = makeTempProject();
  saveSecrets(rootDir, {
    DEEPSEEK_API_KEY: "deepseek-key",
  });
  saveSelection(rootDir, ["deepseek-v4-pro"], MODE_HYBRID);
  saveDesktopOptions(rootDir, {
    claudeFileProxyMode: "strict",
  });

  const config = buildRouterConfigFromSelection(rootDir, MODE_HYBRID);

  assert.equal(config.models[0].anthropicFileProxy.mode, "strict");
  const diagnostics = claudeConfigDiagnostics(rootDir, config);
  assert.equal(diagnostics.fileProxyMode, "strict");
});

test("loadDesktopOptions defaults and persists Claude file proxy mode", () => {
  const rootDir = makeTempProject();

  const initial = loadDesktopOptions(rootDir);
  assert.equal(initial.claudeFileProxyMode, "compat");

  const saved = saveDesktopOptions(rootDir, {
    claudeFileProxyMode: "strict",
  });
  assert.equal(saved.claudeFileProxyMode, "strict");

  const reloaded = loadDesktopOptions(rootDir);
  assert.equal(reloaded.claudeFileProxyMode, "strict");
});

test("prepareRouterStartConfig refreshes stale Codex local endpoint before router starts", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(
    target,
    [
      'model_provider = "codex-bridge"',
      'model_catalog_json = "C:/old/model-catalog.json"',
      "[model_providers.codex-bridge]",
      'base_url = "http://127.0.0.1:15722/v1"',
      'wire_api = "responses"',
      "",
    ].join("\n"),
    "utf8",
  );
  saveSelection(rootDir, ["codex-gpt-5-5", "deepseek-v4-pro"], MODE_HYBRID);

  const result = prepareRouterStartConfig({ rootDir, mode: MODE_HYBRID, homeDir });

  const written = fs.readFileSync(target, "utf8");
  assert.equal(result.config.defaultModel, "gpt-5.5");
  assert.match(written, /model_provider = "openai"/);
  assert.match(written, /openai_base_url = "http:\/\/localhost:15722\/v1"/);
  assert.doesNotMatch(written, /\[model_providers\.codex-bridge]/);
  assert.doesNotMatch(written, /http:\/\/127\.0\.0\.1:15722\/v1/);
});

test("restoreCodexConfig restores the latest CodexBridge backup", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(target, 'model = "before"\n', "utf8");

  const first = applyCodexConfig({ rootDir, mode: MODE_HYBRID, homeDir });
  fs.writeFileSync(target, 'model = "manual-after"\n', "utf8");
  const second = applyCodexConfig({ rootDir, mode: MODE_ALL_API, homeDir });
  assert.ok(first.backup.endsWith(".bak"));
  assert.ok(second.backup.endsWith(".bak"));

  const restored = restoreCodexConfig({ homeDir });

  assert.equal(restored.target, target);
  assert.equal(restored.backup, second.backup);
  assert.equal(fs.readFileSync(target, "utf8"), 'model = "manual-after"\n');
});

test("restoreCodexConfig prefers the latest non-CodexBridge backup", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(target, 'model = "original-user-config"\n', "utf8");

  applyCodexConfig({ rootDir, mode: MODE_HYBRID, homeDir });
  applyCodexConfig({ rootDir, mode: MODE_ALL_API, homeDir });

  restoreCodexConfig({ homeDir });

  assert.equal(fs.readFileSync(target, "utf8"), 'model = "original-user-config"\n');
});

test("restoreCodexConfig falls back to the oldest backup when all backups are CodexBridge configs", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  const bridgeConfig = buildCodexToml({ rootDir, mode: MODE_HYBRID });
  fs.writeFileSync(target, bridgeConfig, "utf8");
  fs.writeFileSync(
    `${target}.codexbridge.2026-06-21-120000000.bak`,
    bridgeConfig,
    "utf8",
  );

  restoreCodexConfig({ homeDir });

  assert.match(fs.readFileSync(target, "utf8"), /model_provider = "openai"/);
});

test("restoreCodexConfig explains when no backup exists", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));

  assert.throws(() => restoreCodexConfig({ homeDir }), /没有找到 CodexBridge 写入前的备份/);
});

test("recoverCodexHistoryAccess keeps CodexBridge config and only enables history storage", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(target, 'model = "original-history-view"\n', "utf8");

  applyCodexConfig({ rootDir, mode: MODE_HYBRID, homeDir });
  let current = fs.readFileSync(target, "utf8");
  current = current.replace("disable_response_storage = false", "disable_response_storage = true # old history toggle");
  fs.writeFileSync(target, current, "utf8");

  const recovered = recoverCodexHistoryAccess({ homeDir });
  const written = fs.readFileSync(target, "utf8");

  assert.equal(recovered.action, "recover_history_access");
  assert.equal(recovered.target, target);
  assert.match(written, /model_provider = "openai"/);
  assert.match(written, /openai_base_url = "http:\/\/localhost:15722\/v1"/);
  assert.match(written, /disable_response_storage = false/);
  assert.doesNotMatch(written, /original-history-view/);
  assert.match(recovered.message, /历史对话/);
  assert.match(recovered.nextStep, /重启 Codex/);
  assert.ok(recovered.currentBackup, "current CodexBridge config should be backed up before recovery");
});

test("recoverCodexHistoryAccess does not roll current CodexBridge config back to old backups", () => {
  const rootDir = makeTempProject();
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const target = path.join(codexDir, "config.toml");
  fs.writeFileSync(
    target,
    [
      'sandbox_mode = "danger-full-access"',
      "",
      "[history]",
      'persistence = "save-all"',
      "",
      "[desktop]",
      'appearanceTheme = "dark"',
      "",
    ].join("\n"),
    "utf8",
  );

  const applied = applyCodexConfig({ rootDir, mode: MODE_HYBRID, homeDir });
  fs.writeFileSync(target, buildCodexToml({ rootDir, mode: MODE_HYBRID }), "utf8");

  const recovered = recoverCodexHistoryAccess({ homeDir });
  const written = fs.readFileSync(target, "utf8");

  assert.ok(applied.backup);
  assert.equal(recovered.action, "recover_history_access");
  assert.match(written, /model_provider = "openai"/);
  assert.match(written, /openai_base_url = "http:\/\/localhost:15722\/v1"/);
  assert.doesNotMatch(written, /\[model_providers\.codex-bridge]/);
  assert.doesNotMatch(written, /\[history]\s+persistence = "save-all"/);
  assert.doesNotMatch(written, /\[desktop]\s+appearanceTheme = "dark"/);
  assert.doesNotMatch(written, /disable_response_storage = true/);
});

test("syncCodexBridgeConversationProviders moves legacy provider threads into OpenAI", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDb(codexDir, [
    ["thread_a", "codex-bridge", "gpt-5.5", "Bridge A"],
    ["thread_b", "codex-bridge", "gpt-5.4", "Bridge B"],
    ["thread_c", "openai", "gpt-5.5", "OpenAI C"],
  ]);

  const result = syncCodexBridgeConversationProviders({ homeDir });

  assert.equal(result.totalUpdatedThreads, 2);
  assert.equal(result.databases.length, 1);
  assert.equal(result.databases[0].updatedThreads, 2);
  assert.ok(result.databases[0].backup);
  assert.equal(fs.existsSync(result.databases[0].backup), true);
  assert.equal(providerCount(dbPath, "codex-bridge"), 0);
  assert.equal(providerCount(dbPath, "openai"), 3);
});

test("syncCodexBridgeConversationProviders merges missing threads from history backups", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDb(codexDir, [
    ["thread_old_history", "openai", "gpt-5.5", "Old history"],
  ]);
  createCodexStateDb(codexDir, [
    ["thread_new_bridge", "codex-bridge", "gpt-5.4", "New Bridge thread"],
    ["thread_new_child", "codex-bridge", "gpt-5.4", "New child thread"],
  ], `${dbPath}.codexbridge-history.2026-06-22-090000000.bak`, {
    spawnEdges: [["thread_new_bridge", "thread_new_child", "completed"]],
  });

  const result = syncCodexBridgeConversationProviders({ homeDir });

  assert.equal(result.totalImportedThreads, 2);
  assert.equal(result.totalUpdatedThreads, 2);
  assert.equal(threadCount(dbPath), 3);
  assert.equal(threadSpawnEdgeCount(dbPath), 1);
  assert.equal(providerCount(dbPath, "codex-bridge"), 0);
  assert.equal(providerCount(dbPath, "openai"), 3);
  assert.equal(threadTitle(dbPath, "thread_old_history"), "Old history");
  assert.equal(threadTitle(dbPath, "thread_new_bridge"), "New Bridge thread");
});

test("syncCodexBridgeConversationProviders also merges missing threads from restore-era state backups", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDb(codexDir, [
    ["thread_old_history", "openai", "gpt-5.5", "Old history"],
  ]);
  createCodexStateDb(codexDir, [
    ["thread_new_bridge", "codex-bridge", "gpt-5.4", "New Bridge thread"],
  ], `${dbPath}.before-restore.2026-06-22-090000000.bak`);

  const result = syncCodexBridgeConversationProviders({ homeDir });

  assert.equal(result.totalImportedThreads, 1);
  assert.equal(result.totalUpdatedThreads, 1);
  assert.equal(threadCount(dbPath), 2);
  assert.equal(providerCount(dbPath, "codex-bridge"), 0);
  assert.equal(providerCount(dbPath, "openai"), 2);
  assert.equal(threadTitle(dbPath, "thread_new_bridge"), "New Bridge thread");
});

test("syncCodexBridgeConversationProviders normalizes legacy user thread metadata for Codex visibility", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_bridge_visible",
      modelProvider: "codex-bridge",
      source: "codex-bridge",
      threadSource: null,
      title: "Bridge should be visible",
    },
  ]);

  const result = syncCodexBridgeConversationProviders({ homeDir });
  const metadata = threadMetadata(dbPath, "thread_bridge_visible");

  assert.equal(result.totalUpdatedThreads, 1);
  assert.equal(metadata.model_provider, "openai");
  assert.equal(metadata.source, "vscode");
  assert.equal(metadata.thread_source, "user");
  assert.equal(metadata.archived, 0);
});

test("syncCodexBridgeConversationProviders rewrites legacy thread_source values", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_bridge_thread_source",
      modelProvider: "codex-bridge",
      source: "codex-bridge",
      threadSource: "codex-bridge",
      title: "Bridge thread source",
    },
  ]);

  const result = syncCodexBridgeConversationProviders({ homeDir });
  const metadata = threadMetadata(dbPath, "thread_bridge_thread_source");

  assert.equal(result.totalUpdatedThreads, 1);
  assert.equal(metadata.model_provider, "openai");
  assert.equal(metadata.source, "vscode");
  assert.equal(metadata.thread_source, "user");
});

test("syncCodexBridgeConversationProviders repairs metadata left behind after provider-only migration", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_already_openai",
      modelProvider: "openai",
      source: "codex-bridge",
      threadSource: null,
      title: "Provider fixed but still hidden",
    },
  ]);

  const result = syncCodexBridgeConversationProviders({ homeDir });
  const metadata = threadMetadata(dbPath, "thread_already_openai");

  assert.equal(result.totalUpdatedThreads, 0);
  assert.equal(result.totalNormalizedThreads, 1);
  assert.equal(metadata.model_provider, "openai");
  assert.equal(metadata.source, "vscode");
  assert.equal(metadata.thread_source, "user");
});

test("syncCodexBridgeConversationProviders repairs legacy thread_source left after prior migration", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_prior_migration_thread_source",
      modelProvider: "openai",
      source: "vscode",
      threadSource: "codex-bridge",
      title: "Provider and source fixed but thread source hidden",
    },
  ]);

  const result = syncCodexBridgeConversationProviders({ homeDir });
  const metadata = threadMetadata(dbPath, "thread_prior_migration_thread_source");

  assert.equal(result.totalUpdatedThreads, 0);
  assert.equal(result.totalNormalizedThreads, 1);
  assert.equal(metadata.model_provider, "openai");
  assert.equal(metadata.source, "vscode");
  assert.equal(metadata.thread_source, "user");
});

test("syncCodexBridgeConversationProviders unarchives and marks migrated user threads as having user events", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_archived_bridge",
      modelProvider: "codex-bridge",
      source: "codex-bridge",
      threadSource: null,
      archived: 1,
      hasUserEvent: 0,
      title: "Archived Bridge thread",
    },
  ]);

  syncCodexBridgeConversationProviders({ homeDir });
  const metadata = threadMetadata(dbPath, "thread_archived_bridge");

  assert.equal(metadata.model_provider, "openai");
  assert.equal(metadata.source, "vscode");
  assert.equal(metadata.thread_source, "user");
  assert.equal(metadata.archived, 0);
  assert.equal(metadata.has_user_event, 1);
});

test("syncCodexBridgeConversationProviders repairs visibility for threads already migrated in a previous version", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_previously_migrated",
      modelProvider: "openai",
      source: "vscode",
      threadSource: "user",
      archived: 1,
      hasUserEvent: 0,
      title: "Already migrated but hidden",
    },
    {
      id: "thread_real_user_archive",
      modelProvider: "openai",
      source: "vscode",
      threadSource: "user",
      archived: 1,
      hasUserEvent: 1,
      title: "Real user archive",
    },
  ]);
  createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_previously_migrated",
      modelProvider: "codex-bridge",
      source: "codex-bridge",
      threadSource: null,
      archived: 1,
      hasUserEvent: 0,
      title: "Already migrated but hidden",
    },
  ], `${dbPath}.codexbridge-history.2026-06-22-100000000.bak`);

  const result = syncCodexBridgeConversationProviders({ homeDir });
  const migrated = threadMetadata(dbPath, "thread_previously_migrated");
  const archived = threadMetadata(dbPath, "thread_real_user_archive");

  assert.equal(result.totalNormalizedThreads, 1);
  assert.equal(migrated.archived, 0);
  assert.equal(migrated.has_user_event, 1);
  assert.equal(archived.archived, 1);
  assert.equal(archived.has_user_event, 1);
});

test("syncCodexBridgeConversationProviders normalizes legacy local model providers", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_litellm",
      modelProvider: "litellm",
      source: "vscode",
      threadSource: "user",
      title: "LiteLLM thread",
      firstUserMessage: "hello from litellm",
    },
    {
      id: "thread_custom",
      modelProvider: "custom",
      source: "vscode",
      threadSource: "user",
      title: "Custom thread",
      firstUserMessage: "hello from custom",
    },
    {
      id: "thread_router",
      modelProvider: "codex-multi-router",
      source: "vscode",
      threadSource: "user",
      title: "Router thread",
      firstUserMessage: "hello from router",
    },
    {
      id: "thread_deepseek",
      modelProvider: "deepseek",
      source: "vscode",
      threadSource: "user",
      title: "DeepSeek thread",
      firstUserMessage: "hello from deepseek",
    },
  ]);

  const result = syncCodexBridgeConversationProviders({ homeDir });

  assert.equal(result.totalNormalizedThreads, 4);
  assert.equal(providerCount(dbPath, "openai"), 4);
  for (const id of ["thread_litellm", "thread_custom", "thread_router", "thread_deepseek"]) {
    const metadata = threadMetadata(dbPath, id);
    assert.equal(metadata.model_provider, "openai");
    assert.equal(metadata.source, "vscode");
    assert.equal(metadata.thread_source, "user");
    assert.equal(metadata.has_user_event, 1);
  }
});

test("syncCodexBridgeConversationProviders marks existing OpenAI user threads as user events", () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const codexDir = path.join(homeDir, ".codex");
  fs.mkdirSync(codexDir, { recursive: true });
  const dbPath = createCodexStateDbWithMetadata(codexDir, [
    {
      id: "thread_openai_missing_user_event",
      modelProvider: "openai",
      source: "vscode",
      threadSource: "user",
      title: "Visible title",
      hasUserEvent: 0,
      firstUserMessage: "你好",
    },
    {
      id: "thread_empty_without_message",
      modelProvider: "openai",
      source: "vscode",
      threadSource: "user",
      title: "",
      hasUserEvent: 0,
      firstUserMessage: "",
    },
  ]);

  const result = syncCodexBridgeConversationProviders({ homeDir });
  const repaired = threadMetadata(dbPath, "thread_openai_missing_user_event");
  const empty = threadMetadata(dbPath, "thread_empty_without_message");

  assert.equal(result.totalNormalizedThreads, 1);
  assert.equal(repaired.model_provider, "openai");
  assert.equal(repaired.has_user_event, 1);
  assert.equal(empty.has_user_event, 0);
});

function makeTempProject() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "codex-bridge-test-"));
}

function createCodexStateDb(codexDir, rows, dbPath = path.join(codexDir, "state_5.sqlite"), options = {}) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(
      "CREATE TABLE threads (id TEXT PRIMARY KEY, model_provider TEXT, model TEXT, title TEXT)",
    );
    db.exec(
      "CREATE TABLE thread_spawn_edges (parent_thread_id TEXT, child_thread_id TEXT, status TEXT)",
    );
    const insert = db.prepare(
      "INSERT INTO threads (id, model_provider, model, title) VALUES (?, ?, ?, ?)",
    );
    for (const row of rows) {
      insert.run(...row);
    }
    const insertSpawnEdge = db.prepare(
      "INSERT INTO thread_spawn_edges (parent_thread_id, child_thread_id, status) VALUES (?, ?, ?)",
    );
    for (const row of options.spawnEdges || []) {
      insertSpawnEdge.run(...row);
    }
  } finally {
    db.close();
  }
  return dbPath;
}

function createCodexStateDbWithMetadata(codexDir, rows, dbPath = path.join(codexDir, "state_5.sqlite")) {
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(
      [
        "CREATE TABLE threads (",
        "id TEXT PRIMARY KEY,",
        "model_provider TEXT,",
        "model TEXT,",
        "title TEXT,",
        "source TEXT,",
        "thread_source TEXT,",
        "archived INTEGER DEFAULT 0,",
        "has_user_event INTEGER DEFAULT 0,",
        "first_user_message TEXT",
        ")",
      ].join(" "),
    );
    db.exec(
      "CREATE TABLE thread_spawn_edges (parent_thread_id TEXT, child_thread_id TEXT, status TEXT)",
    );
    const insert = db.prepare(
      "INSERT INTO threads (id, model_provider, model, title, source, thread_source, archived, has_user_event, first_user_message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const row of rows) {
      insert.run(
        row.id,
        row.modelProvider,
        row.model || "gpt-5.5",
        row.title,
        row.source,
        row.threadSource,
        row.archived || 0,
        row.hasUserEvent || 0,
        row.firstUserMessage ?? null,
      );
    }
  } finally {
    db.close();
  }
  return dbPath;
}

function threadCount(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT COUNT(*) AS count FROM threads").get().count;
  } finally {
    db.close();
  }
}

function threadTitle(dbPath, id) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT title FROM threads WHERE id = ?").get(id).title;
  } finally {
    db.close();
  }
}

function threadMetadata(dbPath, id) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db
      .prepare("SELECT model_provider, source, thread_source, archived, has_user_event FROM threads WHERE id = ?")
      .get(id);
  } finally {
    db.close();
  }
}

function threadSpawnEdgeCount(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT COUNT(*) AS count FROM thread_spawn_edges").get().count;
  } finally {
    db.close();
  }
}

function providerCount(dbPath, provider) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db
      .prepare("SELECT COUNT(*) AS count FROM threads WHERE model_provider = ?")
      .get(provider).count;
  } finally {
    db.close();
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
