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
    [payroll, setPayroll] = useState<Row[]>([]);
  useEffect(() => {
    api("branches-report")
      .then(list)
      .catch((e) => error(e.message));
    api("reports?branch=" + s.branch)
      .then(set)
      .catch((e) => error(e.message));
    api("outgoings?branch=" + s.branch + "&kind=expense")
      .then(setExpenses)
      .catch((e) => error(e.message));
    if (s.user.role === "owner")
      api("outgoings?branch=" + s.branch + "&kind=payroll")
        .then(setPayroll)
        .catch((e) => error(e.message));
  }, [s]);
  const sales = s.docs.filter((x) =>
      ["sale", "return", "cancel"].includes(x.kind),
    ),
    day = (v: string) =>
      new Date(new Date(v).getTime() + 19800000).toISOString().slice(0, 10),
    today = day(new Date().toISOString()),
    sold = sum(sales, "base"),
    cost = sum(products, "cost"),
    collections = s.payments.filter((x) =>
      ["sale", "return", "cancel", "customer-payment"].includes(x.kind),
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
    [
      "Sales this month",
      sum(
        sales.filter((v) => day(v.created).slice(0, 7) === today.slice(0, 7)),
        "total",
      ),
    ],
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
        s.docs.filter((v) => ["receive", "purchase-return"].includes(v.kind)),
        "total",
      ),
    ],
    ["Gross profit at recorded cost", sold - cost],
    [
      "Recorded expenses",
      sum(
        expenses.filter((x) => !x.voided),
        "amount",
      ),
    ],
    ...(s.user.role === "owner"
      ? [
          [
            "Salary payments",
            sum(
              payroll.filter((x) => !x.voided),
              "amount",
            ),
          ] as [string, number],
        ]
      : []),
  ];
  return (
    <>
      <div className="metrics">
        {metrics.map(([k, n]) => (
          <div key={k}>
            <small>{k}</small>
            <strong>{money(n)}</strong>
          </div>
        ))}
      </div>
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
          headers={[
            "Shop",
            "Branch",
            "Invoices",
            "Net sales",
            "Customer credit",
          ]}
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
