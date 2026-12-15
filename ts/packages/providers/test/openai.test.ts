import { it } from "@effect/vitest";
import { Duration, Effect } from "effect";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";
import { describe, expect } from "vitest";
import {
  fromOpenAIError,
  fromOpenAIResponse,
  toOpenAIInput,
  toOpenAIRequest,
} from "../src/openai.ts";
import type { ChatRequest } from "../src/types.ts";

// The translation to and from OpenAI's format, on hand-written inputs. The recorded scenarios
// (adapters.test.ts) cover the same paths against real responses.

const reasoning = {
  type: "reasoning",
  id: "rs_1",
  summary: [{ type: "summary_text", text: "Need the order count." }],
  encrypted_content: "gAAAA-opaque",
};

describe("toOpenAIInput", () => {
  it("maps each item to one input item, with arguments as a JSON string", () => {
    expect(
      toOpenAIInput([
        { type: "user", text: "Orders at 12:44?" },
        { type: "reasoning", provider: "openai", summary: undefined, data: reasoning },
        { type: "tool_call", id: "call_1", name: "orders_per_minute", arguments: { minute: "x" } },
        { type: "tool_result", callId: "call_1", content: '{"orders": 11}', isError: false },
        { type: "tool_result", callId: "call_2", content: "timeout", isError: true },
        { type: "text", text: "11 orders." },
      ]),
    ).toEqual([
      { role: "user", content: "Orders at 12:44?" },
      reasoning,
      {
        type: "function_call",
        call_id: "call_1",
        name: "orders_per_minute",
        arguments: '{"minute":"x"}',
      },
      { type: "function_call_output", call_id: "call_1", output: '{"orders": 11}' },
      { type: "function_call_output", call_id: "call_2", output: "Error: timeout" },
      { role: "assistant", content: "11 orders." },
    ]);
  });

  it("passes reasoning back unchanged and drops other providers' reasoning", () => {
    const input = toOpenAIInput([
      { type: "reasoning", provider: "anthropic", summary: undefined, data: { type: "thinking" } },
      { type: "reasoning", provider: "openai", summary: undefined, data: reasoning },
    ]);
    expect(input).toHaveLength(1);
    expect(input[0]).toBe(reasoning);
  });
});

describe("toOpenAIRequest", () => {
  const request: ChatRequest = {
    system: "Be brief.",
    items: [{ type: "user", text: "Hi" }],
    tools: [],
    maxOutputTokens: 500,
    reasoning: "off",
  };

  it("is stateless, maps reasoning off to the lowest effort, and leaves tools out when none", () => {
    const body = toOpenAIRequest(request, "gpt-6.2-astra");
    expect(body).toMatchObject({
      instructions: "Be brief.",
      max_output_tokens: 500,
      store: false,
      reasoning: { effort: "low", summary: "auto" },
    });
    expect(body).not.toHaveProperty("tools");
  });

  it("declares tools as non-strict functions", () => {
    const parameters = { type: "object", properties: {} };
    const body = toOpenAIRequest(
      { ...request, tools: [{ name: "now", description: "The time.", parameters }] },
      "gpt-6.2-astra",
    );
    expect(body.tools).toEqual([
      { type: "function", name: "now", description: "The time.", parameters, strict: false },
    ]);
  });
});

const response = (fields: Record<string, unknown>) =>
  ({
    model: "gpt-6.2-astra",
    status: "completed",
    incomplete_details: null,
    output: [],
    usage: {
      input_tokens: 1000,
      input_tokens_details: { cached_tokens: 900 },
      output_tokens: 120,
      output_tokens_details: { reasoning_tokens: 80 },
    },
    ...fields,
  }) as unknown as Response;

