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
    [version, update] = useState(0),
    [month, chooseMonth] = useState(
      new Date(Date.now() + 19800000).toISOString().slice(0, 7),
    ),
    [salaryStaff, chooseSalaryStaff] = useState(s.staff[0]?.id ?? ""),
    task = useTask();
  const isPayroll = kind === "payroll";
  useEffect(() => {
    void task.run(async () => {
      setItems(await api("outgoings?branch=" + s.branch + "&kind=" + kind));
    });
  }, [s.branch, kind, version]);
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const active = items.filter((x) => !x.voided);
  const shown = isPayroll ? items.filter((x) => x.period === month) : items;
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
          <strong>
            {money(
              active
                .filter((x) => x.paid_on.slice(0, 7) === today.slice(0, 7))
                .reduce((n, x) => n + x.amount, 0),
            )}
          </strong>
        </div>
      </div>
      <Panel title={isPayroll ? "Record salary payment" : "Record an expense"}>
        <p>
          {isPayroll
            ? "Enter a salary payment already made to a staff member."
            : "Enter a shop cost such as rent, electricity or transport."}
        </p>
        <Form
          key={kind + version}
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
                  select("category", "Type of expense", [
                    "Rent",
                    "Electricity",
                    "Transport",
                    "Supplies",
                    "Repairs",
                    "Other",
                  ]),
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
          ]}
          action={isPayroll ? "Save salary payment" : "Save expense"}
          submit={async (d) => {
            await api("outgoings", {
              ...d,
              kind,
              branch: s.branch,
              category: isPayroll ? "Salary" : d.category,
              amount: Math.round(d.amount * 100),
            });
            update((n) => n + 1);
          }}
        />
      </Panel>
      <Panel title={isPayroll ? "Salary payments" : "Expense history"}>
        <p role="alert">{task.error}</p>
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
          onClick={() => csv(isPayroll ? "payroll" : "expenses", shown)}
        >
          Download CSV
        </button>
        <Table
          headers={
            isPayroll
              ? ["Date", "Month", "Staff", "Amount", "Paid by", "Note", ""]
              : ["Date", "Type", "Amount", "Paid by", "Note", ""]
          }
          rows={shown.map((x) => [
            x.paid_on,
            isPayroll ? x.period : x.category,
            ...(isPayroll ? [x.staff_name] : []),
            money(x.amount),
            x.method,
            x.note,
            x.voided ? (
              "Voided"
            ) : (
              <button
                key={x.id}
                onClick={() => {
                  if (confirm("Void this payment record?"))
                    void task.run(async () => {
                      await api("outgoings/" + x.id + "/void", {});
                      update((n) => n + 1);
                    });
                }}
              >
                Void
              </button>
            ),
          ])}
        />
      </Panel>
    </>
  );
}
