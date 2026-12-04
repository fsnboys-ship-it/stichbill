// Stop Wrangler before copying its paired local D1 and R2 persistence directory.
import { cp, mkdir, access, stat } from "node:fs/promises";
import { resolve, join, relative, isAbsolute } from "node:path";
const [action, folder] = process.argv.slice(2),
  live = resolve(".wrangler/state"),
  target = resolve(folder ?? ".");
if (!folder || !["backup", "restore"].includes(action))
  throw Error("Use node scripts/backup.mjs backup|restore PATH");
const [source, dest] = action === "backup" ? [live, target] : [target, live];
function contains(a, b) {
  const rel = relative(a, b);
  return !rel || (!rel.startsWith("..") && !isAbsolute(rel));
}
if (contains(source, dest) || contains(dest, source))
  throw Error("Use separate folders");
if (
  !(await stat(join(source, "v3/d1"))
    .then((s) => s.isDirectory())
    .catch(() => false))
)
  throw Error("Source lacks local D1 state");
if (
  await access(dest)
    .then(() => true)
    .catch(() => false)
)
  throw Error(
    "Destination already exists. Choose an empty recovery workspace or new backup path.",
  );
await cp(source, dest, { recursive: true, force: false, errorOnExist: true });
console.log("Copied local Worker storage to", dest);
