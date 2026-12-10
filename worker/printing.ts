import { z } from "zod";
import { type Env, type User, branch, one, permit, sql } from "./core";

const settings = z.object({
  paperWidth: z.literal([58, 80]),
  copies: z.literal([1, 2, 3]),
  showLogo: z.boolean(),
});
const update = settings.extend({ branch: z.uuid() });

export async function branchPrintingSettings(
  e: Env,
  tenant: string,
  branchId: string,
): Promise<z.infer<typeof settings>> {
  const stored = await one(
    e,
    "select paper_width,copies,show_logo from branch_printing_settings where t=? and branch=?",
    tenant,
    branchId,
  );
  return stored
    ? settings.parse({
        paperWidth: stored.paper_width,
        copies: stored.copies,
        showLogo: stored.show_logo === 1,
      })
    : { paperWidth: 80, copies: 1, showLogo: true };
}

export async function getPrintingSettings(e: Env, u: User, rawBranch: unknown) {
  permit(u, "owner", "manager");
  const b = z.uuid().parse(rawBranch);
  await branch(e, u, b);
  return branchPrintingSettings(e, u.t, b);
}

export async function setPrintingSettings(e: Env, u: User, body: unknown) {
  permit(u, "owner", "manager");
  const { branch: b, paperWidth, copies, showLogo } = update.parse(body);
  await branch(e, u, b);
  await sql(
    e,
    "insert into branch_printing_settings(t,branch,paper_width,copies,show_logo) values(?,?,?,?,?) on conflict(t,branch) do update set paper_width=excluded.paper_width,copies=excluded.copies,show_logo=excluded.show_logo where paper_width<>excluded.paper_width or copies<>excluded.copies or show_logo<>excluded.show_logo",
    u.t,
    b,
    paperWidth,
    copies,
    Number(showLogo),
  ).run();
  return { paperWidth, copies, showLogo };
}
