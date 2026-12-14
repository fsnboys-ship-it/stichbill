# STICH BILL

Local-first retail workspace for clothing shops. Sign-in opens **Dashboard**. The main menu has Dashboard, Billing, Purchase entry / return, Reports, Expenses, Payroll, Inventory, Customers and Settings. Cloudflare Workers serves the React app and API. D1 holds business records and uploaded logos and photos (PNG or JPEG, up to 2 MB each). IndexedDB holds branch-scoped offline drafts.

## Start on Windows

Install Node.js 24 or later. Extract the ZIP, open the extracted folder containing package.json, and open PowerShell there.

```powershell
npm ci
npm run build
npm run migrate
npm run dev
```

Open the localhost address printed by Wrangler. Choose **Create a business account** and enter your own business, shop and branch names. Use a password of at least 12 characters. Wrangler emulates D1 on your computer. Keep the terminal open while using the app. The included config uses a local database identifier. Development commands only address local resources.

## Make your first bill

1. In **Inventory → Products**, add one product, for example a linen shirt, size M, colour blue. Enter its SKU and selling price. For several variants, enter comma-separated sizes or colours. Each combination receives its own SKU. Use Edit to assign individual barcodes. Barcode label prints a Code 128 label for the barcode or SKU. Import or export product details moves variant definitions between catalogues.
2. In **Inventory → Stock**, choose **Opening stock**, select the variant, enter the number on hand, click **Add line**, then **Opening stock**. For deliveries, open **Purchases → New purchase**. Type the supplier name. Select a match or fill in the new supplier details. Search for products, choose sizes, enter quantities and check the unit costs under the names. If the invoice has GST, select **Apply GST** and check the rate and whether tax is included. Enter any non-taxable supplier fees under **Extra charges & notes**. **Include in product cost** spreads the charge across items by value. **Record as separate expense** adds a read-only entry under **Expenses → Purchase charges** on receipt. This charge stays on the supplier bill even if goods are returned. Both options include the fee once in the invoice total. Record the supplier payment only once. Type the actual **Amount paid** and select the payment method. A blank or zero amount means **Credit**, a smaller payment means **Partial**, and the exact total means **Paid in full**. The balance updates as you edit the purchase. Choose **Receive stock**, review the details and confirm. Stock goes directly to the selected branch. If goods have not arrived, use **Save draft** and reopen the purchase under **Saved drafts** later.
3. Open **Billing → New bill**. Type a customer name. A unique match fills in automatically. Choose from the list if names repeat. For a new customer, enter the name and optionally a mobile number. **Complete sale** saves the new contact online before submitting the bill. Leave the name blank for a fully paid walk-in sale. Choose the salesperson, select an existing product in the next blank row, check the size and enter the quantity. Enter whole numbers for pieces and the measured length for fabric. Category and prices come from inventory. On desktop, F2 focuses the next item, F3 opens the searchable product list and F4 focuses payment.
4. Check the amount and enter any discount in rupees. **Amount received** starts at the discounted total. Enter the amount the customer paid and choose Cash, UPI or Card. Select **Payment medium** for bank, credit, store credit, split or mixed payments. Extra cash shows as change. Choose **Complete sale**. If the amount is short, check the customer and balance in the popup, then choose **Confirm partial payment** or **Edit amount**. Choose Credit for a fully unpaid bill. A confirmed sale displays its invoice number. Use **Print A4**, **Print Thermal**, **Download PDF** or **Share**. **Billing → Sales history** reopens past invoices.
5. Set GST registration, GSTIN, state, address, prefix and footer in **Settings → Business** before issuing taxable invoices. Configure the applicable HSN, rate and inclusive/exclusive price for each variant. Cashiers select interstate supply at checkout. Totals use integer paise and GST rates use basis points internally. The UI accepts rupees and percentages.

For thermal receipts, an owner or assigned manager can use **Settings → Printing** to choose the selected branch's paper width (58 or 80 mm), number of copies per sale (1 to 3) and whether to include the invoice's shop logo. Defaults are 80 mm, one copy and logo on. Select the same roll width in the printer driver and leave the print dialog's copies at one if the app already prepared multiple copies. A4 and invoice PDF output are unchanged.

