# Walkthrough: test every flow from an empty organisation

A start-to-finish run through Heron Returns as **Admin**, **Agent** and **Warehouse**, in
Northwind Retail (London, GBP). You set up the organisation yourself (settings, products,
rules; or add the demo customers, products and rules with one command each), then take eight return forms through every path of
the workflow.

For checks of single features, see [manual-test-plan.md](manual-test-plan.md).

## 0. Get ready

Services running (native setup): MySQL :3307, Memurai, SeaweedFS :8333, Mailpit (emails),
the API (`npm run dev -w @heron/api`), the **worker** (`npm run dev:worker -w @heron/api`,
which reads forms, sends emails and writes exports) and the web app
(`npm run dev -w @heron/web`).

1. Clear the data, keeping the organisations and users:
   ```powershell
   npm run db:clear-data -w @heron/api
   ```
   (`npm run db:reset -w @heron/api` brings back the full demo data later.)
2. Write the return forms for this walkthrough (delivery dates are counted back from today):
   ```powershell
   npm run forms:walkthrough -w @heron/api
   ```
   They're written to `apps/api/test/fixtures/walkthrough/`.
   Add the customers (section 2) before uploading: a form is linked to a customer by name
   when it's read, so a form read earlier needs its customer chosen by hand.
3. Open <http://localhost:5173>. Every account's password is `heron-demo-2026`.
4. Use **one browser profile per person** (or a normal and a private window). Signing in to
   another account in a second tab of the same browser signs the first tab in as that account
   too (one session per browser).

| Who | Sign-in | Role |
|---|---|---|
| Priya Shah | `admin@northwind.test` | Admin |
| Jordan Reyes | `admin2@northwind.test` | Admin |
| Alex Lee | `agent@northwind.test` | Agent |
| Sam Patel | `agent2@northwind.test` | Agent |
| Kim Walsh | `warehouse@northwind.test` | Warehouse |

Emails arrive in Mailpit at <http://localhost:8025>.

## How a return moves

```
Requested ──submit──▶ (rules checked) ──▶ Approved ──receive──▶ Received ──inspect──▶ Inspected ──refund──▶ Refunded
                          │   ▲
                          │   └──── submit again ◀── On hold
                          ├──▶ Pending approval ──approve (enough)──▶ Approved
                          │          ├──hold──▶ On hold
                          │          └──reject──▶ Rejected
                          └──▶ Rejected (a rule rejects it)
```

| Step | Who can do it | Button |
|---|---|---|
| Upload a form, correct the values | Agent, Admin | Upload area on Returns; fields on the return page |
| Submit / submit again | Agent, Admin | **Submit for approval** / **Submit again** |
| Approve, hold, reject | Only the return's approvers (never the person who submitted it) | **Approve**, **Put on hold**, **Reject** |
| Reassign approvers | Admin | **Reassign approvers** |
| Receive the parcel | Warehouse | **Mark parcel received** |
| Inspect items | Warehouse | **Record inspection** |
| Refund | Admin | **Record refund** |

Warehouse users see a return only from the moment it is approved.

## 1. Admin: set up the organisation (`admin@northwind.test`)

**Settings** (menu: Settings)

1. Check: timezone Europe/London, currency GBP, return window **N = 30**, refund deadline **K = 14**.
2. Try N = 0: field error, nothing saved. Put it back to 30.

**Products** (menu: Products & stock → **+ Add product**): add these four. Or run
`npm run seed:products -w @heron/api`, which adds 10 demo products (these four among them)
with their own opening stock; the steps below only check that stock goes up or down.

| SKU | Name | Category | Opening stock |
|---|---|---|---|
| AP-1408 | Merino crew jumper | Apparel | 8 |
| HM-3310 | Glass serving bowl | Home | 10 |
| EL-4410 | Bluetooth speaker | Electronics | 5 |
| BE-0340 | Mineral sunscreen SPF50 | Beauty | 1 |

Expected: each shows its stock; opening a product shows a movement history.

