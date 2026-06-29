import { createHash } from "node:crypto";
import { authModeForRoute, routeForModel } from "./config.js";
import { asArray, jsonResponse, stringifyJson, tryParseJson } from "./json.js";
import { callJsonUpstream, UpstreamHttpError, UpstreamNetworkError, UpstreamTimeoutError } from "./upstream.js";

const ANTHROPIC_VERSION = "2023-06-01";

export async function handleAnthropicMessagesRequest(
  requestBody,
  route,
  res,
  context = {},
) {
  ensureClaudeCompatibleRoute(route);
  const chatRequest = anthropicMessagesToChatRequest(requestBody, route);
  const upstreamUrl = joinChatCompletionsUrl(route.baseUrl);
  const upstream = await callJsonUpstream(upstreamUrl, route, chatRequest, context, {
    cacheFailures: true,
  });
  const response = chatCompletionToAnthropicMessage(upstream, requestBody, route);

  if (requestBody?.stream) {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.end(anthropicMessageToSse(response));
    return;
  }

  jsonResponse(res, 200, response, anthropicResponseHeaders());
}

export function routeForAnthropicModel(config = {}, requestedModel) {
  if (requestedModel) {
    return routeForModel(config, requestedModel);
  }
  const route = asArray(config.models).find((candidate) =>
    String(candidate?.api || "") === "chat_completions" &&
    authModeForRoute(candidate) === "api_key",
  );
  if (route) {
    return route;
  }
  return routeForModel(config);
}

export function handleAnthropicCountTokensRequest(requestBody, route, res) {
  ensureClaudeCompatibleRoute(route);
  jsonResponse(
    res,
    200,
    {
      input_tokens: estimateAnthropicInputTokens(requestBody),
    },
    anthropicResponseHeaders(),
  );
}

export function sendAnthropicError(res, error) {
  const statusCode = Number(error?.statusCode || 500);
  const payload = {
    type: "error",
    error: {
      type: anthropicErrorType(error, statusCode),
      message: anthropicErrorMessage(error),
    },
  };
  const wantsStream = Boolean(error?.anthropicStream);
  if (wantsStream) {
    if (!res.headersSent) {
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache",
        connection: "keep-alive",
        ...anthropicResponseHeaders(),
      });
    }
    res.end(sseEvent("error", payload));
    return;
  }
  jsonResponse(res, statusCode, payload, anthropicResponseHeaders());
}

export function ensureClaudeCompatibleRoute(route = {}) {
  if (authModeForRoute(route) === "codex_openai") {
    const error = new Error(
      "Claude Code 本地入口不支持复用 Codex/OpenAI 订阅路由。请在 CodexBridge 里为 Claude Code 选择 API 模型。",
    );
    error.statusCode = 400;
    error.code = "claude_code_codex_subscription_not_supported";
    throw error;
  }
  if (String(route.api || "") !== "chat_completions") {
    const error = new Error(
      "Claude Code 本地入口当前只支持 Chat Completions 型上游路由。请改选支持 API 的聊天模型。",
    );
    error.statusCode = 400;
    error.code = "claude_code_route_api_not_supported";
    throw error;
  }
}

function anthropicMessagesToChatRequest(requestBody = {}, route = {}) {
  const messages = [];
  const systemText = anthropicSystemToText(requestBody.system);
  if (systemText) {
    messages.push({
      role: "system",
      content: systemText,
    });
  }

  for (const message of asArray(requestBody.messages)) {
    messages.push(...anthropicMessageToOpenAiMessages(message, route));
  }

  const body = {
    model: route.model,
    messages,
    stream: false,
  };
  const thinkingEffort = anthropicThinkingToReasoningEffort(requestBody.thinking);
  if (thinkingEffort) {
    body.reasoning_effort = thinkingEffort;
  }

  if (Number.isFinite(Number(requestBody.max_tokens))) {
    body.max_tokens = Math.max(1, Math.floor(Number(requestBody.max_tokens)));
  }
  if (typeof requestBody.temperature === "number" && !thinkingEffort) {
    body.temperature = requestBody.temperature;
  }
  if (typeof requestBody.top_p === "number" && !thinkingEffort) {
    body.top_p = requestBody.top_p;
  }
  if (requestBody.stop_sequences !== undefined) {
    body.stop = asArray(requestBody.stop_sequences);
  }
  if (Array.isArray(requestBody.tools) && requestBody.tools.length) {
    body.tools = requestBody.tools.map(anthropicToolToOpenAiTool);
  }

  const toolChoice = anthropicToolChoiceToOpenAi(requestBody.tool_choice);
  if (toolChoice !== undefined) {
    body.tool_choice = toolChoice;
  }

  for (const key of asArray(route.dropParams)) {
    delete body[key];
  }

  return body;
}

