import { z } from "zod";
import { normalizeOfferCode, offerCodePattern } from "../shared/campaign-card";
import { businessDay, dateBoundary } from "../shared/business-date";
import { type Env, type User, branch, fail, permit, rows } from "./core";

export const optionalOfferCode = z
  .string()
  .max(80)
  .transform(normalizeOfferCode)
  .pipe(
    z.union([
      z.literal(""),
      z
        .string()
        .regex(
          offerCodePattern,
          "Enter 1–24 letters, digits, hyphens or underscores.",
        ),
    ]),
  )
  .transform((code) => code || undefined)
  .optional();

export async function campaignRedemptions(e: Env, u: User, url: URL) {
  permit(u, "owner", "manager");
  const b = z.uuid().parse(url.searchParams.get("branch"));
  const from = z.iso
    .date()
    .parse(url.searchParams.get("from") ?? businessDay());
  const to = z.iso.date().parse(url.searchParams.get("to") ?? businessDay());
  if (to < from) fail("Report end date must not precede start date");
  await branch(e, u, b);
  return rows(
    e,
    "select c.id campaign,c.name,cc.code,count(*) redemptions,sum(d.total) sales_paise " +
      "from campaign_redemptions r join campaign_cards cc on cc.t=r.t and cc.campaign=r.campaign " +
      "join campaigns c on c.t=cc.t and c.id=cc.campaign " +
      "join docs d on d.t=r.t and d.id=r.doc and d.branch=cc.branch " +
      "where r.t=? and cc.branch=? and d.kind='sale' and d.created>=? and d.created<? " +
      "group by c.id,c.name,cc.code order by redemptions desc,c.name",
    u.t,
    b,
    dateBoundary(from),
    dateBoundary(to, true),
  );
}
