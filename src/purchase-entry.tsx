import { businessDay } from "../shared/business-date";
import { ItemSearch, useCatalogue } from "./item-search";
import { SizeGrid } from "./size-grid";
import { Table2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, money, type Row, type State, useTask } from "./lib";
import { Panel, Table } from "./ui";

type Line = { variant: string; qty: number; cost: number };
export function PurchaseEntry({
  s,
  reload,
}: {
  s: State;
  reload: () => Promise<void>;
}) {
  const [creationKey, setCreationKey] = useState(() => crypto.randomUUID());
  const [drafts, setDrafts] = useState<Row[]>([]),
    [interstate, setInterstate] = useState(false),
    [extra, setExtra] = useState(0),
    [invoiceDate, setInvoiceDate] = useState(businessDay()),
    [reference, setReference] = useState(""),
    [revision, setRevision] = useState(1),
    [record, setRecord] = useState(""),
    [supplier, setSupplier] = useState(""),
    [variant, setVariant] = useState(""),
    [qty, setQty] = useState(1),
    [cost, setCost] = useState(0),
    [note, setNote] = useState(""),
    [lines, setLines] = useState<Line[]>([]),
    [savedSnapshot, setSavedSnapshot] = useState(""),
    task = useTask();
  const [grid, showGrid] = useState(false);
  const variants = useMemo(
    () => s.products.filter((v) => v.active !== 0 && v.style_active !== 0),
    [s.products],
  );
  const catalogue = useCatalogue(variants);
  const quantities = new Map(lines.map((l) => [l.variant, l.qty]));
  const snapshot = JSON.stringify({
    supplier,
    additional_cost: Math.round(extra * 100),
    invoice_date: invoiceDate,
    reference,
    interstate,
    note,
    lines,
  });
  const dirty = snapshot !== savedSnapshot;
  async function load() {
    setDrafts(await api("purchase-drafts?branch=" + s.branch));
  }
  useEffect(() => {
    void task.run(load);
  }, [s.branch]);
  const pickVariant = (id: string) => {
    setVariant(id);
    setCost((s.products.find((p) => p.id === id)?.cost ?? 0) / 100);
  };
  const clear = () => {
    setCreationKey(crypto.randomUUID());
    setRecord("");
    setExtra(0);
    setInvoiceDate(businessDay());
    setReference("");
    setInterstate(false);
    setRevision(1);
    setSupplier("");
    setVariant("");
    setQty(1);
    setCost(0);
    setNote("");
    setLines([]);
    setSavedSnapshot("");
  };
  const edit = (d: Row) => {
    setVariant("");
    setCost(0);
    setQty(1);
    setRecord(d.id);
    setExtra(d.additional_cost / 100);
    setInvoiceDate(d.invoice_date);
    setReference(d.reference);
    setInterstate(!!d.interstate);
    setRevision(d.revision);
    setSupplier(d.supplier);
    setLines(d.lines);
    setNote(d.note);
    setSavedSnapshot(
      JSON.stringify({
        supplier: d.supplier,
        additional_cost: d.additional_cost,
        invoice_date: d.invoice_date,
        reference: d.reference,
        interstate: !!d.interstate,
        note: d.note,
        lines: d.lines,
      }),
    );
  };
  const save = async () => {
    const result = await api("purchase-drafts", {
      id: record || undefined,
      creationKey: record ? undefined : creationKey,
      branch: s.branch,
      supplier,
      revision,
      additional_cost: Math.round(extra * 100),
      invoice_date: invoiceDate,
      reference,
      interstate,
      note,
      lines,
    });
    setRecord(result.id);
    setRevision(result.revision);
    setSavedSnapshot(snapshot);
    await load();
  };
  const validate = async (id: string) => {
    if (!confirm("Validate this purchase and add its stock to this branch?"))
      return;
    await api("purchase-drafts/" + id + "/validate", {});
    clear();
    await reload();
    await load();
  };
  return (
    <>
      <Panel title={record ? "Edit purchase draft" : "New purchase"}>
        <p>
          Save a draft first. Validate it when the goods arrive; validation adds
          stock to this branch.
        </p>
        <div className="actions">
          <button onClick={clear}>New purchase</button>
        </div>
        <label>
          Additional non-taxable supplier charges ₹
          <input
            type="number"
            min="0"
            step=".01"
            value={extra}
            onChange={(e) => setExtra(Number(e.target.value))}
          />
        </label>
        <label>
          Supplier invoice date
          <input
            type="date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
          />
        </label>
        <label>
          Supplier
          <select
            aria-label="Supplier"
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
          >
            <option value="">Choose supplier</option>
            {s.contacts
              .filter((c) => c.kind === "supplier")
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
        {!s.contacts.some((c) => c.kind === "supplier") && (
          <p>Add a supplier under the Suppliers tab first.</p>
        )}
        <div className="actions">
          <div className="purchase-search">
            Product and size
            <ItemSearch
              label="Product and size"
              catalogue={catalogue}
              purchase
              quantities={quantities}
              selected={variants.find((v) => v.id === variant)}
              onPick={(v) => pickVariant(v.id)}
            />
          </div>
          <label>
            Quantity{" "}
            <input
              type="number"
              min="0.001"
              step="any"
              value={qty}
              onChange={(e) => setQty(Number(e.target.value))}
            />
          </label>
          <label>
            Unit cost ₹{" "}
            <input
              type="number"
              min="0"
              step="0.01"
              value={cost}
              onChange={(e) => setCost(Number(e.target.value))}
            />
          </label>
          <button
            disabled={
              !variant ||
              !Number.isFinite(qty) ||
              qty <= 0 ||
              lines.some((x) => x.variant === variant)
            }
            onClick={() => {
              setLines([
                ...lines,
                { variant, qty, cost: Math.round(cost * 100) },
              ]);
              setVariant("");
              setQty(1);
              setCost(0);
            }}
          >
            Add item
          </button>
          <button
            type="button"
            className="grid-trigger"
            onClick={() => showGrid(true)}
          >
            <Table2 />
            Size grid
          </button>
          {grid && (
            <SizeGrid
              purchase
              variants={variants}
              quantities={quantities}
              close={() => showGrid(false)}
              onAdd={(entries) => {
                setLines([
                  ...lines,
                  ...entries.map(({ item, qty, cost }) => ({
                    variant: item.id,
                    qty,
                    cost,
                  })),
                ]);
                setVariant("");
                setQty(1);
                setCost(0);
                showGrid(false);
              }}
            />
          )}
        </div>
        <Table
          headers={[
            "Product",
            "Size",
            "Quantity",
            "Unit cost",
            "Line total",
            "",
          ]}
          rows={lines.map((line) => {
            const p = s.products.find((x) => x.id === line.variant);
            return [
              p?.name ?? "Product",
              [p?.size, p?.colour].filter(Boolean).join(" / "),
              line.qty,
              money(line.cost),
              money(line.cost * line.qty),
              <button
                key={line.variant}
                onClick={() =>
                  setLines(lines.filter((x) => x.variant !== line.variant))
                }
              >
                Remove
              </button>,
            ];
          })}
        />
        <label>
          <input
            type="checkbox"
            checked={interstate}
            onChange={(e) => setInterstate(e.target.checked)}
          />
          Interstate purchase
        </label>
        <label>
          Supplier invoice reference
          <input
            value={reference}
            maxLength={100}
            onChange={(e) => setReference(e.target.value)}
          />
        </label>
        <label>
          Notes{" "}
          <input
            value={note}
            maxLength={400}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <div className="actions">
          <button
            disabled={!supplier || !lines.length || task.busy}
            onClick={() => void task.run(save)}
          >
            Save draft
          </button>
          {!!record && (
            <button
              disabled={task.busy || dirty}
              onClick={() => void task.run(() => validate(record))}
            >
              Validate and add stock
            </button>
          )}
        </div>
        {!!record && dirty && (
          <p>Save changes before validating this purchase.</p>
        )}
        <p role="alert">{task.error}</p>
      </Panel>
      <Panel title="Purchase drafts">
        <Table
          headers={[
            "Recorded",
            "Invoice date",
            "Supplier",
            "Items",
            "Status",
            "",
          ]}
          rows={drafts.map((d) => [
            businessDay(d.created),
            d.invoice_date || "—",
            d.supplier_name,
            d.lines.reduce((n: number, l: Line) => n + l.qty, 0),
            d.status,
            d.status === "draft" ? (
              <div className="actions" key={d.id}>
                <button onClick={() => edit(d)}>Edit</button>
                <button
                  disabled={task.busy || (record === d.id && dirty)}
                  onClick={() => void task.run(() => validate(d.id))}
                >
                  Validate
                </button>
              </div>
            ) : (
              "Stock added"
            ),
          ])}
        />
      </Panel>
    </>
  );
}
