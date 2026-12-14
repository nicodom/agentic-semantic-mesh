import { existsSync } from "node:fs";
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { describe, expect } from "vitest";
import { type ProviderName, providerNames } from "../src/config.ts";
import { chatWith, fixturePath, readFixture, replayFetch } from "./fixtures.ts";
import { scenarios } from "./scenarios.ts";

// Every adapter is replayed against its recorded exchanges: the request it sends must equal the
// recorded one, and the recorded response must map to the expected stop reason, tool calls or
// error. Providers whose fixtures aren't recorded yet are skipped.
const recorded = (provider: ProviderName) =>
  scenarios.every((scenario) => existsSync(fixturePath(provider, scenario.name)));

for (const provider of providerNames) {
  describe.skipIf(!recorded(provider))(`${provider} adapter (recorded)`, () => {
    for (const scenario of scenarios) {
      it.effect(scenario.name, () =>
        Effect.gen(function* () {
          const fixture = readFixture(provider, scenario.name);
          const call = chatWith(
            provider,
            fixture.request,
            replayFetch(fixture.exchanges),
            fixture.env,
          );
          if ("error" in scenario.expect) {
            const error = yield* Effect.flip(call);
            expect(error).toMatchObject({ _tag: scenario.expect.error[provider], provider });
            return;
          }
          const response = yield* call;
          expect(response.stopReason).toBe(scenario.expect.stopReason);
          const calls = response.items.filter((item) => item.type === "tool_call");
          if (scenario.expect.toolCalls !== undefined) {
            expect(calls).toHaveLength(scenario.expect.toolCalls);
          }
          for (const call of calls) expect(call.arguments).toBeTypeOf("object");
          expect(response.usage.inputTokens).toBeGreaterThan(0);
          expect(response.usage.outputTokens).toBeGreaterThan(0);
        }),
      );
    }
  });
}