**Approval rules** (menu: Approval rules → **Add rule**), in this order. Or run
`npm run seed:rules -w @heron/api`, which adds these three plus a fourth, "Very high value
(paused)" (over £500 → Priya, Urgent), switched off. It adds rules only to an organisation that
has none, because the order of rules decides.

| # | Name | Conditions | Outcome |
|---|---|---|---|
| 1 | High-value electronics | All of: Total value is greater than 150; Product category equals Electronics | Require approval: 2 approvals, from **all Admins**, priority High |
| 2 | Late change of mind | All of: Reason equals Changed mind; Days since delivery is greater than 14 | Reject automatically: "Change-of-mind returns are accepted for 14 days after delivery." |
| 3 | Damaged or wrong item | Reason is one of Damaged, Wrong item | Require approval: 1 approval, from **all Agents**, priority Normal |

The first rule that matches decides. If none match, the return is approved automatically at
Normal priority.

## 2. Customers

Add the demo customers (8 per organisation, in 7 timezones; nothing else is added):

```powershell
npm run seed:customers -w @heron/api
```

The walkthrough forms use Taylor Brooks (Europe/London), Chris Adeyemi (Europe/London) and
Mei Tanaka (Asia/Tokyo, no address). Jordan Blake is deliberately not a customer: that's form 08.

Checks as **Alex** (`agent@northwind.test`), menu Customers:

1. **+ Add customer** with an address, e.g. a test customer of your own. After saving, the
   address is hidden from Agents (the list shows "🔒 Saved, hidden").
2. **Edit** a customer and enter a new address: allowed, but it still isn't shown back.
3. Sign in as Priya: **View for collection** shows the address.

## 3. The return forms

Upload each form as **Alex** (Returns → drop the PDF on the upload area, or click it). After
a moment the worker has read it: the values appear, each with a confidence mark, and the
customer and items are linked by name and SKU. Then click **Submit for approval**.

### Form 01: approved automatically, then the full warehouse path

`01-auto-approved.pdf`: Taylor Brooks, jumper ×1, £68.00, "Not as described".

1. **Alex**: upload, check the values, **Submit for approval**.
   Expected: no rule matches → **Approved**, priority Normal, "No rule matched, so the return
   was approved automatically."
2. **Kim** (warehouse): the return is now in Kim's list. Open it, **Mark parcel received**.
   Expected: **Received**; a refund due date 14 days from today is shown.
3. **Kim**: **Record inspection**: 1 resellable.
   Expected: **Inspected**; Products & stock → AP-1408 has 1 more in stock (a "restock" movement).
4. **Priya**: **Record refund**, reference e.g. `RF-1001`.
   Expected: **Refunded**. History shows every step with who and when.

### Form 02: one Agent approval

`02-one-agent-approval.pdf`: Chris Adeyemi, 2 bowls, £84.00, "Damaged".

1. **Alex** submits. Expected: rule 3 → **Pending approval**, 0 of 1 approvals. Approvers: Sam
   (Alex submitted it, so not Alex). Mailpit: Sam gets "Approval needed".
