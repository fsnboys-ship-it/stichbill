import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
const base = process.env.STICH_TEST_URL ?? "http://127.0.0.1:8787";
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname))
  throw Error("Tests require local Workers runtime");
function client() {
  let cookie = "";
  return async (path, body, expected = 200) => {
    const r = await fetch(base + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: { cookie, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.headers.get("set-cookie"))
      cookie = r.headers.get("set-cookie").split(";")[0];
    const d = await r.json();
    assert.equal(
      r.status,
      expected,
      path + " " + JSON.stringify(d).slice(0, 260),
    );
    return d;
  };
}
const creds = () => ({
  name: "Local owner",
  business: "Sample Apparel",
  shop: "Test Outfitters",
  branch: "City",
  email: randomUUID() + "@example.test",
  password: randomUUID(),
});
test("local retailer workflow, stock, ledger, invoice, privacy and reporting", async (t) => {
  const owner = client(),
    other = client(),
    cashier = client();
  const account = creds();
  await owner("register", account);
  await other("register", creds());
  let s = await owner("state");
  const b = s.branch;
  await owner("master/shop", {
    ...s.shop,
    mode: "Regular",
    gstin: "32ABCDE1234F1Z5",
    prefix: "TEST",
  });
  const b2 = (
    await owner("master/branch", { name: "Warehouse", shop: s.shop.id })
  ).id;
  const staff = creds();
  await owner("master/staff", {
    ...staff,
    role: "cashier",
    branches: [b],
    active: true,
  });
  await cashier("login", staff);
  await cashier("state?branch=" + b2, undefined, 403);
  await owner("master/product", {
    name: "Linen shirt",
    category: "Shirts",
    department: "Men",
    brand: "Sample",
    hsn: "6205",
    variants: ["M", "L"].map((size) => ({
      sku: "L-" + size,
      size,
      colour: "Sand",
      cost: 40000,
      mrp: 110000,
      price: 100000,
      rate: 500,
      inclusive: false,
    })),
  });
  const supplier = (
      await owner("master/contact", { name: "Sample Mills", kind: "supplier" })
    ).id,
    customer = (
      await owner("master/contact", {
        name: "Sample Buyer",
        kind: "customer",
        phone: "10000000000",
        email: "buyer@example.test",
        consent: true,
      })
    ).id;
  s = await owner("state");
  assert.equal(
    s.contacts.find((c) => c.id === customer).email,
    "buyer@example.test",
  );
  const v = s.products[0].id,
    doc = (kind, params) => ({ key: randomUUID(), kind, branch: b, ...params }),
    line = (qty) => [{ variant: v, qty }],
    payment = (amount) => [{ method: "cash", amount }];
  const order = await owner(
    "doc",
    doc("order", { party: supplier, lines: line(10) }),
  );
  const recv = await owner(
    "doc",
    doc("receive", { original: order.id, party: supplier, lines: line(6) }),
  );
  await owner(
    "doc",
    doc("receive", { original: order.id, party: supplier, lines: line(4) }),
  );
  await owner(
    "doc",
    doc("receive", { original: order.id, party: supplier, lines: line(1) }),
    400,
  );
  const saleRequest = doc("sale", {
    party: customer,
    seller: s.user.id,
    lines: line(2),
    payments: payment(100000),
  });
  const sale = await cashier("doc", saleRequest);
  assert.deepEqual(await cashier("doc", saleRequest), sale);
  await cashier("doc", { ...saleRequest, discount: 100 }, 409);
  let d = await owner("invoice/" + sale.id);
  assert.equal(d.data.salesperson.name, s.user.name);
  assert.equal(d.total, 210000);
  assert.equal(d.cgst, 5000);
  assert.equal(d.sgst, 5000);
  assert.equal(d.credit, 110000);
  assert.notEqual(sale.number, recv.number);
  const links = await owner("invoice/" + sale.id + "/share", {});
  assert.equal(new URL(links.whatsapp).hostname, "wa.me");
  assert.match(decodeURIComponent(links.whatsapp), new RegExp(sale.number));
  for (const format of ["a4", "thermal", "pdf"]) {
    const r = await fetch(links.url + "?format=" + format);
    assert.equal(r.status, 200);
    if (format === "pdf")
      assert.equal(
        (await PDFDocument.load(await r.arrayBuffer())).getPageCount(),
        1,
      );
    else assert.match(await r.text(), /Print invoice/);
  }
  await cashier(
    "doc",
    doc("customer-payment", { party: customer, payments: payment(5000) }),
  );
  const back = await owner(
    "doc",
    doc("return", { original: sale.id, lines: line(1), payments: [] }),
  );
  d = await owner("invoice/" + back.id);
  assert.equal(d.total, -105000);
  assert.equal(d.credit, -105000);
  s = await owner("state");
  assert.equal(s.products.find((p) => p.id === v).stock, 9);
  assert.equal(s.contacts.find((p) => p.id === customer).balance, 0);
  assert.equal((await owner("reports?branch=" + b))[0].units, 1);
  await other("invoice/" + sale.id, undefined, 404);
  await other("state?branch=" + b, undefined, 403);
  await other("doc", saleRequest, 403);
  await cashier("master/branch", { shop: s.shop.id, name: "forbidden" }, 403);
  const wrong = doc("sale", { lines: line(50), payments: payment(5250000) });
  await owner("doc", wrong, 409);
  assert.equal(
    (await owner("state")).docs.some((x) => x.total === 5250000),
    false,
  );
  await owner("doc", doc("transfer", { destination: b2, lines: line(2) }));
  assert.equal(
    (await owner("state?branch=" + b2)).products.find((p) => p.id === v).stock,
    2,
  );
  const exchange = {
    back: doc("return", {
      original: sale.id,
      lines: line(1),
      payments: payment(105000),
    }),
    out: doc("sale", {
      party: customer,
      lines: line(1),
      payments: payment(105000),
    }),
  };
  const pair = await owner("exchange", exchange);
  assert.deepEqual(await owner("exchange", exchange), pair);
  await owner(
    "doc",
    doc("supplier-payment", { party: supplier, payments: payment(10000) }),
  );
  await owner(
    "doc",
    doc("purchase-return", { original: recv.id, lines: line(1), payments: [] }),
  );
  await owner("campaign", {
    name: "Local sample",
    segment: "purchase",
    template: "sample_offer",
    minimum: 1,
  });
  assert.equal((await owner("state")).messages[0].state, "queued");
});
test("competing cashiers, changed prices and branch-scoped metrics", async () => {
  const c = client();
  await c("register", creds());
  let s = await c("state");
  await c("master/product", {
    name: "Cotton dress",
    category: "Dresses",
    department: "Women",
    variants: [
      {
        sku: "D-S",
        size: "S",
        colour: "Blue",
        mrp: 30000,
        price: 30000,
        cost: 15000,
        rate: 0,
        inclusive: true,
      },
    ],
  });
  s = await c("state");
  const v = s.products[0],
    req = {
      kind: "sale",
      branch: s.branch,
      lines: [{ variant: v.id, qty: 1 }],
      payments: [{ method: "card", amount: 30000 }],
    };
  await c("doc", {
    kind: "opening",
    key: crypto.randomUUID(),
    branch: s.branch,
    lines: req.lines,
  });
  await c(
    "doc",
    { ...req, expectedTotal: 25000, key: crypto.randomUUID() },
    409,
  );
  const responses = await Promise.allSettled(
    [1, 2].map(() => c("doc", { ...req, key: crypto.randomUUID() })),
  );
  assert.equal(responses.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal((await c("state")).products[0].stock, 0);
  const report = await c("branches-report");
  assert.equal(report[0].sales, 30000);
  await c("master/variant", {
    ...v,
    price: 40000,
    inclusive: true,
    barcode: "",
    low: 2,
  });
  const updated = await c("state");
  assert.equal(updated.products[0].price, 40000);
  const invoice = await c(
    "invoice/" + updated.docs.find((d) => d.kind === "sale").id,
  );
  assert.equal(invoice.data.items[0].price, 30000);
});

test("demo stock can be imported again after a test sale", async () => {
  const { addDemoData } = await import("../scripts/add-demo-data.mjs");
  const shop = client();
  await shop("register", creds());
  const { branch } = await shop("state");
  const items = await addDemoData(shop, branch);
  assert.equal(items.length, 6);
  assert.ok(items.every((item) => item.stock === 5));
  await shop("doc", {
    key: randomUUID(),
    kind: "sale",
    branch,
    lines: [{ variant: items[0].id, qty: 1 }],
    payments: [{ method: "cash", amount: items[0].price }],
  });
  const again = await addDemoData(shop, branch);
  assert.equal(
    again.reduce((n, p) => n + p.stock, 0),
    29,
  );
  const final = await shop("state");
  assert.equal(final.contacts.length, 3);
  assert.equal(final.docs.filter((d) => d.kind === "opening").length, 1);
});
