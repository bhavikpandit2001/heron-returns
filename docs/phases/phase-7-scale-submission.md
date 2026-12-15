# Phase 7 — Scale, Hardening & Submission

**Goal:** the app performs at realistic size and the reviewers can run it from a fresh clone with zero surprises.
**Depends on:** all previous phases
**Brief refs:** Technical requirements (seed, 200k), What to submit, If you have time.

## Scope
- **Seed (final):** 2 orgs, every role per org, customers across ≥ 3 timezones, products with stock, 3–5 rules per org, returns in every state, some overdue, some failed extractions
- **Large seed:** `docker compose run --rm api npm run seed:large` → 200,000 returns (+ items, events) into org 1 in **< 10 min**
  - Generate in memory batches of 5–10k, multi-row `INSERT` via `knex.batchInsert` or raw bulk; disable per-row hooks; reuse a few S3 PDFs
  - Print progress + total time
- **Performance pass:** EXPLAIN on list, filters, reports; add/adjust indexes; check list p95 at 200k
- **Security pass:** tenancy tests for every endpoint, helmet headers, cookie flags, upload validation, secrets only from env
- **README (final):** setup / seed / large-data commands, demo logins table, how to get an API key per org (seeded keys printed + UI steps), OpenAPI URL, tests command, **Notes** (priorities, omissions, extractor coverage, trade-offs)
- **Fresh-clone rehearsal:** clean VM/container with only Docker → run README verbatim
- **Optional extras (pick by remaining time):** rule preview · webhook delivery log + redeliver · processing failures view · `/metrics` (prom-client) · comments with @mentions

## Tasks
- [x] Final seed + large seed + timing (107 s and 223 s in two native runs; also loaded in Docker on the Linux PC)
- [x] Index tuning with EXPLAIN evidence (list p95 from over 1 s to 27–161 ms; text search about 0.5 s; see README Notes)
- [x] Cross-tenant test sweep (`tenancy.int.test.ts`)
- [x] README + Notes
- [x] Fresh-clone test on Ubuntu 24.04 + Docker only
- [x] Deferred Docker checks for Phases 0–6: `docker compose up` boots cleanly and `docker compose run --rm test` passes (development used native MySQL/Memurai/SeaweedFS)
- [x] Optional extras: rule preview, reading failures view (webhook log came with Phase 5)
- [ ] Include AI session prompts/transcripts (optional)

## Acceptance / tests
- Large seed < 10 min (record actual time in Notes)
- Full test suite green in Docker
- README commands work verbatim from a clean clone

## Deliverables
Submission-ready repository.

## Found while hardening
- **Deadlocks under load:** 10 of 12 returns submitted at the same moment failed with 500, and so did organisations adding rules at once (it also showed up as a rare test failure). Cause: gap locks at REPEATABLE READ. Fixed with READ COMMITTED and a lock on the organisation while numbering a rule; covered by `phase7.int.test.ts`.
- Submitters weren't emailed when a rule rejected automatically, and the Admin who emptied the stock was left out of the out-of-stock email. Both fixed.
- Swagger UI sent its own files to https when opened by IP address over HTTP. Fixed.

## Docker (Linux PC, reported by the user, 2026-12-15, before the fixes above)
- Fresh clone, `docker compose up -d --build`: all services up, `setup` exited; `/readyz` answered 200 from both api1 and api2.
- Demo seed and 200,000-return seed completed. Web tests 9/9.
- Confirmed later the same day: the app works from a fresh clone on Ubuntu with only Docker, and `docker compose run --rm test` passed.
