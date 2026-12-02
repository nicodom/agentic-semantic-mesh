import { it } from "@effect/vitest";
import { ConfigProvider, Effect } from "effect";
import { describe, expect } from "vitest";
import { providerName } from "../src/config.ts";

// Each test reads from its own environment, so process.env is never touched.
const read = (env: Record<string, string>) => providerName.parse(ConfigProvider.fromEnv({ env }));

describe("providerName", () => {
  it.effect("defaults to the local model", () =>
    Effect.gen(function* () {
      expect(yield* read({})).toBe("local");
    }),
  );

  it.effect("treats an empty value as unset, as .env.example leaves it", () =>
    Effect.gen(function* () {
      expect(yield* read({ LLM_PROVIDER: "" })).toBe("local");
    }),
  );

  it.effect("reads a known provider", () =>
    Effect.gen(function* () {
      expect(yield* read({ LLM_PROVIDER: "anthropic" })).toBe("anthropic");
    }),
  );

  it.effect("fails with a ConfigError on an unknown provider", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(read({ LLM_PROVIDER: "gemini" }));
      expect(error._tag).toBe("ConfigError");
    }),
  );
});
