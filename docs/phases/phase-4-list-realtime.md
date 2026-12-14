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
- [ ] List endpoint + indexes + tests
- [ ] Socket.IO server + Redis adapter + auth handshake
- [ ] Event bus (post-commit hooks) + emitters
- [ ] Presence service
- [ ] Version check on all return mutations + tests
- [ ] Web list, filters, live patching, presence, conflict UI

## Acceptance / tests
- Event emitted via api1 is received by a client connected to api2
- Two users editing → second save gets 409, UI offers reload, no data lost
- Warehouse socket cannot join a `requested` return room
- List with filters returns in < 300 ms on 200k rows (checked in Phase 7)

## Deliverables
Production-feeling list + live collaboration.
