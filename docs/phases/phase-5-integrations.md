# Phase 5 — Integrations: Public API, Webhooks, Email

**Goal:** partner systems can integrate safely; people are notified of what needs them.
**Depends on:** Phase 3 (Phase 4 event bus reused)
**Brief refs:** §11 Public API, §12 Webhooks, §13 Email notifications.

## Scope
- **API keys:** `api_keys` (org, name, prefix, sha256 hash, scope read|read_write, rate_limit_per_min, last_used_at, revoked_at). Show full key once on creation. Revoke. Audit.
- **Auth:** `Authorization: Bearer hr_live_<prefix>_<secret>` → `req.actor = { type:'apiKey', keyId, orgId, scope }`
- **Rate limit:** per key, Redis sliding window (default 120 req/min, documented) → 429 + `Retry-After`, `X-RateLimit-*` headers
- **Endpoints (`/api/v1`):**
  - `GET /returns?state=&changed_since=&cursor=&limit=` (cursor = opaque base64 of `(updated_at,id)`)
  - `GET /returns/{id}`
  - `POST /returns` multipart PDF + `external_ref` (idempotent on external_ref)
  - `POST /returns/{id}/refund` `{ refund_reference }` (only from `inspected`)
  - `GET /products/{sku}/stock`
  - `POST /products/{sku}/shipments` `{ quantity }` (never below zero)
- **OpenAPI 3.1:** generated from Zod schemas; served at `/api/v1/openapi.json` + Swagger UI `/api/docs`
- **Webhooks:** `webhooks` (url, events[], secret, enabled). Transactional **outbox** → worker delivers with `X-Heron-Signature: sha256=HMAC(secret, body)`, `X-Heron-Event`, `X-Heron-Delivery-Id`; retries with exponential backoff (e.g. 6 attempts); `webhook_deliveries` log
- **Email (Mailpit):** queued jobs
  - approvers when approval requested (and on reassign)
  - submitter when rejected / on hold (with comment)
  - all admins when product stock hits 0
- Web: API keys page (create/copy-once/revoke), webhooks page (add/edit/test), link to API docs

## Tasks
- [ ] API key module + hashing + audit
- [ ] Key auth middleware + scope checks
- [ ] Rate limiter + tests (429)
- [ ] Public routes reusing services (no duplicated business logic)
- [ ] OpenAPI registry + Swagger UI
- [ ] Outbox table + dispatcher + webhook worker + signature
- [ ] Email templates + jobs
- [ ] Web pages

## Acceptance / tests
- Read-only key POST → 403; revoked key → 401
- 121st request in a minute → 429
- Cursor pagination returns every row exactly once
- Refund on non-inspected return → 409
- Webhook receiver (test server) gets signed `return.status_changed`; signature verifies
- Emails visible in Mailpit for each trigger
- Audit shows api key as actor

## Deliverables
Documented public API, webhooks, emails.