function anthropicSystemToText(system) {
  if (typeof system === "string") {
    return system;
  }
  if (!Array.isArray(system)) {
    return "";
  }
  return system
    .map((block) => {
      if (typeof block === "string") {
        return block;
      }
      if (block?.type === "text") {
        return block.text || "";
      }
      return "";
    })
    .filter(Boolean)
    .join("\n\n");
}

function anthropicMessageToOpenAiMessages(message = {}, route = {}) {
  const role = String(message.role || "user").trim().toLowerCase();
  const contentBlocks = normalizeAnthropicBlocks(message.content);

  if (role === "assistant") {
    const textParts = [];
    const toolCalls = [];
    const thinkingParts = [];
    for (const block of contentBlocks) {
      if (block.type === "text") {
        textParts.push(block.text || "");
        continue;
      }
      if (block.type === "thinking") {
        thinkingParts.push(anthropicThinkingBlockToText(block));
        continue;
      }
      if (block.type === "tool_use") {
        toolCalls.push({
          id: block.id || `toolu_${Math.random().toString(36).slice(2, 10)}`,
          type: "function",
          function: {
            name: block.name || "tool",
            arguments: stringifyJson(block.input || {}),
          },
        });
      }
    }
    if (textParts.length === 0 && toolCalls.length === 0 && thinkingParts.length === 0) {
      return [];
    }
    const assistantMessage = {
      role: "assistant",
      content: textParts.join("\n"),
      ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
    };
    if (thinkingParts.length) {
      const reasoning = thinkingParts.filter(Boolean).join("\n\n");
      if (supportsAnthropicReasoningContent(route)) {
        assistantMessage.reasoning_content = reasoning;
      } else {
        assistantMessage.content = mergeThinkingCompatibilityText(assistantMessage.content, reasoning);
      }
    }
    return [
      assistantMessage,
    ];
  }

  const openAiMessages = [];
  const userParts = [];
  for (const block of contentBlocks) {
    if (block.type === "tool_result") {
      if (userParts.length) {
        openAiMessages.push({
          role: "user",
          content: userParts.splice(0),
        });
      }
      openAiMessages.push({
        role: "tool",
        tool_call_id: block.tool_use_id || block.toolUseId || "tool_result",
        content: anthropicToolResultToText(block.content, block.is_error),
      });
      continue;
    }
    const converted = anthropicContentBlockToOpenAiPart(block, route);
    if (converted) {
      userParts.push(converted);
    }
  }
  if (userParts.length) {
    openAiMessages.push({
      role: role === "assistant" ? "assistant" : "user",
      content: userParts,
    });
  }
  return openAiMessages;
}

function anthropicContentBlockToOpenAiPart(block = {}, route = {}) {
  if (block.type === "text") {
    return {
      type: "text",
      text: block.text || "",
    };
  }
  if (block.type === "image") {
    return anthropicImageBlockToOpenAiPart(block, route);
  }
  if (block.type === "document") {
    return {
      type: "text",
      text: anthropicDocumentBlockToText(block, route),
    };
  }
  if (block.type === "thinking" || block.type === "redacted_thinking") {
    return null;
  }
  return null;
}

function anthropicToolResultToText(content, isError = false) {
  const prefix = isError ? "[tool_result_error]\n" : "";
  if (typeof content === "string") {
    return `${prefix}${content}`;
  }
  if (Array.isArray(content)) {
    const text = content
      .map((item) => {
        if (typeof item === "string") {
          return item;
        }
        if (item?.type === "text") {
          return item.text || "";
        }
        return stringifyJson(item);
      })
      .filter(Boolean)
      .join("\n");
    return `${prefix}${text}`;
  }
  return `${prefix}${stringifyJson(content ?? "")}`;
}

