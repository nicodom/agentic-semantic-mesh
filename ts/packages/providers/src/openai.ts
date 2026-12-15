/**
 * OpenAI through the official SDK and the Responses API, stateless (ADR 0027): every call sends the
 * whole conversation with `store: false`, so OpenAI keeps nothing between calls. Reasoning comes
 * back as encrypted items, which go back unchanged on the next call so the model keeps its
 * reasoning across tool calls. As with Claude, the SDK's own retries are off and it is given the
 * `fetch` from Effect's context.
 */

import { Clock, Duration, Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import OpenAI from "openai";
import type {
  FunctionTool,
  Response,
  ResponseCreateParamsNonStreaming,
  ResponseInputItem,
  ResponseReasoningItem,
} from "openai/resources/responses/responses";
import { openaiConfig } from "./config.ts";
import {
  AuthenticationFailed,
  ContextTooLong,
  InvalidRequest,
  MalformedToolCall,
  OutOfCredit,
  Overloaded,
  type ProviderError,
  RateLimited,
  Timeout,
} from "./errors.ts";
import { Provider, resilient } from "./provider.ts";
import type { ChatRequest, ChatResponse, Item, ReasoningLevel, StopReason } from "./types.ts";

const PROVIDER = "openai";

// Request ----------------------------------------------------------------------------------------

/**
 * OpenAI's input is a flat list of typed items, close to ours: no turns to merge. A tool result
 * has no error flag, so a failed one says so in its text.
 */
export const toOpenAIInput = (items: ReadonlyArray<Item>): ResponseInputItem[] => {
  const input: ResponseInputItem[] = [];
  for (const item of items) {
    switch (item.type) {
      case "user":
        input.push({ role: "user", content: item.text });
        break;
      case "text":
        input.push({ role: "assistant", content: item.text });
        break;
      case "tool_call":
        input.push({
          type: "function_call",
          call_id: item.id,
          name: item.name,
          arguments: JSON.stringify(item.arguments),
        });
        break;
      case "tool_result":
        input.push({
          type: "function_call_output",
          call_id: item.callId,
          output: item.isError ? `Error: ${item.content}` : item.content,
        });
        break;
      case "reasoning":
        // Reasoning items go back exactly as received; another provider's reasoning is dropped.
        if (item.provider === PROVIDER) input.push(item.data as ResponseReasoningItem);
        break;
    }
  }
  return input;
};

/** GPT-6.2 Astra rejects effort `none`, so `off` is its lowest effort, as for Claude (ADR 0027). */
const effort = (level: ReasoningLevel) => (level === "off" ? "low" : level);

export const toOpenAIRequest = (
  request: ChatRequest,
  model: string,
): ResponseCreateParamsNonStreaming => ({
  model,
  instructions: request.system,
  input: toOpenAIInput(request.items),
  max_output_tokens: request.maxOutputTokens,
  // Stateless: reasoning items then carry their encrypted content without asking for it.
  store: false,
  // The summary gives traces readable reasoning; the reasoning itself is unchanged.
  reasoning: { effort: effort(request.reasoning), summary: "auto" },
  ...(request.tools.length > 0 && {
    tools: request.tools.map(
      (tool): FunctionTool => ({
        type: "function",
        name: tool.name,
        description: tool.description,
        parameters: { ...tool.parameters },
        // Strict mode needs every field required; tools check their arguments themselves.
        strict: false,
      }),
    ),
  }),
});

// Response ---------------------------------------------------------------------------------------

/** Arguments arrive as a JSON string, which may not parse. */
const parseArguments = (
  callId: string,
  toolName: string,
  raw: string,
): Effect.Effect<unknown, MalformedToolCall> =>
  Effect.try({
    try: () => JSON.parse(raw) as unknown,
    catch: () => new MalformedToolCall({ provider: PROVIDER, callId, toolName, rawArguments: raw }),
  });

const stopReason = (response: Response, refused: boolean, toolCalls: boolean): StopReason => {
  if (refused || response.incomplete_details?.reason === "content_filter") return "refused";
  if (response.incomplete_details?.reason === "max_output_tokens") return "max_tokens";
  return toolCalls ? "tool_calls" : "end";
};

export const fromOpenAIResponse = (
  response: Response,
  latencyMs: number,
): Effect.Effect<ChatResponse, MalformedToolCall> =>
  Effect.gen(function* () {
    const items: Item[] = [];
    let refused = false;
    for (const output of response.output) {
      switch (output.type) {
        case "reasoning":
          items.push({
            type: "reasoning",
            provider: PROVIDER,
            summary: output.summary.map((part) => part.text).join("\n") || undefined,
            data: output,
          });
          break;
        case "message":
          for (const part of output.content) {
            // A refusal is kept as text, so the agent can show why.
            if (part.type === "refusal") refused = true;
            items.push({ type: "text", text: part.type === "refusal" ? part.refusal : part.text });
          }
          break;
        case "function_call":
          // A call cut off by the token limit has incomplete arguments; the stop reason says why.
          if (output.status === "incomplete") break;
          items.push({
            type: "tool_call",
            id: output.call_id,
            name: output.name,
            arguments: yield* parseArguments(output.call_id, output.name, output.arguments),
          });
          break;
      }
    }
    const usage = response.usage;
    return {
      items,
      stopReason: stopReason(
        response,
        refused,
        items.some((item) => item.type === "tool_call"),
      ),
      usage: {
        // input_tokens includes the cached part.
        inputTokens: usage?.input_tokens ?? 0,
        cachedInputTokens: usage?.input_tokens_details.cached_tokens ?? 0,
        outputTokens: usage?.output_tokens ?? 0,
        reasoningTokens: usage?.output_tokens_details.reasoning_tokens,
      },
      model: response.model,
      latencyMs,
    } satisfies ChatResponse;
  });

// Errors -----------------------------------------------------------------------------------------

/** The SDK's typed errors, most specific first (the timeout error is a connection error). */
export const fromOpenAIError = (error: unknown): ProviderError => {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof OpenAI.APIConnectionTimeoutError) return new Timeout({ provider: PROVIDER });
  if (error instanceof OpenAI.APIConnectionError)
    return new Overloaded({ provider: PROVIDER, status: undefined, message });
  // OpenAI uses 429 for an account out of credit too, which no retry can fix (ADR 0028).
  if (error instanceof OpenAI.RateLimitError && error.type === "insufficient_quota")
    return new OutOfCredit({ provider: PROVIDER, message });
  if (error instanceof OpenAI.RateLimitError) {
    const seconds = Number(error.headers.get("retry-after"));
    return new RateLimited({
      provider: PROVIDER,
      retryAfter: Number.isFinite(seconds) && seconds > 0 ? Duration.seconds(seconds) : undefined,
    });
  }
  if (error instanceof OpenAI.AuthenticationError || error instanceof OpenAI.PermissionDeniedError)
    return new AuthenticationFailed({ provider: PROVIDER, message });
  if (error instanceof OpenAI.APIError) {
    const status = error.status;
    if (status !== undefined && status >= 500)
      return new Overloaded({ provider: PROVIDER, status, message });
    if (error.code === "context_length_exceeded" || /context (window|length)/i.test(message))
      return new ContextTooLong({ provider: PROVIDER, message });
    return new InvalidRequest({ provider: PROVIDER, status, message });
  }
  return new InvalidRequest({ provider: PROVIDER, status: undefined, message });
};

// Layer ------------------------------------------------------------------------------------------

export const OpenAIProvider = Layer.effect(
  Provider,
  Effect.gen(function* () {
    const { apiKey, model } = yield* openaiConfig;
    const fetch = yield* FetchHttpClient.Fetch;
    const client = new OpenAI({ apiKey: Redacted.value(apiKey), maxRetries: 0, fetch });

    const call = (request: ChatRequest) =>
      Effect.gen(function* () {
        const started = yield* Clock.currentTimeMillis;
        const response = yield* Effect.tryPromise({
          // The signal cancels the HTTP request when the call is interrupted (e.g. by a timeout).
          try: (signal) => client.responses.create(toOpenAIRequest(request, model), { signal }),
          catch: fromOpenAIError,
        });
        const latencyMs = (yield* Clock.currentTimeMillis) - started;
        return yield* fromOpenAIResponse(response, latencyMs);
      });

    return Provider.of({
      name: PROVIDER,
      chat: (request) => call(request).pipe(resilient(PROVIDER)),
    });
  }),
);
