import { Data, type Duration } from "effect";
import type { ProviderName } from "./config.ts";

// Retryable: the same request may succeed later.

export class RateLimited extends Data.TaggedError("RateLimited")<{
  readonly provider: ProviderName;
  /** How long the provider asked us to wait, when it said. */
  readonly retryAfter: Duration.Duration | undefined;
}> {}

/** The provider failed or could not be reached (5xx, connection refused). */
export class Overloaded extends Data.TaggedError("Overloaded")<{
  readonly provider: ProviderName;
  readonly status: number | undefined;
  readonly message: string;
}> {}

export class Timeout extends Data.TaggedError("Timeout")<{
  readonly provider: ProviderName;
}> {}

// Not retryable: the request itself has to change.

/** A bug on our side: a malformed request, an unknown model. */
export class InvalidRequest extends Data.TaggedError("InvalidRequest")<{
  readonly provider: ProviderName;
  readonly status: number | undefined;
  readonly message: string;
}> {}

export class AuthenticationFailed extends Data.TaggedError("AuthenticationFailed")<{
  readonly provider: ProviderName;
  readonly message: string;
}> {}

export class ContextTooLong extends Data.TaggedError("ContextTooLong")<{
  readonly provider: ProviderName;
  readonly message: string;
}> {}

/**
 * The account has no credit left or has reached its spend limit (ADR 0028). Only a person can fix
 * it, in the provider's billing settings.
 */
export class OutOfCredit extends Data.TaggedError("OutOfCredit")<{
  readonly provider: ProviderName;
  readonly message: string;
}> {}

/**
 * The model asked for a tool with arguments that are not valid JSON. The agent loop can send this
 * back to the model as a failed tool result, so it can correct itself.
 */
export class MalformedToolCall extends Data.TaggedError("MalformedToolCall")<{
  readonly provider: ProviderName;
  readonly callId: string;
  readonly toolName: string;
  readonly rawArguments: string;
}> {}

export type ProviderError =
  | RateLimited
  | Overloaded
  | Timeout
  | InvalidRequest
  | AuthenticationFailed
  | ContextTooLong
  | OutOfCredit
  | MalformedToolCall;

export type RetryableError = RateLimited | Overloaded | Timeout;

export const isRetryable = (error: ProviderError): error is RetryableError =>
  error._tag === "RateLimited" || error._tag === "Overloaded" || error._tag === "Timeout";
