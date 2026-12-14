import { apiRoot } from "./lib";
import { businessDay } from "../shared/business-date";
import { useEffect, useState } from "react";
import { api, csv, money, type Row, type State, useTask } from "./lib";
import { Form, Panel, Table, field, num, select } from "./ui";

export function Spending({
  s,
  kind,
  reload,
}: {
  s: State;
  kind: "expense" | "payroll";
  reload?: () => Promise<void>;
}) {
  const [items, setItems] = useState<Row[]>([]),
    [page, turn] = useState(0),
    [summary, changeSummary] = useState<Row>({
      more: false,
      breakdown: [],
      categories: [],
      monthly: 0,
    }),
    [history, showHistory] = useState<Row[] | null>(null),
    [edit, editing] = useState<Row | null>(null),
    [filter, filterBy] = useState(""),
    [from, start] = useState(""),
    [to, end] = useState(""),
    [version, update] = useState(0),
    [month, chooseMonth] = useState(businessDay().slice(0, 7)),
    [salaryStaff, chooseSalaryStaff] = useState(s.staff[0]?.id ?? ""),
    task = useTask();
  const isPayroll = kind === "payroll";
  const search = new URLSearchParams({
    branch: s.branch,
    kind,
    from,
    to,
    category: filter,
    period: isPayroll ? month : "",
  });
  const pageUrl = "spending-page?" + search;
  useEffect(() => turn(0), [pageUrl]);
  useEffect(() => {
    let active = true;
    void task.run(async () => {
      const data = await api(pageUrl + "&offset=" + page * 50);
      if (active) {
        setItems(data.items);
        changeSummary(data);
      }
    });
    return () => {
      active = false;
    };
  }, [pageUrl, page, version]);
  const today = businessDay(),
    shown = items;
  const baseCategories = [
    "Rent",
    "Salaries",
    "Miscellaneous",
    "Electricity",
    "Water",
    "Internet and telephone",
    "Transport",
    "Packing materials",
    "Maintenance and repairs",
    "Cleaning",
    "Marketing",
    "Supplies",
    "Repairs",
    "Other",
  ];
  const categories = [...new Set([...baseCategories, ...summary.categories])];
  return (
    <>
      {isPayroll && (
        <Panel title="Staff monthly salaries">
          <Table
            headers={["Staff", "Role", "Monthly salary", ""]}
            rows={s.staff.map((person) => [
              person.name,
              person.role,
              money(person.salary ?? 0),
              <button
                key={person.id}
                onClick={() => chooseSalaryStaff(person.id)}
              >
                Set salary
              </button>,
            ])}
          />
          {!!salaryStaff && (
            <Form
              key={salaryStaff}
              fields={[
                num(
                  "salary",
                  "Monthly salary ₹",
                  (s.staff.find((x) => x.id === salaryStaff)?.salary ?? 0) /
                    100,
                ),
              ]}
              action="Save monthly salary"
              submit={async (d) => {
                await api("staff-salary", {
                  user: salaryStaff,
                  amount: Math.round(d.salary * 100),
                });
                await reload?.();
              }}
            />
          )}
        </Panel>
      )}
      <div className="metrics">
        <div>
          <small>
            {isPayroll ? "Salary paid this month" : "Expenses this month"}
          </small>
          <strong>{money(summary.monthly)}</strong>
        </div>
      </div>
      <Panel title={isPayroll ? "Record salary payment" : "Record an expense"}>
        <p>
          {isPayroll
            ? "Enter a salary payment already made to a staff member."
            : "Enter a shop cost such as rent, electricity or transport."}
        </p>
        <Form
          key={kind + version + (edit?.id ?? "")}
          fields={[
            ...(isPayroll
              ? [
                  select(
                    "staff",
                    "Staff member",
                    s.staff
                      .filter((x) => x.active)
                      .map((x) => [x.id, x.name] as [string, string]),
                  ),
                  {
                    name: "period",
                    title: "Salary month",
                    type: "month",
                    value: today.slice(0, 7),
                  },
                ]
              : [
                  select("category", "Type of expense", categories),
                  field("custom", "New category (optional)", true),
                ]),
            num("amount", "Amount paid ₹"),
            select("method", "Paid by", ["cash", "UPI", "card", "bank"]),
            {
              name: "paid_on",
              title: "Payment date",
              type: "date",
              value: today,
            },
            field("note", "Note", true),
            ...(isPayroll
              ? [
                  field(
                    "additional_reason",
                    "Reason for additional salary payment (if applicable)",
                    true,
                  ),
                ]
              : []),
          ].map((f) =>
            edit
              ? {
                  ...f,
                  value:
                    f.name === "amount"
                      ? edit.amount / 100
                      : (edit[f.name] ?? ("value" in f ? f.value : "")),
                }
              : f,
          )}
          action={
            edit
              ? "Save correction"
              : isPayroll
                ? "Save salary payment"
                : "Save expense"
          }
          submit={async (d) => {
            const slot = ["spending", s.user.t, s.user.id, s.branch, kind].join(
              "/",
            );
            const key = sessionStorage.getItem(slot) ?? crypto.randomUUID();
            sessionStorage.setItem(slot, key);
            await api(edit ? "outgoings/" + edit.id + "/edit" : "outgoings", {
              key,
              revision: edit?.revision,
              ...d,
              kind,
              branch: s.branch,
              category: isPayroll ? "Salary" : d.custom?.trim() || d.category,
              amount: Math.round(d.amount * 100),
            });
            sessionStorage.removeItem(slot);
            editing(null);
            update((n) => n + 1);
          }}
        />
      </Panel>
      <Panel title={isPayroll ? "Salary payments" : "Expense history"}>
        <p role="alert">{task.error}</p>
        {!isPayroll && (
          <>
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
              <input
                type="date"
                value={to}
                onChange={(e) => end(e.target.value)}
              />
            </label>
            <label>
              Category
              <select value={filter} onChange={(e) => filterBy(e.target.value)}>
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <button
              onClick={() => {
                start(today);
                end(today);
              }}
            >
              Today
            </button>
            <button
              onClick={() => {
                start(
                  new Date(Date.parse(today + "T00:00:00Z") - 6 * 86400000)
                    .toISOString()
                    .slice(0, 10),
                );
                end(today);
              }}
            >
              Last 7 days
            </button>
            <button
              onClick={() => {
                start(today.slice(0, 7) + "-01");
                end(today);
              }}
            >
              This month
            </button>
            <p>
              Filtered expenses{" "}
              {money(
                summary.breakdown.reduce(
                  (n: number, x: Row) => n + x.amount,
                  0,
                ),
              )}
            </p>
            <Table
              headers={["Category", "Amount"]}
              rows={summary.breakdown.map((r: Row) => [
                r.category,
                money(r.amount),
              ])}
            />
          </>
        )}
        {edit && (
          <button onClick={() => editing(null)}>Cancel correction</button>
        )}
        {isPayroll && (
          <label>
            Salary month{" "}
            <input
              type="month"
              value={month}
              onChange={(e) => chooseMonth(e.target.value)}
            />
          </label>
        )}
        <button
          disabled={!shown.length}
          onClick={() =>
            task.run(async () => {
              const data: Row[] = [];
              for (let i = 0; ; i += 50) {
                const chunk = await api(pageUrl + "&offset=" + i);
                data.push(...chunk.items);
                if (!chunk.more) break;
              }
              csv(kind, data);
            })
          }
        >
          Download CSV
        </button>
        <button disabled={!page} onClick={() => turn(page - 1)}>
          Previous page
        </button>
        <button disabled={!summary.more} onClick={() => turn(page + 1)}>
          Next page
        </button>
        <Table
          headers={
            isPayroll
              ? [
                  "Date",
                  "Month",
                  "Staff",
                  "Amount",
                  "Paid by",
                  "Note",
                  "Recorded by",
                  "",
                ]
              : [
                  "Date",
                  "Type",
                  "Amount",
                  "Payment source",
                  "Note",
                  "Recorded by",
                  "",
                ]
          }
          rows={shown.map((x) => [
            x.paid_on,
            isPayroll ? x.period : x.category,
            ...(isPayroll ? [x.staff_name] : []),
            money(x.amount),
            x.method,
            x.note,
            <div>
              {x.created_by || "—"}{" "}
              {!isPayroll && x.revision > 1 && (
                <button
                  onClick={() =>
                    task.run(async () =>
                      showHistory(await api("outgoings/" + x.id + "/history")),
                    )
                  }
                >
                  Correction history
                </button>
              )}
            </div>,
            x.purchase_number ? (
              <small>Recorded with purchase</small>
            ) : !isPayroll && !x.voided ? (
              <div>
                <button onClick={() => editing(x)}>Edit expense</button>{" "}
                {x.has_receipt ? (
                  <a href={apiRoot + "outgoings/" + x.id + "/receipt"}>
                    Download receipt
                  </a>
                ) : (
                  <label>
                    Attach receipt
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file)
                          void task.run(async () => {
                            const r = await fetch(
                              apiRoot + "outgoings/" + x.id + "/receipt",
                              { method: "POST", body: file },
                            );
                            if (!r.ok)
                              throw Error(((await r.json()) as Row).error);
                            update((n) => n + 1);
                          });
                      }}
                    />
                  </label>
                )}{" "}
                <button
                  onClick={() => {
                    const reason = prompt(
                      "Reason for voiding this expense",
                    )?.trim();
                    if (reason)
                      void task.run(async () => {
                        await api("outgoings/" + x.id + "/void", { reason });
                        update((n) => n + 1);
                      });
                  }}
                >
                  Void
                </button>
              </div>
            ) : x.voided ? (
              "Voided · " + (x.void_reason || "Legacy entry")
            ) : (
              <button
                key={x.id}
                onClick={() => {
                  const reason = prompt(
                    "Reason for voiding this payment",
                  )?.trim();
                  if (reason)
                    void task.run(async () => {
                      await api("outgoings/" + x.id + "/void", { reason });
                      update((n) => n + 1);
                    });
                }}
              >
                Void
              </button>
            ),
          ])}
        />
        {history && (
          <section>
            <h3>Correction history</h3>
            <Table
              headers={[
                "Date",
                "Staff",
                "Previous amount",
                "Corrected amount",
                "Previous category",
                "Corrected category",
                "Previous description",
                "Corrected description",
              ]}
              rows={history.map((h) => {
                const before = JSON.parse(h.before_json),
                  after = JSON.parse(h.after_json);
                return [
                  businessDay(h.at),
                  h.name,
                  money(h.before_amount),
                  money(h.after_amount),
                  before.category,
                  after.category,
                  before.note,
                  after.note,
                ];
              })}
            />
            <button onClick={() => showHistory(null)}>Close history</button>
          </section>
        )}
      </Panel>
    </>
  );
}
