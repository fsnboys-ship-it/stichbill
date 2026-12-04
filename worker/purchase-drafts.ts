import { z } from "zod";
import {
  type Env,
  type User,
  audit,
  branch,
  fail,
  id,
  one,
  permit,
  rows,
  sql,
} from "./core";
import { post } from "./finance";

const draft = z.object({
  id: z.uuid().optional(),
  branch: z.uuid(),
  supplier: z.uuid(),
  note: z.string().trim().max(400).default(""),
  lines: z
    .array(
      z.object({
        variant: z.uuid(),
        qty: z.number().int().min(1).max(100000),
        cost: z.number().int().min(0).max(1e9),
      }),
    )
    .min(1)
    .max(100),
});

export async function listPurchaseDrafts(e: Env, u: User, branchId: string) {
  permit(u, "owner", "manager");
  await branch(e, u, branchId);
  return (
    await rows(
      e,
      "select d.*,c.name supplier_name from purchase_drafts d join contacts c on c.t=d.t and c.id=d.supplier where d.t=? and d.branch=? order by d.updated desc",
      u.t,
      branchId,
    )
  ).map((d) => ({ ...d, lines: JSON.parse(d.lines) }));
}

export async function savePurchaseDraft(e: Env, u: User, body: unknown) {
  permit(u, "owner", "manager");
  const d = draft.parse(body);
  await branch(e, u, d.branch);
  if (
    !(await one(
      e,
      "select id from contacts where t=? and id=? and kind='supplier'",
      u.t,
      d.supplier,
    ))
  )
    fail("Choose a supplier");
  if (new Set(d.lines.map((line) => line.variant)).size !== d.lines.length)
    fail("Choose each size only once");
  for (const line of d.lines)
    if (
      !(await one(
        e,
        "select id from variants where t=? and id=?",
        u.t,
        line.variant,
      ))
    )
      fail("Unknown product size");
  const recordId = d.id ?? id();
  if (d.id) {
    const prior = await one(
      e,
      "select status,branch from purchase_drafts where t=? and id=?",
      u.t,
      d.id,
    );
    if (!prior || prior.branch !== d.branch)
      fail("Purchase draft unavailable", 404);
    if (prior.status !== "draft") fail("Validated purchases cannot be edited");
  }
  await e.DB.batch([
    d.id
      ? sql(
          e,
          "update purchase_drafts set supplier=?,lines=?,note=?,updated=CURRENT_TIMESTAMP where t=? and id=? and status='draft'",
          d.supplier,
          JSON.stringify(d.lines),
          d.note,
          u.t,
          recordId,
        )
      : sql(
          e,
          "insert into purchase_drafts(t,id,branch,supplier,lines,note,idem) values(?,?,?,?,?,?,?)",
          u.t,
          recordId,
          d.branch,
          d.supplier,
          JSON.stringify(d.lines),
          d.note,
          id(),
        ),
    audit(
      e,
      u,
      d.id ? "edited purchase draft" : "saved purchase draft",
      recordId,
    ),
  ]);
  return { id: recordId };
}

export async function validatePurchaseDraft(e: Env, u: User, recordId: string) {
  permit(u, "owner", "manager");
  const d = await one(
    e,
    "select * from purchase_drafts where t=? and id=?",
    u.t,
    recordId,
  );
  if (!d) fail("Purchase draft unavailable", 404);
  await branch(e, u, d.branch);
  if (d.status === "validated") return { id: d.doc };
  const saved = await post(e, u, {
    kind: "receive",
    key: d.idem,
    branch: d.branch,
    party: d.supplier,
    lines: JSON.parse(d.lines),
    note: d.note,
  });
  await e.DB.batch([
    sql(
      e,
      "update purchase_drafts set status='validated',doc=?,updated=CURRENT_TIMESTAMP where t=? and id=? and status='draft'",
      saved.id,
      u.t,
      recordId,
    ),
    audit(e, u, "validated purchase draft", recordId),
  ]);
  return saved;
}