2. **Alex** opens it: no Approve button (can't approve your own submission).
3. **Sam** (`agent2@`): Returns → **Waiting for my approval** tab shows it. **Approve**.
   Expected: **Approved**.
4. **Kim**: **Mark parcel received**, then **Record inspection** with 1 of 2 resellable.
   Expected: HM-3310 stock goes up by 1, not 2.
5. **Priya**: **Record refund**.

### Form 03: two Admin approvals, on hold, submit again

`03-two-admin-approvals.pdf`: Mei Tanaka, 2 speakers, £179.98, "Damaged".

1. **Alex** submits. Expected: rule 1 (it's first, and over £150 of electronics) →
   **Pending approval**, priority High, 0 of 2; approvers Priya and Jordan. Both get an email.
2. **Priya**: **Put on hold**, comment "Ask for a photo of the damage".
   Expected: **On hold**; Alex gets an "On hold" email with the comment.
3. **Alex**: edit something (e.g. customer notes), **Submit again**.
   Expected: rules checked again → **Pending approval**, 0 of 2.
4. **Priya**: **Approve** → 1 of 2. **Jordan** (`admin2@`): **Approve** → **Approved**.
5. Optional, before step 4: **Priya** uses **Reassign approvers** to swap Jordan for Sam;
   only Sam gets a new "Approval needed" email.
6. **Kim**: receive and inspect (e.g. 0 resellable: EL-4410's stock doesn't change). **Priya**: refund.

### Form 04: rejected by a rule

`04-rejected-by-rule.pdf`: Taylor Brooks, delivered 20 days ago, "Changed my mind".

1. **Alex** submits. Expected: rule 2 → **Rejected** at once, with the rule's reason.
   Alex gets a "Rejected" email.

### Form 05: outside the return window

`05-outside-return-window.pdf`: Chris Adeyemi, delivered 40 days ago.

1. **Alex** submits. Expected: refused with "The return window has closed…", naming the last
   allowed day (delivery + 30, in Chris's timezone). It stays **Requested**.
2. Optional: **Priya** sets N = 60 in Settings; Alex submits again and it goes through.
   Set N back to 30.

### Form 06: rejected by an approver

`06-rejected-by-approver.pdf`: Mei Tanaka, 1 bowl, "Wrong item sent".

1. **Alex** submits → rule 3 → **Pending approval**, approver Sam.
2. **Sam**: **Reject** with a reason. Expected: **Rejected**; Alex gets the reason by email.

### Form 07: a file that can't be read

`07-damaged-file.pdf`: a form cut short.

1. **Alex** uploads it. Expected: "The form couldn't be read" with the reason, and
   **Try reading again** (which fails again for this file).
2. **Alex** types the values in instead (order number, customer Taylor Brooks, delivery date,
   reason, category, total, one item linked to a product), then submits. It's checked like
   any other return.

### Form 08: a customer who isn't on the list yet

`08-new-customer.pdf`: Jordan Blake, 2 × sunscreen, "Other".

1. **Alex** uploads it. Expected: the name is read but no customer is linked.
2. **Submit for approval** right away. Expected: "Before submitting, link a customer".
3. **Alex**: Customers → **+ Add customer** Jordan Blake (any timezone); back on the return,
   choose him in **Linked customer**, save, then submit. Expected: no rule matches → **Approved**.
4. **Kim**: receive, inspect with 2 resellable. BE-0340's stock goes up by 2.

## 4. Warehouse: stock (`warehouse@northwind.test`)

1. Products & stock → BE-0340 → **Adjust stock**: subtract all of its stock (e.g. −3), reason "Stock count".
   Expected: stock 0, "Out of stock"; every Admin gets an "Out of stock" email.
2. Try −1 more. Expected: refused (stock can't go below 0).
3. Kim can't add or edit products, and sees no Requested or Pending returns.

## 5. Admin: oversight (`admin@northwind.test`)

1. **Returns**: filters (state, reason, "Waiting for my approval", priority, dates), sort by
   value or refund due date, and the URL keeps the filters.
2. **Export CSV** with a filter on → **My exports**: Ready in seconds → **Download**; the file
   has the same rows and order as the list.
3. **Reports**: this month's returns by reason (with the value), units inspected (resellable
   vs not, by category), average days approval → refund. "Overdue for refund now" is empty:
   see below.
4. **Audit history**: everything above with who did it. Filter by What = Approval rules, or by
   one person; each entry shows before → after.
5. **Users**: deactivate Sam while Sam is signed in: Sam's next click goes to sign-in.
6. **API keys** and **Webhooks**: see sections 16–17 of the manual test plan.

## 6. Live updates (two browsers)

Keep the Returns list open as Priya in one browser and act as Alex or Kim in the other: the
list and the open return update by themselves, and an open return shows who else is viewing it.
If you're editing a return when someone else changes it, a banner offers to reload instead of
overwriting your edits.

## Overdue refunds

A return becomes **overdue** when today (in the organisation's timezone) is after its refund
due date: received date + K days. It can't be shown on the same day. To see one, set K = 1,
receive a parcel, and look two days later (Returns → **Refund overdue**, and Reports →
"Overdue for refund now"). The demo data from `npm run db:reset -w @heron/api` includes one.
