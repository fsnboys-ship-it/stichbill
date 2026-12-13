import test from "node:test";
import assert from "node:assert/strict";
import { quote } from "../worker/pricing.ts";
import { getPlatformProxy } from "wrangler";
import { build } from "esbuild";
import { readFile, readdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("GST modes, interstate supply, inclusive price and rounded bill discounts", () => {
  const l = { qty: 1, price: 10500, discount: 0, inclusive: true, rate: 500 };
  assert.deepEqual(quote([l], 0, true, true)[0], {
    base: 10000,
    cgst: 0,
    sgst: 0,
    igst: 500,
    total: 10500,
    discount: 0,
  });
  assert.equal(quote([l], 0, false, false)[0].base, 10500);
  assert.deepEqual(
    quote([l, l, l], 10, true, false).map((x) => x.discount),
    [3, 4, 3],
  );
  assert.throws(() => quote([l], 10501, true, false));
});
test("local image isolation, subscription limits, opt-out, signed webhooks and provider retries", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "stich-bindings-"));
  let proxy;
  try {
    proxy = await getPlatformProxy({
      persist: { path: tmp },
      remoteBindings: false,
    });
    const env = {
      ...proxy.env,
      ADMIN_KEY: crypto.randomUUID(),
      META_TOKEN: "local-test",
      META_PHONE: "00000",
      META_VERSION: "v23.0",
      META_SECRET: "local-example",
    };
    const db = env.DB;
    const bundle = async (entry) => {
      const b = await build({
        entryPoints: [entry],
        bundle: true,
        platform: "browser",
        format: "esm",
        write: false,
      });
      return import(
        "data:text/javascript;base64," +
          Buffer.from(b.outputFiles[0].text).toString("base64")
      );
    };
    const worker = (await bundle("worker/index.ts")).default,
      { dispatch } = await bundle("worker/messages.ts");
    // Individual schema files use SQLite triggers, which require Wrangler's SQL splitter.
    const { unstable_splitSqlQuery: splitSqlQuery } = await import("wrangler");
    for (const f of (await readdir("migrations")).sort()) {
      for (const stmt of splitSqlQuery(
        await readFile("migrations/" + f, "utf8"),
      ))
        await db.prepare(stmt).run();
    }
    const api = async (path, body, cookie = "", headers = {}) =>
      worker.fetch(
        new Request("http://localhost/api/" + path, {
          method: body ? "POST" : "GET",
          headers: { cookie, ...headers },
          body: body
            ? body instanceof Uint8Array
              ? body
              : JSON.stringify(body)
            : undefined,
        }),
        env,
      );
    const logins = [];
    const reg = async () => {
      const credentials = {
        email: crypto.randomUUID() + "@example.test",
        password: crypto.randomUUID(),
      };
      logins.push(credentials);
      const r = await api("register", {
        ...credentials,
        name: "Fixture",
        shop: "Fixture",
        branch: "Main",
        business: "Fixture",
      });
      assert.equal(r.status, 200);
      return r.headers.get("set-cookie").split(";")[0];
    };
    const owner = await reg(),
      other = await reg(),
      s = await (await api("state", null, owner)).json();
    assert.ok(s.salespeople.some((person) => person.id === s.user.id));
    assert.equal(
      (await api("staff-salary", { user: s.user.id, amount: 50000 }, owner))
        .status,
      200,
    );
    assert.equal(
      (await api("staff-salary", { user: s.user.id, amount: 50000 }, other))
        .status,
      404,
    );
    assert.equal(
      (await (await api("state", null, owner)).json()).staff.find(
        (person) => person.id === s.user.id,
      ).salary,
      50000,
    );
    const expense = await (
      await api(
        "outgoings",
        {
          branch: s.branch,
          kind: "expense",
          category: "Rent",
          amount: 125000,
          method: "bank",
          paid_on: "2026-12-04",
        },
        owner,
      )
    ).json();
    assert.ok(expense.id);
    const salary = await (
      await api(
        "outgoings",
        {
          branch: s.branch,
          kind: "payroll",
          category: "Salary",
          staff: s.user.id,
          period: "2026-12",
          amount: 250000,
          method: "bank",
          paid_on: "2026-12-04",
        },
        owner,
      )
    ).json();
    assert.ok(salary.id);
    const supplier = (
      await (
        await api(
          "master/contact",
          { name: "Fabric Supplier", kind: "supplier" },
          owner,
        )
      ).json()
    ).id;
    await api(
      "master/product",
      {
        name: "Cotton shirt",
        category: "Shirts",
        department: "Men",
        variants: [
          {
            sku: "CT-M",
            size: "M",
            colour: "White",
            price: 20000,
            cost: 10000,
            mrp: 20000,
            rate: 0,
            inclusive: true,
          },
        ],
      },
      owner,
    );
    const product = (await (await api("state", null, owner)).json())
      .products[0];
    const draft = await (
      await api(
        "purchase-drafts",
        {
          branch: s.branch,
          supplier,
          lines: [{ variant: product.id, qty: 2, cost: 10000 }],
        },
        owner,
      )
    ).json();
    assert.ok(draft.id);
    assert.equal(
      (await (await api("state", null, owner)).json()).products[0].stock,
      0,
    );
    assert.equal(
      (
        await api(
          "purchase-drafts",
          {
            id: draft.id,
            branch: s.branch,
            supplier,
            lines: [{ variant: product.id, qty: 3, cost: 10000 }],
          },
          owner,
        )
      ).status,
      200,
    );
    assert.equal(
      (await api("purchase-drafts?branch=" + s.branch, null, other)).status,
      403,
    );
    const validated = await (
      await api("purchase-drafts/" + draft.id + "/validate", {}, owner)
    ).json();
    assert.ok(validated.id);
    assert.equal(
      (await (await api("state", null, owner)).json()).products[0].stock,
      3,
    );
    assert.equal(
      (
        await (
          await api("purchase-drafts/" + draft.id + "/validate", {}, owner)
        ).json()
      ).id,
      validated.id,
    );
    assert.equal(
      (
        await api(
          "purchase-drafts",
          {
            id: draft.id,
            branch: s.branch,
            supplier,
            lines: [{ variant: product.id, qty: 4, cost: 10000 }],
          },
          owner,
        )
      ).status,
      400,
    );
    assert.equal(
      (
        await (
          await api(
            "outgoings?branch=" + s.branch + "&kind=expense",
            null,
            owner,
          )
        ).json()
      )[0].amount,
      125000,
    );
    assert.equal(
      (await api("outgoings?branch=" + s.branch + "&kind=payroll", null, other))
        .status,
      403,
    );
    assert.equal(
      (
        await api(
          "outgoings/" + expense.id + "/void",
          { reason: "Duplicate entry" },
          owner,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await (
          await api(
            "outgoings?branch=" + s.branch + "&kind=expense",
            null,
            owner,
          )
        ).json()
      )[0].voided,
      1,
    );
    const file = await (
      await api(
        "file",
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlCMAAAAASUVORK5CYII=",
          "base64",
        ),
        owner,
      )
    ).json();
    assert.ok(file.id);
    const image = await api("file/" + file.id, null, owner);
    assert.equal(image.status, 200);
    assert.equal(image.headers.get("content-type"), "image/png");
    assert.deepEqual(
      new Uint8Array(await image.arrayBuffer()),
      Uint8Array.from(
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlCMAAAAASUVORK5CYII=",
          "base64",
        ),
      ),
    );
    assert.equal((await api("file/" + file.id, null, other)).status, 404);
    const local = { Origin: "http://localhost", "Content-Type": "application/json" };
    const signin = data => api("admin/login", data, "", local);
    assert.equal((await api("admin", null, owner)).status, 401);
    assert.equal((await api("admin", null, "", {Authorization:"Bearer " + env.ADMIN_KEY})).status,401);
    assert.equal((await signin(logins[0])).status, 401);
    await db.prepare("INSERT INTO platform_admin(slot,user_id,email) VALUES(1,?,?)")
      .bind(s.user.id,logins[0].email).run();
    assert.equal((await signin(logins[1])).status, 401);
    assert.equal((await signin({...logins[0],password:crypto.randomUUID()})).status, 401);
    const authorized = await signin(logins[0]);
    assert.equal(authorized.status, 200);
    const cookie = authorized.headers.get("set-cookie");
    assert.match(cookie,/__Host-stitch-admin=.*Secure; HttpOnly; SameSite=Strict; Path=\/; Max-Age=3600/);
    const admin = {...local,cookie:cookie.split(";")[0]};
    assert.equal((await api("admin/session",null,"",admin)).status,200);
    assert.equal((await api("admin",{},admin.cookie)).status,403);
    const portal = async (host, path, body, headers = {}) =>
      worker.fetch(
        new Request("https://" + host + ".stichbill.com" + path, {
          method: body ? "POST" : "GET",
          headers,
          body: body ? JSON.stringify(body) : undefined,
        }),
        env,
      );
    const adminHost = {...local,Origin:"https://admin.stichbill.com"};
    assert.equal((await portal("admin","/api/admin/login",logins[0],local)).status,403);
    assert.equal((await portal("admin","/api/admin/login",logins[0],adminHost)).status,200);
    const page = await portal("admin","/api/admin/portal");
    assert.match(await page.text(),/Super Admin/);
    const sites = await (await api("admin", null, "", admin)).json();
    const home = sites.find((c) => c.id === s.user.t).slug;
    assert.equal(
      (await portal(home, "/api/state", null, { cookie: owner })).status,
      200,
    );
    assert.equal(
      (await portal(home, "/api/state", null, { cookie: other })).status,
      401,
    );
    assert.equal((await portal(home, "/api/admin", null, admin)).status, 403);
    assert.equal(
      (await portal("admin", "/api/state", null, { cookie: owner })).status,
      404,
    );
    assert.equal(
      (await portal("admin", "/api/admin", null, admin)).status,
      200,
    );
    assert.equal((await portal("unused", "/api/site")).status, 404);
    assert.equal(
      (
        await api(
          "admin",
          { action: "invite", name: "Reserved", slug: "admin" },
          "",
          admin,
        )
      ).status,
      400,
    );
    const invitation = { action: "invite", name: "Popai", slug: "popai" };
    const invite = await (await api("admin", invitation, "", admin)).json();
    assert.ok(invite.token);
    const credentials = {
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
    };
    const signup = {
      ...credentials,
      business: "Ignored",
      name: "Owner",
      branch: "Main",
      shop: "Popai",
    };
    assert.equal((await portal("popai", "/api/register", signup)).status, 403);
    const replacement = await (
      await api("admin", { ...invitation, action: "reissue" }, "", admin)
    ).json();
    assert.equal(
      (
        await portal("popai", "/api/register", {
          ...signup,
          invite: invite.token,
        })
      ).status,
      403,
    );
    const claimed = await api("sites/popai/register", {
      ...signup,
      invite: replacement.token,
    });
    assert.equal(claimed.status, 200);
    const popCookie = claimed.headers.get("set-cookie").split(";")[0];
    assert.equal(
      (
        await portal("popai", "/api/register", {
          ...signup,
          invite: replacement.token,
        })
      ).status,
      403,
    );
    assert.equal((await portal(home, "/api/login", credentials)).status, 401);
    assert.equal(
      (await portal("popai", "/api/login", credentials)).status,
      200,
    );
    assert.equal((await api("sites/popai/state", null, owner)).status, 401);
    assert.equal(
      (
        await portal("popai", "/api/file/" + file.id, null, {
          cookie: popCookie,
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await portal("popai", "/api/sites/" + home + "/state", null, {
          cookie: owner,
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await (
          await portal("popai", "/api/state", null, { cookie: popCookie })
        ).json()
      ).tenant.name,
      "Popai",
    );
    assert.equal(
      (await portal("popai", "/api/site")).headers.get("cache-control"),
      "no-store",
    );
    const party = (
      await (
        await api(
          "master/contact",
          {
            name: "Fixture",
            kind: "customer",
            phone: "10000000000",
            consent: true,
          },
          owner,
        )
      ).json()
    ).id;
    const campaignContact = async (name, consent) =>
      (
        await (
          await api(
            "master/contact",
            {
              name,
              kind: "customer",
              groupname: "Festival",
              phone: "10000000001",
              consent,
            },
            owner,
          )
        ).json()
      ).id;
    const yes = await campaignContact("Opted in", true),
      no = await campaignContact("Declined", false);
    const campaign = await (
      await api(
        "campaign",
        {
          name: "Winter",
          occasion: "festival",
          segment: "group",
          audience_group: "Festival",
          template: "winter",
        },
        owner,
      )
    ).json();
    assert.equal(
      (
        await db
          .prepare("select party from messages where campaign=?")
          .bind(campaign.id)
          .first()
      ).party,
      yes,
    );
    assert.equal(
      await db
        .prepare("select 1 from messages where campaign=? and party=?")
        .bind(campaign.id, no)
        .first(),
      null,
    );
    await api(
      "master/contact",
      {
        id: yes,
        kind: "customer",
        name: "Opted in",
        phone: "10000000001",
        consent: false,
      },
      owner,
    );
    await db
      .prepare(
        "insert into messages(id,t,party,template,purpose,state) values('m',?,?,'fixture','promotion','queued')",
      )
      .bind(s.user.t, party)
      .run();
    await dispatch(env, async () => Response.json({}, { status: 429 }));
    let row = await db.prepare("select * from messages where id='m'").first();
    assert.equal(row.state, "retry");
    await db.prepare("update messages set next=0").run();
    await dispatch(env, async (url, init) => {
      assert.match(url, /graph.facebook.com/);
      assert.equal(JSON.parse(init.body).to, "10000000000");
      return Response.json({ messages: [{ id: "local-provider-id" }] });
    });
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "00000" },
                statuses: [{ id: "local-provider-id", status: "delivered" }],
                messages: [{ from: "10000000000", text: { body: "STOP" } }],
              },
            },
          ],
        },
      ],
    };
    const { createHmac } = await import("node:crypto");
    const sig = createHmac("sha256", env.META_SECRET)
      .update(JSON.stringify(payload))
      .digest("hex");
    assert.equal((await api("meta", payload)).status, 403);
    assert.equal(
      (
        await api("meta", payload, "", {
          "x-hub-signature-256": "sha256=" + sig,
        })
      ).status,
      200,
    );
    assert.equal(
      (await db.prepare("select state from messages where id='m'").first())
        .state,
      "delivered",
    );
    assert.equal(
      (
        await db
          .prepare("select consent from contacts where id=?")
          .bind(party)
          .first()
      ).consent,
      0,
    );
    assert.equal(
      (
        await api(
          "master/shop",
          { name: "Two", prefix: "AB", mode: "Unregistered" },
          owner,
        )
      ).status,
      200,
    );
    assert.equal(
      (
        await api(
          "master/shop",
          { name: "Three", prefix: "AB", mode: "Unregistered" },
          owner,
        )
      ).status,
      409,
    );
    assert.equal(
      (
        await api(
          "admin",
          {
            tenant: s.user.t,
            plan: "pro",
            status: "suspended",
            expires: 2147483647,
          },
          "",
          admin,
        )
      ).status,
      200,
    );
    assert.equal(
      (await api("master/branch", { shop: s.shop.id, name: "Denied" }, owner))
        .status,
      403,
    );
    assert.equal((await api("admin/logout",{},"",admin)).status,200);
    assert.equal((await api("admin",null,"",admin)).status,401);
    const again = await signin(logins[0]);
    assert.equal(again.status,200);
    const fresh = again.headers.get("set-cookie").split(";")[0];
    await db.prepare("DELETE FROM platform_admin").run();
    assert.equal((await api("admin",null,fresh)).status,401);
  } finally {
    await proxy?.dispose();
    await rm(tmp, { recursive: true, force: true });
  }
});
