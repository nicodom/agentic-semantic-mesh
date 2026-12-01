# Scope

Agreed on 2026-10-27, before any code was written. Individual decisions and their trade-offs are in [`adr/`](adr/).

## Goal

A project good enough to explain in depth: a working system, the decisions behind it, and what was learned. Quality over speed; there are no fixed dates.

## In scope

| Area | Decision | ADR |
|---|---|---|
| Language | Python for data (generator, ground truth, Flink tooling, eval cases); TypeScript with Effect for agents and services; Flink SQL for stream processing | [0024](adr/0024-python-for-data-typescript-effect-for-agents.md) (supersedes [0002](adr/0002-python-and-flink-sql.md)), [0025](adr/0025-typescript-toolchain.md) |
| Infrastructure | Local-first Docker Compose; anyone can run the demo | [0003](adr/0003-local-first-docker-compose.md) |
| Data | Synthetic e-commerce events from a generator with known ground truth; a real public stream later as a second source | [0004](adr/0004-synthetic-ecommerce-domain.md) |
| Models | Claude, OpenAI and a local open model behind one provider interface | [0005](adr/0005-multi-provider-llm-interface.md) |
| Agent modes | Conversational assistant + anomaly-triggered workflow; low-risk actions run automatically within policy, high-impact ones need human approval | [0006](adr/0006-temporal-for-agentic-workflow.md), [0019](adr/0019-risk-tiered-autonomy.md) |
| Orchestration | Temporal; reasoning inside each step is plain SDK calls, no agent framework | [0006](adr/0006-temporal-for-agentic-workflow.md) |
| Semantics | Semantic mesh from M2: data products with descriptors, exposed through MCP | [0007](adr/0007-semantic-mesh-of-data-products.md) |
| Stores | Postgres + pgvector for retrieval; Neo4j for the semantic graph | [0008](adr/0008-postgres-pgvector-and-neo4j.md) |
| Observability | OpenTelemetry (GenAI conventions) + self-hosted Langfuse | [0009](adr/0009-opentelemetry-and-langfuse.md) |
| Guardrails | Policy-as-code against excessive agency (OWASP LLM06), enforced at the MCP layer; risk tiers decide between automatic execution and human approval | [0019](adr/0019-risk-tiered-autonomy.md) (supersedes [0010](adr/0010-guardrails-as-policy-as-code.md)) |
| Evals | Own harness: cases built from the generator's ground truth in Python, run in Vitest; results in Langfuse | [0026](adr/0026-eval-cases-in-python-run-in-vitest.md) (supersedes [0011](adr/0011-own-eval-harness.md)) |
| Budget | €50/month hard cap on paid LLM APIs | [0012](adr/0012-llm-api-budget-cap.md) |

Conventions: MIT licence, Python managed with `uv`, TypeScript with pnpm on Node, CI on GitHub Actions running evals against the local model.

## Out of scope (for now)

- Production deployment, multi-user auth, a UI beyond what a demo needs.
- Agent frameworks (LangChain, LangGraph, CrewAI, Effect's `ai` module): the point is to understand the mechanics.
- Formal proofs over the ontology. Open question for M2: whether to model the semantic mesh as an OWL/SHACL ontology (e.g. with [open-ontologies](https://github.com/fabio-rovai/open-ontologies)) projected into Neo4j. To be decided in an ADR at the start of M2 ([#19](https://github.com/nicodom/agentic-semantic-mesh/issues/19)).

## Later

- Graphify (codebase knowledge graph) around M3, with a measured before/after token comparison. ([#21](https://github.com/nicodom/agentic-semantic-mesh/issues/21))
- A Confluent Cloud deployment profile, with Tableflow replacing the local materialization job ([ADR 0018](adr/0018-kafka-topics-first-iceberg-materialization.md)). ([#22](https://github.com/nicodom/agentic-semantic-mesh/issues/22))
- A measured comparison of three topic-to-Iceberg materializers on the same topics: the Flink SQL job, Iceberg's Kafka Connect sink, and Tableflow. ([#23](https://github.com/nicodom/agentic-semantic-mesh/issues/23))
- Anomaly detection by an agent instead of fixed rules in Flink SQL, or a hybrid where Flink flags candidates cheaply and an agent decides which are real. Measured against the generator's ground truth: precision and recall on injected anomalies, detection latency, and LLM cost per hour of traffic. ([#24](https://github.com/nicodom/agentic-semantic-mesh/issues/24))
