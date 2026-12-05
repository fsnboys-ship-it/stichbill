// Encrypted D1 logical export and recovery rehearsal into a dedicated empty D1.
import { execFileSync } from "node:child_process";
import {
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHash,
} from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
const [command, target, archive] = process.argv.slice(2);
const secret = Buffer.from(process.env.STICH_BACKUP_KEY ?? "", "base64");
if (
  secret.length !== 32 ||
  !archive ||
  !["export", "rehearse"].includes(command)
)
  throw Error(
    "Set STICH_BACKUP_KEY to a private base64-encoded 32-byte key. Usage: node scripts/hosted-backup.mjs export|rehearse DATABASE ARCHIVE",
  );
if (!/^[a-zA-Z0-9_-]+$/.test(target)) throw Error("Invalid database name");
if (
  command === "rehearse" &&
  (!target.startsWith("stich-restore-test-") ||
    target === process.env.STICH_PRODUCTION_DB)
)
  throw Error("Restoration requires a dedicated stich-restore-test-* database");
const dir = mkdtempSync(join(tmpdir(), "stich-d1-"));
chmodSync(dir, 0o700);
const dump = join(dir, "database.sql"),
  cli = resolve("node_modules/wrangler/bin/wrangler.js");
const local = process.env.STICH_REHEARSAL_LOCAL_CONFIG;
function wrangler(...args) {
  if (local) {
    args = args.map((a) => (a === "--remote" ? "--local" : a));
    args.push("--config", local);
  }
  return execFileSync(process.execPath, [cli, "d1", ...args], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
}
const baseCheck =
  "select (select count(*) from tenants) tenants,(select count(*) from docs) documents,(select coalesce(sum(total),0) from docs) signed_totals,(select count(*) from lines) lines,(select coalesce(sum(qty),0) from stock) stock_units,(select coalesce(sum(amount),0) from payments) payments,(select coalesce(sum(amount),0) from outgoings where not voided) spending,(select coalesce(sum(length(bytes)),0) from files) image_bytes,(select coalesce(sum(credit),0) from docs) outstanding";
function query(q) {
  return JSON.parse(
    wrangler("execute", target, "--remote", "--command", q, "--json"),
  )[0].results;
}
function verifySnapshot(clear) {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("begin;pragma defer_foreign_keys=on;");
    db.exec(clear.toString());
    db.exec("commit");
    let check = baseCheck;
    for (const [table, expression, alias] of [
      ["expense_receipts", "length(bytes)", "receipt_bytes"],
      ["stock_values", "value", "inventory_value"],
      ["wallet", "delta", "wallet_balance"],
    ]) {
      if (
        db
          .prepare("select 1 from sqlite_master where type='table' and name=?")
          .get(table)
      ) {
        check +=
          ", (select coalesce(sum(" +
          expression +
          "),0) from " +
          table +
          ") " +
          alias;
      }
    }
    const expected = db.prepare(check).get();
    if (
      db.prepare("pragma foreign_key_check").all().length ||
      db.prepare("pragma integrity_check").get().integrity_check !== "ok"
    )
      throw Error("Snapshot integrity check failed");
    return { check, expected };
  } finally {
    db.close();
  }
}
try {
  if (command === "export") {
    wrangler(
      "export",
      target,
      "--remote",
      "--skip-confirmation",
      "--output",
      dump,
    );
    const clear = readFileSync(dump),
      nonce = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", secret, nonce);
    verifySnapshot(clear);
    const encrypted = Buffer.concat([cipher.update(clear), cipher.final()]);
    writeFileSync(
      archive,
      Buffer.concat([
        Buffer.from("SBD1v1"),
        nonce,
        cipher.getAuthTag(),
        encrypted,
      ]),
      { flag: "wx", mode: 0o600 },
    );
    console.log("Encrypted database export saved.");
  } else {
    const file = readFileSync(archive);
    if (file.subarray(0, 6).toString() !== "SBD1v1")
      throw Error("Invalid archive");
    const decrypt = createDecipheriv(
      "aes-256-gcm",
      secret,
      file.subarray(6, 18),
    );
    decrypt.setAuthTag(file.subarray(18, 34));
    const clear = Buffer.concat([
      decrypt.update(file.subarray(34)),
      decrypt.final(),
    ]);
    // Compare against the exact exported snapshot, even if production has moved on.
    const { check, expected } = verifySnapshot(clear);
    if (
      query(
        "select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not like '_cf_%'",
      ).length
    )
      throw Error("Restore target must be empty");
    writeFileSync(dump, clear, { mode: 0o600 });
    wrangler("execute", target, "--remote", "--file", dump, "--yes");
    const actual = query(check)[0];
    if (
      Object.keys(expected).some((k) => expected[k] !== actual[k]) ||
      query("pragma foreign_key_check").length
    )
      throw Error("Restore verification failed");
    console.log(
      "Verified restored document, stock, ledger and image controls. Snapshot SHA-256",
      createHash("sha256").update(clear).digest("hex"),
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
