# Heron Returns — Roadmap & Build Order

Strategy: **runnable from Docker at every step**, thin vertical slice first, then deepen.
Live progress lives in [`PHASE_STATUS.md`](PHASE_STATUS.md). Scope lives in [`MASTER_SCOPE.md`](MASTER_SCOPE.md).

```
P0 Foundations ─► P1 Core domain ─► P2 Returns & extraction ─► P3 Workflow & rules
                                                                     │
        P7 Scale & submission ◄─ P6 Admin features ◄─ P5 Integrations ◄─ P4 List, realtime, concurrency
```

| # | Phase | Goal | Depends on | File |
|---|---|---|---|---|
| 0 | Foundations | Monorepo + Docker Compose (nginx, api×2, worker, web, mysql, redis, s3, mailpit), health checks, migrations/seed pipeline | — | [phase-0](phases/phase-0-foundations.md) |
| 1 | Core domain | Schema, auth, tenancy, RBAC, users, customers, products, stock movements | 0 | [phase-1](phases/phase-1-core-domain.md) |
| 2 | Returns & extraction | PDF upload → S3 → worker extraction with confidence → edit & link | 1 | [phase-2](phases/phase-2-returns-extraction.md) |
| 3 | Workflow & rules | State machine, rule engine, approvals, window/deadline, receive/inspect/refund | 2 | [phase-3](phases/phase-3-workflow-rules.md) |
| 4 | List, realtime, concurrency | Filtered list at scale, Socket.IO live updates, presence, 409 conflicts | 3 | [phase-4](phases/phase-4-list-realtime.md) |
| 5 | Integrations | API keys, public API + OpenAPI + rate limit, webhooks, emails | 3 | [phase-5](phases/phase-5-integrations.md) |
| 6 | Admin features | Reports, async CSV export, audit history UI, org settings | 3 | [phase-6](phases/phase-6-admin-features.md) |
| 7 | Scale & submission | 200k seed < 10 min, perf indexes, README, Notes, fresh-clone test, optional extras | all | [phase-7](phases/phase-7-scale-submission.md) |

## Priority if time is short

1. **Must** — P0, P1, P2, P3 (Docker boot, isolation, extraction, workflow, rules, stock invariants, timezone rules, seeds)
2. **Should** — P4, P5 (realtime + conflicts, public API, webhooks, emails)
3. **Could be thinner** — P6 polish, P7 optional extras

## Definition of "phase done"

A phase is **Done** only when:
1. All tasks in its phase file are checked.
2. Its acceptance tests pass inside Docker (`docker compose run --rm test`).
3. `docker compose up` from a clean state still works.
4. [`PHASE_STATUS.md`](PHASE_STATUS.md) is updated (status, date, test summary, notes).
