import test from "node:test";
import assert from "node:assert/strict";
import { businessDay, dateBoundary } from "../shared/business-date.ts";
const base = process.env.STICH_TEST_URL;
if (!base || !["127.0.0.1", "localhost"].includes(new URL(base).hostname))
  throw Error("Use isolated local Worker");
const key = () => crypto.randomUUID();
function client() {
  let cookie = "";
  return async (path, body, status = 200) => {
    const r = await fetch(base + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: { cookie, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const d = await r.json();
    assert.equal(
      r.status,
      status,
      path + " " + JSON.stringify(d).slice(0, 200),
    );
    if (r.headers.get("set-cookie"))
      cookie = r.headers.get("set-cookie").split(";")[0];
    return d;
  };
}
const account = () => ({
  name: "Fixture",
  shop: "Shop",
  branch: "Central",
  business: "Test fabrics",
  email: key() + "@example.test",
  password: key(),
});
test("India business dates respect midnight and month boundaries", () => {
  assert.equal(businessDay("2026-11-30T18:29:59.999Z"), "2026-11-30");
  assert.equal(businessDay("2026-11-30T18:30:00.000Z"), "2026-12-01");
  assert.equal(dateBoundary("2026-12-01"), "2026-11-30T18:30:00.000Z");
  assert.equal(dateBoundary("2026-12-01", true), "2026-12-01T18:30:00.000Z");
});
test("fractional receipts, average cost, historical COGS, approval, credit and cash close", async () => {
  const api = client(),
    other = client(),
    cashier = client(),
    staff = client();
  await api("register", account());
  await other("register", account());
  const s = await api("state"),
    branch = s.branch,
    second = (await api("master/branch", { shop: s.shop.id, name: "East" })).id;
  const employees = [account(), account()];
  for (const [i, person] of employees.entries())
    await api("master/staff", {
      ...person,
      role: i ? "staff" : "cashier",
      branches: [branch],
    });
  await cashier("login", employees[0]);
  await staff("login", employees[1]);
  assert.equal((await staff("state")).user.role, "staff");
  await staff("reports?branch=" + branch, null, 403);
  await cashier("state?branch=" + second, null, 403);
  await api("master/product", {
    name: "Linen",
    description: "Plain",
    category: "Fabric",
    department: "Unisex",
    unit: "metre",
    scale: 100,
    variants: [
      {
        size: "roll",
        colour: "sand",
        sku: "FLAX",
        mrp: 10000,
        price: 10000,
        cost: 1000,
        rate: 0,
        inclusive: true,
      },
    ],
  });
  const variant = (await api("state")).products[0].id;
  const supplier = (
      await api("master/contact", { name: "Mill", kind: "supplier" })
    ).id,
    buyer = (
      await api("master/contact", {
        name: "Buyer",
        kind: "customer",
        credit_limit: 100000,
      })
    ).id;
  const line = (qty) => [{ variant, qty }],
    doc = (kind, more) => ({ branch, kind, key: key(), ...more });
  const draft = await api("purchase-drafts", {
    branch,
    supplier,
    reference: "M-1",
    lines: [{ variant, qty: 2.5, cost: 2000 }],
  });
  const route = "purchase-drafts/" + draft.id + "/validate";
  const receipts = await Promise.all([api(route, {}), api(route, {})]);
  assert.equal(receipts[0].id, receipts[1].id);
  const history = await api(
    "list/purchases?branch=" + branch + "&status=Received",
  );
  assert.deepEqual(
    history.items.map((d) => d.id),
    [receipts[0].id],
  );
  await other("list/purchases?branch=" + branch, null, 403);
  await api(
    "doc",
    doc("receive", {
      party: supplier,
      lines: [{ variant, qty: 2.5, cost: 4000 }],
    }),
  );
  let state = await api("state");
  assert.equal(state.products[0].stock, 5);
  assert.equal(state.products[0].stock_value, 15000);
  await api("doc", doc("transfer", { destination: second, lines: line(0.5) }));
  assert.equal(
    (await api("state?branch=" + second)).products[0].stock_value,
    1500,
  );
  const sale = doc("sale", {
    party: buyer,
    lines: line(1.5),
    discount: 1000,
    payments: [
      { method: "cash", amount: 4000 },
      { method: "UPI", amount: 10000 },
    ],
  });
  await cashier("doc", sale, 409);
  await other("discounts?branch=" + branch, null, 403);
  await api("discounts/" + sale.key, { branch, decision: "approve" });
  const receipt = await cashier("doc", sale);
  assert.equal(
    (await cashier("invoice/" + receipt.id)).data.items[0].cost,
    undefined,
  );
  assert.equal((await cashier("state")).products[0].stock_value, undefined);
  state = await api("state");
  assert.equal(state.products[0].stock, 3);
  assert.equal(state.products[0].stock_value, 9000);
  assert.equal((await api("reports?branch=" + branch))[0].cost, 4500);
  const returned = await api(
    "doc",
    doc("return", {
      party: buyer,
      original: receipt.id,
      lines: line(0.75),
      walletAmount: 7000,
    }),
  );
  assert.ok(returned.id);
  assert.equal(
    (await api("state")).contacts.find((c) => c.id === buyer).wallet_balance,
    7000,
  );
  const redeem = doc("sale", {
    party: buyer,
    lines: line(0.5),
    walletAmount: 5000,
  });
  await api("doc", redeem);
  await api("doc", redeem);
  assert.equal(
    (await api("state")).contacts.find((c) => c.id === buyer).wallet_balance,
    2000,
  );
  const onCredit = await api(
    "doc",
    doc("sale", { party: buyer, lines: line(0.5) }),
  );
  assert.ok(onCredit.id);
  const collection = await api(
    "doc",
    doc("customer-payment", {
      party: buyer,
      payments: [{ method: "cash", amount: 2000 }],
    }),
  );
  await api("payment-reversal/" + collection.id, { reason: "Correction" });
  const expense = {
    branch,
    key: key(),
    kind: "expense",
    category: "Water",
    amount: 1000,
    method: "cash",
    paid_on: businessDay(),
  };
  const [a, b] = await Promise.all([
    api("outgoings", expense),
    api("outgoings", expense),
  ]);
  assert.equal(a.id, b.id);
  await api("outgoings/" + a.id + "/edit", {
    ...expense,
    amount: 1200,
    revision: 1,
  });
  await api("outgoings/" + a.id + "/void", {});
  const salary = {
    ...expense,
    kind: "payroll",
    staff: s.user.id,
    period: businessDay().slice(0, 7),
    category: "Salary",
    key: key(),
  };
  await api("outgoings", salary);
  await api("outgoings", { ...salary, key: key() }, 409);
  const sum = await api("business-totals");
  const result = sum.find((r) => r.id === branch);
  assert.equal(result.expenses, 1000);
  assert.equal(result.cost, 5250);
  assert.equal(result.revenue, 17000);
  assert.equal(result.revenue - result.cost - result.expenses, 10750);
  const url = "till?branch=" + branch + "&day=" + businessDay();
  let till = await api(url);
  assert.equal(till.movement, 3000);
  await api(url, { opening: 10000, expected: 13000, counted: 12900 });
  assert.equal((await api(url)).closed.counted, 12900);
  const product = (await api("state")).products[0];
  await api("master/variant", {
    ...product,
    inclusive: !!product.inclusive,
    price: 20000,
    cost: 9999,
    active: false,
  });
  await api("doc", doc("sale", { party: buyer, lines: line(1) }), 409);
  assert.equal((await api("reports?branch=" + branch))[0].cost, 5250);
  await cashier("logout", {});
  await cashier("state", null, 401);
});

test("upgrade preserves legacy invoice, opening stock and sale cost", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { readFile, readdir } = await import("node:fs/promises");
  const db = new DatabaseSync(":memory:");
  try {
    const files = (await readdir("migrations"))
      .filter((n) => n.endsWith(".sql"))
      .sort();
    for (const f of files.filter((f) => f < "0012"))
      db.exec(await readFile("migrations/" + f, "utf8"));
    db.exec(`insert into tenants(id,name,expires) values('t','Legacy',9999999999);
      insert into users values('u','t','legacy@example.test','Owner','owner','salt','hash',1);
      insert into shops(t,id,name,address,state,mode,gstin,prefix) values('t','s','Shop','','','Unregistered','','SB');
      insert into branches values('t','b','s','Branch');
      insert into products values('t','p','Shirt','Shirts','Brand','Men','','');
      insert into variants values('t','v','p','SKU',NULL,'M','Blue',50000,12000,40000,0,0,2);
      insert into stock values('t','b','v',4);
      insert into docs(t,id,branch,kind,seq,number,actor,idem,fingerprint,total,base,cgst,sgst,igst,data) values('t','d','b','sale',1,'SB-1','u','k','f',40000,40000,0,0,0,'{"items":[]}');
      insert into lines values('t','d','v',1,0,40000,9000);`);
    for (const f of files.filter((f) => f >= "0012"))
      db.exec(await readFile("migrations/" + f, "utf8"));
    assert.equal(db.prepare("select qty from stock").get().qty, 4);
    assert.equal(
      db.prepare("select value from stock_values").get().value,
      48000,
    );
    assert.equal(
      db.prepare("select extended_cost from line_values").get().extended_cost,
      9000,
    );
    assert.equal(db.prepare("select number from docs").get().number, "SB-1");
    assert.deepEqual(db.prepare("pragma foreign_key_check").all(), []);
  } finally {
    db.close();
  }
});
