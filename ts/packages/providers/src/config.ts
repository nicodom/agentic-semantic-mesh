import { Config } from "effect";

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
