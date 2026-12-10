import { z } from "zod";
import { cardDesigns, type CardDesign } from "../shared/campaign-card";
import { optionalOfferCode } from "./campaign-redemptions";
import {
  type Env,
  type User,
  permit,
  branch,
  digest,
  now,
  sql,
  rows,
  one,
  id,
  audit,
  fail,
  label,
} from "./core";

const templateName = z.string().regex(/^[a-z0-9_]{1,128}$/);
const audience = z.object({
  segment: z.enum([
    "repeat",
    "inactive",
    "birthday",
    "purchase",
    "anniversary",
    "group",
  ]),
  audience_group: z.string().trim().max(140).default(""),
  occasion: z.enum(["general", "festival", "new arrivals"]).default("general"),
  minimum: z.number().int().nonnegative().default(0),
});
const cardAudience = audience.extend({
  segment: z.enum(["birthday", "group"]),
  branch: z.uuid(),
});
const campaignInput = audience.extend({
  name: label,
  template: templateName.optional(),
  card: z
    .object({
      branch: z.uuid(),
      design: z.enum(cardDesigns),
      offer: z.string().trim().min(1).max(120),
      code: optionalOfferCode,
      image: z.uuid(),
      key: z.uuid(),
      expectedEligible: z.number().int().positive(),
    })
    .optional(),
});
async function marketingAccess(e: Env, u: User) {
  permit(u, "owner");
  const plan = await one(
    e,
    "select marketing from plans p join tenants t on p.id=t.plan where t.id=?",
    u.t,
  );
  if (!plan?.marketing) fail("Plan excludes campaigns", 403);
}
function segmentQuery(t: string, a: z.output<typeof audience>, b?: string) {
  if (a.segment === "group" && !a.audience_group)
    fail("Choose a customer group");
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
  return {
    query:
      "select c.t,c.id from contacts c left join " +
      "(select sale.t,sale.party,sale.created,sale.total+coalesce((select sum(r.total) from docs r where r.t=sale.t and r.original=sale.id and r.kind in ('return','cancel')),0) net,(select sum(l.qty-l.used) from lines l where l.t=sale.t and l.doc=sale.id) net_units from docs sale where sale.kind='sale' and sale.t=?" +
      (b ? " and sale.branch=?" : "") +
      ") d on d.t=c.t and d.party=c.id where c.t=? and c.kind='customer' and c.consent=1 and c.phone!='' group by c.t,c.id having " +
      conditions[a.segment],
    args: [
      t,
      ...(b ? [b] : []),
      t,
      ...(a.segment === "purchase"
        ? [a.minimum]
        : a.segment === "group"
          ? [a.audience_group]
          : []),
    ],
  };
}
export async function campaignEligibility(e: Env, u: User, input: unknown) {
  await marketingAccess(e, u);
  const a = cardAudience.parse(input);
  await branch(e, u, a.branch);
  const { query, args } = segmentQuery(u.t, a, a.branch);
  return {
    eligible: (await one(
      e,
      "select count(*) count from (" + query + ")",
      ...args,
    ))!.count,
  };
}
export async function campaign(e: Env, u: User, input: unknown) {
  await marketingAccess(e, u);
  const a = campaignInput.parse(input),
    card = a.card;
  if (!card && !a.template) fail("Choose an approved WhatsApp template");
  if (card && a.segment !== "birthday" && a.segment !== "group")
    fail("Choose birthdays or a customer group for a card");
  const cid = card?.key ?? id(),
    template = card ? "" : a.template!,
    occasion =
      card && card.design !== "birthday" && a.occasion === "general"
        ? "festival"
        : a.occasion;
  const fingerprint = card ? await digest(JSON.stringify(a)) : "";
  const { query, args } = segmentQuery(u.t, a, card?.branch);
  async function replay() {
    if (!card) return false;
    const previous = await one(
      e,
      "select cc.fingerprint from campaigns c left join campaign_cards cc on cc.t=c.t and cc.campaign=c.id where c.t=? and c.id=?",
      u.t,
      cid,
    );
    if (previous && previous.fingerprint !== fingerprint)
      fail("This campaign request key was already used", 409);
    return !!previous;
  }
  if (card) {
    await branch(e, u, card.branch);
    if (await replay()) return { id: cid };
    const image = await one(
      e,
      "select id from files where t=? and id=? and content_type='image/png'",
      u.t,
      card.image,
    );
    if (!image) fail("Generate a PNG card preview before queueing");
    if (
      card.code &&
      (await one(
        e,
        "select campaign from campaign_cards where t=? and branch=? and code=?",
        u.t,
        card.branch,
        card.code,
      ))
    )
      fail("This offer code already belongs to a campaign in this branch", 409);
  }
  try {
    await e.DB.batch([
      sql(
        e,
        "insert into campaigns(t,id,name,segment,template,audience_group,occasion) values(?,?,?,?,?,?,?)",
        u.t,
        cid,
        a.name,
        a.segment,
        template,
        a.audience_group,
        occasion,
      ),
      ...(card
        ? [
            sql(
              e,
              "insert into campaign_cards(t,campaign,branch,design,offer,code,image,fingerprint) values(?,?,?,?,?,?,?,?)",
              u.t,
              cid,
              card.branch,
              card.design,
              card.offer,
              card.code ?? null,
              card.image,
              fingerprint,
            ),
          ]
        : []),
      sql(
        e,
        "insert into messages(id,t,party,campaign,template,purpose,state) select hex(randomblob(16)),a.t,a.id,?,?,'promotion','queued' from (" +
          query +
          ") a",
        cid,
        template,
        ...args,
      ),
      ...(card
        ? [
            sql(
              e,
              "insert into checks values(changes()=?)",
              card.expectedEligible,
            ),
            sql(e, "delete from checks"),
          ]
        : []),
      audit(e, u, "campaign", cid),
    ]);
  } catch (error) {
    if (await replay()) return { id: cid };
    if (
      card &&
      /checks|CHECK constraint failed: ok\s*=\s*1/i.test(
        error instanceof Error ? error.message : "",
      )
    )
      fail(
        "Eligible recipients changed. Refresh the card preview before queueing.",
        409,
      );
    throw error;
  }
  return { id: cid };
}
function cardTemplates(e: Env): Partial<Record<CardDesign, string>> {
  const configured: Record<CardDesign, string | undefined> = {
    onam: e.META_CARD_TEMPLATE_ONAM,
    eid: e.META_CARD_TEMPLATE_EID,
    christmas: e.META_CARD_TEMPLATE_CHRISTMAS,
    diwali: e.META_CARD_TEMPLATE_DIWALI,
    birthday: e.META_CARD_TEMPLATE_BIRTHDAY,
  };
  return Object.fromEntries(
    cardDesigns.flatMap((design) => {
      const name = templateName.safeParse(configured[design]);
      return name.success ? [[design, name.data]] : [];
    }),
  );
}
class MediaFailure extends Error {
  constructor(public status: number) {
    super("Provider media HTTP " + status);
  }
}
async function uploadCard(e: Env, m: Record<string, any>, send: typeof fetch) {
  const image = await one(
    e,
    "select bytes from files where t=? and id=? and content_type='image/png'",
    m.t,
    m.card_image,
  );
  if (!image) fail("Card image unavailable");
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", "image/png");
  form.set(
    "file",
    new Blob([new Uint8Array(image.bytes)], { type: "image/png" }),
    "greeting-card.png",
  );
  const res = await send(
    "https://graph.facebook.com/" +
      e.META_VERSION +
      "/" +
      e.META_PHONE +
      "/media",
    {
      method: "POST",
      headers: { Authorization: "Bearer " + e.META_TOKEN },
      body: form,
    },
  );
  if (!res.ok) throw new MediaFailure(res.status);
  const data = z.object({ id: z.string().min(1) }).parse(await res.json());
  return data.id;
}
export function cardComponents(media: string, name: string, offer: string) {
  return [
    { type: "header", parameters: [{ type: "image", image: { id: media } }] },
    {
      type: "body",
      parameters: [
        { type: "text", text: name },
        { type: "text", text: offer },
      ],
    },
  ];
}
export async function dispatch(e: Env, send: typeof fetch = fetch) {
  if (!e.META_TOKEN || !e.META_VERSION || !e.META_PHONE) return;
  await sql(
    e,
    "update messages set state='review',detail='Worker interrupted during delivery' where state='sending' and next<?",
    now(),
  ).run();
  const templates = cardTemplates(e);
  const designs = Object.keys(templates);
  const work = await rows(
    e,
    "select m.*,cc.design card_design,cc.image card_image,cc.offer card_offer " +
      "from messages m left join campaign_cards cc on cc.t=m.t and cc.campaign=m.campaign " +
      "where m.state in ('queued','retry') and m.next<=? and " +
      (designs.length
        ? "(cc.design is null or cc.design in (" +
          designs.map(() => "?").join(",") +
          "))"
        : "cc.design is null") +
      " order by m.next,m.id limit 20",
    now(),
    ...designs,
  );
  const cardMedia = new Map<string, string>();
  for (const m of work) {
    const claimed = await one(
      e,
      "update messages set state='sending',attempt=attempt+1,next=? where t=? and id=? and state in ('queued','retry') returning id",
      now() + 600,
      m.t,
      m.id,
    );
    if (!claimed) continue;
    const getRecipient = () =>
      one(
        e,
        "select phone,name from contacts where t=? and id=? and consent=1 and phone!=''",
        m.t,
        m.party,
      );
    const optedOut = () =>
      sql(
        e,
        "update messages set state='opted-out' where t=? and id=?",
        m.t,
        m.id,
      ).run();
    let recipient = await getRecipient();
    if (!recipient) {
      await optedOut();
      continue;
    }
    const failed = (status: number, detail: string) =>
      sql(
        e,
        "update messages set state=?,next=?,detail=? where t=? and id=?",
        status === 429 && m.attempt < 4 ? "retry" : "failed",
        now() + 600 * (m.attempt + 1),
        detail,
        m.t,
        m.id,
      ).run();
    try {
      let components;
      if (m.card_design) {
        const key = m.t + "/" + m.campaign;
        let media = cardMedia.get(key);
        if (!media) {
          media = await uploadCard(e, m, send);
          cardMedia.set(key, media);
        }
        // Media upload may have taken time; recheck consent and number before sending.
        recipient = await getRecipient();
        if (!recipient) {
          await optedOut();
          continue;
        }
        components = cardComponents(media, recipient.name, m.card_offer);
      } else {
        components = m.doc
          ? [
              {
                type: "body",
                parameters: JSON.parse(m.parameters).map((text: string) => ({
                  type: "text",
                  text,
                })),
              },
            ]
          : [];
      }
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
              name: m.card_design
                ? templates[m.card_design as CardDesign]
                : m.template,
              language: { code: "en_US" },
              components,
            },
          }),
        },
      );
      const data: any = await res.json();
      if (res.ok && data.messages?.[0]?.id) {
        await sql(
          e,
          "update messages set state='sent',provider=? where t=? and id=?",
          data.messages[0].id,
          m.t,
          m.id,
        ).run();
      } else {
        await failed(res.status, "Provider HTTP " + res.status);
      }
    } catch (error) {
      if (error instanceof MediaFailure) {
        await failed(error.status, error.message);
      } else {
        await sql(
          e,
          "update messages set state='review',detail='Delivery uncertain' where t=? and id=?",
          m.t,
          m.id,
        ).run();
      }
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
