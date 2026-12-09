import { it } from "@effect/vitest";
import { Duration, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import { InvalidRequest, Overloaded, type ProviderError, RateLimited } from "../src/errors.ts";
import { resilient } from "../src/provider.ts";

const policy = resilient("local", { timeout: "10 seconds", retries: 2, backoff: "1 second" });

/** A call that fails with the given errors in turn, then succeeds; counts its attempts. */
const flaky = (errors: ProviderError[]) => {
  let attempts = 0;
  const call = Effect.suspend(() => {
    const error = errors[attempts++];
    return error ? Effect.fail(error) : Effect.succeed("answer");
  });
  return { call, attempts: () => attempts };
};

const overloaded = new Overloaded({ provider: "local", status: 503, message: "busy" });

// The test clock only moves when told to, so these tests never wait in real time.
describe("resilient", () => {
  it.effect("retries a retryable error after a backoff", () =>
    Effect.gen(function* () {
      const { call, attempts } = flaky([overloaded]);
      const fiber = yield* Effect.forkChild(call.pipe(policy));
      yield* TestClock.adjust("5 seconds");
      expect(yield* Fiber.join(fiber)).toBe("answer");
      expect(attempts()).toBe(2);
    }),
  );

  it.effect("gives up after the configured retries", () =>
    Effect.gen(function* () {
      const { call, attempts } = flaky([overloaded, overloaded, overloaded, overloaded]);
      const fiber = yield* Effect.forkChild(Effect.flip(call.pipe(policy)));
      yield* TestClock.adjust("1 minute");
      expect(yield* Fiber.join(fiber)).toBe(overloaded);
      expect(attempts()).toBe(3);
    }),
  );

  it.effect("does not retry a request error", () =>
    Effect.gen(function* () {
      const invalid = new InvalidRequest({ provider: "local", status: 400, message: "bad" });
      const { call, attempts } = flaky([invalid]);
      expect(yield* Effect.flip(call.pipe(policy))).toBe(invalid);
      expect(attempts()).toBe(1);
    }),
  );

  it.effect("waits as long as a rate limit asks before retrying", () =>
    Effect.gen(function* () {
      const limited = new RateLimited({ provider: "local", retryAfter: Duration.seconds(30) });
      const { call, attempts } = flaky([limited]);
      const fiber = yield* Effect.forkChild(call.pipe(policy));
      yield* TestClock.adjust("20 seconds");
      expect(attempts()).toBe(1);
      yield* TestClock.adjust("20 seconds");
      expect(yield* Fiber.join(fiber)).toBe("answer");
      expect(attempts()).toBe(2);
    }),
  );

  it.effect("turns a call that takes too long into a Timeout", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.flip(
          Effect.never.pipe(
            resilient("local", { timeout: "10 seconds", retries: 0, backoff: "1 second" }),
          ),
        ),
      );
      yield* TestClock.adjust("11 seconds");
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "Timeout", provider: "local" });
    }),
  );
});
