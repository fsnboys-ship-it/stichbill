import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";

const local = process.env.STICH_TEST_URL ?? "http://127.0.0.1:8787";
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(local).hostname))
  throw Error("Campaign tests require a local runtime");
const png = await readFile("public/icon-192.png");
const today = new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
const credentials = (name = "Owner") => ({
  name,
  business: "Card Fixtures",
  shop: "Sample Studio",
  branch: "Main",
  email: randomUUID() + "@example.test",
  password: randomUUID(),
});
const product = {
  name: "Offer shirt",
  category: "Shirts",
  department: "Men",
  variants: [
    {
      sku: "OFFER-M",
      size: "M",
      price: 39900,
      cost: 20000,
      mrp: 39900,
      rate: 0,
      inclusive: true,
    },
  ],
};
async function bundled(entry) {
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
}

// Isolate the dispatcher from real Meta. Exercise its actual SQL and transactions,
// returning SQLite BLOBs as number[] to cover the Workers D1 binding representation.
function localD1(sqlite) {
  const row = (value) =>
    value
      ? Object.fromEntries(
          Object.entries(value).map(([k, v]) => [
            k,
            v instanceof Uint8Array ? Array.from(v) : v,
          ]),
        )
      : null;
  const bind = (value) =>
    value instanceof ArrayBuffer ? new Uint8Array(value) : value;
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const bindArgs = (...args) => {
        const values = args.map(bind);
        const execute = () => ({ meta: stmt.run(...values) });
        return {
          execute,
          async run() {
            return execute();
          },
          async first() {
            return row(stmt.get(...values));
          },
          async all() {
            return { results: stmt.all(...values).map(row) };
          },
        };
      };
      return { ...bindArgs(), bind: bindArgs };
    },
    async batch(stmts) {
      sqlite.exec("BEGIN");
      try {
        const result = stmts.map((s) => s.execute());
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
test("card campaigns retain consent filtering, dispatch media by ID, and record one branch redemption", async () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    const env = {
      DB: localD1(sqlite),
      META_TOKEN: "synthetic",
      META_PHONE: "00000",
      META_VERSION: "v23.0",
      META_SECRET: "local-campaign-test",
    };
    for (const file of (await readdir("migrations")).sort())
      sqlite.exec(await readFile("migrations/" + file, "utf8"));
    const { default: worker } = await bundled("worker/index.ts");
    const { dispatch } = await bundled("worker/messages.ts");
    function session() {
      let cookie = "";
      return async (route, body, expected = 200, headers = {}) => {
        const r = await worker.fetch(
          new Request(local + "/api/" + route, {
            method: body === undefined ? "GET" : "POST",
            headers: { cookie, ...headers },
            body:
              body instanceof Uint8Array
                ? body
                : body === undefined
                  ? undefined
                  : JSON.stringify(body),
          }),
          env,
        );
        if (r.headers.get("set-cookie"))
          cookie = r.headers.get("set-cookie").split(";")[0];
        if (r.status !== expected)
          assert.equal(r.status, expected, route + ": " + (await r.text()));
        return route === "meta" || r.headers.get("Content-Type") === "image/png"
          ? r
          : r.json();
      };
    }
    const owner = session(),
      other = session(),
      cashier = session();
    await owner("register", credentials());
    await other("register", credentials());
    const s = await owner("state"),
      branch = s.branch;
    const branch2 = (
      await owner("master/branch", { name: "Warehouse", shop: s.shop.id })
    ).id;
    const staff = credentials("Cashier");
    await owner("master/staff", {
      ...staff,
      branches: [branch],
      role: "cashier",
      active: true,
    });
    await cashier("login", staff);

    const contacts = [
      {
        name: "Signed up",
        phone: "10000000001",
        consent: true,
        groupname: "Festival",
      },
      {
        name: "Later opted out",
        phone: "10000000002",
        consent: true,
        groupname: "Festival",
      },
      {
        name: "No consent",
        phone: "10000000003",
        consent: false,
        groupname: "Festival",
      },
      { name: "No number", phone: "", consent: true, groupname: "Festival" },
      {
        name: "Outside group",
        phone: "10000000004",
        consent: true,
        groupname: "Regular",
        birthday: today,
      },
    ];
    const people = await Promise.all(
      contacts.map((person) =>
        owner("master/contact", { ...person, kind: "customer" }),
      ),
    );
    await other("master/contact", { ...contacts[0], kind: "customer" });
    const audience = { branch, segment: "group", audience_group: "Festival" };
    assert.deepEqual(await owner("campaign/eligibility", audience), {
      eligible: 2,
    });
    assert.deepEqual(
      await owner("campaign/eligibility", { branch, segment: "birthday" }),
      { eligible: 1 },
    );
    await other("campaign/eligibility", audience, 403);
    await cashier("campaign/eligibility", audience, 403);
    assert.equal(
      (await owner("state?view=Settings/WhatsApp")).campaigns.length,
      0,
    );

    const imageKey = randomUUID();
    const headers = { "Idempotency-Key": imageKey };
    const image = (await owner("file", new Uint8Array(png), 200, headers)).id;
    assert.equal(image, imageKey);
    assert.deepEqual(await owner("file", new Uint8Array(png), 200, headers), {
      id: image,
    });
    const otherBytes = new Uint8Array(await readFile("public/icon-512.png"));
    await owner("file", otherBytes, 409, headers);
    await other("file/" + image, undefined, 404);
    const request = {
      name: "Festival card",
      segment: "group",
      audience_group: "Festival",
      card: {
        branch,
        design: "onam",
        offer: "Visit us during Onam",
        code: " happy24 ",
        image,
        key: randomUUID(),
        expectedEligible: 2,
      },
    };
    const stale = {
      ...request,
      card: { ...request.card, key: randomUUID(), expectedEligible: 1 },
    };
    await owner("campaign", stale, 409);
    assert.equal(
      (await owner("state?view=Settings/WhatsApp")).campaigns.length,
      0,
    );
    const [queued, duplicate] = await Promise.all([
      owner("campaign", request),
      owner("campaign", request),
    ]);
    assert.deepEqual(queued, duplicate);
    await owner("campaign", { ...request, name: "Not the same request" }, 409);
    let marketing = await owner("state?view=Settings/WhatsApp");
    assert.equal(marketing.campaigns[0].card_image, image);
    assert.equal(marketing.campaigns[0].audience, 2);
    assert.equal(marketing.campaigns[0].offer_code, "HAPPY24");
    assert.deepEqual(
      marketing.messages.map((x) => x.party).sort(),
      people
        .slice(0, 2)
        .map((x) => x.id)
        .sort(),
    );
    assert.equal(
      (await owner("state?branch=" + branch2 + "&view=Settings/WhatsApp"))
        .campaigns.length,
      0,
    );

    let unconfiguredCalls = 0;
    await dispatch(env, async () => {
      unconfiguredCalls += 1;
      throw Error("Must remain queued");
    });
    assert.equal(unconfiguredCalls, 0);
    await owner("master/contact", {
      ...contacts[1],
      id: people[1].id,
      kind: "customer",
      consent: false,
    });
    const outgoing = [];
    await dispatch(
      { ...env, META_CARD_TEMPLATE_ONAM: "fixture_onam_approved_name" },
      async (url, init) => {
        if (url.endsWith("/media")) {
          outgoing.push({
            content: Buffer.from(await init.body.get("file").arrayBuffer()),
            mime: init.body.get("type"),
          });
          return Response.json({ id: "synthetic-media" });
        }
        outgoing.push(JSON.parse(init.body));
        return Response.json({
          messages: [{ id: "stitch-card-provider-message" }],
        });
      },
    );
    assert.deepEqual(outgoing, [
      { content: png, mime: "image/png" },
      {
        messaging_product: "whatsapp",
        to: "10000000001",
        type: "template",
        template: {
          name: "fixture_onam_approved_name",
          language: { code: "en_US" },
          components: [
            {
              type: "header",
              parameters: [{ type: "image", image: { id: "synthetic-media" } }],
            },
            {
              type: "body",
              parameters: [
                { type: "text", text: "Signed up" },
                { type: "text", text: "Visit us during Onam" },
              ],
            },
          ],
        },
      },
    ]);
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: env.META_PHONE },
                statuses: [
                  { id: "stitch-card-provider-message", status: "read" },
                ],
              },
            },
          ],
        },
      ],
    };
    const sig = createHmac("sha256", env.META_SECRET)
      .update(JSON.stringify(payload))
      .digest("hex");
    await owner("meta", payload, 200, {
      "x-hub-signature-256": "sha256=" + sig,
    });
    marketing = await owner("state?view=Settings/WhatsApp");
    assert.deepEqual(marketing.messages.map((x) => x.state).sort(), [
      "opted-out",
      "read",
    ]);
    assert.equal(marketing.campaigns[0].delivered, 1);
    assert.equal(marketing.campaigns[0].reads, 1);

    await owner("master/product", product);
    const item = (await owner("state")).products[0].id;
    await owner("doc", {
      kind: "opening",
      branch,
      key: randomUUID(),
      lines: [{ variant: item, qty: 3 }],
    });
    const saleRequest = {
      branch,
      kind: "sale",
      key: randomUUID(),
      offerCode: "happy24",
      lines: [{ variant: item, qty: 1 }],
      payments: [{ method: "cash", amount: 39900 }],
    };
    await owner(
      "doc",
      { ...saleRequest, branch: branch2, key: randomUUID() },
      400,
    );
    await other("doc", saleRequest, 403);
    const sale = await cashier("doc", saleRequest);
    assert.deepEqual(await cashier("doc", saleRequest), sale);
    assert.equal((await owner("invoice/" + sale.id)).total, 39900);
    const report = (b) =>
      "campaign-redemptions?branch=" + b + "&from=" + today + "&to=" + today;
    assert.deepEqual(await owner(report(branch)), [
      {
        campaign: queued.id,
        name: "Festival card",
        code: "HAPPY24",
        redemptions: 1,
        sales_paise: 39900,
      },
    ]);
    assert.deepEqual(await owner(report(branch2)), []);
    await cashier(report(branch), undefined, 403);
    await other(report(branch), undefined, 403);
  } finally {
    sqlite.close();
  }
});

