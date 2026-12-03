# Domain workspace

The stock-quantity module defines validation and results for opening stock,
reasoned adjustments, and physical counts of an individual garment variant.
These rules are independent of storage, pricing, taxation, and route handling.

The caller must resolve the authenticated tenant, branch, actor, and variant,
lock the balance, deduplicate by command identity, and commit the audit event
and any movement together. A stale version must be rejected; do not replace
the current version on a retry. A matching physical count still produces a
count record, but it does not produce a zero-quantity movement.

This module is not a database implementation or a shop screen. It does not
choose a stock valuation method or post costs. Before stock is made usable in
the app, implement and verify the branch-scoped database commands and
constraints from the database design, authorization, audit and reconciliation
tests, and the owner/cashier UI.
