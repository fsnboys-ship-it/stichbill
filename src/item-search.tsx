import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { Search } from "lucide-react";
import { money, type Row } from "./lib";

// Build the search text once per catalogue, shared by all editable rows.
export function useCatalogue(variants: Row[]) {
  return useMemo(
    () =>
      variants.map((v) => ({
        v,
        code: String(v.sku).toLowerCase(),
        size: String(v.size).toLowerCase(),
        text: [
          v.name,
          v.brand,
          v.category,
          v.sku,
          v.colour,
          v.size,
          v.description,
        ]
          .join(" ")
          .toLowerCase(),
      })),
    [variants],
  );
}
type Catalogue = ReturnType<typeof useCatalogue>;
export function findItems(catalogue: Catalogue, query: string) {
  const key = query.trim().toLowerCase();
  if (!key) return catalogue.map((x) => x.v);
  const exact = catalogue.filter((x) => x.code === key);
  if (exact.length) return exact.map((x) => x.v);
  const words = key.split(/\s+/);
  // Short sizes such as M must not also match the M in "Men" or "Medium blue".
  const size = words.find((w) => /^(?:x{0,4}[sl]|m|[2-6]xl|\d{2})$/.test(w));
  const hits = catalogue.filter((x) => words.every((w) => x.text.includes(w)));
  const sized = size ? hits.filter((x) => x.size === size) : [];
  return (
    sized.length
      ? sized
      : hits.filter(
          (x) =>
            !size ||
            (words.length === 1 && x.code.startsWith(size)) ||
            x.size.split(/[^a-z0-9]+/).includes(size),
        )
  ).map((x) => x.v);
}
export function available(v: Row, qty = 0) {
  const scale = v.scale ?? 1;
  return Math.max(0, Math.round((v.stock - qty) * scale) / scale);
}
export function variantLabel(v: Row) {
  return [v.size, v.colour, v.sku].filter(Boolean).join(" · ");
}
export function ItemSearch({
  catalogue,
  quantities,
  label,
  inputRef,
  selected,
  required = 1,
  purchase = false,
  onPick,
  disabled = false,
}: {
  catalogue: Catalogue;
  quantities: Map<string, number>;
  label: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  selected?: Row;
  required?: number;
  purchase?: boolean;
  onPick: (item: Row) => void;
  disabled?: boolean;
}) {
  const internal = useRef<HTMLInputElement>(null),
    ref = inputRef ?? internal;
  const id = useId(),
    list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState(""),
    [open, show] = useState(false),
    [cursor, setCursor] = useState(-1),
    [limit, setLimit] = useState(20);
  const results = useMemo(
    () => (open ? findItems(catalogue, query) : []),
    [catalogue, query, open],
  );
  const left = (v: Row) => available(v, quantities.get(v.id));
  const blocked = (v: Row) =>
    purchase
      ? quantities.has(v.id)
      : selected
        ? v.id !== selected.id && (quantities.has(v.id) || v.stock < required)
        : !left(v);
  const index =
    cursor >= 0 && cursor < results.length && !blocked(results[cursor])
      ? cursor
      : results.findIndex((v) => !blocked(v));
  const start = Math.max(0, index - 6);
  function hide() {
    show(false);
    setQuery("");
    setLimit(20);
    setCursor(-1);
  }
  function choose(v: Row) {
    if (blocked(v)) return;
    hide();
    if (v.id !== selected?.id) onPick(v);
  }
  useLayoutEffect(() => {
    const popup = list.current,
      field = ref.current;
    if (!open || !popup || !field) return;
    function position() {
      const b = field!.getBoundingClientRect();
      const w = Math.min(Math.max(b.width, 428), window.innerWidth - 20);
      const below = window.innerHeight - b.bottom;
      const flip = below < 245 && b.top > below;
      Object.assign(popup!.style, {
        width: w + "px",
        left: Math.max(10, Math.min(b.left, window.innerWidth - w - 10)) + "px",
        maxHeight:
          Math.min(340, Math.max(86, (flip ? b.top : below) - 16)) + "px",
        top: flip ? "auto" : b.bottom + 5 + "px",
        bottom: flip ? window.innerHeight - b.top + 5 + "px" : "auto",
      });
    }
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open, ref]);
  useLayoutEffect(() => {
    if (list.current) {
      const el = list.current.querySelector<HTMLElement>(
        '[aria-selected="true"]',
      );
      if (el) el.scrollIntoView({ block: "nearest" });
      else list.current.scrollTop = 0;
    }
  }, [index, query, open, start]);
  return (
    <div className={"item-search" + (selected ? " has-choice" : "")}>
      {!selected && <Search aria-hidden="true" />}
      <input
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-autocomplete="list"
        aria-activedescendant={
          open && index >= 0 ? id + "-" + index : undefined
        }
        ref={ref}
        aria-label={label}
        aria-keyshortcuts={inputRef ? "F2" : undefined}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        placeholder={
          disabled && !catalogue.length
            ? "No products yet"
            : "Type item, size, colour or code"
        }
        value={
          open
            ? query
            : selected
              ? (selected.name ?? "Unavailable item") +
                (purchase ? " · " + variantLabel(selected) : "")
              : ""
        }
        onFocus={(e) => e.target.select()}
        onClick={() => {
          if (!open) show(true);
        }}
        onBlur={hide}
        onChange={(e) => {
          setQuery(e.target.value);
          setLimit(20);
          show(true);
          setCursor(-1);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") {
            e.preventDefault();
            hide();
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            if (!open) show(true);
            else if (index >= 0) choose(results[index]);
          } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) {
              show(true);
              return;
            }
            const step = e.key === "ArrowDown" ? 1 : -1;
            for (let i = index + step; i >= 0 && i < results.length; i += step)
              if (!blocked(results[i])) {
                setCursor(i);
                break;
              }
          }
        }}
      />
      {open &&
        createPortal(
          <div
            className="item-matches"
            role="listbox"
            aria-label="Matching items"
            id={id}
            ref={list}
            onMouseDown={(e) => e.preventDefault()}
            onScroll={(e) => {
              const el = e.currentTarget;
              if (
                el.scrollTop + el.clientHeight >= el.scrollHeight - 24 &&
                start + limit < results.length
              )
                setLimit((n) => n + 20);
            }}
          >
            {results.slice(start, start + limit).map((v, n) => {
              const used = quantities.has(v.id),
                qty = purchase ? v.stock : left(v);
              return (
                <div
                  key={v.id}
                  role="option"
                  id={id + "-" + (start + n)}
                  aria-selected={start + n === index}
                  aria-disabled={blocked(v)}
                  onClick={() => choose(v)}
                >
                  <span>
                    <strong>{v.name}</strong>
                    <small>
                      {[v.brand, variantLabel(v)].filter(Boolean).join(" · ")}
                    </small>
                  </span>
                  <span>
                    <strong>{money(purchase ? v.cost : v.price)}</strong>
                    <small>
                      {used && (purchase || selected)
                        ? "Already added"
                        : qty > 0
                          ? qty +
                            " " +
                            (v.unit === "piece" ? "pcs" : v.unit) +
                            " left"
                          : used
                            ? "All in bill"
                            : "Out of stock"}
                    </small>
                  </span>
                </div>
              );
            })}
            <div className="match-info">
              {!results.length
                ? "No matching items"
                : results.length > 20
                  ? results.length + " matches · Type more to narrow the list"
                  : results.length +
                    " matching " +
                    (results.length === 1 ? "item" : "items")}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
