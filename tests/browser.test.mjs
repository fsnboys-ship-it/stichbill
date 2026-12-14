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
    await expect(page.getByLabel("Customer name")).toBeFocused();
    const customerName = page.getByLabel("Customer name");
    await customerName.fill("lena mcDonald-JP");
    await expect(customerName).toHaveValue("Lena McDonald-JP");
    await customerName.press("Home");
    await customerName.pressSequentially("ms ");
    await expect(customerName).toHaveValue("Ms Lena McDonald-JP");
    await expect(page.locator(".buyer-note")).toContainText("New customer");
    await page.getByLabel("Customer name").clear();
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
          barcode: "8901234567890",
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
    ).toHaveCount(0);
    const manifest = await (
      await ctx.request.get(base + "/app.webmanifest")
    ).json();
    assert.equal(manifest.display, "standalone");
    for (const icon of manifest.icons)
      assert.equal(
        (await ctx.request.get(base + icon.src)).headers()["content-type"],
        "image/png",
      );
    await page.getByLabel("Select item", { exact: true }).fill("Denim jacket");
    await page.getByLabel("Select item", { exact: true }).press("Enter");
    await expect(
      page.locator('.cartline input[value="Denim jacket"]'),
    ).toBeVisible();
    page.once("dialog", (d) => d.accept("Counter one"));
    await page.getByRole("button", { name: "Hold bill" }).click();
    await expect(
      page.locator('.cartline input[value="Denim jacket"]'),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Resume Counter one" }).click();
    await expect(
      page.locator('.cartline input[value="Denim jacket"]'),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Remove DEN-M", exact: true })
      .click();
    // Wait until the empty cart is durable before reloading offline.
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const scope = sessionStorage.getItem("stich-scope");
          if (!scope) return null;
          const db = await new Promise((resolve, reject) => {
            const request = indexedDB.open("stich-retail");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          });
          try {
            const read = (key) =>
              new Promise((resolve, reject) => {
                const request = db
                  .transaction("retail")
                  .objectStore("retail")
                  .get(key);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
              });
            const slot = scope + "/draft";
            const draft = await read(slot);
            const key = await read(
              scope.split("/").slice(0, 2).join("/") + "/device-key",
            );
            if (!draft || !key) return null;
            const clear = await crypto.subtle.decrypt(
              {
                name: "AES-GCM",
                iv: draft.iv,
                additionalData: new TextEncoder().encode(slot),
              },
              key,
              draft.bytes,
            );
            return JSON.parse(new TextDecoder().decode(clear)).cart.length;
          } finally {
            db.close();
          }
        }),
      )
      .toBe(0);
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw Error("Service worker is not active");
    });
    await ctx.setOffline(true);
    await page.reload();
    await page.getByRole("button", { name: "Create a bill" }).click();
    await page.getByLabel("Select item", { exact: true }).fill("Denim jacket");
    await page.getByLabel("Select item", { exact: true }).press("Enter");
    await expect(
      page
        .getByLabel("Size and colour DEN-M")
        .getByRole("option", { name: /L · Blue.*0 left/ }),
    ).toBeDisabled();
    await expect(page.getByLabel("Size and colour DEN-M")).toHaveValue(
      s.products.find((p) => p.sku === "DEN-M").id,
    );
    await page.getByRole("button", { name: "Complete sale" }).click();
    await expect(
      page.getByRole("heading", { name: "Pending sale" }),
    ).toBeVisible();
    await expect(page.getByText(/^Invoice SB-/)).toHaveCount(0);
    await page.getByLabel("Select item", { exact: true }).fill("Denim jacket");
    await page.getByLabel("Select item", { exact: true }).press("Enter");
    await expect(
      page
        .getByLabel("Size and colour DEN-M")
        .getByRole("option", { name: /L · Blue.*0 left/ }),
    ).toBeDisabled();
    await expect(page.getByLabel("Size and colour DEN-M")).toHaveValue(
      s.products.find((p) => p.sku === "DEN-M").id,
    );
    await page.getByRole("button", { name: "Complete sale" }).click();
    await expect(
      page.getByRole("heading", { name: "Pending sale" }),
    ).toHaveCount(2);
    const encrypted = await page.evaluate(async () => {
      const key = sessionStorage.getItem("stich-scope");
      const database = await new Promise((ok) => {
        const r = indexedDB.open("stich-retail");
        r.onsuccess = () => ok(r.result);
      });
      const read = (name) =>
        new Promise((ok) => {
          const r = database
            .transaction("retail")
            .objectStore("retail")
            .get(name);
          r.onsuccess = () => ok(r.result);
        });
      const queue = await read(key + "/queue"),
        deviceKey = await read(
          key.split("/").slice(0, 2).join("/") + "/device-key",
        );
      database.close();
      return { version: queue.encrypted, extractable: deviceKey.extractable };
    });
    assert.deepEqual(encrypted, { version: 1, extractable: false });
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
    // Intercept before network access. Never send a test invoice to WhatsApp.
    await ctx.route("https://web.whatsapp.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "WhatsApp test" }),
    );
    const share = page.getByRole("button", { name: "Share", exact: true });
    const opened = ctx.waitForEvent("page");
    await share.click();
    const whatsapp = await opened;
    await whatsapp.waitForURL("https://web.whatsapp.com/send?*");
    const first = new URL(whatsapp.url());
    assert.ok(first.searchParams.get("text").includes("/i/"));
    assert.equal(first.searchParams.has("phone"), false);
    assert.equal(await whatsapp.evaluate(() => window.opener === null), true);
    const count = ctx.pages().length;
    await share.click();
    await whatsapp.waitForURL((url) => url.href !== first.href && url.origin === first.origin);
    assert.equal(ctx.pages().length, count);
    await whatsapp.close();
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
    await fill("Product name", "test fabric");
    await expect(page.getByLabel("Product name", { exact: true })).toHaveValue(
      "Test Fabric",
    );
    await fill("Category", "Fabric");
    await page.getByLabel("Product photo", { exact: true }).setInputFiles({
      name: "test.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlCMAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await fill("Description", "Cotton roll");
    await fill("Stock unit (piece, metre, kg, set or custom)", "metre");
    await page.getByLabel("Quantity precision").selectOption("100");
    await fill("SKU", "ab-Mc04");
    await expect(page.getByLabel("SKU", { exact: true })).toHaveValue(
      "ab-Mc04",
    );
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
    await page.getByLabel("Supplier name").fill("sample");
    await page.getByRole("option", { name: "Sample mill" }).click();
    await page.getByLabel("Product and size").fill("ROLL");
    await page.getByLabel("Product and size").press("Enter");
    await fill("Quantity ROLL", 2.75);
    await fill("Unit cost ROLL", 20);
    await fill("Supplier invoice reference", "F-001");
    await fill("Amount paid ₹", 55);
    await click("Save draft");
    await click("OK, save draft");
    await expect(page.getByText(/Draft saved/)).toBeVisible();
    assert.equal((await state()).products[0].stock, 0);
    await click("Close draft");
    await page.getByText("Saved drafts (1)").click();
    await click("Open");
    await expect(page.getByLabel("Quantity ROLL")).toHaveValue("2.75");
    await expect(page.getByLabel("Amount paid ₹")).toHaveValue("55.00");
    await expect(page.locator(".buy-status")).toHaveText("Paid in full");
    await fill("Quantity ROLL", 3);
    await expect(page.locator(".buy-status")).toHaveText("Partial");
    await expect(page.locator(".buy-due")).toContainText("₹5.00");
    await fill("Quantity ROLL", 2.75);
    await click("Receive stock");
    await click("OK, confirm receipt");
    await expect.poll(async () => (await state()).products[0].stock).toBe(2.75);
    await click("Billing");
    await page.getByLabel("Select item", { exact: true }).fill("Test fabric");
    await page.getByLabel("Select item", { exact: true }).press("Enter");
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
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const totals = (
      await (
        await request.get(url("business-totals?from=" + day + "&to=" + day))
      ).json()
    )[0];
    assert.deepEqual(
      [
        totals.sales,
        totals.revenue,
        totals.cost,
        totals.expenses,
        totals.stock_value,
      ],
      [15000, 15000, 3000, 1200, 2500],
    );
    await click("Correction history");
    await expect(
      page.getByRole("columnheader", { name: "Previous amount" }),
    ).toBeVisible();
    await expect(
      page.getByRole("cell", { name: "₹10.00", exact: true }),
    ).toBeVisible();
    await click("Close history");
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
    await page.getByLabel("Report period").selectOption("custom");
    await fill("Start date", "2001-01-01");
    await fill("End date", "2001-01-02");
    await expect(
      page.getByRole("button", { name: "Transactions CSV" }),
    ).toBeDisabled();
    await click("Inventory");
    await click("Products");
    const oldPhoto = (await state()).products[0].image;
    assert.ok(oldPhoto);
    await click("Edit");
    await page.getByLabel("Product photo", { exact: true }).setInputFiles({
      name: "replacement.png",
      mimeType: "image/png",
      buffer: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlCMAAAAASUVORK5CYII=",
        "base64",
      ),
    });
    await click("Save product");
    await expect
      .poll(async () => (await state()).products[0].image)
      .not.toBe(oldPhoto);
    await click("Edit");
    await click("Variant edit history");
    await expect(
      page.getByText("Changed fields", { exact: true }),
    ).toBeVisible();
    await page.getByLabel("Remove product photo").check();
    await page.getByLabel("Active variant", { exact: true }).uncheck();
    await click("Save product");
    await expect.poll(async () => (await state()).products[0].active).toBe(0);
    assert.equal((await state()).products[0].image, "");
    await click("Billing");
    await expect(
      page.getByLabel("Select item", { exact: true }),
    ).toBeDisabled();
    await ctx.clearCookies();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const db = await new Promise((ok) => {
            const r = indexedDB.open("stich-retail");
            r.onsuccess = () => ok(r.result);
          });
          const n = await new Promise((ok) => {
            const r = db.transaction("retail").objectStore("retail").count();
            r.onsuccess = () => ok(r.result);
          });
          db.close();
          return n;
        }),
      )
      .toBe(0);
  } finally {
    await browser.close();
  }
});