function normalizeAnthropicBlocks(content) {
  if (typeof content === "string") {
    return [{ type: "text", text: content }];
  }
  return asArray(content).map((block) => {
    if (typeof block === "string") {
      return { type: "text", text: block };
    }
    return block && typeof block === "object" ? block : { type: "text", text: stringifyJson(block) };
  });
}

function anthropicToolToOpenAiTool(tool = {}) {
  return {
    type: "function",
    function: {
      name: String(tool.name || "tool"),
      description: String(tool.description || ""),
      parameters: tool.input_schema || { type: "object", properties: {} },
    },
  };
}

function anthropicToolChoiceToOpenAi(value) {
  if (!value) {
    return undefined;
  }
  if (typeof value === "string") {
    if (value === "any") {
      return "required";
    }
    if (["auto", "none", "required"].includes(value)) {
      return value;
    }
  }
  if (typeof value !== "object") {
    return undefined;
  }
  if (value.type === "any") {
    return "required";
  }
  if (value.type === "auto" || value.type === "none") {
    return value.type;
  }
  if (value.type === "tool" && value.name) {
    return {
      type: "function",
      function: {
        name: value.name,
      },
    };
  }
  return undefined;
}

function chatCompletionToAnthropicMessage(upstream = {}, requestBody = {}, route = {}) {
  const message = upstream?.choices?.[0]?.message || {};
  const extracted = extractAnthropicResponseTextAndThinking(message);
  const text = extracted.text;
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const content = [];
  for (const thinkingBlock of extracted.thinkingBlocks) {
    content.push(thinkingBlock);
  }
  if (text) {
    content.push({
      type: "text",
      text,
    });
  }
  for (const toolCall of toolCalls) {
    content.push({
      type: "tool_use",
      id: toolCall.id || `toolu_${Math.random().toString(36).slice(2, 10)}`,
      name: toolCall?.function?.name || toolCall?.name || "tool",
      input: parseToolArguments(toolCall?.function?.arguments),
    });
  }
  return {
    id: `msg_codexbridge_${Math.random().toString(36).slice(2, 12)}`,
    type: "message",
    role: "assistant",
    model: String(requestBody.model || route.id || route.model || ""),
    content: content.length
      ? content
      : [{ type: "text", text: "" }],
    stop_reason: toolCalls.length ? "tool_use" : normalizeStopReason(upstream?.choices?.[0]?.finish_reason),
    stop_sequence: null,
    usage: anthropicUsage(upstream?.usage),
  };
}

function parseToolArguments(value) {
  const parsed = tryParseJson(typeof value === "string" ? value : stringifyJson(value));
  return parsed && typeof parsed === "object" ? parsed : {};
}

function anthropicUsage(usage = {}) {
  return {
    input_tokens: Number(usage.prompt_tokens || 0),
    output_tokens: Number(usage.completion_tokens || 0),
  };
}

function normalizeStopReason(value) {
  if (value === "length") {
    return "max_tokens";
  }
  if (value === "tool_calls") {
    return "tool_use";
  }
  return "end_turn";
}

