import { businessDay } from "../shared/business-date";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { type Env, rows, one, fail } from "./core";
import { branchPrintingSettings } from "./printing";
export async function invoice(e: Env, t: string, id: string) {
  const doc = await one(e, "select * from docs where t=? and id=?", t, id);
  if (!doc) fail("Document unavailable", 404);
  const data = JSON.parse(doc.data);
  const lines = await rows(
    e,
    "select variant,used from lines where t=? and doc=?",
    t,
    id,
  );
  const used = new Map(lines.map((l) => [l.variant, l.used]));
  for (const i of data.items) i.usedRaw = used.get(i.variant) ?? 0;
  return {
    ...doc,
    data,
    payments: await rows(
      e,
      "select method,amount from payments where t=? and doc=? union all select 'store credit',-delta from wallet where t=? and doc=?",
      t,
      id,
      t,
      id,
    ),
  } as Record<string, any>;
}
const money = (n: number) => (n / 100).toFixed(2);
const escape = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function strings(d: Record<string, any>) {
  const { shop, contact, items, originalNumber, note } = d.data;
  return [
    shop.name,
    shop.branchName + " | " + shop.address,
    shop.phone ? "Phone " + shop.phone : "",
    shop.gstin ? "GSTIN " + shop.gstin : "",
    d.kind === "sale"
      ? shop.mode === "Regular"
        ? "Tax invoice"
        : "Bill of supply"
      : ({
          return: "Credit note",
          cancel: "Cancellation credit note",
          "purchase-return": "Debit note",
          "customer-payment": "Payment receipt",
        }[d.kind as string] ?? d.kind),
    d.number + "   " + businessDay(d.created),
    originalNumber ? "Reference " + originalNumber : "",
    contact?.name ?? "Walk-in customer",
    d.data.salesperson?.name ? "Salesperson " + d.data.salesperson.name : "",
    [contact?.location, contact?.state, contact?.gstin]
      .filter(Boolean)
      .join(" | "),
    ...items.flatMap((l: any) => [
      l.name + " | " + l.size + " / " + l.colour + " | " + l.sku,
      "HSN " +
        (l.hsn || "-") +
        "   " +
        l.qty +
        " x " +
        money(l.price) +
        "   GST " +
        (shop.mode === "Regular" ? l.rate / 100 : 0) +
        "%   Discount " +
        money(l.discount) +
        "   INR " +
        money(l.total),
    ]),
    "Taxable amount INR " + money(d.base),
    "CGST " +
      money(d.cgst) +
      "   SGST " +
      money(d.sgst) +
      "   IGST " +
      money(d.igst),
    "Total INR " + money(d.total),
    ...d.payments.map((p: any) => p.method + " INR " + money(p.amount)),
    "Credit adjustment INR " + money(d.credit),
    note,
    shop.note,
  ].filter(Boolean) as string[];
}
async function renderPDF(d: Record<string, any>, logo: string) {
  const lines = strings(d);

  const pdf = await PDFDocument.create(),
    font = await pdf.embedFont(StandardFonts.Helvetica);
  let page = pdf.addPage(),
    y = 790;
  if (logo) {
    const img = logo.startsWith("data:image/png")
      ? await pdf.embedPng(logo)
      : await pdf.embedJpg(logo);
    const size = img.scaleToFit(120, 44);
    page.drawImage(img, {
      x: 45,
      y: y - size.height,
      width: size.width,
      height: size.height,
    });
    y -= size.height + 12;
  }
  for (const line of lines) {
    const printable = Array.from(line)
      .map((c) => {
        try {
          font.encodeText(c);
          return c;
        } catch {
          return "?";
        }
      })
      .join("");
    for (const part of printable.match(/.{1,78}/g) ?? []) {
      if (y < 55) {
        page = pdf.addPage();
        y = 790;
      }
      page.drawText(part, { x: 45, y, size: 11, font });
      y -= 19;
    }
  }
  return new Response((await pdf.save()) as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="' + d.number + '.pdf"',
      "Cache-Control": "no-store",
    },
  });
}
export async function printDocument(
  e: Env,
  d: Record<string, any>,
  format: string,
) {
  const printing =
    format === "thermal"
      ? await branchPrintingSettings(e, d.t, d.branch)
      : null;
  const key = d.data.shop.logo;
  let logo = "";
  if (
    (!printing || printing.showLogo) &&
    typeof key === "string" &&
    /^[\w-]{36}$/.test(key)
  ) {
    const f = await one(
      e,
      "select content_type,bytes from files where t=? and id=?",
      d.t,
      key,
    );
    if (f) {
      const bytes = new Uint8Array(f.bytes);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 16384)
        bin += String.fromCharCode(...bytes.subarray(i, i + 16384));
      logo = "data:" + f.content_type + ";base64," + btoa(bin);
    }
  }
  if (format === "pdf") return renderPDF(d, logo);
  const { shop, contact, items, originalNumber, note } = d.data,
    title =
      d.kind === "sale"
        ? shop.mode === "Regular"
          ? "Tax invoice"
          : "Bill of supply"
        : ({
            return: "Credit note",
            cancel: "Cancellation credit note",
            "purchase-return": "Debit note",
            "customer-payment": "Payment receipt",
            "supplier-payment": "Supplier payment receipt",
          }[d.kind as string] ?? d.kind);
  const h = escape,
    summary = (name: string, n: number) =>
      "<div><span>" + name + "</span><b>" + money(n) + "</b></div>";
  const content =
    "<header>" +
    (logo ? '<img alt="" src="' + logo + '">' : "") +
    "<h1>" +
    h(shop.name) +
    "</h1><p>" +
    h(shop.branchName) +
    " · " +
    h(shop.address) +
    (shop.phone ? " · " + h(shop.phone) : "") +
    "</p><p>" +
    h(shop.state) +
    " " +
    (shop.gstin ? "GSTIN " + h(shop.gstin) : "") +
    "</p></header><section><h2>" +
    h(title) +
    "</h2><b>" +
    h(d.number) +
    "</b> · " +
    h(businessDay(d.created)) +
    (originalNumber ? "<p>Original " + h(originalNumber) + "</p>" : "") +
    "<p>Bill to " +
    h(contact?.name ?? "Walk-in customer") +
    (d.data.salesperson?.name
      ? " · Salesperson " + h(d.data.salesperson.name)
      : "") +
    "</p><p>" +
    h(
      [contact?.location, contact?.state, contact?.gstin]
        .filter(Boolean)
        .join(" · "),
    ) +
    "</p></section><table><thead><tr><th>Item</th><th>Qty</th><th>INR</th></tr></thead><tbody>" +
    items
      .map(
        (l: any) =>
          "<tr><td><b>" +
          h(l.name) +
          "</b><br>" +
          h(l.size) +
          " / " +
          h(l.colour) +
          "<br><small>" +
          h(l.sku) +
          " · HSN " +
          h(l.hsn || "–") +
          "<br>" +
          money(l.price) +
          " each · " +
          h(shop.mode === "Regular" ? l.rate / 100 : 0) +
          "% GST" +
          (l.discount ? " · Discount " + money(l.discount) : "") +
          "</small></td><td>" +
          h(l.qty) +
          "</td><td>" +
          money(l.total) +
          "</td></tr>",
      )
      .join("") +
    '</tbody></table><section class="totals">' +
    summary("Taxable value", d.base) +
    summary("CGST", d.cgst) +
    summary("SGST", d.sgst) +
    summary("IGST", d.igst) +
    summary("Total INR", d.total) +
    d.payments.map((p: any) => summary(h(p.method), p.amount)).join("") +
    (d.credit ? summary("Credit adjustment", d.credit) : "") +
    "</section><footer>" +
    h(note) +
    " " +
    h(shop.note) +
    "</footer>";
  const width = printing?.paperWidth;
  const copies = printing && d.kind === "sale" ? printing.copies : 1;
  // Roll length and paper selection are controlled by the printer driver.
  // Constrain contents to the chosen paper width minus the page margins.
  const thermalCSS = width
    ? `body{font-size:${width === 58 ? 10 : 11}px;margin:8px auto;padding:2mm}header{border-bottom-width:1px;padding-bottom:4px}h1{font-size:1.5em}h2{font-size:1.2em}h1,h2,p{margin:3px 0;overflow-wrap:anywhere}img{display:block;max-height:16mm;max-width:100%;object-fit:contain}table{table-layout:fixed;margin:6px 0}td,th{padding:3px 1px;overflow-wrap:anywhere}td:nth-child(2),th:nth-child(2){width:16%}td:last-child,th:last-child{width:29%}section{margin:6px 0}footer{padding-top:4px;overflow-wrap:anywhere}.thermal-copy + .thermal-copy{margin-top:12px}@media print{body{max-width:${width - 4}mm}.thermal-copy + .thermal-copy{break-before:page;page-break-before:always;margin-top:0}}`
    : "";
  const html =
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
    h(d.number) +
    "</title><style>@page{" +
    (width ? "margin:2mm" : "size:A4;margin:15mm") +
    "}*{box-sizing:border-box}body{font:14px system-ui;color:#19342d;margin:24px auto;padding:12px;max-width:" +
    (width ? width + "mm" : "780px") +
    "}header{border-bottom:3px solid #244c40;padding-bottom:12px}h1,h2,p{margin:6px 0}small{color:#485d53}img{max-height:64px;max-width:160px}table{border-collapse:collapse;width:100%;margin:18px 0}td,th{padding:8px 3px;text-align:right;border-bottom:1px solid #ddd}td:first-child,th:first-child{text-align:left}tr{break-inside:avoid}section{margin:18px 0}.totals>div{display:flex;justify-content:space-between;margin:4px 0}button{padding:9px 14px}footer{border-top:1px solid #aaa;padding-top:12px}" +
    thermalCSS +
    '@media print{button{display:none}body{margin:0;padding:0}}</style><button onclick="window.print()">Print invoice</button>' +
    (width
      ? `<main data-paper-width="${width}">${Array.from(
          { length: copies },
          (_, i) =>
            `<article class="thermal-copy" aria-label="Copy ${i + 1}">${content}</article>`,
        ).join("")}</main>`
      : content) +
    "</html>";
  return new Response(html, {
    headers: {
      "Content-Type": "text/html;charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
