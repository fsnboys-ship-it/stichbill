import { useState } from "react";
import { api, money, scope, store, type State, type Row, useTask } from "./lib";
import { Panel, Table } from "./ui";
import { quote } from "../worker/pricing";
import { proportional, scaledQuantity } from "../shared/quantity";
export function ExchangeDesk({
  s,
  reload,
}: {
  s: State;
  reload: () => Promise<void>;
}) {
  const [invoice, setInvoice] = useState<Row>(),
    [back, setBack] = useState<Record<string, number>>({}),
    [out, setOut] = useState<Record<string, number>>({}),
    [variant, choose] = useState(""),
    [method, pay] = useState("cash"),
    [reason, setReason] = useState(""),
    [message, setMessage] = useState(""),
    task = useTask();
  const returned = (invoice?.data.items ?? []).filter(
      (i: Row) => back[i.variant] > 0,
    ),
    replacements = s.products.filter((i) => out[i.id] > 0);
  let refund = 0,
    charge = 0,
    problem = "";
  try {
    for (const item of returned) {
      const used = item.usedRaw ?? 0,
        scale = item.scale ?? 1,
        qty = scaledQuantity(back[item.variant], scale),
        orig = scaledQuantity(item.qty, scale);
      if (used + qty > orig) throw Error("Return exceeds remaining quantity");
      for (const field of ["base", "cgst", "sgst", "igst"])
        refund +=
          proportional(item[field], used + qty, orig) -
          proportional(item[field], used, orig);
    }
    const lines = replacements.map((i) => ({
      qty: out[i.id],
      price: i.price,
      scale: i.scale,
      rate: i.rate,
      inclusive: !!i.inclusive,
      discount: 0,
    }));
    charge = quote(
      lines,
      0,
      s.shop.mode === "Regular",
      !!invoice?.data.interstate,
    ).reduce((n, i) => n + i.total, 0);
  } catch (e) {
    problem = (e as Error).message;
  }
  const total = charge - refund;
  return (
    <Panel title="Exchange items">
      <label>
        Original sale
        <select
          aria-label="Original sale"
          defaultValue=""
          onChange={(e) =>
            task.run(async () => {
              const id = e.target.value;
              setInvoice(undefined);
              setOut({});
              setBack({});
              if (id) setInvoice(await api("invoice/" + id));
            })
          }
        >
          <option value="">Choose sale</option>
          {s.docs
            .filter((d) => d.kind === "sale")
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.number}
              </option>
            ))}
        </select>
      </label>
      {invoice && (
        <>
          <Table
            headers={["Return item", "Quantity to return"]}
            rows={invoice.data.items.map((i: Row) => [
              i.name + " / " + i.sku,
              <input
                type="number"
                min="0"
                step={1 / (i.scale ?? 1)}
                aria-label={"Return quantity " + i.sku}
                value={back[i.variant] ?? 0}
                onChange={(e) =>
                  setBack({ ...back, [i.variant]: Number(e.target.value) })
                }
              />,
            ])}
          />
          <label>
            Replacement
            <select
              aria-label="Replacement"
              value={variant}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Choose item</option>
              {s.products
                .filter((p) => p.active && p.style_active)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} / {p.sku}
                  </option>
                ))}
            </select>
          </label>
          <button
            disabled={!variant}
            onClick={() =>
              setOut({ ...out, [variant]: (out[variant] ?? 0) + 1 })
            }
          >
            Add replacement
          </button>
          <Table
            headers={["Replacement", "Quantity"]}
            rows={replacements.map((p) => [
              p.sku,
              <input
                type="number"
                min="0"
                step={1 / p.scale}
                aria-label={"Replacement quantity " + p.sku}
                value={out[p.id]}
                onChange={(e) =>
                  setOut({ ...out, [p.id]: Number(e.target.value) })
                }
              />,
            ])}
          />
          <p>
            Return value {money(refund)} · Replacement {money(charge)} ·{" "}
            {total < 0 ? "Refund" : "Collect"} {money(Math.abs(total))}
          </p>
          <label>
            Reason for exchange
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={400}
            />
          </label>
          <label>
            Settlement method
            <select value={method} onChange={(e) => pay(e.target.value)}>
              {[
                "cash",
                "UPI",
                "card",
                "bank",
                ...(invoice.party ? ["store credit"] : []),
              ].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <button
            disabled={
              !!problem ||
              !reason.trim() ||
              !returned.length ||
              !replacements.length ||
              task.busy
            }
            onClick={() =>
              task.run(async () => {
                const common = {
                  branch: s.branch,
                  party: invoice.party,
                  interstate: !!invoice.data.interstate,
                };
                // Two offsetting tenders record the exchange value. Only the net difference is external.
                const tender = (n: number) =>
                  method === "store credit"
                    ? { walletAmount: n, payments: [] }
                    : { payments: n ? [{ method, amount: n }] : [] };
                const payload = {
                  back: {
                    ...common,
                    original: invoice.id,
                    note: reason.trim(),
                    kind: "return",
                    expectedTotal: refund,
                    lines: returned.map((i: Row) => ({
                      variant: i.variant,
                      qty: back[i.variant],
                    })),
                    ...tender(refund),
                  },
                  out: {
                    ...common,
                    kind: "sale",
                    expectedTotal: charge,
                    lines: replacements.map((i) => ({
                      variant: i.id,
                      qty: out[i.id],
                    })),
                    ...tender(charge),
                  },
                };
                const slot = scope(s) + "/exchange";
                const old = await store(slot);
                const keys =
                  old?.draft === JSON.stringify(payload)
                    ? old
                    : {
                        draft: JSON.stringify(payload),
                        back: crypto.randomUUID(),
                        out: crypto.randomUUID(),
                      };
                await store(slot, keys);
                await api("exchange", {
                  back: { ...payload.back, key: keys.back },
                  out: { ...payload.out, key: keys.out },
                });
                await store(slot, null);
                setMessage("Exchange saved");
                setReason("");
                setInvoice(undefined);
                await reload();
              })
            }
          >
            Confirm exchange
          </button>
        </>
      )}
      <p>{problem || task.error || message}</p>
    </Panel>
  );
}
