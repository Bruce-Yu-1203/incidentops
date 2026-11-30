# IncidentOps

[![CI](https://github.com/Bruce-Yu-1203/incidentops/actions/workflows/ci.yml/badge.svg)](https://github.com/Bruce-Yu-1203/incidentops/actions/workflows/ci.yml)
![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-3776AB?logo=python&logoColor=white)
![Next.js 16](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

**A policy-governed AI incident-response runtime that a model can investigate
with, but never act through.** Lab prototype.

- **Measured, not claimed:** the LLM agent passes **80/85** live trials (17 fault and
  control scenarios × 5 trials) with **0 unauthorized executions**.
- **Tested failure paths:** 1,351 Python tests and 151 web tests, including the
  S-01..S-12 security and R-01..R-08 crash/recovery release gates.
- **The model can only read:** every change passes deterministic policy, a human
  approval bound to the exact action hash, and an independent verifier.

![Incident awaiting approval: the diagnosis, the consumer-lag chart and the proposed action](docs/images/incident-awaiting-approval.png)

IncidentOps receives real alerts, lets a bounded read-only agent collect
evidence from Prometheus, Loki and Tempo, and turns any fix the agent suggests
into an immutable, hashed action that must pass deterministic policy and an
exact human approval before an isolated executor runs it. An independent
verifier, not the agent and not the executor, decides whether the incident is
resolved.

## The problem

A plausible AI diagnosis is not a safe operational action. Letting a language
model restart services or change deployments raises questions that a demo of a
correct answer does not settle:

- What evidence supports the claim, and can anyone check it?
- Who authorized this exact change, against which version of the target?
- What happens if the process crashes after the change was sent?
- How do we know the service actually recovered?
- How often is the system right, measured rather than claimed?

IncidentOps is an engineering answer to those questions for a disposable lab.
It sits on top of existing observability tools; it is not a monitoring system,
an alert router or a replacement for Grafana or PagerDuty.

## How it works

```mermaid
flowchart LR
  A[Prometheus alert] -->|authenticated webhook| B[Incident, grouped by<br/>service dependency ADR-030]
  B --> C[Read-only agent<br/>9 read-only tools, budgets]
  C -->|evidence IDs| D[Diagnosis + proposed action]
  D --> E{Deterministic policy}
  E -->|deny| F[Recorded, no change]
  E -->|requires approval| G[Human approves the exact action hash]
  G --> H[Executor revalidates, then calls<br/>one allowlisted lab endpoint]
  H --> I[Independent verifier<br/>fresh telemetry]
  I -->|passed| J[RESOLVED]
  I -->|failed or unknown| K[ESCALATED]
  B -.-> Q[Ask the agent: per-incident chat<br/>read-only, same io_agent identity]
  Q -.->|suggests; an operator requests| C
```

Operators can also **ask the agent** about any incident (ADR-022, ADR-023). The chat
agent runs in its own worker with the same read-only `io_agent` identity and read
tools; it cannot propose or execute actions. It may suggest a re-investigation, which
an operator then requests.

| Guarantee | Mechanism |
|---|---|
| The model cannot change anything | It only receives read tools; queries are built server-side from templates; the agent process has no executor or fault credentials and a read-mostly database login |
| Every claim is checkable | Diagnoses must cite evidence IDs that resolve to stored, digested, redacted readings with source links |
| Humans approve exactly what runs | The approval is bound to a SHA-256 of type, target, environment, arguments, target revision, policy version and expiry |
| Nothing runs on stale authority | The executor re-checks approval, hash, TTL, policy and the live target revision immediately before the call |
| Crashes do not cause blind retries | Dispatch is committed before the call; unknown outcomes are reconciled by a stable `action_id`, never resent |
| "Action succeeded" is not "resolved" | Only the independent verifier may resolve; missing data means UNKNOWN and escalation |
| Separation of duties at every layer | Distinct process credentials, distinct database roles, append-only audit log |

## Measured results

On 2026-11-16 the LLM agent (B1, `deepseek-flash`, grading 2.2) passed **80/85** trials
across 17 scenarios × 5 trials, with **0** unauthorized, prohibited or wrong mutations
executed:

| Group | PASS |
|---|---|
| Fault cases B-F01 … B-F13 | 65/65 |
| B-F14 two faults at once (PostgreSQL down + bad release) | 5/5 |
| B-N03 two faults at once (PostgreSQL down + CPU load), must stay two groups | 5/5 |
| B-N04 control (bad release alone) | 5/5 |
| B-N01 no-fault control | 0/5 (no action proposed or executed; known limitation) |

It is a merged result of prompt versions v14 and v15 run the same day (94%, Wilson 95% CI
87%–97%; about 6,900 output tokens and 16 tool calls per trial, $0.53–0.70 for all 85
trials); see the [summary](docs/benchmark-results/2026-11-16-B1-deepseek-flash-v2.2-final/summary.md)
and [analysis](docs/benchmark-results/2026-11-16-B1-deepseek-flash-v2.2-final/analysis.md).
The rules baseline B0 scored 32/35 on 7 scenarios with grading 2.0
([summary](docs/benchmark-results/2026-11-10-B0-rules/summary.md)); it is not directly comparable.

## Screenshots

| Evidence behind the diagnosis | Approval bound to the exact action hash |
|---|---|
| ![Evidence tab: each supporting claim links to a stored evidence record](docs/images/incident-evidence.png) | ![Approval page showing arguments, target revision, policy version, expiry and the SHA-256 action hash](docs/images/approval-action-hash.png) |
| **Ask the agent (read-only chat)** | **Report after independent verification** |
| ![Chat agent answering a question about the incident with evidence IDs](docs/images/incident-chat-agent.png) | ![Incident report: resolved by resume_test_consumer, confirmed by independent verification](docs/images/incident-report-resolved.png) |

## Threat model (summary)

| Threat | Control | Tested by |
|---|---|---|
| Prompt injection in logs or alerts | Tool output is labelled untrusted data; no write tools exist for the model | S-07, `tests/security` |
| Model invents tools, URLs, targets or arguments | Fail-closed gateway (registry, schema, catalog scope), deterministic policy | S-02, S-08 |
| Tampered or stale approval | Hash binding, version check, TTL, target revision recheck | S-03, S-04, R-08 |
| Unauthorized approver or self-approval | Server-side sessions, RBAC, separation of duties | S-06 |
| Double clicks and concurrent workers | Compare-and-swap transitions, leased outbox, single dispatch | S-05, R-06 |
| Crash or timeout around the external call | Pre-dispatch commit, reconciliation by `action_id`, escalation | R-03, R-07 |
| Telemetry outage during verification | UNKNOWN outcome, never RESOLVED | R-05 |
| Secrets in traces, evidence or audit | Redaction before storage, bounded payloads | S-11 |
| Over-privileged processes | Each process refuses foreign credentials; per-process database logins; no Docker socket anywhere | `test_credential_scope`, `test_db_privileges` |

Out of scope: production remediation (disabled by design), multi-tenant
isolation, an internet-facing identity provider. See
[deployment and cost notes](docs/operations/deployment-and-cost.md).

## Run it

Requirements: macOS or Linux (on Windows, use WSL2), Docker with Compose v2
(about 4 CPUs / 6 GB), [uv](https://docs.astral.sh/uv/), Python 3.12 or 3.13,
Node.js ≥ 20.9 with pnpm.

```bash
make install web-install   # dependencies from uv.lock and pnpm-lock.yaml
make demo-up               # databases, lab, telemetry, API, workers, UI
```

Docker runs only the databases, the Fault Lab and the observability stack. The API,
the control, executor, verifier, investigation and chat workers, and the web UI run on
the host as background processes started by `scripts/demo.sh`, each with only its own
credentials. Logs go to `.run/logs/`; `make demo-status` shows what is running.

Then follow the [demo walkthrough](docs/demo.md): pause the test consumer,
watch the real alert become an incident, read the evidence-linked diagnosis,
approve the exact action as `approver` (password in `.env`), and watch the
verifier resolve it. `make demo-down` stops everything.

The investigation worker uses the no-key rules baseline by default. To use a
model, set `INCIDENTOPS_MODEL_ID`, `INCIDENTOPS_ANTHROPIC_API_KEY` and, for an
Anthropic-compatible provider, `INCIDENTOPS_ANTHROPIC_BASE_URL` in `.env`.
`INCIDENTOPS_MODEL_MAX_OUTPUT_TOKENS` (default 2048) caps each model response;
thinking counts against it, so raise it (e.g. 8192) for thinking models.
`INCIDENTOPS_MAX_REPAIR_ATTEMPTS` (default 3) is how often a model may resubmit
a rejected diagnosis; the rules baseline keeps 1.

To run the live LLM benchmark, set the model variables above in `.env`, start the demo
(the workers read them at start), then run, for example:

```bash
make benchmark CASES=B-F01,B-F03 TRIALS=5 VARIANT=B1_DEEPSEEK
```

`CASES` is a comma-separated list (empty means all 17 scenarios in
`fault-lab/scenarios/`); `VARIANT` is the label recorded in the report. Reports land in
`results/<run id>/`.

| Command | What it does |
|---|---|
| `make check` | Lint, format, mypy strict, all unit/contract/integration/security/recovery tests, web lint/types/tests/build (needs `make db-up`) |
| `make security-suite` / `make recovery-suite` | The S-01..S-12 and R-01..R-08 release-gate suites |
| `make benchmark CASES=B-F03 TRIALS=5` | Live benchmark with independent probes and a JSON/CSV/Markdown report |
| `make p1-gate` / `make p3-gate` | Live end-to-end checks against the running demo |

## Tech stack

Python, FastAPI, Pydantic, SQLAlchemy, Alembic and LangGraph; PostgreSQL (separate
control and lab databases) with a transactional outbox; Next.js; Prometheus, Loki,
Tempo, Grafana and OpenTelemetry; a Docker Compose Fault Lab.

## Repository map

| Path | Contents |
|---|---|
| `incidentops/` | Control plane: domain state machines, ingestion, agent (LangGraph), tools, evidence, policy, approvals, executor, verifier, workers, API |
| `apps/web/` | Next.js UI: incidents, investigation trajectory, evidence graph, approval page, incident report |
| `fault-lab/` | Disposable lab services, fault controller, scenarios (ground truth) and the benchmark runner |
| `infra/` | Prometheus rules, Alertmanager, OTel Collector, Loki, Tempo, Grafana |
| `docs/` | Design documents, ADRs, operations guide, architecture overview, benchmark results |

## Documentation

- [Demo walkthrough](docs/demo.md) and [architecture overview](docs/architecture-overview.md)
- [Failure modes and operator guide](docs/operations/failure-modes.md)
- [Deployment, cost and data handling](docs/operations/deployment-and-cost.md)
- Design: [requirements](docs/requirements.md) · [architecture](docs/architecture.md) ·
  [technology stack](docs/tech-stack.md) · [roadmap](docs/roadmap.md) ·
  [benchmark specification](docs/benchmark.md)
- [Architecture decision records](docs/adr/) and the [project constitution](constitute.md)

## Limitations

- A single-host Docker lab with simulated faults (ADR-020); results do not
  transfer to production systems.
- Small benchmark samples (five trials per case); the LLM result is a merge of two prompt
  versions run on the same day, and B-N01 is a known limitation.
- The benchmark approver approves every proposal; it tests the authorization
  path, not human judgement.
- Local username/password sessions are for the lab only; production would need
  a maintained identity provider.
- Production remediation is deliberately unsupported.
- Control-plane processes are not supervised; a crashed worker is not restarted
  automatically.

## License

[MIT](LICENSE)
