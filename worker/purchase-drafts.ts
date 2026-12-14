import { z } from "zod";
import {
  type Env,
  type User,
  audit,
  branch,
  fail,
  cash,
  label,
  email,
  optional,
  digest,
  id,
  one,
  permit,
  rows,
  sql,
} from "./core";
import { post, purchaseTax } from "./finance";

const receiptTerms = z.object({
  tax: purchaseTax,
  paid: cash,
  full: z.boolean().default(false),
  method: z.enum(["cash", "UPI", "card", "bank"]),
  expenseCharge: z.literal(true).optional(),
});
const newSupplier = z.object({
  name: label,
  location: optional,
  email: z.union([email, z.literal("")]).default(""),
  phone: z
    .string()
    .regex(/^\+?[0-9]{7,15}$|^$/)
    .default(""),
  gstin: z
    .string()
    .regex(/^([0-9]{2}[A-Z0-9]{13})?$/)
    .default(""),
});
const draft = z.object({
  terms: receiptTerms.optional(),
  newSupplier: newSupplier.optional(),
  id: z.uuid().optional(),
  creationKey: z.uuid().optional(),
  branch: z.uuid(),
  revision: z.number().int().positive().optional(),
  interstate: z.boolean().default(false),
  reference: z.string().trim().max(100).default(""),
  supplier: z.uuid(),
  additional_cost: z.number().int().min(0).max(1e9).default(0),
  invoice_date: z.union([z.iso.date(), z.literal("")]).default(""),
  note: z.string().trim().max(400).default(""),
  lines: z
    .array(
      z.object({
        variant: z.uuid(),
        qty: z.number().positive().max(100000),
        cost: z.number().int().min(0).max(1e9),
      }),
    )
    .min(1)
    .max(100),
});

// Older drafts contain just an array. Keep the public lines array stable while
// storing the proposed payment and tax settings with the same draft revision.
function readContents(text: string) {
  const value = JSON.parse(text);
  return Array.isArray(value)
    ? { lines: value, terms: undefined }
    : { lines: value.lines, terms: receiptTerms.parse(value.terms) };
}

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
  ).map((d) => ({ ...d, ...readContents(d.lines) }));
}