test("mobile catalogue import, Code 128 label, table checkout and logout", async () => {
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      }),
      page = await ctx.newPage();
    const request = ctx.request;
    const post = async (path, data) => {
      const r = await request.post(base + "/api/" + path, { data });
      assert.ok(r.ok(), await r.text());
      return r.json();
    };
    await post("register", {
      name: "Operator",
      shop: "Test shop",
      branch: "West",
      business: "Test Co",
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
    });
    await page.goto(base);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await click("Inventory");
    await click("Products");
    await page.getByText("Import or export product details").click();
    const file = {
      format: "stitchbill-catalogue-v1",
      styles: [
        {
          name: "Blue tee",
          category: "Clothing",
          department: "Men",
          brand: "Local",
          hsn: "",
          description: "Summer",
          unit: "piece",
          scale: 1,
          style_active: true,
          variants: [
            {
              sku: "BT-M",
              barcode: "89012345",
              size: "M",
              colour: "Blue",
              mrp: 50000,
              cost: 25000,
              price: 50000,
              rate: 0,
              inclusive: true,
              low: 1,
              active: true,
            },
          ],
        },
      ],
    };
    await page.getByLabel("Catalogue file").setInputFiles({
      name: "catalogue.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(file)),
    });
    await click("Import product file");
    await expect(
      page.getByText("1 styles added. 0 existing styles skipped."),
    ).toBeVisible();
    await click("Import product file");
    await expect(
      page.getByText("0 styles added. 1 existing styles skipped."),
    ).toBeVisible();
    const download = page.waitForEvent("download");
    await click("Export product file");
    const stream = await (await download).createReadStream();
    let data = "";
    for await (const chunk of stream) data += chunk;
    assert.deepEqual(JSON.parse(data), file);
    await click("Barcode label");
    await expect(
      page.getByRole("dialog").locator("svg rect").first(),
    ).toBeVisible();
    await expect(page.getByRole("dialog").locator("svg text")).toHaveText(
      "89012345",
    );
    await click("Close label");
    const state = await (await request.get(base + "/api/state")).json();
    await post("doc", {
      kind: "opening",
      key: crypto.randomUUID(),
      branch: state.branch,
      lines: [{ variant: state.products[0].id, qty: 2 }],
    });
    await click("Billing");
    await page.getByLabel("Select item", { exact: true }).fill("Blue tee");
    await page.getByLabel("Select item", { exact: true }).press("Enter");
    await click("Complete sale");
    await expect(page.getByText(/^Invoice SB-/)).toBeVisible();
    await click("Sign out");
    await expect(
      page.getByRole("button", { name: "Sign in", exact: true }),
    ).toBeVisible();
    assert.equal(
      await page.evaluate(() => sessionStorage.getItem("stich-scope")),
      null,
    );
  } finally {
    await browser.close();
  }
});

