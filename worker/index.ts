import {
  listGarmentOrders,
  listMeasurements,
  saveGarmentOrder,
  saveMeasurement,
} from "./measurements";
import { pendingTransfers, requestTransfer, acceptTransfer } from "./transfers";
import { page } from "./lists";
import { adjustWallet, businessTotals, till, reversePayment } from "./accounts";
import { businessDay, dateBoundary } from "../shared/business-date";
import { z } from "zod";
import {
  type Env,
  branch,
  permit,
  now,
  one,
  rows,
  sql,
  fail,
  login,
  session,
  json,
  cookie,
  id,
  digest,
  audit,
} from "./core";
import { exchange, post } from "./finance";
import { master, state } from "./master";
import { invoice, printDocument } from "./invoice";
import { getPrintingSettings, setPrintingSettings } from "./printing";
import { campaign, campaignEligibility, dispatch, webhook } from "./messages";
import { campaignRedemptions } from "./campaign-redemptions";
import {
  spendingPage,
  changeExpense,
  expenseReceipt,
  listOutgoings,
  saveOutgoing,
  voidOutgoing,
} from "./outgoings";
import {
  listPurchaseDrafts,
  savePurchaseDraft,
  validatePurchaseDraft,
} from "./purchase-drafts";
async function handle(r: Request, e: Env) {
  const url = new URL(r.url),
    path = url.pathname,
    m = r.method;
  if (path === "/api/meta") return webhook(e, r);
  if (path.startsWith("/i/") && m === "GET") {
    const link = await one(
      e,
      "select * from links where token=? and expires>?",
      await digest(path.slice(3)),
      now(),
    );
    if (!link) fail("Invoice link expired or unavailable", 404);
    return printDocument(
      e,
      await invoice(e, link.t, link.doc),
      url.searchParams.get("format") ?? "html",
    );
  }
  if (!path.startsWith("/api/")) return e.ASSETS.fetch(r);
  if (
    m !== "GET" &&
    r.headers.get("Origin") &&
    r.headers.get("Origin") !== url.origin
  )
    fail("Invalid origin", 403);
  if (path === "/api/admin") {
    if (
      !e.ADMIN_KEY ||
      r.headers.get("Authorization") !== "Bearer " + e.ADMIN_KEY
    )
      fail("Administrator credentials required", 403);
    if (m === "GET")
      return json(
        await rows(
          e,
          "select a.*,(select count(*) from users where t=a.id) staff,(select count(*) from shops where t=a.id) shops,(select count(*) from branches where t=a.id) branches from tenants a",
        ),
      );
    if (m === "POST") {
      const d = z
        .object({
          tenant: z.uuid(),
          plan: z.enum(["trial", "standard", "pro"]),
          status: z.enum(["trial", "active", "suspended"]),
          expires: z.number().int().positive(),
        })
        .parse(await r.json());
      if (!(await one(e, "select id from tenants where id=?", d.tenant)))
        fail("Unknown tenant", 404);
      await e.DB.batch([
        sql(
          e,
          "update tenants set plan=?,status=?,expires=? where id=?",
          d.plan,
          d.status,
          d.expires,
          d.tenant,
        ),
        sql(
          e,
          "insert into audit(t,action,entity) values(?,'subscription',?)",
          d.tenant,
          JSON.stringify(d),
        ),
      ]);
      return json({ ok: true });
    }
  }
  if (m === "POST" && ["/api/register", "/api/login"].includes(path))
    return login(r, e, path.endsWith("register"));
  const { u, key } = await session(r, e);
  if (m === "POST" && path === "/api/logout") {
    await sql(e, "delete from sessions where token=?", key).run();
    return json({ ok: true }, 200, { "Set-Cookie": cookie("", 0) });
  }
  if (m !== "GET") {
    const a = await one(
      e,
      "select status,expires from tenants where id=?",
      u.t,
    );
    if (a?.status === "suspended" || a?.expires < now())
      fail("Subscription expired or suspended", 403);
  }
  if (path === "/api/session" && m === "GET") {
    await branch(e, u, url.searchParams.get("branch") ?? "");
    return json({ user: u.id, role: u.role });
  }
  if (path === "/api/state" && m === "GET")
    return json(
      await state(
        e,
        u,
        url.searchParams.get("branch"),
        url.searchParams.get("view") ?? "",
      ),
    );
  if (u.role === "staff") fail("Read-only stock access", 403);
  if (path === "/api/printing-settings" && m === "GET")
    return json(
      await getPrintingSettings(e, u, url.searchParams.get("branch")),
    );
  if (path === "/api/printing-settings" && m === "POST")
    return json(await setPrintingSettings(e, u, await r.json()));
  if (path === "/api/measurements") {
    if (m === "GET") return json(await listMeasurements(e, u, url));
    if (m === "POST") return json(await saveMeasurement(e, u, await r.json()));
  }
  if (path === "/api/garment-orders") {
    if (m === "GET") return json(await listGarmentOrders(e, u, url));
    if (m === "POST") return json(await saveGarmentOrder(e, u, await r.json()));
  }
  if (path.startsWith("/api/product-history/") && m === "GET") {
    permit(u, "owner", "manager");
    const variant = z.uuid().parse(path.slice("/api/product-history/".length));
    return json(
      await rows(
        e,
        "select h.at,u.name,h.before_json,h.after_json from change_history h join users u on u.t=h.t and u.id=h.actor where h.t=? and h.entity=? and h.action='variant' order by h.rowid desc",
        u.t,
        variant,
      ),
    );
  }
  if (path.startsWith("/api/list/") && m === "GET")
    return json(await page(e, u, url, path.slice(10)));
  if (path === "/api/audit" && m === "GET") {
    permit(u, "owner");
    const term = "%" + (url.searchParams.get("q") ?? "").slice(0, 140) + "%",
      offset = z.coerce
        .number()
        .int()
        .min(0)
        .parse(url.searchParams.get("offset") ?? 0);
    return json(
      await rows(
        e,
        `select a.id,a.at,a.action,a.entity,u.name, (select before_json from change_history h where h.t=a.t and h.entity=a.entity and h.action=a.action and h.at=a.at order by rowid desc limit 1) before_json,(select after_json from change_history h where h.t=a.t and h.entity=a.entity and h.action=a.action and h.at=a.at order by rowid desc limit 1) after_json from audit a left join users u on u.t=a.t and u.id=a.user where a.t=? and (a.action like ? or u.name like ? or a.entity like ?) order by a.id desc limit 51 offset ?`,
        u.t,
        term,
        term,
        term,
        offset,
      ),
    );
  }
  if (path === "/api/wallet-adjustment" && m === "POST")
    return json(await adjustWallet(e, u, await r.json()));
  if (path === "/api/business-totals" && m === "GET")
    return json(
      await businessTotals(
        e,
        u,
        url.searchParams.get("from") ?? businessDay(),
        url.searchParams.get("to") ?? businessDay(),
      ),
    );
  if (path === "/api/till" && ["POST", "GET"].includes(m))
    return json(
      await till(
        e,
        u,
        url.searchParams.get("branch") ?? "",
        url.searchParams.get("day") ?? businessDay(),
        m === "POST" ? await r.json() : undefined,
      ),
    );
  if (path.startsWith("/api/payment-reversal/") && m === "POST")
    return json(
      await reversePayment(
        e,
        u,
        z.uuid().parse(path.split("/")[3]),
        ((await r.json()) as { reason: string }).reason,
      ),
    );
  if (path === "/api/discount-policy" && m === "POST") {
    permit(u, "owner");
    const d = z
      .object({
        bps: z.number().int().min(0).max(10000),
        amount: z.number().int().nonnegative().max(1e9),
      })
      .parse(await r.json());
    await e.DB.batch([
      sql(
        e,
        "insert into discount_policy values(?,?,?) on conflict(t) do update set bps=excluded.bps,amount=excluded.amount",
        u.t,
        d.bps,
        d.amount,
      ),
      audit(e, u, "discount policy", JSON.stringify(d)),
    ]);
    return json({ ok: true });
  }
  if (path === "/api/discounts" && m === "GET") {
    permit(u, "owner", "manager");
    const b = url.searchParams.get("branch") ?? "";
    await branch(e, u, b);
    return json({
      policy: (await one(
        e,
        "select * from discount_policy where t=?",
        u.t,
      )) ?? { bps: 0, amount: 0 },
      requests: await rows(
        e,
        "select d.*,u.name from discount_requests d join users u on u.t=d.t and u.id=d.actor where d.t=? and d.branch=? and d.status='pending'",
        u.t,
        b,
      ),
    });
  }
  if (path.startsWith("/api/discounts/") && m === "POST") {
    permit(u, "owner", "manager");
    const d = z
      .object({ branch: z.uuid(), decision: z.enum(["approve", "reject"]) })
      .parse(await r.json());
    await branch(e, u, d.branch);
    const request = z.uuid().parse(path.split("/").pop());
    await e.DB.batch([
      sql(
        e,
        "update discount_requests set status=?,approved=? where t=? and branch=? and request=? and status='pending' and actor<>?",
        d.decision === "approve" ? "approved" : "rejected",
        u.id,
        u.t,
        d.branch,
        request,
        u.id,
      ),
      sql(e, "insert into checks values(changes()=1)"),
      sql(e, "delete from checks"),
      audit(e, u, d.decision + " discount", request),
    ]);
    return json({ ok: true });
  }
  if (path === "/api/transfer-destinations" && m === "GET") {
    permit(u, "owner", "manager");
    const source = url.searchParams.get("branch") ?? "";
    await branch(e, u, source);
    return json(
      await rows(
        e,
        "select b.id,s.name || ' / ' || b.name name from branches b join shops s on s.t=b.t and s.id=b.shop where b.t=? and b.id<>? order by s.name,b.name",
        u.t,
        source,
      ),
    );
  }
  if (path === "/api/transfers" && m === "GET")
    return json(
      await pendingTransfers(e, u, url.searchParams.get("branch") ?? ""),
    );
  if (path === "/api/transfers" && m === "POST")
    return json(await requestTransfer(e, u, await r.json()));
  if (path.startsWith("/api/transfers/") && m === "POST")
    return json(
      await acceptTransfer(
        e,
        u,
        z.uuid().parse(path.slice("/api/transfers/".length)),
      ),
    );
  if (path === "/api/purchase-drafts" && m === "GET")
    return json(
      await listPurchaseDrafts(e, u, url.searchParams.get("branch") ?? ""),
    );
  if (path === "/api/purchase-drafts" && m === "POST")
    return json(await savePurchaseDraft(e, u, await r.json()));
  if (
    path.startsWith("/api/purchase-drafts/") &&
    path.endsWith("/validate") &&
    m === "POST"
  )
    return json(
      await validatePurchaseDraft(e, u, z.uuid().parse(path.split("/")[3])),
    );
  if (path === "/api/spending-page" && m === "GET")
    return json(await spendingPage(e, u, url));
  const expensePath = path.match(
    /^\/api\/outgoings\/([\w-]+)\/(edit|receipt|history)$/,
  );
  if (expensePath && expensePath[2] === "history" && m === "GET") {
    permit(u, "owner", "manager");
    const record = await one(
      e,
      "select branch from outgoings where t=? and id=? and kind='expense'",
      u.t,
      expensePath[1],
    );
    if (!record) fail("Expense unavailable", 404);
    await branch(e, u, record.branch);
    return json(
      await rows(
        e,
        "select h.at,u.name,json_extract(h.before_json,'$.amount') before_amount,json_extract(h.after_json,'$.amount') after_amount,h.before_json,h.after_json from expense_changes h join users u on u.t=h.t and u.id=h.actor where h.t=? and h.record=? order by h.rowid",
        u.t,
        expensePath[1],
      ),
    );
  }
  if (expensePath && expensePath[2] === "receipt")
    return expenseReceipt(e, u, z.uuid().parse(expensePath[1]), r);
  if (expensePath && expensePath[2] === "edit" && m === "POST")
    return json(
      await changeExpense(e, u, z.uuid().parse(expensePath[1]), await r.json()),
    );
  if (path === "/api/outgoings" && m === "GET")
    return json(
      await listOutgoings(
        e,
        u,
        url.searchParams.get("branch") ?? "",
        url.searchParams.get("kind") ?? "",
      ),
    );
  if (path === "/api/outgoings" && m === "POST")
    return json(await saveOutgoing(e, u, await r.json()));
  if (path === "/api/staff-salary" && m === "POST") {
    permit(u, "owner");
    const d = z
      .object({ user: z.uuid(), amount: z.number().int().min(0).max(1e9) })
      .parse(await r.json());
    if (!(await one(e, "select id from users where t=? and id=?", u.t, d.user)))
      fail("Staff member unavailable", 404);
    await e.DB.batch([
      sql(
        e,
        "insert into staff_salary(t,user,amount) values(?,?,?) on conflict(t,user) do update set amount=excluded.amount,updated=CURRENT_TIMESTAMP",
        u.t,
        d.user,
        d.amount,
      ),
      audit(e, u, "salary setting", d.user),
    ]);
    return json({ ok: true });
  }
  if (
    path.startsWith("/api/outgoings/") &&
    path.endsWith("/void") &&
    m === "POST"
  )
    return json(
      await voidOutgoing(
        e,
        u,
        z.uuid().parse(path.split("/")[3]),
        await r.json(),
      ),
    );
  if (path === "/api/exchange" && m === "POST")
    return json(await exchange(e, u, await r.json()));
  if (path === "/api/branches-report" && m === "GET") {
    permit(u, "owner", "manager");
    const from = url.searchParams.get("from") ?? "";
    const to = z.iso.date().parse(url.searchParams.get("to") ?? businessDay());
    if (from) z.iso.date().parse(from);
    if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) fail("Invalid report date");
    return json(
      await rows(
        e,
        "select b.id,b.name,s.name shop,coalesce(sum(case when d.kind in ('sale','return','cancel') then d.total else 0 end),0) sales,count(case when d.kind='sale' then 1 end) invoices,coalesce(sum(case when d.kind in ('sale','return','cancel','customer-payment','customer-payment-reversal') then d.credit else 0 end),0) outstanding from branches b join shops s on b.shop=s.id and s.t=b.t left join docs d on d.t=b.t and d.branch=b.id and d.created>=? and d.created<? where b.t=? and (?='owner' or exists(select 1 from access a where a.t=b.t and a.user=? and a.branch=b.id)) group by b.id order by s.name,b.name",
        from ? dateBoundary(from) : "",
        dateBoundary(to, true),
        u.t,
        u.role,
        u.id,
      ),
    );
  }
  if (path === "/api/reports" && m === "GET") {
    permit(u, "owner", "manager");
    const b = url.searchParams.get("branch") ?? "";
    const from = url.searchParams.get("from") ?? "";
    const to = z.iso.date().parse(url.searchParams.get("to") ?? businessDay());
    if (from) z.iso.date().parse(from);
    if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) fail("Invalid report date");
    await branch(e, u, b);
    const data = await rows(
      e,
      "select v.sku,p.name,coalesce(lv.category,p.category) category,sum((case when d.kind='sale' then 1 else -1 end)*coalesce((select json_extract(i.value,'$.discount') from json_each(d.data,'$.items') i where json_extract(i.value,'$.variant')=l.variant limit 1),0)) discount,sum((case when d.kind='sale' then 1 else -1 end)*1.0*l.qty/coalesce(pd.scale,1)) units,sum((case when d.kind='sale' then 1 else -1 end)*coalesce(lv.extended_cost,l.cost*l.qty)) cost,sum((case when d.kind='sale' then 1 else -1 end)*l.amount) gross from lines l left join line_values lv on lv.t=l.t and lv.doc=l.doc and lv.variant=l.variant join docs d on l.t=d.t and l.doc=d.id join variants v on v.id=l.variant and v.t=l.t join products p on p.id=v.product and p.t=v.t left join product_details pd on pd.t=p.t and pd.product=p.id where d.t=? and d.branch=? and d.kind in ('sale','return','cancel') and d.created>=? and d.created<? group by l.variant,coalesce(lv.category,p.category)",
      u.t,
      b,
      from ? dateBoundary(from) : "",
      dateBoundary(to, true),
    );
    return json(data);
  }
  if (path === "/api/doc" && m === "POST")
    return json(await post(e, u, await r.json()));
  if (path.startsWith("/api/master/") && m === "POST")
    return json(await master(e, u, path.slice(12), await r.json()));
  if (path === "/api/campaign-redemptions" && m === "GET")
    return json(await campaignRedemptions(e, u, url));
  if (path === "/api/campaign/eligibility" && m === "POST")
    return json(await campaignEligibility(e, u, await r.json()));
  if (path === "/api/campaign" && m === "POST")
    return json(await campaign(e, u, await r.json()));
  if (path.startsWith("/api/invoice/")) {
    const d = await invoice(e, u.t, path.split("/")[3]);
    await branch(e, u, d.branch);
    if (
      ![
        "sale",
        "return",
        "cancel",
        "customer-payment",
        "customer-payment-reversal",
      ].includes(d.kind)
    )
      permit(u, "owner", "manager");
    if (m === "GET") {
      const fmt = url.searchParams.get("format");
      if (u.role === "cashier" && !fmt) {
        for (const item of d.data.items) {
          delete item.cost;
          delete item.extended_cost;
        }
        delete d.fingerprint;
        delete d.idem;
      }
      return fmt ? printDocument(e, d, fmt) : json(d);
    }
    if (m === "POST" && path.endsWith("/share")) {
      const token = id() + id();
      await e.DB.batch([
        sql(
          e,
          "insert into links values(?,?,?,?)",
          await digest(token),
          u.t,
          d.id,
          now() + 7 * 86400,
        ),
        audit(e, u, "invoice link", d.id),
      ]);
      const link = url.origin + "/i/" + token;
      return json({
        url: link,
        whatsapp:
          "https://wa.me/" +
          (d.data.contact?.phone ?? "").replace(/\D/g, "") +
          "?text=" +
          encodeURIComponent(
            "Hello! Your " +
              d.kind +
              " " +
              d.number +
              " from " +
              d.data.shop.name +
              " is available here. " +
              link,
          ),
      });
    }
    if (m === "POST" && path.endsWith("/message")) {
      permit(u, "owner", "manager");
      const x = z
        .object({
          template: z.string().regex(/^[a-z0-9_]{1,128}$/),
          purpose: z.enum(["invoice", "receipt", "reminder", "return"]),
        })
        .parse(await r.json());
      if (
        !(await one(
          e,
          "select 1 from contacts where t=? and id=? and consent=1 and phone!=''",
          u.t,
          d.party,
        ))
      )
        fail("A phone number and consent are required");
      const mid = id(),
        token = id() + id();
      const balance = await one(
        e,
        "select coalesce(sum(credit),0) balance from docs where t=? and party=? and branch=?",
        u.t,
        d.party,
        d.branch,
      );
      const params = [
        d.data.contact.name,
        d.number,
        (
          (x.purpose === "reminder" ? balance!.balance : Math.abs(d.total)) /
          100
        ).toFixed(2),
        url.origin + "/i/" + token,
      ];
      await e.DB.batch([
        sql(
          e,
          "insert into links values(?,?,?,?)",
          await digest(token),
          u.t,
          d.id,
          now() + 7 * 86400,
        ),
        sql(
          e,
          "insert into messages(id,t,party,doc,template,purpose,state,parameters) values(?,?,?,?,?,?,'queued',?)",
          mid,
          u.t,
          d.party,
          d.id,
          x.template,
          x.purpose,
          JSON.stringify(params),
        ),
        audit(e, u, "queued message", mid),
      ]);
      return json({ id: mid });
    }
  }
  if (path === "/api/file" && m === "POST") {
    permit(u, "owner", "manager");
    if (Number(r.headers.get("Content-Length") ?? 0) > 2e6)
      fail("Image exceeds 2 MB");
    const reader = r.body?.getReader();
    if (!reader) fail("Empty upload");
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2e6) {
        await reader.cancel();
        fail("Image exceeds 2 MB");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }

    const png = [137, 80, 78, 71, 13, 10, 26, 10].every(
        (x, i) => bytes[i] === x,
      ),
      jpg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (bytes.length > 2e6 || (!png && !jpg))
      fail("Choose a PNG or JPEG under 2 MB");
    if (png) {
      if (
        size < 45 ||
        String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR"
      )
        fail("Invalid PNG");
      const view = new DataView(bytes.buffer);
      const pixels = view.getUint32(16) * view.getUint32(20);
      if (!pixels || pixels > 8e6) fail("Choose an image under 8 megapixels");
    } else if (size < 10 || bytes[size - 2] !== 255 || bytes[size - 1] !== 217)
      fail("Invalid JPEG");
    const requestKey = r.headers.get("Idempotency-Key");
    const f = requestKey ? z.uuid().parse(requestKey) : id();
    const contentType = png ? "image/png" : "image/jpeg";
    const saved = await sql(
      e,
      "insert into files(t,id,content_type,bytes) values(?,?,?,?)" +
        (requestKey ? " on conflict(t,id) do nothing" : ""),
      u.t,
      f,
      contentType,
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    ).run();
    if (requestKey && !saved.meta.changes) {
      const previous = await one(e, "select content_type,bytes from files where t=? and id=?", u.t, f);
      const data = previous ? new Uint8Array(previous.bytes) : null;
      if (previous?.content_type !== contentType || data?.length !== bytes.length ||
        !bytes.every((byte, i) => byte === data?.[i]))
        fail("This image request key was already used", 409);
    }
    return json({ id: f });
  }
  if (path.startsWith("/api/file/") && m === "GET") {
    const f = z.uuid().parse(path.slice(10)),
      obj = await one(
        e,
        "select content_type,bytes from files where t=? and id=?",
        u.t,
        f,
      );
    if (!obj) fail("Image unavailable", 404);
    return new Response(new Uint8Array(obj.bytes), {
      headers: {
        "Content-Type": obj.content_type,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private,no-store",
      },
    });
  }
  fail("Unknown endpoint", 404);
}
export default {
  async fetch(r: Request, e: Env) {
    try {
      return await handle(r, e);
    } catch (err: any) {
      if (err instanceof z.ZodError)
        return json(
          {
            error: err.issues
              .map((i) => i.path.join(".") + " " + i.message)
              .join(", "),
          },
          400,
        );
      if (err.status) return json({ error: err.message }, err.status);
      if (/D1_|constraint|limit/i.test(err.message))
        return json(
          {
            error:
              "Could not save. Check available stock, remaining balance, unique codes and plan limits.",
          },
          409,
        );
      return json({ error: "Unable to process this request" }, 400);
    }
  },
  async scheduled(_: ScheduledController, e: Env) {
    await dispatch(e);
  },
};
