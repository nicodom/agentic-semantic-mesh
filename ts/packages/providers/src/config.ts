import { Config } from "effect";
import { type ReasoningLevel, reasoningLevels } from "./types.ts";

/** The providers behind the provider interface (ADR 0005); `local` is the model served by Ollama. */
export const providerNames = ["local", "anthropic", "openai"] as const;
export type ProviderName = (typeof providerNames)[number];

/**
 * The provider to use, from `LLM_PROVIDER`. Unset or empty means the local model, the default
 * for development runs; any other value fails with a `ConfigError`.
 */
export const providerName: Config.Config<ProviderName> = Config.Literals(
  providerNames,
  "LLM_PROVIDER",
).pipe(Config.withDefault("local" as const));

/** The reasoning level of a request that doesn't set one, from `LLM_REASONING` (default `low`). */
export const reasoningLevel: Config.Config<ReasoningLevel> = Config.Literals(
  reasoningLevels,
  "LLM_REASONING",
).pipe(Config.withDefault("low" as const));

/** Claude's API key (redacted, so it never reaches a log) and model (ADR 0027). */
export const anthropicConfig = Config.all({
  apiKey: Config.Redacted("ANTHROPIC_API_KEY"),
  model: Config.String("ANTHROPIC_MODEL").pipe(Config.withDefault("claude-opus-5-5")),
});

/** OpenAI's API key (redacted) and model (ADR 0027). */
export const openaiConfig = Config.all({
  apiKey: Config.Redacted("OPENAI_API_KEY"),
  model: Config.String("OPENAI_MODEL").pipe(Config.withDefault("gpt-6.2-astra")),
});

/** Ollama's address and model (ADR 0014); unset or empty means the local defaults. */
export const ollamaConfig = Config.all({
  baseUrl: Config.String("OLLAMA_BASE_URL").pipe(Config.withDefault("http://localhost:11434")),
  model: Config.String("OLLAMA_MODEL").pipe(Config.withDefault("qwen3:14b")),
});
