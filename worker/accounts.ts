import { z } from "zod";
import { businessDay, dateBoundary } from "../shared/business-date";
import {
  audit,
  branch,
  cash,
  fail,
  id,
  one,
  permit,
  rows,
  sql,
  type Env,
  type User,
} from "./core";
export async function businessTotals(
  e: Env,
  u: User,
  from: string,
  to: string,
) {
  permit(u, "owner");
  z.iso.date().parse(from);
  z.iso.date().parse(to);
  if (to < from) fail("Check dates");
  return rows(
    e,
    `with periods as (select * from docs where t=?1 and created>=?2 and created<?3),
    sales as (select branch,sum(total) sales,sum(base) revenue from periods where kind in ('sale','return','cancel') group by branch),
    costs as (select d.branch,sum((case when d.kind='sale' then 1 else -1 end)*coalesce(lv.extended_cost,l.qty*l.cost)) cost from periods d join lines l on l.t=d.t and l.doc=d.id left join line_values lv on lv.t=l.t and lv.doc=l.doc and lv.variant=l.variant where d.kind in ('sale','return','cancel') group by d.branch),
    spending as (select branch,sum(amount) expenses from (
      select branch,amount from outgoings where t=?1 and not voided and paid_on between ?4 and ?5
      union all
      select branch,json_extract(data,'$.expenseAmount') from periods where kind='receive'
    ) group by branch),
    balances as (select d.branch,sum(case when c.kind='supplier' then d.credit else 0 end) supplier,sum(case when c.kind='customer' then d.credit else 0 end) customer from docs d join contacts c on c.t=d.t and c.id=d.party where d.t=?1 group by d.branch),
    collections as (select d.branch,sum(case when p.method='cash' then p.amount else 0 end) cash,sum(case when p.method!='cash' then p.amount else 0 end) digital from periods d join payments p on p.t=d.t and p.doc=d.id where d.kind in ('sale','return','cancel','customer-payment','customer-payment-reversal') group by d.branch)
    select b.id,b.name,s.name shop,coalesce(sales,0) sales,coalesce(revenue,0) revenue,coalesce(cost,0) cost,coalesce(expenses,0) expenses,coalesce(cash,0) cash,coalesce(digital,0) digital,coalesce(customer,0) customer,coalesce(supplier,0) supplier,
    coalesce((select sum(value) from stock_values v where v.t=b.t and v.branch=b.id),0) stock_value,
    (select count(*) from variants v left join variant_status vs on vs.t=v.t and vs.variant=v.id left join product_details pd on pd.t=v.t and pd.product=v.product left join stock st on st.t=v.t and st.variant=v.id and st.branch=b.id where v.t=b.t and coalesce(vs.active,1)=1 and coalesce(pd.active,1)=1 and coalesce(st.qty,0)<=v.low*coalesce(pd.scale,1)) low
    from branches b join shops s on s.id=b.shop and s.t=b.t left join sales on sales.branch=b.id left join costs on costs.branch=b.id left join spending on spending.branch=b.id left join balances on balances.branch=b.id left join collections on collections.branch=b.id where b.t=?1 order by s.name,b.name`,
    u.t,
    dateBoundary(from),
    dateBoundary(to, true),
    from,
    to,
  );
}
export async function till(
  e: Env,
  u: User,
  b: string,
  day: string,
  body?: unknown,
) {
  await branch(e, u, b);
  permit(u, "cashier", "owner", "manager");
  z.iso.date().parse(day);
  const cashier = u.role === "cashier";
  const table = cashier ? "cashier_closes" : "till_closes";
  const payments = await rows(
    e,
    `select d.kind,sum(p.amount) amount from docs d join payments p on p.doc=d.id and p.t=d.t where d.t=? and branch=? and created>=? and created<? and p.method='cash' and (?=0 or d.actor=?) group by d.kind`,
    u.t,
    b,
    dateBoundary(day),
    dateBoundary(day, true),
    +cashier,
    u.id,
  );
  const expenses = cashier
    ? { amount: 0 }
    : await one(
        e,
        "select coalesce(sum(amount),0) amount from outgoings where t=? and branch=? and paid_on=? and method='cash' and not voided",
        u.t,
        b,
        day,
      );
  const movement =
    payments.reduce(
      (n, p) =>
        n +
        ([
          "supplier-payment",
          "supplier-payment-reversal",
          "receive",
          "purchase-return",
        ].includes(p.kind)
          ? -1
          : 1) *
          p.amount,
      0,
    ) - expenses!.amount;
  const closed = await one(
    e,
    `select c.*,u.name from ${table} c join users u on c.t=u.t and c.actor=u.id where c.t=? and c.branch=? and c.day=? and (?=0 or c.actor=?)`,
    u.t,
    b,
    day,
    +cashier,
    u.id,
  );
  if (body === undefined)
    return { payments, expenses: expenses!.amount, movement, closed };
  const d = z
    .object({ opening: cash, counted: cash, expected: z.number().int() })
    .parse(body);
  if (day > businessDay() || d.expected !== d.opening + movement)
    fail("Refresh the cash figures before closing", 409);
  if (closed) {
    if (
      closed.opening === d.opening &&
      closed.counted === d.counted &&
      closed.expected === d.expected
    )
      return { ok: true };
    fail("This day is already closed", 409);
  }
  await e.DB.batch([
    sql(
      e,
      `insert into ${table} values(?,?,?,?,?,?,?,?)`,
      u.t,
      b,
      day,
      u.id,
      d.opening,
      d.expected,
      d.counted,
      JSON.stringify({ payments, expenses: expenses!.amount }),
    ),
    audit(e, u, "closed cash register", day),
  ]);
  return { ok: true };
}
export async function reversePayment(
  e: Env,
  u: User,
  doc: string,
  reason: string,
) {
  permit(u, "manager", "owner");
  z.string().trim().min(1).max(400).parse(reason);
  const d = await one(
    e,
    "select * from docs where t=? and id=? and kind in ('supplier-payment','customer-payment')",
    u.t,
    doc,
  );
  if (!d) fail("Choose an account payment", 404);
  await branch(e, u, d.branch);
  const existing = async () =>
    one(
      e,
      "select id from docs where t=? and original=? and kind=?",
      u.t,
      doc,
      d.kind + "-reversal",
    );
  const prior = await existing();
  if (prior) return prior;
  const record = id();
  const snapshot = {
    ...JSON.parse(d.data),
    originalNumber: d.number,
    note: reason,
  };
  try {
    await e.DB.batch([
      sql(
        e,
        `insert into docs(t,id,branch,kind,seq,number,party,original,actor,idem,fingerprint,total,credit,data,base,cgst,sgst,igst) select ?,?,?,?,coalesce(max(seq),0)+1,'REV-'||printf('%07d',coalesce(max(seq),0)+1),?,?,?,?,?,?,?,?,0,0,0,0 from docs where t=?`,
        u.t,
        record,
        d.branch,
        d.kind + "-reversal",
        d.party,
        doc,
        u.id,
        record,
        record,
        -d.total,
        -d.credit,
        JSON.stringify(snapshot),
        u.t,
      ),
      sql(
        e,
        "insert into payments select t,?,method,-amount from payments where t=? and doc=?",
        record,
        u.t,
        doc,
      ),
      audit(e, u, "reversed payment", record),
    ]);
  } catch (err) {
    const saved = await existing();
    if (saved) return saved;
    throw err;
  }
  return { id: record };
}

