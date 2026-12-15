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
- [x] API key module + hashing + audit
- [x] Key auth middleware + scope checks
- [x] Rate limiter + tests (429)
- [x] Public routes reusing services (no duplicated business logic)
- [x] OpenAPI registry + Swagger UI
- [x] Outbox table + dispatcher + webhook worker + signature
- [x] Email templates + jobs
- [x] Web pages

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

## Notes (deviations and decisions)
- **Key format** `hr_live_<8-char prefix>_<43-char secret>`; only a SHA-256 of the whole key is stored and the prefix finds the row. The key is shown once. Revoking is a soft delete so the history keeps the key's name. An API key acts with Admin visibility inside its own organisation; the read/read_write scope decides what it may change.
- **Rate limit:** fixed one-minute window per key in Redis (rate-limiter-flexible), shared by both API containers. Default 120 requests a minute, settable per key from 10 to 1000. `X-RateLimit-Limit/Remaining/Reset` on every answer, 429 with `Retry-After` past it. A fixed window rather than a sliding one: simpler and good enough at this scale (a burst of up to 2× across a window edge is possible).
- **Public JSON is snake_case** (`external_ref`, `total_minor`), as partner APIs usually are; the app's own API stays camelCase. Money is in minor units with a currency.
- **Cursor:** opaque base64url of `[updated_at, id]`, ordered by `updated_at` then `id`, so a sync job that saves `next_cursor` (or the last `updated_at` as `changed_since`) never misses or repeats a row.
- **Creating a return** is idempotent on `external_ref` per organisation: 201 the first time, 200 with the same return after. The return shows `API key "<name>"` as its creator.
- **Webhooks:** a transactional outbox (`webhook_events` + `webhook_deliveries` written in the same transaction as the change), queued after commit; a sweeper every minute re-queues anything whose job was lost. The signature covers `"<timestamp>.<body>"` (`X-Heron-Timestamp`), not the body alone, so a captured delivery can't be replayed later. 6 attempts: now, then after 1 min, 5 min, 30 min, 2 h and 6 h. Redirects aren't followed. Secrets are stored encrypted (AES-GCM, the same key as addresses) because they must be read to sign.
- **Private addresses:** deliveries to loopback, private and link-local addresses are refused unless `WEBHOOK_ALLOW_PRIVATE_URLS=true` (on in development and in the Compose file so a local receiver can be used; turn it off in production). The check is made on the resolved address at send time; a DNS-rebinding race between the check and the connection is not closed.
- **Extra event `ping`:** sent only by the "Send test" button, to the one webhook.
- **Delivery log and "Send again"** (an optional extra in the brief) are included.
- **Emails** are composed in the API and queued to the worker after the change commits (not through the webhook outbox): if Redis is down at that moment the email is lost and logged. (Changed in Phase 7: submitters are also emailed when a rule rejects automatically, and the out-of-stock email goes to every Admin, including the one who made the change.) On reassignment only the newly added approvers are emailed. Links use `APP_URL`.
