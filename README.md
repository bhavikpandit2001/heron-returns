# Heron Returns

Multi-tenant returns management for online retailers: agents upload return-form PDFs, the
system reads them, approval rules decide who must approve, the warehouse receives and inspects
parcels, stock is restocked and admins record refunds. Partners integrate through a public API
and webhooks.

> **Status:** Phase 0 (foundations). See [`docs/PHASE_STATUS.md`](docs/PHASE_STATUS.md).

## Requirements

Docker Engine 27+ and Docker Compose v2. Nothing else (no Node, no make).

## Run it

```bash
docker compose up -d --build
```

The first build takes a few minutes. When it finishes:

| What | URL |
|---|---|
| App (through the load balancer) | http://localhost:8080 |
| API liveness / readiness | http://localhost:8080/healthz · http://localhost:8080/readyz |
| Mailpit (caught emails) | http://localhost:8025 |
| API documentation (Swagger UI: public API and app API) | http://localhost:8080/api/docs |

`docker compose ps` should show `lb`, `api1`, `api2`, `worker`, `web`, `mysql`, `redis`, `s3`
and `mailpit` running, and `setup` exited with code 0 (it creates the storage bucket and runs
the database migrations).

## Seed data

```bash
docker compose run --rm setup node dist/db/seed.js
```

Safe to run more than once. It creates two organisations, each with its own users, customers
(in several timezones), products with stock, approval rules and returns in every state (one
of them overdue for refund). Each seeded return has a generated PDF that the real form reader
processed, and went through the real workflow as the demo users.

Demo sign-ins at <http://localhost:8080>, password `heron-demo-2026` for all of them:

| Organisation | Admin | Agents | Warehouse |
|---|---|---|---|
| Northwind Retail (London, GBP) | `admin@northwind.test`, `admin2@northwind.test` | `agent@northwind.test`, `agent2@northwind.test` | `warehouse@northwind.test` |
| Bluepeak Outdoor (New York, USD) | `admin@bluepeak.test`, `admin2@bluepeak.test` | `agent@bluepeak.test`, `agent2@bluepeak.test` | `warehouse@bluepeak.test` |

Each user sees only their own organisation's data.

To try exports and reports at scale, add a third organisation, Bulk Test Co, with 200,000
returns (about a minute; sign in as `bulk-admin@bulk.test`):

```bash
docker compose run --rm setup node dist/scripts/seedBulk.js 200000
```

## Tests

```bash
docker compose run --rm test
```

Runs the API and web test suites inside Docker, against the real MySQL, Redis and object
storage from the stack.

## Stop / reset

```bash
docker compose down          # stop, keep data
docker compose down -v       # stop and delete all data
```

## Architecture

```
                 ┌──────────── lb (nginx :8080) ────────────┐
                 │  /api, /healthz, /readyz, /socket.io     │  /
                 ▼                                          ▼
          api1 ◄─┴─► api2   (same image, round-robin)      web (React build)
            │  │  │
  ┌─────────┘  │  └───────────┐
  ▼            ▼              ▼
mysql 8.4    redis 7     s3 (SeaweedFS)      worker (BullMQ, same image as api)
                                             mailpit (SMTP catcher)
```

| Path | What |
|---|---|
| `apps/api` | Express 5 + TypeScript API, background worker, Knex migrations and seeds |
| `apps/web` | React 19 + Vite + Redux Toolkit (RTK Query) |
| `packages/shared` | Types, enums and role permissions shared by api and web |
| `infra/` | nginx configs, test image |
| `docs/` | Scope, roadmap, phase plans and status, UI mockup |

Each response carries an `X-Instance` header naming the API container that served it.

### Liveness and readiness

- `GET /healthz`: the process is up. It never checks dependencies, so a database outage
  doesn't get every container restarted.
- `GET /readyz`: MySQL, Redis and the storage bucket all answer within 2 s. Otherwise it
  answers 503 and names the failing dependency. It also answers 503 while a container shuts
  down, so the load balancer stops sending it traffic.

### Configuration

All configuration comes from environment variables and is validated at startup. Compose
provides defaults for everything, so no `.env` file is needed; see [`.env.example`](.env.example)
to override ports or credentials. Storage uses the AWS SDK: on AWS, leave `S3_ENDPOINT` empty
and use the task role.

