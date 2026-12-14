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
- [ ] Final seed + large seed + timing
- [ ] Index tuning with EXPLAIN evidence
- [ ] Cross-tenant test sweep
- [ ] README + Notes
- [ ] Fresh-clone test on Ubuntu 24.04 + Docker only
- [ ] Deferred Docker checks for Phases 0–6: `docker compose up` boots cleanly and `docker compose run --rm test` passes (development used native MySQL/Memurai/SeaweedFS)
- [ ] Optional extras (record which ones in PHASE_STATUS)
- [ ] Include AI session prompts/transcripts (optional)

## Acceptance / tests
- Large seed < 10 min (record actual time in Notes)
- Full test suite green in Docker
- README commands work verbatim from a clean clone

## Deliverables
Submission-ready repository.
