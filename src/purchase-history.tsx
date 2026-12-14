import { usePage } from "./paging";
import { businessDay } from "../shared/business-date";
import { useState } from "react";
import { api, money, type Row, type State, useTask } from "./lib";
import { Panel, Table } from "./ui";

export function PurchaseHistory({ s }: { s: State }) {
  const [query, search] = useState(""),
    [status, filter] = useState("all"),
    [detail, show] = useState<Row | null>(null),
    task = useTask();
  const results = usePage(
    "purchases",
    s.branch,
    query,
    "&status=" + encodeURIComponent(status),
    s,
  );
  const shown = results.items;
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
          businessDay(d.created),
          s.contacts.find((c) => c.id === d.party)?.name ?? "",
          d.kind === "order"
            ? "Order"
            : d.kind === "receive"
              ? "Stock received"
              : "Return",
          d.status,
          money(d.total),
          <button
            key={d.id}
            onClick={() =>
              void task.run(async () =>
                show({ ...(await api("invoice/" + d.id)), status: d.status }),
              )
            }
          >
            Details
          </button>,
        ])}
      />
      {results.controls}
      <p role="alert">{task.error}</p>
      {detail && (
        <Panel title={detail.number + " · " + detail.status}>
          <p>
            {businessDay(detail.created)} · {money(detail.total)}
          </p>
          {detail.kind === "receive" && (
            <>
              {!!detail.data?.additionalCost && (
                <p>
                  {detail.data.expenseAmount
                    ? "Extra charges recorded as a separate expense"
                    : "Extra charges included in line totals"}{" "}
                  · {money(detail.data.additionalCost)}
                </p>
              )}
              <p>
                GST {money(detail.cgst + detail.sgst + detail.igst)} · Paid at
                receipt {money(detail.total - detail.credit)}{" "}
                {detail.payments.map((p: Row) => p.method).join(", ")} · Balance
                at receipt {money(detail.credit)}
              </p>
            </>
          )}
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
