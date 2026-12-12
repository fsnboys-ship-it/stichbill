import { useMemo, type RefObject } from "react";
import {
  Trash2,
  Plus,
  Minus,
  Package,
  Shirt,
  Scissors,
  Table2,
} from "lucide-react";
import { money, type Row } from "./lib";
import { ProductPhoto } from "./bill-items";
import { ItemSearch, useCatalogue } from "./item-search";

export type CartLine = {
  variant: string;
  qty: number;
  discount: number;
  priceOverride?: number;
};

export function BillTable({
  variants,
  lines,
  totals,
  quantities,
  canPrice,
  ready,
  next,
  add,
  grid,
  update,
  remove,
}: {
  variants: Row[];
  lines: (CartLine & Row)[];
  totals: number[];
  quantities: Map<string, number>;
  canPrice: boolean;
  ready: boolean;
  next: RefObject<HTMLInputElement | null>;
  add: (product: Row) => void;
  grid: () => void;
  update: (id: string, values: Partial<CartLine>) => void;
  remove: (id: string) => void;
}) {
  const { styles, duplicates } = useMemo(() => {
    const grouped = new Map<string, Row[]>();
    for (const v of variants) {
      if (!grouped.has(v.product)) grouped.set(v.product, []);
      grouped.get(v.product)!.push(v);
    }
    const names = new Set<string>(),
      duplicates = new Set<string>();
    for (const [v] of grouped.values()) {
      if (names.has(v.name)) duplicates.add(v.name);
      names.add(v.name);
    }
    return { styles: grouped, duplicates };
  }, [variants]);
  const catalogue = useCatalogue(variants);
  function focusRow(id: string) {
    requestAnimationFrame(() => {
      const row = document.getElementById("bill-row-" + id);
      row?.querySelector<HTMLInputElement>(".bill-quantity input")?.focus();
    });
  }
  const pieces = lines
    .filter(
      (l) =>
        (l.scale ?? 1) === 1 &&
        ["piece", "pieces", "pcs"].includes(l.unit ?? "piece"),
    )
    .reduce((sum, l) => sum + l.qty, 0);
  return (
    <>
      <div className="textile-grid" role="table" aria-label="Bill items">
        <div className="bill-column-head" role="row">
          {["No.", "Item name", "Size", "Qty", "Rate", "Amount"].map((h) => (
            <span key={h} role="columnheader">
              {h}
            </span>
          ))}
        </div>
        {lines.map((l, index) => {
          const sizes = styles.get(l.product) ?? [];
          const piece = ["piece", "pieces", "pcs"].includes(l.unit ?? "piece");
          const Icon = piece ? Shirt : (l.scale ?? 1) > 1 ? Scissors : Package;
          const stepper = piece && (l.scale ?? 1) === 1;

          const label = (v: Row) =>
            [v.size, v.colour].filter(Boolean).join(" · ") || "—";
          const replace = (v: Row) => {
            update(l.variant, {
              variant: v.id,
              priceOverride: undefined,
              discount: 0,
            });
            focusRow(v.id);
          };
          return (
            <div
              key={l.variant}
              id={"bill-row-" + l.variant}
              className="cartline"
              role="row"
              onKeyDown={(e) => {
                if (
                  e.key !== "Enter" ||
                  !(e.target instanceof HTMLInputElement)
                )
                  return;
                e.preventDefault();
                if (!e.target.reportValidity()) return;
                const rate =
                  e.currentTarget.querySelector<HTMLInputElement>(
                    ".bill-rate input",
                  );
                (rate && rate !== e.target ? rate : next.current)?.focus();
              }}
            >
              <span role="cell">{index + 1}</span>
              <div role="cell" className="item-name">
                {l.image ? (
                  <ProductPhoto product={l} />
                ) : (
                  <span className="product-mark" aria-hidden="true">
                    <Icon />
                  </span>
                )}
                <ItemSearch
                  label={"Item name row " + (index + 1)}
                  catalogue={catalogue}
                  selected={
                    duplicates.has(l.name)
                      ? {
                          ...l,
                          name: [l.name, l.brand, l.sku]
                            .filter(Boolean)
                            .join(" · "),
                        }
                      : l
                  }
                  quantities={quantities}
                  required={l.qty}
                  onPick={replace}
                />
              </div>
              <div role="cell" className="bill-size">
                <select
                  aria-label={"Size and colour " + (l.sku ?? l.variant)}
                  value={l.variant}
                  disabled={sizes.length <= 1}
                  onChange={(e) => {
                    const v = sizes.find((v) => v.id === e.target.value);
                    if (v) replace(v);
                  }}
                >
                  {sizes.map((v) => {
                    const inBill = v.id !== l.variant && quantities.has(v.id);
                    const unavailable = l.qty > v.stock;
                    return (
                      <option
                        key={v.id}
                        value={v.id}
                        disabled={inBill || unavailable}
                      >
                        {label(v)}
                        {sizes.some(
                          (o) => o.id !== v.id && label(o) === label(v),
                        )
                          ? " · " + v.sku
                          : ""}
                        {inBill
                          ? " (in bill)"
                          : unavailable
                            ? " (" + v.stock + " left)"
                            : ""}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div role="cell" className="bill-quantity" data-label="Qty">
                <div className="qty-stepper">
                  {stepper && (
                    <button
                      disabled={l.qty <= 1}
                      aria-label={"Subtract one " + l.sku}
                      onClick={() => update(l.variant, { qty: l.qty - 1 })}
                    >
                      <Minus />
                    </button>
                  )}
                  <input
                    aria-label={"Quantity " + l.sku}
                    type="number"
                    min={1 / (l.scale ?? 1)}
                    step={1 / (l.scale ?? 1)}
                    max={l.stock}
                    required
                    value={l.qty || ""}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) =>
                      update(l.variant, { qty: Number(e.target.value) })
                    }
                  />
                  {stepper && (
                    <button
                      disabled={!l.stock || l.qty >= l.stock}
                      aria-label={"Add one " + l.sku}
                      onClick={() => update(l.variant, { qty: l.qty + 1 })}
                    >
                      <Plus />
                    </button>
                  )}
                </div>
                {l.unit && !piece && <small>{l.unit}</small>}
              </div>
              <div role="cell" className="bill-rate" data-label="Rate">
                {canPrice ? (
                  <>
                    <span>₹</span>
                    <input
                      aria-label={"Unit price " + l.sku}
                      type="number"
                      step=".01"
                      min="0"
                      value={(l.price ?? 0) / 100}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) =>
                        update(l.variant, {
                          priceOverride: Math.round(
                            Number(e.target.value) * 100,
                          ),
                        })
                      }
                    />
                  </>
                ) : (
                  money(l.price ?? 0)
                )}
              </div>
              <div role="cell" className="bill-amount" data-label="Amount">
                <strong className="line-amount">
                  {totals[index] === undefined ? "—" : money(totals[index])}
                </strong>
                <button
                  className="remove-item"
                  aria-label={"Remove " + (l.sku || l.variant)}
                  onClick={() => remove(l.variant)}
                >
                  <Trash2 />
                </button>
              </div>
            </div>
          );
        })}
        <div className="next-item" role="row">
          <span role="cell">{lines.length + 1}</span>
          <div role="cell">
            <ItemSearch
              label="Select item"
              inputRef={next}
              catalogue={catalogue}
              quantities={quantities}
              disabled={!ready || !variants.length}
              onPick={(v) => {
                add(v);
                focusRow(v.id);
              }}
            />
            <button
              className="grid-trigger"
              type="button"
              disabled={!ready || !variants.length}
              onClick={grid}
            >
              <Table2 />
              Size grid
            </button>
          </div>
        </div>
      </div>
      {!!lines.length && (
        <div className="line-count">
          <span>{pieces > 0 ? pieces + " pcs" : ""}</span>
          <span>
            {lines.length} bill {lines.length === 1 ? "line" : "lines"}
          </span>
        </div>
      )}
    </>
  );
}