## Daily operation

- **Expenses** records branch costs such as rent and transport. **Payroll** lets the owner set each staff member's monthly salary and records payments already made for a staff member and month. Both show a monthly total, history and CSV export. An incorrect entry can be voided; it remains in the audit trail. Payroll is owner-only. These screens record payments and do not calculate attendance, deductions or statutory payroll.
- **Inventory → Product flow** shows branch stock movement from real D1 records. **Purchase entry / return → Purchase history** shows saved receipts, orders and returns. **Reports** has a period selector and sales and category charts. **Customers → Customer list** supports customer email and CSV export. CSV files open in Excel.

- Owners manage all locations and staff. Managers handle stock, purchases, supplier payments, returns and reports at assigned branches. Cashiers can sell, view sales, manage customers and receive customer credit payments at assigned branches. Catalogue and contact identities are shared within the tenant. Financial balances and inventory are shown for the selected branch.
- Purchase drafts reserve no stock. Draft payments are only planned. Confirming a receipt adds the items to the chosen branch, posts the payment once and records the unpaid balance. **Purchase history** shows completed receipts. Use **Supplier payments** to settle any remaining balance later. Existing purchase orders remain available through the API.
- Returns and cancellations use the original document. Enter the amount actually refunded. The remaining value reduces outstanding credit in the same branch. The two legs of an exchange post in one D1 batch. Record the refund and replacement tender explicitly.
- Loyalty shown in a customer account is one earned point per ₹100 of net purchases in the selected branch. Activity and sales history retain original transaction references. Stock received from suppliers is valued at its actual net cost, including allocated non-taxable supplier charges. Sales use the weighted average cost at that branch. Pre-upgrade stock uses the opening value documented in IMPLEMENTATION.md. The app does not implement FIFO, statutory filings or payment processing.
- Reports use India business days for daily and monthly sales. Amounts in raw transaction, stock and customer CSVs are paise. GST CSV columns are rupees. The branch comparison respects staff assignments.
- Offline billing needs a successful online sign-in and a loaded POS on the same trusted device. Product data, customers, the current cart and pending sales survive reload in the tab. While offline, bills appear under **Pending sale**. Reconnect for server numbering. The server rechecks price, access and available stock. A declined draft can be reviewed and submitted again. Uncertain requests retain their original idempotency key. Current offline records use AES-GCM with a non-exportable key in IndexedDB. Older local records upgrade when read. An unlocked browser profile has access to its own key. Use separate device profiles for separate operators.

## Customer measurements and garment orders

Open **Customers → Measurements** and choose a customer. Add a shirt or trouser set in centimetres. Saving creates a new dated record with the signed-in staff member and leaves previous sets unchanged. Billing shows the latest sets for the selected customer and branch while online. Assigned cashiers can view and add measurements; owners and assigned managers can also view history.

In **Customers → Garment orders**, use **Same as last time** to copy the latest measurements for the selected garment into a new order. Saving copies those values, so changes to the measurement profile do not change that order. Garment orders are separate from supplier orders and do not create a sale or move inventory.

## WhatsApp

**Share** opens WhatsApp with a seven-day invoice link and a prepared message. Check the customer and press **Send** in WhatsApp. If the invoice has no mobile number, choose the recipient there. On desktop, StitchBill reuses the WhatsApp Web tab it opened when the browser allows it. It cannot access unrelated tabs. A localhost link is useful for local verification. A customer on another device needs a reachable HTTPS origin. The local build creates no public invoice host.

The official Graph API adapter runs from the scheduled Worker. With no provider configuration, messages remain queued. To configure a separately approved environment, use Worker-side secrets META_TOKEN, META_SECRET and META_VERIFY, and server-side settings META_PHONE and META_VERSION. META_PHONE is the official phone number ID. META_VERSION is an explicitly selected supported Graph API version. The webhook path is /api/meta. Campaigns use approved en_US templates with no parameters. Transaction templates use four ordered body parameters for the recipient name, invoice number, amount and invoice link. Reminder amounts are calculated from the current branch balance.

Greeting cards extend the same campaign system. See [Greeting card campaigns and offer redemptions](CAMPAIGN-CARDS.md) for the preview, billing and reporting steps and the templates that need approval.

