# 26. Eval cases built in Python, run in Vitest, results in Langfuse

Status: Accepted (2026-12-01). Supersedes [0011](0011-own-eval-harness.md).

## Context

ADR 0011 chose an own eval harness: cases as data with expected answers derived from the generator's ground truth, run with pytest, scored by exact checks and an LLM judge where wording varies, results in Langfuse, runs per provider and in CI against the local model. ADR 0024 then put the agent and the provider interface in TypeScript, while the ground truth stays in Python. An eval run has two halves: working out expected answers from the ground truth (data logic) and running, scoring and measuring the agent (agent logic). The LLM judge is itself an LLM call.

## Options considered

- Cases built in Python, run in Vitest: a Python script turns the ground truth into a case file; a Vitest harness runs the agent in-process
- Everything in pytest, the TypeScript agent called as a black box through a CLI or HTTP endpoint
- Everything in Vitest, expected answers derived from the ground truth in TypeScript

## Decision

Cases built in Python, run in Vitest. Everything else in ADR 0011 is kept.

- **Cases** are a JSONL file committed to the repo, one case per line: a question, the time the question is asked (`as_of`), the dataset it needs (a seeded backfill), a typed expected answer (number or timestamp with a tolerance, a choice, a set, or text with a rubric), the scoring method, and the ground-truth records it was derived from. A Python script writes the file from case templates and a run's ground truth; the exact fields are settled at M1 step 8.
- **The harness** is Vitest, in the TypeScript workspace. It runs the agent in-process for each case and provider, scores with exact checks, and uses an LLM judge through the provider interface only for free-text answers. It records accuracy, latency, tokens and cost per answer, and pushes scores to Langfuse.
- Runs per provider, and in CI against the local model, as before.

## Consequences

+ Each piece of logic exists in one language: expected answers in Python, running and scoring the agent in TypeScript
+ The case file is a reviewable contract between the two; a generator change that moves an expected value shows in the diff
+ Tokens, cost and timings come straight from the provider interface; the judge's own calls are traced and costed like the agent's
+ Providers, tools and recorded responses can be swapped per test through Effect Layers
- Two steps per eval run (build cases, run them); a `make` target runs both, and stale cases are possible if the first is skipped
- The case format must be read and written consistently by both languages
- The deployed interface (CLI or MCP) is not exercised by the harness; a few black-box cases can be added later on the same file
