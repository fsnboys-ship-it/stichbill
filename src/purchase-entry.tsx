import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  FileText,
  PackageOpen,
  Plus,
  Save,
  Table2,
  Trash2,
} from "lucide-react";
import { businessDay } from "../shared/business-date";
import { quote } from "../worker/pricing";
import { ItemSearch, useCatalogue } from "./item-search";
import { SizeGrid } from "./size-grid";
import { api, money, type Row, type State, useTask } from "./lib";
import { wordInput } from "./word-input";
import "./purchase.css";

type Line = { variant: string; qty: number; cost: number };
type Entry = { variant: string; qty: string; cost: string };
function editable({ variant, qty, cost }: Line): Entry {
  return { variant, qty: String(qty), cost: (cost / 100).toFixed(2) };
}
function paise(value: string) {
  return /^\d+(\.\d{0,2})?$|^\.\d{1,2}$/.test(value) && Number(value) <= 1e7
    ? Math.round(Number(value) * 100)
    : NaN;
}
function calculate(
  lines: Line[],
  products: Map<string, Row>,
  regular: boolean,
  interstate: boolean,
  extra: number,
) {
  try {
    const prices = quote(
      lines.map(({ variant, qty, cost }) => {
        const item = products.get(variant);
        if (!item)
          throw Error("Remove unavailable products before receiving stock.");
        if (
          qty <= 0 ||
          qty > 100000 ||
          (!Number.isInteger(qty) && item.scale === 1)
        )
          throw Error(
            "Enter " +
              (item.scale === 1
                ? "a whole quantity from 1 to 100,000"
                : "a quantity above zero, up to 100,000") +
              " for " +
              item.sku +
              ".",
          );
        if (!Number.isFinite(cost))
          throw Error("Enter a valid unit cost with up to two decimal places.");
        return {
          qty,
          price: cost,
          discount: 0,
          rate: item.rate,
          scale: item.scale ?? 1,
          inclusive: !!item.inclusive,
        };
      }),
      0,
      regular,
      interstate,
    );
    const base = prices.reduce((n, p) => n + p.base, 0);
    const goods = prices.reduce((n, p) => n + p.total, 0);
    const error = !Number.isFinite(extra)
      ? "Check the extra charges."
      : extra && !base
        ? "Enter a positive item value before adding charges."
        : lines.length > 100
          ? "Keep each purchase to 100 lines or fewer."
          : "";
    return { prices, base, tax: goods - base, total: goods + extra, error };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

function SupplierDialog({
  suppliers,
  close,
  added,
}: {
  suppliers: Row[];
  close: () => void;
  added: (id: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    task = useTask();
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="buy-dialog"
      aria-labelledby="supplier-title"
      onCancel={(e) => {
        if (task.busy) e.preventDefault();
        else close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const name = String(data.get("name")).trim(),
            phone = String(data.get("phone")).trim();
          void task.run(async () => {
            if (!name) throw Error("Enter a supplier name.");
            if (
              suppliers.some(
                (c) =>
                  c.name.trim().toLowerCase() === name.toLowerCase() &&
                  (!phone || phone === c.phone),
              )
            )
              throw Error(
                "This supplier already exists. Choose them from the supplier list.",
              );
            const result = await api("master/contact", {
              kind: "supplier",
              name,
              phone,
            });
            await added(result.id);
          });
        }}
      >
        <h2 id="supplier-title">New supplier</h2>
        <label>
          Supplier name
          <input name="name" required maxLength={100} {...wordInput()} />
        </label>
        <label>
          Phone (optional)
          <input
            name="phone"
            type="tel"
            pattern="[+]?[0-9]{7,15}"
            title="Enter 7 to 15 digits with an optional + prefix"
          />
        </label>
        <p role="alert">{task.error}</p>
        <footer>
          <button
            type="button"
            className="buy-secondary"
            disabled={task.busy}
            onClick={close}
          >
            Cancel
          </button>
          <button disabled={task.busy}>Save supplier</button>
        </footer>
      </form>
    </dialog>
  );
}

export function PurchaseEntry({
  s,
  reload,
}: {
  s: State;
  reload: () => Promise<void>;
}) {
  const [creationKey, setCreationKey] = useState(() => crypto.randomUUID()),
    [drafts, setDrafts] = useState<Row[]>([]),
    [interstate, setInterstate] = useState(false),
    [extra, setExtra] = useState(""),
    [invoiceDate, setInvoiceDate] = useState(businessDay()),
    [reference, setReference] = useState(""),
    [record, setRecord] = useState(""),
    [revision, setRevision] = useState(1),
    [supplier, setSupplier] = useState(""),
    [note, setNote] = useState(""),
    [entries, setEntries] = useState<Entry[]>([]),
    [savedSnapshot, setSavedSnapshot] = useState(""),
    [grid, showGrid] = useState(false),
    [newSupplier, showSupplier] = useState(false),
    [message, setMessage] = useState(""),
    [options, setOptions] = useState(false),
    task = useTask();
  const review = useRef<HTMLDialogElement>(null),
    search = useRef<HTMLInputElement>(null);
  const suppliers = s.contacts.filter((c) => c.kind === "supplier");
  const party = suppliers.find((c) => c.id === supplier);
  const branch = s.branches.find((b) => b.id === s.branch)?.name;
  const variants = useMemo(
    () => s.products.filter((v) => v.active !== 0 && v.style_active !== 0),
    [s.products],
  );
  const products = useMemo(
    () => new Map<string, Row>(variants.map((v) => [v.id, v])),
    [variants],
  );
  const catalogue = useCatalogue(variants);
  const lines = entries.map((l) => ({
    variant: l.variant,
    qty: Number(l.qty),
    cost: paise(l.cost),
  }));
  const quantities = new Map(lines.map((l) => [l.variant, l.qty]));
  const charges = paise(extra || "0");
  const bill = calculate(
    lines,
    products,
    s.shop.mode === "Regular",
    interstate,
    charges,
  );
  const body = {
    supplier,
    additional_cost: charges,
    invoice_date: invoiceDate,
    reference,
    interstate,
    note,
    lines,
  };
  const snapshot = JSON.stringify(body);
  const dirty = record
    ? snapshot !== savedSnapshot
    : !!(
        supplier ||
        entries.length ||
        note ||
        reference ||
        extra ||
        interstate ||
        invoiceDate !== businessDay()
      );
  const disabled = task.busy || !party || !entries.length || !!bill.error;
  const amount =
    bill.error || bill.total === undefined ? "—" : money(bill.total);
  const units = new Map<string, number>();
  for (const line of lines) {
    const unit = products.get(line.variant)?.unit || "piece";
    units.set(unit, (units.get(unit) ?? 0) + line.qty);
  }
  const quantitySummary = Array.from(
    units,
    ([unit, qty]) =>
      qty.toLocaleString("en-IN") +
      " " +
      (unit === "piece" && qty !== 1 ? "pieces" : unit),
  ).join(" · ");

  async function load() {
    const list: Row[] = await api("purchase-drafts?branch=" + s.branch);
    setDrafts(list.filter((d) => d.status === "draft"));
  }
  useEffect(() => {
    void task.run(load);
  }, [s.branch]);
  useEffect(() => {
    function focus(e: KeyboardEvent) {
      if (e.key === "F2" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        search.current?.focus();
      }
    }
    window.addEventListener("keydown", focus);
    return () => window.removeEventListener("keydown", focus);
  }, []);
  function openDraft(d?: Row, received = false) {
    if (
      !received &&
      dirty &&
      !confirm("Discard unsaved changes to this purchase?")
    )
      return;
    setMessage("");
    setCreationKey(crypto.randomUUID());
    setRecord(d?.id ?? "");
    setRevision(d?.revision ?? 1);
    setSupplier(d?.supplier ?? "");
    setReference(d?.reference ?? "");
    setInvoiceDate(d?.invoice_date ?? businessDay());
    setExtra(d?.additional_cost ? String(d.additional_cost / 100) : "");
    setInterstate(!!d?.interstate);
    setNote(d?.note ?? "");
    setOptions(!!(d?.additional_cost || d?.interstate || d?.note));
    setEntries(d ? d.lines.map(editable) : []);
    setSavedSnapshot(
      d
        ? JSON.stringify({
            supplier: d.supplier,
            additional_cost: d.additional_cost,
            invoice_date: d.invoice_date,
            reference: d.reference,
            interstate: !!d.interstate,
            note: d.note,
            lines: d.lines,
          })
        : "",
    );
  }
  async function save() {
    const result = await api("purchase-drafts", {
      id: record || undefined,
      creationKey: record ? undefined : creationKey,
      branch: s.branch,
      revision,
      ...body,
    });
    setRecord(result.id);
    setRevision(result.revision);
    setSavedSnapshot(snapshot);
    return result.id;
  }
  async function receive() {
    review.current?.close();
    setMessage("");
    // A saved, unchanged draft can be retried safely if the receipt response was lost.
    let id = record;
    if (!record || dirty) id = await save();
    else {
      const current: Row[] = await api("purchase-drafts?branch=" + s.branch);
      if (current.find((d) => d.id === record)?.revision !== revision) {
        await load();
        throw Error(
          "This draft changed. Reopen it from Saved drafts to review the latest details.",
        );
      }
    }
    await api("purchase-drafts/" + id + "/validate", {});
    openDraft(undefined, true);
    setMessage(
      "Stock received at " +
        branch +
        " · " +
        party?.name +
        " · " +
        amount +
        ". Record payment under Supplier payments.",
    );
    setDrafts((ds) => ds.filter((d) => d.id !== id));
    await Promise.all([reload(), load()]);
  }
  function update(i: number, change: Partial<Entry>) {
    setEntries(
      entries.map((l, index) => (index === i ? { ...l, ...change } : l)),
    );
  }
  return (
    <fieldset className="buy" disabled={task.busy}>
      {message && !dirty && (
        <div className="buy-success" role="status">
          <CheckCircle2 />
          {message}
        </div>
      )}
      <section className="panel buy-header">
        <div className="buy-heading">
          <h2>{record ? "Purchase draft" : "New purchase"}</h2>
          {(dirty || record) && (
            <button className="link" onClick={() => openDraft()}>
              {record ? "Close draft" : "Clear"}
            </button>
          )}
        </div>
        <div className="buy-fields">
          <div className="buy-supplier">
            <label>
              Supplier
              <select
                aria-label="Supplier"
                value={supplier}
                onChange={(e) => {
                  setMessage("");
                  setSupplier(e.target.value);
                }}
              >
                <option value="">Choose supplier</option>
                {suppliers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="buy-secondary"
              onClick={() => showSupplier(true)}
            >
              <Plus /> New supplier
            </button>
          </div>
          <label>
            Invoice number
            <input
              aria-label="Supplier invoice reference"
              placeholder="Optional"
              maxLength={100}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
          <label>
            Invoice date
            <input
              aria-label="Supplier invoice date"
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </label>
        </div>
      </section>
      <section className="panel buy-items">
        <div className="buy-heading">
          <h2>Items</h2>
          {bill.prices && <small>{quantitySummary}</small>}
        </div>
        <div className="buy-search">
          <ItemSearch
            key={creationKey}
            label="Product and size"
            inputRef={search}
            catalogue={catalogue}
            purchase
            quantities={quantities}
            disabled={!variants.length || task.busy}
            onPick={(v) => {
              setMessage("");
              setEntries([
                ...entries,
                editable({ variant: v.id, qty: 1, cost: v.cost ?? 0 }),
              ]);
              requestAnimationFrame(() => {
                const qty = document.getElementById(
                  "buy-qty-" + v.id,
                ) as HTMLInputElement | null;
                qty?.focus();
                qty?.select();
              });
            }}
          />
          <button
            className="buy-secondary"
            disabled={!variants.length}
            onClick={() => showGrid(true)}
          >
            <Table2 />
            Size grid
          </button>
        </div>
        {entries.length === 0 ? (
          <div className="buy-empty">
            <PackageOpen />
            <strong>
              {variants.length
                ? "Add items to this purchase"
                : "No products yet"}
            </strong>
            <span>
              {variants.length
                ? "Search above or use Size grid to add several sizes at once."
                : "Add products in Inventory first."}
            </span>
          </div>
        ) : (
          <table aria-label="Purchase items">
            <thead>
              <tr>
                <th>Product</th>
                <th>Qty</th>
                <th>Unit cost ₹</th>
                <th>Total</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {entries.map((l, i) => {
                const p = products.get(l.variant);
                return (
                  <tr key={l.variant}>
                    <td>
                      <strong>{p?.name ?? "Unavailable product"}</strong>
                      <small>
                        {[p?.size, p?.colour].filter(Boolean).join(" / ")} ·{" "}
                        {p?.sku}
                      </small>
                    </td>
                    <td>
                      <label>
                        Qty
                        {p?.unit && p.unit !== "piece"
                          ? " (" + p.unit + ")"
                          : ""}
                        <input
                          aria-label={"Quantity " + p?.sku}
                          id={"buy-qty-" + l.variant}
                          type="number"
                          inputMode={p?.scale > 1 ? "decimal" : "numeric"}
                          min={1 / (p?.scale ?? 1)}
                          max={100000}
                          step={1 / (p?.scale ?? 1)}
                          value={l.qty}
                          onChange={(e) => update(i, { qty: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              const input = e.currentTarget
                                .closest("tr")
                                ?.querySelectorAll("input")[1];
                              input?.focus();
                              input?.select();
                            }
                          }}
                        />
                      </label>
                      {p?.unit && p.unit !== "piece" && <small>{p.unit}</small>}
                    </td>
                    <td>
                      <label>
                        Unit cost ₹
                        <input
                          aria-label={"Unit cost " + p?.sku}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="0.01"
                          value={l.cost}
                          onChange={(e) => update(i, { cost: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") search.current?.focus();
                          }}
                        />
                      </label>
                    </td>
                    <td>{bill.prices ? money(bill.prices[i].total) : "—"}</td>
                    <td>
                      <button
                        aria-label={"Remove " + p?.sku}
                        onClick={() =>
                          setEntries(
                            entries.filter((x) => x.variant !== l.variant),
                          )
                        }
                      >
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      <section className="panel buy-summary">
        <h2>Purchase summary</h2>
        <div>
          <span>Subtotal</span>
          <b>{bill.base === undefined ? "—" : money(bill.base)}</b>
        </div>
        {!!bill.tax && (
          <div>
            <span>{interstate ? "IGST" : "GST"}</span>
            <b>{money(bill.tax)}</b>
          </div>
        )}
        {!!charges && (
          <div>
            <span>Extra charges</span>
            <b>{money(charges)}</b>
          </div>
        )}
        <details
          open={options}
          onToggle={(e) => setOptions(e.currentTarget.open)}
        >
          <summary>Charges, GST &amp; notes</summary>
          <label>
            Extra charges ₹ (non-taxable)
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              placeholder="0.00"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={interstate}
              onChange={(e) => setInterstate(e.target.checked)}
            />{" "}
            Interstate purchase
          </label>
          <label>
            Notes
            <input
              value={note}
              maxLength={400}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </details>
        <div className="buy-total">
          <strong>Total</strong>
          <b>{amount}</b>
        </div>
        <p role="alert">{task.error || bill.error}</p>
        <button disabled={disabled} onClick={() => review.current?.showModal()}>
          <ArrowDownToLine />
          Receive stock
        </button>
        <button
          className="buy-secondary"
          disabled={disabled || !dirty}
          onClick={() =>
            void task.run(async () => {
              await save();
              setMessage(
                "Draft saved. Stock will be added when you receive it.",
              );
              await load();
            })
          }
        >
          <Save />
          Save draft
        </button>
      </section>
      {!!drafts.length && (
        <details className="panel buy-drafts">
          <summary>Saved drafts ({drafts.length})</summary>
          {drafts.map((d) => (
            <div key={d.id}>
              <FileText />
              <strong>{d.supplier_name}</strong>
              <span>
                {d.reference && d.reference + " · "}
                {d.invoice_date || businessDay(d.created)} · {d.lines.length}{" "}
                {d.lines.length === 1 ? "line" : "lines"}
              </span>
              <button className="buy-secondary" onClick={() => openDraft(d)}>
                Open
              </button>
            </div>
          ))}
        </details>
      )}
      {newSupplier && (
        <SupplierDialog
          suppliers={suppliers}
          close={() => showSupplier(false)}
          added={async (id) => {
            showSupplier(false);
            setSupplier(id);
            setMessage("");
            await task.run(reload);
          }}
        />
      )}
      {grid && (
        <SizeGrid
          purchase
          variants={variants}
          quantities={quantities}
          close={() => showGrid(false)}
          onAdd={(items) => {
            setMessage("");
            setEntries([
              ...entries,
              ...items.map(({ item, qty, cost }) =>
                editable({ variant: item.id, qty, cost }),
              ),
            ]);
            showGrid(false);
          }}
        />
      )}
      <dialog className="buy-dialog" ref={review} aria-labelledby="buy-confirm">
        <h2 id="buy-confirm">Receive stock at {branch}?</h2>
        <p>
          Receive <strong>{quantitySummary}</strong> and add{" "}
          <strong>{amount}</strong> to the balance owed to{" "}
          <strong>{party?.name}</strong>.
        </p>
        <p>Record any payment separately in Supplier payments.</p>
        <footer>
          <button
            className="buy-secondary"
            onClick={() => review.current?.close()}
          >
            Cancel
          </button>
          <button disabled={disabled} onClick={() => void task.run(receive)}>
            Confirm receipt
          </button>
        </footer>
      </dialog>
    </fieldset>
  );
}
