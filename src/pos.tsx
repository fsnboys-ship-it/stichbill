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
import { proportional, scaledQuantity } from "../shared/quantity";
import { quote } from "../worker/pricing";
import { Form, Panel, field } from "./ui";
type Cart = {
  variant: string;
  qty: number;
  priceOverride?: number;
  discount: number;
}[];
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
        {typeof navigator.canShare === "function" && (
          <button
            onClick={() =>
              t.run(async () => {
                const response = await fetch(
                  "/api/invoice/" + doc.id + "?format=pdf",
                );
                if (!response.ok) throw Error("Could not load the invoice PDF");
                const file = new File(
                  [await response.blob()],
                  doc.number + ".pdf",
                  { type: "application/pdf" },
                );
                if (!navigator.canShare({ files: [file] }))
                  throw Error("Use Download PDF to attach the invoice.");
                try {
                  await navigator.share({
                    files: [file],
                    title: "Invoice " + doc.number,
                  });
                } catch (e) {
                  if (!(e instanceof DOMException && e.name === "AbortError"))
                    throw e;
                }
              })
            }
          >
            Share PDF
          </button>
        )}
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
    [held, setHeld] = useState<Row[]>([]),
    [query, q] = useState(""),
    [tileLimit, moreTiles] = useState(48),
    [party, pick] = useState(""),
    [customerSearch, searchCustomer] = useState(""),
    [newCustomer, showNewCustomer] = useState(false),
    [sizeProduct, chooseSize] = useState(""),
    [showCheckout, setShowCheckout] = useState(false),
    [seller, chooseSeller] = useState(s.user.id),
    [discount, disc] = useState(0),
    [inter, interstate] = useState(false),
    [method, pay] = useState("cash"),
    [tenders, setTenders] = useState<Record<string, number>>({}),
    [part, split] = useState(0),
    [second, other] = useState("credit"),
    [ready, setReady] = useState(false),
    [queue, setQ] = useState<Row[]>([]),
    [receipt, setReceipt] = useState<Row | null>(null),
    [msg, tell] = useState(""),
    ref = useRef(false),
    task = useTask();
  const variants = s.products.filter(
      (p) => p.active !== 0 && p.style_active !== 0,
    ),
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
    Promise.all([
      store(key + "/draft"),
      store(key + "/queue"),
      store(key + "/held"),
    ]).then(([d, items, savedHolds]) => {
      if (!live) return;
      if (d) {
        setCart(d.cart);
        pick(d.party);
        chooseSeller(d.seller ?? s.user.id);
        disc(d.discount);
        interstate(d.inter);
        pay(d.method);
        split(d.part);
        setTenders(d.tenders ?? {});
        other(d.second);
      }
      setQ(items ?? []);
      setHeld(savedHolds ?? []);
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, [key]);
  useEffect(() => {
    if (ready)
      void store(key + "/draft", {
        cart,
        tenders,
        party,
        seller,
        discount,
        inter,
        method,
        part,
        second,
      });
  }, [
    ready,
    key,
    cart,
    tenders,
    party,
    seller,
    discount,
    inter,
    method,
    part,
    second,
  ]);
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
    ...(l.priceOverride !== undefined ? { price: l.priceOverride } : {}),
  }));
  const customer = s.contacts.find((c) => c.id === party);
  let customerDiscount = 0;
  let prices: ReturnType<typeof quote> = [],
    error = "";
  try {
    const subtotal = detailed.reduce(
      (n, l) =>
        n +
        proportional(
          l.price,
          scaledQuantity(l.qty, l.scale ?? 1),
          l.scale ?? 1,
        ) -
        l.discount,
      0,
    );
    customerDiscount = proportional(
      Math.max(0, subtotal),
      customer?.discount_bps ?? 0,
      10000,
    );
    prices = quote(
      detailed.map((l) => ({
        ...l,
        price: l.price,
        scale: l.scale,
        rate: l.rate,
        inclusive: !!l.inclusive,
      })),
      Math.max(discount, customerDiscount),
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
  const byStyle = new Map<string, Row[]>();
  for (const p of matched) {
    const group = byStyle.get(p.product);
    if (group) group.push(p);
    else byStyle.set(p.product, [p]);
  }
  const groups = [...byStyle.values()];
  const sizeOptions = variants.filter((p) => p.product === sizeProduct);
  const customers = s.contacts.filter(
    (p) =>
      p.kind === "customer" &&
      (p.id === party ||
        [p.name, p.phone, p.email]
          .join(" ")
          .toLowerCase()
          .includes(customerSearch.toLowerCase())),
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
    const walletAmount =
      method === "store credit"
        ? total
        : method === "mixed"
          ? (tenders.wallet ?? 0)
          : 0;
    if (walletAmount > (customer?.wallet_balance ?? 0))
      throw Error("Insufficient store credit");
    const payments =
      method === "mixed"
        ? Object.entries(tenders)
            .filter(([m, n]) => m !== "wallet" && n > 0)
            .map(([method, amount]) => ({ method, amount }))
        : method === "store credit"
          ? []
          : method === "split"
            ? [
                { method: "cash", amount: part },
                ...(second === "credit"
                  ? []
                  : [{ method: second, amount: total - part }]),
              ]
            : method === "credit" || !total
              ? []
              : [{ method, amount: total }];
    if (
      !total &&
      s.user.role !== "cashier" &&
      !confirm("Authorise this zero-value sale?")
    )
      return;
    if (
      method === "mixed" &&
      (payments.reduce((n, p) => n + p.amount, walletAmount) > total ||
        (!party &&
          payments.reduce((n, p) => n + p.amount, walletAmount) !== total))
    )
      throw Error("Check payment total and customer for unpaid balance");
    const body = {
      walletAmount,
      authorizeZero: !total && s.user.role !== "cashier" ? true : undefined,
      key: crypto.randomUUID(),
      kind: "sale",
      expectedActor: s.user.id,
      expectedTotal: total,
      branch: s.branch,
      party: party || null,
      seller,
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
    setTenders({});
    setReceipt(null);
    setShowCheckout(false);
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
            {groups.slice(0, tileLimit).map((group) => {
              const p = group[0];
              const stock = group.reduce((n, v) => n + v.stock, 0);
              return (
                <button
                  className="product"
                  key={p.product}
                  disabled={stock <= 0}
                  onClick={() =>
                    group.length === 1 ? change(p.id, 1) : chooseSize(p.product)
                  }
                >
                  {p.image && <img src={"/api/file/" + p.image} alt="" />}
                  <small>{p.brand || p.category}</small>
                  <strong>{p.name}</strong>
                  <span>
                    {group.length === 1
                      ? p.size + " · " + p.colour
                      : group.length + " sizes / colours"}
                  </span>
                  <b>{money(p.price)}</b>
                  <small>{stock} in stock</small>
                </button>
              );
            })}
          </div>
          {groups.length > tileLimit && (
            <button onClick={() => moreTiles(tileLimit + 48)}>
              More products
            </button>
          )}
          {!matched.length && (
            <p>
              Add a product in Inventory → Products, then enter stock in
              Inventory → Stock.
            </p>
          )}
        </Panel>
        <button
          className="mobile-cart-button"
          onClick={() => setShowCheckout(true)}
        >
          View bill · {cart.length} items · {money(total)}
        </button>
        <div className={"pos-checkout" + (showCheckout ? " open" : "")}>
          <Panel title="Current bill">
            <button
              className="mobile-close"
              onClick={() => setShowCheckout(false)}
            >
              Back to products
            </button>
            <label>
              Search customers
              <input
                value={customerSearch}
                onChange={(e) => searchCustomer(e.target.value)}
                placeholder="Name, phone or email"
              />
            </label>
            <label>
              Customer
              <select value={party} onChange={(e) => pick(e.target.value)}>
                <option value="">Walk-in customer</option>
                {customers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={() => showNewCustomer(true)}>
              New customer
            </button>
            {party && <p>{s.contacts.find((p) => p.id === party)?.phone}</p>}
            <label>
              Salesperson
              <select
                value={seller}
                onChange={(e) => chooseSeller(e.target.value)}
              >
                {(s.salespeople ?? [{ id: s.user.id, name: s.user.name }]).map(
                  (p) => (
                    <option value={p.id} key={p.id}>
                      {p.name}
                    </option>
                  ),
                )}
              </select>
            </label>
            <div className="actions">
              <button
                disabled={!cart.length}
                onClick={() =>
                  task.run(async () => {
                    const name = prompt("Name for held bill")?.trim();
                    if (!name) return;
                    setHeld(
                      await queueUpdate(key + "/held", (list) => [
                        ...list,
                        {
                          id: crypto.randomUUID(),
                          name,
                          cart,
                          party,
                          discount,
                          method,
                          part,
                          second,
                          inter,
                          seller,
                          tenders,
                        },
                      ]),
                    );
                    setCart([]);
                    pick("");
                    disc(0);
                    split(0);
                    setTenders({});
                    pay("cash");
                  })
                }
              >
                Hold bill
              </button>
              {held.map((h) => (
                <button
                  key={h.id}
                  disabled={!!cart.length}
                  onClick={() =>
                    task.run(async () => {
                      setCart(h.cart);
                      pick(h.party);
                      disc(h.discount);
                      pay(h.method);
                      split(h.part);
                      other(h.second);
                      interstate(h.inter);
                      chooseSeller(h.seller);
                      setTenders(h.tenders);
                      setHeld(
                        await queueUpdate(key + "/held", (list) =>
                          list.filter((v) => v.id !== h.id),
                        ),
                      );
                    })
                  }
                >
                  Resume {h.name}
                </button>
              ))}
            </div>
            {detailed.map((l) => (
              <div className="cartline" key={l.variant}>
                <strong>
                  {l.name} · {l.size}
                </strong>
                <div className="actions">
                  <button onClick={() => change(l.variant, -1)}>−</button>
                  {(l.scale ?? 1) > 1 ? (
                    <input
                      aria-label={"Quantity " + l.sku}
                      type="number"
                      step={1 / l.scale}
                      min={1 / l.scale}
                      value={l.qty}
                      onChange={(e) =>
                        setCart((c) =>
                          c.map((i) =>
                            i.variant === l.variant
                              ? { ...i, qty: Number(e.target.value) }
                              : i,
                          ),
                        )
                      }
                    />
                  ) : (
                    l.qty
                  )}
                  <button onClick={() => change(l.variant, 1)}>+</button>
                  <div>
                    {s.user.role !== "cashier" && (
                      <span>
                        Unit price ₹{" "}
                        <input
                          aria-label={"Unit price " + l.sku}
                          type="number"
                          step=".01"
                          min="0"
                          value={l.price / 100}
                          onChange={(e) =>
                            setCart((c) =>
                              c.map((i) =>
                                i.variant === l.variant
                                  ? {
                                      ...i,
                                      priceOverride: Math.round(
                                        Number(e.target.value) * 100,
                                      ),
                                    }
                                  : i,
                              ),
                            )
                          }
                        />
                      </span>
                    )}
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
            <div className="actions" aria-label="Quick discount">
              {[0, 5, 10, 15].map((pct) => (
                <button
                  type="button"
                  key={pct}
                  onClick={() =>
                    disc(
                      Math.round(
                        (detailed.reduce(
                          (n, l) => n + l.price * l.qty - l.discount,
                          0,
                        ) *
                          pct) /
                          100,
                      ),
                    )
                  }
                >
                  {pct}% off
                </button>
              ))}
            </div>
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
                {[
                  "cash",
                  "UPI",
                  "card",
                  "bank",
                  "credit",
                  "store credit",
                  "split",
                  "mixed",
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            {customerDiscount > 0 && (
              <p>Customer discount {money(customerDiscount)}</p>
            )}
            {method === "mixed" && (
              <>
                {["cash", "UPI", "card", "bank", "wallet"].map((m) => (
                  <label key={m}>
                    {m === "wallet" ? "Store credit" : m} ₹
                    <input
                      type="number"
                      min="0"
                      step=".01"
                      value={(tenders[m] ?? 0) / 100}
                      onChange={(e) =>
                        setTenders({
                          ...tenders,
                          [m]: Math.max(
                            0,
                            Math.round(Number(e.target.value) * 100),
                          ),
                        })
                      }
                    />
                  </label>
                ))}
                <p>
                  Unpaid balance{" "}
                  {money(
                    total - Object.values(tenders).reduce((a, b) => a + b, 0),
                  )}
                </p>
              </>
            )}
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
                  <select
                    value={second}
                    onChange={(e) => other(e.target.value)}
                  >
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
      </div>
      {sizeProduct && (
        <div className="modal-backdrop" role="presentation">
          <Panel title={"Choose size · " + sizeOptions[0]?.name}>
            <div className="actions">
              {sizeOptions.map((p) => (
                <button
                  key={p.id}
                  disabled={p.stock <= 0}
                  onClick={() => {
                    change(p.id, 1);
                    chooseSize("");
                  }}
                >
                  {p.size} · {p.colour} · {p.stock} left
                </button>
              ))}
            </div>
            <button onClick={() => chooseSize("")}>Cancel</button>
          </Panel>
        </div>
      )}
      {newCustomer && (
        <div className="modal-backdrop" role="presentation">
          <Panel title="New customer">
            <Form
              fields={[
                field("name", "Name"),
                field("phone", "Phone with country code", true),
                {
                  name: "email",
                  title: "Email",
                  type: "email",
                  optional: true,
                },
              ]}
              action="Save customer"
              submit={async (d) => {
                const saved = await api("master/contact", {
                  ...d,
                  kind: "customer",
                });
                await reload();
                pick(saved.id);
                showNewCustomer(false);
              }}
            />
            <button onClick={() => showNewCustomer(false)}>Cancel</button>
          </Panel>
        </div>
      )}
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
