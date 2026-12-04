import { useEffect, useState } from "react";
import { api, csv, money, type State, type Row } from "./lib";
import { Panel, Table } from "./ui";
const sum = (list: Row[], k: string) =>
  list.reduce((n, v) => n + Number(v[k]), 0);
export function Reports({ s }: { s: State }) {
  const [products, set] = useState<Row[]>([]),
    [err, error] = useState(""),
    [branches, list] = useState<Row[]>([]),
    [expenses, setExpenses] = useState<Row[]>([]),
    [payroll, setPayroll] = useState<Row[]>([]),
    [range, chooseRange] = useState("month");
  const day = (v: string) =>
    new Date(new Date(v).getTime() + 19800000).toISOString().slice(0, 10);
  const today = day(new Date().toISOString());
  const start = new Date(today + "T00:00:00Z");
  if (range === "week") start.setUTCDate(start.getUTCDate() - 6);
  else if (range === "month") start.setUTCDate(1);
  else if (range === "6months") {
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() - 5);
  } else {
    start.setUTCMonth(0);
    start.setUTCDate(1);
  }
  const from = start.toISOString().slice(0, 10);
  useEffect(() => {
    api("branches-report?from=" + from)
      .then(list)
      .catch((e) => error(e.message));
    api("reports?branch=" + s.branch + "&from=" + from)
      .then(set)
      .catch((e) => error(e.message));
    api("outgoings?branch=" + s.branch + "&kind=expense")
      .then(setExpenses)
      .catch((e) => error(e.message));
    if (s.user.role === "owner")
      api("outgoings?branch=" + s.branch + "&kind=payroll")
        .then(setPayroll)
        .catch((e) => error(e.message));
  }, [s.branch, s.user.role, from]);
  const sales = s.docs.filter(
      (x) =>
        ["sale", "return", "cancel"].includes(x.kind) && day(x.created) >= from,
    ),
    sold = sum(sales, "base"),
    cost = sum(products, "cost"),
    collections = s.payments.filter(
      (x) =>
        ["sale", "return", "cancel", "customer-payment"].includes(x.kind) &&
        day(x.created) >= from,
    ),
    gst = sales.map((v) => ({
      number: v.number,
      date: v.created.slice(0, 10),
      taxable: v.base / 100,
      CGST: v.cgst / 100,
      SGST: v.sgst / 100,
      IGST: v.igst / 100,
    }));
  const metrics: [string, number][] = [
    [
      "Sales today",
      sum(
        sales.filter((v) => day(v.created) === today),
        "total",
      ),
    ],
    ["Sales in selected period", sum(sales, "total")],
    ["Collections", sum(collections, "amount")],
    [
      "Customer credit",
      sum(
        s.contacts.filter((c) => c.kind === "customer"),
        "balance",
      ),
    ],
    [
      "Net purchases",
      sum(
        s.docs.filter(
          (v) =>
            ["receive", "purchase-return"].includes(v.kind) &&
            day(v.created) >= from,
        ),
        "total",
      ),
    ],
    ["Gross profit at recorded cost", sold - cost],
    [
      "Recorded expenses",
      sum(
        expenses.filter((x) => !x.voided && x.paid_on >= from),
        "amount",
      ),
    ],
    ...(s.user.role === "owner"
      ? [
          [
            "Salary payments",
            sum(
              payroll.filter((x) => !x.voided && x.paid_on >= from),
              "amount",
            ),
          ] as [string, number],
        ]
      : []),
  ];
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - (6 - i));
    const date = d.toISOString().slice(0, 10);
    return {
      date,
      amount: sum(
        sales.filter((x) => day(x.created) === date),
        "total",
      ),
    };
  });
  const weekMax = Math.max(1, ...week.map((x) => x.amount));
  const categoryTotals = new Map<string, number>();
  for (const p of products) {
    const category =
      s.products.find((v) => v.sku === p.sku)?.category ?? "Other";
    categoryTotals.set(category, (categoryTotals.get(category) ?? 0) + p.gross);
  }
  const categoryMax = Math.max(1, ...categoryTotals.values());
  return (
    <>
      <label>
        Report period{" "}
        <select value={range} onChange={(e) => chooseRange(e.target.value)}>
          <option value="week">Last 7 days</option>
          <option value="month">This month</option>
          <option value="6months">Last 6 months</option>
          <option value="year">This year</option>
        </select>
      </label>
      <div className="metrics">
        {metrics.map(([k, n]) => (
          <div key={k}>
            <small>{k}</small>
            <strong>{money(n)}</strong>
          </div>
        ))}
      </div>
      <Panel title="Sales trend · last 7 days">
        <div className="week-chart">
          {week.map((x) => (
            <div key={x.date}>
              <strong>{money(x.amount)}</strong>
              <div
                className="week-bar"
                style={{
                  height: Math.max(4, (x.amount / weekMax) * 100) + "%",
                }}
              />
              <small>{x.date.slice(5)}</small>
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="Sales by category">
        {[...categoryTotals.entries()].map(([name, value]) => (
          <div className="flow-month" key={name}>
            <span>{name}</span>
            <div>
              <div
                className="flow-bar"
                style={{
                  width: Math.max(2, (value / categoryMax) * 100) + "%",
                }}
              />
            </div>
            <strong>{money(value)}</strong>
          </div>
        ))}
        {!categoryTotals.size && <p>No sales in this period.</p>}
      </Panel>
      <Panel title={"Branch performance · " + s.shop.branchName}>
        <p>
          Gross margin {sold ? ((100 * (sold - cost)) / sold).toFixed(1) : "0"}%
          · Branch stock value{" "}
          {money(s.products.reduce((n, v) => n + v.cost * v.stock, 0))}
        </p>
        <div className="actions">
          {[
            ["Transactions", s.docs],
            ["Stock", s.products],
            ["Customers", s.contacts.filter((v) => v.kind === "customer")],
            ["GST", gst],
            ["Products", products],
          ].map(([n, v]) => (
            <button
              key={String(n)}
              disabled={!(v as Row[]).length}
              onClick={() => csv(n as string, v as Row[])}
            >
              {String(n)} CSV
            </button>
          ))}
        </div>
      </Panel>
      <Panel title="Compare branches">
        <Table
          headers={["Shop", "Branch", "Invoices", "Net sales", "Credit change"]}
          rows={branches.map((b) => [
            b.shop,
            b.name,
            b.invoices,
            money(b.sales),
            money(b.outstanding),
          ])}
        />
      </Panel>
      <Panel title="GST register">
        <Table
          headers={["Number", "Taxable ₹", "CGST ₹", "SGST ₹", "IGST ₹"]}
          rows={gst.map((x) => [x.number, x.taxable, x.CGST, x.SGST, x.IGST])}
        />
      </Panel>
      <Panel title="Product performance">
        <p>{err}</p>
        <Table
          headers={[
            "Style",
            "SKU",
            "Net units",
            "Gross sales",
            "Recorded cost",
          ]}
          rows={products.map((v) => [
            v.name,
            v.sku,
            v.units,
            money(v.gross),
            money(v.cost),
          ])}
        />
      </Panel>
    </>
  );
}
