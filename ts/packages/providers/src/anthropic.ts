/**
 * Claude through the official SDK and the Messages API (ADR 0027). The SDK's own retries are off
 * (`resilient` is the only retry policy), and it is given the `fetch` from Effect's context, so
 * tests can replay recorded exchanges.
 */
import Anthropic from "@anthropic-ai/sdk";
import { Clock, Duration, Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { anthropicConfig } from "./config.ts";
import {
  AuthenticationFailed,
  ContextTooLong,
  InvalidRequest,
  OutOfCredit,
  Overloaded,
  type ProviderError,
  RateLimited,
  Timeout,
} from "./errors.ts";
import { Provider, resilient } from "./provider.ts";
import type { ChatRequest, ChatResponse, Item, ReasoningLevel, StopReason } from "./types.ts";

const PROVIDER = "anthropic";

// Request ----------------------------------------------------------------------------------------

/**
 * Claude's messages: an assistant turn is one message of content blocks (thinking, text,
 * tool_use); tool results that follow each other go back together, as one user message.
 */
export const toAnthropicMessages = (items: ReadonlyArray<Item>): Anthropic.MessageParam[] => {
  const messages: Anthropic.MessageParam[] = [];
  let assistant: Anthropic.ContentBlockParam[] = [];
  let results: Anthropic.ToolResultBlockParam[] = [];
  const flush = () => {
    if (assistant.length > 0) messages.push({ role: "assistant", content: assistant });
    if (results.length > 0) messages.push({ role: "user", content: results });
    assistant = [];
    results = [];
  };
  for (const item of items) {
    switch (item.type) {
      case "reasoning":
        // Thinking blocks go back exactly as received; another provider's reasoning is dropped.
        if (item.provider === PROVIDER) {
          if (results.length > 0) flush();
          assistant.push(item.data as Anthropic.ContentBlockParam);
        }
        break;
      case "text":
        if (results.length > 0) flush();
        assistant.push({ type: "text", text: item.text });
        break;
      case "tool_call":
        if (results.length > 0) flush();
        assistant.push({ type: "tool_use", id: item.id, name: item.name, input: item.arguments });
        break;
      case "tool_result":
        if (assistant.length > 0) {
          messages.push({ role: "assistant", content: assistant });
          assistant = [];
        }
        results.push({
          type: "tool_result",
          tool_use_id: item.callId,
          content: item.content,
          is_error: item.isError,
        });
        break;
      case "user":
        flush();
        messages.push({ role: "user", content: item.text });
        break;
    }
  }
  flush();
  return messages;
};

/** Opus 5.5 can't turn thinking off, so `off` is its lowest effort (ADR 0027). */
const effort = (level: ReasoningLevel) => (level === "off" ? "low" : level);

export const toAnthropicRequest = (
  request: ChatRequest,
  model: string,
): Anthropic.MessageCreateParamsNonStreaming => ({
  model,
  max_tokens: request.maxOutputTokens,
  system: request.system,
  messages: toAnthropicMessages(request.items),
  ...(request.tools.length > 0 && {
    tools: request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters as Anthropic.Tool.InputSchema,
    })),
  }),
  // Summarized thinking gives traces readable reasoning; the reasoning itself is unchanged.
  thinking: { type: "adaptive", display: "summarized" },
  output_config: { effort: effort(request.reasoning) },
  // Caches the stable start of each request (system prompt and tools); below Claude's minimum
  // cacheable size it silently does nothing.
  cache_control: { type: "ephemeral" },
});

// Response ---------------------------------------------------------------------------------------

const stopReason = (reason: Anthropic.StopReason | null): StopReason => {
  switch (reason) {
    case "tool_use":
      return "tool_calls";
    case "max_tokens":
    case "model_context_window_exceeded":
      return "max_tokens";
    case "refusal":
      return "refused";
    default:
      return "end";
  }
};

export const fromAnthropicResponse = (
  message: Anthropic.Message,
  latencyMs: number,
): ChatResponse => {
  const items: Item[] = [];
  for (const block of message.content) {
    switch (block.type) {
      case "thinking":
        items.push({
          type: "reasoning",
          provider: PROVIDER,
          summary: block.thinking || undefined,
          data: block,
        });
        break;
      case "redacted_thinking":
        items.push({ type: "reasoning", provider: PROVIDER, summary: undefined, data: block });
        break;
      case "text":
        items.push({ type: "text", text: block.text });
        break;
      case "tool_use":
        items.push({ type: "tool_call", id: block.id, name: block.name, arguments: block.input });
        break;
    }
  }
  const { usage } = message;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  return {
    items,
    stopReason: stopReason(message.stop_reason),
    usage: {
      // input_tokens counts only the uncached part.
      inputTokens: usage.input_tokens + cacheRead + (usage.cache_creation_input_tokens ?? 0),
      cachedInputTokens: cacheRead,
      outputTokens: usage.output_tokens,
      reasoningTokens: usage.output_tokens_details?.thinking_tokens,
    },
    model: message.model,
    latencyMs,
  };
};

// Errors -----------------------------------------------------------------------------------------

/** The SDK's typed errors, most specific first (the timeout error is a connection error). */
export const fromAnthropicError = (error: unknown): ProviderError => {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof Anthropic.APIConnectionTimeoutError)
    return new Timeout({ provider: PROVIDER });
  if (error instanceof Anthropic.APIConnectionError)
    return new Overloaded({ provider: PROVIDER, status: undefined, message });
  if (error instanceof Anthropic.RateLimitError) {
    const seconds = Number(error.headers.get("retry-after"));
    return new RateLimited({
      provider: PROVIDER,
      retryAfter: Number.isFinite(seconds) && seconds > 0 ? Duration.seconds(seconds) : undefined,
    });
  }
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new AuthenticationFailed({ provider: PROVIDER, message });
  }
  // 402: no credit left or a spend limit reached (ADR 0028).
  if (error instanceof Anthropic.APIError && error.type === "billing_error")
    return new OutOfCredit({ provider: PROVIDER, message });
  if (error instanceof Anthropic.APIError) {
    const status = error.status;
    if (status !== undefined && status >= 500)
      return new Overloaded({ provider: PROVIDER, status, message });
    if (/prompt is too long|context window|too many tokens/i.test(message))
      return new ContextTooLong({ provider: PROVIDER, message });
    return new InvalidRequest({ provider: PROVIDER, status, message });
  }
  return new InvalidRequest({ provider: PROVIDER, status: undefined, message });
};

// Layer ------------------------------------------------------------------------------------------

export const AnthropicProvider = Layer.effect(
  Provider,
  Effect.gen(function* () {
    const { apiKey, model } = yield* anthropicConfig;
    const fetch = yield* FetchHttpClient.Fetch;
    const client = new Anthropic({ apiKey: Redacted.value(apiKey), maxRetries: 0, fetch });

    const call = (request: ChatRequest) =>
      Effect.gen(function* () {
        const started = yield* Clock.currentTimeMillis;
        const message = yield* Effect.tryPromise({
          // The signal cancels the HTTP request when the call is interrupted (e.g. by a timeout).
          try: (signal) => client.messages.create(toAnthropicRequest(request, model), { signal }),
          catch: fromAnthropicError,
        });
        const latencyMs = (yield* Clock.currentTimeMillis) - started;
        return fromAnthropicResponse(message, latencyMs);
      });

    return Provider.of({
      name: PROVIDER,
      chat: (request) => call(request).pipe(resilient(PROVIDER)),
    });
  }),
);
