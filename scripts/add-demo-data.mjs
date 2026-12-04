import { createHash } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";

const site = "https://stich-bill-retail.fsnboys-stichbill-2026.workers.dev";
const styles = [
  ["TEE", "Cotton T-shirt", "T-shirts", "Navy", 399, 200],
  ["KUR", "Printed Kurta", "Kurtas", "Green", 799, 450],
  ["SHI", "Linen Shirt", "Shirts", "Sand", 999, 600],
];

export async function addDemoData(api, branch) {
  const load = () => api("state?branch=" + branch);
  const initial = await load();
  const items = [];
  for (const [code, title, category, colour, price, cost] of styles) {
    const name = "Demo " + title;
    const variants = ["M", "L"].map((size) => ({
      sku: "SB-DEMO-" + code + "-" + size,
      size,
      colour,
      price: price * 100,
      mrp: price * 100,
      cost: cost * 100,
      rate: 0,
      inclusive: true,
    }));
    const matches = variants.map((v) =>
      initial.products.find((p) => p.sku === v.sku),
    );
    if (matches.some(Boolean)) {
      if (
        !matches.every(
          (p, i) =>
            p?.name === name &&
            p.size === variants[i].size &&
            p.brand === "StitchBill Demo",
        )
      )
        throw Error(
          "A sample SKU already belongs to a different item: " + code,
        );
    } else {
      await api("master/product", {
        name,
        category,
        department: "Clothing",
        brand: "StitchBill Demo",
        variants,
      });
    }
    items.push(...variants);
  }
  for (const [kind, name, email] of [
    ["customer", "Demo Asha", "asha@example.test"],
    ["customer", "Demo Ravi", "ravi@example.test"],
    ["supplier", "Demo Textile Mills", "mills@example.test"],
  ]) {
    if (
      !initial.contacts.some(
        (c) => c.kind === kind && c.name === name && c.email === email,
      )
    )
      await api("master/contact", { kind, name, email, consent: false });
  }
  const state = await load();
  const lines = items.map(({ sku }) => ({
    variant: state.products.find((p) => p.sku === sku).id,
    qty: 5,
  }));
  // The document API accepts a UUID. Reuse the same one when retrying this branch.
  const hash = createHash("sha256")
    .update("stitchbill-demo-opening-v1/" + branch)
    .digest("hex");
  const key = [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "4" + hash.slice(13, 16),
    "8" + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join("-");
  await api("doc", {
    key,
    kind: "opening",
    branch,
    lines,
    note: "Opening stock for demo products",
  });
  const final = await load();
  return final.products.filter((p) => items.some((v) => v.sku === p.sku));
}

async function main() {
  let muted = false,
    cookie = "";
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!muted) process.stdout.write(chunk, encoding);
      done();
    },
  });
  if (!process.stdin.isTTY)
    throw Error("Open an interactive PowerShell window.");
  const prompt = createInterface({
    input: process.stdin,
    output,
    terminal: true,
  });
  async function api(path, body) {
    const response = await fetch(site + "/api/" + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      headers: { "content-type": "application/json", cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok)
      throw Error(data.error || "Request failed (" + response.status + ")");
    if (path === "login")
      cookie = response.headers.get("set-cookie").split(";")[0];
    return data;
  }
  try {
    const email = (
      await prompt.question("StitchBill owner or manager email: ")
    ).trim();
    process.stdout.write("StitchBill password (hidden): ");
    muted = true;
    const password = await prompt.question("");
    muted = false;
    console.log();
    await api("login", { email, password });
    const s = await api("state");
    if (!["owner", "manager"].includes(s.user.role))
      throw Error("Please use a shop owner or manager login.");
    s.branches.forEach((b, i) =>
      console.log(i + 1 + ". " + b.shopName + " / " + b.name),
    );
    const choice = await prompt.question(
      "Choose a branch number for the demo stock: ",
    );
    const branch = s.branches[Number(choice) - 1];
    if (!branch) throw Error("No branch selected.");
    const products = await addDemoData(api, branch.id);
    console.table(
      products.map((p) => ({
        product: p.name,
        size: p.size,
        available: p.stock,
      })),
    );
    console.log(
      "Ready. Open Billing > New bill in " + branch.name + " and search Demo.",
    );
  } finally {
    prompt.close();
    if (cookie) await api("logout", {}).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