test("shop operator exchanges two sizes and collects the price difference", async () => {
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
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
    page.setDefaultTimeout(10000);
    const api = async (path, body) => {
      const response = await request.fetch(base + "/api/" + path, {
        method: body ? "POST" : "GET",
        data: body,
      });
      assert.ok(response.ok(), await response.text());
      return response.json();
    };
    await api("register", {
      name: "Staff",
      shop: "Test",
      branch: "Branch",
      business: "Clothing",
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
    });
    const { branch } = await api("state");
    const variants = ["M", "L", "XL"].map((size, i) => ({
      sku: "TEE-" + size,
      size,
      colour: "Blue",
      mrp: 10000 + 5000 * i,
      price: 10000 + 5000 * i,
      cost: 5000,
      rate: 0,
      inclusive: true,
    }));
    await api("master/product", {
      name: "Tee",
      category: "Cotton",
      department: "Unisex",
      variants,
    });
    const products = (await api("state")).products;
    const line = (size, qty) => ({
      variant: products.find((v) => v.size === size).id,
      qty,
    });
    const doc = (kind, items, payments = []) =>
      api("doc", {
        kind,
        key: crypto.randomUUID(),
        branch,
        lines: items,
        payments,
      });
    await doc(
      "opening",
      ["M", "L", "XL"].map((size) => line(size, 3)),
    );
    const sold = await doc(
      "sale",
      [line("M", 1), line("L", 1)],
      [{ method: "cash", amount: 25000 }],
    );
    await page.goto(base);
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await click("Billing");
    await click("Sales returns");
    await page
      .getByLabel("Original sale", { exact: true })
      .selectOption(sold.id);
    for (const sku of ["TEE-M", "TEE-L"])
      await page
        .getByLabel("Return quantity " + sku, { exact: true })
        .fill("1");
    await page
      .getByLabel("Replacement", { exact: true })
      .selectOption(line("XL", 1).variant);
    await click("Add replacement");
    await click("Add replacement");
    await page.getByLabel("Reason for exchange").fill("Different size");
    await expect(page.getByText(/Collect ₹150.00/)).toBeVisible();
    await click("Confirm exchange");
    await expect(
      page.getByText("Exchange saved", { exact: true }),
    ).toBeVisible();
    const state = await api("state");
    assert.deepEqual(
      ["M", "L", "XL"].map(
        (size) => state.products.find((p) => p.size === size).stock,
      ),
      [3, 3, 1],
    );
    const refund = state.docs.find((d) => d.kind === "return"),
      replacement = state.docs.find(
        (d) => d.kind === "sale" && d.id !== sold.id,
      );
    assert.equal(refund.original, sold.id);
    assert.equal(refund.total + replacement.total, 15000);
    assert.equal(
      (await api("invoice/" + refund.id)).data.note,
      "Different size",
    );
  } finally {
    await browser.close();
  }
});

