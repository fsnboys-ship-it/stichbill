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
    invoice_date: "2026-11-30",
    lines: [{ variant, qty: 2.5, cost: 2000 }],
  });
  assert.equal(
    (await api("purchase-drafts?branch=" + branch))[0].invoice_date,
    "2026-11-30",
  );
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
  const request = await api(
    "transfers",
    doc("transfer", { destination: second, lines: line(0.5) }),
  );
  assert.equal((await api("state")).products[0].stock, 5);
  assert.equal((await api("transfers?branch=" + second))[0].id, request.id);
  await cashier("transfers/" + request.id, {}, 403);
  const accepted = await Promise.all([
    api("transfers/" + request.id, {}),
    api("transfers/" + request.id, {}),
  ]);
  assert.equal(accepted[0].id, accepted[1].id);
  assert.equal((await api("transfers?branch=" + second)).length, 0);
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
  await api("outgoings/" + a.id + "/void", { reason: "Duplicate entry" });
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
  const drawer = await cashier(url);
  assert.equal(drawer.movement, 4000);
  assert.equal(drawer.expenses, 0);
  await cashier(url, { opening: 0, expected: 4000, counted: 4000 });
  assert.equal((await api(url)).closed, null);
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

test("supplier charges reconcile to inventory and reversals, and imported archived variants retain their status", async () => {
  const api = client();
  await api("register", account());
  const { branch } = await api("state");
  const variant = (sku, active = true) => ({
    sku,
    active,
    size: "M",
    colour: "Blue",
    price: 900,
    cost: 150,
    mrp: 900,
    rate: 0,
    inclusive: true,
  });
  await api("master/product", {
    name: "Shirts",
    category: "Clothes",
    department: "Men",
    variants: [variant("B"), variant("G"), variant("OLD", false)],
  });
  const items = (await api("state")).products;
  assert.equal(items.find((p) => p.sku === "OLD").active, 0);
  const supplier = (
    await api("master/contact", { name: "Vendor", kind: "supplier" })
  ).id;
  const buyer = (
    await api("master/contact", {
      name: "Buyer",
      kind: "customer",
      notes: "Prefers blue",
    })
  ).id;
  assert.equal(
    (await api("state")).contacts.find((c) => c.id === buyer).notes,
    "Prefers blue",
  );
  const lines = ["B", "G"].map((sku, i) => ({
    variant: items.find((p) => p.sku === sku).id,
    qty: 1,
    cost: 100 * (i + 1),
  }));
  const draftPayload = {
    creationKey: key(),
    branch,
    supplier,
    lines,
    reference: "TEST-FREIGHT",
    additional_cost: 50,
  };
  const [draft, replay] = await Promise.all([
    api("purchase-drafts", draftPayload),
    api("purchase-drafts", draftPayload),
  ]);
  assert.deepEqual(replay, draft);
  await api("purchase-drafts", { ...draftPayload, additional_cost: 51 }, 409);
  const receipt = await api("purchase-drafts/" + draft.id + "/validate", {});
  const state = await api("state");
  assert.deepEqual(
    ["B", "G"].map(
      (sku) => state.products.find((p) => p.sku === sku).stock_value,
    ),
    [117, 233],
  );
  assert.equal(state.contacts.find((c) => c.id === supplier).balance, 350);
  await api("doc", {
    key: key(),
    branch,
    kind: "purchase-return",
    original: receipt.id,
    lines,
    note: "Invoice correction",
  });
  const corrected = await api("state");
  assert.equal(corrected.contacts.find((c) => c.id === supplier).balance, 0);
  assert.ok(
    corrected.products.every((p) => p.stock === 0 && p.stock_value === 0),
  );
  const list = "outgoings?kind=expense&branch=" + branch;
  assert.deepEqual(await api(list), []);
  const separate = await api("purchase-drafts", {
    ...draftPayload,
    creationKey: key(),
    reference: "FEE-ONLY",
    terms: { tax: "catalogue", paid: 25, method: "cash", expenseCharge: true },
  });
  const saved = await api("purchase-drafts?branch=" + branch);
  assert.equal(
    saved.find((d) => d.id === separate.id).terms.expenseCharge,
    true,
  );
  assert.deepEqual(await api(list), []);
  const validate = "purchase-drafts/" + separate.id + "/validate";
  const review = {
    revision: separate.revision,
    expectedTotal: 350,
    expectedTax: 0,
  };
  const posted = await api(validate, review);
  assert.equal((await api(validate, review)).id, posted.id);
  const received = await api("state");
  assert.equal(received.contacts.find((c) => c.id === supplier).balance, 325);
  assert.equal((await api("till?branch=" + branch)).movement, -25);
  const totals = (await api("business-totals")).find(
    (row) => row.id === branch,
  );
  assert.equal(totals.stock_value, 300);
  assert.equal(totals.expenses, 50);
  const fees = await api(list);
  assert.equal(fees.length, 1);
  assert.equal(fees[0].amount, 50);
  const page = await api(
    "spending-page?kind=expense&branch=" +
      branch +
      "&category=Purchase%20charges",
  );
  assert.equal(page.monthly, 50);
  assert.equal(page.breakdown[0].amount, 50);
  await api("outgoings/" + fees[0].id + "/void", { reason: "Duplicate" }, 404);
  await api("doc", {
    key: key(),
    branch,
    kind: "purchase-return",
    original: posted.id,
    lines,
    note: "Goods only",
  });
  assert.equal(
    (await api("state")).contacts.find((c) => c.id === supplier).balance,
    25,
  );
  assert.equal((await api(list))[0].amount, 50);
});

