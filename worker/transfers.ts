import { scaledQuantity } from "../shared/quantity";
import { z } from "zod";
import {
  branch,
  permit,
  fail,
  audit,
  rows,
  one,
  sql,
  type Env,
  type User,
} from "./core";
import { post } from "./finance";

export async function pendingTransfers(e: Env, u: User, destination: string) {
  permit(u, "owner", "manager");
  await branch(e, u, destination);
  const list = await rows(
    e,
    "select r.id,b.name source,r.created,r.payload from transfer_requests r join branches b on b.t=r.t and b.id=r.source where r.t=? and r.destination=? and r.doc is null order by r.created",
    u.t,
    destination,
  );
  return list.map(({ payload, ...r }) => ({
    ...r,
    lines: JSON.parse(payload).lines,
  }));
}

export async function requestTransfer(e: Env, u: User, data: unknown) {
  permit(u, "owner", "manager");
  const d = z
    .object({
      key: z.uuid(),
      branch: z.uuid(),
      destination: z.uuid(),
      note: z.string().max(400).default(""),
      lines: z
        .array(
          z.object({
            variant: z.uuid(),
            qty: z.number().positive().max(100000),
          }),
        )
        .min(1)
        .max(100),
    })
    .parse(data);
  await branch(e, u, d.branch);
  if (
    !(await one(
      e,
      "select id from branches where t=? and id=?",
      u.t,
      d.destination,
    ))
  )
    fail("Destination unavailable", 404);
  if (d.branch === d.destination) fail("Choose a different destination");
  const payload = JSON.stringify(d);
  const prior = await one(
    e,
    "select actor,payload from transfer_requests where t=? and id=?",
    u.t,
    d.key,
  );
  if (prior) {
    if (prior.actor !== u.id || prior.payload !== payload)
      fail("Transfer key already used", 409);
    return { id: d.key };
  }
  if (new Set(d.lines.map((l) => l.variant)).size !== d.lines.length)
    fail("Choose each variant once");
  for (const l of d.lines) {
    const v = await one(
      e,
      "select coalesce(pd.scale,1) scale,coalesce(s.qty,0) qty from variants v left join product_details pd on pd.t=v.t and pd.product=v.product left join stock s on s.t=v.t and s.variant=v.id and s.branch=? where v.t=? and v.id=?",
      d.branch,
      u.t,
      l.variant,
    );
    if (!v || scaledQuantity(l.qty, v.scale) > v.qty)
      fail("Insufficient source stock", 409);
  }
  await e.DB.batch([
    sql(
      e,
      "insert into transfer_requests(t,id,source,destination,actor,payload) values(?,?,?,?,?,?)",
      u.t,
      d.key,
      d.branch,
      d.destination,
      u.id,
      payload,
    ),
    audit(e, u, "requested stock transfer", d.key),
  ]);
  return { id: d.key };
}

export async function acceptTransfer(e: Env, u: User, id: string) {
  permit(u, "owner", "manager");
  const r = await one(
    e,
    "select * from transfer_requests where t=? and id=?",
    u.t,
    id,
  );
  if (!r) fail("Transfer unavailable", 404);
  await branch(e, u, r.destination);
  if (r.doc) return { id: r.doc };
  // Use the sender's current source authority and record the receiver in the same batch.
  const sender = await one(
    e,
    "select id,t,role from users where t=? and id=? and active=1 and role in ('owner','manager')",
    u.t,
    r.actor,
  );
  if (!sender) fail("Sender no longer has transfer access", 403);
  const batch: D1PreparedStatement[] = [];
  try {
    const result = await post(
      e,
      sender as User,
      { ...JSON.parse(r.payload), kind: "transfer" },
      batch,
      undefined,
      u,
    );
    batch.push(
      sql(
        e,
        "update transfer_requests set doc=? where t=? and id=? and doc is null",
        result.id,
        u.t,
        id,
      ),
      sql(e, "insert into checks values(changes()=1)"),
      sql(e, "delete from checks"),
      audit(e, u, "accepted stock transfer", id),
    );
    await e.DB.batch(batch);
    return { id: result.id };
  } catch (error) {
    const saved = await one(
      e,
      "select doc from transfer_requests where t=? and id=?",
      u.t,
      id,
    );
    if (saved?.doc) return { id: saved.doc };
    throw error;
  }
}