test("desktop billing reuses a phone match, holds safely, then reopens a stocked sale", async () => {
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(base).hostname));
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1365, height: 900 },
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    const api = async (path, body) => {
      const r = await ctx.request.fetch(base + "/api/" + path, {
        method: body ? "POST" : "GET",
        data: body,
      });
      assert.ok(r.ok(), await r.text());
      return r.json();
    };
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await api("register", {
      business: "Sample Billing",
      name: "Test Owner",
      shop: "Sample Counter",
      branch: "Sample Branch",
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
    });
    const { branch } = await api("state");
    const salesperson = await api("master/staff", {
      name: "Test Salesperson",
      email: crypto.randomUUID() + "@example.test",
      role: "cashier",
      password: crypto.randomUUID(),
      active: true,
      branches: [branch],
    });
    const legacy = await api("master/contact", {
      kind: "customer",
      name: "Test Returning",
      phone: "9876543210",
    });
    const duplicate = await api("master/contact", {
      kind: "customer",
      name: "Not a replacement",
      phone: "+919876543210",
      reusePhone: true,
      consent: true,
    });
    assert.equal(duplicate.id, legacy.id);
    const [created, repeat] = await Promise.all([
      api("master/contact", {
        kind: "customer",
        name: "New Demo Lookup",
        phone: "9876543211",
        reusePhone: true,
      }),
      api("master/contact", {
        kind: "customer",
        name: "New Demo Lookup",
        phone: "+919876543211",
        reusePhone: true,
      }),
    ]);
    assert.equal(created.id, repeat.id);
    await api("master/product", {
      name: "Checked shirt",
      category: "Shirts",
      department: "Men",
      variants: [
        {
          sku: "DEMO-CHECK-M",
          barcode: "01234567",
          size: "M",
          price: 39900,
          mrp: 39900,
          cost: 10000,
          rate: 0,
          inclusive: true,
          low: 2,
        },
        {
          sku: "DEMO-CHECK-L",
          size: "L",
          price: 39900,
          mrp: 39900,
          cost: 10000,
          rate: 0,
          inclusive: true,
          low: 2,
        },
      ],
    });
    const seeded = await api("state");
    assert.equal(
      seeded.contacts.filter((c) => c.phone.endsWith("9876543210")).length,
      1,
    );
    const contact = seeded.contacts.find((c) => c.id === legacy.id);
    assert.equal(contact.name, "Test Returning");
    assert.equal(contact.consent, 0);
    assert.ok(seeded.products.every((p) => p.colour === ""));
    await api("doc", {
      key: crypto.randomUUID(),
      kind: "opening",
      branch,
      lines: seeded.products.map((p) => ({ variant: p.id, qty: 3 })),
    });
    await page.goto(base);
    await click("Create a bill");
    await expect(
      page.getByRole("heading", { name: "Customer and salesperson" }),
    ).toBeVisible();
    const name = page.getByLabel("Customer name");
    const mobile = page.getByLabel("Mobile (optional)");
    await name.fill("Sample No Phone");
    await expect(page.locator(".buyer-note")).toContainText("New customer");
    assert.equal(
      (await api("state")).contacts.some((c) => c.name === "Sample No Phone"),
      false,
    );
    await name.fill("test returning");
    await expect(name).toHaveValue("Test Returning");
    await expect(mobile).toHaveValue("9876543210");
    await name.fill("Test Ret");
    await page.getByRole("option", { name: /Test Returning/ }).click();
    await expect(name).toHaveValue("Test Returning");
    await page
      .getByRole("combobox", { name: "Salesperson", exact: true })
      .selectOption(salesperson.id);

    const search = page.getByLabel("Select item", { exact: true });
    await search.fill("Checked shirt");
    await search.press("Enter");
    const line = page.locator(".cartline");
    await line.locator(".bill-size select").selectOption({ label: "M" });
    await expect(line.locator(".item-name input")).toHaveValue("Checked shirt");
    await expect(line.locator(".line-amount")).toHaveText("₹399.00");
    await page.keyboard.press("F4");
    await expect(page.getByLabel("Amount received ₹")).toBeFocused();
    await page.keyboard.press("F2");
    await expect(search).toBeFocused();
    await expect(page.locator(".payment-medium button")).toHaveText([
      "Cash",
      "UPI",
      "Card",
    ]);
    await expect(page.locator(".payment-medium")).not.toContainText("More");
    await page.getByLabel("Payment method").selectOption("bank");
    await expect(page.locator(".payment-label span")).toHaveText("bank");
    await click("UPI");
    await expect(
      page.getByRole("combobox", { name: "Payment method", exact: true }),
    ).toHaveValue("UPI");
    await click("Cash");
    await expect(
      page.getByRole("button", { name: "Complete sale" }),
    ).toBeInViewport();
    await expect(line).toContainText("M");
    await page.getByLabel("Quantity DEMO-CHECK-M").press("Enter");
    await expect(search).toBeFocused();
    await expect(page.getByText(/^Invoice SB-/)).toHaveCount(0);
    const received = page.getByLabel("Amount received ₹");
    await expect(received).toHaveValue("399.00");
    await received.fill("300.50");
    page.once("dialog", (d) => d.accept("Checked shirt hold"));
    await click("Hold bill");
    await expect(line).toHaveCount(0);
    assert.deepEqual(
      (await api("state")).products.map((x) => x.stock),
      [3, 3],
    );
    await page.reload();
    await click("Create a bill");
    await click("Resume Checked shirt hold");
    await expect(name).toHaveValue("Test Returning");
    await expect(mobile).toHaveValue("9876543210");
    await expect(
      page.getByRole("combobox", { name: "Salesperson", exact: true }),
    ).toHaveValue(salesperson.id);
    await expect(received).toHaveValue("300.50");
    await expect(page.locator(".balance-notice")).toContainText("₹98.50");
    await click("Complete sale");
    const confirmation = page.getByRole("dialog", { name: "Partial payment" });
    await expect(confirmation).toContainText("Test Returning");
    await expect(confirmation).toContainText("₹98.50");
    await click("Edit amount");
    await expect(confirmation).not.toBeVisible();
    await expect(received).toBeFocused();
    await expect(received).toHaveValue("300.50");
    assert.equal(
      (await api("state")).docs.filter((d) => d.kind === "sale").length,
      0,
    );
    for (const invalid of ["", "-1", "10.123", "0"]) {
      await received.fill(invalid);
      await expect(
        page.getByRole("button", { name: "Complete sale" }),
      ).toBeDisabled();
    }
    await received.fill("399");
    await expect(page.locator(".balance-notice")).toHaveCount(0);
    await received.fill("500");
    await click("Card");
    await expect(page.getByText(/Amount received exceeds/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Complete sale" }),
    ).toBeDisabled();
    await click("Cash");
    await expect(received).toHaveValue("500");
    await expect(page.getByText(/Change due/)).toContainText("₹101.00");
    await click("Complete sale");
    const receipt = page.getByText(/^Invoice SB-/);
    await expect(receipt).toBeVisible();
    const number = (await receipt.innerText()).replace(/^Invoice /, "");
    await page.reload();
    await click("Billing");
    await click("Sales history");
    await page.getByPlaceholder("Invoice number").fill(number);
    await page
      .getByRole("row")
      .filter({ hasText: number })
      .getByRole("button", { name: "Open", exact: true })
      .click();
    await expect(receipt).toHaveText("Invoice " + number);
    await ctx.route("https://web.whatsapp.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "WhatsApp test" }),
    );
    const popup = ctx.waitForEvent("page");
    await click("Share");
    const chat = await popup;
    await chat.waitForURL("https://web.whatsapp.com/send?*");
    const destination = new URL(chat.url());
    assert.equal(destination.searchParams.get("phone"), "919876543210");
    assert.ok(destination.searchParams.get("text").includes(number));
    await chat.close();
    const a4 = page.getByRole("link", { name: "Print A4", exact: true });
    const print = await ctx.request.get(
      new URL(await a4.getAttribute("href"), base).href,
    );
    assert.ok(print.ok());
    assert.match(await print.text(), /Checked shirt/);
    const posted = await api("state");
    assert.equal(posted.docs.filter((d) => d.kind === "sale").length, 1);
    assert.equal(
      posted.payments.find((p) => p.method === "cash").amount,
      39900,
    );
    await click("Inventory");
    const inventory = page.getByRole("table").filter({
      has: page.getByRole("columnheader", { name: "Level", exact: true }),
    });
    const m = inventory.getByRole("row").filter({ hasText: "DEMO-CHECK-M" });
    await expect(m).toContainText("Low");
    await expect(m.getByRole("cell").nth(2)).toHaveText("2");
    const l = inventory.getByRole("row").filter({ hasText: "DEMO-CHECK-L" });
    await expect(l.getByRole("cell").nth(2)).toHaveText("3");
  } finally {
    await browser.close();
  }
});

