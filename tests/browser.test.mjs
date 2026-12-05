import test from "node:test";
import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";
import { existsSync } from "node:fs";
const base = process.env.STICH_TEST_URL ?? "http://127.0.0.1:8787";
test("browser onboarding, offline queue, reconnect, PDF, thermal print and manual share", async () => {
  if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
    throw Error("Local testing only");
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const ctx = await browser.newContext(),
      page = await ctx.newPage();
    await page.goto(base);
    await page
      .getByRole("button", { name: "Create a business account" })
      .click();
    for (const [label, value] of Object.entries({
      "Business name": "Sample Studio",
      "Your name": "Test Owner",
      "Shop name": "Sample Store",
      "First branch": "Town",
      Email: crypto.randomUUID() + "@example.test",
      "Password (12+ characters)": crypto.randomUUID(),
    }))
      await page.getByLabel(label, { exact: true }).fill(value);
    await page
      .getByRole("button", { name: "Create shop and open billing" })
      .click();
    await expect(page.getByRole("heading", { name: "Billing" })).toBeVisible();
    await expect(page.getByRole("img", { name: "StitchBill" })).toBeVisible();
    await page.getByRole("button", { name: "New customer" }).click();
    await page.getByLabel("Name", { exact: true }).fill("Lena Customer");
    await page.getByLabel("Phone with country code").fill("9876543210");
    await page.getByLabel("Email", { exact: true }).fill("lena@example.test");
    await page.getByRole("button", { name: "Save customer" }).click();
    await expect(
      page.getByRole("option", { name: "Lena Customer" }),
    ).toBeAttached();
    await page.getByRole("button", { name: "Expenses", exact: true }).click();
    await page.getByLabel("Amount paid ₹").fill("10");
    await page.getByRole("button", { name: "Save expense" }).click();
    await expect(page.getByText("₹10.00").first()).toBeVisible();
    await page.getByRole("button", { name: "Payroll", exact: true }).click();
    await page.getByLabel("Monthly salary ₹").fill("500");
    await page.getByRole("button", { name: "Save monthly salary" }).click();
    await expect(page.getByText("₹500.00").first()).toBeVisible();
    await page.getByLabel("Amount paid ₹").fill("100");
    await page.getByRole("button", { name: "Save salary payment" }).click();
    await expect(page.getByText("₹100.00").first()).toBeVisible();
    await page.getByRole("button", { name: "Billing", exact: true }).click();
    const call = async (path, body) => {
      const r = await ctx.request.fetch(base + "/api/" + path, {
        method: body ? "POST" : "GET",
        data: body,
      });
      assert.ok(r.ok(), await r.text());
      return r.json();
    };
    await call("master/product", {
      name: "Denim jacket",
      category: "Outerwear",
      department: "Women",
      variants: [
        {
          sku: "DEN-M",
          size: "M",
          colour: "Blue",
          price: 30000,
          cost: 15000,
          mrp: 30000,
          rate: 0,
          inclusive: true,
        },
        {
          sku: "DEN-L",
          size: "L",
          colour: "Blue",
          price: 30000,
          cost: 15000,
          mrp: 30000,
          rate: 0,
          inclusive: true,
        },
      ],
    });
    const s = await call("state");
    await call("doc", {
      key: crypto.randomUUID(),
      kind: "opening",
      branch: s.branch,
      lines: [
        { variant: s.products.find((p) => p.sku === "DEN-M").id, qty: 8 },
      ],
    });
    await page.reload();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.getByRole("button", { name: "Create a bill" }).click();
    await expect(
      page.getByRole("button", { name: /Denim jacket/ }),
    ).toBeVisible();
    await ctx.setOffline(true);
    await page.reload();
    await page.getByRole("button", { name: "Create a bill" }).click();
    await page.getByRole("button", { name: /Denim jacket/ }).click();
    await expect(
      page.getByRole("button", { name: /L · Blue · 0 left/ }),
    ).toBeDisabled();
    await page.getByRole("button", { name: /M · Blue · 8 left/ }).click();
    await page.getByRole("button", { name: "Complete sale" }).click();
    await expect(
      page.getByRole("heading", { name: "Pending sale" }),
    ).toBeVisible();
    await expect(page.getByText(/^Invoice SB-/)).toHaveCount(0);
    await page.getByRole("button", { name: /Denim jacket/ }).click();
    await page.getByRole("button", { name: /M · Blue · 8 left/ }).click();
    await page.getByRole("button", { name: "Complete sale" }).click();
    await expect(
      page.getByRole("heading", { name: "Pending sale" }),
    ).toHaveCount(2);
    await ctx.setOffline(false);
    await expect(page.getByText(/^Invoice SB-/)).toBeVisible({
      timeout: 30000,
    });
    await expect(
      page.getByRole("heading", { name: "Pending sale" }),
    ).toHaveCount(0);
    const updated = await call("state");
    assert.equal(updated.docs.filter((v) => v.kind === "sale").length, 2);
    assert.equal(updated.products.find((p) => p.sku === "DEN-M").stock, 6);
    const pop = ctx.waitForEvent("page");
    await page.getByRole("link", { name: "Print Thermal" }).click();
    const printed = await pop;
    await printed.waitForLoadState();
    await printed.evaluate(() => {
      window.print = () => (window.didPrint = true);
    });
    await printed.getByText("Print invoice").click();
    assert.equal(await printed.evaluate(() => window.didPrint), true);
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download PDF" }).click();
    assert.match((await download).suggestedFilename(), /\.pdf$/);
    await page.getByRole("button", { name: "Share invoice" }).click();
    await expect(
      page.getByRole("link", { name: "Open WhatsApp" }),
    ).toHaveAttribute("href", /^https:\/\/wa.me\//);
    await page.setViewportSize({ width: 375, height: 800 });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  } finally {
    await browser.close();
  }
});

