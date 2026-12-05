# StitchBill retail acceptance report

Review branch **retail-readiness-review**, based on **edd881684aa05a165db836caacc2c33ce2b44e50**. All application and recovery work used an isolated local Worker and disposable D1 databases. The live Worker, D1, DNS, secrets, shop transactions and messaging provider were untouched.

## Final local run

The final implementation commit is **e5f355f**. On 5 December 2026 the TypeScript and Vite production build succeeded, all 18 migrations applied to a new local D1, and **16 automated tests passed, 0 failed, 0 skipped**. Four of the 16 tests ran complete Chromium journeys. The Git commit that adds this report changes documentation only.

**Release boundary.** This branch is ready for supervised shop testing. Independent security assurance, shop-sized workloads, physical devices, hosted recovery operations and real WhatsApp delivery have separate evidence requirements. The source and test inventory below records which combinations have been exercised.

## Requirements and evidence

Each row groups features that share a workflow. The evidence column identifies the boundary of the result. “Tested” refers to the local build. Browser tests use real Chromium with the app and Worker, including a phone-sized touch viewport.

| Requirement | Status | Evidence or remaining check |
|---|---|---|
| A. Product search, barcode entry, variant picker and cart | IMPLEMENTED AND TESTED | Browser selected jacket sizes and added a matching SKU with keyboard scanner input. The API posted a multi-variant invoice. |
| A. Measured quantities, cash, credit, card, split tender, discounts and approval | IMPLEMENTED AND TESTED | Fractional sale, cashier refusal, manager approval, split cash/UPI, outstanding collections and rounding assertions. |
| A. Hold/resume, numbered invoices, duplicate sales, archive and cancellation | IMPLEMENTED AND TESTED | Browser restored a named cart. API tests assert concurrent stock safety, original invoice history, role-restricted cancellation and replay. |
| A. Price overrides and arbitrary mixed payment combinations | IMPLEMENTED BUT NOT FULLY TESTED | Server restricts overrides to managers/owners. Some method combinations have API coverage. Verify the shop’s preferred bank and mixed-tender paths at the counter. |
| B. Product identity, descriptions, category, brand, unit, department and rates | IMPLEMENTED AND TESTED | Browser created fabric with description and precision. The mobile catalogue round-trip compared all exported metadata and variant fields. |
| B. Product images, activation, archival and edit history | IMPLEMENTED AND TESTED | Browser uploads and replaces a photo, opens history, removes the photo and deactivates a variant. Fresh reads verify the persisted image and stock picker. |
| B. Catalogue search, import and export | IMPLEMENTED AND TESTED | Versioned JSON includes prices in paise, units, variant SKUs, barcodes and active flags. The mobile browser imported, repeated the import and exported the original definition. Inventory has a separate CSV. Existing SKUs are skipped and partially matching styles raise an error. Import commits one complete style per transaction. |
| C. Sizes, colours, SKU/barcode, stock and pricing per variant | IMPLEMENTED AND TESTED | Independent variant records, stock movements, archived variant handling, historical prices and variant reporting. Shop-specific assortment combinations still need operator review. |
| D. Opening stock, receiving, sales deduction, returns, negative stock protection, actual-cost valuation | IMPLEMENTED AND TESTED | Concurrent checkout and controlled metre fixture. Old sales retain their posted costs. Received units use net actual cost; local tests confirm stock and valuation after transfers and returns. |
| D. Branch transfer request and acceptance | IMPLEMENTED AND TESTED | Source and receiving managers have separate branch assignments. Requesting leaves stock at source; acceptance posts both movements atomically. Duplicate acceptance returns the same document. Existing authorized direct-transfer API remains available for callers assigned to both branches. |
| D. Damaged/missing stock, adjustments and low-stock thresholds | IMPLEMENTED BUT NOT FULLY TESTED | Stock screen supports damage, signed adjustments, reasons, movement history and variant thresholds. Not every adjustment type has a separate browser case. |
| E. Supplier identity, invoice reference/date, fractional and multi-line drafts, actual unit costs | IMPLEMENTED AND TESTED | Draft edits, concurrent replay of the same draft creation, duplicate receipt validation, invoice dates and a multi-line landed-cost test use the Worker API. Supplier invoice date is separate from the posting date. |
| E. Additional purchase costs, supplier payments, returns and ledger | IMPLEMENTED AND TESTED | Non-taxable supplier charges allocate by pre-tax line value in paise, with exact remainder allocation. Two receipt lines worth 100 and 200 paise plus 50 paise of charges posted 117 and 233 paise. Full return reversed the entire outstanding amount. |
| E. Purchase corrections, supplier statements and reports | IMPLEMENTED BUT NOT FULLY TESTED | Correct an unposted draft directly. Correct posted goods with a linked purchase return and replacement receipt. Supplier reporting uses purchase transactions and reversals. Review statement layout and supplier-return variances with the shop accountant before operational use. |
| F. Customer profiles, notes, contacts, purchase history, outstanding balance and collections | IMPLEMENTED AND TESTED | Name/phone/email, notes persistence, partial collection, credit, reversal and branch wallet assertions. |
| F. Groups, discounts, birthday, anniversary, filters and customer export | IMPLEMENTED BUT NOT FULLY TESTED | Contact form, terms, filtered CSV and campaign audiences share the tenant's customer records. Test all combinations with representative profiles. |
| G. Full/partial returns, invoice reference, refunds, exchange, store credit, stock restoration and replay | IMPLEMENTED AND TESTED | API checks partial refund, linked exchange, store-credit redemption, multi-item cancellation and duplicate handling. |
| G. Exchanges across multiple sizes with different prices and tender methods | IMPLEMENTED BUT NOT FULLY TESTED | Exchange screen takes quantities and reason, displays the net amount, and posts the two legs in one batch. The Chromium exchange case replaces two sizes and checks the cash difference and resulting stock. Other method combinations still need operator review. |
| H. Payment register, account balances, reversals, wallet, cash close and audit | IMPLEMENTED AND TESTED | Customer/supplier payments reference documents. Cashiers count their own drawer without access to branch expense totals. Owner/manager branch closing is independent. API assertions check both closings and reversal totals. |
| I. Expense categories, branch/date, method, description, custom types, receipt and recording staff | IMPLEMENTED BUT NOT FULLY TESTED | Standard categories include Salaries and Miscellaneous. Receipt uploads have size/type checks and a branch-scoped download. Review PDF/JPEG receipt handling with shop files. |
| I. Expense correction history, void reasons, duplicate submission, expense and profit totals | IMPLEMENTED AND TESTED | Browser changed a ₹10 expense to ₹12 and inspected its history. API submits a duplicate, voids with a reason and checks the salary duplicate guard. Reports deduct active operating expenses once. |
| I/K. Expense periods, category totals, branch comparison and CSV | IMPLEMENTED BUT NOT FULLY TESTED | Server filters dates, categories and branches before paging and aggregation. Browser verifies an included transaction export and an empty out-of-period selection. Check multi-month exports at shop scale. |
| J/L. Roles, financial access, branches, tenants and audit | IMPLEMENTED AND TESTED | Independent businesses, separate managers, cashier, general staff, cashier cost redaction, restricted approvals and branch isolation. D1 foreign keys and request-scoped queries protect business records. See security notes below. |
| K. Revenue, discounts, refunds, net sales, COGS, stock value, gross and net profit | IMPLEMENTED AND TESTED | Controlled browser workflow and direct query of resulting owner totals. Financial acceptance figures appear below. |
| K. Sales periods, product/category sales, cashier performance, payment methods, balances and owner dashboard | IMPLEMENTED BUT NOT FULLY TESTED | Date-bounded reports, CSVs and branch aggregates are available. Additional custom ranges, current balances and large-catalogue report latency require review with shop-sized data. |
| M. WhatsApp invoice link, reminders, official template dispatch, status and opt-out | IMPLEMENTED AND TESTED | Browser generated a WhatsApp invoice link. Signed local provider callbacks, consent withdrawal and retry were tested. Provider acceptance and delivery use separate states. |
| M. Native invoice document sharing and live WhatsApp delivery | BLOCKED BY EXTERNAL REQUIREMENT | Native file sharing depends on the browser and installed receiving app. Manual PDF download is available. Live provider delivery needs the account, credentials, templates and handset listed below. |
| N. Repeat/inactive, purchase, group, birthday/anniversary, festival and new arrivals | IMPLEMENTED BUT NOT FULLY TESTED | Campaign history tracks recipients, delivered and read counts. Local group/festival selection checks eligible consented recipients and excludes declined contacts. Other combinations and live conversions have not been independently verified. |
| O. Responsive checkout, offline replay, device storage and logout | IMPLEMENTED AND TESTED | Chromium reloaded offline, held/resumed a cart, queued bills, verified encrypted queue storage, reconnected and reconciled exactly two invoices. Mobile-size checkout and logout also ran. |
| O. Install and update on shop devices | IMPLEMENTED BUT NOT FULLY TESTED | Manifest, square icons, standalone start URL and content-versioned service-worker shell. The browser loads the manifest/icons and verifies an active worker. Test upgrading an installed app on the shop’s actual phone. |
| P. Barcode generation/lookup, browser printing and PDF | IMPLEMENTED AND TESTED | Browser generated Code 128 bars and text, processed scanner-style keyboard input, initiated thermal printing and downloaded a PDF. A4 and thermal routes and PDF parsing were tested. |
| P. Physical scanner, paper sizes and printer drivers | BLOCKED BY EXTERNAL REQUIREMENT | Verify USB/Bluetooth scanner suffix Enter, printed barcode readability, paper width, margins and local-language glyphs with the shop hardware. |
| Backup, encryption, verification and isolated restoration | IMPLEMENTED AND TESTED | Daily backup entry point ran with local Wrangler bindings. An AES-256-GCM export with an invoice, payment and image restored to a different empty D1. Reusing the populated destination was rejected. A separate local snapshot test restored invoice and image data. |
| Hosted scheduler, protected off-machine storage and disaster rehearsal | BLOCKED BY EXTERNAL REQUIREMENT | RECOVERY.md includes a daily Windows task, credential setup and migration recovery procedure. Activation, retention, alerting and hosted drill require a trusted operator and storage. |

