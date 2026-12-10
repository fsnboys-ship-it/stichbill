// Build and migrate an isolated local Worker before running the suite.
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
const folder = await mkdtemp(join(tmpdir(), "stich-test-"));
const env = {
  ...process.env,
  WRANGLER_SEND_METRICS: "false",
  XDG_CONFIG_HOME: folder,
};
const cli = resolve("node_modules/wrangler/bin/wrangler.js");
const run = (file, args) =>
  new Promise((ok, bad) => {
    const p = spawn(process.execPath, [file, ...args], {
      env,
      stdio: "inherit",
    });
    p.on("error", bad);
    p.on("exit", (code) =>
      code === 0 ? ok() : bad(Error("Process exited " + code)),
    );
  });
const probe = createServer();
await new Promise((ok) => probe.listen(0, "127.0.0.1", ok));
const port = probe.address().port;
await new Promise((ok) => probe.close(ok));
let server, exited;
try {
  await run(resolve("node_modules/typescript/bin/tsc"), []);
  await run(resolve("node_modules/vite/bin/vite.js"), ["build"]);
  await run(cli, [
    "d1",
    "migrations",
    "apply",
    "stich-local",
    "--local",
    "--persist-to",
    folder + "/state",
  ]);
  server = spawn(
    process.execPath,
    [
      cli,
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--persist-to",
      folder + "/state",
    ],
    { env, stdio: "ignore" },
  );
  exited = new Promise((ok) => server.once("exit", ok));
  env.STICH_TEST_URL = "http://127.0.0.1:" + port;
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(env.STICH_TEST_URL + "/api/state")).status === 401) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((ok) => setTimeout(ok, 200));
  }
  if (!ready) throw Error("Local Worker did not start");
  await run("--test", [
    "tests/browser.test.mjs",
    "tests/retail.test.mjs",
    "tests/readiness.test.mjs",
    "tests/extra.test.mjs",
    "tests/recovery.test.mjs",
    "tests/printing.test.mjs",
    "tests/measurements.test.mjs",
    "tests/campaign-cards.test.mjs",
  ]);
} finally {
  if (server) {
    server.kill();
    await exited;
  }
  await rm(folder, { recursive: true, force: true });
}
