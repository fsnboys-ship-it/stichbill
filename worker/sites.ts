import { z } from "zod";
import {
  digest,
  fail,
  id,
  json,
  label,
  now,
  one,
  rows,
  sql,
  type Env,
} from "./core";
const reserved = new Set(
  "admin www mail ftp webmail smtp imap pop pop3 mx ns1 ns2 autodiscover api app login accounts support help status cdn static assets secure billing auth dashboard payments docs shop dev test staging".split(
    " ",
  ),
);
export function validSlug(s: string) {
  return (
    /^[a-z0-9][a-z0-9-]{0,46}[a-z0-9]$/.test(s) &&
    !s.startsWith("xn--") &&
    !reserved.has(s)
  );
}
export type Site = {
  slug: string;
  name: string;
  t: string | null;
  invitation: string | null;
  valid_until: number | null;
  logo: string | null;
};
export async function siteFor(e: Env, slug: string) {
  if (!validSlug(slug)) fail("Unknown shop link", 404);
  const row = await one(
    e,
    `select c.*,(select logo from shops where t=c.t order by rowid limit 1) logo
 from client_sites c where c.slug=?`,
    slug,
  );
  if (!row) fail("Unknown shop link", 404);
  return row as Site;
}
export async function logo(e: Env, site: Site) {
  if (!site.t || !site.logo) fail("No logo", 404);
  const f = await one(
    e,
    "select bytes,content_type from files where t=? and id=?",
    site.t,
    site.logo,
  );
  if (!f) fail("No logo", 404);
  return new Response(new Uint8Array(f.bytes), {
    headers: {
      "Content-Type": f.content_type,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
export function autoSlug(name: string, tenant: string) {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 34)
    .replace(/^-+|-+$/g, "");
  return (base || "client") + "-" + tenant.slice(0, 8);
}
export async function adminSites(r: Request, e: Env) {
  if (r.method === "GET") {
    const clients = await rows(
      e,
      `select a.*,c.slug,(select count(*) from users where t=a.id and active=1) staff,
 (select count(*) from shops where t=a.id) shops,(select count(*) from branches where t=a.id) branches,
 (select count(*) from docs where t=a.id and kind='sale') bills,
 (select max(created) from docs where t=a.id and kind='sale') last_bill from tenants a left join client_sites c on c.t=a.id order by a.name`,
    );
    const pending = await rows(
      e,
      "select slug,name,valid_until from client_sites where t is null order by name",
    );
    return json([...clients, ...pending]);
  }
  if (r.method !== "POST") fail("Method unavailable", 405);
  const data: any = await r.json();
  if (
    data?.action === "invite" ||
    data?.action === "reissue" ||
    data?.action === "assign"
  ) {
    const slug = z
      .string()
      .trim()
      .toLowerCase()
      .refine(
        validSlug,
        "Choose an unused shop name using letters, numbers and hyphens.",
      )
      .parse(data.slug);
    if (data.action === "assign") {
      const t = z.uuid().parse(data.tenant);
      const tenant = await one(e, "select name from tenants where id=?", t);
      if (!tenant) fail("Unknown client", 404);
      await e.DB.batch([
        sql(
          e,
          "insert into client_sites(slug,name,t) values(?,?,?)",
          slug,
          tenant.name,
          t,
        ),
        sql(
          e,
          "insert into audit(t,action,entity) values(?,'client link',?)",
          t,
          slug,
        ),
      ]);
      return json({ slug });
    }
    const token = id() + id(),
      hash = await digest(token),
      expires = now() + 86400;
    if (data.action === "invite") {
      await sql(
        e,
        "insert into client_sites(slug,name,invitation,valid_until) values(?,?,?,?)",
        slug,
        label.parse(data.name),
        hash,
        expires,
      ).run();
    } else {
      const updated = await sql(
        e,
        "update client_sites set invitation=?,valid_until=? where slug=? and t is null returning slug",
        hash,
        expires,
        slug,
      ).first();
      if (!updated) fail("Client already active or unavailable", 409);
    }
    return json({ slug, token, expires });
  }
  const d = z
    .object({
      tenant: z.uuid(),
      plan: z.enum(["trial", "standard", "pro"]),
      status: z.enum(["trial", "active", "suspended"]),
      expires: z.number().int().positive(),
    })
    .parse(data);
  if (!(await one(e, "select id from tenants where id=?", d.tenant)))
    fail("Unknown tenant", 404);
  await e.DB.batch([
    sql(
      e,
      "update tenants set plan=?,status=?,expires=? where id=?",
      d.plan,
      d.status,
      d.expires,
      d.tenant,
    ),
    sql(
      e,
      "insert into audit(t,action,entity) values(?,'subscription',?)",
      d.tenant,
      JSON.stringify(d),
    ),
  ]);
  return json({ ok: true });
}
