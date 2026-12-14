import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  CheckCircle2,
  FileText,
  PackageOpen,
  Save,
  Table2,
  Trash2,
} from "lucide-react";
import { businessDay } from "../shared/business-date";
import { quote } from "../worker/pricing";
import { ItemSearch, useCatalogue } from "./item-search";
import { SizeGrid } from "./size-grid";
import { api, money, type Row, type State, useTask } from "./lib";
import {
  SupplierSearch,
  blankSupplier,
  normalizeName,
} from "./purchase-supplier";
import type { RefObject } from "react";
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
  tax: "catalogue" | { rate: number; inclusive: boolean },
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
          rate: tax === "catalogue" ? item.rate : tax.rate,
          scale: item.scale ?? 1,
          inclusive: tax === "catalogue" ? !!item.inclusive : tax.inclusive,
        };
      }),
      0,
      true,
      interstate,
    );
    const base = prices.reduce((n, p) => n + p.base, 0);
    const goods = prices.reduce((n, p) => n + p.total, 0);
    const error =
      goods + extra > 1e9
        ? "Purchase exceeds supported amount."
        : !Number.isFinite(extra)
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

type GstMode = "off" | "catalogue" | "added" | "included";
const methods = {
  cash: "Cash",
  UPI: "UPI",
  card: "Card",
  bank: "Bank transfer",
};

function celebrate() {
  if (
    typeof HTMLElement.prototype.animate !== "function" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  )
    return;
  const burst = document.createElement("div");
  burst.className = "buy-burst";
  burst.setAttribute("aria-hidden", "true");
  document.body.appendChild(burst);
  for (let i = 0; i < 48; i++) {
    const bit = document.createElement("i");
    burst.appendChild(bit);
    const angle = (Math.PI * 2 * i) / 48,
      range =
        Math.min(window.innerWidth * 0.42, 310) * (0.45 + Math.random() * 0.55);
    const x = Math.cos(angle) * range,
      y = Math.sin(angle) * range - 70;
    bit.style.background = [
      "#2164e4",
      "#ffb627",
      "#8654ed",
      "#19b9e8",
      "#f25889",
    ][i % 5];
    bit.animate(
      [
        { transform: "scale(0.2)" },
        {
          transform: "translate(" + x + "px," + y + "px) rotate(220deg)",
          opacity: 1,
          offset: 0.55,
        },
        {
          transform:
            "translate(" + x * 1.25 + "px," + (y + 150) + "px) rotate(460deg)",
          opacity: 0,
        },
      ],
      {
        duration: 750 + Math.random() * 400,
        easing: "ease-out",
        fill: "forwards",
      },
    );
  }
  setTimeout(() => burst.remove(), 1250);
}