Delivery state and attempts appear in **WhatsApp**. A signed STOP or UNSUBSCRIBE disables consent for the sending phone number across accounts associated with this shared messaging endpoint. Rate limits are retried with backoff. Ambiguous delivery is marked for review. Live recipients, Meta approval and paid messaging were outside the local tests.

## Platform operator

Use https://admin.stichbill.com for Super Admin sign-in. Only a designated active owner can sign in, using their existing credentials. Shop cookies cannot authorize administration. Trials last 14 days. Limits apply in D1 transactions. Expired and suspended tenants can read existing records, while business writes are blocked.

## Local testing

```powershell
npx playwright install chromium
npm test
```

The test runner builds the app, migrates a fresh temporary local D1 database, starts a local Worker, runs API and Chromium tests, then removes the test environment. An installed Chromium can also be selected via CHROMIUM_PATH. Synthetic fixtures use example.test addresses. No Cloudflare account, Meta account or real customer data is needed.

## Backup and recovery

Stop the local Worker before copying its D1 data. From the project folder run the following commands in separate backup and recovery workspaces.

```powershell
node scripts/backup.mjs backup ..\stich-backup-2026-12-04
```

In a fresh copy of this project with no existing .wrangler/state directory:

```powershell
node scripts/backup.mjs restore ..\stich-backup-2026-12-04
npm run build
npm run migrate
npm run dev
```

Compare invoice counts, branch balances, a past PDF and an uploaded image with the source. Keep encrypted dated copies outside the workstation with restricted access. Local backups include hashed credentials and session records. Revoke restored sessions where appropriate. Sync pending browser drafts first because a server backup cannot recover unsent device drafts.

For a hosted release, establish a D1 recovery window and export schedule covering records and images, and rehearse a restore to an isolated database. Provider delivery, approved templates, printer layout, local-language PDFs, tax settings and production load require validation in their intended environment. See CHECKLIST.md for the verified scope.

## Deploy from this GitHub branch

In Cloudflare Workers & Pages, import this repository and select the **cloudflare-billing** production branch. Set the Worker name to **stich-bill-retail**, root directory to the repository root, build command to **npm run build**, and deploy command to **npm run deploy:cloud**. Use Node 24. Add build variable **STICH_D1_ID** (the UUID of the dedicated D1 database). The deploy command applies the D1 migrations, then publishes the Worker and its static assets. The Cloudflare build credential needs access to D1. The resulting workers.dev address is the sign-in and registration URL.

## Client addresses

Each shop group shares one tenant across its branches. A client gets a permanent
address at `/shop/<slug>` on the retail Worker. The same slug at
`<slug>.stichbill.com` uses that tenant when DNS and HTTPS are active.
The shop's primary logo and display name are public on its sign-in page.
Session cookies are host-only. Sign in again on a new hostname and sync pending
sales on the original address before switching browsers or links.

The admin portal uses a separate one-hour, host-only session. Local development
uses /admin. Sessions are revoked on logout or a change of credentials.
To provision one verified active owner, a trusted database operator inserts
slot 1, their existing user_id and matching email into platform_admin. Never
grant by a self-declared shop name or an unverified email alone. Deleting
the grant revokes access. No account is promoted during registration.

New client reserves an address and creates a single-use private link for the
owner, valid for a day. Reissuing it invalidates the old link. The trial starts
when the owner finishes setup. Public registration uses a generated suffix
to avoid claiming an exact client address. The client link also appears under
Settings in the shop profile. A missing or mismatched shop fails closed.

### External DNS

The production Pages project stichbill-clients runs hosting/_worker.js with
a production service binding named RETAIL targeting stich-bill-retail.
For each custom hostname, first add it to that Pages project as a custom
domain. Add an exact CNAME at the DNS provider for the slug pointing to
stichbill-clients.pages.dev. Wait for Active status and verify the tenant at
/api/site over HTTPS. The admin hostname serves only the platform interface.
Keep existing website, mail, nameservers and wildcard records unchanged.
Pages requires individual hostnames. A future wildcard setup requires separate
DNS and certificate provisioning, with only the intended hosts sent to the
Worker. Never send unclaimed website traffic to a client.
