import { z } from "zod";
import {
  type Env,
  type User,
  audit,
  digest,
  one,
  branch,
  fail,
  id,
  permit,
  rows,
  sql,
} from "./core";

const entry = z.object({
  key: z.uuid().optional(),
  additional_reason: z.string().trim().max(240).default(""),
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

// Purchase charges are read-only expenses. Their payments are already in
// the supplier ledger, so they never create another cash register entry.
// All expense queries bind tenant, branch and kind in the first three slots.
const spendingSource = `(
  select t,branch,id,revision,kind,category,staff,period,note,amount,method,paid_on,
    voided,void_reason,actor,created,null purchase_number
  from outgoings where t=?1 and branch=?2 and kind=?3
  union all
  select t,branch,id,1,'expense','Purchase charges',null,'',
    number || ' · ' || coalesce(json_extract(data,'$.contact.name'),'Supplier') ||
      case when length(json_extract(data,'$.note'))>0 then ' · ' || json_extract(data,'$.note') else '' end,
    json_extract(data,'$.expenseAmount'),'Supplier invoice',date(created,'+330 minutes'),
    0,'',actor,created,number
  from docs where t=?1 and branch=?2 and ?3='expense' and kind='receive'
    and json_extract(data,'$.expenseAmount')>0
)`;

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
    `select o.purchase_number,o.revision,exists(select 1 from expense_receipts r where r.t=o.t and r.record=o.id) has_receipt,o.id,o.kind,o.category,o.staff,o.period,o.note,o.amount,o.method,o.paid_on,o.voided,o.void_reason,(select name from users a where a.t=o.t and a.id=o.actor) created_by,u.name staff_name from ${spendingSource} o left join users u on u.t=o.t and u.id=o.staff where o.t=?1 and o.branch=?2 and o.kind=?3 order by o.paid_on desc,o.created desc`,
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
  const fingerprint = await digest(JSON.stringify(d));
  const replay = async () => {
    const prev =
      d.key &&
      (await one(
        e,
        "select id,actor,fingerprint from outgoings where t=? and request_key=?",
        u.t,
        d.key,
      ));
    if (prev && (prev.actor !== u.id || prev.fingerprint !== fingerprint))
      fail("This request already saved different payment details", 409);
    return prev ? { id: prev.id } : null;
  };
  const previous = await replay();
  if (previous) return previous;
  const recordId = id();
  try {
    await e.DB.batch([
      sql(
        e,
        "insert into outgoings(t,id,branch,kind,category,staff,period,note,amount,method,paid_on,request_key,fingerprint,actor,additional_reason) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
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
        d.key ?? null,
        fingerprint,
        u.id,
        d.additional_reason,
      ),
      audit(e, u, "recorded " + d.kind, recordId),
    ]);
  } catch (error) {
    const existing = await replay();
    if (existing) return existing;
    if (String(error).includes("Salary already"))
      fail(
        "Salary already paid for this month. An additional payment requires a reason.",
        409,
      );
    throw error;
  }
  return { id: recordId };
}

export async function voidOutgoing(
  e: Env,
  u: User,
  recordId: string,
  body: unknown,
) {
  const { reason } = z
    .object({ reason: z.string().trim().min(1).max(400) })
    .parse(body);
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
    sql(
      e,
      "update outgoings set void_reason=?,voided=1,revision=revision+1 where t=? and id=? and voided=0",
      reason,
      u.t,
      recordId,
    ),
    sql(e, "insert into checks values(changes()=1)"),
    sql(e, "delete from checks"),
    audit(e, u, "voided " + row.kind, recordId),
  ]);
  return { ok: true };
}

