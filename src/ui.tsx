import { wordInput } from "./word-input";
import { useState, type ReactNode } from "react";
import { money, type Row, useTask } from "./lib";
export function Table({
  headers,
  rows,
}: {
  headers: string[];
  rows: ReactNode[][];
}) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map((r, i) => (
              <tr key={i}>
                {r.map((cell, j) => (
                  <td key={j}>{cell}</td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={headers.length}>No records yet.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
const wordFields = new Set([
  "name",
  "business",
  "shop",
  "branch",
  "branchName",
  "brand",
  "category",
  "colour",
  "groupname",
  "state",
  "custom",
]);

export type Field = {
  name: string;
  title: string;
  type?: string;
  options?: Array<string | [string, string]>;
  value?: any;
  optional?: boolean;
  list?: string;
  min?: number;
};
export function Form({
  fields,
  action,
  submit,
  children,
}: {
  fields: Field[];
  action: string;
  submit: (d: Row) => Promise<void>;
  children?: ReactNode;
}) {
  const task = useTask(),
    [notice, set] = useState("");
  return (
    <form
      className="form"
      onSubmit={(ev) => {
        ev.preventDefault();
        const f = ev.currentTarget;
        void task.run(async () => {
          set("");
          const data = new FormData(f),
            obj: Row = {};
          for (const x of fields) {
            const v = data.get(x.name);
            obj[x.name] =
              x.type === "checkbox"
                ? v === "on"
                : x.type === "number"
                  ? Number(v)
                  : v;
          }
          await submit(obj);
          set("Saved");
        });
      }}
    >
      {fields.map((x) => (
        <label key={x.name}>
          {x.title}
          {x.options ? (
            <select name={x.name} defaultValue={x.value} required={!x.optional}>
              {x.options.map((o) => {
                const [v, n] = typeof o === "string" ? [o, o] : o;
                return (
                  <option key={v} value={v}>
                    {n}
                  </option>
                );
              })}
            </select>
          ) : (
            <input
              name={x.name}
              {...(wordFields.has(x.name) && (!x.type || x.type === "text")
                ? wordInput()
                : { autoCapitalize: "none" })}
              list={x.list}
              type={x.type ?? "text"}
              defaultValue={x.type === "checkbox" ? undefined : x.value}
              defaultChecked={x.type === "checkbox" ? !!x.value : undefined}
              minLength={x.type === "password" ? 12 : undefined}
              min={x.type === "number" ? (x.min ?? 0) : undefined}
              step={x.type === "number" ? "any" : undefined}
              required={!x.optional && x.type !== "checkbox"}
            />
          )}
        </label>
      ))}
      {children}
      <button disabled={task.busy}>{task.busy ? "Saving…" : action}</button>
      {(task.error || notice) && <p role="status">{task.error || notice}</p>}
    </form>
  );
}
export const field = (
  name: string,
  title: string,
  optional = false,
): Field => ({ name, title, optional });
export const select = (
  name: string,
  title: string,
  options: Field["options"],
): Field => ({ name, title, options });
export const num = (name: string, title: string, value = 0): Field => ({
  name,
  title,
  type: "number",
  value,
});
export function Panel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="panel">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

const dayLabel = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  timeZone: "Asia/Kolkata",
});

export function WeekChart({
  days,
}: {
  days: { date: string; amount: number }[];
}) {
  const maximum = Math.max(1, ...days.map((day) => Math.abs(day.amount)));
  return (
    <div className="week-chart">
      {days.map((day, index) => (
        <div key={day.date} title={day.date + " · " + money(day.amount)}>
          <strong>{money(day.amount)}</strong>
          <div
            className={"week-bar" + (day.amount < 0 ? " negative" : "")}
            style={
              {
                "--amount": Math.abs(day.amount) / maximum,
              } as React.CSSProperties
            }
          />
          <small>
            {index === days.length - 1
              ? "Today"
              : dayLabel.format(new Date(day.date))}
          </small>
        </div>
      ))}
    </div>
  );
}
