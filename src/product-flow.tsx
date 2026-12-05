import { businessDay } from "../shared/business-date";
import { useEffect, useState } from "react";
import { api, money, type Row, type State } from "./lib";
import { Panel, Table } from "./ui";

const total = (rows: Row[], fn: (row: Row) => number) =>
  rows.reduce((n, row) => n + fn(row), 0);

export function ProductFlow({ s }: { s: State }) {
  const products = [...new Map(s.products.map((p) => [p.product, p])).values()];
  const [selected, choose] = useState(products[0]?.product ?? "");
  const [performance, setPerformance] = useState<Row[]>([]);
  useEffect(() => {
    void api("reports?branch=" + s.branch)
      .then(setPerformance)
      .catch(() => setPerformance([]));
  }, [s.branch]);
  const variants = s.products.filter((p) => p.product === selected);
  const ids = new Set(variants.map((p) => p.id));
  const moves = s.movements.filter((m) => ids.has(m.variant));
  const purchased = total(moves, (m) =>
    m.kind === "receive" ? Math.max(0, m.delta) : 0,
  );
  const opening = total(moves, (m) =>
    m.kind === "opening" ? Math.max(0, m.delta) : 0,
  );
  const transferredIn = total(moves, (m) =>
    m.kind === "transfer" ? Math.max(0, m.delta) : 0,
  );
  const transferredOut = total(moves, (m) =>
    m.kind === "transfer" ? Math.max(0, -m.delta) : 0,
  );
  const sold = total(moves, (m) =>
    ["sale", "return", "cancel"].includes(m.kind) ? -m.delta : 0,
  );
  const stock = total(variants, (v) => v.stock);
  const revenue = total(
    performance.filter((p) => variants.some((v) => v.sku === p.sku)),
    (p) => p.gross,
  );
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(businessDay() + "T00:00:00Z");
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - (5 - i));
    return d.toISOString().slice(0, 7);
  });
  const monthly = months.map((month) => ({
    month,
    bought: total(
      moves.filter((m) => businessDay(m.created).slice(0, 7) === month),
      (m) => (m.kind === "receive" ? Math.max(0, m.delta) : 0),
    ),
    sold: total(
      moves.filter((m) => businessDay(m.created).slice(0, 7) === month),
      (m) =>
        m.kind === "sale"
          ? -m.delta
          : ["return", "cancel"].includes(m.kind)
            ? -m.delta
            : 0,
    ),
  }));
  const max = Math.max(1, ...monthly.flatMap((m) => [m.bought, m.sold]));
  return (
    <>
      <Panel title="Product stock flow">
        <label>
          Product
          <select value={selected} onChange={(e) => choose(e.target.value)}>
            {products.map((p) => (
              <option key={p.product} value={p.product}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {!products.length && <p>Add a product first to see its stock flow.</p>}
        {!!products.length && (
          <div className="metrics">
            <div>
              <small>Purchased</small>
              <strong>{purchased}</strong>
            </div>
            <div>
              <small>Opening stock</small>
              <strong>{opening}</strong>
            </div>
            <div>
              <small>Transferred in / out</small>
              <strong>
                {transferredIn} / {transferredOut}
              </strong>
            </div>
            <div>
              <small>Net sold</small>
              <strong>{sold}</strong>
            </div>
            <div>
              <small>In stock</small>
              <strong>{stock}</strong>
            </div>
            <div>
              <small>Sales value</small>
              <strong>{money(revenue)}</strong>
            </div>
          </div>
        )}
      </Panel>
      {!!products.length && (
        <Panel title="Monthly movement">
          {monthly.map((m) => (
            <div key={m.month} className="flow-month">
              <span>{m.month}</span>
              <div>
                <small>Purchased {m.bought}</small>
                <div
                  className="flow-bar"
                  style={{ width: (m.bought / max) * 100 + "%" }}
                />
              </div>
              <div>
                <small>Net sold {m.sold}</small>
                <div
                  className="flow-bar sold"
                  style={{ width: (Math.max(0, m.sold) / max) * 100 + "%" }}
                />
              </div>
            </div>
          ))}
        </Panel>
      )}
      {!!products.length && (
        <Panel title="Sizes and stock">
          <Table
            headers={["Size", "Colour", "SKU", "Stock", "Low stock at"]}
            rows={variants.map((v) => [
              v.size,
              v.colour,
              v.sku,
              v.stock,
              v.low,
            ])}
          />
        </Panel>
      )}
    </>
  );
}
