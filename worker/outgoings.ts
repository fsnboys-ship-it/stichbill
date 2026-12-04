import { z } from "zod";
import {
  type Env,
  type User,
  audit,
  branch,
  fail,
  id,
  permit,
  rows,
  sql,
} from "./core";

const entry = z.object({
  branch: z.uuid(),
  kind: z.enum(["expense", "payroll"]),
  category: z.string().trim().min(1).max(80),
  staff: z.uuid().optional(),
  period: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional(),
  note: z.string().trim().max(400).default(""),
  amount: z.number().int().min(1).max(1e9),
  method: z.enum(["cash", "UPI", "card", "bank"]),
  paid_on: z.iso.date(),
});

export async function listOutgoings(
  e: Env,
  u: User,
  branchId: string,
  kind: string,
) {
  if (kind === "payroll") permit(u, "owner");
  else if (kind === "expense") permit(u, "owner", "manager");
  else fail("Unknown spending type");
  await branch(e, u, branchId);
  return rows(
    e,
    "select o.id,o.kind,o.category,o.staff,o.period,o.note,o.amount,o.method,o.paid_on,o.voided,u.name staff_name from outgoings o left join users u on u.t=o.t and u.id=o.staff where o.t=? and o.branch=? and o.kind=? order by o.paid_on desc,o.created desc",
    u.t,
    branchId,
    kind,
  );
}

export async function saveOutgoing(e: Env, u: User, body: unknown) {
  const d = entry.parse(body);
  permit(u, ...(d.kind === "payroll" ? ["owner"] : ["owner", "manager"]));
  await branch(e, u, d.branch);
  if (d.kind === "payroll") {
    if (!d.staff || !d.period) fail("Choose staff and salary month");
    const staff = await e.DB.prepare(
      "select id from users where t=? and id=? and active=1",
    )
      .bind(u.t, d.staff)
      .first();
    if (!staff) fail("Active staff member unavailable", 404);
  } else if (d.staff || d.period) fail("Staff and month belong to payroll");
  const recordId = id();
  await e.DB.batch([
    sql(
      e,
      "insert into outgoings(t,id,branch,kind,category,staff,period,note,amount,method,paid_on) values(?,?,?,?,?,?,?,?,?,?,?)",
      u.t,
      recordId,
      d.branch,
      d.kind,
      d.category,
      d.kind === "payroll" ? d.staff : null,
      d.kind === "payroll" ? d.period : "",
      d.note,
      d.amount,
      d.method,
      d.paid_on,
    ),
    audit(e, u, "recorded " + d.kind, recordId),
  ]);
  return { id: recordId };
}

export async function voidOutgoing(e: Env, u: User, recordId: string) {
  const row = await e.DB.prepare(
    "select branch,kind,voided from outgoings where t=? and id=?",
  )
    .bind(u.t, recordId)
    .first<{ branch: string; kind: string; voided: number }>();
  if (!row) fail("Record unavailable", 404);
  permit(u, ...(row.kind === "payroll" ? ["owner"] : ["owner", "manager"]));
  await branch(e, u, row.branch);
  if (row.voided) fail("Record already voided");
  await e.DB.batch([
    sql(e, "update outgoings set voided=1 where t=? and id=?", u.t, recordId),
    audit(e, u, "voided " + row.kind, recordId),
  ]);
  return { ok: true };
}
