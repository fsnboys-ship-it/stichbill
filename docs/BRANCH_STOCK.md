# Branch stock quantities

The catalogue shows branch stock when a shop branch and a product variant are
selected. Owners can enter opening stock once, record a signed adjustment with
a reason, and record a physical count. A matching count remains in the audit
history without moving stock. Cashiers can see the on-hand quantity for an
assigned active branch; they cannot edit it or read owner audit notes.

This increment tracks whole sellable pieces only, not value. It does not
enable billing, locations other than the branch selling stock, purchases,
transfers, or GST. Keep an assignment and its branch active while it has
stock to reconcile. Deactivating a branch or removing a product's shop
assignment does not delete its records; restore the assignment to view them.
A zero first physical count starts the history and removes the opening option.

The API requires a branch (no implicit aggregate), a server-resolved session,
and the existing mutation CSRF checks. It rejects negative balances and stale
versions. A timed-out operation can be retried with the exact same request ID
and payload, which returns the original result without a duplicate event.
Treat a rejected version as a prompt to reload, not to resubmit blindly.

The forward migration adds two protected tables. Runtime access is through
allowlisted functions only. The write function shares the tenant lock with
catalogue and shop commands and rechecks scope after acquiring the lock.
Balances and their audit records commit together. Existing migrations are
unchanged. Before real-money posting, a separate increment must integrate the
reviewed valuation/movement and receipt rules from the database design.

## Low-stock warnings

Owners can set a whole-number reorder level for each variant at each branch.
At or below the level, counted stock displays **Low stock**. Blank disables
the warning; zero warns only when counted stock runs out. Unrecorded variants
do not show a warning. Updating a reorder level does not change or post stock.
Cashiers see the warning only in their authorised branch.

## Opening stock import

An owner can upload or paste a UTF-8 CSV with header `sku,quantity` and up to
100 rows of positive whole quantities for existing SKUs in the selected
branch. First preview the normalized quantities and fix any row errors.
Preview does not create stock or reserve the rows. Apply writes every row
in one transaction or rolls the whole file back. A reviewed SKU mapping that
changes, or any intervening count/adjustment, forces a new preview. Retrying
the same reviewed batch does not add duplicate events. This does not create
new products, replace balances, import costs or post sales.
