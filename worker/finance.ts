import { scaledQuantity, proportional } from "../shared/quantity";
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
import { optionalOfferCode } from "./campaign-redemptions";
// Only a direct supplier receipt may override the catalogue tax treatment.
export const purchaseTax = z.union([
  z.literal("catalogue"),
  z.object({ rate: cash.max(10000), inclusive: z.boolean() }),
]);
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
  walletAmount: cash.optional(),
  additionalCost: cash.optional(),
  expenseCharge: z.literal(true).optional(),
  purchaseTax: purchaseTax.optional(),
  expectedTax: cash.optional(),
  authorizeZero: z.literal(true).optional(),
  expectedActor: z.uuid().optional(),
  seller: z.uuid().optional(),
  expectedTotal: cash.optional(),
  offerCode: optionalOfferCode,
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
        qty: z.number().positive().max(100000),
        discount: cash.default(0),
        cost: cash.optional(),
        priceOverride: cash.optional(),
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
  balances = new Map<string, { qty: number; value: number }>(),
  receiver?: User,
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
  if (a.purchaseTax !== undefined && (!receive || a.original))
    fail("Tax overrides require a direct purchase receipt");
  const purchaseOverride =
    a.purchaseTax === "catalogue" ? undefined : a.purchaseTax;
  if (a.offerCode && !sale) fail("Offer codes apply only to sales");
  const promotion = a.offerCode
    ? await one(
        e,
        "select campaign from campaign_cards where t=? and branch=? and code=?",
        t,
        b,
        a.offerCode,
      )
    : null;
  if (a.offerCode && !promotion)
    fail("Offer code is unavailable in this branch");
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
    if (receiver && receiver.t !== t) fail("Destination unavailable", 403);
    await branch(e, receiver ?? u, a.destination);
  }
  const old = original ? JSON.parse(original.data) : null;
  const oldLines = original
    ? await rows(
        e,
        "select l.*,lv.extended_cost from lines l left join line_values lv on lv.t=l.t and lv.doc=l.doc and lv.variant=l.variant where l.t=? and l.doc=?",
        t,
        original.id,
      )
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
        "select v.*,coalesce(vs.active,1) active,p.name,p.hsn,p.category,coalesce(pd.active,1) style_active,coalesce(pd.scale,1) scale,coalesce(pd.unit,'piece') unit from variants v left join variant_status vs on vs.t=v.t and vs.variant=v.id join products p on p.id=v.product and p.t=v.t left join product_details pd on pd.t=p.t and pd.product=p.id where v.t=? and v.id=?",
        t,
        l.variant,
      );
      if (!v) fail("Unknown variant");
      if (sale && (!v.active || !v.style_active))
        fail("Product is archived", 409);
      if (l.priceOverride !== undefined) {
        permit(u, "owner", "manager");
        if (!sale) fail("Price overrides apply only to sales");
      }
      const rawQty = scaledQuantity(l.qty, v.scale);
      const source = oldLines.find((x) => x.variant === l.variant);
      if (
        original &&
        (!source ||
          source.used + rawQty > source.qty ||
          (k === "cancel" && rawQty !== source.qty))
      )
        fail("Quantity exceeds original balance");
      const snapshot = old?.items.find((x: any) => x.variant === l.variant);
      return {
        ...l,
        rawQty,
        scale: v.scale,
        unit: v.unit,
        category: snapshot?.category ?? v.category,
        name: snapshot?.name ?? v.name,
        sku: snapshot?.sku ?? v.sku,
        size: snapshot?.size ?? v.size,
        colour: snapshot?.colour ?? v.colour,
        hsn: snapshot?.hsn ?? v.hsn,
        price: purchase
          ? (snapshot?.price ?? l.cost ?? v.cost)
          : (snapshot?.price ?? l.priceOverride ?? v.price),
        cost: snapshot?.cost ?? v.cost,
        rate: snapshot?.rate ?? purchaseOverride?.rate ?? v.rate,
        inclusive:
          snapshot?.inclusive ?? purchaseOverride?.inclusive ?? !!v.inclusive,
      };
    }),
  );
  const terms =
    party && sale
      ? await one(
          e,
          "select * from customer_terms where t=? and party=?",
          t,
          party,
        )
      : null;
  const subtotal = catalogue.reduce(
    (n, l) => n + proportional(l.price, l.rawQty, l.scale) - l.discount,
    0,
  );
  const customerDiscount = terms
    ? proportional(Math.max(0, subtotal), terms.discount_bps, 10000)
    : 0;
  const prices = quote(
    catalogue,
    Math.max(a.discount, customerDiscount),
    shop.mode === "Regular" || !!purchaseOverride,
    a.interstate,
  );
  const items = catalogue.map((l, i) => {
    let p = prices[i];
    if (reverse || (receive && original)) {
      const source = oldLines.find((x) => x.variant === l.variant)!;
      const snap = old.items.find((x: any) => x.variant === l.variant);
      const share = (n: number) =>
        proportional(n, source.used + l.rawQty, source.qty) -
        proportional(n, source.used, source.qty);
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
  // Supplier-billed expenses stay on the invoice but outside stock and item returns.
  const expenseAmount = a.expenseCharge ? (a.additionalCost ?? 0) : 0;
  if (a.expenseCharge && !expenseAmount) fail("Enter a positive charge");
  if (a.additionalCost) {
    if (!receive || original)
      fail("Additional cost requires a direct purchase receipt");
    const base = items.reduce((n, l) => n + l.base, 0);
    if (!base) fail("Additional costs require a positive goods value");
    if (!expenseAmount) {
      let prior = 0;
      for (const l of items) {
        const next = prior + l.base;
        const share =
          proportional(a.additionalCost, next, base) -
          proportional(a.additionalCost, prior, base);
        l.base += share;
        l.total += share;
        prior = next;
      }
    }
    if (items.reduce((n, l) => n + l.total, expenseAmount) > 1e9)
      fail("Receipt exceeds supported amount");
  }
  const inventoryOps = new Map<string, D1PreparedStatement[]>();
  const extendedCosts = new Map<string, number>();
  for (const line of items) {
    if (k === "order") continue;
    const ops: D1PreparedStatement[] = [];
    inventoryOps.set(line.variant, ops);
    const get = async (branchId: string) => {
      const key = branchId + "/" + line.variant;
      let prior = balances.get(key);
      if (!prior) {
        const row = await one(
          e,
          "select s.qty,coalesce(v.value,0) value from stock s left join stock_values v on v.t=s.t and v.branch=s.branch and v.variant=s.variant where s.t=? and s.branch=? and s.variant=?",
          t,
          branchId,
          line.variant,
        );
        prior = { qty: row?.qty ?? 0, value: row?.value ?? 0 };
        balances.set(key, prior);
      }
      return prior;
    };
    const current = await get(b);
    const incoming = [
      "receive",
      "opening",
      "adjust-add",
      "return",
      "cancel",
    ].includes(k);
    if (!incoming && current.qty < line.rawQty) fail("Insufficient stock", 409);
    const priorLine = oldLines.find((x) => x.variant === line.variant);
    const value = !incoming
      ? proportional(current.value, line.rawQty, current.qty)
      : receive
        ? shop.mode === "Regular"
          ? line.base
          : line.total
        : reverse && priorLine
          ? proportional(
              priorLine.extended_cost ?? priorLine.cost * priorLine.qty,
              priorLine.used + line.rawQty,
              priorLine.qty,
            ) -
            proportional(
              priorLine.extended_cost ?? priorLine.cost * priorLine.qty,
              priorLine.used,
              priorLine.qty,
            )
          : proportional(line.cost, line.rawQty, line.scale);
    extendedCosts.set(line.variant, value);
    const move = async (branchId: string, sign: number) => {
      const balance = await get(branchId);
      ops.push(
        sql(
          e,
          "insert into checks select coalesce((select qty from stock where t=? and branch=? and variant=?),0)=? and coalesce((select value from stock_values where t=? and branch=? and variant=?),0)=?",
          t,
          branchId,
          line.variant,
          balance.qty,
          t,
          branchId,
          line.variant,
          balance.value,
        ),
        sql(e, "delete from checks"),
        sql(
          e,
          "insert into stock_values(t,branch,variant,value) values(?,?,?,?) on conflict(t,branch,variant) do update set value=excluded.value",
          t,
          branchId,
          line.variant,
          balance.value + sign * value,
        ),
      );
      balances.set(branchId + "/" + line.variant, {
        qty: balance.qty + sign * line.rawQty,
        value: balance.value + sign * value,
      });
    };
    await move(b, incoming ? 1 : -1);
    if (k === "transfer") await move(a.destination!, 1);
  }
  const sum = (key: "base" | "total" | "cgst" | "sgst" | "igst") =>
    items.reduce((n, l) => n + l[key], 0);
  const walletAmount = a.walletAmount ?? 0;
  if (walletAmount && (!party || !["sale", "return", "cancel"].includes(k)))
    fail("Choose a customer for store credit");
  const paid = a.payments.reduce((n, p) => n + p.amount, walletAmount),
    total = settle ? paid : sum("total") + expenseAmount;
  let discountAudit: Record<string, unknown> | null = null;
  if (sale) {
    const discounted = sum("total") === 0 || items.some((l) => l.discount > 0);
    if (discounted) {
      const discount = items.reduce((n, l) => n + l.discount, 0);
      const original = items.reduce(
        (n, l) => n + proportional(l.price, l.rawQty, l.scale),
        0,
      );
      let approved = u.id;
      if (u.role === "cashier") {
        const policy = await one(
          e,
          "select * from discount_policy where t=?",
          t,
        );
        if (
          total === 0 ||
          discount > (policy?.amount ?? 0) ||
          discount * 10000 > original * (policy?.bps ?? 0)
        ) {
          const approvalHash = await digest(
            JSON.stringify([fingerprint, original, discount, total]),
          );
          await sql(
            e,
            "insert into discount_requests(t,request,branch,actor,fingerprint,original,discount,total) values(?,?,?,?,?,?,?,?) on conflict(t,request) do nothing",
            t,
            a.key,
            b,
            u.id,
            approvalHash,
            original,
            discount,
            total,
          ).run();
          const request = await one(
            e,
            "select * from discount_requests where t=? and request=?",
            t,
            a.key,
          );
          if (request?.actor !== u.id || request?.fingerprint !== approvalHash)
            fail("Bill changed. Review the draft and submit again.", 409);
          if (request.status !== "approved")
            fail(
              request.status === "rejected"
                ? "Discount rejected. Review the bill."
                : "Manager approval requested. Retry after approval.",
              409,
            );
          approved = request.approved;
        }
      } else if (!total && !a.authorizeZero)
        fail("Explicitly confirm the zero-value sale", 409);
      discountAudit = {
        requestedBy: u.id,
        approvedBy: approved,
        original,
        discount,
        total,
      };
    }
  }
  if (
    a.expectedTax !== undefined &&
    a.expectedTax !== sum("cgst") + sum("sgst") + sum("igst")
  )
    fail("Tax changed. Review the purchase before confirming.", 409);
  if (a.expectedTotal !== undefined && a.expectedTotal !== total)
    fail("Price changed. Review the bill before confirming.", 409);
  const monetary = sale || receive || reverse || settle;
  if (paid > total || (!monetary && paid) || (settle && !paid))
    fail("Check the payment amount");
  let credit = monetary ? total - paid : 0;
  if ((credit || settle) && !party) fail("Select a contact for credit");
  const doc = id(),
    statements: D1PreparedStatement[] = [];
  if (sale && credit && terms?.credit_limit != null) {
    statements.push(
      sql(
        e,
        "insert into checks select coalesce(sum(credit),0)+?<=? from docs where t=? and branch=? and party=?",
        credit,
        terms.credit_limit,
        t,
        b,
        party,
      ),
      sql(e, "delete from checks"),
    );
  }
  if (sale && walletAmount)
    statements.push(
      sql(
        e,
        "insert into checks select coalesce(sum(delta),0)>=? from wallet where t=? and branch=? and party=?",
        walletAmount,
        t,
        b,
        party,
      ),
      sql(e, "delete from checks"),
    );
  if (reverse && walletAmount)
    statements.push(
      sql(
        e,
        "insert into checks select ?<=max(0,?-max(0,coalesce(sum(credit),0))) from docs where t=? and branch=? and party=?",
        walletAmount,
        total,
        t,
        b,
        party,
      ),
      sql(e, "delete from checks"),
    );
  if (settle || (reverse && credit)) {
    const reduction = settle ? paid : credit;
    statements.push(
      sql(
        e,
        `insert into checks select coalesce(sum(credit),0)>=? from docs where t=? and branch=? and party=? and kind in (${supplier ? "'receive','supplier-payment','purchase-return','supplier-payment-reversal'" : "'sale','return','cancel','customer-payment','customer-payment-reversal'"})`,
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
      discountAudit,
      additionalCost: a.additionalCost ?? 0,
      ...(expenseAmount ? { expenseAmount } : {}),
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
      offerCode: a.offerCode,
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
      sign * (sum("base") + expenseAmount),
      sign * sum("cgst"),
      sign * sum("sgst"),
      sign * sum("igst"),
      credit,
      snapshot,
      t,
    ),
  );
  if (promotion)
    statements.push(
      sql(
        e,
        "insert into campaign_redemptions(t,doc,campaign) values(?,?,?)",
        t,
        doc,
        promotion.campaign,
      ),
    );
  for (const l of items) {
    if (original) {
      const source = oldLines.find((x) => x.variant === l.variant)!;
      statements.push(
        sql(
          e,
          "update lines set used=used+? where t=? and doc=? and variant=? and used=?",
          l.rawQty,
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
        "insert into lines(t,doc,variant,qty,used,amount,cost) values(?,?,?,?,0,?,?)",
        t,
        doc,
        l.variant,
        l.rawQty,
        l.total,
        l.cost,
      ),
    );
    statements.push(
      sql(
        e,
        "insert into line_values values(?,?,?,?,?)",
        t,
        doc,
        l.variant,
        extendedCosts.get(l.variant) ?? null,
        l.category,
      ),
    );
    if (k !== "order") {
      statements.push(...inventoryOps.get(l.variant)!);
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
          plus ? l.rawQty : -l.rawQty,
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
            l.rawQty,
          ),
        );
    }
  }
  if (walletAmount)
    statements.push(
      sql(
        e,
        "insert into wallet values(?,?,?,?,?)",
        t,
        b,
        party,
        doc,
        sale ? -walletAmount : walletAmount,
      ),
    );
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
  const balances = new Map<string, { qty: number; value: number }>();
  const back = await post(e, u, input.back, batch, balances),
    sale = await post(e, u, input.out, batch, balances);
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