export async function changeExpense(
  e: Env,
  u: User,
  id: string,
  body: unknown,
) {
  permit(u, "owner", "manager");
  const d = entry.extend({ revision: z.number().int().positive() }).parse(body);
  const old = await one(
    e,
    "select * from outgoings where t=? and id=? and kind='expense'",
    u.t,
    id,
  );
  if (!old || old.branch !== d.branch || d.kind !== "expense")
    fail("Expense unavailable", 404);
  await branch(e, u, d.branch);
  await e.DB.batch([
    sql(
      e,
      "update outgoings set revision=revision+1,category=?,amount=?,method=?,note=?,paid_on=? where t=? and id=? and voided=0 and revision=?",
      d.category,
      d.amount,
      d.method,
      d.note,
      d.paid_on,
      u.t,
      id,
      d.revision,
    ),
    sql(e, "insert into checks values(changes()=1)"),
    sql(e, "delete from checks"),
    sql(
      e,
      "insert into expense_changes(t,record,actor,before_json,after_json) values(?,?,?,?,?)",
      u.t,
      id,
      u.id,
      JSON.stringify(old),
      JSON.stringify(d),
    ),
    audit(e, u, "corrected expense", id),
  ]);
  return { id };
}
export async function expenseReceipt(e: Env, u: User, id: string, r: Request) {
  permit(u, "owner", "manager");
  const old = await one(
    e,
    "select branch,voided from outgoings where t=? and id=? and kind='expense'",
    u.t,
    id,
  );
  if (!old) fail("Expense unavailable", 404);
  await branch(e, u, old.branch);
  if (r.method === "GET") {
    const file = await one(
      e,
      "select * from expense_receipts where t=? and record=?",
      u.t,
      id,
    );
    if (!file) fail("Receipt unavailable", 404);
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": file.content_type,
        "Content-Disposition":
          "attachment; filename=receipt." +
          { "image/png": "png", "image/jpeg": "jpg", "application/pdf": "pdf" }[
            String(file.content_type)
          ],
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  }
  if (r.method !== "POST" || old.voided) fail("Receipt cannot be attached");
  const size = Number(r.headers.get("Content-Length"));
  if (!size || size > 1500000) fail("Choose a receipt under 1.5 MB");
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length !== size) fail("Invalid receipt length");
  const type =
    bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      ? "image/jpeg"
      : bytes.slice(0, 8).join(",") === "137,80,78,71,13,10,26,10"
        ? "image/png"
        : new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-"
          ? "application/pdf"
          : "";
  if (!type) fail("Choose a PDF, PNG or JPEG");
  await e.DB.batch([
    sql(
      e,
      "insert into expense_receipts values(?,?,?,?)",
      u.t,
      id,
      type,
      bytes.buffer,
    ),
    audit(e, u, "attached expense receipt", id),
  ]);
  return Response.json({ ok: true });
}

export async function spendingPage(e: Env, u: User, url: URL) {
  const branchId = z.uuid().parse(url.searchParams.get("branch")),
    kind = z.enum(["expense", "payroll"]).parse(url.searchParams.get("kind"));
  permit(u, ...(kind === "payroll" ? ["owner"] : ["owner", "manager"]));
  await branch(e, u, branchId);
  const from = url.searchParams.get("from") || "0001-01-01",
    to = url.searchParams.get("to") || "9999-12-31",
    period = url.searchParams.get("period") ?? "",
    category = url.searchParams.get("category") ?? "",
    offset = z.coerce
      .number()
      .int()
      .min(0)
      .parse(url.searchParams.get("offset") ?? 0);
  z.iso.date().parse(from);
  z.iso.date().parse(to);
  const where =
    "o.t=?1 and o.branch=?2 and o.kind=?3 and o.paid_on between ? and ? and (?='' or o.period=?) and (?='' or o.category=?)";
  const args = [
    u.t,
    branchId,
    kind,
    from,
    to,
    period,
    period,
    category,
    category,
  ];
  const list = await rows(
    e,
    `select o.purchase_number,o.id,o.revision,o.kind,o.category,o.staff,o.period,o.note,o.amount,o.method,o.paid_on,o.voided,o.void_reason,(select name from users a where a.t=o.t and a.id=o.actor) created_by,u.name staff_name,exists(select 1 from expense_receipts r where r.t=o.t and r.record=o.id) has_receipt from ${spendingSource} o left join users u on u.t=o.t and u.id=o.staff where ` +
      where +
      " order by o.paid_on desc,o.created desc,o.id limit 51 offset ?",
    ...args,
    offset,
  );
  const breakdown = await rows(
    e,
    `select o.category,sum(o.amount) amount from ${spendingSource} o where ` +
      where +
      " and not o.voided group by o.category",
    ...args,
  );
  const categories = await rows(
    e,
    `select distinct category from ${spendingSource} where t=?1 and branch=?2 and kind=?3`,
    u.t,
    branchId,
    kind,
  );
  const monthly = await one(
    e,
    `select coalesce(sum(amount),0) amount from ${spendingSource} where t=?1 and branch=?2 and kind=?3 and not voided and paid_on between date('now','+330 minutes','start of month') and date('now','+330 minutes')`,
    u.t,
    branchId,
    kind,
  );
  return {
    items: list.slice(0, 50),
    more: list.length > 50,
    breakdown,
    categories: categories.map((c) => c.category),
    monthly: monthly!.amount,
  };
}
