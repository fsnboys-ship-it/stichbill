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

test("encrypted Wrangler D1 export restores into a separate empty local D1 and rejects a second restore", async () => {
  const dir = await mkdtemp(join(tmpdir(), "stich-export-")),
    config = join(dir, "wrangler.json"),
    archive = join(dir, "backup.sbd1");
  const { writeFile, readFile } = await import("node:fs/promises");
  const { randomBytes } = await import("node:crypto");
  const source = "stich-source-test",
    dest = "stich-restore-test-local";
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: dir,
    WRANGLER_SEND_METRICS: "false",
    STICH_REHEARSAL_LOCAL_CONFIG: config,
    STICH_BACKUP_KEY: randomBytes(32).toString("base64"),
  };
  const cli = resolve("node_modules/wrangler/bin/wrangler.js");
  const run = (...args) =>
    execFileSync(process.execPath, args, {
      env,
      stdio: "pipe",
      encoding: "utf8",
    });
  const tool = resolve("scripts/hosted-backup.mjs");
  try {
    await writeFile(
      config,
      JSON.stringify({
        name: "local-recovery-test",
        compatibility_date: "2026-10-01",
        d1_databases: [source, dest].map((name, i) => ({
          binding: i ? "DEST" : "SOURCE",
          database_name: name,
          database_id: crypto.randomUUID(),
          migrations_dir: resolve("migrations"),
        })),
      }),
    );
    run(
      cli,
      "d1",
      "migrations",
      "apply",
      "SOURCE",
      "--local",
      "--config",
      config,
    );
    run(
      cli,
      "d1",
      "execute",
      "SOURCE",
      "--local",
      "--config",
      config,
      "--command",
      `insert into tenants(id,name,expires) values('fixture','Private sample business',1000);
        insert into users values('u','fixture','restore@example.test','Operator','owner','salt','hash',1);
        insert into shops(t,id,name,address,state,mode,gstin,prefix) values('fixture','s','Shop','','','Unregistered','','SB');
        insert into branches values('fixture','b','s','Branch');
        insert into docs(t,id,branch,kind,seq,number,actor,idem,fingerprint,total,base,cgst,sgst,igst,data) values('fixture','sale','b','sale',1,'SB-001','u','k','f',15000,15000,0,0,0,'{"items":[]}');
        insert into payments values('fixture','sale','cash',15000);
        insert into files(t,id,content_type,bytes) values('fixture','logo','image/png',X'89504E47');`,
    );
    env.STICH_BACKUP_DB = source;
    env.STICH_BACKUP_DIR = dir;
    run(resolve("scripts/daily-backup.mjs"));
    const { readdir, rename } = await import("node:fs/promises");
    const generated = (await readdir(dir)).find(
      (f) => f.startsWith(source + "-") && f.endsWith(".sbd1"),
    );
    assert.ok(generated);
    await rename(join(dir, generated), archive);
    assert.ok(
      !(await readFile(archive)).includes(
        Buffer.from("Private sample business"),
      ),
    );
    assert.match(run(tool, "rehearse", dest, archive), /Verified restored/);
    assert.throws(() => run(tool, "rehearse", dest, archive), /must be empty/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
