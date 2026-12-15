# 28. A provider error of its own for an account out of credit

Status: Accepted (2026-12-15)

## Context

ADR 0027 fixed the errors `chat` can fail with: retryable `RateLimited`, `Overloaded` and `Timeout`; non-retryable `InvalidRequest`, `AuthenticationFailed` and `ContextTooLong`; and `MalformedToolCall`. None of them describes an account that has no credit left or has reached its spend limit.

Recording the OpenAI fixtures on a new account showed the gap. OpenAI answers that case with status 429, the same status as a rate limit, and a body of type `insufficient_quota`. The adapter read it as `RateLimited` and retried three times, uselessly: only a person adding credit or raising the limit fixes it. Anthropic answers the same case with status 402 and type `billing_error`, which the Claude adapter reported as `InvalidRequest`, an error meant for bugs on our side. Both paid accounts are prepaid with spend limits (ADR 0012), so the case will happen.

## Options considered

- Report it as `AuthenticationFailed`, widened to "the key or account can't be used"
- A new non-retryable error, `OutOfCredit`

## Decision

**A new non-retryable error, `OutOfCredit`**, joins the errors of ADR 0027, with the provider and its message. It covers both "no credit left" and "spend limit reached", which the providers don't always tell apart. The adapters recognise it by the error type the provider sends, not by the message text:

| Provider | Response | Before | Now |
|---|---|---|---|
| OpenAI | 429, type `insufficient_quota` | `RateLimited`, retried | `OutOfCredit` |
| Claude | 402, type `billing_error` | `InvalidRequest` | `OutOfCredit` |
| Ollama | none: the local model has no account | | |

The rest of ADR 0027 stands.

## Consequences

+ The error says what happened, and who has to act: a person, in the provider's billing settings
+ No more useless retries when OpenAI's account is out of credit
+ An agent loop or eval run can react to it on its own later, for example by switching to the local model
- One more case for every agent loop to handle
- It depends on the error types the providers document today (`insufficient_quota`, `billing_error`); a renamed type falls back to the old mapping
