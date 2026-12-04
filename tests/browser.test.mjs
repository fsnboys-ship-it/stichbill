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
