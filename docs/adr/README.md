# Architecture Decision Records

Format and rules: [0001](0001-record-architecture-decisions.md). Never edit an accepted ADR; supersede it with a new one.

| # | Decision | Status |
|---|---|---|
| 1 | [Record architecture decisions](0001-record-architecture-decisions.md) | Accepted |
| 2 | [Python for agents and services, Flink SQL for stream processing](0002-python-and-flink-sql.md) | Superseded by 24 |
| 3 | [Local-first infrastructure with Docker Compose](0003-local-first-docker-compose.md) | Accepted |
| 4 | [Synthetic e-commerce events as the primary data source](0004-synthetic-ecommerce-domain.md) | Accepted |
| 5 | [Claude, OpenAI and a local model behind one provider interface](0005-multi-provider-llm-interface.md) | Accepted |
| 6 | [Temporal to orchestrate the agentic workflow](0006-temporal-for-agentic-workflow.md) | Accepted |
| 7 | [A semantic mesh of data products, exposed through MCP](0007-semantic-mesh-of-data-products.md) | Accepted |
| 8 | [Postgres with pgvector for retrieval, Neo4j for the semantic graph](0008-postgres-pgvector-and-neo4j.md) | Accepted |
| 9 | [OpenTelemetry and Langfuse for AI observability](0009-opentelemetry-and-langfuse.md) | Accepted |
| 10 | [Guardrails as policy-as-code against excessive agency](0010-guardrails-as-policy-as-code.md) | Superseded by 19 |
| 11 | [A pytest eval harness with results in Langfuse](0011-own-eval-harness.md) | Superseded by 26 |
| 12 | [A hard monthly cap on paid LLM API spend](0012-llm-api-budget-cap.md) | Accepted |
| 13 | [OrbStack as the local container runtime](0013-orbstack-container-runtime.md) | Accepted |
| 14 | [Qwen3 14B as the default local model](0014-qwen3-14b-local-model.md) | Accepted |
| 15 | [Apache Kafka in KRaft mode as the event log](0015-apache-kafka-kraft.md) | Accepted |
| 16 | [Apache's reference Iceberg REST catalog for M1](0016-reference-iceberg-rest-catalog.md) | Accepted |
| 17 | [RustFS as the local S3-compatible object store](0017-rustfs-object-storage.md) | Accepted |
| 18 | [Flink jobs write to Kafka topics; a separate job materializes topics into Iceberg](0018-kafka-topics-first-iceberg-materialization.md) | Accepted |
| 19 | [Risk-tiered autonomy: policy decides which agent actions run automatically](0019-risk-tiered-autonomy.md) | Accepted |
| 20 | [Avro with Confluent Schema Registry for event serialization](0020-avro-with-confluent-schema-registry.md) | Accepted |
| 21 | [A custom Python event generator with event time, and live and backfill modes](0021-python-event-generator-with-event-time.md) | Accepted |
| 22 | [GitHub Issues, Milestones and a Project board to track work](0022-github-issues-for-work-tracking.md) | Accepted |
| 23 | [Flink metric jobs: repo-owned schemas, window-based conversion, savepoint restarts, unpartitioned Iceberg tables](0023-flink-metric-jobs-and-materialization.md) | Accepted |
| 24 | [Python for data, TypeScript with Effect for agents and services](0024-python-for-data-typescript-effect-for-agents.md) | Accepted |
| 25 | [The TypeScript toolchain: Node 24, pnpm, Biome, Vitest, a workspace under `ts/`](0025-typescript-toolchain.md) | Accepted |
| 26 | [Eval cases built in Python, run in Vitest, results in Langfuse](0026-eval-cases-in-python-run-in-vitest.md) | Accepted |
| 27 | [Provider interface: our own types, three adapters, typed errors, one reasoning setting](0027-provider-interface-design.md) | Accepted; errors superseded by 28 |
| 28 | [A provider error of its own for an account out of credit](0028-out-of-credit-provider-error.md) | Accepted |
