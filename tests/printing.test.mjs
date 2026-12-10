import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

const base = process.env.STICH_TEST_URL;
if (
  !base ||
  !["localhost", "127.0.0.1", "[::1]"].includes(new URL(base).hostname)
)
  throw Error("Use isolated local Worker");

const key = () => crypto.randomUUID();
const account = () => ({
  name: "Test person",
  business: "Sample Stitch Studio",
  shop: "Sample Shop",
  branch: "Central",
  email: key() + "@example.test",
  password: key(),
});

test("branch printing settings survive branch switches and apply only to the issuing branch", async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROMIUM_PATH ??
      (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
    args: ["--no-sandbox"],
  });
  try {
    const owner = await browser.newContext();
    const manager = await browser.newContext();
    const outsider = await browser.newContext();
    const cashier = await browser.newContext();
    const api = async (ctx, path, body, status = 200) => {
      const r = await ctx.request.fetch(base + "/api/" + path, {
        method: body !== undefined ? "POST" : "GET",
        data: body,
      });
      if (r.status() !== status)
        assert.equal(r.status(), status, path + ": " + (await r.text()));
      return r;
    };
    const own = account();
    const page = await owner.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(base);
    await page
      .getByRole("button", { name: "Create a business account" })
      .click();
    for (const [label, value] of Object.entries({
      "Business name": own.business,
      "Your name": own.name,
      "Shop name": own.shop,
      "First branch": own.branch,
      Email: own.email,
      "Password (12+ characters)": own.password,
    }))
      await page.getByLabel(label, { exact: true }).fill(value);
    await page
      .getByRole("button", { name: "Create shop and open billing" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Billing", exact: true }),
    ).toBeVisible();
    const state = await (await api(owner, "state")).json();
    const central = state.branch;
    const second = (
      await (
        await api(owner, "master/branch", {
          shop: state.shop.id,
          name: "West",
        })
      ).json()
    ).id;
    const onSecond = () => "printing-settings?branch=" + second;
    const onCentral = () => "printing-settings?branch=" + central;
    const defaults = { paperWidth: 80, copies: 1, showLogo: true };
    assert.deepEqual(await (await api(owner, onCentral())).json(), defaults);
    assert.deepEqual(await (await api(owner, onSecond())).json(), defaults);

    const creds = account();
    await api(owner, "master/staff", {
      ...creds,
      active: true,
      role: "manager",
      branches: [central],
    });
    await api(manager, "login", creds);
    await api(manager, onCentral());
    await api(manager, onSecond(), undefined, 403);
    await api(
      manager,
      "printing-settings",
      { ...defaults, branch: second },
      403,
    );
    await api(outsider, "register", account());
    await api(outsider, onCentral(), undefined, 403);

    const cash = account();
    await api(owner, "master/staff", {
      ...cash,
      role: "cashier",
      active: true,
      branches: [central],
    });
    await api(cashier, "login", cash);
    await api(
      cashier,
      "printing-settings",
      { ...defaults, branch: central },
      403,
    );
    for (const invalid of [
      { paperWidth: 74 },
      { copies: 0 },
      { copies: 4 },
      { showLogo: "true" },
    ])
      await api(
        owner,
        "printing-settings",
        { ...defaults, branch: central, ...invalid },
        400,
      );

    await page.reload();
    const chooseBranch = page.locator("main > header").getByRole("combobox");
    await chooseBranch.selectOption(central);
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Printing", exact: true }).click();
    const width = page.getByLabel("Paper width");
    const copies = page.getByLabel("Copies per sale");
    const logoToggle = page.getByLabel("Show shop logo");
    await expect(logoToggle).toBeChecked();
    await width.selectOption("58");
    await copies.selectOption("3");
    await logoToggle.uncheck();
    await page.getByRole("button", { name: "Save printing settings" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved");
    const narrow = { paperWidth: 58, copies: 3, showLogo: false };
    assert.deepEqual(await (await api(owner, onCentral())).json(), narrow);
    assert.deepEqual(
      await (
        await api(manager, "printing-settings", { ...narrow, branch: central })
      ).json(),
      narrow,
    );
    await chooseBranch.selectOption(second);
    await expect(width).toHaveValue("80");
    await expect(copies).toHaveValue("1");
    await expect(logoToggle).toBeChecked();
    await copies.selectOption("2");
    await page.getByRole("button", { name: "Save printing settings" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved");
    await chooseBranch.selectOption(central);
    await expect(width).toHaveValue("58");
    await expect(copies).toHaveValue("3");
    await expect(logoToggle).not.toBeChecked();

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZlCMAAAAASUVORK5CYII=",
      "base64",
    );
    const upload = await owner.request.post(base + "/api/file", {
      data: png,
      headers: { "Content-Type": "image/png" },
    });
    assert.equal(upload.status(), 200);
    await api(owner, "master/shop", {
      ...state.shop,
      logo: (await upload.json()).id,
    });
    await api(owner, "master/product", {
      name: "Test linen shirt",
      category: "Shirts",
      department: "Men",
      variants: [
        {
          sku: "PRINT-M",
          size: "M",
          colour: "",
          price: 39900,
          mrp: 39900,
          cost: 15000,
          rate: 0,
          inclusive: true,
        },
      ],
    });
    const variant = (await (await api(owner, "state")).json()).products[0].id;
    const sales = [];
    for (const branch of [central, second]) {
      await api(owner, "doc", {
        branch,
        key: key(),
        kind: "opening",
        lines: [{ variant, qty: 2 }],
      });
      sales.push(
        await (
          await api(owner, "doc", {
            branch,
            key: key(),
            kind: "sale",
            lines: [{ variant, qty: 1 }],
            payments: [{ method: "cash", amount: 39900 }],
          })
        ).json(),
      );
    }
    await page.getByRole("button", { name: "Billing", exact: true }).click();
    await page
      .getByRole("button", { name: "Sales history", exact: true })
      .click();
    await page
      .getByRole("row")
      .filter({ hasText: sales[0].number })
      .getByRole("button", { name: "Open" })
      .click();
    const printPage = owner.waitForEvent("page");
    await page.getByRole("link", { name: "Print Thermal" }).click();
    const receipt = await printPage;
    await expect(receipt.locator("main")).toHaveAttribute(
      "data-paper-width",
      "58",
    );
    await expect(receipt.locator("article.thermal-copy")).toHaveCount(3);
    const screenMaxWidth = await receipt
      .locator("body")
      .evaluate((body) => parseFloat(getComputedStyle(body).maxWidth));
    assert.ok(Math.abs(screenMaxWidth - (58 * 96) / 25.4) < 0.1);
    await expect(receipt.locator("article img")).toHaveCount(0);
    for (const copy of await receipt.locator("article").all()) {
      await expect(copy).toContainText(sales[0].number);
      await expect(copy).toContainText("399.00");
    }
    await receipt.emulateMedia({ media: "print" });
    const ends = await receipt
      .locator("article")
      .evaluateAll((articles) =>
        articles.map((article) => getComputedStyle(article).breakBefore),
      );
    assert.deepEqual(ends, ["auto", "page", "page"]);
    const pages = await PDFDocument.load(
      await receipt.pdf({ width: "58mm", height: "160mm" }),
    );
    assert.equal(pages.getPageCount(), 3);

    const wide = await api(owner, "invoice/" + sales[1].id + "?format=thermal");
    const wideHTML = await wide.text();
    assert.match(wideHTML, /data-paper-width="80"/);
    assert.match(wideHTML, /max-width:80mm/);
    assert.equal(wideHTML.match(/class="thermal-copy"/g)?.length, 2);
    assert.equal(wideHTML.match(/src="data:image\/png/g)?.length, 2);
    const a4 = await (
      await api(owner, "invoice/" + sales[0].id + "?format=a4")
    ).text();
    assert.match(a4, /size:A4/);
    assert.equal(a4.match(/src="data:image\/png/g)?.length, 1);
    assert.doesNotMatch(a4, /data-paper-width|class="thermal-copy"/);
    const a4pdf = await api(owner, "invoice/" + sales[0].id + "?format=pdf");
    assert.equal(
      (await PDFDocument.load(await a4pdf.body())).getPageCount(),
      1,
    );
    for (const sale of sales) {
      const persisted = await (await api(owner, "invoice/" + sale.id)).json();
      assert.equal(persisted.number, sale.number);
      assert.equal(persisted.total, 39900);
    }
    const existingCashierPrint = await api(
      cashier,
      "invoice/" + sales[0].id + "?format=thermal",
    );
    assert.match(await existingCashierPrint.text(), /data-paper-width="58"/);
  } finally {
    await browser.close();
  }
});
