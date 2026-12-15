# Phase Status Tracker

> **Update rule:** when a phase is completed **and its tests pass against real services** (native MySQL/Memurai/SeaweedFS until Phase 7; Docker for every phase is checked in Phase 7), update its row (Status, dates, Tests) and append an entry to the Change log below. Never mark ✅ Done without passing tests.
>
> Status legend: ⬜ Not started · 🟨 In progress · 🟦 In review/testing · ✅ Done · ⛔ Blocked · ⏭️ Skipped (explain in Notes)

| # | Phase | Status | Started | Completed | Tests | Notes |
|---|---|---|---|---|---|---|
| 0 | [Foundations](phases/phase-0-foundations.md) | ✅ Done | 2026-12-14 | 2026-12-14 | Native: health/readiness, migrations and seed against MySQL 8.4 + Memurai | Compose stack written; Docker boot checked in Phase 7 |
| 1 | [Core domain](phases/phase-1-core-domain.md) | ✅ Done | 2026-12-14 | 2026-12-14 | Native: api 52/53 (only S3 check: S3 not installed yet), web 7/7 | All 19 integration tests pass. Docker run in Phase 7 |
| 2 | [Returns & extraction](phases/phase-2-returns-extraction.md) | ✅ Done | 2026-12-14 | 2026-12-14 | Native: api 154/154 (83 extraction, 18 Phase 2 integration), web 7/7 | Upload → read → correct works in the browser. Docker run in Phase 7 |
| 3 | [Workflow & rules](phases/phase-3-workflow-rules.md) | ✅ Done | 2026-12-14 | 2026-12-14 | Native: api 211/211 (35 date/rule unit, 21 Phase 3 integration), web 9/9 | Full lifecycle checked in the browser. Docker run in Phase 7 |
| 4 | [List, realtime, concurrency](phases/phase-4-list-realtime.md) | ✅ Done | 2026-12-14 | 2026-12-14 | Native: api 229/229 (17 Phase 4 integration incl. two API instances over Redis), web 9/9 | Live updates and presence checked in the browser. 200k-row timing and Docker in Phase 7 |
| 5 | [Integrations](phases/phase-5-integrations.md) | ✅ Done | 2026-12-14 | 2026-12-14 | Native: api 249/249 (20 Phase 5 integration), web 9/9 | API key, signed webhooks and every email checked by hand (Mailpit). Docker run in Phase 7 |
| 6 | [Admin features](phases/phase-6-admin-features.md) | ✅ Done | 2026-12-14 | 2026-12-15 | Native: api 265/265 (15 Phase 6 integration), web 9/9 | 200k-row export measured (flat memory); pages checked in the browser. Docker run in Phase 7 |
| 7 | [Scale & submission](phases/phase-7-scale-submission.md) | ✅ Done | 2026-12-15 | 2026-12-15 | Native: api 288/288, web 9/9. Docker on Ubuntu: test run passed | Fresh clone with only Docker works; checked on a separate Linux PC |

**Overall progress:** 8 / 8 phases done

---

## Change log

<!-- Newest first. Template:
### YYYY-MM-DD — Phase N: <name> → ✅ Done
- Tests: `docker compose run --rm test` → X passed, 0 failed
- Delivered: ...
- Deviations / left out: ...
-->

### 2026-12-15 — Phase 7: Scale & submission → ✅ Done
- Tests: native api 288 passed, 0 failed; web 9 passed; lint and typecheck clean. `docker compose run --rm test` passed on an Ubuntu PC, from a fresh clone with only Docker (this also covers the Docker checks deferred from Phases 0–6).
- Delivered: 200,000-return loader (107 s and 223 s in two native runs), list speed at that size, cross-organisation test sweep, rule preview, reading failures page, final README.
- Fixed while finishing: deadlocks when returns are submitted at the same moment; CSV exports left waiting after a database reset; API keys shown without their name in stock history.
- Left out: metrics endpoint, comments with @mentions, an Edit product screen (the app API supports it).

### 2026-12-15 — Phase 6: Admin features → ✅ Done
- Tests (native MySQL 8.4 + Memurai + SeaweedFS): api 265 passed, 0 failed; web 9 passed. Lint, typecheck, Prettier, builds clean; migration rolls back and reapplies.
- Delivered: reports by month in the organisation's timezone (returns by reason with value, units inspected resellable vs not, days approval → refund, overdue now) with charts and tables; CSV export of any filtered return list as a background job with progress and download; audit history with filters, API-key actors and before/after changes; organisation settings (timezone, currency, N, K) validated, audited and pushed live; `seed:bulk` (200k returns). A 200k-row export takes about 10 s with flat memory.
- Deviations: exports downloaded through the API rather than a presigned link; each person sees only their own exports; report totals per currency. See the phase file.

