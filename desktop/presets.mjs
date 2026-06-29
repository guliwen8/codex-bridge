export const CODEX_MODEL_SLOTS = [
  { id: "gpt-5.5", label: "GPT-5.5" },
  { id: "gpt-5.4", label: "GPT-5.4" },
  { id: "gpt-5.4-mini", label: "GPT-5.4-Mini" },
  { id: "gpt-5.3-codex", label: "GPT-5.3-Codex" },
  { id: "gpt-5.2", label: "GPT-5.2" },
];

export const PROVIDERS = [
  {
    id: "codex",
    name: "GPT 订阅",
    shortName: "GPT",
    keyEnv: null,
    keyLabel: "使用 Codex/OpenAI 登录态",
    keyUrl: "https://chatgpt.com/codex",
    docsUrl: "https://developers.openai.com/codex",
    baseUrl: "https://chatgpt.com/backend-api/codex",
    authMode: "codex_openai",
    description: "GPT-5.5 / GPT-5.4 走 Codex 订阅，不需要 API Key。",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    shortName: "DeepSeek",
    keyEnv: "DEEPSEEK_API_KEY",
    keyLabel: "DeepSeek API Key",
    keyUrl: "https://platform.deepseek.com/api_keys",
    docsUrl: "https://api-docs.deepseek.com/",
    baseUrl: "https://api.deepseek.com/v1",
    authMode: "api_key",
    description: "DeepSeek 官方 OpenAI-compatible API。",
  },
  {
    id: "minimax",
    name: "MiniMax",
    shortName: "MiniMax",
    keyEnv: "MINIMAX_API_KEY",
    keyLabel: "MiniMax API Key",
    keyUrl: "https://www.minimaxi.com/",
    docsUrl: "https://platform.minimaxi.com/docs/api-reference/text-openai-api",
    baseUrl: "https://api.minimaxi.com/v1",
    authMode: "api_key",
    description: "MiniMax OpenAI-compatible API.",
  },
  {
    id: "zhipu",
    name: "智谱 GLM",
    shortName: "GLM",
    keyEnv: "ZHIPUAI_API_KEY",
    keyLabel: "智谱 API Key",
    keyUrl: "https://open.bigmodel.cn/usercenter/proj-mgmt/apikeys",
    docsUrl: "https://docs.bigmodel.cn/",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    authMode: "api_key",
    description: "智谱开放平台 OpenAI-compatible API。",
  },
];

export const MODEL_PRESETS = [
  route("codex-gpt-5-5", "codex", "GPT-5.5", "gpt-5.5", "responses", 258400, imageInput(codexFastMode())),
  route("codex-gpt-5-4", "codex", "GPT-5.4", "gpt-5.4", "responses", 258400, imageInput(codexFastMode())),
  route("codex-gpt-5-4-mini", "codex", "GPT-5.4-Mini", "gpt-5.4-mini", "responses", 258400, imageInput()),
  route("deepseek-v4-pro", "deepseek", "DeepSeek V4 Pro", "deepseek-v4-pro", "chat_completions", 1000000, {
    dropParams: ["response_format", "parallel_tool_calls"],
  }),
  route("deepseek-v4-flash", "deepseek", "DeepSeek V4 Flash", "deepseek-v4-flash", "chat_completions", 1000000, {
    dropParams: ["response_format", "parallel_tool_calls"],
  }),
  route("deepseek-r1", "deepseek", "DeepSeek R1", "deepseek-reasoner", "chat_completions", 64000, {
    dropParams: ["response_format", "parallel_tool_calls"],
  }),
  route("minimax-m3", "minimax", "MiniMax M3", "MiniMax-M3", "chat_completions", 204800, imageInput({
    dropParams: ["response_format", "parallel_tool_calls"],
  })),
  route("minimax-m2-7", "minimax", "MiniMax M2.7", "MiniMax-M2.7", "chat_completions", 204800, {
    dropParams: ["response_format", "parallel_tool_calls"],
  }),
  route("glm-5-1", "zhipu", "GLM-5.1", "glm-5.1", "chat_completions", 200000, {
    dropParams: ["parallel_tool_calls"],
  }),
  route("glm-4-6v", "zhipu", "GLM-4.6V", "glm-4.6v", "chat_completions", 128000, imageInput({
    dropParams: ["parallel_tool_calls"],
  })),
];

export function defaultSelectedModelIds(mode) {
  if (mode === "all_api") {
    return [
      "deepseek-v4-pro",
      "deepseek-v4-flash",
      "minimax-m3",
      "glm-5-1",
    ];
  }
  return [
    "codex-gpt-5-5",
    "codex-gpt-5-4",
    "deepseek-v4-pro",
    "minimax-m3",
    "glm-5-1",
  ];
}

export function providerById(id) {
  return PROVIDERS.find((provider) => provider.id === id);
}

function route(presetId, providerId, displayName, model, api, contextWindow, extra = {}) {
  const provider = providerById(providerId);
  return {
    presetId,
    providerId,
    displayName,
    description: `${displayName} via ${provider?.name || providerId}.`,
    api,
    baseUrl: provider?.baseUrl || "",
    model,
    authMode: provider?.authMode || "api_key",
    apiKeyEnv: provider?.keyEnv || undefined,
    contextWindow,
    ...extra,
  };
}

function imageInput(extra = {}) {
  return {
    inputModalities: ["text", "image"],
    ...extra,
  };
}

function codexFastMode(extra = {}) {
  return {
    additionalSpeedTiers: ["fast"],
    serviceTiers: [
      {
        id: "priority",
        name: "Fast",
        description: "1.5x speed, increased usage",
      },
    ],
    ...extra,
  };
}
