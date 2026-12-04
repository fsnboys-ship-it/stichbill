# Implementation and verification

| Module | Local implementation | Verification |
|---|---|---|
| Business | Tenant onboarding, shop profiles, GST settings, branches, logo and subscription usage | Registration, shop editing, new branch, tenant isolation and plan limit exercised |
| Staff | Owner, manager, cashier, active access, branch assignments and activity log | Owner creates cashier, cashier signs in, forbidden branch and owner-only write denied |
| Catalogue | Clothing styles, category and brand fields, departments, size and colour variants, barcode, HSN, images, prices and editing | Multiple variants and changed selling price tested. Historical price remains on invoice |
| Inventory | Opening, adjustments, damage, branch transfers, alerts, history and catalogue-cost valuation | Opening, receipt, sale, return, transfer, competing checkouts and insufficient-stock rollback exercised |
| Purchases | Suppliers, orders, partial and direct receiving, payments, returns and branch supplier ledger | Partial receipt and over-receipt checks, supplier payment and purchase return exercised |
| POS | Search, barcode input, quantities, discounts, walk-in, named customer, credit, split tender and sequenced invoices | Browser checkout, cash, card, credit exposure, idempotency and immutable document totals exercised |
| GST | Configurable registration mode, HSN, inclusive/exclusive rates, CGST/SGST or IGST, credit/debit notes and GST CSV | Inclusive and exclusive cases, interstate tax, non-regular pricing and discount rounding exercised |
| Invoices | Snapshot, A4 and thermal print views, PDF download and expiring bearer links | Both layouts served, browser print action intercepted, PDF parsed and download verified. Physical paper output unverified |
| WhatsApp | Manual share, four transactional message types, official template adapter, retry, signed webhook status and STOP | Share URL, status signature, simulated rate-limit retry, delivery and opt-out tested. Actual handset delivery unverified |
| Customers | Profiles, voluntary dates, groups, consent, ledger, branch purchase history and earned points | Customer creation, outstanding balance, partial payment, return and consent exercised |
| Remarketing | Repeat, inactive, birthday and minimum-spend audiences, consent filter and campaign history | Test campaign created eligible queue entry. Provider promotion delivery unverified |
| Returns | Partial/full return, cancellation, original reference, refund/credit split and atomic exchange | Partial return, credit reversal, stock restoration, linked exchange and replay exercised |
| Reports | Sales, collections, branch/customer balances, purchases, tax, product performance, cost-based profit, stock and CSVs | Net units, stock, account balances and branch sales checked. No statutory filing certification |
| Offline | Service worker app shell, IndexedDB cache, draft, queue, reconnect, conflicts and duplicate prevention | Chromium went offline, reloaded the app, queued two sales, reconnected and verified exactly two invoices |
| Platform | Separate operator authentication, trials, plans, expiry, quotas, suspension and usage | Privileged key required, limit and suspension enforced |
| Recovery | Paired local D1/R2 snapshot helper with destination protection | Recovery drill read a sample SQLite invoice and an object from restored storage |

The automated suite exercises shared workflows across modules. Physical printers, multilingual PDF glyph coverage, actual WhatsApp delivery, production-scale concurrency and a hosted disaster-recovery drill remain external acceptance checks. Built-in PDF fonts support a limited character set. A4 browser printing uses system font coverage.
