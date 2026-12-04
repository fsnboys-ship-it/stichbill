import { z } from "zod";
import {
  type User,
  type Env,
  branch,
  permit,
  id,
  digest,
  one,
  rows,
  sql,
  audit,
  fail,
  cash,
} from "./core";
import { quote } from "./pricing";
const schema = z.object({
  branch: z.uuid(),
  kind: z.enum([
    "sale",
    "order",
    "receive",
    "opening",
    "adjust-add",
    "adjust-remove",
    "damage",
    "transfer",
    "return",
    "cancel",
    "purchase-return",
    "customer-payment",
    "supplier-payment",
  ]),
  key: z.uuid(),
  expectedActor: z.uuid().optional(),
  seller: z.uuid().optional(),
  expectedTotal: cash.optional(),
  party: z.uuid().nullable().default(null),
  original: z.uuid().nullable().default(null),
  destination: z.uuid().optional(),
  discount: cash.default(0),
  interstate: z.boolean().default(false),
  note: z.string().max(400).default(""),
  lines: z
    .array(
      z.object({
        variant: z.uuid(),
        qty: z.number().int().min(1).max(100000),
        discount: cash.default(0),
        cost: cash.optional(),
      }),
    )
    .max(100)
    .default([]),
  payments: z
    .array(
      z.object({
        method: z.enum(["cash", "UPI", "card", "bank"]),
        amount: cash.positive(),
      }),
    )
    .max(8)
    .default([]),
});
export async function post(
  e: Env,
  u: User,
  body: unknown,
  batch?: D1PreparedStatement[],
) {
  const a = schema.parse(body),
    t = u.t,
    k = a.kind,
    b = a.branch,
    shop = await branch(e, u, b);
  if (a.expectedActor && a.expectedActor !== u.id)
    fail("Sign in with the account that saved this draft", 403);
  if (!["sale", "customer-payment"].includes(k)) permit(u, "owner", "manager");
  const fingerprint = await digest(JSON.stringify(a));
  async function replay() {
    const prev = await one(
      e,
      "select id,number,actor,fingerprint from docs where t=? and idem=?",
      t,
      a.key,
    );
    if (prev && (prev.actor !== u.id || prev.fingerprint !== fingerprint))
      fail("This request key was already used", 409);
    return prev ? { id: prev.id, number: prev.number } : null;
  }
  const prior = await replay();
  if (prior) {
    if (batch) fail("Exchange request already processed", 409);
    return prior;
  }
  const sale = k === "sale",
    receive = k === "receive",
    purchase = receive || k === "order",
    reverse = ["return", "cancel", "purchase-return"].includes(k),
    supplier = purchase || k.startsWith("purchase") || k === "supplier-payment",
    settle = k.endsWith("-payment");
  const seller =
    sale && a.seller
      ? await one(
          e,
          "select u.id,u.name from users u where u.t=? and u.id=? and u.active=1 and (u.role='owner' or exists(select 1 from access a where a.t=u.t and a.user=u.id and a.branch=?))",
          t,
          a.seller,
          b,
        )
      : null;
  if (sale && a.seller && !seller) fail("Salesperson unavailable", 404);
  if (
    settle === Boolean(a.lines.length) ||
    new Set(a.lines.map((x) => x.variant)).size !== a.lines.length
  )
    fail("Check line quantities and duplicate variants");
  const original = a.original
    ? await one(
        e,
        "select * from docs where t=? and id=? and branch=?",
        t,
        a.original,
        b,
      )
    : null;
  if (reverse || a.original) {
    if (
      !original ||
      original.kind !==
        (receive ? "order" : k === "purchase-return" ? "receive" : "sale") ||
      !(receive || reverse)
    )
      fail("Select a matching original document");
  }
  if (original && a.party && a.party !== original.party)
    fail("Original account does not match");
  const party = original ? original.party : a.party;
  const contact = party
    ? await one(
        e,
        "select * from contacts where t=? and id=? and kind=?",
        t,
        party,
        supplier ? "supplier" : "customer",
      )
    : null;
  if ((party || purchase || settle) && !contact)
    fail("Choose a matching customer or supplier");
  if (k === "transfer") {
    if (!a.destination || a.destination === b) fail("Select another branch");
    await branch(e, u, a.destination);
  }
  const old = original ? JSON.parse(original.data) : null;
  const oldLines = original
    ? await rows(e, "select * from lines where t=? and doc=?", t, original.id)
    : [];
  if (
    k === "cancel" &&
    (oldLines.some((x) => x.used) || a.lines.length !== oldLines.length)
  )
    fail("Cancellation requires every unreturned item");
  const catalogue = await Promise.all(
    a.lines.map(async (l) => {
      const v = await one(
        e,
        "select v.*,p.name,p.hsn from variants v join products p on p.id=v.product and p.t=v.t where v.t=? and v.id=?",
        t,
        l.variant,
      );
      if (!v) fail("Unknown variant");
      const source = oldLines.find((x) => x.variant === l.variant);
      if (
        original &&
        (!source ||
          source.used + l.qty > source.qty ||
          (k === "cancel" && l.qty !== source.qty))
      )
        fail("Quantity exceeds original balance");
      const snapshot = old?.items.find((x: any) => x.variant === l.variant);
      return {
        ...l,
        name: snapshot?.name ?? v.name,
        sku: snapshot?.sku ?? v.sku,
        size: snapshot?.size ?? v.size,
        colour: snapshot?.colour ?? v.colour,
        hsn: snapshot?.hsn ?? v.hsn,
        price: purchase
          ? (snapshot?.price ?? l.cost ?? v.cost)
          : (snapshot?.price ?? v.price),
        cost: snapshot?.cost ?? v.cost,
        rate: snapshot?.rate ?? v.rate,
        inclusive: snapshot?.inclusive ?? !!v.inclusive,
      };
    }),
  );
  const prices = quote(
    catalogue,
    a.discount,
    shop.mode === "Regular",
    a.interstate,
  );
  const items = catalogue.map((l, i) => {
    let p = prices[i];
    if (reverse || (receive && original)) {
      const source = oldLines.find((x) => x.variant === l.variant)!;
      const snap = old.items.find((x: any) => x.variant === l.variant);
      const share = (n: number) =>
        Math.round((n * (source.used + l.qty)) / source.qty) -
        Math.round((n * source.used) / source.qty);
      const base = share(snap.base),
        cgst = share(snap.cgst),
        sgst = share(snap.sgst),
        igst = share(snap.igst);
      p = {
        base,
        cgst,
        sgst,
        igst,
        total: base + cgst + sgst + igst,
        discount: share(snap.discount),
      };
    }
    return { ...l, ...p };
  });
  const sum = (key: "base" | "total" | "cgst" | "sgst" | "igst") =>
    items.reduce((n, l) => n + l[key], 0);
  const paid = a.payments.reduce((n, p) => n + p.amount, 0),
    total = settle ? paid : sum("total");
  if (a.expectedTotal !== undefined && a.expectedTotal !== total)
    fail("Price changed. Review the bill before confirming.", 409);
  const monetary = sale || receive || reverse || settle;
  if (paid > total || (!monetary && paid) || (settle && !paid))
    fail("Check the payment amount");
  let credit = monetary ? total - paid : 0;
  if ((credit || settle) && !party) fail("Select a contact for credit");
  const doc = id(),
    statements: D1PreparedStatement[] = [];
  if (settle || (reverse && credit)) {
    const reduction = settle ? paid : credit;
    statements.push(
      sql(
        e,
        `insert into checks select coalesce(sum(credit),0)>=? from docs where t=? and branch=? and party=? and kind in (${supplier ? "'receive','supplier-payment','purchase-return'" : "'sale','return','cancel','customer-payment'"})`,
        reduction,
        t,
        b,
        party,
      ),
      sql(e, "delete from checks"),
    );
  }
  if (settle) credit = -paid;
  else if (reverse) credit = -credit;
  const sign = reverse ? -1 : 1,
    snapshot = JSON.stringify({
      shop: old?.shop ?? shop,
      contact: contact
        ? {
            name: contact.name,
            phone: contact.phone,
            location: contact.location,
            state: contact.state,
            gstin: contact.gstin,
          }
        : null,
      items,
      note: a.note,
      salesperson: sale
        ? { id: seller?.id ?? u.id, name: seller?.name ?? u.name }
        : old?.salesperson,
      interstate: old?.interstate ?? a.interstate,
      originalNumber: original?.number,
    });
  statements.push(
    sql(
      e,
      `insert into docs(t,id,branch,kind,seq,number,party,original,actor,idem,fingerprint,total,base,cgst,sgst,igst,credit,data) select ?,?,?,?,coalesce(max(seq),0)+1,?||'-'||printf('%07d',coalesce(max(seq),0)+1),?,?,?,?,?,?,?,?,?,?,?,? from docs where t=?`,
      t,
      doc,
      b,
      k,
      shop.prefix,
      party,
      a.original,
      u.id,
      a.key,
      fingerprint,
      sign * total,
      sign * sum("base"),
      sign * sum("cgst"),
      sign * sum("sgst"),
      sign * sum("igst"),
      credit,
      snapshot,
      t,
    ),
  );
  for (const l of items) {
    if (original) {
      const source = oldLines.find((x) => x.variant === l.variant)!;
      statements.push(
        sql(
          e,
          "update lines set used=used+? where t=? and doc=? and variant=? and used=?",
          l.qty,
          t,
          original.id,
          l.variant,
          source.used,
        ),
        sql(e, "insert into checks values(changes()=1)"),
        sql(e, "delete from checks"),
      );
    }
    statements.push(
      sql(
        e,
        "insert into lines values(?,?,?,?,0,?,?)",
        t,
        doc,
        l.variant,
        l.qty,
        l.total,
        l.cost,
      ),
    );
    if (k !== "order") {
      const plus = [
        "receive",
        "opening",
        "return",
        "cancel",
        "adjust-add",
      ].includes(k);
      statements.push(
        sql(
          e,
          "insert into movements values(?,?,?,?,?)",
          t,
          doc,
          b,
          l.variant,
          plus ? l.qty : -l.qty,
        ),
      );
      if (k === "transfer")
        statements.push(
          sql(
            e,
            "insert into movements values(?,?,?,?,?)",
            t,
            doc,
            a.destination,
            l.variant,
            l.qty,
          ),
        );
    }
  }
  for (const p of a.payments)
    statements.push(
      sql(
        e,
        "insert into payments values(?,?,?,?)",
        t,
        doc,
        p.method,
        sign * p.amount,
      ),
    );
  statements.push(audit(e, u, k, doc));
  if (batch) {
    batch.push(...statements);
    return { id: doc, number: "" };
  }
  try {
    await e.DB.batch(statements);
  } catch (err) {
    const saved = await replay();
    if (saved) return saved;
    throw err;
  }
  return {
    id: doc,
    number: (await one(
      e,
      "select number from docs where t=? and id=?",
      t,
      doc,
    ))!.number,
  };
}

