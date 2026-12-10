import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { chromium, expect } from "@playwright/test";

const base = process.env.STICH_TEST_URL ?? "http://127.0.0.1:8787";
if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname))
  throw Error("Tests require a local Worker");

function client() {
  let cookie = "";
  const request = async (path, body, expected = 200) => {
    const r = await fetch(base + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: { cookie, "content-type": "application/json" },
      body: body && JSON.stringify(body),
    });
    const header = r.headers.get("set-cookie");
    if (header) cookie = header.split(";")[0];
    const d = await r.json();
    assert.equal(
      r.status,
      expected,
      path + " " + JSON.stringify(d).slice(0, 260),
    );
    return d;
  };
  request.browserCookie = () => cookie.slice("session=".length);
  return request;
}

const creds = (name = "Measurements owner") => ({
  name,
  business: "Measurement Fixture",
  shop: "Local Fixture",
  branch: "Main",
  email: randomUUID() + "@example.test",
  password: randomUUID(),
});
const shirt = {
  chest: 88.5,
  waist: 78,
  hip: 91,
  shoulder: 42,
  sleeve: 58,
  shirt_length: 70,
  neck: 37,
};
const trousers = {
  waist: 81,
  hip: 95,
  inseam: 77.5,
  trouser_length: 102,
  thigh: 57,
  bottom: 20,
};
function query(branch, customer) {
  return new URLSearchParams({ branch, customer }).toString();
}