test("shop operator creates a metre product, receives stock, bills a length and corrects an expense", async () => {
  if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
    throw Error("Local tests only");
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const ctx = await browser.newContext(),
      page = await ctx.newPage(),
      request = ctx.request;
    const url = (path) => base + "/api/" + path;
    const reg = await request.post(url("register"), {
      data: {
        name: "Operator",
        shop: "Demo",
        branch: "Town",
        business: "Fixture",
        email: crypto.randomUUID() + "@example.test",
        password: crypto.randomUUID(),
      },
    });
    assert.ok(reg.ok());
    await request.post(url("master/contact"), {
      data: { name: "Sample mill", kind: "supplier" },
    });
    const click = async (name) =>
      page.getByRole("button", { name, exact: true }).click();
    const fill = async (name, value) =>
      page.getByLabel(name, { exact: true }).fill(String(value));
    const state = async () => (await request.get(url("state"))).json();
    await page.goto(base);
    await click("Inventory");
    await click("Products");
    await fill("Product name", "Test fabric");
    await fill("Category", "Fabric");
    await fill("Description", "Cotton roll");
    await fill("Stock unit (piece, metre, kg, set or custom)", "metre");
    await page.getByLabel("Quantity precision").selectOption("100");
    await fill("SKU", "ROLL");
    await fill("Sizes (comma separated)", "Roll");
    await fill("Colours (comma separated)", "White");
    await fill("MRP ₹", 100);
    await fill("Selling price ₹", 100);
    await fill("Purchase price ₹", 12);
    await click("Save product");
    await expect.poll(async () => (await state()).products.length).toBe(1);
    await click("Purchase entry / return");
    await expect(
      page.getByRole("heading", { name: "New purchase", exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("Supplier", { exact: true })
      .selectOption({ label: "Sample mill" });
    await page.getByLabel("Product and size").selectOption({ index: 1 });
    await fill("Quantity", 2.75);
    await fill("Unit cost ₹", 20);
    await fill("Supplier invoice reference", "F-001");
    await click("Add item");
    await click("Save draft");
    page.once("dialog", (d) => d.accept());
    await click("Validate and add stock");
    await expect.poll(async () => (await state()).products[0].stock).toBe(2.75);
    await click("Billing");
    await page.getByRole("button", { name: /Test fabric/ }).click();
    await fill("Quantity ROLL", 1.5);
    await click("Complete sale");
    await expect(page.getByText(/^Invoice SB-/)).toBeVisible();
    const posted = await state();
    assert.equal(posted.products[0].stock, 1.25);
    assert.equal(posted.products[0].stock_value, 2500);
    await click("Expenses");
    await page.getByLabel("Type of expense").selectOption("Water");
    await fill("Amount paid ₹", 10);
    await click("Save expense");
    await click("Edit expense");
    await fill("Amount paid ₹", 12);
    await click("Save correction");
    await expect
      .poll(
        async () =>
          (
            await (
              await request.get(
                url("outgoings?kind=expense&branch=" + posted.branch),
              )
            ).json()
          )[0].amount,
      )
      .toBe(1200);
    await click("Reports");
    await expect(page.getByText("Net profit", { exact: true })).toBeVisible();
    await expect(page.getByText("₹108.00", { exact: true })).toBeVisible();
    const download = page.waitForEvent("download");
    await click("Transactions CSV");
    const file = await download;
    const reader = await file.createReadStream();
    let contents = "";
    for await (const chunk of reader) contents += chunk;
    assert.match(contents, /business_date/);
    assert.match(contents, /15000/);
    await click("Inventory");
    await click("Products");
    await click("Edit");
    await page.getByLabel("Active variant", { exact: true }).uncheck();
    await click("Save product");
    await expect.poll(async () => (await state()).products[0].active).toBe(0);
    await click("Billing");
    await expect(page.getByRole("button", { name: /Test fabric/ })).toHaveCount(
      0,
    );
  } finally {
    await browser.close();
  }
});
