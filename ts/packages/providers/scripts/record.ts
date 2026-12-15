/**
 * Records the adapter test fixtures against a real provider (ADR 0027):
 *
 *   pnpm -C ts/packages/providers record local        # free: the local model through Ollama
 *   pnpm -C ts/packages/providers record anthropic    # paid: about six short calls
 *   pnpm -C ts/packages/providers record openai       # paid: about six short calls
 *
 * Settings come from the repo's .env. Each scenario is written to test/fixtures/<provider>/.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { Effect, Exit } from "effect";
import { type ProviderName, providerNames } from "../src/config.ts";
import type { ChatResponse } from "../src/types.ts";
import {
  chatWith,
  type Exchange,
  type Fixture,
  fixturePath,
  recordingFetch,
} from "../test/fixtures.ts";
import { scenarios } from "../test/scenarios.ts";

const provider = process.argv[2] as ProviderName;
if (!providerNames.includes(provider)) {
  console.error(`usage: record <${providerNames.join("|")}>`);
  process.exit(2);
}

const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
);
const earlier = new Map<string, ChatResponse>();
mkdirSync(new URL(".", fixturePath(provider, "x")), { recursive: true });

for (const scenario of scenarios) {
  const request = scenario.request(earlier);
  const env = { ...baseEnv, ...scenario.env };
  const exchanges: Exchange[] = [];
  const exit = await Effect.runPromiseExit(
    chatWith(provider, request, recordingFetch(exchanges), env),
  );
  if (Exit.isSuccess(exit)) earlier.set(scenario.name, exit.value);
  const fixture: Fixture = {
    scenario: scenario.name,
    provider,
    recordedAt: new Date().toISOString(),
    request,
    // Only the settings a scenario overrides; secrets from .env are never written.
    env: Object.fromEntries(
      Object.entries(scenario.env ?? {}).filter(([key]) => !key.endsWith("_API_KEY")),
    ),
    // A fixture replays the call, not the provider's traffic: rate-limited attempts that a retry
    // got past are left out (their wait would stall the replay, and OpenAI's name the account).
    exchanges: Exit.isSuccess(exit)
      ? exchanges.filter((exchange) => exchange.status !== 429)
      : exchanges,
  };
  writeFileSync(fixturePath(provider, scenario.name), `${JSON.stringify(fixture, null, 2)}\n`);
  const outcome = Exit.isSuccess(exit)
    ? `${exit.value.stopReason}, ${exit.value.items.filter((i) => i.type === "tool_call").length} tool calls, ${exit.value.usage.inputTokens}/${exit.value.usage.outputTokens} tokens, ${exit.value.latencyMs} ms`
    : `failed: ${String(exit.cause)}`;
  console.log(`${scenario.name}: ${outcome}`);
}