test("measurement snapshots preserve dated staff history, enforce scope, and copy atomically to orders", async () => {
  const owner = client(),
    outsider = client(),
    cashier = client(),
    manager = client();
  await owner("register", creds());
  await outsider("register", creds("Unrelated owner"));
  const state = await owner("state");
  const otherState = await outsider("state");
  const branch = state.branch;
  const otherBranch = (
    await owner("master/branch", { name: "Warehouse", shop: state.shop.id })
  ).id;
  const cashierCreds = creds("Local cashier");
  const managerCreds = creds("Local manager");
  for (const [auth, info, role] of [
    [cashier, cashierCreds, "cashier"],
    [manager, managerCreds, "manager"],
  ]) {
    await owner("master/staff", {
      ...info,
      role,
      branches: [branch],
      active: true,
    });
    await auth("login", info);
  }
  const cashierState = await cashier("state");
  const customer = (
    await owner("master/contact", { name: "Garment buyer", kind: "customer" })
  ).id;
  const supplier = (
    await owner("master/contact", { name: "Garment maker", kind: "supplier" })
  ).id;
  const dest = query(branch, customer);
  const history = "measurements?view=history&" + dest;
  const orderHistory = "garment-orders?" + dest;
  const input = {
    branch,
    customer,
    garment_type: "shirt",
    taken_on: "2025-04-01",
    values: shirt,
    notes: "First fitting",
    key: randomUUID(),
  };
  const first = await cashier("measurements", input);
  assert.equal(first.taken_on, input.taken_on);
  assert.equal(first.taken_by, cashierState.user.id);
  assert.equal(first.taken_by_name, cashierCreds.name);
  assert.equal(first.notes, input.notes);
  assert.match(first.created_at, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(first.values, shirt);
  await cashier("measurements", { ...input, taken_by: state.user.id }, 400);
  await cashier("measurements", { ...input, taken_on: "2025-02-30" }, 400);
  await cashier(
    "measurements",
    { ...input, values: { ...shirt, sleeve: 0 } },
    400,
  );
  await cashier(
    "measurements",
    { ...input, values: { ...shirt, inseam: 80 } },
    400,
  );
  await cashier("measurements", { ...input, customer: supplier }, 404);
  assert.deepEqual(await cashier("measurements", input), first);
  await cashier(
    "measurements",
    { ...input, notes: "Key reuse with changes" },
    409,
  );
  await owner("measurements", input, 409);

  const newValues = { ...shirt, chest: 96.25 };
  const nextInput = {
    ...input,
    key: randomUUID(),
    values: newValues,
    taken_on: "2025-04-05",
    notes: "Second fitting",
  };
  const [latestShirt, repeated] = await Promise.all([
    owner("measurements", nextInput),
    owner("measurements", nextInput),
  ]);
  assert.deepEqual(latestShirt, repeated);
  assert.notEqual(first.id, latestShirt.id);
  assert.equal(latestShirt.taken_by, state.user.id);

  const latestTrousers = await cashier("measurements", {
    ...input,
    key: randomUUID(),
    garment_type: "trousers",
    values: trousers,
  });
  const together = (await cashier("measurements?" + dest)).items;
  assert.deepEqual(together, [latestShirt, latestTrousers]);
  await cashier(history, undefined, 403);
  const all = (await manager(history)).items;
  assert.equal(all.length, 3);
  assert.deepEqual(
    all.find((it) => it.id === first.id),
    first,
  );

  // A legitimate backdated measurement cannot become the latest fitting.
  const backdated = await cashier("measurements", {
    ...input,
    key: randomUUID(),
    taken_on: "2025-03-15",
    values: { ...shirt, chest: 74 },
  });
  assert.equal(
    (await cashier("measurements?" + dest)).items[0].id,
    latestShirt.id,
  );

  const secondaryDest = query(otherBranch, customer);
  const isolated = await owner("measurements", {
    ...nextInput,
    branch: otherBranch,
    key: randomUUID(),
    values: { ...shirt, chest: 130 },
  });
  assert.deepEqual((await owner("measurements?" + secondaryDest)).items, [
    isolated,
  ]);
  await cashier("measurements?" + secondaryDest, undefined, 403);
  await manager("measurements?view=history&" + secondaryDest, undefined, 403);
  await cashier("measurements", { ...input, branch: otherBranch }, 403);
  await outsider("measurements?" + dest, undefined, 403);
  await outsider(
    "measurements?" + query(otherState.branch, customer),
    undefined,
    404,
  );
  await outsider("measurements", { ...input, branch: otherState.branch }, 404);
  await client()("measurements?" + dest, undefined, 401);

  const orderInput = {
    branch,
    customer,
    garment_type: "shirt",
    source_measurement: latestShirt.id,
    key: randomUUID(),
    notes: "Copy the previous fitting",
  };
  await cashier(
    "garment-orders",
    { ...orderInput, source_measurement: isolated.id },
    409,
  );
  await cashier(
    "garment-orders",
    { ...orderInput, source_measurement: latestTrousers.id },
    409,
  );
  await cashier(
    "garment-orders",
    { ...orderInput, source_measurement: backdated.id },
    409,
  );
  await outsider(
    "garment-orders",
    { ...orderInput, branch: otherState.branch },
    404,
  );
  const [order, duplicate] = await Promise.all([
    cashier("garment-orders", orderInput),
    cashier("garment-orders", orderInput),
  ]);
  assert.deepEqual(order, duplicate);
  assert.deepEqual(order.values, newValues);
  assert.equal(order.created_by, cashierState.user.id);
  assert.equal(order.source_measurement, latestShirt.id);
  await owner("measurements", {
    ...nextInput,
    key: randomUUID(),
    taken_on: "2025-04-10",
    values: { ...shirt, chest: 104 },
  });
  // Retrying an already-saved order still sees the frozen values, not the new record.
  assert.deepEqual(await cashier("garment-orders", orderInput), order);
  await cashier("garment-orders", { ...orderInput, key: randomUUID() }, 409);
  await cashier(orderHistory, undefined, 403);
  const manual = await cashier("garment-orders", {
    branch,
    customer,
    garment_type: "trousers",
    values: trousers,
    key: randomUUID(),
  });
  assert.equal(manual.source_measurement, null);
  assert.deepEqual(manual.values, trousers);
  assert.deepEqual(
    (await manager(orderHistory)).items.find((it) => it.id === order.id),
    order,
  );
  assert.deepEqual((await owner("garment-orders?" + secondaryDest)).items, []);
});

test("customer Measurements, POS and Same as last time use the normal browser flow", async () => {
  const owner = client();
  await owner("register", creds());
  const { branch } = await owner("state");
  const customer = (
    await owner("master/contact", { name: "Sizing buyer", kind: "customer" })
  ).id;
  const another = (
    await owner("master/contact", {
      name: "Other sizing buyer",
      kind: "customer",
    })
  ).id;
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1360, height: 960 },
    });
    await context.addCookies([
      {
        name: "session",
        value: owner.browserCookie(),
        url: base,
        httpOnly: true,
        sameSite: "Strict",
      },
    ]);
    const page = await context.newPage();
    await page.goto(base);
    await page.getByRole("button", { name: "Customers", exact: true }).click();
    await page
      .getByRole("button", { name: "Measurements", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Customer", exact: true })
      .selectOption(customer);
    for (const [label, value] of Object.entries({
      Chest: 93.5,
      Waist: 78,
      Hip: 91,
      Shoulder: 42,
      Sleeve: 58,
      "Shirt length": 70,
      Neck: 37,
    }))
      await page
        .getByLabel(label + " (cm)", { exact: true })
        .fill(String(value));
    await page.getByLabel("Date taken").fill("2025-04-15");
    await page.getByLabel("Measurement notes").fill("Fitted in person");
    await page
      .getByRole("button", { name: "Save measurements", exact: true })
      .click();
    await expect(page.getByText("Measurements saved.")).toBeVisible();
    const latest = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Latest measurements" }),
    });
    await expect(latest).toContainText("Chest: 93.5 cm");
    const history = page.locator("section").filter({
      has: page.getByRole("heading", { name: "Measurement history" }),
    });
    await expect(history.getByRole("row")).toHaveCount(2);

    await page.getByRole("button", { name: "Billing", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Current bill" }),
    ).toBeVisible();
    const customerPicker = page.getByRole("combobox", {
      name: "Customer",
      exact: true,
    });
    await customerPicker.selectOption(customer);
    const panel = page.getByRole("region", { name: "Customer measurements" });
    await expect(panel).toContainText("Chest: 93.5 cm");

    const saleCacheKeys = await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open("stich-retail", 1);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const r = db
            .transaction("retail", "readonly")
            .objectStore("retail")
            .getAllKeys();
          r.onsuccess = () => resolve(r.result.map(String));
          r.onerror = () => reject(r.error);
        });
      } finally {
        db.close();
      }
    });
    assert.ok(saleCacheKeys.every((key) => !key.includes("measurements")));
    const ordinaryState = await owner("state?view=Billing%2FNew%20bill");
    assert.doesNotMatch(
      JSON.stringify(ordinaryState),
      /Fitted in person|93\.5/,
    );

    await customerPicker.selectOption(another);
    await expect(panel).toContainText("No measurements");
    await expect(panel).not.toContainText("93.5");
    await customerPicker.selectOption("");
    await expect(panel).toHaveCount(0);

    await page.getByRole("button", { name: "Customers", exact: true }).click();
    await page
      .getByRole("button", { name: "Garment orders", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Customer", exact: true })
      .selectOption(customer);
    await page
      .getByRole("button", { name: "Same as last time", exact: true })
      .click();
    await expect(page.getByText(/Copied from 2025-04-15/)).toContainText(
      "Chest: 93.5 cm",
    );
    await page.getByLabel("Order notes").fill("Sample order");
    await page
      .getByRole("button", { name: "Save garment order", exact: true })
      .click();
    await expect(page.getByText(/Garment order saved:/)).toBeVisible();
    const saved = await owner("garment-orders?" + query(branch, customer));
    assert.equal(saved.items[0].values.chest, 93.5);
    assert.ok(saved.items[0].source_measurement);
  } finally {
    await browser.close();
  }
});