## Defects corrected during acceptance

- The Billing view-name parser dropped the wrong number of characters. Sales returns could open without its original invoices, and the payment register could omit the records it needed. The Worker now recognizes the complete tab name.
- Retrying a new purchase draft without a supplier reference could create another draft. A stable key and creation fingerprint now distinguish a retry from a different request.
- The cashier daily-close response included branch-wide cash expenses and supplier activity. Cashiers now reconcile their own transactions, while authorized managers retain the branch close.
- Offline shell updates previously reused the same cache name. Build-specific shell caches now correspond to the released asset set.
- Supplier charges, historical expense corrections, product photo removal and barcode labels now have operator-facing controls.
- Colour and size exchanges record a reason and commit both stock changes together. Invoice and inventory evidence for a two-size exchange is captured in the Chromium test.

## Financial acceptance

A Chromium test created the fabric and supplier purchase, validated 2.75 m at ₹20/m, sold 1.50 m at ₹100/m and corrected the operating expense to ₹12. The test checked 1.25 m remaining, ₹25 closing inventory value, ₹150 sales, ₹30 COGS, ₹120 gross profit, ₹12 expenses and ₹108 net operating profit. It used an unregistered shop, with no tax or discount.

## Security and recovery details

- Reviewed cookie-based authentication, password hashing, expiry, role/branch checks, parameter binding, rendered invoice escaping, origin checks, sign-in throttling, uploads, audit data and device caches. Tests cover specific decisions and regressions. No independent penetration test or certification was performed.
- Device records use AES-GCM with a non-exportable, per-user browser key, encrypted pending requests and Web Locks for cross-tab queue writes. Legacy records migrate when read. An unlocked browser profile and code executing under the application origin can use the key. Offline access revocation takes effect on expiry or when connectivity permits verification. Explicit logout requires syncing pending sales; expiry and confirmed access loss clear the operator’s device records.
- Production secrets stay server-side. Meta requires META_TOKEN, META_SECRET, META_VERIFY, META_PHONE, META_VERSION, official templates matching the configured parameters/language, a registered webhook and a consenting test handset. Financial tenders are manually recorded.
- The backup runner needs a private encrypted destination, scoped D1 export token, account ID and a separate protected base64 32-byte key. A hosted restore needs its own credential scoped to an empty test database. See RECOVERY.md for scheduling, retention and recovery after a failed migration.
- Migration 0016 adds purchase invoice dates, non-taxable charges and pending transfers. Migration 0017 adds customer notes, cashier closing records and expense void reasons. Migration 0018 adds an optional creation fingerprint to prevent duplicate purchase drafts after a retry. Additive defaults preserve old rows. The migration test starts before migration 0012, applies the full chain, checks a historic invoice and cost, opening valuation and foreign-key integrity. Tests never target the live database.

