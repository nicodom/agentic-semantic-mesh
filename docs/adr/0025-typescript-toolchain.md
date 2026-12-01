# 25. The TypeScript toolchain: Node 24, pnpm, Biome, Vitest, a workspace under `ts/`

Status: Accepted (2026-12-01)

## Context

ADR 0024 adds TypeScript with Effect for agents and services, next to the existing Python project (`uv`, `ruff`, `pytest`, code in `src/agentic_mesh/`). The TypeScript side needs a runtime, a package manager, lint and format, a test runner and a place in the repo. Two dependencies constrain the runtime: Confluent's Kafka client for JavaScript is a native module built on librdkafka, with prebuilt binaries up to Node 24 (1.11.0); Temporal's TypeScript SDK needs Node 20.3 or later. Node 26 is the active LTS; Node 24 is in maintenance LTS until April 2028.

## Options considered

- Runtime: Node 24 LTS; Node 26 LTS (the Kafka client would compile librdkafka from source on install); Bun (Temporal's workflow sandbox and native modules less certain)
- Package manager: pnpm; npm; Bun as installer only
- Lint and format: Biome; ESLint with typescript-eslint and Prettier; oxlint with Prettier
- Tests: Vitest with `@effect/vitest`; Node's built-in test runner; Jest
- Layout: Python as it is and TypeScript under `ts/`; both moved into `python/` and `ts/`; TypeScript packages at the repo root

## Decision

- **Node 24 LTS**, pinned for the repo; move to Node 26 once the Kafka client ships binaries for it.
- **pnpm**, its version pinned in `package.json` (`packageManager`), with a workspace: one package per service.
- **TypeScript in strict mode.** The compiler version is chosen when the workspace is set up, depending on whether Effect's language service supports it.
- **Biome** for lint and format, the counterpart of `ruff`; **`@effect/language-service`** for Effect-specific checks, such as an Effect that is created but never run.
- **Vitest with `@effect/vitest`**: tests written as Effects, test services provided through Layers, and a test clock to check retries and timeouts without waiting.
- **Layout**: the Python project stays where it is; the TypeScript workspace lives under `ts/`, packages in `ts/packages/<name>`. The root `Makefile` runs both toolchains (`make install`, `make lint`, `make test`), and CI runs both.

## Consequences

+ One command per task across both languages, from the root `Makefile`
+ Each tool is the closest TypeScript counterpart of its Python one: pnpm for `uv`, Biome for `ruff`, Vitest for `pytest`
+ No Python path changes
+ Effect code is tested on Effect's own runtime, with typed errors in failure messages
- Two lockfiles, two caches in CI, two sets of versions to keep up to date
- Biome has fewer type-aware rules than typescript-eslint; Effect's language service covers the Effect-specific ones
- Node 24 is in maintenance: security fixes only, until the move to 26
