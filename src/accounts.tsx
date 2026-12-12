import { useState, useEffect } from "react";
import { api, csv, money, useTask, type Row, type State } from "./lib";
import { Form, num, Panel, Table } from "./ui";
import { businessDay } from "../shared/business-date";
export function OwnerSummary() {
  const [from, start] = useState(businessDay().slice(0, 7) + "-01"),
    [to, end] = useState(businessDay()),
    [items, set] = useState<Row[]>([]),
    [error, err] = useState("");
  useEffect(() => {
    let current = true;
    api("business-totals?from=" + from + "&to=" + to)
      .then((x) => {
        if (current) {
          set(x);
          err("");
        }
      })
      .catch((e) => {
        if (current) {
          err(e.message);
          set([]);
        }
      });
    return () => {
      current = false;
    };
  }, [from, to]);
  const keys = [
    "sales",
    "revenue",
    "cost",
    "expenses",
    "cash",
    "digital",
    "customer",
    "supplier",
    "stock_value",
    "low",
  ];
  const row = (v: Row) => [
    v.shop + " / " + v.name,
    money(v.sales),
    money(v.revenue),
    money(v.revenue - v.cost),
    money(v.expenses),
    money(v.revenue - v.cost - v.expenses),
    money(v.cash),
    money(v.digital),
    money(v.customer),
    money(v.supplier),
    money(v.stock_value),
    v.low,
  ];
  const totals: Row = { shop: "All shops", name: "Total" };
  for (const k of keys) totals[k] = items.reduce((n, x) => n + x[k], 0);
  return (
    <Panel title="All shops">
      <div className="date-range">
        <label>
          From
          <input
            type="date"
            value={from}
            onChange={(e) => start(e.target.value)}
          />
        </label>
        <label>
          Through
          <input type="date" value={to} onChange={(e) => end(e.target.value)} />
        </label>
      </div>
      <p>{error}</p>
      <Table
        headers={[
          "Branch",
          "Sales",
          "Revenue before tax",
          "Gross profit",
          "Expenses incl. payroll",
          "Net profit",
          "Cash",
          "Digital",
          "Customer balance now",
          "Supplier balance now",
          "Stock value now",
          "Low variants now",
        ]}
        rows={[...items, totals].map(row)}
      />
    </Panel>
  );
}
export function Register({ s }: { s: State }) {
  const [day, setDay] = useState(businessDay()),
    [data, set] = useState<Row>(),
    [q, search] = useState(""),
    task = useTask();
  const url = "till?branch=" + s.branch + "&day=" + day;
  const load = async () => set(await api(url));
  useEffect(() => {
    set(undefined);
    void task.run(load);
  }, [url]);
  const payments = s.payments
    .map<Row>((p) => ({
      ...p,
      number: s.docs.find((d) => d.id === p.id)?.number,
    }))
    .filter(
      (p) =>
        businessDay(p.created) === day &&
        [p.number, p.method, p.kind]
          .join(" ")
          .toLowerCase()
          .includes(q.toLowerCase()),
    );
  return (
    <>
      <Panel title="Payment register">
        <label>
          Business day
          <input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
        </label>
        <label>
          Search payments
          <input value={q} onChange={(e) => search(e.target.value)} />
        </label>
        <p>Payment methods are recorded manually.</p>
        <Table
          headers={["Number", "Type", "Method", "Amount", ""]}
          rows={payments.map((p) => [
            p.number,
            p.kind,
            p.method,
            money(p.amount),
            s.user.role !== "cashier" &&
              ["customer-payment", "supplier-payment"].includes(p.kind) && (
                <button
                  onClick={() =>
                    task.run(async () => {
                      const reason = prompt(
                        "Reason for reversing this payment",
                      );
                      if (!reason) return;
                      await api("payment-reversal/" + p.id, { reason });
                      await load();
                      location.reload();
                    })
                  }
                >
                  Reverse payment
                </button>
              ),
          ])}
        />
        <button onClick={() => csv("payments-" + day, payments)}>
          Download CSV
        </button>
      </Panel>
      <Panel
        title={s.user.role === "cashier" ? "My cash close" : "Daily cash close"}
      >
        {data && (
          <>
            <Table
              headers={["Cash movement", "Amount"]}
              rows={[
                ...data.payments.map((p: Row) => [p.kind, money(p.amount)]),
                ...(s.user.role === "cashier"
                  ? []
                  : [["Cash expenses and salaries", money(data.expenses)]]),
                ["Net cash movement", money(data.movement)],
              ]}
            />
            {data.closed ? (
              <p>
                Closed by {data.closed.name}. Expected{" "}
                {money(data.closed.expected)}, counted{" "}
                {money(data.closed.counted)}, difference{" "}
                {money(data.closed.counted - data.closed.expected)}. Changes
                since close{" "}
                {money(
                  data.movement + data.closed.opening - data.closed.expected,
                )}
                .
              </p>
            ) : (
              <Form
                fields={[
                  num("opening", "Opening cash ₹"),
                  num("counted", "Counted cash ₹"),
                ]}
                action="Record closing count"
                submit={async (d) => {
                  const opening = Math.round(d.opening * 100),
                    counted = Math.round(d.counted * 100),
                    expected = opening + data.movement;
                  if (
                    !confirm(
                      "Expected " +
                        money(expected) +
                        ", difference " +
                        money(counted - expected) +
                        ". Close register?",
                    )
                  )
                    throw Error("Close cancelled");
                  await api(url, { opening, counted, expected });
                  await load();
                }}
              />
            )}
          </>
        )}
        <p>{task.error}</p>
      </Panel>
    </>
  );
}
