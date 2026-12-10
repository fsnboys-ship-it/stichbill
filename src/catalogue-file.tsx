import { useState } from "react";
import { z } from "zod";
import { api, useTask, type Row, type State } from "./lib";

const text = z.string().trim().min(1).max(140);
const amount = z.number().int().min(0).max(1e9);
const style = z.object({
  name: text,
  category: text,
  department: text,
  brand: z.string(),
  hsn: z.string(),
  description: z.string(),
  unit: text,
  scale: z.union([
    z.literal(1),
    z.literal(10),
    z.literal(100),
    z.literal(1000),
  ]),
  style_active: z.boolean(),
  variants: z
    .array(
      z.object({
        sku: text,
        barcode: z.string().nullable(),
        size: text,
        colour: z.string().trim().max(140).default(""),
        mrp: amount,
        cost: amount,
        price: amount,
        rate: amount.max(10000),
        inclusive: z.boolean(),
        low: amount,
        active: z.boolean(),
      }),
    )
    .min(1)
    .max(100),
});
const catalogue = z.object({
  format: z.literal("stitchbill-catalogue-v1"),
  styles: z.array(style),
});
type Style = z.infer<typeof style>;
async function readStyles(branch: string) {
  const styles = new Map<string, Style>();
  for (let offset = 0; ; offset += 50) {
    const page = await api(
      "list/catalogue?branch=" + branch + "&offset=" + offset,
    );
    for (const p of page.items as Row[]) {
      let product = styles.get(p.product);
      if (!product) {
        product = {
          name: p.name,
          category: p.category,
          department: p.department,
          brand: p.brand,
          hsn: p.hsn,
          description: p.description,
          unit: p.unit,
          scale: p.scale,
          style_active: !!p.style_active,
          variants: [],
        };
        styles.set(p.product, product);
      }
      product.variants.push({
        sku: p.sku,
        barcode: p.barcode,
        size: p.size,
        colour: p.colour,
        mrp: p.mrp,
        cost: p.cost,
        price: p.price,
        rate: p.rate,
        inclusive: !!p.inclusive,
        low: p.low,
        active: !!p.active,
      });
    }
    if (!page.more) return Array.from(styles.values());
  }
}
export function CatalogueFile({
  s,
  reload,
}: {
  s: State;
  reload: () => Promise<void>;
}) {
  const task = useTask(),
    [file, select] = useState<File | null>(null),
    [notice, notify] = useState("");
  async function download() {
    const styles = await readStyles(s.branch);
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            { format: "stitchbill-catalogue-v1", styles },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "stitchbill-catalogue.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function upload() {
    if (!file) return;
    if (file.size > 10_000_000) throw Error("Choose a catalogue under 10 MB");
    const { styles } = catalogue.parse(JSON.parse(await file.text()));
    const existing = new Set(
      (await readStyles(s.branch)).flatMap((p) => p.variants.map((v) => v.sku)),
    );
    const listed = new Set<string>();
    for (const p of styles)
      for (const v of p.variants) {
        if (listed.has(v.sku)) throw Error("Repeated SKU in file: " + v.sku);
        listed.add(v.sku);
      }
    let saved = 0,
      skipped = 0;
    for (const product of styles) {
      const matches = product.variants.filter((v) =>
        existing.has(v.sku),
      ).length;
      if (matches === product.variants.length) {
        skipped++;
        continue;
      }
      if (matches)
        throw Error(
          "Some SKUs already exist for " +
            product.name +
            ". Review this style before importing.",
        );
      await api("master/product", product);
      saved++;
      notify(saved + " styles added. " + skipped + " existing styles skipped.");
    }
    notify(saved + " styles added. " + skipped + " existing styles skipped.");
    await reload();
  }
  return (
    <details>
      <summary>Import or export product details</summary>
      <p>
        The catalogue file includes prices, costs and variants. Photos and
        branch stock are stored separately. Import adds new styles and skips
        existing SKUs.
      </p>
      <button disabled={task.busy} onClick={() => task.run(download)}>
        Export product file
      </button>
      <label>
        Catalogue file
        <input
          type="file"
          accept=".json"
          onChange={(e) => {
            select(e.target.files?.[0] ?? null);
            notify("");
          }}
        />
      </label>
      <button disabled={!file || task.busy} onClick={() => task.run(upload)}>
        Import product file
      </button>
      <p role="status">
        {notice} {task.error}
      </p>
    </details>
  );
}