export async function savePurchaseDraft(e: Env, u: User, body: unknown) {
  permit(u, "owner", "manager");
  const d = draft.parse(body);
  await branch(e, u, d.branch);
  const contents = JSON.stringify(
    d.terms ? { lines: d.lines, terms: d.terms } : d.lines,
  );
  if (
    !d.newSupplier &&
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
  const recordId = d.id ?? d.creationKey ?? id();
  const creationFingerprint =
    !d.id && d.creationKey ? await digest(JSON.stringify([u.id, d])) : null;
  async function replay() {
    if (!creationFingerprint) return null;
    const saved = await one(
      e,
      "select creation_fingerprint from purchase_drafts where t=? and id=?",
      u.t,
      recordId,
    );
    if (saved && creationFingerprint !== saved.creation_fingerprint)
      fail("Draft key already used for different details", 409);
    return saved ? { id: recordId, revision: 1 } : null;
  }
  const previous = await replay();
  if (previous) return previous;
  let revision = 1;
  if (d.id) {
    const prior = await one(
      e,
      "select status,branch,revision from purchase_drafts where t=? and id=?",
      u.t,
      d.id,
    );
    if (!prior || prior.branch !== d.branch)
      fail("Purchase draft unavailable", 404);
    revision = d.revision ?? prior.revision;
    if (prior.status !== "draft") fail("Validated purchases cannot be edited");
  }
  // A cancelled review creates no contact. A failed draft insert rolls back
  // the supplier too, including on duplicate invoice or stale revision.
  const supplierOps: D1PreparedStatement[] = [];
  if (d.newSupplier) {
    const c = d.newSupplier;
    const duplicate =
      "select 1 from contacts where t=? and kind='supplier' and (trim(name)=? collate nocase or (gstin!='' and gstin=? collate nocase))";
    if (await one(e, duplicate, u.t, c.name, c.gstin)) {
      const saved = await replay();
      if (saved) return saved;
      fail(
        "This supplier already exists. Refresh and select the saved name.",
        409,
      );
    }
    supplierOps.push(
      sql(
        e,
        "insert into contacts(t,id,kind,name,phone,location,email,gstin,groupname,birthday,anniversary,consent) select ?,?,'supplier',?,?,?,?,?,'','','',0 where not exists(" +
          duplicate +
          ")",
        u.t,
        d.supplier,
        c.name,
        c.phone,
        c.location,
        c.email,
        c.gstin,
        u.t,
        c.name,
        c.gstin,
      ),
      sql(e, "insert into checks values(changes()=1)"),
      sql(e, "delete from checks"),
      audit(e, u, "created supplier from purchase", d.supplier),
    );
  }
  try {
    await e.DB.batch([
      ...supplierOps,
      d.id
        ? sql(
            e,
            "update purchase_drafts set additional_cost=?,invoice_date=?,supplier=?,lines=?,note=?,reference=?,interstate=?,revision=revision+1,updated=CURRENT_TIMESTAMP where t=? and id=? and status='draft' and revision=?",
            d.additional_cost,
            d.invoice_date,
            d.supplier,
            contents,
            d.note,
            d.reference,
            +d.interstate,
            u.t,
            recordId,
            revision,
          )
        : sql(
            e,
            "insert into purchase_drafts(t,id,branch,additional_cost,invoice_date,supplier,lines,note,idem,reference,interstate,creation_fingerprint) values(?,?,?,?,?,?,?,?,?,?,?,?)",
            u.t,
            recordId,
            d.branch,
            d.additional_cost,
            d.invoice_date,
            d.supplier,
            contents,
            d.note,
            id(),
            d.reference,
            +d.interstate,
            creationFingerprint,
          ),
      sql(e, "insert into checks values(changes()=1)"),
      sql(e, "delete from checks"),
      audit(
        e,
        u,
        d.id ? "edited purchase draft" : "saved purchase draft",
        recordId,
      ),
    ]);
  } catch (e) {
    const saved = await replay();
    if (saved) return saved;
    throw e;
  }
  return { id: recordId, revision: d.id ? revision + 1 : 1 };
}

export async function validatePurchaseDraft(
  e: Env,
  u: User,
  recordId: string,
  body: unknown = {},
) {
  permit(u, "owner", "manager");
  const d = await one(
    e,
    "select * from purchase_drafts where t=? and id=?",
    u.t,
    recordId,
  );
  if (!d) fail("Purchase draft unavailable", 404);
  await branch(e, u, d.branch);
  const { lines, terms } = readContents(d.lines);
  const review = z
    .object({
      revision: z.number().int().positive().optional(),
      expectedTotal: cash.optional(),
      expectedTax: cash.optional(),
    })
    .parse(body);
  if (
    terms &&
    (review.revision === undefined ||
      review.expectedTotal === undefined ||
      review.expectedTax === undefined)
  )
    fail("Reopen and review this purchase before receiving it.", 409);
  if (review.revision !== undefined && review.revision !== d.revision)
    fail("The draft changed. Reopen it before receiving stock.", 409);
  if (d.status === "validated") return { id: d.doc };
  const statements: D1PreparedStatement[] = [];
  try {
    const saved = await post(
      e,
      u,
      {
        kind: "receive",
        interstate: !!d.interstate,
        key: d.idem,
        ...(d.additional_cost ? { additionalCost: d.additional_cost } : {}),
        branch: d.branch,
        party: d.supplier,
        lines,
        expectedTotal: review.expectedTotal,
        expectedTax: review.expectedTax,
        purchaseTax: terms?.tax,
        expenseCharge: terms?.expenseCharge,
        payments: terms?.paid
          ? [{ method: terms.method, amount: terms.paid }]
          : [],
        note: [d.reference, d.note].filter(Boolean).join(" · ").slice(0, 400),
      },
      statements,
    );
    statements.push(
      sql(
        e,
        "update purchase_drafts set status='validated',doc=?,updated=CURRENT_TIMESTAMP where t=? and id=? and revision=? and status='draft'",
        saved.id,
        u.t,
        recordId,
        d.revision,
      ),
      sql(e, "insert into checks values(changes()=1)"),
      sql(e, "delete from checks"),
      audit(e, u, "validated purchase draft", recordId),
    );
    await e.DB.batch(statements);
    return { id: saved.id };
  } catch (err) {
    const committed = await one(
      e,
      "select doc from purchase_drafts where t=? and id=? and status='validated'",
      u.t,
      recordId,
    );
    if (committed) return { id: committed.doc };
    throw err;
  }
}
