import { useMemo, type RefObject } from "react";
import { Trash2, Plus, Minus, Package, Shirt, Scissors } from "lucide-react";
import { money, type Row } from "./lib";
import { available, ProductPhoto } from "./bill-items";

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
  update,
  remove,
}: {
  variants: Row[];
  lines: (CartLine & Row)[];
  totals: number[];
  quantities: Map<string, number>;
  canPrice: boolean;
  ready: boolean;
  next: RefObject<HTMLSelectElement | null>;
  add: (product: Row) => void;
  update: (id: string, values: Partial<CartLine>) => void;
  remove: (id: string) => void;
}) {
  const styles = useMemo(() => {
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
    return Array.from(grouped, ([id, sizes]) => ({
      id,
      sizes,
      name: duplicates.has(sizes[0].name)
        ? sizes[0].name + " · " + sizes[0].sku
        : sizes[0].name,
    }));
  }, [variants]);
  const options = useMemo(
    () =>
      styles.map(({ id, name, sizes }) => {
        const canAdd = sizes.some(
          (v) => available(v, quantities.get(v.id)) > 0,
        );
        return (
          <option value={id} key={id} disabled={!canAdd}>
            {name}
            {canAdd
              ? ""
              : sizes.some((v) => v.stock > 0)
                ? " (all in bill)"
                : " (out of stock)"}
          </option>
        );
      }),
    [styles, quantities],
  );

  function focusRow(id: string, size = true) {
    requestAnimationFrame(() => {
      const row = document.getElementById("bill-row-" + id);
      const field =
        (size &&
          row?.querySelector<HTMLElement>(".bill-size select:enabled")) ||
        row?.querySelector<HTMLInputElement>(".bill-quantity input");
      field?.focus();
    });
  }
  function addStyle(id: string) {
    const style = styles.find((s) => s.id === id);
    if (!style) return;
    const choices = style.sizes.filter(
      (v) => available(v, quantities.get(v.id)) > 0,
    );
    const choice = choices.find((v) => !quantities.has(v.id)) ?? choices[0];
    if (!choice) return;
    add(choice);
    focusRow(choice.id, !quantities.has(choice.id));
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
          const style = styles.find((s) => s.id === l.product);
          const sizes = style?.sizes ?? [];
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
            focusRow(v.id, false);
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
                <select
                  aria-label={"Item name row " + (index + 1)}
                  value={style?.id ?? ""}
                  onChange={(e) => {
                    const v = styles
                      .find((s) => s.id === e.target.value)
                      ?.sizes.find(
                        (v) => !quantities.has(v.id) && v.stock >= l.qty,
                      );
                    if (v) replace(v);
                  }}
                >
                  {!style && <option value="">Unavailable item</option>}
                  {styles.map((s) => (
                    <option
                      key={s.id}
                      value={s.id}
                      disabled={
                        s.id !== style?.id &&
                        !s.sizes.some(
                          (v) => !quantities.has(v.id) && v.stock >= l.qty,
                        )
                      }
                    >
                      {s.name}
                    </option>
                  ))}
                </select>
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
            <Plus aria-hidden="true" />
            <select
              ref={next}
              aria-label="Select item"
              aria-keyshortcuts="F2"
              value=""
              disabled={!ready || !styles.length}
              onChange={(e) => addStyle(e.target.value)}
            >
              <option value="" disabled>
                {styles.length ? "Select item" : "No products yet"}
              </option>
              {options}
            </select>
          </div>
          <span role="cell" />
          <span role="cell" />
          <span role="cell" />
          <span role="cell" />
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
