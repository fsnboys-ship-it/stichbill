import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
test("local backup and restore retains ledger and images", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "stich-recovery-")),
    tool = resolve("scripts/backup.mjs");
  try {
    const a = join(tmp, "a"),
      b = join(tmp, "b");
    await mkdir(join(a, ".wrangler/state/v3/d1"), { recursive: true });
    await mkdir(b);
    const db = new DatabaseSync(join(a, ".wrangler/state/v3/d1/sample.sqlite"));
    db.exec(
      "create table invoices(number text);insert into invoices values('SB-0000001')",
    );
    db.exec("create table files(id text, bytes blob)");
    db.prepare("insert into files values(?,?)").run(
      "logo",
      Buffer.from([137, 80, 78, 71]),
    );
    db.close();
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
    assert.deepEqual(
      restored.prepare("select bytes from files where id='logo'").get().bytes,
      new Uint8Array([137, 80, 78, 71]),
    );
    restored.close();
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
