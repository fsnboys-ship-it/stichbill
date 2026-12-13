import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { money, type Row } from "./lib";
import {
  available,
  variantLabel,
  findItems,
  useCatalogue,
} from "./item-search";
export function ItemDialog({
  variants,
  quantities,
  grid,
  close,
  add,
}: {
  variants: Row[];
  quantities: Map<string, number>;
  grid: (filter: string) => void;
  close: () => void;
  add: (v: Row) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(50);
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    modal.current?.querySelector("input")?.focus();
  }, []);
  const catalogue = useCatalogue(variants);
  const matches = findItems(catalogue, filter);
  return (
    <dialog
      ref={modal}
      className="item-dialog"
      aria-labelledby="item-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="picker-title">
        <h2 id="item-dialog-title">Add item</h2>
        <button className="close-picker" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      <div className="picker-filter">
        <Search />
        <input
          aria-label="Find item"
          placeholder="Item, size, colour or code"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(50);
            modal.current!.querySelector(".picker-results")!.scrollTop = 0;
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            const item =
              matches.find((p) => p.sku === filter.trim()) ??
              (matches.length === 1 ? matches[0] : null);
            if (item && available(item, quantities.get(item.id))) add(item);
          }}
        />
        <button
          type="button"
          className="grid-trigger"
          onClick={() => grid(filter)}
        >
          Size grid
        </button>
      </div>
      <div className="picker-results">
        {matches.slice(0, limit).map((p) => {
          const left = available(p, quantities.get(p.id));
          return (
            <button key={p.id} disabled={!left} onClick={() => add(p)}>
              <span>
                <strong>{p.name}</strong>
                <small>
                  {[p.brand, variantLabel(p)].filter(Boolean).join(" · ")}
                </small>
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
          <p>{variants.length ? "No matching items." : "No products yet."}</p>
        )}
        {matches.length > limit && (
          <button className="link" onClick={() => setLimit(limit + 50)}>
            Show more
          </button>
        )}
      </div>
    </dialog>
  );
}
