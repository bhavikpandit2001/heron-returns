# Phase 6 — Admin Features: Reports, Export, Audit, Settings

**Goal:** admins can understand and govern their organisation.
**Depends on:** Phase 3
**Brief refs:** §14 Reports, §15 Audit history, §16 Organisation settings.

## Scope
- **Reports** (admin, date-range filter, grouped by month in org tz):
  1. Returns by reason per month + total value
  2. Units inspected per category per month: resellable vs not
  3. Average days approved → refunded; list of currently overdue returns
- **CSV export:** any filtered return list → `exports` row (queued/running/done/failed) → worker streams rows from MySQL (Knex `.stream()`) → gzip-free CSV multipart upload to S3 → user downloads via presigned URL; progress shown; works for 200k+ rows without loading into memory
- **Audit history UI:** filter by entity type (return, rule, api key, stock movement, customer address), actor, date; diff view (before/after); API-key actor shown
- **Organisation settings:** timezone, currency, N, K (validated), audited
- Web: Reports page (Recharts bar/stacked charts + tables), Exports panel (status + download), Audit page, Settings page

## Tasks
- [ ] Report SQL queries + indexes + tests with fixed seed data
- [ ] Export job (streaming) + endpoints + tests (row count matches filter)
- [ ] Audit query endpoint + UI
- [ ] Settings endpoint + UI
- [ ] Charts

## Acceptance / tests
- Report numbers match hand-computed values on a fixture dataset
- Export of 200k rows completes, memory stays flat, file downloadable
- Changing K affects only returns received afterwards (documented decision)
- Non-admin → 403 on all of the above

## Deliverables
Reports, exports, audit viewer, settings.