test("textile billing limits item entry to inventory and saves a discounted partial UPI sale", async () => {
  if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
    throw Error("Local testing only");
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1366, height: 768 },
    });
    page.setDefaultTimeout(6000);
    const api = async (path, data) => {
      const r = await page.request.fetch(base + "/api/" + path, {
        method: data ? "POST" : "GET",
        data,
      });
      assert.ok(r.ok(), await r.text());
      return r.json();
    };
    await api("register", {
      business: "Sample Billing",
      shop: "Shop",
      branch: "Town",
      name: "Owner",
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
    });
    await api("master/product", {
      name: "Cotton shirt",
      category: "Shirts",
      department: "Unisex",
      variants: ["M", "L"].map((size, index) => ({
        sku: "TEE-" + size,
        size,
        barcode: "8800" + index,
        colour: "Blue",
        price: 20000 + index * 1000,
        cost: 10000,
        mrp: 25000,
        rate: 0,
        inclusive: true,
      })),
    });
    const { branch, products } = await api("state");
    await api("doc", {
      key: crypto.randomUUID(),
      kind: "opening",
      branch,
      lines: products.map((p) => ({ variant: p.id, qty: 2 })),
    });
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto(base);
    await click("Create a bill");
    await click("Collapse menu");
    await expect(page.locator(".layout")).toHaveClass(/compact/);
    await click("Expand menu");
    await expect(page.locator(".layout")).not.toHaveClass(/compact/);
    await expect(
      page.locator(".items-panel").getByRole("button", {
        name: /^(Select item|Add item|Payment)\b/,
      }),
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Hold bill" })).toBeVisible();
    const sizeDialog = page.getByRole("dialog", { name: "Size grid" });
    await expect(page.getByRole("button", { name: "Size grid" })).toHaveCount(
      0,
    );
    await page.keyboard.press("F3");
    await click("Size grid");
    await sizeDialog.getByLabel("Find a style").fill("blue cot");
    await sizeDialog.getByRole("button", { name: /Cotton shirt/ }).click();
    const m = sizeDialog.getByLabel("Add quantity TEE-M");
    await m.fill("3");
    await click("Add to bill");
    await expect(m).toBeVisible();
    await m.fill("2");
    await sizeDialog.getByLabel("Add quantity TEE-L").fill("1");
    await click("Add to bill");
    await expect(page.locator(".cartline")).toHaveCount(2);
    await expect(page.locator(".checkout-footer .total")).toContainText(
      "₹610.00",
    );
    await click("Remove TEE-L");
    await click("Remove TEE-M");
    const entry = page.getByLabel("Select item", { exact: true });
    await entry.fill("tee-m");
    await expect(page.getByRole("option", { name: /TEE-M/ })).toHaveCount(1);
    await entry.press("Enter");
    await expect(page.getByLabel("Quantity TEE-M")).toHaveValue("1");
    await click("Remove TEE-M");
    await page.keyboard.press("F3");
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Find item").fill("blue TEE-M");
    await dlg.getByRole("button", { name: /TEE-M/ }).click();
    const id = (size) => products.find((p) => p.size === size).id;
    await expect(dlg.getByText("New product")).toHaveCount(0);
    await page.getByLabel("Size and colour TEE-M").selectOption(id("L"));
    await expect(page.locator(".line-amount")).toHaveText("₹210.00");
    await expect(page.locator(".bill-column-head span")).toHaveText([
      "Sl. No.",
      "Product name",
      "Size",
      "Qty",
      "Category",
      "Total",
    ]);
    await expect(page.locator(".bill-category")).toHaveText("Shirts");
    await expect(page.locator(".pos")).not.toContainText(
      /barcode|New product/i,
    );
    await expect(page.locator(".item-name img,.product-mark")).toHaveCount(0);
    await page.getByLabel("Select item", { exact: true }).fill("blue cot M");
    await page.getByLabel("Select item", { exact: true }).press("Enter");
    await click("Add one TEE-M");
    await expect(
      page.getByRole("button", { name: "Add one TEE-M", exact: true }),
    ).toBeDisabled();
    await click("Subtract one TEE-M");
    await expect(
      page.getByLabel("Quantity TEE-M", { exact: true }),
    ).toHaveValue("1");
    await page.getByLabel("Quantity TEE-M").fill("2");
    await page.getByLabel("Quantity TEE-M").press("Enter");
    await expect(page.getByLabel("Select item", { exact: true })).toBeFocused();
    await expect(
      page.getByLabel("Quantity TEE-M", { exact: true }),
    ).toHaveValue("2");
    await page.keyboard.press("F3");
    await expect(dlg.getByRole("button", { name: /TEE-M/ })).toBeDisabled();
    await expect(dlg.getByText("New product")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.getByLabel("Discount ₹", { exact: true }).fill("10");
    const received = page.getByLabel("Amount received ₹");
    await expect(received).toHaveValue("600.00");
    await expect(
      page.getByRole("checkbox", { name: "Partial payment" }),
    ).toHaveCount(0);
    await received.fill("250");
    await click("UPI");
    await expect(page.locator(".checkout-footer .total")).toContainText(
      "₹600.00",
    );
    await expect(received).toHaveValue("250");
    await expect(page.locator(".balance-notice")).toContainText("₹350.00");
    await click("Complete sale");
    await expect(
      page.getByText(/Enter a customer name for partial/),
    ).toBeVisible();
    await click("Enter customer name");
    await expect(page.getByLabel("Customer name")).toBeFocused();
    await page.getByLabel("Customer name").pressSequentially("new buyer");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByLabel("Customer name")).toHaveValue("New Buyer");
    await click("Complete sale");
    const confirmation = page.getByRole("dialog", { name: "Partial payment" });
    for (const text of ["New Buyer", "₹600.00", "₹250.00", "₹350.00"]) {
      await expect(confirmation).toContainText(text);
    }
    await page.keyboard.press("Escape");
    await expect(confirmation).not.toBeVisible();
    assert.ok(
      !(await api("state")).contacts.some((c) => c.name === "New Buyer"),
    );
    await click("Complete sale");
    await click("Confirm partial payment");
    await expect(page.getByText(/^Invoice SB-/)).toBeVisible();
    const result = await api("state");
    const buyers = result.contacts.filter((c) => c.name === "New Buyer");
    assert.equal(buyers.length, 1);
    assert.equal(buyers[0].balance, 35000);
    const sale = result.docs.find((d) => d.kind === "sale");
    assert.equal(sale.party, buyers[0].id);
    assert.equal(sale.total, 60000);
    assert.equal(result.payments.find((p) => p.method === "UPI").amount, 25000);
    assert.equal(result.products.length, 2);
    assert.equal(result.products.find((p) => p.sku === "TEE-M").stock, 0);
    assert.equal(result.products.find((p) => p.sku === "TEE-L").stock, 1);
    await click("Purchase entry / return");
    await click("Size grid");
    await sizeDialog.getByRole("button", { name: /Cotton shirt/ }).click();
    await m.fill("4");
    await sizeDialog.getByLabel("Unit cost TEE-M").fill("90");
    await sizeDialog.getByLabel("Add quantity TEE-L").fill("2");
    await click("Add to purchase");
    await expect(
      page.getByRole("row").filter({ hasText: "Cotton shirt" }),
    ).toHaveCount(2);
    await expect(
      page.getByRole("row").filter({ hasText: "₹360.00" }),
    ).toContainText("M / Blue");
    await click("Size grid");
    await sizeDialog.getByRole("button", { name: /Cotton shirt/ }).click();
    await expect(m).toBeDisabled();
  } finally {
    await browser.close();
  }
});