export async function exchange(e: Env, u: User, body: any) {
  permit(u, "owner", "manager");
  const input = z.object({ back: schema, out: schema }).parse(body);
  if (
    input.back.kind !== "return" ||
    input.out.kind !== "sale" ||
    input.back.branch !== input.out.branch ||
    input.back.key === input.out.key
  )
    fail("Invalid exchange documents");
  const original = await one(
    e,
    "select party from docs where t=? and id=?",
    u.t,
    input.back.original,
  );
  if (!original || original.party !== input.out.party)
    fail("Use the original customer for both exchange documents");
  const joined = await digest(JSON.stringify(input));
  const previous = async () =>
    one(
      e,
      "select returnDoc,saleDoc,fingerprint,actor from exchanges where t=? and request=?",
      u.t,
      input.back.key,
    );
  function match(p: Record<string, any>) {
    if (p.fingerprint !== joined || p.actor !== u.id)
      fail("Conflicting exchange request", 409);
    return { returnDoc: p.returnDoc, saleDoc: p.saleDoc };
  }
  await branch(e, u, input.back.branch);
  const old = await previous();
  if (old) return match(old);
  const batch: D1PreparedStatement[] = [];
  const back = await post(e, u, input.back, batch),
    sale = await post(e, u, input.out, batch);
  batch.push(
    sql(
      e,
      "insert into exchanges values(?,?,?,?,?,?)",
      u.t,
      input.back.key,
      back.id,
      sale.id,
      joined,
      u.id,
    ),
  );
  try {
    await e.DB.batch(batch);
  } catch (err) {
    const p = await previous();
    if (p) return match(p);
    throw err;
  }
  return { returnDoc: back.id, saleDoc: sale.id };
}
