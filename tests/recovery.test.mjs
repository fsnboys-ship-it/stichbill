import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
test("local backup and restore retains ledger and object files", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "stich-recovery-")),
    tool = resolve("scripts/backup.mjs");
  try {
    const a = join(tmp, "a"),
      b = join(tmp, "b");
    await mkdir(join(a, ".wrangler/state/v3/d1"), { recursive: true });
    await mkdir(join(a, ".wrangler/state/v3/r2"), { recursive: true });
    await mkdir(b);
    const db = new DatabaseSync(join(a, ".wrangler/state/v3/d1/sample.sqlite"));
    db.exec(
      "create table invoices(number text);insert into invoices values('SB-0000001')",
    );
    db.close();
    await writeFile(join(a, ".wrangler/state/v3/r2/logo"), "sample object");
    execFileSync(process.execPath, [tool, "backup", join(tmp, "copy")], {
      cwd: a,
    });
    execFileSync(process.execPath, [tool, "restore", join(tmp, "copy")], {
      cwd: b,
    });
    const restored = new DatabaseSync(
      join(b, ".wrangler/state/v3/d1/sample.sqlite"),
    );
    assert.equal(
      restored.prepare("select number from invoices").get().number,
      "SB-0000001",
    );
    restored.close();
    assert.equal(
      await readFile(join(b, ".wrangler/state/v3/r2/logo"), "utf8"),
      "sample object",
    );
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
