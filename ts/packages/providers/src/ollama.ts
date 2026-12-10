/**
 * The local model through Ollama's native `/api/chat` (ADR 0027), over plain HTTP with no SDK, so
 * every field sent and received is visible here.
 */
import { Clock, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";
import { ollamaConfig } from "./config.ts";
import {
  ContextTooLong,
  InvalidRequest,
  MalformedToolCall,
  Overloaded,
  type ProviderError,
} from "./errors.ts";
import { Provider, resilient } from "./provider.ts";
import type { ChatRequest, ChatResponse, Item } from "./types.ts";

const PROVIDER = "local";

// Request ----------------------------------------------------------------------------------------

interface OllamaToolCall {
  readonly function: { readonly name: string; readonly arguments: unknown };
}

interface OllamaMessage {
  readonly role: "system" | "user" | "assistant" | "tool";
  readonly content: string;
  readonly thinking?: string;
  readonly tool_calls?: ReadonlyArray<OllamaToolCall>;
  readonly tool_name?: string;
}

/** Ollama's messages: an assistant turn is one message; each tool result is its own message. */
export const toOllamaMessages = (system: string, items: ReadonlyArray<Item>): OllamaMessage[] => {
  const messages: OllamaMessage[] = [{ role: "system", content: system }];
  const toolNames = new Map<string, string>();
  let turn: { content: string[]; thinking: string[]; calls: OllamaToolCall[] } = {
    content: [],
    thinking: [],
    calls: [],
  };
  const flushTurn = () => {
    if (turn.content.length + turn.thinking.length + turn.calls.length === 0) return;
    messages.push({
      role: "assistant",
      content: turn.content.join(""),
      ...(turn.thinking.length > 0 && { thinking: turn.thinking.join("") }),
      ...(turn.calls.length > 0 && { tool_calls: turn.calls }),
    });
    turn = { content: [], thinking: [], calls: [] };
  };
  for (const item of items) {
    switch (item.type) {
      case "text":
        turn.content.push(item.text);
        break;
      case "reasoning":
        // Qwen3 doesn't need its thinking back, but it is the model's own turn, so it is kept.
        if (item.provider === PROVIDER && typeof item.data === "string")
          turn.thinking.push(item.data);
        break;
      case "tool_call":
        toolNames.set(item.id, item.name);
        turn.calls.push({ function: { name: item.name, arguments: item.arguments } });
        break;
      case "user":
        flushTurn();
        messages.push({ role: "user", content: item.text });
        break;
      case "tool_result":
        flushTurn();
        messages.push({
          role: "tool",
          // Ollama matches a result to its call by tool name, not by call id.
          tool_name: toolNames.get(item.callId) ?? "",
          content: item.isError ? `Error: ${item.content}` : item.content,
        });
        break;
    }
  }
  flushTurn();
  return messages;
};

export const toOllamaRequest = (request: ChatRequest, model: string) => ({
  model,
  stream: false,
  // Qwen3's thinking is on or off; the effort levels above `off` all mean on (ADR 0027).
  think: request.reasoning !== "off",
  messages: toOllamaMessages(request.system, request.items),
  ...(request.tools.length > 0 && {
    tools: request.tools.map((tool) => ({
      type: "function",
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    })),
  }),
  options: { num_predict: request.maxOutputTokens },
});

// Response ---------------------------------------------------------------------------------------

const OllamaResponse = Schema.Struct({
  model: Schema.String,
  message: Schema.Struct({
    content: Schema.String,
    thinking: Schema.optional(Schema.String),
    tool_calls: Schema.optional(
      Schema.Array(
        Schema.Struct({
          id: Schema.optional(Schema.String),
          function: Schema.Struct({ name: Schema.String, arguments: Schema.Unknown }),
        }),
      ),
    ),
  }),
  done_reason: Schema.optional(Schema.String),
  prompt_eval_count: Schema.optional(Schema.Finite),
  prompt_eval_cached_count: Schema.optional(Schema.Finite),
  eval_count: Schema.optional(Schema.Finite),
});

/** Arguments arrive as an object; some models send a JSON string instead, which may not parse. */
const parseArguments = (
  callId: string,
  toolName: string,
  raw: unknown,
): Effect.Effect<unknown, MalformedToolCall> => {
  if (typeof raw !== "string") return Effect.succeed(raw);
  return Effect.try({
    try: () => JSON.parse(raw) as unknown,
    catch: () => new MalformedToolCall({ provider: PROVIDER, callId, toolName, rawArguments: raw }),
  });
};

export const fromOllamaResponse = (
  body: unknown,
  latencyMs: number,
): Effect.Effect<ChatResponse, InvalidRequest | MalformedToolCall> =>
  Effect.gen(function* () {
    const response = yield* Schema.decodeUnknownEffect(OllamaResponse)(body).pipe(
      Effect.mapError(
        (error) =>
          new InvalidRequest({
            provider: PROVIDER,
            status: undefined,
            message: `Unexpected response: ${error.message}`,
          }),
      ),
    );
    const { message } = response;
    const items: Item[] = [];
    if (message.thinking) {
      items.push({
        type: "reasoning",
        provider: PROVIDER,
        summary: message.thinking,
        data: message.thinking,
      });
    }
    if (message.content) items.push({ type: "text", text: message.content });
    const calls = message.tool_calls ?? [];
    for (const [index, call] of calls.entries()) {
      const id = call.id ?? `call_${index}`;
      const args = yield* parseArguments(id, call.function.name, call.function.arguments);
      items.push({ type: "tool_call", id, name: call.function.name, arguments: args });
    }
    return {
      items,
      // Ollama reports "stop" even when the model asks for tools.
      stopReason:
        calls.length > 0 ? "tool_calls" : response.done_reason === "length" ? "max_tokens" : "end",
      usage: {
        inputTokens: response.prompt_eval_count ?? 0,
        cachedInputTokens: response.prompt_eval_cached_count ?? 0,
        outputTokens: response.eval_count ?? 0,
        // Ollama counts thinking inside eval_count without a separate figure.
        reasoningTokens: undefined,
      },
      model: response.model,
      latencyMs,
    } satisfies ChatResponse;
  });

/** Ollama's error responses: `{"error": "..."}` with a 4xx or 5xx status. */
export const statusError = (status: number, text: string): ProviderError => {
  let message = text;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && "error" in parsed) message = String(parsed.error);
  } catch {}
  if (status >= 500) return new Overloaded({ provider: PROVIDER, status, message });
  if (/context|too long|exceeds/i.test(message))
    return new ContextTooLong({ provider: PROVIDER, message });
  return new InvalidRequest({ provider: PROVIDER, status, message });
};

