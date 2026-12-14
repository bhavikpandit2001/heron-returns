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
- [ ] State machine + tests for every allowed / forbidden transition
- [ ] Timezone util (`daysSinceDelivery(deliveryDate, customerTz, now)`, `refundDueDate(receivedAt, orgTz, K)`) + edge-case tests (DST, date line, last allowed day)
- [ ] Rules CRUD + reorder + audit
- [ ] Evaluator + tests (AND/OR, each operator, disabled rules, ordering, no match)
- [ ] Approvals service + tests (self-approval, duplicates, N distinct, named users)
- [ ] Reassign endpoint
- [ ] Receive / inspect / restock / refund
- [ ] Seed: rules + returns in every state
- [ ] UI for all of the above

## Acceptance / tests
- Return submitted on day N (customer tz) accepted; day N+1 refused
- Rule "value > 100 AND category = Electronics → 2 admin approvals, High" matches correctly; next rule not evaluated
- Submitter approving → 403; same user twice → 409
- On hold → fix → resubmit re-evaluates rules (may pick different rule)
- Inspect 2 of 3 resellable → stock +2, movement type `restock`
- Warehouse sees returns only after approval

## Deliverables
Complete lifecycle, rules engine, warehouse flow.