test("different branch managers request and accept and an unassigned cashier cannot cancel invoices", async () => {
  const owner = client(),
    sender = client(),
    receiver = client(),
    cashier = client();
  await owner("register", account());
  const s = await owner("state"),
    source = s.branch,
    dest = (
      await owner("master/branch", { shop: s.shop.id, name: "Destination" })
    ).id;
  for (const [login, role, b] of [
    [sender, "manager", source],
    [receiver, "manager", dest],
    [cashier, "cashier", dest],
  ]) {
    const employee = account();
    await owner("master/staff", { ...employee, role, branches: [b] });
    await login("login", employee);
  }
  await owner("master/product", {
    name: "Test",
    category: "Test",
    department: "Men",
    variants: ["M", "L"].map((size) => ({
      sku: "T-" + size,
      size,
      colour: "Blue",
      price: 10000,
      mrp: 10000,
      cost: 2000,
      rate: 0,
      inclusive: true,
    })),
  });
  const variants = (await owner("state")).products,
    lines = variants.map((v) => ({ variant: v.id, qty: 2 }));
  await owner("doc", { kind: "opening", branch: source, key: key(), lines });
  assert.ok(
    (await sender("transfer-destinations?branch=" + source)).some(
      (b) => b.id === dest,
    ),
  );
  const transfer = await sender("transfers", {
    branch: source,
    destination: dest,
    key: key(),
    lines,
  });
  await sender("transfers/" + transfer.id, {}, 403);
  await receiver("transfers/" + transfer.id, {});
  const sale = {
    branch: dest,
    key: key(),
    kind: "sale",
    lines: variants.map((v) => ({ variant: v.id, qty: 1 })),
    payments: [{ method: "card", amount: 20000 }],
  };
  const bill = await cashier("doc", sale);
  const cancel = {
    ...sale,
    kind: "cancel",
    original: bill.id,
    key: key(),
    note: "Wrong items",
  };
  await cashier("doc", cancel, 403);
  const creditNote = await receiver("doc", cancel);
  assert.equal((await receiver("doc", cancel)).id, creditNote.id);
  assert.equal((await receiver("invoice/" + creditNote.id)).total, -20000);
  const result = await receiver("state?branch=" + dest);
  assert.ok(
    result.products.every((p) => p.stock === 2 && p.stock_value === 4000),
  );
  await receiver("doc", { ...cancel, key: key() }, 400);
  assert.ok(
    (await owner("audit")).some(
      (a) => a.action === "cancel" && a.entity === creditNote.id,
    ),
  );
});

test("purchase review posts tax, stock and part payment together once, with legacy draft support", async () => {
  const api = client();
  await api("register", account());
  await api("master/product", {
    name: "Shirt",
    category: "Shirts",
    department: "Men",
    variants: [
      {
        sku: "RED-M",
        size: "M",
        colour: "Red",
        price: 50000,
        mrp: 50000,
        cost: 21000,
        rate: 1800,
        inclusive: false,
      },
    ],
  });
  const state = await api("state"),
    branch = state.branch,
    supplier = key();
  const lines = [{ variant: state.products[0].id, qty: 2, cost: 21000 }];
  const payload = {
    creationKey: key(),
    branch,
    supplier,
    lines,
    newSupplier: {
      name: "South Textiles",
      email: "sales@example.test",
      location: "Park Road",
    },
    reference: "TEST-01",
    interstate: true,
    terms: {
      paid: 15000,
      full: false,
      method: "bank",
      tax: { rate: 500, inclusive: true },
    },
  };
  const draft = await api("purchase-drafts", payload);
  assert.deepEqual(await api("purchase-drafts", payload), draft);
  await api(
    "purchase-drafts",
    { ...payload, creationKey: key(), supplier: key() },
    409,
  );
  const [stored] = await api("purchase-drafts?branch=" + branch);
  assert.deepEqual(stored.terms, payload.terms);
  const path = "purchase-drafts/" + draft.id + "/validate";
  const review = { revision: 1, expectedTotal: 42000, expectedTax: 2000 };
  await api(path, {}, 409);
  await api(path, { ...review, revision: 2 }, 409);
  await api(path, { ...review, expectedTax: 0 }, 409);
  await api(path, { ...review, expectedTotal: 44000 }, 409);
  const before = await api("state");
  assert.equal(before.contacts.length, 1);
  assert.equal(before.contacts[0].balance, 0);
  assert.equal(before.products[0].stock, 0);
  assert.equal(before.payments.length, 0);
  const receipt = await api(path, review);
  assert.equal((await api(path, review)).id, receipt.id);
  const result = await api("state");
  assert.equal(result.contacts[0].balance, 27000);
  assert.equal(result.payments.length, 1);
  assert.equal(result.products[0].stock, 2);
  const invoice = await api("invoice/" + receipt.id);
  assert.equal(invoice.igst, 2000);
  assert.equal(invoice.base, 40000);
  assert.equal(invoice.payments[0].amount, 15000);
  assert.equal(invoice.payments[0].method, "bank");
  await api("doc", {
    key: key(),
    kind: "supplier-payment",
    branch,
    party: supplier,
    payments: [{ method: "UPI", amount: 27000 }],
  });
  assert.equal((await api("state")).contacts[0].balance, 0);
  const legacy = await api("purchase-drafts", { branch, lines, supplier });
  await api("purchase-drafts/" + legacy.id + "/validate", {});
  assert.equal((await api("state")).products[0].stock, 4);
});
