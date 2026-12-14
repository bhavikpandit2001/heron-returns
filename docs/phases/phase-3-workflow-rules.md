# Phase 3 — Workflow, Approval Rules & Warehouse

**Goal:** a return travels the full lifecycle, driven by admin-configured rules, with correct timezone maths and stock restock.
**Depends on:** Phase 2
**Brief refs:** §5 Workflow, §6 Approval rules, §7 Stock (restock), §8 Return window & refund deadline.

## Scope
- **State machine** (`returns/state-machine.ts`): allowed transitions + role per transition; every transition writes `return_events` (from, to, actor, comment) and bumps `version`
  - `requested → pending_approval | approved | rejected` (on submit, via rules)
  - `pending_approval → approved | on_hold | rejected`
  - `on_hold → pending_approval | approved | rejected` (resubmit re-runs rules)
  - `approved → received → inspected → refunded`
- **Submit validation:** customer linked, all items linked to products, delivery date present; return window check in **customer tz** (`today_customer <= delivery + N`) → clear refusal
- **Rules:** migrations `approval_rules` (position, enabled, combinator AND/OR, outcome_type, approvals_required 1–3, approver_group: all_agents/all_admins/named_users, priority, reject_reason) + `approval_rule_conditions` (field: total_value/reason/category/days_since_delivery; op: eq/neq/gt/lt/in; value JSON) + `approval_rule_users`
- **Evaluator** (pure function, fully unit-tested): ordered, enabled only, first match wins; no match → approved, Normal. Store `decided_by_rule_id` + snapshot of rule on the return
- **Approvals:** `approval_requests` (return, required N, group, priority) + `approvals` (user, decision, comment). Rules: submitter cannot approve; one vote per user; N distinct approvals → approved; any reject → rejected (reason required); hold → on_hold (comment required)
- **Reassign** (admin): move pending approval request to a different user(s)
- **Warehouse:** receive (sets `received_at`, `refund_due_date` = received date in **org tz** + K); inspect (per item resellable qty ≤ qty) → restock movements in same transaction
- **Refund:** admin records refund reference → `refunded`; overdue = org-tz today > refund_due_date and not refunded
- Web: submit button + window error, rules list (drag reorder, enable toggle) + rule builder form, approvals queue ("My approvals"), approve / hold / reject dialogs, reassign dialog, warehouse receive/inspect screens, refund dialog, history timeline

## Tasks
- [x] State machine + tests for every allowed / forbidden transition
- [x] Timezone util (`daysSinceDelivery(deliveryDate, customerTz, now)`, `refundDueDate(receivedAt, orgTz, K)`) + edge-case tests (DST, date line, last allowed day)
- [x] Rules CRUD + reorder + audit
- [x] Evaluator + tests (AND/OR, each operator, disabled rules, ordering, no match)
- [x] Approvals service + tests (self-approval, duplicates, N distinct, named users)
- [x] Reassign endpoint
- [x] Receive / inspect / restock / refund
- [x] Seed: rules + returns in every state
- [x] UI for all of the above

## Acceptance / tests
- Return submitted on day N (customer tz) accepted; day N+1 refused
- Rule "value > 100 AND category = Electronics → 2 admin approvals, High" matches correctly; next rule not evaluated
- Submitter approving → 403; same user twice → 409
- On hold → fix → resubmit re-evaluates rules (may pick different rule)
- Inspect 2 of 3 resellable → stock +2, movement type `restock`
- Warehouse sees returns only after approval

## Deliverables
Complete lifecycle, rules engine, warehouse flow.

## Status (2026-12-14) — ✅ Done
- Tests against native MySQL 8.4 + Memurai + SeaweedFS: **API 211 passed, 0 failed** (35 date and rule unit tests, 21 Phase 3 integration tests, 1 seed-PDF test, all earlier phases); web 9 passed. Lint, typecheck, Prettier and builds clean. The new migration rolls back and reapplies cleanly.
- Checked in the browser: rules page (list, sentence descriptions, editor); return #10 approved by the second admin (2 of 2) → received by Warehouse (refund due date shown) → inspected 1 of 2 resellable (stock 12 → 13) → refunded by an admin, with every step in the history; an Agent's submit picked the "Damaged or wrong item" rule and left only the other Agent as approver.

## How it works
- **State changes** live in `modules/workflow/workflow.service.ts`. Each one runs in a transaction that locks the return row (`SELECT … FOR UPDATE`), checks the version the client saw (409 `VERSION_CONFLICT`) and the current state (409 `INVALID_STATE`), then writes the change and an audit entry. Two people acting at once on two API containers are handled one after the other.
- **Submit** requires a linked customer, delivery date, reason, category, total and at least one item, each linked to a product with a quantity. Then the return window: the delivery date is day 0 and the last allowed day is delivery + N, judged by today's date in the **customer's** timezone; a delivery date in the future is refused too. Then the rules.
- **Rules** (`rulesEngine.ts`, pure): enabled rules in the admin's order, first match wins, AND/OR over conditions; a rule with no conditions matches everything. Conditions on a value the return doesn't have never match. Money conditions compare minor units in the return's currency.
- **Approvers** are fixed at submission: the rule's group (all Agents, all Admins, or named Agents/Admins) minus the submitter. Each person decides once per submission; N different approvals approve it, one hold or reject decides it. If too few people are left to reach N, the return shows "an Admin needs to reassign it". Reassigning replaces the remaining approvers; approvals already given still count.
- **Receive** sets the refund due date: the date of receipt in the **organisation's** timezone + K. **Overdue** = received or inspected, not refunded, and the organisation's date is after the due date (computed when read, so it needs no job).
- **Inspect** takes the resellable units of every item (0 to the returned quantity) and puts them back into stock as `restock` movements in the same transaction.
- **History**: the return's audit entries, shown to anyone who can see the return.

## Decisions / deviations
- Conditions are stored as JSON on the rule row instead of a separate conditions table: a rule is always read and written whole, and the shared Zod schema validates every condition (operators allowed per field, value types, 1–3 approvals, at least N named approvers).
- No separate `return_events` table: the audit log already records every change with its actor, so the return's history reads from it.
- The rule that decided is stored on the return as a snapshot (name, conditions, outcome). Editing or deleting the rule later doesn't change what the return shows; a deleted rule's link becomes null.
- Rules are reordered with up/down buttons rather than drag and drop: same result, works with a keyboard.
- Approvers are a snapshot at submission (not "whoever is an Agent now"), so the list and "Waiting for my approval" stay stable and reassignment is a simple replace. A person added later can be added by reassigning.
- Refunds are recorded for Inspected returns only, as the brief's API section describes.
- The seed drives each demo return through the real workflow service as the demo users (and the real extractor on a generated PDF), then moves the timestamps back. A second admin was added to each organisation so two-admin rules can complete.
- `npm run db:reset -w @heron/api` (development only) rebuilds and re-seeds the database.
- Emails and webhooks for these events come in Phase 5; the service has a marked place for them.
