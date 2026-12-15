/**
 * Recorded HTTP exchanges with the providers, and the `fetch` functions that record and replay
 * them. Only the URL, the request body, the status and the response body are kept: never headers,
 * so no API key can reach a fixture file.
 */
import { readFileSync } from "node:fs";
import { ConfigProvider, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { AnthropicProvider } from "../src/anthropic.ts";
import type { ProviderName } from "../src/config.ts";
import type { ProviderError } from "../src/errors.ts";
import { OllamaProvider } from "../src/ollama.ts";
import { OpenAIProvider } from "../src/openai.ts";
import { Provider } from "../src/provider.ts";
import type { ChatRequest, ChatResponse } from "../src/types.ts";

export interface Exchange {
  readonly url: string;
  readonly method: string;
  readonly requestBody: unknown;
  readonly status: number;
  readonly responseBody: string;
}

export interface Fixture {
  readonly scenario: string;
  readonly provider: ProviderName;
  readonly recordedAt: string;
  readonly request: ChatRequest;
  readonly env: Readonly<Record<string, string>>;
  readonly exchanges: ReadonlyArray<Exchange>;
}

export const fixturePath = (provider: ProviderName, scenario: string) =>
  new URL(`./fixtures/${provider}/${scenario}.json`, import.meta.url);

export const readFixture = (provider: ProviderName, scenario: string): Fixture =>
  JSON.parse(readFileSync(fixturePath(provider, scenario), "utf8")) as Fixture;

/** The JSON request body, whether sent as a string (the SDKs) or as bytes (Effect's HTTP client). */
const bodyOf = (init: RequestInit | undefined): unknown => {
  const body = init?.body;
  const text =
    typeof body === "string"
      ? body
      : body instanceof Uint8Array || body instanceof ArrayBuffer
        ? new TextDecoder().decode(body)
        : undefined;
  if (body != null && text === undefined) throw new Error("request body of an unexpected type");
  return text === undefined ? null : (JSON.parse(text) as unknown);
};

/** Calls the real provider and keeps each exchange. */
export const recordingFetch = (exchanges: Exchange[]): typeof fetch =>
  (async (input: string | URL | Request, init?: RequestInit) => {
    const response = await fetch(input, init);
    exchanges.push({
      url: String(input instanceof Request ? input.url : input),
      method: init?.method ?? "GET",
      requestBody: bodyOf(init),
      status: response.status,
      responseBody: await response.clone().text(),
    });
    return response;
  }) as typeof fetch;

/**
 * Answers with the recorded responses, in order. A request that differs from the recorded one
 * gets a 400 naming the difference, which the adapters report as a non-retryable InvalidRequest.
 */
export const replayFetch = (recorded: ReadonlyArray<Exchange>): typeof fetch => {
  let next = 0;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const exchange = recorded[next++];
    const url = String(input instanceof Request ? input.url : input);
    const body = JSON.stringify(bodyOf(init));
    const mismatch = !exchange
      ? `no recorded exchange #${next}`
      : exchange.url !== url
        ? `url ${url} != recorded ${exchange.url}`
        : JSON.stringify(exchange.requestBody) !== body
          ? `request body differs from the recording:\n${body}\n!=\n${JSON.stringify(exchange.requestBody)}`
          : undefined;
    if (mismatch !== undefined || !exchange) {
      return new Response(JSON.stringify({ error: `replay mismatch: ${mismatch}` }), {
        status: 400,
      });
    }
    // Every provider answers in JSON; the SDKs choose how to parse a body by its content type.
    return new Response(exchange.responseBody, {
      status: exchange.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
};

const layers: Record<ProviderName, Layer.Layer<Provider, unknown, never> | undefined> = {
  local: OllamaProvider.pipe(Layer.provide(FetchHttpClient.layer)),
  anthropic: AnthropicProvider,
  openai: OpenAIProvider,
};

/** One chat call through a provider's adapter, with the given fetch and settings. */
export const chatWith = (
  provider: ProviderName,
  request: ChatRequest,
  fetchFn: typeof fetch,
  env: Readonly<Record<string, string>>,
): Effect.Effect<ChatResponse, ProviderError | unknown> => {
  const layer = layers[provider];
  if (!layer) return Effect.die(new Error(`no adapter for ${provider} yet`));
  return Effect.gen(function* () {
    const model = yield* Provider;
    return yield* model.chat(request);
  }).pipe(
    Effect.provide(layer),
    Effect.provideService(FetchHttpClient.Fetch, fetchFn),
    // Fixtures never contain API keys: replays get placeholders, recordings the real ones.
    Effect.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({
          env: { ANTHROPIC_API_KEY: "replay", OPENAI_API_KEY: "replay", ...env },
        }),
      ),
    ),
  );
};
