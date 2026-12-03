# Catalogue CSV preview and barcode labels

## Check a catalogue file

Owners can choose **Preview catalogue CSV** in the Products tab, paste UTF-8 CSV
or upload a file under 32 KB, and check up to 100 variant rows. The example in
the screen shows the exact header and how to quote a product name containing a
comma. A size and colour are required; use `NA` when they do not apply. Each
style’s rows should share its name and introduce distinct size/colour pairs.
Decimal prices and leading barcode zeroes are retained. Existing and reserved
identifiers are checked across the owner's business, not just its selected shop.

Preview neither creates products nor reserves identifiers. After reviewing a clean
file, choose **Create styles and variants** to save it atomically. Any conflict
found while saving rejects the complete batch. If the response is lost, retry the
same reviewed batch without changing the file. Opening stock is separate.

## Print an existing variant barcode

Open an active product variant and choose its **Barcode label**. Select an
assigned barcode alias (the first is shown by default). The label includes the
product, exact SKU, size/colour, and barcode text. It uses Code 128 through
[JsBarcode](https://github.com/lindell/JsBarcode). No new alias is generated.
Check a single physical print with your scanner and chosen paper width before
printing a batch. The browser preview and SVG render are tested; physical
printer/scanner compatibility has not been verified.