## Local review on Windows PowerShell

Use Node 24 and a fresh folder. These commands target the review branch and local D1.

```powershell
git clone --branch retail-readiness-review https://github.com/fsnboys-ship-it/stichbill.git stitchbill-retail-review
cd stitchbill-retail-review
git rev-parse HEAD
npm ci
npx playwright install chromium
npm test
npm run build
npm run migrate
npm run dev
```

Open the local address Wrangler prints, register a test shop and repeat the financial acceptance case above. For transfer testing, create a second branch, request a transfer in Inventory, switch to its destination and select **Accept stock**.

## Test files

- tests/browser.test.mjs covers four Chromium journeys, including device-sized checkout, catalogue import/export, barcode labels, scan entry, product photo changes, printing, offline replay and the fabric acceptance case.
- tests/readiness.test.mjs covers branch transfers, invoice finalization, weighted-average valuation, split payments, correction and approval rules, ledgers, business dates, the two closing scopes, cancellations and older database migration.
- tests/retail.test.mjs exercises branch and tenant separation, purchases, settlement, returns, exchange, invoice renderers, concurrent checkout and demo import on local fixtures.
- tests/extra.test.mjs covers ordinary invoice tax arithmetic, files, payroll, isolated settings and simulated Meta events.
- tests/recovery.test.mjs exercises local snapshot recovery and isolated encrypted D1 export/import. The encrypted archive cannot restore browser-only unsynchronized drafts.

