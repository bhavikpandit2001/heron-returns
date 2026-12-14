# Heron Returns — Master Scope

> Single source of truth for **what** we build. Phases (`docs/phases/`) describe **when/how**.
> Source brief: `../README.md` (practical brief). If this file and the brief disagree, the brief wins — fix this file.

---

## 1. Product summary

Heron Returns is a **multi-tenant B2B returns management system** for online retailers.
Agents upload customer return-form PDFs → the system extracts the data → retailer-defined approval rules decide who must approve → warehouse receives & inspects parcels → resellable units go back into stock → admins (or partner systems via API) record the refund.

Each retailer is an **organisation**. Many organisations share one deployment and must never see each other's data. Real customer and stock data will be used — security and correctness matter.

---

## 2. Tech stack (decided)

| Area | Choice |
|---|---|
| Monorepo | npm workspaces: `apps/api`, `apps/web`, `packages/shared` |
| Backend | Node.js 24 (LTS), TypeScript, Express 5 |
| Database | MySQL 8, **Knex** query builder + **Knex migrations/seeds** |
| Cache / queue / realtime bus | Redis 7 |
| Background jobs | BullMQ (separate `worker` container, same image as API) |
| Realtime | Socket.IO + `@socket.io/redis-adapter` (websocket transport only) |
| Validation & OpenAPI | Zod 4 + `@asteasolutions/zod-to-openapi`, Swagger UI at `/api/docs` |
| Auth | `express-session` + Redis store, httpOnly cookie, argon2 password hashes |
| Rate limit | `rate-limiter-flexible` (Redis-backed) |
| PDF text | `pdfjs-dist` (text + positions; no OCR) |
| Dates / timezones | Luxon (IANA zones) |
| Storage | AWS SDK v3 S3 client → SeaweedFS (S3-compatible) locally. MinIO no longer publishes public images |
| Email | Nodemailer → Mailpit locally |
| Logging | pino |
| Frontend | React 19 + TypeScript + Vite, **Redux Toolkit + RTK Query**, React Router, React Hook Form + Zod, Mantine UI, Recharts, socket.io-client |
| Tests | Vitest + Supertest (API integration against Compose MySQL), Vitest + RTL (web) |
| Infra | Docker Compose: nginx LB → **api ×2**, worker, web, mysql, redis, s3 (SeaweedFS), mailpit, one-shot setup |

---

## 3. Roles

Three login roles (email + password). Every user has exactly **one org** and **one role** and a **timezone**.

| Capability | Agent | Warehouse | Admin |
|---|:-:|:-:|:-:|
| Upload / edit / submit returns | ✅ | — | ✅ |
| See all org returns | ✅ | Approved+ only | ✅ |
| Approve (when a rule names the group/user) | ✅ | — | ✅ |
| Manage customers (address write-only) | ✅ | — | ✅ |
| View customer address | — | — | ✅ |
| Receive / inspect parcels | — | ✅ | — |
| Stock adjustments | — | ✅ | ✅ |
| Record refund | — | — | ✅ |
| Settings, users, products, rules, API keys, webhooks | — | — | ✅ |
| Reports, audit history, reassign approvals | — | — | ✅ |

Partner systems are **not users**: they use **API keys** (read-only or read-write), scoped to one organisation.

---

## 4. Functional scope (from brief, numbered as the brief)

1. **Sign-in** — email/password; user timezone.
2. **Customers** — name, email, timezone, delivery address. Address encrypted at rest; agents write but cannot read it back; admins can view.
3. **Returns** — upload PDF only, ≤ 10 MB → S3 → return created in `requested`.
4. **Return form reading** — local, rule-based extraction (no external services, no OCR):
   order number, customer name, delivery date, reason, items (SKU, description, qty, unit price), total value, currency.
   Reason → {Damaged, Wrong item, Not as described, Changed mind, Other}.
   Category suggestion → {Electronics, Apparel, Home, Beauty, Other}.
   Confidence 0–1 per value. Visible processing status. Users correct values; agent links customer and each item to a product.