export function PurchaseEntry({
  shortcut,
  s,
  reload,
}: {
  shortcut: RefObject<(() => void) | null>;
  s: State;
  reload: () => Promise<void>;
}) {
  const [creationKey, setCreationKey] = useState(() => crypto.randomUUID()),
    [drafts, setDrafts] = useState<Row[]>([]),
    [interstate, setInterstate] = useState(false),
    [extra, setExtra] = useState(""),
    [expenseCharge, setExpenseCharge] = useState(false),
    [invoiceDate, setInvoiceDate] = useState(businessDay()),
    [reference, setReference] = useState(""),
    [record, setRecord] = useState(""),
    [revision, setRevision] = useState(1),
    [contact, setContact] = useState(blankSupplier),
    [newId, setNewId] = useState(() => crypto.randomUUID()),
    [amountPaid, setAmountPaid] = useState(""),
    [method, setMethod] = useState<keyof typeof methods>("cash"),
    [gst, setGst] = useState<GstMode>("off"),
    [rate, setRate] = useState("5"),
    [reviewDraft, setReviewDraft] = useState(false),
    [note, setNote] = useState(""),
    [entries, setEntries] = useState<Entry[]>([]),
    [savedSnapshot, setSavedSnapshot] = useState(""),
    [grid, showGrid] = useState(false),
    [message, setMessage] = useState(""),
    [options, setOptions] = useState(false),
    task = useTask();
  const review = useRef<HTMLDialogElement>(null),
    search = useRef<HTMLInputElement>(null);
  const suppliers = s.contacts.filter((c) => c.kind === "supplier");
  const exact = suppliers.filter(
    (c) => normalizeName(c.name) === normalizeName(contact.name),
  );
  const party = contact.id
    ? suppliers.find((c) => c.id === contact.id)
    : exact.length === 1
      ? exact[0]
      : undefined;
  const ambiguous = !contact.id && exact.length > 1;
  const supplier = contact.id || party?.id || newId;
  const name = party?.name ?? contact.name.trim().replace(/\s+/g, " ");
  const fresh = !contact.id && !party && !ambiguous && !!name;
  const supplierError =
    fresh &&
    contact.email.trim() &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim())
      ? "Check the supplier email."
      : fresh && contact.phone && !/^\+?[0-9]{7,15}$/.test(contact.phone)
        ? "Enter 7 to 15 phone digits."
        : fresh &&
            contact.gstin &&
            !/^[0-9]{2}[A-Z0-9]{13}$/.test(contact.gstin)
          ? "GSTIN must contain 15 characters."
          : "";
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
  const sizes = useMemo(() => {
    const byProduct = new Map<string, Row[]>();
    for (const v of variants) {
      const options = byProduct.get(v.product) ?? [];
      options.push(v);
      byProduct.set(v.product, options);
    }
    return byProduct;
  }, [variants]);
  const lines = entries.map((l) => ({
    variant: l.variant,
    qty: Number(l.qty),
    cost: paise(l.cost),
  }));
  const quantities = new Map(lines.map((l) => [l.variant, l.qty]));
  const charges = paise(extra || "0");
  const customTax = gst === "added" || gst === "included";
  const tax =
    gst === "catalogue"
      ? ("catalogue" as const)
      : { rate: customTax ? paise(rate) : 0, inclusive: gst === "included" };
  const bill = calculate(lines, products, tax, interstate, charges);
  const total = bill.total ?? 0;
  // Preserve the actual payment across changes to the invoice or a reopened draft.
  const paid = paise(amountPaid.trim() || "0");
  const paymentError = !Number.isFinite(paid)
    ? "Enter a valid payment with up to two decimal places."
    : paid > total
      ? "Amount paid cannot exceed the purchase total."
      : "";
  const payment =
    paid === 0 ? "Credit" : paid === total ? "Paid in full" : "Partial";
  const error =
    supplierError ||
    (customTax && !(paise(rate) > 0 && paise(rate) <= 10000)
      ? "Enter a GST rate up to 100%."
      : bill.error || paymentError);
  const terms = {
    tax,
    paid,
    full: payment === "Paid in full",
    method,
    ...(charges > 0 && expenseCharge ? { expenseCharge: true } : {}),
  };
  const chargeLabel = expenseCharge
    ? "Separate expense"
    : "Included in product cost";
  const body = {
    terms,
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
        name ||
        gst !== "off" ||
        amountPaid ||
        entries.length ||
        note ||
        reference ||
        extra ||
        interstate ||
        invoiceDate !== businessDay()
      );
  const disabled =
    task.busy || (!party && !fresh) || !entries.length || !!error;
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
    setContact({
      ...blankSupplier,
      id: d?.supplier ?? "",
      name: d?.supplier_name ?? "",
    });
    setNewId(crypto.randomUUID());
    const tax =
      d?.terms?.tax ??
      (d && s.shop.mode === "Regular"
        ? "catalogue"
        : { rate: 0, inclusive: false });
    setGst(
      tax === "catalogue"
        ? "catalogue"
        : !tax.rate
          ? "off"
          : tax.inclusive
            ? "included"
            : "added",
    );
    setRate(tax.rate ? String(tax.rate / 100) : "5");
    setMethod(d?.terms?.method ?? "cash");
    setAmountPaid(d?.terms?.paid ? (d.terms.paid / 100).toFixed(2) : "");
    setReference(d?.reference ?? "");
    setInvoiceDate(d?.invoice_date ?? businessDay());
    setExtra(d?.additional_cost ? String(d.additional_cost / 100) : "");
    setExpenseCharge(!!d?.terms?.expenseCharge);
    setInterstate(!!d?.interstate);
    setNote(d?.note ?? "");
    setOptions(!!(d?.additional_cost || d?.note));
    setEntries(d ? d.lines.map(editable) : []);
    setSavedSnapshot(
      d
        ? JSON.stringify({
            terms: d.terms,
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
  async function submit() {
    if (disabled) return;
    review.current?.close();
    setMessage("");
    let id = record,
      version = revision;
    if (!record || dirty) {
      const result = await api("purchase-drafts", {
        id: record || undefined,
        creationKey: record ? undefined : creationKey,
        branch: s.branch,
        revision,
        ...body,
        newSupplier: fresh
          ? {
              name,
              phone: contact.phone,
              email: contact.email.trim(),
              location: contact.location.trim(),
              gstin: contact.gstin,
            }
          : undefined,
      });
      id = result.id;
      version = result.revision;
      setRecord(id);
      setRevision(version);
      setSavedSnapshot(snapshot);
      if (fresh) {
        setContact({ ...blankSupplier, id: supplier, name });
        setNewId(crypto.randomUUID());
      }
    }
    if (reviewDraft) {
      setMessage(
        "Draft saved. Stock and payments will be recorded on receipt.",
      );
    } else {
      try {
        await api("purchase-drafts/" + id + "/validate", {
          revision: version,
          expectedTotal: total,
          expectedTax: bill.tax,
        });
      } catch (e) {
        await Promise.allSettled([reload(), load()]);
        throw e;
      }
      openDraft(undefined, true);
      setMessage(
        "Stock received at " +
          branch +
          " · " +
          name +
          " · Paid " +
          money(paid) +
          " · Balance due " +
          money(total - paid),
      );
      setDrafts((ds) => ds.filter((d) => d.id !== id));
    }
    celebrate();
    await Promise.all([load(), reload()]);
  }
  function reviewPurchase(draft: boolean) {
    setReviewDraft(draft);
    review.current?.showModal();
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
      <div className="buy-main">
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
            <SupplierSearch
              key={creationKey}
              suppliers={suppliers}
              value={contact}
              change={(c) => {
                setContact(c);
                setMessage("");
              }}
              shortcut={shortcut}
              matched={party}
              ambiguous={ambiguous}
            />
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
                  <th>Product name</th>
                  <th>Size</th>
                  <th>Qty</th>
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
                        <label className="buy-cost">
                          ₹
                          <input
                            aria-label={"Unit cost " + p?.sku}
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="0.01"
                            value={l.cost}
                            onChange={(e) =>
                              update(i, { cost: e.target.value })
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") search.current?.focus();
                            }}
                          />{" "}
                          / {p?.unit || "piece"}
                        </label>
                      </td>
                      <td>
                        <select
                          aria-label={"Size " + p?.sku}
                          value={l.variant}
                          onChange={(e) => {
                            const v = products.get(e.target.value);
                            if (v)
                              update(
                                i,
                                editable({
                                  variant: v.id,
                                  qty: Number(l.qty),
                                  cost: v.cost ?? 0,
                                }),
                              );
                          }}
                        >
                          {!p && <option value={l.variant}>Unavailable</option>}
                          {p &&
                            (sizes.get(p.product) ?? []).map((v) => (
                              <option
                                key={v.id}
                                value={v.id}
                                disabled={v.id !== p.id && quantities.has(v.id)}
                              >
                                {[v.size, v.colour]
                                  .filter(Boolean)
                                  .join(" / ") || v.sku}
                              </option>
                            ))}
                        </select>
                      </td>
                      <td>
                        <label>
                          Qty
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
                                const cost = e.currentTarget
                                  .closest("tr")
                                  ?.querySelector("input");
                                cost?.focus();
                                cost?.select();
                              }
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
      </div>
      <section className="panel buy-summary">
        <h2>Purchase summary</h2>
        <div>
          <span>Subtotal</span>
          <b>{bill.base === undefined ? "—" : money(bill.base)}</b>
        </div>
        <label className="buy-gst">
          <input
            type="checkbox"
            checked={gst !== "off"}
            onChange={(e) => {
              setGst(e.target.checked ? "added" : "off");
              if (!e.target.checked) setInterstate(false);
            }}
          />
          Apply GST
        </label>
        {gst !== "off" && (
          <>
            <div className="buy-tax">
              <select
                aria-label="GST calculation"
                value={gst}
                onChange={(e) => setGst(e.target.value as GstMode)}
              >
                <option value="added">Add GST</option>
                <option value="included">GST included</option>
                {s.shop.mode === "Regular" && (
                  <option value="catalogue">Product rates</option>
                )}
              </select>
              {customTax && (
                <label>
                  <input
                    aria-label="GST rate %"
                    type="number"
                    min="0.01"
                    max="100"
                    step="0.01"
                    inputMode="decimal"
                    value={rate}
                    onChange={(e) => setRate(e.target.value)}
                  />{" "}
                  %
                </label>
              )}
            </div>
            <label>
              <input
                type="checkbox"
                checked={interstate}
                onChange={(e) => setInterstate(e.target.checked)}
              />{" "}
              Interstate purchase
            </label>
            <div>
              <span>{interstate ? "IGST" : "GST"}</span>
              <b>{money(bill.tax ?? 0)}</b>
            </div>
          </>
        )}
        {!!charges && (
          <div>
            <span>Extra charges · {chargeLabel}</span>
            <b>{money(charges)}</b>
          </div>
        )}
        <details
          open={options}
          onToggle={(e) => setOptions(e.currentTarget.open)}
        >
          <summary>Extra charges &amp; notes</summary>
          <label>
            Extra charges ₹ (non-taxable)
            <input
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              placeholder="0.00"
              value={extra}
              onChange={(e) => {
                setExtra(e.target.value);
                if (!(Number(e.target.value) > 0)) setExpenseCharge(false);
              }}
            />
          </label>
          <small className="buy-extra-hint">
            Added once after GST. Enter only charges billed by the supplier.
          </small>
          {charges > 0 && (
            <>
              <label>
                How to record this charge
                <select
                  value={expenseCharge ? "expense" : "stock"}
                  onChange={(e) =>
                    setExpenseCharge(e.target.value === "expense")
                  }
                >
                  <option value="stock">Include in product cost</option>
                  <option value="expense">Record as separate expense</option>
                </select>
              </label>
              <small className="buy-extra-hint">
                {expenseCharge
                  ? "Appears in Expenses when stock arrives. Stays on the supplier bill if goods are returned."
                  : "Spreads the charge across items by value."}
              </small>
            </>
          )}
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
        <div className="buy-payment-fields">
          <label>
            Amount paid ₹
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              aria-invalid={!!paymentError}
              value={amountPaid}
              onChange={(e) => setAmountPaid(e.target.value)}
            />
          </label>
          {paid > 0 && (
            <label>
              Paid by
              <select
                value={method}
                onChange={(e) =>
                  setMethod(e.target.value as keyof typeof methods)
                }
              >
                {Object.entries(methods).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="buy-due" aria-live="polite" aria-atomic="true">
          <span>Balance due</span>
          {total > 0 && !error && (
            <span className="buy-status" data-payment={payment}>
              {payment}
            </span>
          )}
          <b>{error ? "—" : money(total - paid)}</b>
        </div>
        <p role="alert">{error || task.error}</p>
        {!!entries.length && !name && (
          <p className="buy-hint">Enter a supplier name to continue.</p>
        )}
        <button disabled={disabled} onClick={() => reviewPurchase(false)}>
          <ArrowDownToLine />
          Receive stock
        </button>
        <button
          className="buy-secondary"
          disabled={disabled || !dirty}
          onClick={() => reviewPurchase(true)}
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
        <h2 id="buy-confirm">
          {reviewDraft ? "Review purchase draft" : "Review purchase"}
        </h2>
        <p>
          <strong>{name}</strong> {fresh ? " · New supplier" : ""}
          <br />
          {branch} · {invoiceDate} {reference && " · " + reference}
        </p>
        {fresh && (
          <small>
            {[contact.location, contact.email, contact.phone, contact.gstin]
              .filter(Boolean)
              .join(" · ")}
          </small>
        )}
        <div className="buy-check">
          {entries.map((l, i) => {
            const p = products.get(l.variant);
            return (
              <div key={l.variant}>
                <span>
                  {p?.name} {[p?.size, p?.colour].filter(Boolean).join(" / ")}
                  <small>
                    {l.qty} × {money(lines[i].cost)}
                  </small>
                </span>
                <strong>{bill.prices && money(bill.prices[i].total)}</strong>
              </div>
            );
          })}
        </div>
        <div className="buy-review-lines">
          <div>
            <span>Subtotal · {quantitySummary}</span>
            <b>{money(bill.base ?? 0)}</b>
          </div>
          <div>
            <span>
              {interstate ? "IGST" : "GST"} {customTax && rate + "%"}
            </span>
            <b>{money(bill.tax ?? 0)}</b>
          </div>
          {!!charges && (
            <div>
              <span>Extra charges · {chargeLabel}</span>
              <b>{money(charges)}</b>
            </div>
          )}
          <div className="buy-total">
            <strong>Total</strong>
            <b>{amount}</b>
          </div>
          <div>
            <span>
              {reviewDraft ? "Planned payment · " + payment : payment}
              {paid ? " · " + methods[method] : ""}
            </span>
            <b>{money(paid)}</b>
          </div>
          <div>
            <strong>Balance due</strong>
            <strong>{money(total - paid)}</strong>
          </div>
        </div>
        {note && <p>{note}</p>}
        <p>
          {reviewDraft
            ? "This saves a draft only. Stock and payments stay unchanged."
            : "Confirm to add stock to " +
              branch +
              " and record this purchase."}
        </p>
        <footer>
          <button
            className="buy-secondary"
            onClick={() => review.current?.close()}
          >
            Cancel
          </button>
          <button disabled={disabled} onClick={() => void task.run(submit)}>
            OK, {reviewDraft ? "save draft" : "confirm receipt"}
          </button>
        </footer>
      </dialog>
    </fieldset>
  );
}
