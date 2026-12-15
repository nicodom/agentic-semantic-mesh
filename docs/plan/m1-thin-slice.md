# M1: Thin slice

**Goal:** the smallest end-to-end system that works and can be measured. Synthetic e-commerce events flow through Kafka and Flink SQL into Iceberg; an agent answers a fixed set of questions through tool calls on three LLM providers; an eval suite scores the answers and reports token cost per answer.

**Done when:** `docker compose up` plus one command runs the whole slice, the eval suite passes on at least one provider, the results compare all three, and every decision taken along the way has an ADR.

**Progress:** [milestone M1](https://github.com/nicodom/agentic-semantic-mesh/milestone/1) and the [project board](https://github.com/users/nicodom/projects/1); each step below links to its issue, which holds the task checklist ([ADR 0022](../adr/0022-github-issues-for-work-tracking.md)).

**Deliberately not in M1:** data products and descriptors, MCP, retrieval, Neo4j, Temporal, guardrails. M1 uses raw tools, so M2 has a baseline to beat.

## Steps

Each step ends with something runnable and a commit.

### 0. Toolchain

Issue: [#7](https://github.com/nicodom/agentic-semantic-mesh/issues/7)

- Container runtime for Docker Compose → **ADR** (OrbStack, Docker Desktop or Colima)
- `uv` for Python
- Ollama and a local model that supports tool calling → **ADR** (which model, and why)
- Anthropic and OpenAI API keys, with spend limits set in both consoles (ADR 0012)

### 1. Repo skeleton

Issue: [#7](https://github.com/nicodom/agentic-semantic-mesh/issues/7)

- `uv` project, Python 3.12+, `ruff`, `pytest`
- `.env.example`, `Makefile` (or `justfile`) with `up`, `down`, `demo`, `eval`
- GitHub Actions: lint and unit tests

### 2. Streaming platform in Compose

Issue: [#8](https://github.com/nicodom/agentic-semantic-mesh/issues/8)

- Kafka (single broker, KRaft) → [ADR 0015](../adr/0015-apache-kafka-kraft.md)
- Flink 2.2 (JobManager, TaskManager, SQL client), the newest version the Kafka connector supports → [ADR 0016](../adr/0016-reference-iceberg-rest-catalog.md)
- RustFS (S3-compatible; MinIO is no longer maintained) → [ADR 0017](../adr/0017-rustfs-object-storage.md), and the reference Iceberg REST catalog → [ADR 0016](../adr/0016-reference-iceberg-rest-catalog.md)
- Smoke tests: produce a message, read it back; create an Iceberg table, query it; a Flink SQL job copies a Kafka topic into an Iceberg table (the first version of the materialization job, [ADR 0018](../adr/0018-kafka-topics-first-iceberg-materialization.md))

### 3. Event generator with ground truth

Issue: [#9](https://github.com/nicodom/agentic-semantic-mesh/issues/9)

- Event types: `cart_updated`, `checkout_started`, `order_placed`, `payment_attempted`, `inventory_changed`, `return_requested`, one topic each; Avro keys and values in Confluent Schema Registry → [ADR 0020](../adr/0020-avro-with-confluent-schema-registry.md)
- A custom Python generator with event time, a live mode and a seeded backfill mode → [ADR 0021](../adr/0021-python-event-generator-with-event-time.md) (Datagen connector and ShadowTraffic considered)
- Steady-state traffic plus injectable scenarios, starting with *payment-provider outage*: payment failures rise, checkout conversion drops
- The generator writes a ground-truth log (what was injected, when, and the exact resulting counts) used by the evals and to check the Flink jobs

### 4. Flink SQL jobs

Issue: [#10](https://github.com/nicodom/agentic-semantic-mesh/issues/10)

- Kafka source tables for each event type, with event-time watermarks
- Tumbling windows: orders per minute, checkout conversion (5 min), payment failure rate by provider (5 min)
- Sinks: Flink jobs write windowed metrics only to Kafka topics `metrics.orders_1m`, `metrics.checkout_funnel_5m` and `metrics.payments_by_provider_5m`, with Avro schemas kept in the repo ([ADR 0023](../adr/0023-flink-metric-jobs-and-materialization.md))
- Conversion is per window (orders ÷ checkouts in the same window); abandonment stays in the ground truth only. Cohort conversion and abandonment in Flink are later work ([#27](https://github.com/nicodom/agentic-semantic-mesh/issues/27))
- Jobs stop with a savepoint and resume from it; checkpoints and savepoints live in RustFS
- A separate materialization job copies raw-event and metric topics into unpartitioned Iceberg tables with Kafka partition, offset and timestamp columns, the part Tableflow replaces in a Confluent Cloud profile ([ADR 0018](../adr/0018-kafka-topics-first-iceberg-materialization.md)). Compaction is later work ([#28](https://github.com/nicodom/agentic-semantic-mesh/issues/28))
- Done when the metric topics equal the ground truth window by window on a backfill (a missing window counts as zero), and the Iceberg row counts equal the topic counts

### 4.5. TypeScript workspace

Issue: [#32](https://github.com/nicodom/agentic-semantic-mesh/issues/32)

From here on, agents and services are TypeScript with Effect; the generator, ground truth and Flink tooling stay Python ([ADR 0024](../adr/0024-python-for-data-typescript-effect-for-agents.md)).

- The toolchain of [ADR 0025](../adr/0025-typescript-toolchain.md): Node 24, pnpm, TypeScript strict, Biome with Effect's language service, Vitest with `@effect/vitest`
- A pnpm workspace under `ts/` with one package, a minimal Effect program and its test
- `make install lint test` and CI run both toolchains

### 5. Provider interface

Issue: [#11](https://github.com/nicodom/agentic-semantic-mesh/issues/11)

- One interface in TypeScript with Effect ([ADR 0027](../adr/0027-provider-interface-design.md), errors amended by [ADR 0028](../adr/0028-out-of-credit-provider-error.md)): our own conversation types, tool definitions from Effect `Schema`, normalised stop reasons, token usage including reasoning, typed errors; retries and timeouts as Effect schedules. Not Effect's `ai` module, which would do this for us (ADR 0024)
- Adapters: Claude (Messages API), OpenAI (Responses API, stateless), Ollama (native `/api/chat` over HTTP); one reasoning setting (`off`/`low`/`medium`/`high`) translated per provider. No streaming yet
- Defaults: Claude Opus 5.5, GPT-6.2 Astra, Qwen3 14B, reasoning `low`; each overridable in `.env`
- Unit tests with recorded responses (no paid calls in CI)

### 6. Assistant agent with raw tools

Issue: [#12](https://github.com/nicodom/agentic-semantic-mesh/issues/12)

- Tools: query Iceberg tables → **ADR** on the query engine, used from TypeScript (DuckDB in-process vs Trino as a service), and read the latest metrics from Kafka
- An agent loop written directly against the interface (no framework), with retries, timeouts and limits as Effect values
- A fixed set of about five questions, e.g. "What is checkout conversion in the last 5 minutes?", "Is any payment provider failing more than usual?", "When did the drop start?"

### 7. Observability

Issue: [#13](https://github.com/nicodom/agentic-semantic-mesh/issues/13)

- Langfuse in Compose
- OpenTelemetry instrumentation through `@effect/opentelemetry`, with GenAI semantic conventions: one trace per question, a span per LLM call and per tool call, token counts and cost

### 8. Evals

Issue: [#14](https://github.com/nicodom/agentic-semantic-mesh/issues/14)

- About 10 cases as data: a Python script derives expected answers from the ground-truth log into a committed JSONL file ([ADR 0026](../adr/0026-eval-cases-in-python-run-in-vitest.md))
- Vitest harness running the agent in-process: exact checks for numbers and timestamps, an LLM judge only where wording varies
- One run per provider; a results table with accuracy, latency and cost per answer; scores pushed to Langfuse

### 9. Close M1

Issue: [#15](https://github.com/nicodom/agentic-semantic-mesh/issues/15)

- README "Run it" section and a short demo script
- M1 retrospective (`docs/retros/m1.md`): what worked, what surprised, what M2 must fix
- ADRs for every decision taken in M1