## Public API and webhooks

Partner systems use the API under `/api/v1`, described in OpenAPI 3.1 at
`/api/v1/openapi.json` and browsable at <http://localhost:8080/api/docs>.

The same page also describes the **app API** (choose "App API (signed in)" at the top right):
every endpoint the web app uses under `/api`, at `/api/openapi.json`, with the roles allowed
for each. It uses the session cookie: sign in to the app in the same browser and "Try it out"
works (the page adds the CSRF header). Requests are described from the Zod schemas that
validate them, responses from the shared TypeScript types (`npm run docs:types -w @heron/api`
regenerates them; a test fails if they're stale, or if a route isn't documented).

1. Sign in as `admin@northwind.test`, open **API keys** and create a key. It's shown once.
2. Call the API with it:

   ```bash
   curl -H "Authorization: Bearer hr_live_..." "http://localhost:8080/api/v1/returns?limit=5"
   ```

- **Access:** a key is either read-only or read and write, and only sees its own organisation.
  Revoked keys get 401; a write with a read-only key gets 403.
- **Rate limit:** 120 requests a minute per key by default (10–1000, set per key). Every
  answer carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`; past
  the limit the API answers 429 with `Retry-After`. The count is kept in Redis, so it holds
  across both API containers.
- **Paging:** `GET /returns` returns `next_cursor`; pass it back as `cursor` until it's null.
  `changed_since` returns only returns changed at or after a time.
- **Creating returns** is idempotent on `external_ref`: sending the same one again returns
  the existing return with 200.

**Webhooks** (Admin → Webhooks): `return.status_changed`, `return.refunded` and
`stock.changed`, posted as JSON `{id, type, created_at, data}`. Each request carries
`X-Heron-Event`, `X-Heron-Delivery-Id`, `X-Heron-Timestamp` and
`X-Heron-Signature: sha256=<hex>`, the HMAC-SHA256 of `"<timestamp>.<raw body>"` with the
webhook's secret. A delivery that doesn't get a 2xx within 10 s is retried after 1 min,
5 min, 30 min, 2 h and 6 h; the delivery log shows each one and can send it again.
`npm run webhook-receiver -w @heron/api` runs a small receiver that checks signatures.

## Local development (optional, needs Node 24)

```bash
npm install
npm test            # unit tests (integration tests skip without the Docker stack)
npm run lint
npm run dev -w @heron/api   # API on :3100 with settings from apps/api/dev.env
npm run dev -w @heron/web   # Vite on :5173, proxies the API to localhost:3100
                            # (VITE_PROXY_TARGET=http://localhost:8080 to use the Docker stack)