function anthropicMessageToSse(message) {
  const events = [];
  events.push(sseEvent("message_start", {
    type: "message_start",
    message: {
      id: message.id,
      type: "message",
      role: "assistant",
      model: message.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: Number(message.usage?.input_tokens || 0),
        output_tokens: 0,
      },
    },
  }));

  message.content.forEach((block, index) => {
    events.push(sseEvent("content_block_start", {
      type: "content_block_start",
      index,
      content_block: block.type === "text"
        ? { type: "text", text: "" }
        : block.type === "thinking"
          ? { type: "thinking", thinking: "" }
          : {
          type: "tool_use",
          id: block.id,
          name: block.name,
          input: {},
        },
    }));

    if (block.type === "text") {
      for (const chunk of splitAnthropicStreamText(block.text || "", 24)) {
        events.push(sseEvent("content_block_delta", {
          type: "content_block_delta",
          index,
          delta: {
            type: "text_delta",
            text: chunk,
          },
        }));
      }
    } else if (block.type === "thinking") {
      for (const chunk of splitAnthropicStreamText(block.thinking || "", 32)) {
        events.push(sseEvent("content_block_delta", {
          type: "content_block_delta",
          index,
          delta: {
            type: "thinking_delta",
            thinking: chunk,
          },
        }));
      }
      events.push(sseEvent("content_block_delta", {
        type: "content_block_delta",
        index,
        delta: {
          type: "signature_delta",
          signature: block.signature || anthropicThinkingSignature(block.thinking || ""),
        },
      }));
    } else if (block.type === "tool_use") {
      const chunks = splitAnthropicStreamJson(block.input || {});
      for (const chunk of chunks) {
        events.push(sseEvent("content_block_delta", {
          type: "content_block_delta",
          index,
          delta: {
            type: "input_json_delta",
            partial_json: chunk,
          },
        }));
      }
    }

    events.push(sseEvent("content_block_stop", {
      type: "content_block_stop",
      index,
    }));
    if (index < message.content.length - 1) {
      events.push(sseEvent("ping", { type: "ping" }));
    }
  });

  events.push(sseEvent("message_delta", {
    type: "message_delta",
    delta: {
      stop_reason: message.stop_reason,
      stop_sequence: message.stop_sequence ?? null,
    },
    usage: {
      output_tokens: Number(message.usage?.output_tokens || 0),
    },
  }));
  events.push(sseEvent("message_stop", { type: "message_stop" }));
  events.push("event: ping\ndata: {\"type\":\"ping\"}\n\n");
  return events.join("");
}

