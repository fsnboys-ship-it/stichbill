import { z } from "zod";
import {
  type Env,
  type User,
  permit,
  now,
  sql,
  rows,
  one,
  id,
  audit,
  fail,
  hex,
  label,
} from "./core";
export async function campaign(e: Env, u: User, input: unknown) {
  permit(u, "owner");
  const a = z
    .object({
      name: label,
      segment: z.enum([
        "repeat",
        "inactive",
        "birthday",
        "purchase",
        "anniversary",
        "group",
      ]),
      audience_group: z.string().trim().max(140).default(""),
      occasion: z
        .enum(["general", "festival", "new arrivals"])
        .default("general"),
      template: z.string().regex(/^[a-z0-9_]{1,128}$/),
      minimum: z.number().int().nonnegative().default(0),
    })
    .parse(input);
  const plan = await one(
    e,
    "select marketing from plans p join tenants t on p.id=t.plan where t.id=?",
    u.t,
  );
  if (!plan?.marketing) fail("Plan excludes campaigns", 403);
  const conditions = {
    repeat: "count(case when d.net_units>0 then 1 end)>=2",
    inactive:
      "max(case when d.net_units>0 then date(d.created,'+330 minutes') end)<date('now','+330 minutes','-90 days')",
    birthday: "substr(c.birthday,6)=strftime('%m-%d','now','+330 minutes')",
    purchase: "coalesce(sum(d.net),0)>=?",
    anniversary:
      "substr(c.anniversary,6)=strftime('%m-%d','now','+330 minutes')",
    group: "c.groupname=?",
  };
  if (a.segment === "group" && !a.audience_group)
    fail("Choose a customer group");
  const cid = id();
  await e.DB.batch([
    sql(
      e,
      "insert into campaigns(t,id,name,segment,template,audience_group,occasion) values(?,?,?,?,?,?,?)",
      u.t,
      cid,
      a.name,
      a.segment,
      a.template,
      a.audience_group,
      a.occasion,
    ),
    sql(
      e,
      `insert into messages(id,t,party,campaign,template,purpose,state) select hex(randomblob(16)),c.t,c.id,?,?,'promotion','queued' from contacts c left join (select sale.t,sale.party,sale.created,sale.total+coalesce((select sum(r.total) from docs r where r.t=sale.t and r.original=sale.id and r.kind in ('return','cancel')),0) net,(select sum(l.qty-l.used) from lines l where l.t=sale.t and l.doc=sale.id) net_units from docs sale where sale.kind='sale' and sale.t=?) d on d.t=c.t and d.party=c.id where c.t=? and c.kind='customer' and c.consent=1 and c.phone!='' group by c.id having ${conditions[a.segment]}`,
      cid,
      a.template,
      u.t,
      u.t,
      ...(a.segment === "purchase"
        ? [a.minimum]
        : a.segment === "group"
          ? [a.audience_group]
          : []),
    ),
    audit(e, u, "campaign", cid),
  ]);
  return { id: cid };
}
export async function dispatch(e: Env, send: typeof fetch = fetch) {
  if (!e.META_TOKEN || !e.META_VERSION || !e.META_PHONE) return;
  await sql(
    e,
    "update messages set state='review',detail='Worker interrupted during delivery' where state='sending' and next<?",
    now(),
  ).run();
  const work = await rows(
    e,
    "select m.* from messages m where m.state in ('queued','retry') and m.next<=? limit 20",
    now(),
  );
  for (const m of work) {
    const claimed = await one(
      e,
      "update messages set state='sending',attempt=attempt+1,next=? where id=? and state in ('queued','retry') returning id",
      now() + 600,
      m.id,
    );
    if (!claimed) continue;
    const recipient = await one(
      e,
      "select phone from contacts where t=? and id=? and consent=1 and phone!=''",
      m.t,
      m.party,
    );
    if (!recipient) {
      await sql(
        e,
        "update messages set state='opted-out' where id=?",
        m.id,
      ).run();
      continue;
    }
    try {
      const res = await send(
        "https://graph.facebook.com/" +
          e.META_VERSION +
          "/" +
          e.META_PHONE +
          "/messages",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + e.META_TOKEN,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: recipient.phone.replace(/^\+/, ""),
            type: "template",
            template: {
              name: m.template,
              language: { code: "en_US" },
              components: m.doc
                ? [
                    {
                      type: "body",
                      parameters: JSON.parse(m.parameters).map(
                        (text: string) => ({ type: "text", text }),
                      ),
                    },
                  ]
                : [],
            },
          }),
        },
      );
      const data: any = await res.json();
      if (res.ok && data.messages?.[0]?.id) {
        await sql(
          e,
          "update messages set state='sent',provider=? where id=?",
          data.messages[0].id,
          m.id,
        ).run();
      } else {
        await sql(
          e,
          "update messages set state=?,next=?,detail=? where id=?",
          res.status === 429 && m.attempt < 4 ? "retry" : "failed",
          now() + 600 * (m.attempt + 1),
          "Provider HTTP " + res.status,
          m.id,
        ).run();
      }
    } catch {
      await sql(
        e,
        "update messages set state='review',detail='Delivery uncertain' where id=?",
        m.id,
      ).run();
    }
  }
}
export async function webhook(e: Env, r: Request) {
  const q = new URL(r.url).searchParams;
  if (r.method === "GET") {
    if (!e.META_VERIFY || q.get("hub.verify_token") !== e.META_VERIFY)
      fail("Invalid verification", 403);
    return new Response(q.get("hub.challenge"));
  }
  if (!e.META_SECRET) fail("Messaging unavailable", 503);
  const body = await r.text(),
    enc = new TextEncoder(),
    key = await crypto.subtle.importKey(
      "raw",
      enc.encode(e.META_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
  const sig = r.headers.get("x-hub-signature-256") ?? "";
  if (
    !/^sha256=[0-9a-f]{64}$/.test(sig) ||
    !(await crypto.subtle.verify(
      "HMAC",
      key,
      Uint8Array.from(sig.slice(7).match(/../g)!, (x) => parseInt(x, 16)),
      enc.encode(body),
    ))
  )
    fail("Invalid signature", 403);
  for (const entry of JSON.parse(body).entry ?? [])
    for (const ch of entry.changes ?? []) {
      const v = ch.value;
      if (v.metadata?.phone_number_id !== e.META_PHONE) continue;
      for (const s of v.statuses ?? [])
        if (["sent", "delivered", "read", "failed"].includes(s.status))
          await sql(
            e,
            "update messages set state=? where provider=? and state!='read' and not (state='delivered' and ?='sent')",
            s.status,
            s.id,
            s.status,
          ).run();
      for (const m of v.messages ?? [])
        if (/^(stop|unsubscribe)$/i.test(m.text?.body?.trim() ?? ""))
          await sql(
            e,
            "update contacts set consent=0 where replace(phone,'+','')=?",
            m.from,
          ).run();
    }
  return new Response("OK");
}