test("client branding on login, billing, compact navigation and print", async () => {
  if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
    throw Error("Local testing only");
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1366, height: 768 },
    });
    const api = async (path, data) => {
      const res = await page.request.fetch(base + "/api/" + path, {
        method: data ? "POST" : "GET",
        data,
      });
      assert.ok(res.ok(), await res.text());
      return res.json();
    };
    await api("register", {
      name: "Example Owner",
      business: "Example Retail",
      shop: "Example Shop",
      branch: "Main",
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
    });
    const { tenant, shop } = await api("state");
    await page.goto(base);
    await expect(page.locator(".brand .shop-wordmark")).toHaveAccessibleName(
      "Example Shop",
    );
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByLabel("Shop logo").setInputFiles("public/icon-192.png");
    await page.getByRole("button", { name: "Save shop" }).click();
    const logo = page.locator(".brand .shop-logo");
    await expect(logo).toHaveAccessibleName(shop.name);
    await expect(logo).toHaveJSProperty("naturalWidth", 192);
    await page.getByRole("button", { name: "Billing", exact: true }).click();
    await page.getByLabel("Customer name").click();
    await expect(page.getByLabel("Customer name")).toBeFocused();
    const watermark = () =>
      page.locator(".layout main").evaluate((el) => {
        const css = getComputedStyle(el, "::after");
        return [css.backgroundImage, css.pointerEvents];
      });
    assert.deepEqual(await watermark(), [
      'url("' + base + '/stitchbill-logo.png")',
      "none",
    ]);
    for (const width of [1366, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 768 });
      await expect(logo).toBeInViewport();
      await expect(page.locator(".platform-signature img")).toBeInViewport();
      assert.equal(await page.evaluate(() => document.body.scrollWidth), width);
    }
    await page.emulateMedia({ media: "print" });
    assert.equal((await watermark())[0], "none");
    await expect(page.locator(".platform-signature")).toBeHidden();

    const login = await browser.newPage({ serviceWorkers: "block" });
    await login.goto(base + "/shop/" + tenant.slug);
    await expect(login.locator(".client-login .shop-logo")).toHaveJSProperty(
      "naturalWidth",
      192,
    );
    await expect(login.locator(".platform-signature img")).toBeVisible();
    await login.route("**/site-logo", (route) => route.abort());
    await login.reload();
    await expect(login.locator(".shop-wordmark")).toHaveAccessibleName(
      tenant.name,
    );
  } finally {
    await browser.close();
  }
});

