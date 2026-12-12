import { z } from "zod";
import { phoneIdentity, phoneSpellings } from "../shared/customer-phone";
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
export async function state(
  e: Env,
  u: User,
  requested: string | null,
  view = "",
) {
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
    lead = ["manager", "owner"].includes(u.role);
  const needs = (...screens: string[]) =>
    !view || screens.includes(view.split("/")[0]);
  const billing = view.startsWith("Billing/") ? view.slice("Billing/".length) : "New bill";
  const needsDocs =
    needs("Dashboard", "Reports", "Purchase entry ", "Customers", "Settings") ||
    (needs("Billing") &&
      ["Sales returns", "Payment register"].includes(billing));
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
    (needs("Dashboard", "Inventory", "Reports", "Purchase entry ", "Billing") ||
      u.role === "staff") &&
    view !== "Inventory/Products"
      ? rows(
          e,
          "select v.*,coalesce(vs.active,1) active,p.name,p.category,p.department,p.brand,p.hsn,p.image,coalesce(pd.description,'') description,coalesce(pd.unit,'piece') unit,coalesce(pd.scale,1) scale,coalesce(pd.active,1) style_active,coalesce(sv.value,0) stock_value,1.0*coalesce(s.qty,0)/coalesce(pd.scale,1) stock from variants v left join variant_status vs on vs.t=v.t and vs.variant=v.id join products p on v.t=p.t and v.product=p.id left join stock s on s.t=v.t and s.variant=v.id and s.branch=? left join stock_values sv on sv.t=s.t and sv.branch=s.branch and sv.variant=s.variant left join product_details pd on pd.t=p.t and pd.product=p.id where v.t=? order by p.name,v.sku",
          b,
          u.t,
        )
      : [],
    needs(
      "Dashboard",
      "Customers",
      "Reports",
      "Purchase entry ",
      "Billing",
      "Settings",
    )
      ? rows(
          e,
          "select c.*,ct.credit_limit,coalesce(ct.discount_bps,0) discount_bps,coalesce((select sum(delta) from wallet w where w.t=c.t and w.party=c.id and w.branch=?),0) wallet_balance,coalesce(sum(d.credit),0) balance,count(case when d.kind='sale' then 1 end) visits,max(case when d.kind='sale' then d.created end) lastSale, coalesce(sum(case when d.kind in ('sale','cancel','return') then d.total else 0 end),0) spend from contacts c left join customer_terms ct on ct.t=c.t and ct.party=c.id left join docs d on d.t=c.t and d.party=c.id and d.branch=? where c.t=? and (? or c.kind='customer') group by c.id order by c.name",
          b,
          b,
          u.t,
          lead ? 1 : 0,
        )
      : [],
    needsDocs
      ? rows(
          e,
          "select id,number,branch,kind,party,original,created,total,base,cgst,sgst,igst,credit,(select u.name from users u where u.t=docs.t and u.id=docs.actor) cashier,coalesce((select -delta from wallet w where w.t=docs.t and w.doc=docs.id),0) wallet_tender from docs where t=? and branch=? and (? or kind in ('sale','return','cancel','customer-payment','customer-payment-reversal')) " +
            (view.startsWith("Dashboard")
              ? " and created>=datetime('now','-8 days')"
              : "") +
            " order by seq desc",
          u.t,
          b,
          lead ? 1 : 0,
        )
      : [],
    owner && needs("Payroll", "Settings")
      ? rows(
          e,
          "select id,name,email,case when exists(select 1 from general_staff g where g.t=u.t and g.user=u.id) then 'staff' else role end role,active,(select group_concat(branch) from access where t=u.t and user=u.id) branches,coalesce((select amount from staff_salary where t=u.t and user=u.id),0) salary from users u where t=?",
          u.t,
        )
      : [],
    owner && needs("Settings")
      ? rows(
          e,
          "select a.*,u.name from audit a left join users u on u.id=a.user where a.t=? order by a.id desc limit 250",
          u.t,
        )
      : [],
    owner && needs("Settings")
      ? rows(
          e,
          "select m.id,m.party,m.purpose,m.state,m.attempt,m.detail from messages m left join campaign_cards cc on cc.t=m.t and cc.campaign=m.campaign where m.t=? and (cc.campaign is null or cc.branch=?) order by m.rowid desc limit 250",
          u.t,
          b,
        )
      : [],
    owner && needs("Settings")
      ? rows(
          e,
          "select c.*,cc.design card_design,cc.image card_image,cc.code offer_code,(select count(*) from messages m where m.t=c.t and m.campaign=c.id) audience,(select count(*) from messages m where m.t=c.t and m.campaign=c.id and m.state in ('delivered','read')) delivered,(select count(*) from messages m where m.t=c.t and m.campaign=c.id and m.state='read') reads from campaigns c left join campaign_cards cc on cc.t=c.t and cc.campaign=c.id where c.t=? and (cc.campaign is null or cc.branch=?) order by c.created desc",
          u.t,
          b,
        )
      : [],
    one(
      e,
      "select a.*,(select slug from client_sites where t=a.id) slug,p.shops,p.branches,p.staff,p.marketing from tenants a join plans p on p.id=a.plan where a.id=?",
      u.t,
    ),
    lead && needs("Inventory")
      ? rows(
          e,
          "select m.t,m.doc,m.branch,m.variant,1.0*m.delta/coalesce(pd.scale,1) delta,d.number,d.kind,d.created,v.sku from movements m join docs d on d.id=m.doc and d.t=m.t join variants v on v.id=m.variant and v.t=m.t left join product_details pd on pd.t=v.t and pd.product=v.product where m.t=? and m.branch=? order by d.seq desc",
          u.t,
          b,
        )
      : [],
    needs("Reports") ||
    (needs("Billing") && billing === "Payment register") ||
    !view
      ? rows(
          e,
          "select p.method,p.amount,d.kind,d.created,d.id from payments p join docs d on d.id=p.doc and d.t=p.t where p.t=? and d.branch=? and (? or d.kind in ('sale','return','cancel','customer-payment','customer-payment-reversal'))",
          u.t,
          b,
          lead ? 1 : 0,
        )
      : [],
    needs("Billing")
      ? rows(
          e,
          "select u.id,u.name from users u where u.t=? and u.active=1 and (u.role='owner' or exists(select 1 from access a where a.t=u.t and a.user=u.id and a.branch=?)) order by u.name",
          u.t,
          b,
        )
      : [],
  ]);
  return {
    user: u,
    branches,
    branch: b,
    shop,
    products: lead
      ? products
      : products.map(({ cost, stock_value, ...p }) => p),
    contacts:
      u.role === "staff"
        ? []
        : lead
          ? contacts
          : contacts.map((c) => ({
              id: c.id,
              kind: c.kind,
              name: c.name,
              phone: c.phone,
              balance: c.balance,
              discount_bps: c.discount_bps,
              wallet_balance: c.wallet_balance,
            })),
    docs: u.role === "staff" ? [] : docs,
    staff,
    history,
    messages,
    campaigns,
    tenant,
    movements,
    payments: u.role === "staff" ? [] : payments,
    salespeople: u.role === "staff" ? [] : salespeople,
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
        notes: z.string().trim().max(400).optional(),
        gstin: z
          .string()
          .regex(/^([0-9]{2}[A-Z0-9]{13})?$/)
          .default(""),
        state: optional,
        groupname: optional,
        birthday: z.union([z.iso.date(), z.literal("")]).default(""),
        anniversary: z.union([z.iso.date(), z.literal("")]).default(""),
        discount_bps: z.number().int().min(0).max(10000).optional(),
        credit_limit: cash.nullable().optional(),
        consent: z.boolean().default(false),
        reusePhone: z.boolean().default(false),
        id: z.uuid().optional(),
      })
      .parse(body);
    if (d.reusePhone) {
      if (d.id || d.kind !== "customer") fail("Use phone lookup for new customers only");
      if (d.consent && !d.phone) fail("A phone number is required for WhatsApp consent");
      if (d.phone) {
        const number = phoneIdentity(d.phone);
        if (!number) fail("Enter a valid phone number");
        const spellings = phoneSpellings(number);
        const [result] = await e.DB.batch([
          sql(
            e,
            `insert into contacts(t,id,kind,name,phone,location,groupname,birthday,anniversary,consent,email)
             select ?,?,'customer',?,?,'','','','',?,?
             where not exists(select 1 from contacts where t=? and kind='customer' and phone in (?,?,?))`,
            t, fresh, d.name, "+" + number, +d.consent, d.email, t, ...spellings,
          ),
          sql(
            e,
            "insert into audit(t,user,action,entity) select ?,?,'created customer from billing',? where exists(select 1 from contacts where t=? and id=?)",
            t, u.id, fresh, t, fresh,
          ),
          sql(
            e,
            "insert into change_history(t,actor,entity,action,before_json,after_json) select ?,?,?,'contact','{}',? where exists(select 1 from contacts where t=? and id=?)",
            t, u.id, fresh, JSON.stringify({ name: d.name, consent: d.consent }), t, fresh,
          ),
        ]);
        if (result.meta.changes) return { id: fresh };
        const matches = await rows(
          e, "select id from contacts where t=? and kind='customer' and phone in (?,?,?) limit 2", t, ...spellings,
        );
        if (matches.length !== 1) fail("More than one customer has this phone. Select the correct customer.", 409);
        return { id: matches[0].id, reused: true };
      }
    }
    if (d.id && u.role === "cashier") {
      if (d.kind !== "customer") fail("Access denied", 403);
      const result = await sql(
        e,
        "update contacts set name=?,phone=? where t=? and id=? and kind='customer'",
        d.name,
        d.phone,
        t,
        d.id,
      ).run();
      if (!result.meta.changes) fail("Customer unavailable", 404);
      await audit(e, u, "edited customer contact", d.id).run();
      return { id: d.id };
    }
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
        "insert into contacts(t,id,kind,name,phone,location,groupname,birthday,anniversary,consent,gstin,state,email,notes) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?) on conflict(t,id) do update set name=excluded.name,phone=excluded.phone,location=excluded.location,groupname=excluded.groupname,birthday=excluded.birthday,anniversary=excluded.anniversary,consent=excluded.consent,gstin=excluded.gstin,state=excluded.state,email=excluded.email,notes=coalesce(?,contacts.notes)",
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
        d.notes ?? "",
        d.notes ?? null,
      ),
    ];
    if (
      d.kind === "customer" &&
      (d.credit_limit !== undefined || d.discount_bps !== undefined)
    ) {
      permit(u, "owner", "manager");
      ops.push(
        sql(
          e,
          "insert into customer_terms values(?,?,?,?) on conflict(t,party) do update set discount_bps=excluded.discount_bps,credit_limit=excluded.credit_limit",
          t,
          entity,
          d.discount_bps ?? 0,
          d.credit_limit ?? null,
        ),
      );
    }
  } else if (kind === "product") {
    permit(u, "owner", "manager");
    const v = z.object({
      sku: label,
      barcode: optional.nullable(),
      size: label,
      colour: z.string().trim().max(140).default(""),
      mrp: cash,
      cost: cash,
      price: cash,
      rate: cash.max(10000),
      inclusive: z.boolean(),
      low: cash.default(2),
      active: z.boolean().default(true),
    });
    const d = z
      .object({
        name: label,
        department: label,
        category: label,
        brand: optional,
        hsn: optional,
        image: optional,
        description: optional,
        unit: label.default("piece"),
        style_active: z.boolean().default(true),
        scale: z
          .union([z.literal(1), z.literal(10), z.literal(100), z.literal(1000)])
          .default(1),
        variants: z.array(v).min(1).max(100),
      })
      .parse(body);
    if (
      ["piece", "pieces", "set", "sets"].includes(d.unit.toLowerCase()) &&
      d.scale !== 1
    )
      fail("Pieces and sets require whole quantities");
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
      sql(
        e,
        "insert into product_details(t,product,description,unit,scale,active) values(?,?,?,?,?,?)",
        t,
        fresh,
        d.description,
        d.unit,
        d.scale,
        +d.style_active,
      ),
      ...d.variants.flatMap((x) => {
        const variantId = id();
        const insert = sql(
          e,
          "insert into variants(t,id,product,sku,barcode,size,colour,mrp,cost,price,rate,inclusive,low) values(?,?,?,?,?,?,?,?,?,?,?,?,?)",
          t,
          variantId,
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
        );
        return x.active
          ? [insert]
          : [
              insert,
              sql(
                e,
                "insert into variant_status(t,variant,active) values(?,?,0)",
                t,
                variantId,
              ),
            ];
      }),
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
        barcode: optional.nullable(),
        size: label,
        colour: z.string().trim().max(140).default(""),
        price: cash,
        cost: cash,
        mrp: cash,
        rate: cash.max(10000),
        inclusive: z.boolean(),
        low: cash,
        description: optional,
        image: z.union([z.uuid(), z.literal("")]).optional(),
        active: z.union([z.boolean(), z.literal(0), z.literal(1)]).optional(),
        style_active: z
          .union([z.boolean(), z.literal(0), z.literal(1)])
          .optional(),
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
        "insert into product_details(t,product,description,active) values(?,?,?,?) on conflict(t,product) do update set description=excluded.description,active=coalesce(?,product_details.active)",
        t,
        v.product,
        d.description,
        +(d.style_active ?? true),
        d.style_active === undefined ? null : +d.style_active,
      ),
      sql(
        e,
        "insert into variant_status(t,variant,active) values(?,?,?) on conflict(t,variant) do update set active=coalesce(?,variant_status.active)",
        t,
        d.id,
        +(d.active ?? true),
        d.active === undefined ? null : +d.active,
      ),
      sql(
        e,
        "update products set name=?,department=?,brand=?,category=?,hsn=?,image=coalesce(?,image) where t=? and id=?",
        d.name,
        d.department,
        d.brand,
        d.category,
        d.hsn,
        d.image ?? null,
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
        role: z.enum(["manager", "cashier", "staff"]),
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
          d.role === "staff" ? "cashier" : d.role,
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
          d.role === "staff" ? "cashier" : d.role,
          salt,
          await password(d.password, salt),
          +d.active,
        ),
      );
    }
    ops.push(
      sql(e, "delete from general_staff where t=? and user=?", t, entity),
    );
    if (d.role === "staff")
      ops.push(sql(e, "insert into general_staff values(?,?)", t, entity));
    ops.push(
      ...d.branches.map((b) =>
        sql(e, "insert into access values(?,?,?)", t, entity, b),
      ),
    );
  } else fail("Unknown operation", 404);
  if (["shop", "staff", "variant", "contact"].includes(kind)) {
    const projections: Record<string, string> = {
      shop: "select name,state,mode,gstin,prefix from shops",
      staff: "select name,email,role,active from users",
      variant:
        "select sku,barcode,price,cost,mrp,size,colour,rate,inclusive,low,coalesce((select active from product_details where t=variants.t and product=variants.product),1) style_active,coalesce((select active from variant_status where t=variants.t and variant=variants.id),1) active from variants",
      contact: "select name,groupname,consent from contacts",
    };
    const before = await one(
      e,
      projections[kind] + " where t=? and id=?",
      t,
      entity,
    );
    const fields: Record<string, string[]> = {
      shop: ["name", "state", "mode", "gstin", "prefix"],
      staff: ["name", "email", "role", "active", "branches"],
      variant: [
        "sku",
        "barcode",
        "price",
        "cost",
        "mrp",
        "size",
        "colour",
        "rate",
        "inclusive",
        "low",
        "active",
        "style_active",
      ],
      contact: ["name", "groupname", "consent", "credit_limit", "discount_bps"],
    };
    const after = Object.fromEntries(
      fields[kind]
        .filter((k) => body[k] !== undefined)
        .map((k) => [k, body[k]]),
    );
    ops.push(
      sql(
        e,
        "insert into change_history(t,actor,entity,action,before_json,after_json) values(?,?,?,?,?,?)",
        t,
        u.id,
        entity,
        kind,
        JSON.stringify(before ?? {}),
        JSON.stringify(after),
      ),
    );
  }
  await e.DB.batch([...ops, audit(e, u, kind, entity)]);
  return { id: entity };
}
