import { Context, type Duration, Effect, Schedule } from "effect";
import type { ProviderName } from "./config.ts";
import { isRetryable, type ProviderError, Timeout } from "./errors.ts";
import type { ChatRequest, ChatResponse } from "./types.ts";

/**
 * The one way the rest of the system talks to a model (ADR 0027). Each adapter is a Layer that
 * provides this service; `LLM_PROVIDER` chooses which.
 */
export class Provider extends Context.Service<
  Provider,
  {
    readonly name: ProviderName;
    readonly chat: (request: ChatRequest) => Effect.Effect<ChatResponse, ProviderError>;
  }
>()("@agentic-mesh/providers/Provider") {}

export interface Resilience {
  /** Per attempt. A local model loading into memory can take tens of seconds on its first call. */
  readonly timeout: Duration.Input;
  /** Retries after the first attempt, for retryable errors only. */
  readonly retries: number;
  /** First backoff; it doubles on each retry, with jitter. */
  readonly backoff: Duration.Input;
}

export const defaultResilience: Resilience = {
  timeout: "180 seconds",
  retries: 3,
  backoff: "1 second",
};

/**
 * The same timeout and retry policy for every provider. The SDKs' own retries are off, so this is
 * the only place a call is repeated.
 */
export const resilient =
  (provider: ProviderName, options: Resilience = defaultResilience) =>
  <A>(call: Effect.Effect<A, ProviderError>): Effect.Effect<A, ProviderError> =>
    call.pipe(
      Effect.timeoutOrElse({
        duration: options.timeout,
        orElse: () => Effect.fail(new Timeout({ provider })),
      }),
      // Wait as long as the provider asked before the backoff of the next attempt.
      Effect.tapError((error) =>
        error._tag === "RateLimited" && error.retryAfter !== undefined
          ? Effect.sleep(error.retryAfter)
          : Effect.void,
      ),
      Effect.retry({
        while: isRetryable,
        times: options.retries,
        schedule: Schedule.exponential(options.backoff).pipe(Schedule.jittered),
      }),
    );
