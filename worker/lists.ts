import { z } from "zod";
import { branch, permit, rows, fail, type Env, type User } from "./core";
export async function page(e: Env, u: User, url: URL, kind: string) {
  const b = url.searchParams.get("branch") ?? "";
  await branch(e, u, b);
  const offset = z.coerce
      .number()
      .int()
      .min(0)
      .parse(url.searchParams.get("offset") ?? 0),
    limit = 50;
  const q = "%" + (url.searchParams.get("q") ?? "").trim().slice(0, 140) + "%";
  let data;
  if (kind === "sales" || kind === "purchases") {
    if (kind === "purchases") permit(u, "manager", "owner");
    else permit(u, "cashier", "manager", "owner");
    const kinds =
      kind === "sales"
        ? "'sale','return','cancel','customer-payment','customer-payment-reversal'"
        : "'receive','purchase-return','order'";
    const status = url.searchParams.get("status") ?? "all";
    data = await rows(
      e,
      `with matched as (select d.seq,d.id,d.kind,d.created,d.total,d.number,d.party,d.original,c.name supplier_name,
   (select sum(l.qty) from lines l where l.t=d.t and l.doc=d.id) qty,(select sum(l.used) from lines l where l.t=d.t and l.doc=d.id) used
   from docs d left join contacts c on c.t=d.t and c.id=d.party where d.t=? and d.branch=? and d.kind in (${kinds}) and (d.number like ? or c.name like ?) ),
    labelled as (select *,case when kind='purchase-return' then 'Returned to supplier'
      when kind='order' and used=0 then 'Awaiting delivery' when kind='order' and used<qty then 'Partially received'
      when kind='order' or used=0 then 'Received' when used>=qty then 'Returned' else 'Partial return' end status from matched)
    select * from labelled where ?='all' or status=? order by seq desc limit ? offset ?`,
      u.t,
      b,
      q,
      q,
      status,
      status,
      limit + 1,
      offset,
    );
  } else if (kind === "catalogue") {
    permit(u, "owner", "manager");
    data = await rows(
      e,
      `select v.*,coalesce(vs.active,1) active,p.name,p.category,p.brand,p.hsn,p.department,p.image,coalesce(pd.unit,'piece') unit,coalesce(pd.scale,1) scale,coalesce(pd.description,'') description,coalesce(pd.active,1) style_active,coalesce(st.qty,0)*1.0/coalesce(pd.scale,1) stock from variants v left join variant_status vs on vs.t=v.t and vs.variant=v.id join products p on v.t=p.t and v.product=p.id left join product_details pd on pd.t=p.t and pd.product=p.id left join stock st on st.t=v.t and st.variant=v.id and st.branch=? where v.t=? and (p.name like ? or v.sku like ? or v.barcode like ? or p.brand like ?) order by p.name,v.sku limit ? offset ?`,
      b,
      u.t,
      q,
      q,
      q,
      q,
      limit + 1,
      offset,
    );
  } else if (kind === "contacts") {
    const supplier = url.searchParams.get("kind") === "supplier";
    if (supplier) permit(u, "owner", "manager");
    else permit(u, "owner", "manager", "cashier");
    const group = url.searchParams.get("group") ?? "";
    data = await rows(
      e,
      `select c.*,ct.credit_limit,coalesce(ct.discount_bps,0) discount_bps,(select coalesce(sum(delta),0) from wallet where t=c.t and party=c.id and branch=?) wallet_balance,coalesce(sum(d.credit),0) balance, count(case when d.kind='sale' then 1 end) visits,coalesce(sum(case when d.kind in ('sale','return','cancel') then d.total else 0 end),0) spend from contacts c left join customer_terms ct on ct.t=c.t and ct.party=c.id left join docs d on d.t=c.t and d.party=c.id and d.branch=? where c.t=? and c.kind=? and (?='' or c.groupname=?) and (c.name like ? or c.phone like ? or c.email like ?) group by c.id order by c.name,c.id limit ? offset ?`,
      b,
      b,
      u.t,
      supplier ? "supplier" : "customer",
      group,
      group,
      q,
      q,
      q,
      limit + 1,
      offset,
    );
    if (u.role === "cashier")
      data = data.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        phone: c.phone,
        balance: c.balance,
      }));
  } else fail("Unknown list", 404);
  return { items: data.slice(0, limit), more: data.length > limit };
}
