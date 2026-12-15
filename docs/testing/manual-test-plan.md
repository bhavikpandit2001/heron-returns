# Manual test plan

Hands-on checks with the seeded demo data. To test every flow from an empty organisation
instead, follow [walkthrough.md](walkthrough.md). Add a section when each phase lands, and
re-run the earlier sections before marking a phase ✅ (quick regression).

| Phase | Sections |
|---|---|
| 0 Foundations | 11 |
| 1 Core domain | 1–5, 10 |
| 2 Returns & extraction | 6–9, 10 |
| 3 Workflow & rules | 12, 13 |
| 4 List & live updates | 14, 15 |
| 5 Integrations | 16, 17, 18 |
| 6 Admin features | 19, 20, 21, 22 |
| 7 Scale & submission | 23 |

## Before you start

- Running: MySQL (`infra/dev-windows/start-mysql.ps1`, port 3307), SeaweedFS
  (`infra/dev-windows/start-seaweedfs.ps1`, port 8333), Memurai (Windows service, 6379),
  the API (`npm run dev -w @heron/api`, 3100), the worker (`npm run dev:worker -w @heron/api`)
  and the web app (`npm run dev -w @heron/web`, 5173). For emails (section 18), Mailpit
  (`.local\mailpit\mailpit.exe`, SMTP 1025, inbox <http://localhost:8025>).
- Open <http://localhost:5173>. Every demo account uses the password `heron-demo-2026`
  (accounts are listed in the README, "Seed data").
- Generate the test forms (written to `apps/api/test/fixtures/pdfs/`, git-ignored):
  ```powershell
  npm run fixtures -w @heron/api
  ```
- Sample forms from the brief: `../samples/sample-1.pdf`, `sample-2.pdf`, `sample-3.pdf`.

## 1. Sign-in and sessions

| # | Steps | Expected |
|---|---|---|
| 1.1 | Sign in as `agent@northwind.test` | Returns page; header shows "Alex Lee · Agent"; menu shows Returns, Customers, Products & stock |
| 1.2 | Sign in with a wrong password | "Incorrect email or password" |
| 1.3 | Sign in as `nobody@northwind.test` | The same message as 1.2 (doesn't reveal which emails exist) |
| 1.4 | Enter a wrong password 11 times in a row for one email | "Too many sign-in attempts. Try again later." (10 attempts per 15 minutes) |
| 1.5 | Sign out, then open <http://localhost:5173/customers> | Sent to sign-in; after signing in, you land back on Customers |
| 1.6 | As the admin, deactivate `agent2@northwind.test` while they're signed in in another browser | Their next click sends them to the sign-in page |
| 1.7 | Signed in as the admin, open a return in tab A. In tab B (same browser) sign out, then sign in as `agent@` | Tab A goes to sign-in, then back to the return as Alex (Agent menu, no Reassign) with "Account changed in another tab"; it never acts as the admin with Alex's session |

## 2. What each role can do

| # | Account | Expected |
|---|---|---|
| 2.1 | `admin@northwind.test` | Approval rules and Users appear in the menu; can add products and view addresses |
| 2.2 | `warehouse@northwind.test` | Only Returns and Products & stock; no upload box; can adjust stock |
| 2.3 | Agent types <http://localhost:5173/users> in the address bar | "You don't have access to this page" |
| 2.4 | Warehouse opens <http://localhost:5173/customers> | "You don't have access to this page" |

## 3. Organisations are kept apart

| # | Steps | Expected |
|---|---|---|
| 3.1 | Sign in as `admin@bluepeak.test` | Header says "Bluepeak Outdoor"; Bluepeak's own customers and products |
| 3.2 | As Northwind, open any return and copy its address (e.g. `/returns/8`). Sign in as Bluepeak and open it | "Return not found" |
| 3.3 | As Bluepeak, open a Northwind product's URL (e.g. `/products/11`) | "Product not found" |

## 4. Customers and the hidden address

| # | Steps | Expected |
|---|---|---|
| 4.1 | Agent opens Customers | 8 customers; addresses show "🔒 Saved, hidden" (Mei Tanaka: "Not set") |
| 4.2 | Agent adds a customer with an address | Saved; shows "🔒 Saved, hidden" straight away |
| 4.3 | Agent edits Mei Tanaka, ticks "Add a delivery address" | Saved; now hidden from them |
| 4.4 | Admin clicks "View for collection" | Address shown; the view is recorded in the audit log (`address_viewed`) |
| 4.5 | Add a customer with an email already used (e.g. `taylor.brooks@example.co.uk`) | "A customer with this email already exists" |
| 4.6 | Add a customer with no timezone, or a 3-letter country code | Error under that field |

## 5. Products and stock

| # | Steps | Expected |
|---|---|---|
| 5.1 | Products & stock, filter "Home" | HM-3310 ("0 · Out of stock") and HM-3312 |
| 5.2 | Warehouse opens EL-4410, enters −3, reason "Stock count" | Stock 12 → 9; new history row with their name |
| 5.3 | On HM-3310 (stock 0), enter −1 | "Can't remove 1 units of HM-3310: only 0 in stock."; stock unchanged |
| 5.4 | Adjust with an empty reason | "Give a reason" |
| 5.5 | Admin adds a product with SKU `EL-4410` | "A product with this SKU already exists" |
| 5.6 | Admin adds `XX-0001` with opening stock 5 | Shows 5, with an "Opening stock" history row |

## 6. Upload and reading (as `agent@northwind.test`)

| # | File | Check |
|---|---|---|
| 6.1 | `sample-1.pdf` | HR-501266 · Taylor Brooks (linked) · 22 Nov 2026 · Damaged · Home · GBP 77.00 · 2 items linked to products · all badges green |
| 6.2 | `sample-2.pdf` | 77-30112 · Rosa Lindqvist · 26 Nov 2026 · Changed mind · Apparel · £68.00 · AP-1408 linked |
| 6.3 | `sample-3.pdf` | HR-502981 · Chris Adeyemi · Wrong item · Electronics · 54.99 · the long note in full |
| 6.4 | A `.png`, or a text file renamed `.pdf` | "Only PDF files can be uploaded." |
| 6.5 | A PDF over 10 MB | "The file is larger than 10 MB." |
| 6.6 | Drag a file onto the drop area | Box highlights; you're taken to the new return |

## 7. Form variants (`apps/api/test/fixtures/pdfs/`)

| File | What to check |
|---|---|
| `brief-example.pdf` | HR-558120 · Jamie Rivera · GBP 108.99 · 2 items (EL-4410, AC-0091) |
| `synonyms-and-own-words.pdf` | "Stopped working…" read as **Damaged**, **amber** reason badge |
| `us-dates-and-dollars.pdf` | Northwind reads `10/02/2026` day-first → 10 Feb, **amber** date badge (ambiguous) |
| `euro-comma-decimals.pdf` | €1,249.00 · delivered 3 Nov 2026 |
| `missing-values.pdf` | Delivered on, Reason, Total empty with **red "Not found"** badges; return still created |
| `multi-page-table.pdf` | 3 items across two pages · £95.00 |
| `extra-columns.pdf` | Colour "Navy" ignored · unit price £68.00 (not the £136.00 line total) |
| `values-below-labels.pdf` | Every value found although each sits on the line below its label |
| `free-text-not-as-described.pdf` | **Not as described** (amber); notes joined from two lines |
| `no-table-heading.pdf` | Items found without a heading; item badges amber or green |
| `uppercase-and-ordinals.pdf` | "1st October 2026"; description "Mineral sunscreen SPF50, 100ml" |
| `thousands-and-us-long-date.pdf` | 1,249.00 (not 1.249) |
| `total-mismatch.pdf` | Total badge amber/red; "Items add up to £84.00 · form total is £42.00" |
| `unknown-skus-by-description.pdf` | Category Apparel from "boots", lower confidence |
| `line-total-only.pdf` | Unit price worked out as 9.50 (28.50 ÷ 3) |

## 8. Correcting values

| # | Steps | Expected |
|---|---|---|
| 8.1 | Change the reason, Save details | "Return saved"; badge becomes **Edited**; "On the form: …" still shown |
| 8.2 | Type `abc` as the total | "Use an amount like 77.00" |
| 8.3 | Link a different customer via search | Saved; the list shows the new customer |
| 8.4 | Items: add a row, type SKU `BE-0102` (product links itself), remove a row, Save items | Saved; "Items add up to" updates as you type |
| 8.5 | Same return in two tabs: save in tab 1, then a different change in tab 2 | Tab 2: "Someone else changed this return. Reload…" |
| 8.6 | Click "Open" above the PDF preview | PDF opens in a new tab |

## 9. When reading fails

| # | Steps | Expected |
|---|---|---|
| 9.1 | Stop the worker (Ctrl+C), upload a file | Return stays "Queued" |
| 9.2 | Start the worker again | Within seconds the return changes to "Read" on its own |
| 9.3 | Upload a text file starting with `%PDF-1.7`, saved as `.pdf` | "Reading failed" with a message and **Try reading again**; values can be typed in by hand |

## 10. Things that should be stopped

- Warehouse: no upload box; returns appear only once approved (see 12.10).
- Agent on Products: no "Add product" button, no "Adjust stock" form.
- Admin on Users: can't change their own role or deactivate themselves (greyed out).

## 11. Health and data checks

- <http://localhost:5173/status>: API, MySQL, Redis and S3 all **Live**.
- Audit log (until Phase 6 adds a screen):
  ```powershell
  & 'C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe' -h127.0.0.1 -P3307 -uheron -pheron heron -e "SELECT entity_type, entity_id, action, created_at FROM audit_log ORDER BY id DESC LIMIT 15"
  ```
- Start over with fresh demo data (development only: drops and rebuilds every table, then
  seeds):
  ```powershell
  npm run db:reset -w @heron/api
  ```
  Sign in again afterwards.

## 12. Workflow (seeded Northwind returns; find them by order number)

Start from fresh data (`npm run db:reset -w @heron/api`). The rules are: 1 High-value
electronics (over £150 and Electronics → 2 Admin approvals, High), 2 Late change of mind
(rejects after 14 days), 3 Damaged or wrong item (1 Agent approval), 4 Very high value (off).

| # | Who / steps | Expected |
|---|---|---|
| 12.1 | `agent@` → Returns → **Waiting for my approval** | NW-600095 (submitted by Sam Patel) |
| 12.2 | `agent@` opens NW-600095 → **Approve** | Approved; green "The customer can now send the parcel"; history shows "Approved (1 of 1) · fully approved" |
| 12.3 | `agent2@` opens NW-600087 | Approval card: rule "High-value electronics", High priority, 1 of 2, Priya approved with a comment; no Approve button (Admins only) |
| 12.4 | `admin2@` (Jordan Reyes) opens NW-600087 → **Approve** | 2 of 2 → Approved |
| 12.5 | `agent@` opens NW-600112 → **Submit for approval** | Pending approval, rule "Damaged or wrong item", approver Sam Patel only; "You submitted this return, so someone else has to approve it" |
| 12.6 | `agent2@` opens NW-600112 → **Put on hold** with an empty comment, then with "Need a photo" | Empty: "Required". Then On hold, with the comment shown |
| 12.7 | `agent@` opens NW-600112, changes the notes, **Save details** → **Submit again** | Pending approval again, "Submission 2"; Sam can decide again |
| 12.8 | `admin@` opens NW-600118, sets Delivered on to 40 days ago, **Save details** → **Submit for approval** | Red line "The return window closed on …"; submitting refuses: "The return window has closed. The order was delivered on …, and returns were accepted until … (30 days, in the customer's timezone)." |
| 12.9 | Same return: set Delivered on to 3 days ago and Total value to 200.00, save, submit | Rule "High-value electronics"; only Jordan Reyes as approver (Priya submitted it) and the orange "Not enough approvers… an Admin needs to reassign it" |
| 12.10 | `admin@` → **Approve** on it | Not offered. (Through the API: 403 "You submitted this return…") |
| 12.11 | `admin@` → **Reassign approvers** → only Sam Patel | "needs 2 more approvals… Choose at least 2" |
| 12.12 | Reassign to Sam Patel and Jordan Reyes; both approve | Approved after the second |
| 12.13 | NW-600052 | Rejected automatically: "Change-of-mind returns are accepted for 14 days after delivery." No actions |
| 12.14 | `warehouse@` → Returns | Only Approved, Received, Inspected and Refunded returns; no Requested, Pending, On hold or Rejected |
| 12.15 | `warehouse@` opens NW-600071 → **Mark parcel received** | Received; "refund is due by" today + 14 days |
| 12.16 | → **Record inspection**: Glass side plates, 5 of 6 resellable | Inspected; Products → HM-3312 stock +5 with a Restock row "Return #… inspected" |
| 12.17 | Try 7 of 6 in the dialog | The box won't go above 6 (the API also refuses: "only 6 units were returned") |
| 12.18 | Returns list | NW-600011 shows **Overdue**; its page says "Refund overdue … was due by …" |
| 12.19 | `agent@` opens NW-600025 (Inspected) | No **Record refund** button (Admins only) |
| 12.20 | `admin@` opens NW-600025 → **Record refund** with an empty reference, then `RF-1` | Empty: "Required". Then Refunded, reference shown; no more actions |
| 12.21 | Open the same pending return in two tabs as different approvers; approve in tab 1, then act in tab 2 | Tab 2: "Someone else changed this return. Reload to see their changes." |

## 13. Approval rules (`admin@northwind.test` → Approval rules)

| # | Steps | Expected |
|---|---|---|
| 13.1 | `agent@` types <http://localhost:5173/rules> | No access; the menu doesn't show Approval rules |
| 13.2 | The list | 4 rules in order, each as a sentence ("If total value is greater than £150.00 and …" → "2 approvals from all Admins · High priority"); rule 4 greyed with "Off" |
| 13.3 | **Add rule** "Beauty check": Product category equals Beauty → 1 approval from all Admins, Low | Appears last, as rule 5 |
| 13.4 | Move it to the top with ▲, reload | Still first |
| 13.5 | Edit it: Total value is greater than `abc` | "Condition …: enter an amount like 150.00" |
| 13.6 | Edit it: From named people, 2 approvals, choose one person | "Choose at least 2 people…" |
| 13.7 | Switch it off | Greyed with "Off"; submissions skip it |
| 13.8 | Delete it → confirm | Gone. Returns it decided still name it on their approval card |
| 13.9 | `admin@bluepeak.test` → Approval rules | Only Bluepeak's 2 rules (Apparel over $150, Damaged items) |

## 14. Return list (`admin@northwind.test` → Returns)

| # | Steps | Expected |
|---|---|---|
| 14.1 | State: Received + Inspected + Refunded | Only those states; the address bar shows `state=received,inspected,refunded` |
| 14.2 | Copy the address, open it in a new tab | Same filters and results |
| 14.3 | Click **Refund due** twice | ↑ earliest due first (NW-600011, overdue, first), then ↓; returns without a due date stay at the bottom both ways |
| 14.4 | Click **Value** | Highest first; returns without a value last |
| 14.5 | Tick **Refund overdue** | Only NW-600011 |
| 14.6 | **More filters** → Approver: Jordan Reyes | Returns Jordan is or was asked to approve (e.g. NW-600087) |
| 14.7 | More filters → Customer: Ana Souza | Only her returns; the button shows "Fewer filters (1)" |
| 14.8 | More filters → Delivered from / to around a seeded delivery date | Both ends included |
| 14.9 | **Clear filters** | Everything back; sort kept |
| 14.10 | `warehouse@` → Returns, try State: Requested | "No returns match these filters." |
| 14.11 | `agent2@` → **Waiting for my approval** | Only returns waiting for Sam; the state and approver filters are hidden |

## 15. Live updates (two browsers, e.g. a normal and a private window)

Sign in as `admin@northwind.test` in window A and `agent@northwind.test` in window B.

| # | Steps | Expected |
|---|---|---|
| 15.1 | Both on Returns | A green **Live** badge |
| 15.2 | B uploads a sample PDF | It appears in A's list at once, Queued, then Read with its values, without reloading |
| 15.3 | Both open NW-600112 | Each sees the other's avatar ("Alex is here too" / "Priya is here too") |
| 15.4 | B goes back to the list | A's avatar row empties within a second |
| 15.5 | A on NW-600112 without typing anything; B changes the notes and saves | A's page shows the new notes by itself |
| 15.6 | A types in Order number (don't save); B changes the notes and saves | A keeps what they typed and gets the orange "Someone else changed this return" banner; **Reload** shows B's notes and drops A's typing |
| 15.7 | A types and saves with nobody else editing | "Return saved", no banner |
| 15.8 | B approves or submits a return while A has the list open | A's list row changes state without reloading |
| 15.9 | A on Products & stock; in B sign in as `warehouse@` and adjust a product's stock | A's stock number changes without reloading |
| 15.10 | Stop the API for a few seconds, then start it | The badge turns grey **Offline**, then back to **Live**; the list catches up |

## 16. API keys and the public API (`admin@northwind.test`)

In PowerShell, call the API through the web app's proxy. Put the key in a variable first:
`$k = 'hr_live_...'`, then add `-H "Authorization: Bearer $k"` to each `curl.exe` call.

| # | Steps | Expected |
|---|---|---|
| 16.1 | Menu → **API keys** → New API key "Online shop", Read and write, 120 | Dialog shows the whole key once, with Copy and a curl example; the list then shows only `hr_live_xxxxxxxx_…` |
| 16.2 | Agent or Warehouse types `/api-keys` in the address bar | "You don't have access to this page"; no menu item |
| 16.3 | Open <http://localhost:5173/api/docs> | Swagger UI listing the 6 endpoints, with the rate limit and webhook signing explained at the top |
| 16.3a | On the same page, choose **App API (signed in)** at the top right; while signed in to the app, open `GET /auth/me` → **Try it out** → **Execute** | Every app endpoint grouped by area, each with the roles allowed; the call answers 200 with your user |
| 16.4 | `curl.exe -i http://localhost:5173/api/v1/returns?limit=2` with the key | 200, two returns in snake_case, `next_cursor`, and `X-RateLimit-Limit: 120` / `X-RateLimit-Remaining` headers |
| 16.5 | Repeat with `&cursor=<next_cursor>` until `next_cursor` is null | Every return once, none repeated |
| 16.6 | `.../returns?state=refunded&changed_since=2026-01-01T00:00:00Z` | Only refunded returns |
| 16.7 | Same call without the key, and with a made-up key | 401 both times |
| 16.8 | `curl.exe http://localhost:5173/api/v1/products/EL-4410/stock` | `{"sku":"EL-4410","name":...,"stock":...}`; `el-4410` works too |
| 16.9 | `curl.exe -X POST .../products/EL-4410/shipments -H "Content-Type: application/json" -d '{\"quantity\":1,\"reference\":\"SHOP-1\"}'` | 201, stock one lower; the product page shows a Shipment row by `API key "Online shop"` |
| 16.10 | Ship more than is in stock | 422 `INSUFFICIENT_STOCK`, stock unchanged |
| 16.11 | `curl.exe -X POST .../returns -F "file=@../samples/sample-1.pdf" -F external_ref=SHOP-9001` | 201 with `external_ref`; the return appears live in the list, uploaded by `API key "Online shop"`, and is read by the worker |
| 16.12 | Send 16.11 again | 200 with the same return id; no second return |
| 16.13 | Refund a return that's still Approved: `POST .../returns/<id>/refund` with `{"refund_reference":"RF-1"}` | 409 `INVALID_STATE` |
| 16.14 | Refund an Inspected return the same way | 200, Refunded; its History shows "Refunded … by API key "Online shop"" |
| 16.15 | Create a **Read only** key and try 16.9 with it | 403 `INSUFFICIENT_SCOPE` |
| 16.16 | Create a key with limit 10; call the stock endpoint 11 times within a minute | The 11th answers 429 with `Retry-After` |
| 16.17 | **Revoke** the 16.1 key, then call 16.4 again | Greyed "Revoked" row; the call answers 401 |

## 17. Webhooks (`admin@northwind.test`)

Start a receiver in a terminal: `npm run webhook-receiver -w @heron/api` (prints each
delivery on <http://localhost:4005/hook>).

| # | Steps | Expected |
|---|---|---|
| 17.1 | Menu → **Webhooks** → Add webhook, URL `http://localhost:4005/hook`, all 3 events | Signing secret shown once, with a verification example |
| 17.2 | Stop the receiver; start it again with `$env:WEBHOOK_SECRET='whsec_...'` set first | — |
| 17.3 | **Send test** | The receiver prints `ping … signature OK`; "Last delivery: delivered (200)" |
| 17.4 | Approve a return, or record a shipment (16.9) | Receiver prints `return.status_changed` (`from`, `to`) or `stock.changed` (`stock`, `change`), signature OK |
| 17.5 | Refund through the API (16.14) | Both `return.status_changed` and `return.refunded` (with `refund_reference`) |
| 17.6 | **Deliveries** | Each delivery with status, answer code and time; clicking a row shows its body |
| 17.7 | Restart the receiver with `$env:FAIL='1'`, then cause an event | The delivery shows "pending", the answer 500 and "Next try" about a minute later |
| 17.8 | Restart it without FAIL, press **Send again** on a failed or delivered row | Delivered; the receiver prints it again |
| 17.9 | Untick `stock.changed` in **Edit**, adjust stock | Nothing arrives |
| 17.10 | Switch the webhook **Off**, approve a return | Nothing arrives; "Send test" is disabled |
| 17.11 | **New secret**, then Send test with the receiver still on the old secret | `signature WRONG` |
| 17.12 | **Delete** | Gone, with its log |

## 18. Emails (Mailpit at <http://localhost:8025>)

| # | Steps | Expected |
|---|---|---|
| 18.1 | `agent@` submits a damaged return that a rule sends for approval | Each approver gets "Approval needed: Return #… (order …)" with the rule and a link to the return; Alex (the submitter) gets nothing |
| 18.2 | `agent2@` puts a return submitted by Alex on hold with a comment | Alex gets "On hold: Return #…" with the comment and a link |
| 18.3 | Reject a return submitted by Alex, with a reason | Alex gets "Rejected: Return #…" with the reason |
| 18.4 | Admin reassigns a pending return to someone not yet asked | Only that person gets "Approval needed …" |
| 18.5 | Ship or adjust a product down to 0 | Every Admin gets "Out of stock: <SKU> <name>" with a link to the product |
| 18.6 | Click a link in any email | Opens that return or product in the app |

## 19. Reports (`admin@northwind.test`)

| # | Steps | Expected |
|---|---|---|
| 19.1 | Open **Reports** | "Last 12 months" chosen; the subtitle names the organisation's timezone (Europe/London) |
| 19.2 | Look at **Returns by reason** | A stacked bar per month; the table lists month, reason, count and total value, and the counts match the Returns list filtered by reason and upload dates |
| 19.3 | **Units inspected** | Resellable and not resellable per month; the table splits by category with a resellable share |
| 19.4 | **Time from approval to refund** | The average in days and a bar per month |
| 19.5 | **Overdue for refund now** | Lists the seeded overdue return with its due date and days overdue; the link opens it |
| 19.6 | Choose **Custom** and a start date after the end date | "Choose a start date on or before the end date"; nothing is fetched |
| 19.7 | Sign in as `agent@` and open <http://localhost:5173/reports> | No Reports menu item; the page says you don't have access (the API answers 403) |

## 20. CSV export (`agent@` or `admin@northwind.test`)

| # | Steps | Expected |
|---|---|---|
| 20.1 | On Returns, filter by state Received and Refunded, then **Export CSV** | The **My exports** drawer opens; the export goes from Waiting to Ready within seconds, with the filters described |
| 20.2 | **Download** | `returns-<date>-<id>.csv`; same rows and order as the list; opens cleanly in Excel (accents, £ values as decimals) |
| 20.3 | Sign in as another user and open **My exports** | The first user's export isn't there; its download address answers 404 |
| 20.4 | Start a 4th export while 3 are still waiting (e.g. stop the worker first) | "You already have 3 exports in progress" |
| 20.5 | Warehouse user | No Export CSV button |
| 20.6 | Big export: `npm run seed:large -w @heron/api` (adds 200,000 returns to Northwind), sign in as `admin@northwind.test`, Export CSV with no filters | The progress bar moves; Ready in about 10 seconds; the file has a line per return plus a heading; the worker's memory stays flat (Task Manager) |

## 21. Audit history (`admin@northwind.test`)

| # | Steps | Expected |
|---|---|---|
| 21.1 | Open **Audit history** | Newest first: when, who, what (linked), action and changes as before → after |
| 21.2 | **Changed by** → `API key "…"` (after section 16) | Only changes made through that key, marked Public API |
| 21.3 | **What** → Approval rules, then edit a rule | The edit appears with the changed fields only |
| 21.4 | **From**/**To** set to today | Only today's entries (in your timezone) |
| 21.5 | Scroll to the end and **Load older entries** | More entries, no repeats |
| 21.6 | Delete a webhook, then find its entry | Labelled "Webhook #… (deleted)" |

## 22. Organisation settings (`admin@northwind.test`)

| # | Steps | Expected |
|---|---|---|
| 22.1 | Open **Settings** | Timezone, currency, N and K with what each one changes |
| 22.2 | Set N to 0, or K to 400 | Field error; nothing saved |
| 22.3 | With another browser on Returns, change the timezone and **Save settings** | "Settings saved"; the other browser's footer shows the new timezone without a reload |
| 22.4 | Change K from 14 to 7, then mark a parcel received | Its refund due date is 7 days after receipt; returns received earlier keep their due dates |
| 22.5 | Audit history, What → Organisation | "Settings changed" with the old and new values |
| 22.6 | Put the settings back | Saved; a second Save with nothing changed is disabled |

## 23. Reading failures, rule preview and scale

| # | Steps | Expected |
|---|---|---|
| 23.1 | As an Agent, upload walkthrough form 07 (cut short), then open **Reading failures** as an Admin | The return is listed with the file, who uploaded it and why it failed |
| 23.2 | **Try reading again** | "Return #… is being read again"; it fails again and the attempts go up |
| 23.3 | As an Agent, open `/reading-failures` | Not allowed |
| 23.4 | **Approval rules** → Edit a rule → **Preview on recent returns** | How many recent returns it matches, which it would decide, and which a rule above gets first. Nothing is saved |
| 23.5 | As an Admin, adjust a product's stock to zero | Every Admin gets the out-of-stock email, including you |
| 23.6 | Submit a return that a "reject automatically" rule matches | The submitter gets a "Rejected" email with the rule's reason |
| 23.7 | After the large seed, open Returns as Admin and as Warehouse; go to the last page | Pages open without a noticeable wait |
| 23.8 | Open `/api/docs` using the machine's IP address instead of `localhost` | Swagger loads |
| 23.9 | **Reports** as an Admin: use the page buttons under each table, then change the period | 10 rows a page; the charts still cover the whole period; the month tables go back to page 1; every overdue return can be reached |
