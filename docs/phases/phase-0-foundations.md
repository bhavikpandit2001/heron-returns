# Phase 0 — Foundations

**Goal:** an empty-but-real app that boots with `docker compose up` on a machine with only Docker, behind nginx with two API containers.
**Depends on:** —
**Brief refs:** Technical requirements, How we will run it.

## Scope
- npm workspaces monorepo: `apps/api`, `apps/web`, `packages/shared`
- TypeScript configs, ESLint + Prettier
- `apps/api`: Express 5 app, `server.ts` (HTTP) and `worker.ts` (BullMQ) entrypoints from **one image**
- `apps/web`: Vite + React 19 + Redux Toolkit store skeleton, built and served by nginx
- Docker Compose services: `lb` (nginx), `api1`, `api2`, `worker`, `web`, `mysql`, `redis`, `s3` (SeaweedFS), `mailpit`, one-shot `setup`, `test` (profile)
- Env config parsed with Zod; `.env.example` with every variable (Compose has defaults for all)
- Knex: programmatic migrate/seed scripts (no CLI/knexfile needed in the image)
- `/healthz` (process alive) and `/readyz` (MySQL + Redis + S3 reachable) on API, routed through nginx
- nginx: round-robin to api1/api2, WebSocket upgrade for `/socket.io`, `/api` → API, `/` → web
- Test runner (Vitest) wired for api and web
- Response header `X-Instance` (container hostname) to prove load balancing

## Tasks
- [x] Root `package.json` with workspaces, shared tsconfig
- [x] `packages/shared` builds and is importable from api and web (roles, states, permissions, health types)
- [x] API Dockerfile (multi-stage, `node:24-alpine`, prod deps only, non-root), web Dockerfile (build → nginx)
- [x] `docker-compose.yml` with healthchecks and `depends_on: condition: service_healthy / completed_successfully`
- [x] MySQL 8.4 container with utf8mb4 + UTC
- [x] Object storage + bucket creation — **changed:** SeaweedFS instead of MinIO; bucket created by `setup` via the AWS SDK
- [x] Config module (`config/env.ts`) — fail fast on missing env
- [x] Knex migration #1 (`organisations`) applied by the one-shot `setup` service
- [x] Health/readiness endpoints + tests (timeout per dependency, 503 while shutting down)
- [x] Error handler, request id, pino logger (secrets redacted)
- [x] Graceful shutdown for API and worker
- [x] Worker heartbeat job (proves the worker consumes from Redis)
- [x] Web status page (RTK Query) showing which API instance answered + dependency checks
- [x] ESLint + Prettier
- [x] README draft with the exact boot commands
- [ ] **Boot the stack in Docker and run the acceptance checks below** (Docker wasn't installed on the dev machine when this was written)

## Acceptance / tests
- [x] Unit tests: `npm test` → api 13 passed (3 Docker-only skipped), web 3 passed
- [x] Lint, typecheck, production build of api and web succeed; `npm audit` clean
- [x] Compiled server smoke test: `/healthz` 200, `/readyz` 503 naming each unreachable dependency, `/api` 200
- [ ] `docker compose up -d --build` → all services healthy, `setup` exits 0
- [ ] `curl localhost:8080/healthz` → 200; `/readyz` → 200; `docker compose stop mysql` → `/readyz` 503
- [ ] Repeated requests show both `X-Instance: api1` and `api2`
- [ ] `docker compose run --rm test` passes (including the 3 infrastructure integration tests)
- [ ] `docker compose run --rm setup node dist/db/seed.js` creates the 2 organisations
- [ ] Fresh clone on a clean machine boots with README commands only

## Decisions / deviations
- **SeaweedFS instead of MinIO:** MinIO's images are no longer on Docker Hub and quay.io requires a login; LocalStack's current image needs an auth token. SeaweedFS (`chrislusf/seaweedfs:4.57`) is S3-compatible and public. Code only uses the AWS SDK, so swapping is a config change.
- **One-shot `setup` service** (bucket + migrations) instead of migrating on API start, so two API containers never race on migrations.
- **Separate `test` image** with dev dependencies; the runtime image stays production-only.
- **Passive health checks in nginx** (OSS has no active checks). On AWS the ALB target group checks `/readyz`.
- Node 24 LTS in images (Node 22 is in maintenance).

## Deliverables
Running skeleton, Compose stack, README boot section.
