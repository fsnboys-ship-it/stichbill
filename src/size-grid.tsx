import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Search, X } from "lucide-react";
import { money, type Row } from "./lib";
import { available, findItems, useCatalogue } from "./item-search";

export type SizeEntry = { item: Row; qty: number; cost: number };
const order = [
  "XXXS",
  "XXS",
  "XS",
  "S",
  "M",
  "L",
  "XL",
  "XXL",
  "2XL",
  "XXXL",
  "3XL",
  "4XL",
  "5XL",
  "6XL",
];
function bySize(a: string, b: string) {
  const i = order.indexOf(a.toUpperCase()),
    j = order.indexOf(b.toUpperCase());
  return i - j || a.localeCompare(b, "en", { numeric: true });
}
export function SizeGrid({
  variants,
  quantities,
  onAdd,
  close,
  purchase = false,
  initial = "",
}: {
  variants: Row[];
  quantities: Map<string, number>;
  onAdd: (entries: SizeEntry[]) => void;
  close: () => void;
  purchase?: boolean;
  initial?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [filter, search] = useState(initial),
    [product, pick] = useState(""),
    [limit, more] = useState(30);
  const [counts, count] = useState<Record<string, string>>({}),
    [costs, price] = useState<Record<string, string>>({});
  const catalogue = useCatalogue(variants);
  const groups = useMemo(() => {
    const map = new Map<string, Row[]>();
    for (const v of variants) {
      if ((v.scale ?? 1) !== 1) continue;
      if (!map.has(v.product)) map.set(v.product, []);
      map.get(v.product)!.push(v);
    }
    return map;
  }, [variants]);
  const styles = useMemo(
    () =>
      Array.from(
        new Set(findItems(catalogue, filter).map((v) => v.product)),
      ).filter((id) => groups.has(id)),
    [catalogue, filter, groups],
  );
  const items = groups.get(product) ?? [];
  const sizes = Array.from(new Set<string>(items.map((v) => v.size))).sort(
    bySize,
  );
  const colours = Array.from(new Set<string>(items.map((v) => v.colour)));
  const entries = items
    .filter((v) => Number(counts[v.id]) > 0)
    .map((item) => ({
      item,
      qty: Number(counts[item.id]),
      cost: Math.round(Number(costs[item.id] ?? item.cost / 100) * 100),
    }));
  const total = entries.reduce((t, x) => t + x.qty, 0);
  const overLimit =
    quantities.size + entries.filter((x) => !quantities.has(x.item.id)).length >
    100;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector<HTMLInputElement>("input:enabled")?.focus();
  }, [product]);
  return (
    <dialog
      ref={dialog}
      className="item-dialog size-dialog"
      aria-label="Size grid"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="picker-title">
        {product && (
          <button
            aria-label="Back to styles"
            onClick={() => {
              pick("");
              count({});
              price({});
            }}
          >
            <ChevronLeft />
          </button>
        )}
        <h2>{items[0]?.name ?? "Size grid"}</h2>
        <button className="close-picker" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {!product ? (
        <>
          <div className="picker-filter">
            <Search />
            <input
              aria-label="Find a style"
              value={filter}
              placeholder="Search styles, brands or product codes"
              onChange={(e) => {
                search(e.target.value);
                more(30);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && styles.length === 1) {
                  e.preventDefault();
                  pick(styles[0]);
                }
              }}
            />
          </div>
          <div className="picker-results">
            {styles.slice(0, limit).map((id) => {
              const group = groups.get(id)!,
                v = group[0];
              return (
                <button key={id} onClick={() => pick(id)}>
                  <span>
                    <strong>{v.name}</strong>
                    <small>
                      {[v.brand, v.category, v.sku].filter(Boolean).join(" · ")}
                    </small>
                  </span>
                  <span>
                    {group.length} {group.length === 1 ? "option" : "options"}
                  </span>
                </button>
              );
            })}
            {!styles.length && (
              <p>
                No matching whole-unit styles. Use the item search for fabric
                sold by length.
              </p>
            )}
            {styles.length > limit && (
              <button className="link" onClick={() => more(limit + 30)}>
                Show more
              </button>
            )}
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (entries.length && !overLimit) onAdd(entries);
          }}
        >
          <p>
            {purchase
              ? "Enter quantities received and check the unit cost for each size."
              : "Enter the quantities to add. Stock shown excludes items already in this bill."}
          </p>
          <div className="matrix-scroll">
            <table>
              <thead>
                <tr>
                  <th>Colour</th>
                  {sizes.map((size) => (
                    <th key={size}>{size || "One size"}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {colours.map((c) => (
                  <tr key={c}>
                    <th>{c || "Standard"}</th>
                    {sizes.map((size) => {
                      const matches = items.filter(
                        (v) => v.size === size && v.colour === c,
                      );
                      return (
                        <td key={size}>
                          {!matches.length
                            ? "—"
                            : matches.map((v) => {
                                const left = purchase
                                  ? v.stock
                                  : available(v, quantities.get(v.id));
                                const disabled = purchase
                                  ? quantities.has(v.id)
                                  : !left;
                                return (
                                  <div
                                    key={v.id}
                                    className="matrix-cell"
                                    title={v.sku}
                                  >
                                    {matches.length > 1 && (
                                      <small>{v.sku}</small>
                                    )}
                                    <small>
                                      {disabled
                                        ? purchase
                                          ? "In draft"
                                          : "None left"
                                        : left +
                                          (purchase ? " on hand" : " left")}
                                    </small>
                                    {!purchase && <b>{money(v.price)}</b>}
                                    <input
                                      aria-label={"Add quantity " + v.sku}
                                      type="number"
                                      inputMode="numeric"
                                      min="0"
                                      step="1"
                                      max={purchase ? 100000 : left}
                                      disabled={disabled}
                                      placeholder="0"
                                      value={counts[v.id] ?? ""}
                                      onChange={(e) =>
                                        count({
                                          ...counts,
                                          [v.id]: e.target.value,
                                        })
                                      }
                                    />
                                    {purchase && !disabled && (
                                      <label>
                                        Cost ₹
                                        <input
                                          aria-label={"Unit cost " + v.sku}
                                          required={Number(counts[v.id]) > 0}
                                          min="0"
                                          step=".01"
                                          type="number"
                                          value={costs[v.id] ?? v.cost / 100}
                                          onChange={(e) =>
                                            price({
                                              ...costs,
                                              [v.id]: e.target.value,
                                            })
                                          }
                                        />
                                      </label>
                                    )}
                                  </div>
                                );
                              })}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {overLimit && (
            <p role="alert">Use up to 100 different items per document.</p>
          )}
          <div className="matrix-footer">
            <strong>
              {total} {total === 1 ? "unit" : "units"}
            </strong>
            <button className="primary" disabled={!entries.length || overLimit}>
              {purchase ? "Add to purchase" : "Add to bill"}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