export async function adjustWallet(e: Env, u: User, input: unknown) {
  permit(u, "owner");
  const d = z
    .object({
      key: z.uuid(),
      branch: z.uuid(),
      party: z.uuid(),
      delta: z
        .number()
        .int()
        .min(-1e9)
        .max(1e9)
        .refine((v) => v !== 0),
      reason: z.string().trim().min(1).max(240),
    })
    .parse(input);
  const shop = await branch(e, u, d.branch),
    c = await one(
      e,
      "select name,phone from contacts where t=? and id=? and kind='customer'",
      u.t,
      d.party,
    );
  if (!c) fail("Customer unavailable", 404);
  const prev = await one(
    e,
    "select d.id,d.actor,w.delta,d.data from docs d join wallet w on w.t=d.t and w.doc=d.id where d.t=? and d.idem=? and d.branch=? and d.party=?",
    u.t,
    d.key,
    d.branch,
    d.party,
  );
  if (prev) {
    if (
      prev.actor !== u.id ||
      prev.delta !== d.delta ||
      JSON.parse(prev.data).note !== d.reason
    )
      fail("Adjustment key already used", 409);
    return { id: prev.id };
  }
  const doc = id(),
    snapshot = JSON.stringify({ shop, contact: c, items: [], note: d.reason });
  await e.DB.batch([
    sql(
      e,
      "insert into checks select coalesce(sum(delta),0)+?>=0 from wallet where t=? and branch=? and party=?",
      d.delta,
      u.t,
      d.branch,
      d.party,
    ),
    sql(e, "delete from checks"),
    sql(
      e,
      "insert into docs(t,id,branch,kind,seq,number,party,actor,idem,fingerprint,total,base,cgst,sgst,igst,credit,data) select ?,?,?,'store-credit-adjustment',coalesce(max(seq),0)+1,'SC-'||printf('%07d',coalesce(max(seq),0)+1),?,?,?,?,0,0,0,0,0,0,? from docs where t=?",
      u.t,
      doc,
      d.branch,
      d.party,
      u.id,
      d.key,
      d.key,
      snapshot,
      u.t,
    ),
    sql(
      e,
      "insert into wallet values(?,?,?,?,?)",
      u.t,
      d.branch,
      d.party,
      doc,
      d.delta,
    ),
    audit(e, u, "adjusted store credit", doc),
  ]);
  return { id: doc };
}