describe("fromOpenAIResponse", () => {
  it.effect("maps items, stop reason and usage, parsing arguments", () =>
    Effect.gen(function* () {
      const result = yield* fromOpenAIResponse(
        response({
          output: [
            reasoning,
            {
              type: "function_call",
              call_id: "call_1",
              name: "orders_per_minute",
              arguments: '{"minute":"x"}',
              status: "completed",
            },
          ],
        }),
        1234,
      );
      expect(result.stopReason).toBe("tool_calls");
      expect(result.items).toEqual([
        {
          type: "reasoning",
          provider: "openai",
          summary: "Need the order count.",
          data: reasoning,
        },
        { type: "tool_call", id: "call_1", name: "orders_per_minute", arguments: { minute: "x" } },
      ]);
      expect(result.usage).toEqual({
        inputTokens: 1000,
        cachedInputTokens: 900,
        outputTokens: 120,
        reasoningTokens: 80,
      });
    }),
  );

  it.effect("fails with MalformedToolCall when arguments are not JSON", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        fromOpenAIResponse(
          response({
            output: [{ type: "function_call", call_id: "c9", name: "now", arguments: "{minute:" }],
          }),
          5,
        ),
      );
      expect(error).toMatchObject({ _tag: "MalformedToolCall", callId: "c9", toolName: "now" });
    }),
  );

  it.effect("reports a cut-off answer as max_tokens and skips a cut-off call", () =>
    Effect.gen(function* () {
      const result = yield* fromOpenAIResponse(
        response({
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
          output: [
            {
              type: "function_call",
              call_id: "c1",
              name: "now",
              arguments: '{"min',
              status: "incomplete",
            },
          ],
        }),
        5,
      );
      expect(result.stopReason).toBe("max_tokens");
      expect(result.items).toEqual([]);
    }),
  );

  it.effect("reports a refusal as refused and keeps its text", () =>
    Effect.gen(function* () {
      const result = yield* fromOpenAIResponse(
        response({
          output: [
            { type: "message", role: "assistant", content: [{ type: "refusal", refusal: "No." }] },
          ],
        }),
        5,
      );
      expect(result.stopReason).toBe("refused");
      expect(result.items).toEqual([{ type: "text", text: "No." }]);
    }),
  );
});

describe("fromOpenAIError", () => {
  const apiError = (status: number, message: string, headers: Record<string, string> = {}) =>
    OpenAI.APIError.generate(status, { message }, message, new Headers(headers));

  it("maps the SDK's errors to ours", () => {
    expect(fromOpenAIError(apiError(401, "Incorrect API key"))).toMatchObject({
      _tag: "AuthenticationFailed",
    });
    expect(fromOpenAIError(apiError(503, "Overloaded"))).toMatchObject({
      _tag: "Overloaded",
      status: 503,
    });
    expect(
      fromOpenAIError(apiError(400, "Your input exceeds the context window of this model.")),
    ).toMatchObject({ _tag: "ContextTooLong" });
    expect(fromOpenAIError(apiError(404, "model not found"))).toMatchObject({
      _tag: "InvalidRequest",
      status: 404,
    });
    expect(fromOpenAIError(new OpenAI.APIConnectionError({ message: "refused" }))).toMatchObject({
      _tag: "Overloaded",
    });
    expect(fromOpenAIError(new OpenAI.APIConnectionTimeoutError())).toMatchObject({
      _tag: "Timeout",
    });
  });

  it("tells an account out of credit from a rate limit, though both are 429", () => {
    const noCredit = OpenAI.APIError.generate(
      429,
      // The body OpenAI sent when the account had no credit.
      {
        error: {
          type: "insufficient_quota",
          code: "credit_balance_exhausted",
          message: "You have no credits remaining.",
          param: null,
        },
      },
      "No credits",
      new Headers(),
    );
    expect(fromOpenAIError(noCredit)).toMatchObject({ _tag: "OutOfCredit", provider: "openai" });
  });

  it("keeps a rate limit's retry-after wait", () => {
    const error = fromOpenAIError(apiError(429, "rate limited", { "retry-after": "20" }));
    expect(error).toMatchObject({ _tag: "RateLimited" });
    expect(error._tag === "RateLimited" && error.retryAfter).toEqual(Duration.seconds(20));
  });
});
