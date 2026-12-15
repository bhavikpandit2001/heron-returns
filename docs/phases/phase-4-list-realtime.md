# Phase 4 — Return List, Live Updates & Concurrency

**Goal:** a fast, filterable list that stays live across users and API containers, with safe concurrent editing.
**Depends on:** Phase 3
**Brief refs:** §9 Return list, §10 Live updates.

## Scope
- **List API:** filters (state[], approver, customer, reason[], date range on created/delivered), sort (created, value, delivery, due date), keyset/cursor pagination for scale + total count (approximate if expensive), overdue flag computed in SQL against org-tz "today"
- Composite indexes: `(org_id, state, created_at, id)`, `(org_id, customer_id)`, `(org_id, reason)`, `(org_id, refund_due_date)`, approvals `(approver_user_id, status)`
- Role row-filter applied (warehouse → approved+ only)
- **Realtime:** Socket.IO on API with Redis adapter; nginx websocket upgrade; auth from session cookie on handshake
  - Rooms: `org:{id}:returns`, `return:{id}`, `product:{id}`, `org:{id}:products`
  - Room join checks permission + row visibility
  - Domain events published after DB commit (`return.updated`, `stock.changed`) → emit to rooms
- **Presence:** on join `return:{id}`, Redis set with TTL heartbeat; broadcast viewer list (name, avatar initials)
- **Optimistic concurrency:** every write to a return sends `version`; `UPDATE ... WHERE id=? AND version=?`; 0 rows → 409 `{ code: 'STALE_VERSION' }`
- Web: list page with filter bar, URL-synced filters (RTK slice ↔ query string), table with overdue badge, pagination; RTK Query cache patched from socket events; presence avatars on detail; conflict banner "Someone else changed this return — Reload"

## Tasks
- [x] List endpoint + indexes + tests
- [x] Socket.IO server + Redis adapter + auth handshake
- [x] Event bus (post-commit hooks) + emitters
- [x] Presence service
- [x] Version check on all return mutations + tests
- [x] Web list, filters, live patching, presence, conflict UI

## Acceptance / tests
- Event emitted via api1 is received by a client connected to api2
- Two users editing → second save gets 409, UI offers reload, no data lost
- Warehouse socket cannot join a `requested` return room
- List with filters returns in < 300 ms on 200k rows (checked in Phase 7)

## Deliverables
Production-feeling list + live collaboration.

## Status (2026-12-14) — ✅ Done
- Tests against native MySQL 8.4 + Memurai + SeaweedFS: **API 229 passed, 0 failed** (17 Phase 4 integration tests, 1 new date test, all earlier phases); web 9 passed. Lint, typecheck, Prettier and builds clean. The index migration rolls back and reapplies cleanly, twice in a row.
- Acceptance: an event caused by a request to one API instance reaches a socket connected to a second instance (two servers sharing Redis, in the test). A stale save gets 409 and nothing is announced; the page offers Reload and keeps the unsaved edits until then. A Warehouse socket can't join a Requested return and gets no events for it. The 200k-row timing is checked in Phase 7.
- Checked in the browser: filters and sorting from the address bar; "Alex is here too" appears and goes when they leave; another person's save refreshes an untouched return page; with unsaved edits the orange banner appears instead and Reload shows their version; your own save shows no banner; a return uploaded by someone else appears in the open list and fills in when the worker finishes reading it.

## How it works
- **List** (`returns.repo.ts` → `listReturnsQuery`): state and reason take several values (`state=received,inspected`); also priority, customer, approver (asked to approve or decided), "waiting for my approval", overdue, upload dates (calendar days in the viewer's timezone, turned into UTC ranges) and delivery dates. Sort by upload date, value, delivery date or refund due date, either direction, empty values last, id as tie-breaker so pages never repeat or skip rows. Overdue is decided in SQL against today's date in the organisation's timezone, so it filters and pages correctly. The Warehouse row filter wraps everything.
- **Indexes**: every one starts with `org_id`: (reason, created_at), delivery_date, total_minor, refund_due_date, (priority, created_at), and approvals (org_id, user_id). (org_id, state, created_at) and (org_id, created_at) existed already.
- **Live updates**: Socket.IO on each API container, websocket only (no sticky sessions), with the Redis adapter so an emit on one container reaches clients of all of them. The worker publishes through the Redis emitter. The handshake signs in with the same session cookie and refuses other origins. Rooms: `org:{id}` (stock), `org:{id}:staff` (every return change), `org:{id}:warehouse` (only returns approved or later), `return:{id}` (presence).
- **Events are sent after commit**, never for a change that rolled back. Every audited change to a return sends `return.changed {id, state, version, by}` (hooked into the audit writer, so nothing can forget); reading-status changes send it explicitly. Stock movements send `stock.changed`, product edits `product.changed`. Events carry ids, not data: clients refetch, so the API's visibility rules decide what each person sees.
- **Presence**: a Redis hash per return (socket → user, last seen). Sockets refresh it every 20 s; entries older than 60 s (a container that died) are ignored and removed. One entry per person however many tabs they have.
- **Web**: filters live in the address bar (shareable, back button works). The list refetches on events and polls every 15 s only while the socket is down; a reconnect refreshes everything once. An open return refreshes on someone else's change unless it has unsaved edits; then an orange banner offers Reload instead. A refused save (409) shows the same banner.

## Decisions / deviations
- The version check was already on every return change (Phases 2–3); its code is `VERSION_CONFLICT`, not `STALE_VERSION`.
- Page numbers with offset paging (and an exact total) rather than keyset cursors: the list shows page numbers, and with the sort indexes and the id tie-breaker paging is stable. Whether it stays under 300 ms at 200k rows is measured in Phase 7; keyset would be the fallback.
- Filters are kept in the address bar rather than in a Redux slice: the address is the one place they need to be, and it makes views shareable.
- Rooms are per organisation and role instead of per product: events carry only ids, so per-product rooms would add joins without hiding anything.
- The approvals index is (org_id, user_id): approvals are rows per decision, without a status column.
- Live events from a nested transaction (savepoint) would go out when the savepoint is released, not when the outer transaction commits; nothing nests transactions today.
- The list gained Delivered and Refund due columns (both sortable). Less-used filters sit behind "More filters", which opens by itself when one is set.
