# Phase Status Tracker

> **Update rule:** when a phase is completed **and its tests pass in Docker**, update its row (Status, dates, Tests) and append an entry to the Change log below. Never mark ✅ Done without passing tests.
>
> Status legend: ⬜ Not started · 🟨 In progress · 🟦 In review/testing · ✅ Done · ⛔ Blocked · ⏭️ Skipped (explain in Notes)

| # | Phase | Status | Started | Completed | Tests | Notes |
|---|---|---|---|---|---|---|
| 0 | [Foundations](phases/phase-0-foundations.md) | 🟦 In review/testing | 2026-12-14 | — | Local: 16 passed, 3 skipped (Docker-only). Docker: not run yet | Code complete. Waiting on a Docker boot + `docker compose run --rm test` |
| 1 | [Core domain](phases/phase-1-core-domain.md) | 🟦 In review/testing | 2026-12-14 | — | Native MySQL 8.4 + Memurai: api 52/53 passed (only S3 check fails: not installed); web 7 passed. Docker: not run yet | All 19 Phase 1 integration tests pass. ✅ needs the Docker run |
| 2 | [Returns & extraction](phases/phase-2-returns-extraction.md) | ⬜ Not started | — | — | — | |
| 3 | [Workflow & rules](phases/phase-3-workflow-rules.md) | ⬜ Not started | — | — | — | |
| 4 | [List, realtime, concurrency](phases/phase-4-list-realtime.md) | ⬜ Not started | — | — | — | |
| 5 | [Integrations](phases/phase-5-integrations.md) | ⬜ Not started | — | — | — | |
| 6 | [Admin features](phases/phase-6-admin-features.md) | ⬜ Not started | — | — | — | |
| 7 | [Scale & submission](phases/phase-7-scale-submission.md) | ⬜ Not started | — | — | — | |

**Overall progress:** 0 / 8 phases done

---

## Change log

<!-- Newest first. Template:
### YYYY-MM-DD — Phase N: <name> → ✅ Done
- Tests: `docker compose run --rm test` → X passed, 0 failed
- Delivered: ...
- Deviations / left out: ...
-->

### 2026-12-14 — Phase 1: Core domain → 🟦 In review/testing
- Tests (local Node, no Docker): api 31 passed + 22 integration skipped (need MySQL/Redis); web 7 passed. Lint, typecheck, Prettier, web build clean.
- Delivered: migrations (organisations, users, customers, products, stock_movements, audit_log); session sign-in with Redis store, CSRF header, login rate limit; tenancy `scoped()` (cross-org → 404); RBAC from shared permissions; users, customers (encrypted, write-only address + audited admin view), products and atomic stock movements; audit log; seed v1 (2 orgs × 4 users, 8 customers, 10 products); web sign-in, app shell by role, customers, products/stock and users pages.
- Deviations: scrypt instead of argon2; custom ioredis session store; see the phase file.
- Verified without Docker (native MySQL 8.4.9 + Memurai 4.1.2 on Windows): migrations, seed, 52/53 API tests (all Phase 1 integration tests; S3 check fails as S3 isn't installed), sign-in as each role in the browser.
- Fixed while verifying: MySQL 8.4 auth needed `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` (would have broken Docker too); DB/Redis outages now return 503.
- Still open: `docker compose run --rm test` and a clean `docker compose up`.

### 2026-12-14 — Phase 0: Foundations → 🟦 In review/testing
- Tests (local Node, no Docker): api 13 passed + 3 Docker-only skipped; web 3 passed. Lint, typecheck, builds and `npm audit` clean.
- Delivered: npm workspaces monorepo; Express 5 API with `/healthz` and `/readyz`; BullMQ worker; one-shot `setup` (bucket + Knex migrations); seed script; React 19 + RTK Query status page; Compose stack with nginx → api1/api2, worker, web, MySQL 8.4, Redis 7.4, SeaweedFS, Mailpit; `test` image; README.
- Deviations: SeaweedFS replaces MinIO (no public MinIO images any more). Node 24 LTS in images.
- Still open: Docker wasn't available on the dev machine, so the Compose stack hasn't been booted. Mark ✅ only after the Docker acceptance checks in the phase file pass.

### 2026-12-14 — Project docs created
- Master scope, roadmap, phase files and UI mockup added. No implementation yet.
