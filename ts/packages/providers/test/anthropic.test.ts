import Anthropic from "@anthropic-ai/sdk";
import { Duration } from "effect";
import { describe, expect, it } from "vitest";
import {
  fromAnthropicError,
  fromAnthropicResponse,
  toAnthropicMessages,
  toAnthropicRequest,
} from "../src/anthropic.ts";
import type { ChatRequest, Item } from "../src/types.ts";

// The translation to and from Claude's format, on hand-written inputs. The recorded scenarios
// (adapters.test.ts) cover the same paths against real responses.

const thinking = { type: "thinking", thinking: "Need the order count.", signature: "sig-1" };

const toolTurn: Item[] = [
  { type: "user", text: "Orders at 12:44?" },
  { type: "reasoning", provider: "anthropic", summary: "Need the order count.", data: thinking },
  { type: "tool_call", id: "toolu_1", name: "orders_per_minute", arguments: { minute: "12:44" } },
  { type: "tool_call", id: "toolu_2", name: "orders_per_minute", arguments: { minute: "12:45" } },
  { type: "tool_result", callId: "toolu_1", content: '{"orders": 11}', isError: false },
  { type: "tool_result", callId: "toolu_2", content: "timeout", isError: true },
];

describe("toAnthropicMessages", () => {
  it("makes one assistant message per turn and one user message of tool results", () => {
    expect(toAnthropicMessages(toolTurn)).toEqual([
      { role: "user", content: "Orders at 12:44?" },
      {
        role: "assistant",
        content: [
          thinking,
          {
            type: "tool_use",
            id: "toolu_1",
            name: "orders_per_minute",
            input: { minute: "12:44" },
          },
          {
            type: "tool_use",
            id: "toolu_2",
            name: "orders_per_minute",
            input: { minute: "12:45" },
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_1",
            content: '{"orders": 11}',
            is_error: false,
          },
          { type: "tool_result", tool_use_id: "toolu_2", content: "timeout", is_error: true },
        ],
      },
    ]);
  });

  it("passes thinking blocks back unchanged and drops other providers' reasoning", () => {
    const messages = toAnthropicMessages([
      { type: "user", text: "Hi" },
      { type: "reasoning", provider: "openai", summary: undefined, data: { id: "rs_1" } },
      { type: "reasoning", provider: "anthropic", summary: undefined, data: thinking },
      { type: "text", text: "Hello" },
    ]);
    expect(messages[1]).toEqual({
      role: "assistant",
      content: [thinking, { type: "text", text: "Hello" }],
    });
    expect(messages[1]?.content[0]).toBe(thinking);
  });
});

describe("toAnthropicRequest", () => {
  const request: ChatRequest = {
    system: "Be brief.",
    items: [{ type: "user", text: "Hi" }],
    tools: [],
    maxOutputTokens: 500,
    reasoning: "off",
  };

  it("maps reasoning off to the lowest effort, since Opus 5.5 always thinks", () => {
    const body = toAnthropicRequest(request, "claude-opus-5-5");
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(body.system).toBe("Be brief.");
    expect(body).not.toHaveProperty("tools");
  });
});

describe("fromAnthropicResponse", () => {
  it("maps blocks, stop reason and usage, counting cached input and thinking tokens", () => {
    const response = fromAnthropicResponse(
      {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [
          thinking,
          { type: "tool_use", id: "toolu_1", name: "orders_per_minute", input: { minute: "x" } },
        ],
        stop_reason: "tool_use",
        usage: {
          input_tokens: 40,
          cache_read_input_tokens: 900,
          cache_creation_input_tokens: 60,
          output_tokens: 120,
          output_tokens_details: { thinking_tokens: 80 },
        },
      } as unknown as Anthropic.Message,
      1234,
    );
    expect(response.stopReason).toBe("tool_calls");
    expect(response.items).toEqual([
      {
        type: "reasoning",
        provider: "anthropic",
        summary: "Need the order count.",
        data: thinking,
      },
      { type: "tool_call", id: "toolu_1", name: "orders_per_minute", arguments: { minute: "x" } },
    ]);
    expect(response.usage).toEqual({
      inputTokens: 1000,
      cachedInputTokens: 900,
      outputTokens: 120,
      reasoningTokens: 80,
    });
  });

  it("reports a refusal as refused", () => {
    const response = fromAnthropicResponse(
      {
        model: "claude-opus-5-5",
        content: [],
        stop_reason: "refusal",
        usage: { input_tokens: 10, output_tokens: 0 },
      } as unknown as Anthropic.Message,
      10,
    );
    expect(response.stopReason).toBe("refused");
  });
});

describe("fromAnthropicError", () => {
  const apiError = (status: number, message: string, headers: Record<string, string> = {}) =>
    Anthropic.APIError.generate(status, { error: { message } }, message, new Headers(headers));

  it("maps the SDK's errors to ours", () => {
    expect(fromAnthropicError(apiError(401, "invalid x-api-key"))).toMatchObject({
      _tag: "AuthenticationFailed",
    });
    expect(fromAnthropicError(apiError(529, "Overloaded"))).toMatchObject({
      _tag: "Overloaded",
      status: 529,
    });
    expect(fromAnthropicError(apiError(400, "prompt is too long: 1200000 tokens"))).toMatchObject({
      _tag: "ContextTooLong",
    });
    expect(fromAnthropicError(apiError(404, "model not found"))).toMatchObject({
      _tag: "InvalidRequest",
      status: 404,
    });
    expect(
      fromAnthropicError(new Anthropic.APIConnectionError({ message: "refused" })),
    ).toMatchObject({ _tag: "Overloaded" });
    expect(fromAnthropicError(new Anthropic.APIConnectionTimeoutError())).toMatchObject({
      _tag: "Timeout",
    });
  });

  it("reports a billing error as OutOfCredit", () => {
    const noCredit = Anthropic.APIError.generate(
      402,
      { type: "error", error: { type: "billing_error", message: "Credit balance too low" } },
      "Credit balance too low",
      new Headers(),
    );
    expect(fromAnthropicError(noCredit)).toMatchObject({
      _tag: "OutOfCredit",
      provider: "anthropic",
    });
  });

  it("keeps a rate limit's retry-after wait", () => {
    const error = fromAnthropicError(apiError(429, "rate limited", { "retry-after": "20" }));
    expect(error).toMatchObject({ _tag: "RateLimited" });
    expect(error._tag === "RateLimited" && error.retryAfter).toEqual(Duration.seconds(20));
  });
});
