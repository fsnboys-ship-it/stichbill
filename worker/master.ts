import { z } from "zod";
import {
  type Env,
  type User,
  permit,
  branch,
  rows,
  one,
  sql,
  audit,
  id,
  password,
  email,
  pass,
  label,
  optional,
  cash,
  fail,
} from "./core";
export async function state(e: Env, u: User, requested: string | null) {
  const branches = await rows(
    e,
    "select b.*,s.name shopName from branches b join shops s on b.shop=s.id and b.t=s.t where b.t=? and (?='owner' or exists(select 1 from access a where a.t=b.t and a.branch=b.id and a.user=?)) order by s.name,b.name",
    u.t,
    u.role,
    u.id,
  );
  const b = requested ?? branches[0]?.id;
  if (!b) fail("Ask the owner to assign a branch", 403);
  const shop = await branch(e, u, b),
    owner = u.role === "owner",
    lead = u.role !== "cashier";
  const [
    products,
    contacts,
    docs,
    staff,
    history,
    messages,
    campaigns,
    tenant,
    movements,
    payments,
    salespeople,
  ] = await Promise.all([
    rows(
      e,
      "select v.*,p.name,p.category,p.department,p.brand,p.hsn,p.image,coalesce(s.qty,0) stock from variants v join products p on v.t=p.t and v.product=p.id left join stock s on s.t=v.t and s.variant=v.id and s.branch=? where v.t=? order by p.name,v.sku",
      b,
      u.t,
    ),
    rows(
      e,
      "select c.*,coalesce(sum(d.credit),0) balance,count(case when d.kind='sale' then 1 end) visits,max(case when d.kind='sale' then d.created end) lastSale, coalesce(sum(case when d.kind in ('sale','cancel','return') then d.total else 0 end),0) spend from contacts c left join docs d on d.t=c.t and d.party=c.id and d.branch=? where c.t=? and (? or c.kind='customer') group by c.id order by c.name",
      b,
      u.t,
      lead ? 1 : 0,
    ),
    rows(
      e,
      "select id,number,branch,kind,party,original,created,total,base,cgst,sgst,igst,credit from docs where t=? and branch=? and (? or kind in ('sale','return','cancel','customer-payment')) order by seq desc",
      u.t,
      b,
      lead ? 1 : 0,
    ),
    owner
      ? rows(
          e,
          "select id,name,email,role,active,(select group_concat(branch) from access where t=u.t and user=u.id) branches,coalesce((select amount from staff_salary where t=u.t and user=u.id),0) salary from users u where t=?",
          u.t,
        )
      : [],
    owner
      ? rows(
          e,
          "select a.*,u.name from audit a left join users u on u.id=a.user where a.t=? order by a.id desc limit 250",
          u.t,
        )
      : [],
    owner
      ? rows(
          e,
          "select id,party,purpose,state,attempt,detail from messages where t=? order by rowid desc limit 250",
          u.t,
        )
      : [],
    owner
      ? rows(e, "select * from campaigns where t=? order by created desc", u.t)
      : [],
    one(
      e,
      "select a.*,p.shops,p.branches,p.staff,p.marketing from tenants a join plans p on p.id=a.plan where a.id=?",
      u.t,
    ),
    lead
      ? rows(
          e,
          "select m.*,d.number,d.kind,d.created,v.sku from movements m join docs d on d.id=m.doc and d.t=m.t join variants v on v.id=m.variant and v.t=m.t where m.t=? and m.branch=? order by d.seq desc",
          u.t,
          b,
        )
      : [],
    rows(
      e,
      "select p.method,p.amount,d.kind,d.created,d.id from payments p join docs d on d.id=p.doc and d.t=p.t where p.t=? and d.branch=? and (? or d.kind in ('sale','return','cancel','customer-payment'))",
      u.t,
      b,
      lead ? 1 : 0,
    ),
    rows(
      e,
      "select u.id,u.name from users u where u.t=? and u.active=1 and (u.role='owner' or exists(select 1 from access a where a.t=u.t and a.user=u.id and a.branch=?)) order by u.name",
      u.t,
      b,
    ),
  ]);
  return {
    user: u,
    branches,
    branch: b,
    shop,
    products,
    contacts,
    docs,
    staff,
    history,
    messages,
    campaigns,
    tenant,
    movements,
    payments,
    salespeople,
  };
}
export async function master(e: Env, u: User, kind: string, body: any) {
  const t = u.t,
    fresh = id();
  let entity: string = fresh;
  let ops: D1PreparedStatement[] = [];
  if (kind === "contact") {
    const d = z
      .object({
        kind: z.enum(["customer", "supplier"]),
        name: label,
        phone: z
          .string()
          .regex(/^\+?[0-9]{7,15}$|^$/)
          .default(""),
        email: z.union([email, z.literal("")]).default(""),
        location: optional,
        gstin: z
          .string()
          .regex(/^([0-9]{2}[A-Z0-9]{13})?$/)
          .default(""),
        state: optional,
        groupname: optional,
        birthday: z.union([z.iso.date(), z.literal("")]).default(""),
        anniversary: z.union([z.iso.date(), z.literal("")]).default(""),
        consent: z.boolean().default(false),
        id: z.uuid().optional(),
      })
      .parse(body);
    if (d.kind === "supplier") permit(u, "manager", "owner");
    entity = d.id ?? fresh;
    if (
      d.id &&
      !(await one(
        e,
        "select id from contacts where t=? and id=? and kind=?",
        t,
        d.id,
        d.kind,
      ))
    )
      fail("Contact unavailable", 404);
    ops = [
      sql(
        e,
        "insert into contacts(t,id,kind,name,phone,location,groupname,birthday,anniversary,consent,gstin,state,email) values(?,?,?,?,?,?,?,?,?,?,?,?,?) on conflict(t,id) do update set name=excluded.name,phone=excluded.phone,location=excluded.location,groupname=excluded.groupname,birthday=excluded.birthday,anniversary=excluded.anniversary,consent=excluded.consent,gstin=excluded.gstin,state=excluded.state,email=excluded.email",
        t,
        entity,
        d.kind,
        d.name,
        d.phone,
        d.location,
        d.groupname,
        d.birthday,
        d.anniversary,
        +d.consent,
        d.gstin,
        d.state,
        d.email,
      ),
    ];
  } else if (kind === "product") {
    permit(u, "owner", "manager");
    const v = z.object({
      sku: label,
      barcode: optional,
      size: label,
      colour: label,
      mrp: cash,
      cost: cash,
      price: cash,
      rate: cash.max(10000),
      inclusive: z.boolean(),
      low: cash.default(2),
    });
    const d = z
      .object({
        name: label,
        department: label,
        category: label,
        brand: optional,
        hsn: optional,
        image: optional,
        variants: z.array(v).min(1).max(100),
      })
      .parse(body);
    ops = [
      sql(
        e,
        "insert into products values(?,?,?,?,?,?,?,?)",
        t,
        fresh,
        d.name,
        d.category,
        d.brand,
        d.department,
        d.hsn,
        d.image,
      ),
      ...d.variants.map((x) =>
        sql(
          e,
          "insert into variants values(?,?,?,?,?,?,?,?,?,?,?,?,?)",
          t,
          id(),
          fresh,
          x.sku,
          x.barcode || null,
          x.size,
          x.colour,
          x.mrp,
          x.cost,
          x.price,
          x.rate,
          +x.inclusive,
          x.low,
        ),
      ),
    ];
  } else if (kind === "variant") {
    permit(u, "owner", "manager");
    const d = z
      .object({
        id: z.uuid(),
        name: label,
        department: label,
        brand: optional,
        category: label,
        hsn: optional,
        sku: label,
        barcode: optional,
        size: label,
        colour: label,
        price: cash,
        cost: cash,
        mrp: cash,
        rate: cash.max(10000),
        inclusive: z.boolean(),
        low: cash,
      })
      .parse(body);
    const v = await one(
      e,
      "select product from variants where t=? and id=?",
      t,
      d.id,
    );
    if (!v) fail("Variant unavailable", 404);
    entity = d.id;
    ops = [
      sql(
        e,
        "update products set name=?,department=?,brand=?,category=?,hsn=? where t=? and id=?",
        d.name,
        d.department,
        d.brand,
        d.category,
        d.hsn,
        t,
        v.product,
      ),
      sql(
        e,
        "update variants set sku=?,barcode=?,size=?,colour=?,price=?,cost=?,mrp=?,rate=?,inclusive=?,low=? where t=? and id=?",
        d.sku,
        d.barcode || null,
        d.size,
        d.colour,
        d.price,
        d.cost,
        d.mrp,
        d.rate,
        +d.inclusive,
        d.low,
        t,
        d.id,
      ),
    ];
  } else if (kind === "shop") {
    permit(u, "owner");
    const d = z
      .object({
        id: z.uuid().optional(),
        name: label,
        address: optional,
        state: optional,
        gstin: optional,
        mode: z.enum(["Regular", "Composition", "Unregistered"]),
        prefix: z.string().regex(/^[A-Z0-9]{1,8}$/),
        logo: optional,
        note: optional,
        phone: z
          .string()
          .regex(/^\+?[0-9]{7,15}$|^$/)
          .default(""),
        website: optional,
        instagram: optional,
        google_review: optional,
        branchName: label.optional(),
      })
      .parse(body);
    if (d.mode !== "Unregistered" && !/^[0-9]{2}[A-Z0-9]{13}$/.test(d.gstin))
      fail("Enter a 15-character GSTIN");
    entity = d.id ?? fresh;
    ops = [
      sql(
        e,
        "insert into shops values(?,?,?,?,?,?,?,?,?,?) on conflict(t,id) do update set name=excluded.name,address=excluded.address,state=excluded.state,mode=excluded.mode,gstin=excluded.gstin,prefix=excluded.prefix,logo=excluded.logo,note=excluded.note",
        t,
        entity,
        d.name,
        d.address,
        d.state,
        d.mode,
        d.gstin,
        d.prefix,
        d.logo,
        d.note,
      ),
      sql(
        e,
        "insert into shop_details(t,shop,phone,website,instagram,google_review) values(?,?,?,?,?,?) on conflict(t,shop) do update set phone=excluded.phone,website=excluded.website,instagram=excluded.instagram,google_review=excluded.google_review",
        t,
        entity,
        d.phone,
        d.website,
        d.instagram,
        d.google_review,
      ),
    ];
    if (!d.id)
      ops.push(
        sql(
          e,
          "insert into branches values(?,?,?,?)",
          t,
          id(),
          entity,
          d.branchName ?? "Main",
        ),
      );
  } else if (kind === "branch") {
    permit(u, "owner");
    const d = z.object({ shop: z.uuid(), name: label }).parse(body);
    ops = [
      sql(e, "insert into branches values(?,?,?,?)", t, fresh, d.shop, d.name),
    ];
  } else if (kind === "staff") {
    permit(u, "owner");
    const d = z
      .object({
        id: z.uuid().optional(),
        name: label,
        email,
        role: z.enum(["manager", "cashier"]),
        password: pass.optional(),
        active: z.boolean().default(true),
        branches: z.array(z.uuid()).min(1).max(100),
      })
      .parse(body);
    entity = d.id ?? fresh;
    if (d.id) {
      if (
        !(await one(
          e,
          "select 1 from users where t=? and id=? and role!='owner'",
          t,
          entity,
        ))
      )
        fail("Select an editable staff member");
      ops.push(
        sql(
          e,
          "update users set name=?,email=?,role=?,active=? where t=? and id=?",
          d.name,
          d.email,
          d.role,
          +d.active,
          t,
          entity,
        ),
        sql(e, "delete from access where t=? and user=?", t, entity),
        sql(e, "delete from sessions where user=?", entity),
      );
    } else {
      if (!d.password) fail("Enter an initial password");
      const salt = id();
      ops.push(
        sql(
          e,
          "insert into users values(?,?,?,?,?,?,?,?)",
          entity,
          t,
          d.email,
          d.name,
          d.role,
          salt,
          await password(d.password, salt),
          +d.active,
        ),
      );
    }
    ops.push(
      ...d.branches.map((b) =>
        sql(e, "insert into access values(?,?,?)", t, entity, b),
      ),
    );
  } else fail("Unknown operation", 404);
  await e.DB.batch([...ops, audit(e, u, kind, entity)]);
  return { id: entity };
}