```

### Without Docker on Windows (MySQL 8.4 + Memurai + SeaweedFS)

Used while Docker wasn't available on the dev machine. Everything lives in `.local/` (git-ignored).

| Service | How it runs | Port |
|---|---|---|
| MySQL 8.4.9 | `infra/dev-windows/start-mysql.ps1` (data in `.local\mysql\data`) | 3307 |
| Memurai 4.1.2 (Redis-compatible) | Windows service, starts on its own | 6379 |
| SeaweedFS 4.57 (S3) | `infra/dev-windows/start-seaweedfs.ps1` (`weed.exe` in `.local\seaweedfs`) | 8333 |

One-off setup:

```powershell
winget install --id Oracle.MySQL --version 8.4.9 --exact
# Memurai: winget's own install fails with 1603, so download and run the MSI with msiexec
winget download --id Memurai.MemuraiDeveloper --version 4.1.2 --exact --download-directory .local\installers
# SeaweedFS: windows_amd64.zip from github.com/seaweedfs/seaweedfs/releases/tag/4.57, unzip weed.exe into .local\seaweedfs
# MySQL: write .local\mysql\my.ini (port 3307, datadir .local\mysql\data), then
& 'C:\Program Files\MySQL\MySQL Server 8.4\bin\mysqld.exe' --defaults-file=.local\mysql\my.ini --initialize-insecure
```

Create the `heron` user with access to the `heron` and `heron_test` databases, then from `apps/api`:

```powershell
npx tsx --env-file=dev.env src/scripts/setup.ts   # bucket + migrations
npx tsx --env-file=dev.env src/db/seed.ts
```

Day to day, start MySQL and SeaweedFS with the two scripts, then `npm run dev -w @heron/api`,
`npm run dev:worker -w @heron/api` (reads uploaded forms, sends webhooks and emails) and
`npm run dev -w @heron/web`. For emails, run Mailpit (`mailpit-windows-amd64.zip` from
github.com/axllent/mailpit/releases, unzipped into `.local\mailpit`): `.local\mailpit\mailpit.exe`
listens for SMTP on 1025 and shows the inbox on <http://localhost:8025>.
Integration tests run with the `dev.env` settings plus `NODE_ENV=test DB_NAME=heron_test`.
`npm run db:reset -w @heron/api` rebuilds the database with fresh demo data.
`npm run fixtures -w @heron/api` writes the 15 test return forms to `apps/api/test/fixtures/pdfs/`
for uploading by hand.

## Notes

Work in progress. This section will cover priorities, what was left out, and what the
return-form reader copes with.

- **Object storage:** the brief suggests MinIO or LocalStack. MinIO no longer publishes
  public Docker images and LocalStack's current image needs an auth token, so the stack uses
  SeaweedFS, which is S3-compatible. The code talks to it only through the AWS SDK.
- **Return-form reader:** runs locally in the worker (pdfjs, no external services). It reads
  labelled fields, several date and money formats, and item tables with right-aligned numbers,
  extra columns and page breaks; each value gets a confidence score and cross-checks
  (items vs total) raise or lower it. Full list of what it copes with and what it doesn't:
  [docs/phases/phase-2-returns-extraction.md](docs/phases/phase-2-returns-extraction.md).
- **PDF preview:** streamed through the API rather than a presigned S3 link, so the browser
  never needs to reach the storage service and the same access checks apply.
- **Approval rules:** conditions are stored with their rule and validated by one shared
  schema; the rule that decided is kept on the return as a snapshot, so later edits don't
  rewrite history. Approvers are fixed when the return is submitted (the rule's group minus
  the submitter); an Admin can reassign them. Details:
  [docs/phases/phase-3-workflow-rules.md](docs/phases/phase-3-workflow-rules.md).
- **Dates:** the return window uses the date in the customer's timezone and the refund
  deadline the date in the organisation's timezone; all day counting is on calendar dates, so
  clock changes can't move a deadline.
- **Live updates:** Socket.IO on each API container (websocket only, so no sticky sessions),
  with the Redis adapter so a change made through one container reaches people connected to
  the other; the worker publishes through Redis too. Events are sent only after the database
  change commits and carry ids, not data: browsers refetch, so the same access rules apply.
  An open return with unsaved edits is never refreshed under the user: a banner offers to
  reload instead. Details: [docs/phases/phase-4-list-realtime.md](docs/phases/phase-4-list-realtime.md).
- **Public API:** JSON is snake_case, as partner APIs usually are; the app's own API is
  camelCase. The rate limit is a fixed one-minute window per key rather than a sliding one.
  An API key acts with Admin visibility within its organisation.
- **Webhooks:** written to an outbox in the same transaction as the change, so a rolled-back
  change sends nothing and a committed one is never lost; a sweeper re-queues deliveries
  whose job went missing. The signature covers a timestamp as well as the body so old
  deliveries can't be replayed. Secrets are stored encrypted, because they're needed to sign.
  Calls to private and local addresses are refused unless `WEBHOOK_ALLOW_PRIVATE_URLS=true`
  (on in the Compose file so a local receiver works; turn it off in production). The address
  is checked when sending, so a DNS-rebinding race isn't fully closed.
- **Emails** are queued after the change commits rather than through the outbox: if Redis is
  down at that moment the email is lost (and logged). Nobody is emailed about their own action.
- **Reports:** months follow the organisation's timezone (worked out in code, so clock changes
  are right and MySQL needs no timezone tables). Values are totalled per currency, never
  converted. A new refund deadline K applies only to parcels received afterwards; due dates
  already set stay. Details: [docs/phases/phase-6-admin-features.md](docs/phases/phase-6-admin-features.md).
- **CSV export:** a background job streams rows from MySQL into a multipart S3 upload, so memory
  stays flat (200,000 rows, 54 MB: about 10 s). The file matches the list as filtered when
  asked, is downloaded through the API like PDFs, and neutralises spreadsheet formulas. Each
  person sees only their own exports.