test("browser preview queues exactly the generated PNG and checkout displays the offer code", async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    async function call(route, body) {
      const r = await ctx.request.fetch(local + "/api/" + route, {
        method: body ? "POST" : "GET",
        data: body,
      });
      assert.ok(r.ok(), await r.text());
      return r.json();
    }
    await call("register", credentials());
    for (const [name, consent] of [
      ["Interested", true],
      ["Declined", false],
    ])
      await call("master/contact", {
        name,
        kind: "customer",
        phone: "10000000001",
        groupname: "Diwali shoppers",
        consent,
      });
    const shop = await call("state");
    const image = await ctx.request.post(local + "/api/file", { data: png });
    assert.ok(image.ok(), await image.text());
    await call("master/shop", { ...shop.shop, logo: (await image.json()).id });
    await call("master/product", product);
    const s = await call("state");
    await call("doc", {
      branch: s.branch,
      kind: "opening",
      key: randomUUID(),
      lines: [{ variant: s.products[0].id, qty: 3 }],
    });

    await page.goto(local);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "WhatsApp", exact: true }).click();
    await page.getByLabel("Campaign format").selectOption("card");
    await page.getByLabel("Campaign name", { exact: true }).fill("Diwali card");
    const design = page.getByLabel("Card template");
    await expect(design.locator("option")).toHaveText([
      "Onam",
      "Eid",
      "Christmas",
      "Diwali",
      "Birthday",
    ]);
    await page
      .getByLabel("Customer group", { exact: true })
      .selectOption("Diwali shoppers");
    await page
      .getByLabel("Offer line", { exact: true })
      .fill("New arrivals at the counter");
    await page
      .getByLabel("Offer code (optional)", { exact: true })
      .fill("light");
    await expect(page.getByRole("button", { name: "Queue card" })).toHaveCount(
      0,
    );
    const hashes = new Set();
    for (const label of ["Onam", "Eid", "Christmas", "Birthday", "Diwali"]) {
      await design.selectOption({ label });
      await page.getByRole("button", { name: "Preview card" }).click();
      await expect(page.getByText(/1 eligible contact/)).toBeVisible();
      const rendered = page.getByRole("img", {
        name: label + " greeting card preview",
      });
      await expect(rendered).toBeVisible();
      const digest = await rendered.evaluate(async (el) => {
        await el.decode();
        const c = document.createElement("canvas");
        c.width = el.naturalWidth;
        c.height = el.naturalHeight;
        const g = c.getContext("2d");
        g.drawImage(el, 0, 0);
        const pixels = g.getImageData(0, 0, c.width, c.height).data;
        let nonblank = false;
        for (let i = 4; i < pixels.length; i += 4) {
          if (
            pixels[i] !== pixels[0] ||
            pixels[i + 1] !== pixels[1] ||
            pixels[i + 2] !== pixels[2]
          ) {
            nonblank = true;
            break;
          }
        }
        const response = await fetch(el.src);
        if (
          response.headers.get("Content-Type") !== "image/png" ||
          !nonblank ||
          c.width !== 864 ||
          c.height !== 768
        )
          throw Error("Expected a rendered 864x768 PNG");
        return [
          ...new Uint8Array(
            await crypto.subtle.digest("SHA-256", await response.arrayBuffer()),
          ),
        ].join(",");
      });
      hashes.add(digest);
    }
    assert.equal(hashes.size, 5);
    const preview = page.getByRole("img", {
      name: "Diwali greeting card preview",
    });
    const bytes = await preview.evaluate(async (el) =>
      Array.from(new Uint8Array(await (await fetch(el.src)).arrayBuffer())),
    );
    await page.getByRole("button", { name: "Queue card" }).click();
    await expect(page.getByRole("row", { name: /Diwali card/ })).toContainText(
      "LIGHT",
    );
    const href = await page
      .getByRole("link", { name: "Greeting card", exact: true })
      .getAttribute("href");
    const stored = await ctx.request.get(local + href);
    assert.ok(stored.ok());
    assert.deepEqual(Buffer.from(bytes), await stored.body());

    await page.getByRole("button", { name: "Billing", exact: true }).click();
    await page.getByLabel("Select item", { exact: true }).fill("Offer shirt");
    await page.getByLabel("Select item", { exact: true }).press("Enter");
    await page
      .getByLabel("Offer code (optional)", { exact: true })
      .fill("light");
    await expect(page.getByText(/does not change the total/)).toBeVisible();
    await page
      .getByRole("button", { name: "Complete sale", exact: true })
      .click();
    await expect(page.getByText(/^Invoice SB-/)).toBeVisible();
    await page.getByRole("button", { name: "Reports", exact: true }).click();
    await expect(
      page.getByRole("row", { name: /Diwali card LIGHT 1/ }),
    ).toBeVisible();
  } finally {
    await browser.close();
  }
});
