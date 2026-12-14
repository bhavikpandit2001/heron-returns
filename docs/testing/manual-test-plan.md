# Manual test plan

Hands-on checks with the seeded demo data. Add a section when each phase lands, and
re-run the earlier sections before marking a phase ✅ (quick regression).

| Phase | Sections |
|---|---|
| 0 Foundations | 11 |
| 1 Core domain | 1–5, 10 |
| 2 Returns & extraction | 6–9, 10 |

## Before you start

- Running: MySQL (`infra/dev-windows/start-mysql.ps1`, port 3307), SeaweedFS
  (`infra/dev-windows/start-seaweedfs.ps1`, port 8333), Memurai (Windows service, 6379),
  the API (`npm run dev -w @heron/api`, 3100), the worker (`npm run dev:worker -w @heron/api`)
  and the web app (`npm run dev -w @heron/web`, 5173).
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

## 2. What each role can do

| # | Account | Expected |
|---|---|---|
| 2.1 | `admin@northwind.test` | Users appears in the menu; can add products and view addresses |
| 2.2 | `warehouse@northwind.test` | Only Returns and Products & stock; no upload box; can adjust stock |
| 2.3 | Agent types <http://localhost:5173/users> in the address bar | "You don't have access to this page" |
| 2.4 | Warehouse opens <http://localhost:5173/customers> | "You don't have access to this page" |

## 3. Organisations are kept apart

| # | Steps | Expected |
|---|---|---|
| 3.1 | Sign in as `admin@bluepeak.test` | Header says "Bluepeak Outdoor"; Bluepeak's own customers and products |
| 3.2 | As Northwind, upload a return and note its number (e.g. #1). Sign in as Bluepeak, open `/returns/1` | "Return not found" |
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

- Warehouse: no upload box; agents' returns don't appear until approved (Phase 3).
- Agent on Products: no "Add product" button, no "Adjust stock" form.
- Admin on Users: can't change their own role or deactivate themselves (greyed out).

## 11. Health and data checks

- <http://localhost:5173/status>: API, MySQL, Redis and S3 all **Live**.
- Audit log (until Phase 6 adds a screen):
  ```powershell
  & 'C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe' -h127.0.0.1 -P3307 -uheron -pheron heron -e "SELECT entity_type, entity_id, action, created_at FROM audit_log ORDER BY id DESC LIMIT 15"
  ```
- Start over: delete the returns you created (items, documents and extraction rows go with
  them), then re-run the seed from `apps/api`:
  ```powershell
  & 'C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe' -h127.0.0.1 -P3307 -uheron -pheron heron -e "DELETE FROM returns"
  ```
  ```powershell
  npx tsx --env-file=dev.env src/db/seed.ts
  ```
