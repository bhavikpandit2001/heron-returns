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
`npm run dev:worker -w @heron/api` (reads uploaded forms) and `npm run dev -w @heron/web`.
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