function sseEvent(name, payload) {
  return `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function estimateAnthropicInputTokens(requestBody = {}) {
  const text = JSON.stringify({
    system: requestBody.system || "",
    messages: requestBody.messages || [],
    tools: requestBody.tools || [],
  });
  return Math.max(1, Math.ceil(Buffer.byteLength(text, "utf8") / 4));
}

function splitAnthropicStreamText(text, targetChunkLength = 24) {
  const value = String(text || "");
  if (!value) {
    return [""];
  }
  const chunks = [];
  for (let index = 0; index < value.length; index += targetChunkLength) {
    chunks.push(value.slice(index, index + targetChunkLength));
  }
  return chunks;
}

function splitAnthropicStreamJson(input) {
  const raw = JSON.stringify(input || {});
  if (!raw || raw === "{}") {
    return [""];
  }
  return ["", ...splitAnthropicStreamText(raw, 18)];
}

function joinChatCompletionsUrl(baseUrl) {
  return `${String(baseUrl || "").replace(/\/+$/, "")}/chat/completions`;
}

function anthropicResponseHeaders() {
  return {
    "anthropic-version": ANTHROPIC_VERSION,
  };
}

function anthropicErrorMessage(error) {
  if (error instanceof UpstreamHttpError || error instanceof UpstreamNetworkError || error instanceof UpstreamTimeoutError) {
    return error.message;
  }
  return String(error?.message || error || "CodexBridge Anthropic gateway error");
}

function anthropicErrorType(error, statusCode) {
  const message = String(error?.message || "").toLowerCase();
  if (statusCode === 529 || /overload/.test(message)) {
    return "overloaded_error";
  }
  if (statusCode >= 500) {
    return "api_error";
  }
  if (statusCode === 401) {
    return "authentication_error";
  }
  if (statusCode === 429) {
    return "rate_limit_error";
  }
  return "invalid_request_error";
}

function anthropicThinkingToReasoningEffort(thinking) {
  if (!thinking || thinking.type === "disabled") {
    return "";
  }
  const budget = Number(thinking?.budget_tokens || 0);
  if (budget >= 16_000) {
    return "xhigh";
  }
  if (budget >= 8_000) {
    return "high";
  }
  if (budget >= 2_048) {
    return "medium";
  }
  return "low";
}

function anthropicThinkingBlockToText(block = {}) {
  const text = String(block.thinking || "").trim();
  if (!text) {
    return "";
  }
  if (block.signature) {
    return `${text}\n[signature:${block.signature}]`;
  }
  return text;
}

function supportsAnthropicReasoningContent(route = {}) {
  const provider = String(route.provider || route.providerId || "").toLowerCase();
  if (provider.includes("deepseek") || provider.includes("minimax") || provider.includes("zhipu")) {
    return true;
  }
  const model = String(route.model || route.id || "").toLowerCase();
  if (model.includes("deepseek") || model.includes("minimax") || model.includes("glm")) {
    return true;
  }
  try {
    const host = new URL(route.baseUrl || "").hostname.toLowerCase();
    return ["deepseek", "minimax", "zhipu", "bigmodel"].some((token) => host.includes(token));
  } catch {
    return false;
  }
}

function anthropicImageBlockToOpenAiPart(block = {}, route = {}) {
  const source = block.source || {};
  if (source.type === "base64" && source.media_type && source.data) {
    return {
      type: "image_url",
      image_url: {
        url: `data:${source.media_type};base64,${source.data}`,
      },
    };
  }
  if (source.type === "url" && source.url) {
    return {
      type: "image_url",
      image_url: {
        url: source.url,
      },
    };
  }
  if (source.type === "file" && source.file_id) {
    const policy = anthropicFileProxyPolicy(route);
    if (policy.mode === "strict") {
      throw anthropicFileProxyError("当前路由的 Claude 文件代理策略是 strict，不能接收 image(file_id) 输入。");
    }
    return {
      type: "text",
      text: `[image file input omitted for chat-completions compatibility]\nfile_id: ${source.file_id}`,
    };
  }
  return null;
}

function anthropicDocumentBlockToText(block = {}, route = {}) {
  const policy = anthropicFileProxyPolicy(route);
  const source = block.source || {};
  const title = block.title ? `\ntitle: ${block.title}` : "";
  const context = block.context ? `\ncontext: ${block.context}` : "";
  if (source.type === "url" && source.url) {
    if (policy.mode === "strict") {
      throw anthropicFileProxyError("当前路由的 Claude 文件代理策略是 strict，不能接收 document(url) 输入。");
    }
    return `[document input provided via URL for Claude compatibility bridge]\nurl: ${source.url}${title}${context}`;
  }
  if (source.type === "file" && source.file_id) {
    if (policy.mode === "strict") {
      throw anthropicFileProxyError("当前路由的 Claude 文件代理策略是 strict，不能接收 document(file_id) 输入。");
    }
    return `[document file input provided for Claude compatibility bridge]\nfile_id: ${source.file_id}${title}${context}`;
  }
  if (source.type === "base64") {
    if (policy.mode === "strict") {
      throw anthropicFileProxyError("当前路由的 Claude 文件代理策略是 strict，不能接收 document(base64) 输入。");
    }
    return (
      `[document base64 input provided for Claude compatibility bridge]\n` +
      `media_type: ${source.media_type || "application/octet-stream"}\n` +
      `base64_chars: ${String(source.data || "").length}\n` +
      `content_sha256: ${base64PayloadHash(source.data || "")}${title}${context}`
    );
  }
  return `[document input omitted for chat-completions compatibility]${title}${context}`;
}

function extractAnthropicResponseTextAndThinking(message = {}) {
  const contentParts = Array.isArray(message.content) ? message.content : [message.content];
  const textParts = [];
  const thinkingBlocks = normalizedReasoningBlocksFromMessage(message);

  for (const part of contentParts) {
    if (typeof part === "string") {
      const extracted = extractThinkTaggedText(part);
      if (extracted.thinking) {
        thinkingBlocks.push({
          type: "thinking",
          thinking: extracted.thinking,
          signature: anthropicThinkingSignature(extracted.thinking),
        });
      }
      if (extracted.text) {
        textParts.push(extracted.text);
      }
      continue;
    }
    if (!part || typeof part !== "object") {
      continue;
    }
    if (part.type === "text") {
      const extracted = extractThinkTaggedText(part.text || "");
      if (extracted.thinking) {
        thinkingBlocks.push({
          type: "thinking",
          thinking: extracted.thinking,
          signature: anthropicThinkingSignature(extracted.thinking),
        });
      }
      if (extracted.text) {
        textParts.push(extracted.text);
      }
      continue;
    }
    if ((part.type === "reasoning" || part.type === "thinking") && (part.text || part.reasoning || part.thinking)) {
      const thinking = String(part.reasoning || part.thinking || part.text || "").trim();
      if (thinking) {
        thinkingBlocks.push({
          type: "thinking",
          thinking,
          signature: part.signature || anthropicThinkingSignature(thinking),
        });
      }
    }
  }

  return {
    text: textParts.filter(Boolean).join("\n"),
    thinkingBlocks: dedupeThinkingBlocks(thinkingBlocks),
  };
}

function extractThinkTaggedText(value) {
  const raw = String(value || "");
  const thinkingParts = [];
  const visible = raw.replace(/<think>([\s\S]*?)<\/think>/gi, (_match, captured) => {
    const thinking = String(captured || "").trim();
    if (thinking) {
      thinkingParts.push(thinking);
    }
    return "";
  }).trim();
  return {
    text: visible,
    thinking: thinkingParts.join("\n\n"),
  };
}

function anthropicFileProxyPolicy(route = {}) {
  const mode = String(route?.anthropicFileProxy?.mode || "compat").trim().toLowerCase();
  return {
    mode: ["compat", "strict"].includes(mode) ? mode : "compat",
  };
}

function anthropicFileProxyError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  error.code = "anthropic_file_proxy_rejected";
  return error;
}

function mergeThinkingCompatibilityText(content, reasoning) {
  const visible = String(content || "").trim();
  const thought = String(reasoning || "").trim();
  if (!thought) {
    return visible;
  }
  return [
    "[assistant thinking preserved for compatibility]",
    thought,
    visible,
  ].filter(Boolean).join("\n");
}

function normalizedReasoningBlocksFromMessage(message = {}) {
  const blocks = [];
  for (const entry of normalizedReasoningEntries(message)) {
    const thinking = String(entry.text || "").trim();
    if (!thinking) {
      continue;
    }
    blocks.push({
      type: "thinking",
      thinking,
      signature: entry.signature || anthropicThinkingSignature(thinking),
    });
  }
  return dedupeThinkingBlocks(blocks);
}

function normalizedReasoningEntries(message = {}) {
  const entries = [];
  collectReasoningEntry(entries, message.reasoning_content, message.reasoning_signature);
  collectReasoningEntry(entries, message.reasoningContent, message.reasoningSignature);
  collectReasoningEntry(entries, message.reasoning, message.reasoning_signature);
  collectReasoningEntry(entries, message.reasoning_text, message.reasoning_signature);
  collectReasoningEntry(entries, message.reasoningText, message.reasoningSignature);
  collectReasoningEntry(entries, message.reasoning_output, message.reasoning_signature);
  collectReasoningEntry(entries, message.reasoningOutput, message.reasoningSignature);
  collectReasoningEntry(entries, message.thinking, message.signature);
  collectReasoningEntry(entries, message.reasoning_details || message.reasoningDetails, message.reasoning_signature);
  return entries;
}

function collectReasoningEntry(entries, value, fallbackSignature = "") {
  if (!value) {
    return;
  }
  if (typeof value === "string") {
    entries.push({ text: value, signature: fallbackSignature || "" });
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectReasoningEntry(entries, item, fallbackSignature);
    }
    return;
  }
  if (typeof value !== "object") {
    entries.push({ text: String(value), signature: fallbackSignature || "" });
    return;
  }
  const nestedSignature = value.signature || value.reasoning_signature || fallbackSignature || "";
  for (const key of ["text", "reasoning", "thinking", "content", "output", "summary"]) {
    if (typeof value[key] === "string" && value[key].trim()) {
      entries.push({ text: value[key], signature: nestedSignature });
      return;
    }
  }
  if (Array.isArray(value.content)) {
    for (const item of value.content) {
      collectReasoningEntry(entries, item, nestedSignature);
    }
  }
}

function base64PayloadHash(value) {
  return createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

function dedupeThinkingBlocks(blocks) {
  const seen = new Set();
  return blocks.filter((block) => {
    const key = `${block.thinking}::${block.signature || ""}`;
    if (!block.thinking || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function anthropicThinkingSignature(text) {
  return createHash("sha256").update(String(text || ""), "utf8").digest("base64url");
}
