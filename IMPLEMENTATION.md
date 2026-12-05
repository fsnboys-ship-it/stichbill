# Retail readiness review

This document records the baseline review at edd8816. See [COMPLETION-REPORT.md](COMPLETION-REPORT.md) for the subsequent changes, current security controls, acceptance results and remaining checks.
Base: cloudflare-billing at 783f3b6. Clean checkout, migrations 0001–0011. Use a review branch and disposable local databases. Production deployment requires explicit approval.
## Acceptance checklist
- Purchase finalisation, concurrent edits, replay and invoice reference uniqueness.
- Discount limits and manager approval, access restrictions and device logout.
- Expense and salary replay, duplicate periods, correction history and receipts.
- India dates, scoped exports, supplier reports and historical categories.
- Descriptions, archive, unit precision, decimal stock and valuation at actual cost.
- Store credit, customer pricing/limits, held carts, multi-item exchanges and tender splits.
- Payment reversals, cash close, branch and consolidated financial reporting.
- Staff permissions, least privilege, paginated lists, indexed searches, mobile validation.
- Consented WhatsApp segmentation, dispatch, retry, callbacks and delivery reports.
- Hosted export and isolated restoration, regression tests and shop acceptance.

## Review evidence
- Atomic receiving uses one guarded D1 batch for the invoice, stock, supplier balance and draft revision. Duplicate validation is covered by concurrent HTTP requests.
- New purchases update branch inventory value in paise. Sales remove a proportional share of value at weighted average cost. Returns of sold goods restore the proportion of original cost. A transfer moves the same value to its receiving branch. Legacy stock opens at the catalogue cost available at migration. Historic sales retain their line cost. Confirm accounting treatment of supplier return differences with the shop accountant.
- Existing piece quantities stay at scale one. Metres and other measured products use immutable scales of 10, 100 or 1000. Stock operations store whole subunits.
- Owner discount limits default to zero. Cashiers request approval on an over-limit sale. Owners or assigned managers review the request in Billing. All card, UPI and bank tender is manually recorded.
- Gross profit uses sales before tax less posted cost of goods. Owner net profit also subtracts active expenses and salaries once. The owner summary distinguishes period activity from current stock and balances.
- Local API regressions cover partial returns, exchange, split tender, account settlements, expense correction, duplicate salary, discount approval, till close, access restrictions, independent businesses, concurrent stock and India date boundaries.
- Chromium verification covers creation, receiving, fractional checkout, invoice, expense correction, profit, export, archival and offline replay. Local migration rehearsal covers an existing invoice with a historic sale cost different from current inventory cost.
- Local encrypted D1 export/import was rehearsed into a separate empty database. Hosted scheduling, retention and hosted restore remain external acceptance gates. See RECOVERY.md.
- Meta integration tests use simulated provider responses. Production templates, webhook credentials and handset delivery require a configured provider. Physical printing, shop scanner and catalogue performance on the shop's Android device remain unverified.
- Server paging covers catalogue, account lists, sales, purchases, spending and activity. Checkout still loads the branch catalogue to support offline sales. Some reports and account pickers still load full branch lists. Test the real shop's catalogue size before rollout.
- Sensitive cached state is reduced, and explicit logout clears the user's stored records. Protect shared device profiles. Offline stock and draft data on the device is not encrypted by the application.

## Local acceptance
Use a fresh checkout on this review branch, Node 24, npm ci, npx playwright install chromium, then npm test. For manual testing run npm run build, npm run migrate, and npm run dev in the checkout. These use the local Wrangler database. Register a fixture shop. Buy 2.75 metres at ₹20 per metre, sell 1.5 metres at ₹100 per metre, and record ₹12 expense. For an unregistered shop, expect 1.25 metres, stock value ₹25, gross profit ₹120 and net profit ₹108.
