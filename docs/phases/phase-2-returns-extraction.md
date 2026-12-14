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
- [ ] Migrations
- [ ] Upload endpoint + validation + S3 put
- [ ] Queue + worker processor + status transitions
- [ ] Extraction engine modules + unit tests per module
- [ ] Fixture PDFs: the 3 samples + ≥ 12 own variants (labels, dates, £/€/codes, free-text reasons, missing values, multi-page, extra columns)
- [ ] Edit/link endpoints with RBAC
- [ ] Web upload + detail + edit UI
- [ ] Document what layouts the extractor copes with (for README Notes)

## Acceptance / tests
- sample-1/2/3 extract all fields correctly (golden-file tests)
- Non-PDF or > 10 MB → 400 with message
- Missing field → null value + confidence 0, return still created
- Failed extraction → `processing_status = failed`, visible in UI, retryable
- Warehouse cannot upload → 403

## Deliverables
Upload → extraction → edit flow end to end.
