# Phase 2 — Returns & PDF Extraction

**Goal:** an agent uploads a return form PDF and gets an editable, confidence-scored draft return.
**Depends on:** Phase 1
**Brief refs:** §3 Returns, §4 Return form reading.

## Scope
- Migrations: `returns` (state, version, org_id, customer_id, order_number, delivery_date DATE, reason, reason_raw, category, total_minor, currency, notes, processing_status, external_ref, submitted_by, created_by…), `return_items`, `return_documents`, `return_extractions` (field, value, confidence)
- Upload: multer memory/stream, PDF only (mime + `%PDF` magic bytes), ≤ 10 MB → S3 key `org/{orgId}/returns/{id}.pdf`
- Return created in `requested` with `processing_status = queued`
- BullMQ `extract-return` job in worker: `queued → processing → done | failed` (with error message, retry)
- Extraction engine (`modules/extraction`):
  - `pdfText.ts` — pdfjs text items with x/y → reconstructed lines
  - `labels.ts` — synonym dictionaries (order number / order # / order no; customer / ship to / name; delivered on / delivered / delivery date; reason for return / return reason; qty / quantity; unit price / price; total value / order value / total)
  - `parseDate.ts` — ISO, `1 Oct 2026`, `01/10/2026` (dd/mm default, configurable), `October 1, 2026`
  - `parseMoney.ts` — `GBP 77.00`, `£77.00`, `€`, `$`, `USD`, thousands separators
  - `parseItems.ts` — header detection → column positions → rows; fallback regex `SKU desc qty price`
  - `classifyReason.ts` — keyword map → 5 reasons; exact label match = high confidence, keyword = medium, none = Other/low
  - `suggestCategory.ts` — SKU prefix (EL/AP/HM/BE) + keyword dictionary → 5 categories
  - `confidence.ts` — scoring: label matched + format valid + cross-check (sum(items) == total)
- Edit API: patch extracted values, items (add/remove/edit), link customer, link item → product (SKU auto-suggest)
- Presigned download URL for the document
- Web: upload page (drag & drop), return detail with processing status, confidence badges (green ≥ .85, amber ≥ .5, red < .5), editable fields, customer & product pickers, PDF preview

## Tasks
- [x] Migrations
- [x] Upload endpoint + validation + S3 put
- [x] Queue + worker processor + status transitions
- [x] Extraction engine modules + unit tests per module
- [x] Fixture PDFs: the 3 samples + ≥ 12 own variants (labels, dates, £/€/codes, free-text reasons, missing values, multi-page, extra columns)
- [x] Edit/link endpoints with RBAC
- [x] Web upload + detail + edit UI
- [x] Document what layouts the extractor copes with (for README Notes)

## Acceptance / tests
- sample-1/2/3 extract all fields correctly (golden-file tests)
- Non-PDF or > 10 MB → 400 with message
- Missing field → null value + confidence 0, return still created
- Failed extraction → `processing_status = failed`, visible in UI, retryable
- Warehouse cannot upload → 403

## Deliverables
Upload → extraction → edit flow end to end.

## Status (2026-12-14) — ✅ Done
- Tests against native MySQL 8.4 + Memurai + SeaweedFS: **API 154 passed, 0 failed** (83 extraction unit/golden tests, 18 Phase 2 integration tests, all earlier phases); web 7 passed. Lint, typecheck, Prettier and builds clean.
- Checked in the browser as the Northwind agent: dropped `sample-1.pdf` on the returns page → return #1 created → the worker read it within a couple of seconds → every field filled with a green badge, customer and both products linked, PDF preview shown; changing the reason showed "Edited" with the original "On the form: Damaged" kept.

## What the extractor copes with (for the README Notes)
Text-based PDFs only (no OCR), up to 20 pages. Tested with the 3 samples and 15 generated variants (`apps/api/test/fixtures/forms.ts`; `npm run fixtures -w @heron/api` writes them as PDFs):
- **Labels** at the start of a line, with or without ":" — order number / order # / order no. / order reference / invoice no.; customer / customer name / ship to / deliver to / bill to; delivered on / delivered / delivery date / date delivered / received on; reason for return / return reason / reason; total value / order value / order total / grand total / total; customer notes / comments / notes. Case-insensitive. A label alone on a line takes the value from the next line (slightly lower confidence).
- **Dates**: ISO, `1 Oct 2026`, `1st October 2026`, `Oct 1, 2026`, `01/10/2026`, `01.10.2026`, 2-digit years. Ambiguous numeric dates follow the organisation's convention (month-first for `America/*` timezones) with lower confidence.
- **Money**: `GBP 77.00`, `£77.00`, `77.00 GBP`, `€`, `$` (the org's dollar), `1,249.00`, `1.249,00 €`. Stored in minor units; currencies are assumed to have 2 decimals.
- **Items**: a heading row (SKU / product code / item / description / qty / quantity / unit price / price / line total / amount, plus up to two unknown columns such as Colour), right-aligned numbers, tables continuing on the next page under a repeated heading, descriptions wrapping onto a second line, line totals without unit price (unit price worked out). Without a heading, lines shaped like `SKU description qty price` (lower confidence).
- **Reasons**: the five names and close variants (high confidence); the customer's own words by keyword (medium); conflicting keywords (low); otherwise Other (low).
- **Category**: catalogue product of a matched SKU, else SKU prefix (EL/AP/HM/BE), else description words; weighted by item value.
- **Confidence**: label certainty × how cleanly the value parsed; raised when items add up to the total, lowered when they don't or when currencies disagree. Missing values are empty with confidence 0.
- **Not handled**: scanned/photographed forms, values laid out in two columns side by side on one line, tables without any recognisable heading and without SKUs, non-2-decimal currencies (JPY).

## Decisions / deviations
- The PDF preview is streamed through the API (`GET /returns/:id/document`) instead of a presigned S3 URL: the browser never needs to reach S3 (its Compose hostname isn't reachable from the host), and the same sign-in and organisation checks apply. The response is `no-store` and sandboxed.
- Extraction fills only empty fields, so a retry never overwrites corrections; the extracted values are kept separately, so the UI shows "Edited" where a person changed something.
- A customer is linked automatically only when exactly one customer in the organisation has the extracted name; SKUs are linked to products of the same organisation.
- Temporary failures (S3/DB) retry 3 times with backoff while the return shows "queued"; unreadable PDFs fail at once with a message, and the agent can retry or type values in.
- Live updates (Socket.IO) come in Phase 4; until then the return page polls every 1.5 s while the form is being read, and the list every 10 s.
- Upload limits: PDF only (checked by content, `%PDF-` in the first 1 KB), 10 MB, one file.
