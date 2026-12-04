import { useState } from "react";
import { api, money, type Row, type State, useTask } from "./lib";
import { Panel, Table } from "./ui";

export function PurchaseHistory({ s }: { s: State }) {
  const [query, search] = useState(""),
    [status, filter] = useState("all"),
    [detail, show] = useState<Row | null>(null),
    task = useTask();
  const docs = s.docs.filter((d) =>
    ["order", "receive", "purchase-return"].includes(d.kind),
  );
  const statusFor = (d: Row) => {
    if (d.kind === "purchase-return") return "Returned to supplier";
    if (d.kind === "order") {
      const receipts = docs.filter(
        (x) => x.kind === "receive" && x.original === d.id,
      );
      if (!receipts.length) return "Awaiting delivery";
      return receipts.reduce((n, x) => n + x.total, 0) >= d.total
        ? "Received"
        : "Partially received";
    }
    const returned = docs.filter(
      (x) => x.kind === "purchase-return" && x.original === d.id,
    );
    if (!returned.length) return "Received";
    return -returned.reduce((n, x) => n + x.total, 0) >= d.total
      ? "Returned"
      : "Partial return";
  };
  const shown = docs.filter((d) => {
    const supplier = s.contacts.find((c) => c.id === d.party)?.name ?? "";
    return (
      (status === "all" || statusFor(d) === status) &&
      [d.number, supplier].join(" ").toLowerCase().includes(query.toLowerCase())
    );
  });
  return (
    <Panel title="Purchase history">
      <div className="actions">
        <label>
          Search{" "}
          <input
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder="Purchase number or supplier"
          />
        </label>
        <label>
          Status{" "}
          <select value={status} onChange={(e) => filter(e.target.value)}>
            {[
              "all",
              "Awaiting delivery",
              "Partially received",
              "Received",
              "Partial return",
              "Returned",
              "Returned to supplier",
            ].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Table
        headers={["Number", "Date", "Supplier", "Type", "Status", "Amount", ""]}
        rows={shown.map((d) => [
          d.number,
          d.created.slice(0, 10),
          s.contacts.find((c) => c.id === d.party)?.name ?? "",
          d.kind === "order"
            ? "Order"
            : d.kind === "receive"
              ? "Stock received"
              : "Return",
          statusFor(d),
          money(d.total),
          <button
            key={d.id}
            onClick={() =>
              void task.run(async () => show(await api("invoice/" + d.id)))
            }
          >
            Details
          </button>,
        ])}
      />
      <p role="alert">{task.error}</p>
      {detail && (
        <Panel title={detail.number + " · " + statusFor(detail)}>
          <p>
            {detail.created.slice(0, 10)} · {money(detail.total)}
          </p>
          <Table
            headers={[
              "Product",
              "Size",
              "SKU",
              "Quantity",
              "Unit cost",
              "Line total",
            ]}
            rows={(detail.data?.items ?? []).map((item: Row) => [
              item.name,
              item.size + " / " + item.colour,
              item.sku,
              item.qty,
              money(item.price),
              money(item.total),
            ])}
          />
          {detail.data?.note && <p>{detail.data.note}</p>}
          <button onClick={() => show(null)}>Close details</button>
        </Panel>
      )}
    </Panel>
  );
}
