/**
 * The conversations recorded once per provider (scripts/record.ts) and replayed by the adapter
 * tests (ADR 0027). Each covers one behaviour the agent loop depends on.
 */
import { Schema } from "effect";
import type { ProviderName } from "../src/config.ts";
import type { ProviderError } from "../src/errors.ts";
import { toolDefinition } from "../src/tools.ts";
import type { ChatRequest, ChatResponse, Item, StopReason } from "../src/types.ts";

const SYSTEM =
  "You answer questions about an online shop's live metrics. Use the tools to get numbers; " +
  "never guess them. Times are UTC.";

export const tools = [
  toolDefinition(
    "orders_per_minute",
    "Number of orders placed in one minute.",
    Schema.Struct({ minute: Schema.String.annotate({ description: "ISO 8601 start, UTC" }) }),
  ),
  toolDefinition(
    "payment_failure_rate",
    "Share of failed payment attempts for one payment provider in a 5-minute window.",
    Schema.Struct({
      provider: Schema.Literals(["stripe", "adyen", "paypal"]),
      window_start: Schema.String.annotate({ description: "ISO 8601 start, UTC" }),
    }),
  ),
];

const request = (
  items: ReadonlyArray<Item>,
  overrides: Partial<ChatRequest> = {},
): ChatRequest => ({
  system: SYSTEM,
  items,
  tools,
  maxOutputTokens: 2000,
  reasoning: "low",
  ...overrides,
});

const ask = (text: string): Item => ({ type: "user", text });

export interface Scenario {
  readonly name: string;
  /** The request, or how to build it from earlier recorded responses (for follow-up turns). */
  readonly request: (earlier: ReadonlyMap<string, ChatResponse>) => ChatRequest;
  /** Settings that make the call fail, e.g. a model that doesn't exist. */
  readonly env?: Readonly<Record<string, string>>;
  readonly expect:
    | { readonly stopReason: StopReason; readonly toolCalls?: number }
    | { readonly error: Readonly<Record<ProviderName, ProviderError["_tag"]>> };
}

const outageQuestion = ask(
  "How many orders were placed in the minute starting 2026-11-25T12:44:00Z?",
);

export const scenarios: ReadonlyArray<Scenario> = [
  {
    name: "plain-answer",
    request: () =>
      request([ask("In one sentence: what does checkout conversion measure? Use no tools.")]),
    expect: { stopReason: "end", toolCalls: 0 },
  },
  {
    name: "one-tool-call",
    request: () => request([outageQuestion]),
    expect: { stopReason: "tool_calls", toolCalls: 1 },
  },
  {
    name: "two-tool-calls",
    request: () =>
      request([
        ask(
          "Compare the payment failure rates of stripe and adyen in the window starting " +
            "2026-11-25T12:40:00Z. Call both tools at once.",
        ),
      ]),
    expect: { stopReason: "tool_calls", toolCalls: 2 },
  },
  {
    // The answer to one-tool-call, its tool result, and the model's final answer.
    name: "tool-result",
    request: (earlier) => {
      const previous = earlier.get("one-tool-call");
      if (!previous) throw new Error("tool-result is recorded after one-tool-call");
      const call = previous.items.find((item) => item.type === "tool_call");
      if (!call) throw new Error("one-tool-call recorded no tool call");
      return request([
        outageQuestion,
        ...previous.items,
        { type: "tool_result", callId: call.id, content: '{"orders": 11}', isError: false },
      ]);
    },
    expect: { stopReason: "end", toolCalls: 0 },
  },
  {
    name: "max-tokens",
    request: () =>
      request([ask("List twenty kinds of e-commerce metrics, one per line. Use no tools.")], {
        maxOutputTokens: 16,
        reasoning: "off",
      }),
    expect: { stopReason: "max_tokens" },
  },
  {
    name: "error",
    request: () => request([ask("Hello")]),
    env: {
      OLLAMA_MODEL: "no-such-model:1b",
      ANTHROPIC_API_KEY: "sk-ant-invalid",
      OPENAI_API_KEY: "sk-invalid",
    },
    // Ollama has no authentication: an unknown model is its request error.
    expect: {
      error: {
        local: "InvalidRequest",
        anthropic: "AuthenticationFailed",
        openai: "AuthenticationFailed",
      },
    },
  },
];
