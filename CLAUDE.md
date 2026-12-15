# Heron Returns — working rules for Claude

## Read first
- Scope: `docs/MASTER_SCOPE.md` · Build order: `docs/ROADMAP.md` · Progress: `docs/PHASE_STATUS.md`
- Current phase details: `docs/phases/phase-N-*.md`
- UI reference: `docs/ui/heron-returns-ui.html` (static mockup of every screen, with a role switcher)
- Original brief: `../README.md`

## Stack (decided — don't swap without asking)
Monorepo (npm workspaces) · Express + TypeScript · MySQL 8 with **Knex + Knex migrations** · Redis · BullMQ · Socket.IO · React + Vite + **Redux Toolkit / RTK Query** · Mantine · Zod · Vitest.

## Phase workflow
1. Before starting a phase, set its row in `docs/PHASE_STATUS.md` to 🟨 In progress with the start date.
2. Tick tasks `- [x]` in the phase file as they are completed.
3. A phase is ✅ Done **only** when its acceptance tests pass against real services. Until the final phase that means the native Windows setup (MySQL 8.4 on :3307, Memurai on :6379, SeaweedFS on :8333; see README "Without Docker on Windows"). Docker is deferred: `docker compose run --rm test` and a clean `docker compose up` are checked for every phase in Phase 7.
4. On completion update `docs/PHASE_STATUS.md`: status, completed date, test summary (passed/failed counts), notes, overall progress count, and add a Change log entry (newest first).
5. Add the phase's manual checks to `docs/testing/manual-test-plan.md` (new section + the phase table at the top).
6. Record deviations from scope and anything left out in the phase's notes — they feed the README **Notes** section.

## Non-negotiables
- Every tenant query is scoped by `req.user.orgId` / API key org (never from request input); cross-org → 404.
- Permissions come from `packages/shared/src/permissions.ts`; the backend enforces, the UI only hides.
- The submitted README must work with only Docker on the host: every command there is `docker compose ...` (the native Windows section is for development only).
- All config via env vars; S3 via AWS SDK.