### 2026-12-14 — Phase 5: Integrations → ✅ Done
- Tests (native MySQL 8.4 + Memurai + SeaweedFS + Mailpit): api 249 passed, 0 failed; web 9 passed. Lint, typecheck, Prettier, builds clean; migration rolls back and reapplies.
- Delivered: API keys (read or read/write, per-key limit, shown once, hashed, revoke, audit); public API `/api/v1` (list with state, changed-since and cursor; get; create from PDF, idempotent on external reference; refund; stock by SKU; shipments) with a per-key Redis rate limit, OpenAPI 3.1 and Swagger UI at `/api/docs`; webhooks through a transactional outbox with HMAC signatures, retries, a sweeper, a delivery log and "Send again"; emails to approvers, to the submitter on hold or rejection, and to all Admins when stock reaches zero; API keys and Webhooks pages; `webhook-receiver` script.
- Deviations: snake_case public JSON; fixed one-minute rate-limit window; signature covers a timestamp; emails queued after commit rather than through the outbox; private webhook addresses allowed only with `WEBHOOK_ALLOW_PRIVATE_URLS`. See the phase file.

### 2026-12-14 — Phase 4: List, realtime, concurrency → ✅ Done
- Tests (native MySQL 8.4 + Memurai + SeaweedFS): api 229 passed, 0 failed; web 9 passed. Lint, typecheck, Prettier, builds clean; index migration rolls back and reapplies.
- Delivered: list filters (several states and reasons, priority, customer, approver, waiting for me, overdue in SQL, upload and delivery date ranges), sorting by upload, value, delivery and refund due date with empty values last, indexes; Socket.IO with the Redis adapter (websocket only, session sign-in, origin check), events after commit from the audit writer, stock and the worker; presence with heartbeat; web filters in the address bar, live list and return page, "also viewing" avatars, banner instead of overwriting unsaved edits.
- Deviations: offset paging with exact totals (timing checked in Phase 7); filters in the URL rather than a Redux slice; rooms per organisation and role; conflict code stays `VERSION_CONFLICT`. See the phase file.

### 2026-12-14 — Phase 3: Workflow & rules → ✅ Done
- Tests (native MySQL 8.4 + Memurai + SeaweedFS): api 211 passed, 0 failed; web 9 passed. Lint, typecheck, Prettier, builds clean; migration rolls back and reapplies.
- Delivered: approval rules (conditions on value, reason, category, days since delivery; AND/OR; require 1–3 approvals from Agents, Admins or named people with a priority, or reject) with add, edit, reorder, turn off, delete and audit; submit with completeness and return-window checks (customer timezone); approvals by different people, never the submitter; hold, reject, resubmit re-running the rules; admin reassignment; receive with refund due date (organisation timezone); inspection with restock; refund; overdue flag; history; "Waiting for my approval" list; seed with rules and returns in every state; `db:reset` for development.
- Deviations: rule conditions stored as JSON on the rule; history read from the audit log; up/down reordering; approvers fixed at submission. See the phase file.

### 2026-12-14 — Phase 2: Returns & extraction → ✅ Done
- Tests (native MySQL 8.4 + Memurai + SeaweedFS): api 154 passed, 0 failed; web 7 passed. Lint, typecheck, Prettier, builds clean.
- Delivered: returns/items/documents/extractions tables; PDF upload (content-checked, 10 MB) to S3; BullMQ extraction worker with retries and failed state; extractor (pdfjs text positions, labels, dates, money, item tables, reason and category, confidence with cross-checks); edit and item endpoints with version check and audit; streamed PDF preview; web returns list with drag-and-drop upload and a return page with confidence badges, item editor, customer and product pickers.
- Fixtures: 3 samples + 15 generated variants; see the phase file for what the extractor copes with.
- Deviations: PDF streamed through the API instead of presigned URLs; polling until Phase 4's live updates.

### 2026-12-14 — Phases 0 and 1 → ✅ Done; Docker deferred to Phase 7
- Decision: Docker can't run on the dev machine (no WSL), so phases are verified against native MySQL 8.4 / Memurai / SeaweedFS. The Docker checks for all phases move to Phase 7.
- Committed as `fb363e7`.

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
