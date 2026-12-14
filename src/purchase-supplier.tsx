import { useState, useRef, useImperativeHandle, type RefObject } from "react";
import type { Row } from "./lib";
import { wordInput } from "./word-input";
import { Search } from "lucide-react";

export type SupplierInput = {
  name: string;
  id: string;
  location: string;
  email: string;
  gstin: string;
  phone: string;
};
export const blankSupplier: SupplierInput = {
  name: "",
  id: "",
  location: "",
  email: "",
  gstin: "",
  phone: "",
};
export const normalizeName = (name: string) =>
  name.trim().replace(/\s+/g, " ").toLowerCase();

export function SupplierSearch({
  suppliers,
  value,
  change,
  shortcut,
  matched,
  ambiguous,
}: {
  suppliers: Row[];
  value: SupplierInput;
  change: (v: SupplierInput) => void;
  shortcut: RefObject<(() => void) | null>;
  matched?: Row;
  ambiguous: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [open, show] = useState(false),
    [cursor, point] = useState(-1),
    [forceNew, expand] = useState(false);
  useImperativeHandle(shortcut, () => () => {
    if (field.current?.matches(":disabled")) return;
    if (matched) change(blankSupplier);
    expand(true);
    field.current?.focus();
    field.current?.select();
    show(false);
  });
  const text = normalizeName(value.name);
  const hits = suppliers
    .filter((c) => normalizeName(c.name).includes(text))
    .slice(0, 20);
  const visible = open && !!hits.length;
  const creating = !matched && !ambiguous && (!!text || forceNew);
  function choose(c: Row) {
    change({ ...blankSupplier, id: c.id, name: c.name });
    show(false);
    point(-1);
    expand(false);
  }
  return (
    <>
      <div className="buy-supplier">
        <label htmlFor="buy-supplier-name">Supplier name</label>
        <div className="buy-lookup">
          <Search aria-hidden="true" />
          <input
            id="buy-supplier-name"
            role="combobox"
            autoComplete="off"
            aria-expanded={visible}
            aria-controls={visible ? "supplier-options" : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              visible && cursor >= 0 ? "supplier-option-" + cursor : undefined
            }
            ref={field}
            maxLength={140}
            value={value.name}
            placeholder="Search or type a new supplier"
            {...wordInput((name) => {
              change({ ...value, id: "", name });
              point(-1);
              show(true);
            })}
            onFocus={() => show(true)}
            onClick={() => show(true)}
            onBlur={() => {
              show(false);
              point(-1);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                show(false);
                point(-1);
              }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                show(true);
                const next = Math.min(
                  hits.length - 1,
                  Math.max(0, cursor + (e.key === "ArrowDown" ? 1 : -1)),
                );
                point(next);
                requestAnimationFrame(() =>
                  document
                    .getElementById("supplier-option-" + next)
                    ?.scrollIntoView({ block: "nearest" }),
                );
              }
              if (e.key === "Enter") {
                e.preventDefault();
                if (visible && hits[cursor]) choose(hits[cursor]);
                else if (matched) choose(matched);
                else show(false);
              }
            }}
          />
          {visible && (
            <div
              id="supplier-options"
              role="listbox"
              aria-label="Matching suppliers"
            >
              {hits.map((c, i) => (
                <button
                  key={c.id}
                  id={"supplier-option-" + i}
                  role="option"
                  type="button"
                  tabIndex={-1}
                  aria-selected={cursor === i}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(c)}
                >
                  <strong>{c.name}</strong>
                  <small>
                    {[c.location, c.phone, c.gstin].filter(Boolean).join(" · ")}
                  </small>
                </button>
              ))}
            </div>
          )}
        </div>
        {ambiguous && (
          <small>Choose the correct supplier from the matches.</small>
        )}
      </div>
      {creating && (
        <div className="buy-new-party">
          <strong>New supplier · saved with this purchase</strong>
          <label>
            Address
            <input
              maxLength={400}
              value={value.location}
              {...wordInput((location) => change({ ...value, location }))}
            />
          </label>
          <label>
            Email
            <input
              type="email"
              maxLength={254}
              value={value.email}
              onChange={(e) => change({ ...value, email: e.target.value })}
            />
          </label>
          <label>
            Phone (optional)
            <input
              type="tel"
              maxLength={16}
              value={value.phone}
              onChange={(e) => change({ ...value, phone: e.target.value })}
            />
          </label>
          <label>
            GSTIN (optional)
            <input
              maxLength={15}
              value={value.gstin}
              onChange={(e) =>
                change({ ...value, gstin: e.target.value.toUpperCase() })
              }
            />
          </label>
        </div>
      )}
      {matched &&
        (matched.location ||
          matched.phone ||
          matched.email ||
          matched.gstin) && (
          <small className="buy-contact">
            {[matched.location, matched.email, matched.phone, matched.gstin]
              .filter(Boolean)
              .join(" · ")}
          </small>
        )}
    </>
  );
}
