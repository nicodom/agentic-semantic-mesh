import type { ProviderName } from "./config.ts";

/** How much the model may think before answering; each adapter translates it (ADR 0027). */
export const reasoningLevels = ["off", "low", "medium", "high"] as const;
export type ReasoningLevel = (typeof reasoningLevels)[number];

/** A tool the model may call. `parameters` is the JSON Schema of its input. */
export interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

/**
 * One entry of a conversation. Assistant entries that follow each other (reasoning, text, tool
 * calls) form one assistant turn; tool results that follow each other answer that turn.
 */
export type Item =
  | { readonly type: "user"; readonly text: string }
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "tool_call";
      readonly id: string;
      readonly name: string;
      readonly arguments: unknown;
    }
  | {
      readonly type: "tool_result";
      readonly callId: string;
      readonly content: string;
      readonly isError: boolean;
    }
  | Reasoning;

/**
 * The model's reasoning, carried through the conversation unchanged and never interpreted: only
 * the adapter that produced it reads `data`. `summary` is readable reasoning, when the provider
 * returns any, for traces.
 */
export interface Reasoning {
  readonly type: "reasoning";
  readonly provider: ProviderName;
  readonly summary: string | undefined;
  readonly data: unknown;
}

export interface ChatRequest {
  readonly system: string;
  readonly items: ReadonlyArray<Item>;
  readonly tools: ReadonlyArray<ToolDefinition>;
  readonly maxOutputTokens: number;
  readonly reasoning: ReasoningLevel;
}

/** Why the model stopped, named the same for every provider. */
export type StopReason = "end" | "tool_calls" | "max_tokens" | "refused";

export interface Usage {
  /** All input tokens, cached ones included. */
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  /** All output tokens, reasoning included. */
  readonly outputTokens: number;
  /** The reasoning share of `outputTokens`, when the provider reports it. */
  readonly reasoningTokens: number | undefined;
}

export interface ChatResponse {
  /** The assistant's turn: append these to the conversation as they are. */
  readonly items: ReadonlyArray<Item>;
  readonly stopReason: StopReason;
  readonly usage: Usage;
  /** The model that answered, as the provider reports it. */
  readonly model: string;
  readonly latencyMs: number;
}