test("receive a purchase directly, with a new supplier, without posting on cancel", async () => {
  if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
    throw Error("Local tests only");
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    page.setDefaultTimeout(7000);
    const api = async (path, data) => {
      const res = await page.request.fetch(base + "/api/" + path, {
        method: data ? "POST" : "GET",
        data,
      });
      assert.ok(res.ok(), await res.text());
      return res.json();
    };
    await api("register", {
      business: "Clothing",
      shop: "Retail",
      branch: "Town",
      name: "Owner",
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
    });
    await api("master/product", {
      name: "Cotton shirt",
      category: "Shirts",
      department: "Men",
      variants: [
        {
          sku: "SHIRT-M",
          size: "M",
          colour: "Blue",
          price: 39900,
          cost: 25000,
          mrp: 55000,
          rate: 0,
          inclusive: true,
        },
      ],
    });
    const click = (name) =>
      page.getByRole("button", { name, exact: true }).click();
    await page.goto(base);
    await click("Purchase entry / return");
    const supplier = page.getByLabel("Supplier name");
    await expect(supplier).toHaveValue("");
    await supplier.fill("sunrise textiles");
    await expect(supplier).toHaveValue("Sunrise Textiles");
    await page.getByLabel("Address", { exact: true }).fill("market road");
    await page.getByLabel("Email", { exact: true }).fill("office@example.test");
    await page.getByLabel("GSTIN (optional)").fill("32ABCDE1234A1Z5");
    await page.getByLabel("Product and size").fill("SHIRT-M");
    await page.getByLabel("Product and size").press("Enter");
    const qty = page.getByLabel("Quantity SHIRT-M");
    await expect(qty).toBeFocused();
    await expect(page.getByLabel("Unit cost SHIRT-M")).toHaveValue("250.00");
    await qty.fill("1.5");
    await expect(
      page.getByRole("button", { name: "Receive stock" }),
    ).toBeDisabled();
    await qty.fill("10");
    await page.getByLabel("Unit cost SHIRT-M").fill("200");
    await page.getByLabel("Apply GST").check();
    await page.getByLabel("GST rate %").fill("5");
    const paid = page.getByLabel("Amount paid ₹");
    const status = page.locator(".buy-status");
    await expect(paid).toHaveValue("");
    await expect(status).toHaveText("Credit");
    await paid.fill("2100");
    await expect(status).toHaveText("Paid in full");
    await page.getByText("Extra charges & notes").click();
    await page.getByLabel(/Extra charges/).fill("2000");
    const allocation = page.getByLabel("How to record this charge");
    await expect(allocation).toHaveValue("stock");
    await allocation.selectOption("expense");
    await page.getByLabel("Notes", { exact: true }).fill("Delivery charges");
    await expect(page.locator(".buy-summary .buy-total")).toContainText(
      "₹4,100.00",
    );
    await expect(paid).toHaveValue("2100");
    await expect(status).toHaveText("Partial");
    await expect(page.locator(".buy-due")).toContainText("₹2,000.00");
    for (const value of ["4100.01", "-10", "100.001", "abc"]) {
      await paid.fill(value);
      await expect(
        page.getByRole("button", { name: "Receive stock" }),
      ).toBeDisabled();
      await expect(
        page.getByRole("button", { name: "Save draft" }),
      ).toBeDisabled();
    }
    await paid.fill("0");
    await expect(status).toHaveText("Credit");
    await expect(page.getByLabel("Paid by")).toHaveCount(0);
    await paid.fill("2000");
    await page.getByLabel("Paid by").selectOption("UPI");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await click("Receive stock");
    await expect(page.getByRole("dialog")).toContainText("₹4,100.00");
    await expect(page.getByRole("dialog")).toContainText("₹2,100.00");
    await expect(page.getByRole("dialog")).toContainText("Partial · UPI");
    await expect(page.getByRole("dialog")).toContainText("Separate expense");
    await click("Cancel");
    const before = await api("state");
    assert.equal(before.products[0].stock, 0);
    assert.equal(before.contacts.length, 0);
    assert.equal(
      (await api("purchase-drafts?branch=" + before.branch)).length,
      0,
    );
    await click("Receive stock");
    await click("OK, confirm receipt");
    await expect(page.getByText(/Stock received at Town/)).toBeVisible();
    const after = await api("state");
    assert.equal(after.products[0].stock, 10);
    const party = after.contacts.find((c) => c.kind === "supplier");
    assert.equal(party.balance, 210000);
    assert.equal(party.location, "Market Road");
    assert.equal(party.email, "office@example.test");
    assert.equal(party.gstin, "32ABCDE1234A1Z5");
    assert.equal(after.docs.filter((d) => d.kind === "receive").length, 1);
    assert.equal(after.payments[0].amount, 200000);
    assert.equal(after.payments[0].method, "UPI");
    assert.equal(after.products[0].stock_value, 210000);
    const expenses = await api(
      "spending-page?kind=expense&branch=" + after.branch,
    );
    assert.equal(expenses.items.length, 1);
    assert.equal(expenses.items[0].amount, 200000);
    assert.equal(
      expenses.items[0].purchase_number,
      after.docs.find((d) => d.kind === "receive").number,
    );
    await expect(page.locator(".buy-burst")).toHaveCount(1);
    await supplier.fill("sunrise textiles");
    await expect(
      page.getByText("Market Road", { exact: false }).last(),
    ).toBeVisible();
    await page.getByLabel("Product and size").fill("SHIRT-M");
    await page.getByLabel("Product and size").press("Enter");
    await expect(paid).toHaveValue("");
    await paid.fill("250.00");
    await expect(status).toHaveText("Paid in full");
    await expect(page.locator(".buy-due")).toContainText("₹0.00");
    await click("Receive stock");
    await click("OK, confirm receipt");
    await expect(page.getByText(/Stock received at Town/)).toBeVisible();
    const again = await api("state");
    assert.equal(again.contacts.length, 1);
    assert.equal(again.contacts[0].balance, 210000);
    assert.equal(again.products[0].stock, 11);
    await click("New supplier");
    await expect(page.getByLabel("GSTIN (optional)")).toBeVisible();
  } finally {
    await browser.close();
  }
});
