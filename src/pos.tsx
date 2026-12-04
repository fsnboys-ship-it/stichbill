import { useEffect, useRef, useState } from "react";
import {
  api,
  money,
  scope,
  store,
  queueUpdate,
  useTask,
  type State,
  type Row,
} from "./lib";
import { quote } from "../worker/pricing";
import { Panel } from "./ui";
type Cart = { variant: string; qty: number; discount: number }[];
export function Receipt({ doc }: { doc: Row }) {
  const [share, set] = useState(""),
    t = useTask();
  return (
    <div className="receipt">
      <strong>Invoice {doc.number}</strong>
      <div className="actions">
        {["A4", "Thermal", "PDF"].map((x) => (
          <a
            key={x}
            target="_blank"
            rel="noreferrer"
            href={"/api/invoice/" + doc.id + "?format=" + x.toLowerCase()}
          >
            {x === "PDF" ? "Download PDF" : "Print " + x}
          </a>
        ))}
        {share ? (
          <a target="_blank" rel="noreferrer" href={share}>
            Open WhatsApp
          </a>
        ) : (
          <button
            onClick={() =>
              t.run(async () =>
                set((await api("invoice/" + doc.id + "/share", {})).whatsapp),
              )
            }
          >
            Share invoice
          </button>
        )}
      </div>
      {t.error}
    </div>
  );
}
export function POS({ s, reload }: { s: State; reload: () => Promise<void> }) {
  const key = scope(s),
    [cart, setCart] = useState<Cart>([]),
    [query, q] = useState(""),
    [party, pick] = useState(""),
    [discount, disc] = useState(0),
    [inter, interstate] = useState(false),
    [method, pay] = useState("cash"),
    [part, split] = useState(0),
    [second, other] = useState("credit"),
    [ready, setReady] = useState(false),
    [queue, setQ] = useState<Row[]>([]),
    [receipt, setReceipt] = useState<Row | null>(null),
    [msg, tell] = useState(""),
    ref = useRef(false),
    task = useTask();
  const variants = s.products,
    change = (v: string, delta: number) =>
      setCart((c) =>
        c.some((i) => i.variant === v)
          ? c
              .map((i) => (i.variant === v ? { ...i, qty: i.qty + delta } : i))
              .filter((i) => i.qty > 0)
          : [...c, { variant: v, qty: 1, discount: 0 }],
      );
  useEffect(() => {
    let live = true;
    Promise.all([store(key + "/draft"), store(key + "/queue")]).then(
      ([d, items]) => {
        if (!live) return;
        if (d) {
          setCart(d.cart);
          pick(d.party);
          disc(d.discount);
          interstate(d.inter);
          pay(d.method);
          split(d.part);
          other(d.second);
        }
        setQ(items ?? []);
        setReady(true);
      },
    );
    return () => {
      live = false;
    };
  }, [key]);
  useEffect(() => {
    if (ready)
      void store(key + "/draft", {
        cart,
        party,
        discount,
        inter,
        method,
        part,
        second,
      });
  }, [ready, key, cart, party, discount, inter, method, part, second]);
  async function sync() {
    if (ref.current || !navigator.onLine) return;
    ref.current = true;
    try {
      const items: Row[] = (await store(key + "/queue")) ?? [];
      for (const item of [...items]) {
        if (item.problem) break;
        try {
          const result = await api("doc", item.body);
          setReceipt(result);
          setQ(
            await queueUpdate(key + "/queue", (q) =>
              q.filter((x) => x.body.key !== item.body.key),
            ),
          );
          await reload();
        } catch (e: any) {
          if (e.status) {
            setQ(
              await queueUpdate(key + "/queue", (q) =>
                q.map((x) =>
                  x.body.key === item.body.key
                    ? { ...x, problem: e.message }
                    : x,
                ),
              ),
            );
          }
          break;
        }
      }
    } finally {
      ref.current = false;
    }
  }
  useEffect(() => {
    if (!ready) return;
    void sync();
    const fn = () => void sync();
    window.addEventListener("online", fn);
    const timer = setInterval(fn, 15000);
    return () => {
      window.removeEventListener("online", fn);
      clearInterval(timer);
    };
  }, [key, ready]);
  const detailed: (Cart[number] & Row)[] = cart.map((l) => ({
    ...variants.find((v) => v.id === l.variant),
    ...l,
  }));
  let prices: ReturnType<typeof quote> = [],
    error = "";
  try {
    prices = quote(
      detailed.map((l) => ({
        ...l,
        price: l.price,
        rate: l.rate,
        inclusive: !!l.inclusive,
      })),
      discount,
      s.shop.mode === "Regular",
      inter,
    );
  } catch {
    error = "Check quantities and discounts.";
  }
  const total = prices.reduce((a, v) => a + v.total, 0),
    matched = variants.filter((p) =>
      [p.name, p.sku, p.barcode, p.size, p.colour]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
    );
  async function checkout() {
    if (!cart.length || error) throw Error("Add an item and check discounts");
    if (
      (method === "credit" ||
        (method === "split" && second === "credit" && total > part)) &&
      !party
    )
      throw Error("Choose a customer for credit");
    if (method === "split" && (part <= 0 || part >= total))
      throw Error("Enter the cash portion of the split");
    const payments =
      method === "split"
        ? [
            { method: "cash", amount: part },
            ...(second === "credit"
              ? []
              : [{ method: second, amount: total - part }]),
          ]
        : method === "credit" || !total
          ? []
          : [{ method, amount: total }];
    const body = {
      key: crypto.randomUUID(),
      kind: "sale",
      expectedActor: s.user.id,
      expectedTotal: total,
      branch: s.branch,
      party: party || null,
      interstate: inter,
      discount,
      lines: cart,
      payments,
    };

    setQ(await queueUpdate(key + "/queue", (q) => [...q, { body }], true));
    setCart([]);
    disc(0);
    pick("");
    split(0);
    setReceipt(null);
    tell("Saved on this device. An invoice number appears after confirmation.");
    await sync();
  }
  return (
    <>
      <div className="pos">
        <Panel title="Choose products">
          <input
            aria-label="Search products"
            placeholder="Search product, SKU or scan barcode"
            value={query}
            onChange={(e) => q(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                const v = variants.find(
                  (v) => v.barcode === query || v.sku === query,
                );
                if (v) {
                  change(v.id, 1);
                  q("");
                }
              }
            }}
          />
          <div className="productgrid">
            {matched.map((p) => (
              <button
                className="product"
                key={p.id}
                onClick={() => change(p.id, 1)}
              >
                {p.image && <img src={"/api/file/" + p.image} alt="" />}
                <small>{p.brand || p.category}</small>
                <strong>{p.name}</strong>
                <span>
                  {p.size} · {p.colour}
                </span>
                <b>{money(p.price)}</b>
                <small>{p.stock} in stock</small>
              </button>
            ))}
          </div>
          {!matched.length && (
            <p>
              Add a product in Catalogue, then receive or enter opening stock in
              Inventory.
            </p>
          )}
        </Panel>
        <Panel title="Current bill">
          <label>
            Customer
            <select value={party} onChange={(e) => pick(e.target.value)}>
              <option value="">Walk-in customer</option>
              {s.contacts
                .filter((p) => p.kind === "customer")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          </label>
          {detailed.map((l) => (
            <div className="cartline" key={l.variant}>
              <strong>
                {l.name} · {l.size}
              </strong>
              <div className="actions">
                <button onClick={() => change(l.variant, -1)}>−</button>
                {l.qty}
                <button onClick={() => change(l.variant, 1)}>+</button>
                <label>
                  Line discount ₹
                  <input
                    type="number"
                    min="0"
                    value={l.discount / 100}
                    onChange={(e) =>
                      setCart((c) =>
                        c.map((i) =>
                          i === cart.find((x) => x.variant === l.variant)
                            ? {
                                ...i,
                                discount: Math.round(
                                  Number(e.target.value) * 100,
                                ),
                              }
                            : i,
                        ),
                      )
                    }
                  />
                </label>
              </div>
            </div>
          ))}
          <label>
            Bill discount ₹
            <input
              type="number"
              min="0"
              value={discount / 100}
              onChange={(e) => disc(Math.round(Number(e.target.value) * 100))}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={inter}
              onChange={(e) => interstate(e.target.checked)}
            />{" "}
            Interstate supply
          </label>
          <label>
            Payment
            <select value={method} onChange={(e) => pay(e.target.value)}>
              {["cash", "UPI", "card", "credit", "split"].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          {method === "split" && (
            <>
              <label>
                Cash portion ₹
                <input
                  type="number"
                  value={part / 100}
                  onChange={(e) => split(Math.round(+e.target.value * 100))}
                />
              </label>
              <label>
                Remainder
                <select value={second} onChange={(e) => other(e.target.value)}>
                  {["credit", "UPI", "card"].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </>
          )}
          <div className="total">
            Total <strong>{money(total)}</strong>
          </div>
          <button
            disabled={!ready || task.busy || !cart.length}
            onClick={() => task.run(checkout)}
          >
            Complete sale
          </button>
          <p role="status">{error || task.error || (!receipt && msg)}</p>
        </Panel>
      </div>
      {receipt && <Receipt doc={receipt} />}{" "}
      {queue.map((i) => (
        <Panel key={i.body.key} title="Pending sale">
          <p>{i.problem ?? "Waiting for server confirmation"}</p>
          <button
            onClick={() =>
              task.run(async () => {
                setQ(
                  await queueUpdate(key + "/queue", (q) =>
                    q.map((x) =>
                      x.body.key === i.body.key ? { body: x.body } : x,
                    ),
                  ),
                );
                await sync();
              })
            }
          >
            Retry
          </button>
          {i.problem && (
            <button
              onClick={() =>
                task.run(async () => {
                  if (cart.length) throw Error("Clear the current cart first");
                  setCart(i.body.lines);
                  pick(i.body.party ?? "");
                  disc(i.body.discount);
                  interstate(i.body.interstate);
                  setQ(
                    await queueUpdate(key + "/queue", (q) =>
                      q.filter((x) => x.body.key !== i.body.key),
                    ),
                  );
                  tell("Review the draft and payment before submitting again.");
                })
              }
            >
              Review declined draft
            </button>
          )}
        </Panel>
      ))}
    </>
  );
}