## Mandatory workflow coverage

| Requested checks | Status | Where to find the assertions |
|---|---|---|
| 1–4. Create business, branches, products and variants | IMPLEMENTED AND TESTED | Browser onboarding, mobile import, retail and branch-manager tests. |
| 5–8. Receive stock and fractional fabric, sell, split tender | IMPLEMENTED AND TESTED | Browser metre workflow, fractional receipts, split cash/UPI and weighted-average valuation. |
| 9–13. Hold/resume, discounts, authorization, credit and collection | IMPLEMENTED AND TESTED | Browser restores a named cart. Cashier/owner API fixtures assert approval, wallet and credit ledger entries. |
| 14–18. Partial return, exchange, store credit, supplier payment and return | IMPLEMENTED AND TESTED | Original-line quantities, resulting stock, linked documents, paid balance and return valuation. |
| 19–25. Expense, correction, duplicate prevention, stock value, gross/net profit and cash close | IMPLEMENTED AND TESTED | Controlled financial test, repeated requests, independent cashier counts and owner close. |
| 26–31. Branch and consolidated reports, isolation, permissions, time boundaries, filtered CSV | IMPLEMENTED AND TESTED | Date-bound owner controls, separate businesses, branch denial, India midnight and browser CSV assertions. |
| 32–35. Offline synchronization, backup/restore, print and scan | IMPLEMENTED AND TESTED | Chromium queues and confirms sales after reconnect. A separate D1 receives a decrypted export. Tests exercise the browser print action and keyboard scanner input. Hardware checks are listed above. |
