// Cloudflare Workers Builds supplies the account and deployment credentials.
import { writeFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
const database_id = process.env.STICH_D1_ID;
if (
  !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(database_id ?? "") ||
  database_id === "00000000-0000-4000-8000-000000000001"
)
  throw Error("Set STICH_D1_ID to your Cloudflare D1 database ID.");
const config = ".wrangler.production.json";
const run = (...args) =>
  execFileSync(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", ...args, "--config", config],
    { stdio: "inherit" },
  );
try {
  writeFileSync(
    config,
    JSON.stringify({
      name: "stich-bill-retail",
      main: "worker/index.ts",
      compatibility_date: "2026-10-01",
      workers_dev: true,
      assets: {
        directory: "./dist",
        binding: "ASSETS",
        not_found_handling: "single-page-application",
        run_worker_first: ["/api/*", "/i/*"],
      },
      d1_databases: [
        {
          binding: "DB",
          database_id,
          database_name: "stich-bill-retail",
          migrations_dir: "migrations",
        },
      ],
      triggers: { crons: ["*/10 * * * *"] },
    }),
  );
  if (process.argv.includes("--dry-run")) run("deploy", "--dry-run");
  else {
    run("d1", "migrations", "apply", "DB", "--remote");
    run("deploy");
  }
} finally {
  rmSync(config, { force: true });
}