// Layer ------------------------------------------------------------------------------------------

/** Provides `Provider` for the local model; needs an `HttpClient` (Effect's fetch client in practice). */
export const OllamaProvider = Layer.effect(
  Provider,
  Effect.gen(function* () {
    const { baseUrl, model } = yield* ollamaConfig;
    const client = yield* HttpClient.HttpClient;

    const call = (request: ChatRequest) =>
      Effect.gen(function* () {
        const started = yield* Clock.currentTimeMillis;
        const response = yield* client
          .execute(
            HttpClientRequest.post(`${baseUrl}/api/chat`).pipe(
              HttpClientRequest.bodyJsonUnsafe(toOllamaRequest(request, model)),
            ),
          )
          .pipe(
            // Ollama not running, or the connection dropped: worth retrying.
            Effect.mapError(
              (error) =>
                new Overloaded({ provider: PROVIDER, status: undefined, message: error.message }),
            ),
          );
        const text = yield* response.text.pipe(
          Effect.mapError(
            (error) =>
              new Overloaded({
                provider: PROVIDER,
                status: response.status,
                message: error.message,
              }),
          ),
        );
        if (response.status >= 400) return yield* statusError(response.status, text);
        const latencyMs = (yield* Clock.currentTimeMillis) - started;
        const body = yield* Effect.try({
          try: () => JSON.parse(text) as unknown,
          catch: () =>
            new InvalidRequest({
              provider: PROVIDER,
              status: response.status,
              message: `Response is not JSON: ${text.slice(0, 200)}`,
            }),
        });
        return yield* fromOllamaResponse(body, latencyMs);
      });

    return Provider.of({
      name: PROVIDER,
      chat: (request) => call(request).pipe(resilient(PROVIDER)),
    });
  }),
);
