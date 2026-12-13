import { type Env, digest, fail, id, json, now, one, password, sql } from "./core";
import { adminSites } from "./sites";
import { adminPage } from "./admin-page";

const platformOwner = ` FROM platform_admin a JOIN users u ON a.user_id=u.id
 WHERE a.slot=1 AND a.email=u.email AND u.active=1 AND u.role='owner'
 AND NOT EXISTS(SELECT 1 FROM general_staff g WHERE g.t=u.t AND g.user=u.id)`;

function platformCookie(value: string, life: number) {
  return "__Host-stitch-admin=" + value +
    "; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + life;
}

export async function platform(r: Request, e: Env, url: URL) {
  const path = url.pathname;
  if (url.origin !== "https://admin.stichbill.com" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    fail("Use the administrator portal", 403);
  if (r.method === "POST") {
    if (r.headers.get("Origin") !== url.origin ||
        r.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      fail("Invalid origin or request type", 403);
  } else if (r.method !== "GET") fail("Method unavailable", 405);
  if (path === "/api/admin/portal" && r.method === "GET") return adminPage();
  if (path === "/api/admin/login" && r.method === "POST") {
    const bucket = await digest("platform:" + (r.headers.get("CF-Connecting-IP") ?? "local") +
      ":" + Math.floor(now() / 600));
    const limit = await one(e, "INSERT INTO attempts VALUES(?,1) ON CONFLICT(key) DO UPDATE SET n=n+1 RETURNING n", bucket);
    if (!limit || limit.n > 10) fail("Try again in ten minutes", 429);
    const body = await r.json() as {email?: unknown; password?: unknown} | null;
    const denied = "Sign-in failed. Check your Super Admin email and password.";
    if (typeof body?.email !== "string" || body.email.length > 254 ||
        typeof body.password !== "string" || body.password.length < 12 || body.password.length > 240)
      fail(denied, 401);
    const user = await one(e, "SELECT u.id,u.salt,u.hash" + platformOwner + " AND u.email=?",
      body.email.trim().toLowerCase());
    const hash = await password(body.password, user?.salt ?? "unavailable");
    if (!user || hash !== user.hash) fail(denied, 401);
    const token = id() + id(), expires = now() + 3600;
    const [, saved] = await e.DB.batch([
      sql(e, "DELETE FROM platform_sessions WHERE expires<=?", now()),
      sql(e, "INSERT INTO platform_sessions(token,user_id,expires) SELECT ?,u.id,?" +
        platformOwner + " AND u.id=? AND u.hash=? AND u.salt=?",
        await digest(token), expires, user.id, hash, user.salt)
    ]);
    if (saved.meta.changes !== 1) fail(denied, 401);
    return json({ expires, remaining: 3600 }, 200, { "Set-Cookie": platformCookie(token, 3600) });
  }
  const raw = r.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-stitch-admin=([^;]+)/)?.[1];
  const key = await digest(raw ?? "");
  if (path === "/api/admin/logout" && r.method === "POST") {
    await sql(e, "DELETE FROM platform_sessions WHERE token=?", key).run();
    return json({ ok: true }, 200, { "Set-Cookie": platformCookie("", 0) });
  }
  const session = raw && await one(e, "SELECT expires FROM platform_sessions WHERE token=? AND expires>? AND user_id IN (SELECT u.id" + platformOwner + ")", key, now());
  if (!session) fail("Please sign in as Super Admin", 401);
  if (path === "/api/admin/session" && r.method === "GET") return json({ expires: session.expires, remaining: session.expires - now() });
  if (path === "/api/admin") return adminSites(r, e);
  fail("Unknown endpoint", 404);
}
