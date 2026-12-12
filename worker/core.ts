import { autoSlug, type Site } from "./sites";
import { z } from "zod";
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ADMIN_KEY?: string;
  META_TOKEN?: string;
  META_PHONE?: string;
  META_SECRET?: string;
  META_VERIFY?: string;
  META_VERSION?: string;
  META_CARD_TEMPLATE_ONAM?: string;
  META_CARD_TEMPLATE_EID?: string;
  META_CARD_TEMPLATE_CHRISTMAS?: string;
  META_CARD_TEMPLATE_DIWALI?: string;
  META_CARD_TEMPLATE_BIRTHDAY?: string;
}
export interface User {
  id: string;
  t: string;
  name: string;
  role: string;
  email: string;
}
export const id = () => crypto.randomUUID();
export const now = () => Math.floor(Date.now() / 1000);
export const label = z.string().trim().min(1).max(140),
  optional = z.string().trim().max(400).default(""),
  cash = z.number().int().min(0).max(1e9);
export function fail(message: string, status = 400): never {
  throw Object.assign(new Error(message), { status });
}
export const sql = (e: Env, q: string, ...args: unknown[]) =>
  e.DB.prepare(q).bind(...args);
export const one = (e: Env, q: string, ...args: unknown[]) =>
  sql(e, q, ...args).first<Record<string, any>>();
export async function rows(e: Env, q: string, ...args: unknown[]) {
  return (await sql(e, q, ...args).all<Record<string, any>>()).results;
}
export const audit = (e: Env, u: User, action: string, entity: string) =>
  sql(
    e,
    "insert into audit(t,user,action,entity) values(?,?,?,?)",
    u.t,
    u.id,
    action,
    entity,
  );
export function permit(u: User, ...roles: string[]) {
  if (!roles.includes(u.role)) fail("Access denied", 403);
}
export async function branch(e: Env, u: User, b: string) {
  return (
    (await one(
      e,
      "select s.*,b.name branchName,b.id branchId,coalesce(p.phone,'') phone,coalesce(p.website,'') website,coalesce(p.instagram,'') instagram,coalesce(p.google_review,'') google_review from branches b join shops s on s.id=b.shop and s.t=b.t left join shop_details p on p.t=s.t and p.shop=s.id where b.t=? and b.id=? and (?='owner' or exists(select 1 from access a where a.t=b.t and a.branch=b.id and a.user=?))",
      u.t,
      b,
      u.role,
      u.id,
    )) ?? fail("Branch unavailable", 403)
  );
}
const enc = new TextEncoder();
export function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function digest(s: string) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}
export async function password(pass: string, salt: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(pass),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return hex(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: enc.encode(salt),
        iterations: 100000,
        hash: "SHA-256",
      },
      key,
      256,
    ),
  );
}
export const email = z
    .email()
    .max(254)
    .transform((s) => s.toLowerCase()),
  pass = z.string().min(12).max(240);
export const cookie = (token: string, life: number) =>
  "session=" +
  token +
  "; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=" +
  life;
export function json(
  value: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return Response.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}
export async function login(
  r: Request,
  e: Env,
  register: boolean,
  site?: Site,
) {
  const body = await r.json();
  const data = z.object({ email, password: pass }).parse(body);
  const bucket = await digest(
    (r.headers.get("CF-Connecting-IP") ?? "local") +
      ":" +
      Math.floor(now() / 600),
  );
  const throttle = await one(
    e,
    "insert into attempts values(?,1) on conflict(key) do update set n=n+1 returning n",
    bucket,
  );
  if (throttle!.n > 60) fail("Try again in ten minutes", 429);
  const token = id() + id(),
    key = await digest(token),
    life = 43200;
  if (register) {
    if (
      site &&
      (site.t ||
        !site.invitation ||
        !site.valid_until ||
        site.valid_until <= now() ||
        site.invitation !==
          (await digest(
            z
              .string()
              .max(100)
              .parse((body as any).invite ?? ""),
          )))
    )
      fail("A current private setup link is required", 403);
    const {
      business,
      name,
      shop,
      branch: bn,
      phone,
    } = z
      .object({
        business: label,
        name: label,
        shop: label,
        branch: label,
        phone: z
          .string()
          .regex(/^\+?[0-9]{7,15}$|^$/)
          .default(""),
      })
      .parse(body);
    const t = id(),
      uid = id(),
      sid = id(),
      bid = id(),
      salt = id();
    await e.DB.batch([
      // A single transaction checks the invitation again before creating any account.
      // A stale token yields NULL for the required name and aborts the whole batch.
      site
        ? sql(
            e,
            "insert into tenants(id,name,expires) values(?,(select name from client_sites where slug=? and t is null and invitation=? and valid_until>unixepoch()),?)",
            t,
            site.slug,
            site.invitation,
            now() + 14 * 86400,
          )
        : sql(
            e,
            "insert into tenants(id,name,expires) values(?,?,?)",
            t,
            business,
            now() + 14 * 86400,
          ),
      site
        ? sql(
            e,
            "update client_sites set t=?,invitation=null,valid_until=null where slug=?",
            t,
            site.slug,
          )
        : sql(
            e,
            "insert into client_sites(slug,name,t) values(?,?,?)",
            autoSlug(business, t),
            business,
            t,
          ),
      sql(
        e,
        "insert into users values(?,?,?,?,'owner',?,?,1)",
        uid,
        t,
        data.email,
        name,
        salt,
        await password(data.password, salt),
      ),
      sql(
        e,
        "insert into shops(t,id,name,address,state,mode,gstin,prefix) values(?,?,?,'','','Unregistered','','SB')",
        t,
        sid,
        shop,
      ),
      sql(e, "insert into branches values(?,?,?,?)", t, bid, sid, bn),
      sql(
        e,
        "insert into shop_details(t,shop,phone) values(?,?,?)",
        t,
        sid,
        phone,
      ),
      sql(e, "insert into sessions values(?,?,?)", key, uid, now() + life),
      sql(
        e,
        "insert into audit(t,user,action,entity) values(?,?,'registered',?)",
        t,
        uid,
        t,
      ),
    ]);
  } else {
    const user = await one(
      e,
      "select * from users where email=? and active=1",
      data.email,
    );
    const hash = await password(data.password, user?.salt ?? "invalid");
    if (!user || hash !== user.hash || (site && user.t !== site.t))
      fail("Incorrect email or password", 401);
    await sql(
      e,
      "insert into sessions values(?,?,?)",
      key,
      user.id,
      now() + life,
    ).run();
  }
  return json({ ok: true }, 200, { "Set-Cookie": cookie(token, life) });
}
export async function session(r: Request, e: Env) {
  const token =
    r.headers.get("Cookie")?.match(/(?:^|;\s*)session=([^;]+)/)?.[1] ?? "";
  const key = await digest(token);
  const u = await sql(
    e,
    "select u.id,u.name,u.email,case when exists(select 1 from general_staff g where g.t=u.t and g.user=u.id) then 'staff' else u.role end role,u.t,s.expires sessionExpires from sessions s join users u on u.id=s.user where s.token=? and s.expires>? and u.active=1",
    key,
    now(),
  ).first<User>();
  if (!u) fail("Please sign in", 401);
  return { u, key };
}
