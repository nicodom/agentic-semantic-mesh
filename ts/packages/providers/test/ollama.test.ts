import { it } from "@effect/vitest";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import {
  fromOllamaResponse,
  statusError,
  toOllamaMessages,
  toOllamaRequest,
} from "../src/ollama.ts";
import type { ChatRequest } from "../src/types.ts";
import { chatWith } from "./fixtures.ts";

// The translation to and from Ollama's format, on hand-written inputs: the edge cases a real
// model rarely produces. The recorded scenarios (adapters.test.ts) cover the common paths.

describe("toOllamaMessages", () => {
  it("merges an assistant turn into one message and names each tool result", () => {
    expect(
      toOllamaMessages("Be brief.", [
        { type: "user", text: "Orders at 12:44 and 12:45?" },
        { type: "reasoning", provider: "local", summary: "Two calls.", data: "Two calls." },
        { type: "text", text: "Checking." },
        { type: "tool_call", id: "c1", name: "orders_per_minute", arguments: { minute: "12:44" } },
        { type: "tool_call", id: "c2", name: "payment_failure_rate", arguments: {} },
        { type: "tool_result", callId: "c1", content: '{"orders": 11}', isError: false },
        { type: "tool_result", callId: "c2", content: "timeout", isError: true },
      ]),
    ).toEqual([
      { role: "system", content: "Be brief." },
      { role: "user", content: "Orders at 12:44 and 12:45?" },
      {
        role: "assistant",
        content: "Checking.",
        thinking: "Two calls.",
        tool_calls: [
          { function: { name: "orders_per_minute", arguments: { minute: "12:44" } } },
          { function: { name: "payment_failure_rate", arguments: {} } },
        ],
      },
      { role: "tool", tool_name: "orders_per_minute", content: '{"orders": 11}' },
      { role: "tool", tool_name: "payment_failure_rate", content: "Error: timeout" },
    ]);
  });

  it("drops another provider's reasoning", () => {
    const messages = toOllamaMessages("", [
      { type: "user", text: "Hi" },
      { type: "reasoning", provider: "anthropic", summary: "x", data: { type: "thinking" } },
      { type: "text", text: "Hello" },
    ]);
    expect(messages[2]).toEqual({ role: "assistant", content: "Hello" });
  });
});

describe("toOllamaRequest", () => {
  const request: ChatRequest = {
    system: "",
    items: [],
    tools: [],
    maxOutputTokens: 100,
    reasoning: "off",
  };

  it("turns thinking off only for reasoning off, and leaves tools out when there are none", () => {
    expect(toOllamaRequest(request, "qwen3:14b")).toMatchObject({
      think: false,
      options: { num_predict: 100 },
    });
    expect(toOllamaRequest({ ...request, reasoning: "low" }, "qwen3:14b").think).toBe(true);
    expect(toOllamaRequest(request, "qwen3:14b")).not.toHaveProperty("tools");
  });
});

const reply = (message: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  model: "qwen3:14b",
  message: { role: "assistant", content: "", ...message },
  done_reason: "stop",
  prompt_eval_count: 100,
  eval_count: 20,
  ...extra,
});

describe("fromOllamaResponse", () => {
  it.effect("parses arguments sent as a JSON string and names calls without an id", () =>
    Effect.gen(function* () {
      const response = yield* fromOllamaResponse(
        reply({
          tool_calls: [{ function: { name: "orders_per_minute", arguments: '{"minute":"x"}' } }],
        }),
        5,
      );
      expect(response.stopReason).toBe("tool_calls");
      expect(response.items).toEqual([
        { type: "tool_call", id: "call_0", name: "orders_per_minute", arguments: { minute: "x" } },
      ]);
    }),
  );

  it.effect("fails with MalformedToolCall when string arguments are not JSON", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        fromOllamaResponse(
          reply({
            tool_calls: [
              { id: "c9", function: { name: "orders_per_minute", arguments: "{minute:" } },
            ],
          }),
          5,
        ),
      );
      expect(error).toMatchObject({
        _tag: "MalformedToolCall",
        callId: "c9",
        toolName: "orders_per_minute",
        rawArguments: "{minute:",
      });
    }),
  );

  it.effect("reports a cut-off answer as max_tokens", () =>
    Effect.gen(function* () {
      const response = yield* fromOllamaResponse(
        reply({ content: "One, two" }, { done_reason: "length" }),
        5,
      );
      expect(response.stopReason).toBe("max_tokens");
    }),
  );

  it.effect("rejects a body that isn't Ollama's response", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(fromOllamaResponse({ unexpected: true }, 5));
      expect(error).toMatchObject({ _tag: "InvalidRequest" });
    }),
  );
});

describe("Ollama errors", () => {
  it("maps statuses and messages to our errors", () => {
    expect(statusError(500, '{"error":"model crashed"}')).toMatchObject({
      _tag: "Overloaded",
      status: 500,
      message: "model crashed",
    });
    expect(statusError(400, '{"error":"input exceeds the context length"}')).toMatchObject({
      _tag: "ContextTooLong",
    });
    expect(statusError(404, "not json")).toMatchObject({
      _tag: "InvalidRequest",
      status: 404,
      message: "not json",
    });
  });

  it.effect("reports a 200 whose body isn't JSON as InvalidRequest", () =>
    Effect.gen(function* () {
      const notJson = (async () =>
        new Response("<html>proxy page</html>", { status: 200 })) as unknown as typeof fetch;
      const request: ChatRequest = {
        system: "",
        items: [{ type: "user", text: "Hi" }],
        tools: [],
        maxOutputTokens: 10,
        reasoning: "off",
      };
      const error = yield* Effect.flip(chatWith("local", request, notJson, {}));
      expect(error).toMatchObject({ _tag: "InvalidRequest", provider: "local" });
    }),
  );
});
