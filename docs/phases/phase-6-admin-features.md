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
- [x] Report SQL queries + indexes + tests with fixed seed data
- [x] Export job (streaming) + endpoints + tests (row count matches filter)
- [x] Audit query endpoint + UI
- [x] Settings endpoint + UI
- [x] Charts
- [x] `seed:bulk` script (200k returns in a separate organisation; replaced by `seed:large` in Phase 7) and a measured 200k export

## Acceptance / tests
- Report numbers match hand-computed values on a fixture dataset
- Export of 200k rows completes, memory stays flat, file downloadable
- Changing K affects only returns received afterwards (documented decision)
- Non-admin → 403 on all of the above

## Deliverables
Reports, exports, audit viewer, settings.

## Notes (deviations and decisions)

- **Months in the organisation's timezone** are worked out in code: each month's start (local
  midnight on the 1st) becomes a UTC instant, so clock changes are handled and MySQL needs no
  timezone tables. A query reads the whole range through one index and a `CASE` labels each row
  with its month. A report covers at most 36 months.
- **What each report counts:**
  - returns by reason, by the month they were uploaded; a return whose reason hasn't been read
    is shown as "Not read yet". Values are totalled per currency, never converted.
  - units inspected, by the month of inspection, using the linked product's category, else
    the return's; only items with a resellable count.
  - days from approval to refund, for returns refunded in the range, by refund month
    (exact time difference / 24 h, one decimal).
  - overdue now: received or inspected, refund due date before today in the organisation's
    timezone. Not limited by the date range. The first 100 are listed, with the full count.
- **Speed:** covering indexes for the three per-month reports. On 200k returns, 24 months take
  about 1.5 s (5.9 s before the indexes and the `CASE`).
- **K (refund deadline)** is read when a parcel is received and the due date is stored then,
  so a change affects only parcels received afterwards. N likewise applies to returns submitted
  afterwards. Settings changes are audited (only the fields that changed; nothing if none did)
  and pushed live to every open browser of the organisation.
- **Exports:**
  - any user with `exports:create` (Agents and Admins) can export the return list as they
    see it; the filters and the viewer's role and timezone are stored with the export, and the
    worker runs the same list query, so the file matches the list (same rows, same order).
  - streamed: Knex `.stream()` → CSV lines → multipart upload to S3 (5 MB parts). Measured on
    200,000 rows (54 MB): about 10 s; the process peaks at about 110 MB heap whether the export
    has 10k or 200k rows, and still completes with the heap capped at 80 MB.
  - **downloaded through the API, not a presigned S3 link** (deviation from the plan above), as
    with PDFs: the browser never has to reach the storage service, and the access check stays.
    People see and download only their own exports. At most 3 waiting or running per person.
  - the CSV is UTF-8 with a BOM (so Excel reads it right), CRLF line ends, amounts as decimals
    in the currency's own digits, times in ISO UTC. Text that a spreadsheet could run as a
    formula (starting with `= + - @`, tab or CR) gets a leading `'`.
  - progress is saved every 5,000 rows; the job retries once, starting again from the top.
- **Audit history:** filters by what (entity type), who (person, API key or system) and dates in
  the viewer's timezone; newest first with "Load older entries" (cursor paging). Each entry has
  a readable label (e.g. "Return #8 (order NW-600087)"); deleted records show as "(deleted)".
  Changes are shown as before → after.
- Charts use Mantine Charts (built on Recharts).
- **Left out:** no scheduled or emailed reports, no currency conversion in report totals, exports
  are kept (not cleaned up after a time limit).
