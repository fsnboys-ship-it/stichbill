import { businessDay } from "../shared/business-date";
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
    [redemptions, setRedemptions] = useState<Row[]>([]),
    [payroll, setPayroll] = useState<Row[]>([]),
    [range, chooseRange] = useState("month"),
    [customFrom, changeFrom] = useState(businessDay().slice(0, 7) + "-01"),
    [customTo, changeTo] = useState(businessDay());
  const day = businessDay;
  const today = day(new Date().toISOString());
  const start = new Date(today + "T00:00:00Z");
  if (range === "week") start.setUTCDate(start.getUTCDate() - 6);
  else if (range === "month") start.setUTCDate(1);
  else if (range === "6months") {
    start.setUTCDate(1);
    start.setUTCMonth(start.getUTCMonth() - 5);
  } else if (range === "year") {
    start.setUTCMonth(0);
    start.setUTCDate(1);
  }
  const from =
      range === "custom" ? customFrom : start.toISOString().slice(0, 10),
    to = range === "custom" ? customTo : today;
  useEffect(() => {
    let current = true;
    error("");
    setRedemptions([]);
    const load = async () => {
      const [branchRows, productRows, expenseRows, salaryRows, redemptionRows] =
        await Promise.all([
          api("branches-report?from=" + from + "&to=" + to),
          api("reports?branch=" + s.branch + "&from=" + from + "&to=" + to),
          api("outgoings?branch=" + s.branch + "&kind=expense"),
          s.user.role === "owner"
            ? api("outgoings?branch=" + s.branch + "&kind=payroll")
            : Promise.resolve([]),
          api("campaign-redemptions?branch=" + s.branch + "&from=" + from + "&to=" + to),
        ]);
      if (current) {
        list(branchRows);
        set(productRows);
        setExpenses(expenseRows);
        setPayroll(salaryRows);
        setRedemptions(redemptionRows);
      }
    };
    void load().catch((e) => {
      if (current) error(e.message);
    });
    return () => {
      current = false;
    };
  }, [s.branch, s.user.role, from, to]);
  const sales = s.docs.filter(
      (x) =>
        ["sale", "return", "cancel"].includes(x.kind) &&
        day(x.created) >= from &&
        day(x.created) <= to,
    ),
    sold = sum(sales, "base"),
    cost = sum(products, "cost"),
    collections = s.payments.filter(
      (x) =>
        [
          "sale",
          "return",
          "cancel",
          "customer-payment",
          "customer-payment-reversal",
        ].includes(x.kind) &&
        day(x.created) >= from &&
        day(x.created) <= to,
    ),
    gst = sales.map((v) => ({
      number: v.number,
      date: businessDay(v.created),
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
    [
      "Gross sales before returns (excl. tax)",
      sum(
        sales.filter((d) => d.kind === "sale"),
        "base",
      ),
    ],
    ["Net sales before tax", sold],
    [
      "Invoice refunds including tax",
      -sum(
        sales.filter((d) => d.kind !== "sale"),
        "total",
      ),
    ],
    ["Cost of goods sold", cost],
    ["Net discounts", sum(products, "discount")],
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
            day(v.created) >= from &&
            day(v.created) <= to,
        ),
        "total",
      ),
    ],
    ["Gross profit", sold - cost],
    ...(s.user.role === "owner"
      ? [
          [
            "Net profit",
            sold -
              cost -
              sum(
                [...expenses, ...payroll].filter(
                  (x) => !x.voided && x.paid_on >= from && x.paid_on <= to,
                ),
                "amount",
              ),
          ] as [string, number],
        ]
      : []),
    [
      "Recorded expenses",
      sum(
        expenses.filter(
          (x) => !x.voided && x.paid_on >= from && x.paid_on <= to,
        ),
        "amount",
      ),
    ],
    ...(s.user.role === "owner"
      ? [
          [
            "Salary payments",
            sum(
              payroll.filter(
                (x) => !x.voided && x.paid_on >= from && x.paid_on <= to,
              ),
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
    const category = p.category ?? "Other";
    categoryTotals.set(category, (categoryTotals.get(category) ?? 0) + p.gross);
  }
  const categoryMax = Math.max(1, ...categoryTotals.values());
  const supplierRows = s.contacts
    .filter((c) => c.kind === "supplier")
    .map((c) => {
      const ds = s.docs.filter(
        (d) =>
          d.party === c.id && day(d.created) >= from && day(d.created) <= to,
      );
      return {
        name: c.name,
        purchases_paise: sum(
          ds.filter((d) => d.kind === "receive"),
          "total",
        ),
        returns_paise: -sum(
          ds.filter((d) => d.kind === "purchase-return"),
          "total",
        ),
        payments_paise: sum(
          ds.filter((d) =>
            ["supplier-payment", "supplier-payment-reversal"].includes(d.kind),
          ),
          "total",
        ),
        balance_now_paise: c.balance,
      };
    });
  return (
    <>
      <label>
        Report period{" "}
        <select value={range} onChange={(e) => chooseRange(e.target.value)}>
          <option value="today">Today</option>
          <option value="week">Last 7 days</option>
          <option value="month">This month</option>
          <option value="6months">Last 6 months</option>
          <option value="custom">Custom dates</option>
          <option value="year">This year</option>
        </select>
      </label>
      {range === "custom" && (
        <>
          <label>
            Start date
            <input
              type="date"
              value={customFrom}
              onChange={(e) => changeFrom(e.target.value)}
            />
          </label>
          <label>
            End date
            <input
              type="date"
              min={customFrom}
              value={customTo}
              onChange={(e) => changeTo(e.target.value)}
            />
          </label>
        </>
      )}
      <button onClick={() => window.print()}>Print report / save PDF</button>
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
          {money(s.products.reduce((n, v) => n + v.stock_value, 0))}
        </p>
        <div className="actions">
          {[
            [
              "Transactions",
              s.docs
                .filter((d) => day(d.created) >= from && day(d.created) <= to)
                .map((d) => ({ ...d, business_date: day(d.created) })),
            ],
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
      <Panel title="Cashier performance">
        <Table
          headers={["Cashier", "Sales transactions", "Sales incl. tax"]}
          rows={[
            ...new Set(
              sales.filter((d) => d.kind === "sale").map((d) => d.cashier),
            ),
          ].map((c) => {
            const ds = sales.filter(
              (d) => d.cashier === c && d.kind === "sale",
            );
            return [c, ds.length, money(sum(ds, "total"))];
          })}
        />
      </Panel>
      <Panel title="Supplier report">
        <button onClick={() => csv("supplier-report", supplierRows)}>
          Supplier report CSV
        </button>
        <Table
          headers={[
            "Supplier",
            "Purchases",
            "Returns",
            "Payments net of reversals",
            "Outstanding now",
          ]}
          rows={supplierRows.map((r) => [
            r.name,
            money(r.purchases_paise),
            money(r.returns_paise),
            money(r.payments_paise),
            money(r.balance_now_paise),
          ])}
        />
      </Panel>
      <Panel title="Payments by method">
        <Table
          headers={["Method", "Collected (manual)"]}
          rows={["cash", "UPI", "card", "bank"].map((m) => [
            m,
            money(
              sum(
                collections.filter((p) => p.method === m),
                "amount",
              ),
            ),
          ])}
        />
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
      <Panel title="Campaign offer redemptions">
        <button disabled={!redemptions.length} onClick={() => csv("campaign-redemptions", redemptions)}>
          Campaign redemptions CSV
        </button>
        <Table
          headers={["Campaign", "Offer code", "Recorded redemptions", "Original invoice value"]}
          rows={redemptions.map((r) => [r.name, r.code, r.redemptions, money(r.sales_paise)])}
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
