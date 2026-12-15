# Phase 1 — Core Domain

**Goal:** secure multi-tenant foundation: users can sign in, see only their org, and manage customers, products and stock.
**Depends on:** Phase 0
**Brief refs:** §1 Sign-in, §2 Customers, §7 Stock, §16 Settings, Users.

## Scope
- Knex migrations: `organisations` (tz, currency, return_window_days=30, refund_deadline_days=14), `users`, `customers`, `products`, `stock_movements`, `audit_log`
- Auth: login/logout/`GET /me`, express-session + Redis store, argon2, httpOnly SameSite cookie, CSRF protection
- Tenancy: `req.user.orgId` only; `scoped(table, orgId)` helper; cross-org → 404
- RBAC: `packages/shared/permissions.ts` + `requirePermission()` middleware
- Users (admin): list, create, change role, deactivate
- Customers: CRUD; address encrypted AES-256-GCM; agents write-only, admins read; audit on address change/view
- Products: CRUD (admin), list (all roles)
- Stock movements service: `restock | shipment | adjustment`, atomic `UPDATE ... WHERE stock + ? >= 0` in a transaction, reason required for adjustment, clear error when below zero
- Audit log writer (actor user/api key, entity, action, before/after diff)
- Basic seed: 2 orgs × (agent, warehouse, admin), customers in ≥ 3 timezones, products with stock
- Web: login page, app shell + sidebar by role, `authSlice`, RTK Query base API with cookie credentials, customers and products pages

## Tasks
- [x] Migrations with indexes (`org_id` first)
- [x] Auth routes + rate limit on login
- [x] `requireAuth`, `requirePermission`, `scoped()` helpers
- [x] Crypto util for address + key from env
- [x] Users module
- [x] Customers module (DTO hides address for non-admin; `hasAddress` flag)
- [x] Products + stock movement module + movement history endpoint
- [x] Audit log module
- [x] Seed v1
- [x] Web: login, layout, route guards (`<RequireRole>`), customers, products & stock pages

## Acceptance / tests
Covered by `apps/api/test/integration/phase1.int.test.ts` (22 tests, need MySQL + Redis → run in Docker) and `apps/web/src/app/App.test.tsx`. Passed against MySQL 8.4.9 + Memurai (Redis 7-compatible) on Windows, 2026-12-14.

- Login OK / wrong password 401 / inactive user 401
- Org A user GET org B customer → 404
- Agent GET customer → no `address`; admin → address present
- Adjustment taking stock below zero → 422 with message; stock unchanged
- Concurrent shipments can't drive stock negative (parallel test)
- Warehouse cannot create customers → 403
- Audit rows written for address change and stock movement

## Deliverables
Auth, tenancy, RBAC, customers, products, stock; seed v1; first UI pages.

## Status (2026-12-14)
- Code complete. Locally (no Docker): api 31 passed, 22 integration skipped (need MySQL); web 7 passed; lint, typecheck, Prettier and web build clean.
- **Against native MySQL 8.4.9 + Memurai 4.1.2 (no Docker):** migrations and seed applied; 52 of 53 API tests passed, including all 19 Phase 1 integration tests. The 1 failure is the infrastructure check for S3, which isn't installed natively.
- Signed in through the web app as agent, admin and warehouse (Northwind) and admin (Bluepeak): each sees only their organisation; the agent sees "🔒 Saved, hidden" and gets 403 from the address endpoint; the admin gets 200; warehouse gets 403 on customers and users and sees the stock adjustment form.
- Without MySQL/Redis the API answers 503 "temporarily unavailable" and the sign-in page shows it.
- **Still to verify in Docker** (needed for ✅): `docker compose run --rm test` and `docker compose up` booting cleanly.

## Decisions / deviations
- Passwords use Node's built-in **scrypt** (N=2^15) instead of argon2: no native build step in the Alpine image. Unknown emails are checked against a dummy hash so both failures take the same time.
- Sessions use a small ioredis-backed `express-session` store (connect-redis only supports node-redis).
- CSRF: every non-GET `/api` request needs the `X-Heron-Csrf: 1` header (a custom header can't be sent cross-site without CORS). The session cookie is SameSite=Lax.
- Login rate limit: 10 attempts per 15 min per IP + email (rate-limiter-flexible on Redis).
- Address view for admins is a separate endpoint (`GET /customers/:id/address`), audited as `address_viewed`, never part of the list/detail DTO — even for admins.
- Agents can replace an address but never read it back; the UI shows "🔒 Saved, hidden".
- Unreachable MySQL/Redis → 503 `UNAVAILABLE` with Retry-After, rather than a generic 500.
- Mantine 9 (Grid uses `gap`, not `gutter`).
- MySQL 8.4 signs in with `caching_sha2_password`, which needs TLS or the server's RSA key. New setting `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` (default false) is `true` only in `dev.env` and the Compose network. Found while running natively; the Docker stack would have hit it too.
