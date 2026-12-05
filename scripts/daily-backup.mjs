// Run from the project root under the scheduler's dedicated account.
import { spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { statSync } from "node:fs";
const { STICH_BACKUP_DIR: dir, STICH_BACKUP_DB: database } = process.env;
if (!dir || !isAbsolute(dir) || !statSync(dir).isDirectory() || !database)
  throw Error(
    "Set STICH_BACKUP_DIR to an existing private backup directory and STICH_BACKUP_DB to the database name.",
  );
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const file = join(dir, database + "-" + timestamp + ".sbd1");
if (!/^[a-zA-Z0-9_-]+$/.test(database)) throw Error("Invalid database name");
const run = spawnSync(
  process.execPath,
  ["scripts/hosted-backup.mjs", "export", database, file],
  { stdio: "inherit" },
);
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
