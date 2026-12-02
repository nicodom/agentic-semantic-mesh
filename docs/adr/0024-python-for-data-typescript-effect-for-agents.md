# 24. Python for data, TypeScript with Effect for agents and services

Status: Accepted (2026-12-01). Supersedes [0002](0002-python-and-flink-sql.md).

## Context

ADR 0002 chose Python for everything outside Flink SQL, because the agent ecosystem was Python-first. By the end of M1 step 4 the Python code is the event generator with its ground truth, and the tooling that starts the Flink jobs; no agent code exists yet. The agent ecosystem has since caught up in TypeScript: the Anthropic and OpenAI SDKs, MCP (whose reference SDK is TypeScript), Temporal, OpenTelemetry and Langfuse all have official TypeScript SDKs. Python keeps the stronger data tooling: PyIceberg, Arrow and dataframe libraries for checking the lake and analysing results.

Effect is a TypeScript library in which a program's errors, dependencies and resources are part of its type, with structured concurrency, retries and timeouts as composable values, dependency injection through Layers, schema validation and OpenTelemetry tracing built in. An agent loop is mostly failure handling (a tool fails, the model loops, a budget or timeout is reached), which Effect makes explicit. Effect 4 is the current stable version; its `effect` package includes an `ai` module (a provider-neutral model interface and tool-calling loop, with provider packages such as `@effect/ai-anthropic`) and a `workflow` module (durable workflows).

## Options considered

- Stay with Python for everything
- TypeScript with Effect for everything, Python removed
- Split by layer: Python for data, TypeScript with Effect for agents and services

## Decision

Split by layer:

- **Python**: the event generator and its ground truth (ADR 0021), the Flink job tooling, lake checks in smoke tests, building eval cases from the ground truth and analysing results.
- **TypeScript with Effect**: the provider interface (ADR 0005), the agents, the MCP servers exposing data products (ADR 0007), and the workflow workers from M3.
- **Flink SQL** for stream processing, unchanged.

The two languages meet only through language-neutral contracts: Kafka topics with Avro schemas in Schema Registry (ADR 0020), MCP, and data files such as the eval cases. Neither imports the other's code.

**Effect 4**, with these limits:

- Effect's `ai` module and the `@effect/ai-*` provider packages are not used. They would replace the provider interface and the agent loop, which this project writes directly against the provider SDKs (ADR 0005; no agent frameworks).
- Effect's `workflow` module is not used until M3 decides between it and Temporal ([#31](https://github.com/nicodom/agentic-semantic-mesh/issues/31)). ADR 0006 (Temporal) stands until then.

Which engine queries Iceberg for the agents (DuckDB or Trino) is decided at M1 step 6, as planned.

## Consequences

+ Each language where its ecosystem is strongest: PyIceberg and data tooling in Python, agent and MCP SDKs in TypeScript
+ Typed errors and dependencies for the agent loop; retries, timeouts and cancellation enforced by Effect rather than by discipline
+ Contracts between the two sides are explicit and reviewable (Avro schemas, MCP, case files), as a data mesh would want
+ The switch happens before any agent code exists: nothing is ported
- Two toolchains to install, run in CI and keep up to date (ADR 0025)
- Learning Effect alongside agent engineering
- End-to-end tests and evals cross a language boundary (ADR 0026)
- If Temporal stays in M3, its workflows are plain TypeScript in a deterministic sandbox, with Effect only in activities