5. **Workflow** — `requested → pending_approval → (on_hold ↺) → approved | rejected → received → inspected → refunded`.
   Rejected & Refunded are final. Submitter cannot approve. Admin can reassign pending approvals.
6. **Approval rules** — conditions on total value / reason / category / days since delivery; operators `=, ≠, >, <, is one of`; AND/OR; outcome = require N (1–3) approvals from group (all agents / all admins / named users) with priority, **or** auto-reject with reason. Ordered, first match wins; no match → auto-approved (Normal). Add / edit / reorder / disable / delete. Return shows deciding rule.
7. **Stock** — product catalogue (SKU, name, category, stock). Changes only via movements: `restock`, `shipment`, `adjustment`. Never below zero (clear error).
8. **Return window & refund deadline** — window N days (default 30), delivery date = day 0, judged in **customer** tz; refund due K days (default 14) after received date in **org** tz; overdue when org-tz today > due date.
9. **Return list** — filter (state, approver, customer, reason, date range), sort, paginate, overdue marker; detail view with values, document, items, approvals, history.
10. **Live updates** — list/return/product changes pushed live; presence on return detail; optimistic concurrency (version → 409 → reload).
11. **Public API** — API keys (ro/rw, revocable); list/get returns (state, changed-since, cursor pagination); create return via PDF upload + external ref; record refund of inspected return; get stock; record shipment. Per-key rate limit → 429. OpenAPI published.
12. **Webhooks** — `return.status_changed`, `return.refunded`, `stock.changed`; signed (HMAC), retried.
13. **Emails** — approvers on approval needed; submitter on reject / on hold; all admins when stock hits zero.
14. **Reports** (admin) — returns by reason/month with value; units inspected by category/month resellable vs not; avg days approved→refunded; currently overdue. Date-range filter. Async CSV export of any filtered list.
15. **Audit history** — returns, rules, API keys, stock movements, customer addresses; API changes show the key.
16. **Organisation settings** — timezone, currency, N, K.

### Optional (only if time)
- Rule preview against existing returns
- Webhook delivery log + redeliver
- Admin view of processing failures
- `/metrics` endpoint
- Comments with @mentions

---

## 5. Non-functional requirements

- **Runs with Docker only** — clean Ubuntu 24.04 + Docker Engine 27 + Compose v2. No Node, no make on host. All commands are `docker compose ...`.
- **≥ 2 API containers behind one entry point (nginx)** + ≥ 1 worker.
- **Liveness** `/healthz` and **readiness** `/readyz` (DB + Redis + S3).
- **AWS-ready** — AWS SDK for S3, all config in env vars (`.env.example` documented).
- **Seed** — 2 orgs, each ≥ 1 user per role, customers in multiple timezones, products with stock, several rules, returns in every state.
- **Large seed** — 200,000 returns into org 1 in < 10 minutes.
- **Tenant isolation** on every query; cross-org access → 404.
- **Performance** — list/filter/sort usable at 200k rows (composite indexes, keyset pagination).

---

## 6. Data model (initial)

`organisations`, `users`, `customers`, `products`, `stock_movements`, `returns`, `return_items`, `return_documents`, `return_extractions`, `return_events` (history), `approval_rules`, `approval_rule_conditions`, `approval_requests`, `approvals`, `api_keys`, `webhooks`, `webhook_deliveries`, `outbox_events`, `exports`, `audit_log`.

Every tenant table carries `org_id`. `returns` carries `version` (optimistic locking), `submitted_by`, `decided_by_rule_id`, `priority`, `refund_due_date`, `received_at`, `external_ref`.
Money stored as integer minor units. Delivery / due dates stored as `DATE`.

---

## 7. Submission deliverables (README must contain)

- Setup, seed and large-data commands
- Demo login for every seeded user; how to obtain an API key per org
- OpenAPI location
- How to run tests
- **Notes** section: priorities, what was left out, what the extractor copes with

---

## 8. Out of scope

- OCR / scanned PDFs / photos
- External AI/LLM services
- Cross-organisation super admin
- Real payment processing (refund is a recorded reference only)
- Customer-facing portal
