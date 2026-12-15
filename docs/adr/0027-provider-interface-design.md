# 27. Provider interface: our own types, three adapters, typed errors, one reasoning setting

Status: Accepted (2026-12-08); its list of errors is superseded by [28](0028-out-of-credit-provider-error.md) (2026-12-15)

## Context

ADR 0005 calls for a thin provider interface (chat, tool calls, token usage) with adapters for Claude, OpenAI and a local model through Ollama. ADR 0024 puts it in TypeScript with Effect, written directly against the provider SDKs, without Effect's `ai` module. The three providers differ in exactly the places an agent loop depends on:

- **Conversation shape.** Claude's Messages API uses content blocks (`text`, `tool_use`, `tool_result`, `thinking`); OpenAI offers Chat Completions (messages with roles, tool calls nested inside assistant messages) and the Responses API (a list of typed items, including reasoning); Ollama has its own `/api/chat` and OpenAI-compatible endpoints for both OpenAI APIs (Responses stateless only).
- **Tool calls.** Arguments arrive as an object (Claude, Ollama) or a JSON string (OpenAI); local models sometimes produce invalid JSON.
- **Reasoning.** Claude returns thinking blocks that must be sent back unchanged during tool use; OpenAI's reasoning items carry its reasoning across tool calls when passed back; Qwen3 returns plain-text thinking. Claude Opus 5.5 cannot turn thinking off (only its effort level), and reasoning tokens are billed as output.
- **Stop reasons and errors** are named differently, and each SDK retries on its own by default.

M1's agent loop, evals and fixtures need none of streaming's benefits: the loop acts only on complete tool calls, and evals score complete answers.

## Options considered

- OpenAI: Chat Completions; Responses, stateless; Responses, stateful (`previous_response_id`)
- Ollama: native `/api/chat` over HTTP; reuse the OpenAI adapter on Ollama's `/v1/responses`; a Chat Completions adapter
- Streaming: from the start; later, alongside a non-streaming call
- Reasoning: off everywhere; one provider-neutral setting; each provider's own settings
- Default models: flagship (Claude Opus 5.5, GPT-6.2 Astra); mid (Sonnet 5.5, GPT-6.2 Sol, identical prices); small (Haiku 5.5, GPT-6 Luna); mixed

## Decision

**Our own provider-neutral types**, in `ts/packages/providers`: a request (system prompt, conversation items, tool definitions, max output tokens, reasoning level), conversation items (user text; assistant text; tool calls with id, name and parsed arguments; tool results with an error flag; opaque provider reasoning), and a response (the assistant's items, a stop reason normalised to `end | tool_calls | max_tokens | refused`, and usage: input, cached input, output and reasoning tokens, the model that answered, latency). Tool input schemas are JSON Schema generated from Effect `Schema`, so one definition describes and validates a tool. The interface offers no forced tool choice and no sampling parameters (`temperature` and the like), which current Claude models reject.

**A `Provider` Effect service** with one call, `chat(request)`, returning the complete response. Each adapter is a `Layer`; `LLM_PROVIDER` selects one, and tests provide fakes. No streaming yet; a streaming call (Effect `Stream`) is added beside it when the demo or a UI shows text to a person.

**Adapters, each against its provider's own API:**

- **Claude:** `@anthropic-ai/sdk`, Messages API, adaptive thinking with `display: "summarized"` so traces have readable reasoning. Thinking blocks are kept and sent back unchanged.
- **OpenAI:** the `openai` SDK, **Responses API, stateless**: the whole conversation is sent on every call (`store: false`), with reasoning items requested as encrypted content and passed back, so the model keeps its reasoning across tool calls without OpenAI holding state.
- **Ollama:** its **native `/api/chat`** over plain HTTP with Effect's HTTP client, no SDK.

**Typed errors**, part of `chat`'s type: retryable `RateLimited` (with the provider's suggested wait), `Overloaded` (5xx) and `Timeout`; non-retryable `InvalidRequest`, `AuthenticationFailed` and `ContextTooLong`; and `MalformedToolCall`, which the agent loop can return to the model instead of failing. The SDKs' own retries are turned off: retries (exponential backoff with jitter, honouring the provider's wait) and a timeout per call are Effect `Schedule` values, the same for every provider and testable with the test clock.

**One reasoning setting**, `off | low | medium | high`, translated by each adapter:

| Level | Claude (Opus 5.5) | OpenAI (Responses) | Ollama (Qwen3) |
|---|---|---|---|
| `off` | effort `low` (thinking cannot be disabled) | lowest effort the model accepts | `think: false` |
| `low`, `medium`, `high` | effort `low`, `medium`, `high` | `reasoning.effort` `low`, `medium`, `high` | `think: true` |

Provider reasoning is carried through the conversation unchanged and never interpreted; reasoning tokens are counted separately; readable reasoning (Claude and OpenAI summaries, Qwen3's text) is kept for traces (step 7). Development runs default to `low`.

**Default models**, each overridable in `.env`: `claude-opus-5-5` (`ANTHROPIC_MODEL`), `gpt-6.2-astra` (`OPENAI_MODEL`), `qwen3:14b` (`OLLAMA_MODEL`, ADR 0014). `LLM_REASONING` sets the default level.

**Claude refusals.** Claude Opus 5.5 can decline a request (`stop_reason: "refusal"`). Anthropic's server-side fallback, which reruns a declined request on another model, is not enabled: a silent model switch would skew the provider comparison. A refusal is returned as the `refused` stop reason; usage records which model answered.

**Tests use recorded responses.** Each SDK accepts a custom `fetch`, and Ollama is called through Effect's HTTP client; tests replace both with a replay of stored HTTP exchanges (JSON fixtures), so CI makes no network calls. A script records the fixtures once per provider: a plain answer, one tool call, two tool calls in one reply, a tool result followed by the final answer, a `max_tokens` cut-off, and an authentication error.

## Consequences

+ The agent loop and evals see one conversation model, one error model and one reasoning setting; provider differences stay inside three adapters
+ Each provider is used as it is meant to be: thinking preserved for Claude, reasoning carried across tool calls for OpenAI, the native API for Ollama
+ Retries, timeouts and failures are visible in the types and identical across providers
+ Fixtures make the adapters testable offline and show exactly what each provider sends and returns
- Three adapters with their own mappings, and an opaque reasoning item type to carry
- No streaming until something needs it
- The flagship defaults are the most expensive pair: a two-provider eval run is estimated at about $2.90 before caching, about 17 runs a month within the EUR 50 cap (ADR 0012); the evals can run cheaper tiers through `.env`
- Recording the paid fixtures needs the API keys (#16): about 6 short calls per provider, a few cents in total
- `off` is not truly off on Claude Opus 5.5
