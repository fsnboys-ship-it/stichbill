# Non-posting checkout preview

In the catalogue, select an authorized shop and branch and open **Checkout
preview**. Enter or scan an exact SKU or barcode (scanner keyboard input).
If a code matches more than one active variant, explicitly choose the size and
colour to add. Quantities are whole garments; there is one line per variant.
Changing the branch clears the preview cart.

**Preview cart total** reads the current catalogue selling price and on-hand
quantity on the server. Prices and subtotals use exact decimal arithmetic and
are not an amount due. A low quantity and an unrecorded balance are distinct
warnings. The preview does not persist a cart, reserve or deduct stock, issue
a document, apply GST/discounts, or take payments. No retail tax/valuation rules
are inferred. The eventual checkout post must revalidate price and stock
inside its own transaction and use independently approved financial rules.

## Hold and resume a draft

Use **Hold cart** with a short non-personal label to save variant IDs and
quantities in the current branch. Price, payment, customer and invoice details
are not stored in the held cart. Cashiers can resume their own holds within
their assigned branch; an owner may also resume a hold from the same branch.
The recent list shows up to 30 holds. When resuming, current catalogue records
are resolved again. Unavailable items are omitted from the working preview and
the saved cart stays unchanged until explicitly saved or discarded.

**Save held cart** rejects edits from a stale version. A timed-out operation can
be retried as the same request without posting twice. Discarding is explicit and
keeps an internal audit record. Holding, editing, resuming or discarding never
reserves or changes stock and never issues a bill.
