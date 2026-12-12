import { useEffect, useRef, useState } from "react";
import { PackagePlus, Search, X } from "lucide-react";
import { api, money, useTask, type Row, type State } from "./lib";

export function ProductPhoto({ product }: { product: Row }) {
  return product.image ? (
    <img
      className="bill-photo"
      loading="lazy"
      alt=""
      src={"/api/file/" + encodeURIComponent(product.image)}
      onError={(e) => (e.currentTarget.hidden = true)}
    />
  ) : null;
}

export function variantLabel(v: Row) {
  return [v.size, v.colour, v.sku].filter(Boolean).join(" · ");
}

export function available(v: Row, qty = 0) {
  const scale = v.scale ?? 1;
  return Math.max(0, Math.round((v.stock - qty) * scale) / scale);
}

export function ItemDialog({
  s,
  variants,
  quantities,
  create,
  initial,
  close,
  add,
  reload,
}: {
  s: State;
  variants: Row[];
  quantities: Map<string, number>;
  create: boolean;
  initial: string;
  close: () => void;
  add: (v: Row) => void;
  reload: () => Promise<void>;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [creating, setCreating] = useState(create);
  const [filter, setFilter] = useState(initial);
  const [limit, setLimit] = useState(50);
  const [sku] = useState(
    () => "SB-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
  );
  const [saved, setSaved] = useState<{
    id: string;
    key: string;
    qty: number;
  }>();
  const task = useTask();
  const allowed = ["owner", "manager"].includes(s.user.role);
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    modal.current?.querySelector("input")?.focus();
  }, [creating]);
  const terms = filter.toLowerCase().trim().split(/\s+/);
  const matches = variants.filter((p) => {
    const text = [
      p.name,
      p.brand,
      p.category,
      p.sku,
      p.barcode,
      p.colour,
      p.size,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  // The opening document can be retried independently if the connection drops.
  async function save(data: FormData) {
    if (!navigator.onLine)
      throw Error("Connect to the internet to create a product.");
    const text = (field: string) => String(data.get(field) ?? "").trim();
    const amount = (field: string) => Math.round(Number(text(field)) * 100);
    let product = saved;
    if (!product) {
      const price = amount("price");
      const mrp = text("mrp") ? amount("mrp") : price;
      if (mrp < price) throw Error("MRP must be at least the selling price.");
      const code = text("sku"),
        barcode = text("barcode");
      if (
        s.products.some((p) =>
          [p.barcode, p.sku].some((c) => c && (c === code || c === barcode)),
        )
      )
        throw Error(
          "This SKU or barcode is already in use. Choose the existing product or use a different code.",
        );
      const result = await api("master/product", {
        name: text("name"),
        category: text("category"),
        department: "Unisex",
        hsn: text("hsn"),
        variants: [
          {
            sku: code,
            barcode,
            size: text("size"),
            colour: text("colour"),
            mrp,
            price,
            cost: amount("cost"),
            rate: amount("gst"),
            inclusive: true,
          },
        ],
      });
      product = {
        id: result.id,
        key: crypto.randomUUID(),
        qty: Number(text("stock")),
      };
      setSaved(product);
    }
    const fresh: State = await api(
      "state?view=Billing%2FNew%20bill&branch=" + encodeURIComponent(s.branch),
    );
    const variant = fresh.products.find((p) => p.product === product.id);
    if (!variant || fresh.branch !== s.branch)
      throw Error("Could not refresh this branch.");
    await api("doc", {
      kind: "opening",
      branch: s.branch,
      key: product.key,
      lines: [{ variant: variant.id, qty: product.qty }],
    });
    await reload();
    add({ ...variant, stock: product.qty });
  }
  return (
    <dialog
      ref={modal}
      className="item-dialog"
      aria-labelledby="item-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!task.busy) close();
      }}
    >
      <div className="picker-title">
        <h2 id="item-dialog-title">{creating ? "New product" : "Add item"}</h2>
        {!creating && allowed && (
          <button className="new-product" onClick={() => setCreating(true)}>
            <PackagePlus />
            New product
          </button>
        )}
        <button
          className="close-picker"
          disabled={task.busy}
          aria-label="Close"
          onClick={close}
        >
          <X />
        </button>
      </div>
      {creating && allowed ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            if (!task.busy) void task.run(() => save(data));
          }}
        >
          <fieldset disabled={task.busy || !!saved}>
            <label>
              Product name
              <input
                name="name"
                required
                defaultValue={/^\d+$/.test(filter) ? "" : filter}
              />
            </label>
            <label>
              Category
              <input name="category" required defaultValue="General" />
            </label>
            <label>
              SKU
              <input name="sku" required defaultValue={sku} />
            </label>
            <label>
              Barcode (optional)
              <input
                name="barcode"
                defaultValue={/^\d+$/.test(filter) ? filter : ""}
              />
            </label>
            <label>
              Size
              <input name="size" required defaultValue="One size" />
            </label>
            <label>
              Colour
              <input name="colour" />
            </label>
            <label>
              Selling price ₹ incl. GST
              <input type="number" name="price" required min=".01" step=".01" />
            </label>
            <label>
              MRP ₹
              <input
                type="number"
                name="mrp"
                min=".01"
                step=".01"
                placeholder="Same as price"
              />
            </label>
            <label>
              Cost per piece ₹
              <input type="number" name="cost" required min="0" step=".01" />
            </label>
            <label>
              Opening stock (pieces)
              <input
                type="number"
                name="stock"
                required
                min="1"
                max="100000"
                step="1"
              />
            </label>
            <label>
              GST %
              <input
                type="number"
                name="gst"
                required
                min="0"
                max="100"
                step=".01"
                defaultValue="0"
              />
            </label>
            <label>
              HSN (optional)
              <input name="hsn" />
            </label>
          </fieldset>
          <p>
            Enter the pieces on hand at this branch. Saving records stock
            immediately, even if you cancel the bill.
          </p>
          {task.error && (
            <p role="alert">
              {saved &&
                "Product saved. Retry to finish adding stock and refresh the bill. "}
              {task.error}
            </p>
          )}
          <div className="picker-footer">
            {!saved && (
              <button
                type="button"
                className="link"
                disabled={task.busy}
                onClick={() => setCreating(false)}
              >
                Browse items
              </button>
            )}
            <button className="primary" disabled={task.busy}>
              {task.busy ? "Saving…" : saved ? "Retry" : "Save & add one"}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="picker-filter">
            <Search />
            <input
              aria-label="Find item"
              placeholder="Name, size, colour, SKU or barcode"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setLimit(50);
                modal.current!.querySelector(".picker-results")!.scrollTop = 0;
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                const item =
                  matches.find(
                    (p) =>
                      p.barcode === filter.trim() || p.sku === filter.trim(),
                  ) ?? (matches.length === 1 ? matches[0] : null);
                if (item && available(item, quantities.get(item.id))) add(item);
              }}
            />
          </div>
          <div className="picker-results">
            {matches.slice(0, limit).map((p) => {
              const left = available(p, quantities.get(p.id));
              return (
                <button key={p.id} disabled={!left} onClick={() => add(p)}>
                  <ProductPhoto product={p} />
                  <span>
                    <strong>{p.name}</strong>
                    <small>{variantLabel(p)}</small>
                  </span>
                  <span>
                    <strong>{money(p.price)}</strong>
                    <small>
                      {left
                        ? left + " left"
                        : p.stock
                          ? "All in bill"
                          : "Out of stock"}
                    </small>
                  </span>
                </button>
              );
            })}
            {!matches.length && (
              <p>
                {variants.length ? "No matching items." : "No products yet."}
              </p>
            )}
            {matches.length > limit && (
              <button className="link" onClick={() => setLimit(limit + 50)}>
                Show more
              </button>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}
