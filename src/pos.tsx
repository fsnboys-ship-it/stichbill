import { apiRoot } from "./lib";
import {
  Ticket,
  ArrowRight,
  Pause,
  Plus,
  Banknote,
  CreditCard,
  QrCode,
  ChevronRight,
} from "lucide-react";
import { ItemDialog } from "./bill-items";
import { available } from "./item-search";
import { SizeGrid } from "./size-grid";
import { BillTable, type CartLine } from "./bill-table";
import { POSMeasurements } from "./measurements";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { phoneIdentity } from "../shared/customer-phone";
import { normalizeOfferCode, offerCodePattern } from "../shared/campaign-card";
import {
  CustomerFields,
  resolveBuyer,
  emptyBuyer,
  type Buyer,
} from "./billing-customer";
import { Panel } from "./ui";
type Cart = CartLine[];
export function Receipt({ doc }: { doc: Row }) {
  const [share, set] = useState(""),
    t = useTask();
  return (
    <div className="receipt">
      <strong>Invoice {doc.number}</strong>
      {doc.amount !== undefined && (
        <span>Sale saved · {money(doc.amount)}</span>
      )}
      <div className="actions">
        {["A4", "Thermal", "PDF"].map((x) => (
          <a
            key={x}
            target="_blank"
            rel="noreferrer"
            href={apiRoot + "invoice/" + doc.id + "?format=" + x.toLowerCase()}
          >
            {x === "PDF" ? "Download PDF" : "Print " + x}
          </a>
        ))}
        {typeof navigator.canShare === "function" && (
          <button
            onClick={() =>
              t.run(async () => {
                const response = await fetch(
                  apiRoot + "invoice/" + doc.id + "?format=pdf",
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
    [picker, setPicker] = useState<"browse" | { grid: string } | null>(null),
    [buyer, setBuyer] = useState<Buyer>(emptyBuyer),
    [partial, setPartial] = useState(false),
    [paidNow, setPaidNow] = useState(""),
    nameRef = useRef<HTMLInputElement>(null),
    partialRef = useRef<HTMLInputElement>(null),
    [cashReceived, setCashReceived] = useState(""),
    [offerCode, setOfferCode] = useState(""),
    [desktop, setDesktop] = useState(
      () => matchMedia("(min-width: 851px)").matches,
    ),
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
    nextItem = useRef<HTMLInputElement>(null),
    cashField = useRef<HTMLInputElement>(null),
    methodField = useRef<HTMLSelectElement>(null),
    billList = useRef<HTMLDivElement>(null),
    paymentPanel = useRef<HTMLDivElement>(null),
    ref = useRef(false),
    task = useTask();
  useEffect(() => {
    const media = matchMedia("(min-width: 851px)");
    const update = () => setDesktop(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!receipt || !billList.current) return;
    const success = billList.current.querySelector(".sale-success");
    if (success) success.scrollIntoView({ block: "nearest" });
  }, [receipt]);

  function focusPayment() {
    if (partialRef.current) {
      partialRef.current.focus();
      partialRef.current.select();
    } else if (cashField.current) {
      cashField.current.focus();
      cashField.current.select();
    } else {
      methodField.current?.focus();
    }
  }
  useEffect(() => {
    if (!ready || !desktop || picker) return;
    if (document.activeElement === document.body && !receipt)
      nameRef.current?.focus();
    function shortcut(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return;
      if (event.key === "F2") {
        event.preventDefault();
        nextItem.current?.focus();
      } else if (event.key === "F3") {
        event.preventDefault();
        setPicker("browse");
      } else if (event.key === "F4") {
        event.preventDefault();
        focusPayment();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [ready, desktop, picker]);
  function addProduct(product: Row, requested?: number) {
    const remaining = available(product, quantities.get(product.id));
    if (!remaining) {
      tell(
        product.stock
          ? "All available stock is already on this bill."
          : "This item is out of stock.",
      );
      nextItem.current?.focus();
      return;
    }
    const qty = Math.min(requested ?? 1, remaining);
    setCart((c) =>
      c.some((i) => i.variant === product.id)
        ? c.map((i) =>
            i.variant === product.id
              ? { ...i, qty: Math.round((i.qty + qty) * 1000) / 1000 }
              : i,
          )
        : [...c, { variant: product.id, qty, discount: 0 }],
    );
    setReceipt(null);
    tell("");
    requestAnimationFrame(() =>
      document
        .getElementById("bill-row-" + product.id)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  const variants = useMemo(
    () => s.products.filter((p) => p.active !== 0 && p.style_active !== 0),
    [s.products],
  );
  const lookup = useMemo(
    () => resolveBuyer(s.contacts, buyer),
    [s.contacts, buyer],
  );
  const { customer, isNew, warning } = lookup;
  const party = customer?.id ?? "";
  const hasBuyer = !!party || isNew;
  function restoreBuyer(d: Row) {
    const contact = s.contacts.find((c) => c.id === d.party);
    setBuyer(
      d.buyer ??
        (d.party
          ? {
              id: d.party,
              name: contact?.name ?? "",
              phone: contact?.phone ?? "",
            }
          : emptyBuyer),
    );
    setPartial(d.partial ?? false);
    setPaidNow(d.paidNow ?? "");
  }
  function resetBuyer() {
    setBuyer(emptyBuyer);
    setPartial(false);
    setPaidNow("");
  }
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
        restoreBuyer(d);
        chooseSeller(d.seller ?? s.user.id);
        disc(d.discount);
        interstate(d.inter);
        pay(d.method);
        split(d.part);
        setTenders(d.tenders ?? {});
        setCashReceived(d.cashReceived ?? "");
        setOfferCode(d.offerCode ?? "");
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
        cashReceived,
        offerCode,
        party,
        buyer,
        partial,
        paidNow,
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
    cashReceived,
    offerCode,
    party,
    buyer,
    partial,
    paidNow,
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
          setReceipt({ ...result, amount: item.body.expectedTotal });
          tell("");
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
  const quantities = useMemo(
    () => new Map(cart.map((l) => [l.variant, l.qty])),
    [cart],
  );
  const detailed: (Cart[number] & Row)[] = cart.map((l) => ({
    ...variants.find((v) => v.id === l.variant),
    ...l,
    ...(l.priceOverride !== undefined ? { price: l.priceOverride } : {}),
  }));
  let amount = 0;
  let lineAmounts: number[] = [];
  let customerDiscount = 0;
  let prices: ReturnType<typeof quote> = [],
    error = "";
  try {
    lineAmounts = detailed.map((l) =>
      proportional(l.price, scaledQuantity(l.qty, l.scale ?? 1), l.scale ?? 1),
    );
    amount = lineAmounts.reduce((n, v) => n + v, 0);
    const subtotal = amount - detailed.reduce((n, l) => n + l.discount, 0);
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
    error =
      discount > amount
        ? "Discount cannot exceed the amount."
        : "Check the quantity and rate.";
  }
  const total = prices.reduce((a, v) => a + v.total, 0);
  const problemLine = detailed.find((l) => !l.id || l.qty > l.stock);
  if (problemLine)
    error = problemLine.id
      ? problemLine.name +
        " · Only " +
        problemLine.stock +
        " in stock. Reduce the quantity."
      : "This item is unavailable. Remove it from the bill.";
  const partialAllowed = ["cash", "UPI", "card", "bank"].includes(method);
  const payingPart = partialAllowed && partial;
  const portion = Math.round(Number(paidNow) * 100);
  function selectMethod(value: string) {
    pay(value);
    if (!["cash", "UPI", "card", "bank"].includes(value)) setPartial(false);
    setCashReceived("");
  }
  const inputCash =
    cashReceived === "" ? total : Math.round(Number(cashReceived) * 100);
  const subtotalDiscount = prices.reduce((sum, line) => sum + line.discount, 0);
  const paid = payingPart
    ? portion
    : method === "credit"
      ? 0
      : method === "mixed"
        ? Object.values(tenders).reduce((a, b) => a + b, 0)
        : method === "split" && second === "credit"
          ? part
          : total;
  const received = method === "cash" && !payingPart ? inputCash : paid;
  async function checkout() {
    if (warning) throw Error(warning);
    if (payingPart && !hasBuyer)
      throw Error("Enter a customer name for partial payment.");
    if (
      payingPart &&
      (!Number.isSafeInteger(portion) || portion <= 0 || portion >= total)
    )
      throw Error(
        "Enter a partial payment greater than zero and below the total.",
      );
    if (!cart.length || error)
      throw Error("Add an item and check the quantity and rate");
    if (
      !payingPart &&
      method === "cash" &&
      (!Number.isSafeInteger(inputCash) || inputCash < total)
    )
      throw Error(
        "Cash received is less than the total. Check payment or choose another payment method.",
      );
    if (
      (method === "credit" ||
        (method === "split" && second === "credit" && total > part)) &&
      !hasBuyer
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
              : [{ method, amount: payingPart ? portion : total }];
    if (
      !total &&
      s.user.role !== "cashier" &&
      !confirm("Authorise this zero-value sale?")
    )
      return;
    if (
      method === "mixed" &&
      (payments.reduce((n, p) => n + p.amount, walletAmount) > total ||
        (!hasBuyer &&
          payments.reduce((n, p) => n + p.amount, walletAmount) !== total))
    )
      throw Error("Check payment total and customer for unpaid balance");
    const code = normalizeOfferCode(offerCode);
    if (code && !offerCodePattern.test(code))
      throw Error(
        "Use 1–24 letters, digits, hyphens or underscores for the offer code.",
      );
    let customerId = party;
    if (isNew) {
      if (!navigator.onLine)
        throw Error("Connect to save a new customer. Your bill is still here.");
      const phone = phoneIdentity(buyer.phone);
      const saved = await api("master/contact", {
        kind: "customer",
        name: buyer.name.trim(),
        phone: phone ? "+" + phone : "",
        reusePhone: true,
      });
      customerId = saved.id;
      if (saved.reused) {
        await reload();
        throw Error(
          "That number already belongs to a customer. Review the match before completing the sale.",
        );
      }
      setBuyer({ ...buyer, id: saved.id });
    }
    const body = {
      offerCode: code || undefined,
      walletAmount,
      authorizeZero: !total && s.user.role !== "cashier" ? true : undefined,
      key: crypto.randomUUID(),
      kind: "sale",
      expectedActor: s.user.id,
      expectedTotal: total,
      branch: s.branch,
      party: customerId || null,
      seller,
      interstate: inter,
      discount,
      lines: cart,
      payments,
    };

    setQ(await queueUpdate(key + "/queue", (q) => [...q, { body }], true));
    setCart([]);
    disc(0);
    resetBuyer();
    split(0);
    setTenders({});
    setCashReceived("");
    setOfferCode("");

    setReceipt(null);
    pay("cash");
    interstate(false);

    tell("");

    await sync();
  }
  return (
    <>
      <div className="pos">
        <div className="customer-panel">
          <Panel title="Customer and salesperson">
            <CustomerFields
              buyer={buyer}
              nameRef={nameRef}
              change={setBuyer}
              lookup={lookup}
              people={s.salespeople ?? [s.user]}
              seller={seller}
              chooseSeller={chooseSeller}
              ready={ready && !task.busy}
              focusProducts={() => nextItem.current?.focus()}
            />
          </Panel>
        </div>
        <div className="items-panel">
          <Panel title="Current bill">
            <div className="bill-tools">
              <button
                className="select-shortcut"
                disabled={!ready}
                onClick={() => nextItem.current?.focus()}
              >
                Select item <kbd>F2</kbd>
              </button>
              <button
                disabled={!ready}
                onClick={() => setPicker("browse")}
                className="pick-item"
                aria-label="Add item"
                aria-keyshortcuts="F3"
              >
                <Plus />
                Add item <kbd>F3</kbd>
              </button>
              {desktop ? (
                <button className="payment-shortcut" onClick={focusPayment}>
                  Payment <kbd>F4</kbd>
                </button>
              ) : (
                !!cart.length && (
                  <button
                    className="jump-payment"
                    onClick={() =>
                      paymentPanel.current?.scrollIntoView({ block: "end" })
                    }
                  >
                    Payment · {money(total)} <ChevronRight />
                  </button>
                )
              )}
            </div>
            <div className="actions hold-actions">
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
                          buyer,
                          partial,
                          paidNow,
                          discount,
                          method,
                          part,
                          second,
                          inter,
                          seller,
                          tenders,
                          cashReceived,
                          offerCode,
                        },
                      ]),
                    );

                    interstate(false);
                    setCart([]);
                    resetBuyer();
                    disc(0);
                    split(0);
                    setTenders({});
                    setCashReceived("");
                    setOfferCode("");

                    pay("cash");
                  })
                }
              >
                <Pause /> Hold bill
              </button>
              {held.map((h) => (
                <button
                  key={h.id}
                  disabled={!!cart.length}
                  onClick={() =>
                    task.run(async () => {
                      setCart(h.cart);
                      restoreBuyer(h);
                      disc(h.discount);
                      pay(h.method);
                      split(h.part);
                      other(h.second);
                      interstate(h.inter);
                      chooseSeller(h.seller);
                      setTenders(h.tenders ?? {});
                      setCashReceived(h.cashReceived ?? "");
                      setOfferCode(h.offerCode ?? "");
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
            <div className="bill-list" ref={billList}>
              {receipt && !cart.length && (
                <div className="sale-success">
                  <Receipt key={receipt.id} doc={receipt} />
                  <button
                    className="primary"
                    onClick={() => {
                      setReceipt(null);
                      requestAnimationFrame(() => nameRef.current?.focus());
                    }}
                  >
                    Next bill <ChevronRight />
                  </button>
                </div>
              )}
              {(!receipt || !!cart.length) && (
                <BillTable
                  variants={variants}
                  lines={detailed}
                  totals={lineAmounts}
                  quantities={quantities}
                  ready={ready}
                  next={nextItem}
                  add={addProduct}
                  grid={() => setPicker({ grid: "" })}
                  update={(id, values) =>
                    setCart((c) =>
                      c.map((l) =>
                        l.variant === id ? { ...l, ...values } : l,
                      ),
                    )
                  }
                  remove={(id) =>
                    setCart((c) => c.filter((l) => l.variant !== id))
                  }
                />
              )}
              {queue.map((i) => (
                <Panel key={i.body.key} title="Pending sale">
                  <p>
                    {i.problem ??
                      "Pending sync: waiting for server confirmation"}
                  </p>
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
                          if (cart.length)
                            throw Error("Clear the current cart first");
                          setCart(i.body.lines);
                          restoreBuyer(i.body);
                          disc(i.body.discount);
                          interstate(i.body.interstate);
                          setOfferCode(i.body.offerCode ?? "");
                          setQ(
                            await queueUpdate(key + "/queue", (q) =>
                              q.filter((x) => x.body.key !== i.body.key),
                            ),
                          );
                          tell(
                            "Review the draft and payment before submitting again.",
                          );
                        })
                      }
                    >
                      Review declined draft
                    </button>
                  )}
                </Panel>
              ))}
              {customer && (
                <POSMeasurements
                  key={s.branch + "/" + customer.id}
                  branch={s.branch}
                  customer={customer.id}
                />
              )}
            </div>
          </Panel>
          <div className="bill-extras">
            {cart.some((l) => l.discount > 0) && (
              <button
                onClick={() => {
                  disc(0);
                  setCart((c) => c.map((l) => ({ ...l, discount: 0 })));
                }}
              >
                Remove saved discount
              </button>
            )}
            <label>
              <input
                type="checkbox"
                checked={inter}
                onChange={(e) => interstate(e.target.checked)}
              />{" "}
              Interstate supply
            </label>
            <label>
              <Ticket aria-hidden="true" />
              Offer code (optional)
              <input
                value={offerCode}
                onChange={(e) => setOfferCode(e.target.value)}
                maxLength={24}
                autoComplete="off"
              />
            </label>
            {offerCode && (
              <small>The campaign code does not change the total.</small>
            )}
          </div>
        </div>
        <div className="payment-panel" ref={paymentPanel}>
          <Panel title="Payment summary">
            <div className="payment-body">
              <div className="bill-entry">
                <div className="gross-amount">
                  Amount <strong>{money(amount)}</strong>
                </div>
                <label>
                  Discount ₹
                  <input
                    aria-label="Discount ₹"
                    type="number"
                    min="0"
                    step=".01"
                    placeholder="0.00"
                    value={discount ? discount / 100 : ""}
                    onChange={(e) =>
                      disc(Math.max(0, Math.round(+e.target.value * 100)))
                    }
                  />
                </label>
                <label className="part-toggle">
                  <input
                    type="checkbox"
                    checked={payingPart}
                    onChange={(e) => {
                      if (!partialAllowed) selectMethod("cash");
                      setPartial(e.target.checked);
                      setPaidNow("");
                      setCashReceived("");
                      if (e.target.checked)
                        requestAnimationFrame(() =>
                          partialRef.current?.focus(),
                        );
                    }}
                  />{" "}
                  Partial payment
                </label>
                {payingPart && (
                  <label>
                    Paid now ₹
                    <input
                      type="number"
                      min=".01"
                      step=".01"
                      placeholder="0.00"
                      ref={partialRef}
                      value={paidNow}
                      onChange={(e) => setPaidNow(e.target.value)}
                    />
                  </label>
                )}
              </div>
              <div className="payment-medium">
                <span>Payment medium</span>
                <div className="pay-options">
                  {["cash", "UPI", "card"].map((value, i) => {
                    const Icon = [Banknote, QrCode, CreditCard][i];
                    return (
                      <button
                        key={value}
                        aria-pressed={method === value}
                        onClick={() => selectMethod(value)}
                      >
                        <Icon />
                        {value === "UPI"
                          ? value
                          : value === "cash"
                            ? "Cash"
                            : "Card"}
                      </button>
                    );
                  })}
                </div>
                <label className="pay-select">
                  <span>Payment method</span>
                  <select
                    className={
                      ["cash", "UPI", "card"].includes(method)
                        ? "quick-method"
                        : ""
                    }
                    aria-label="Payment method"
                    ref={methodField}
                    value={method}
                    onChange={(e) => selectMethod(e.target.value)}
                  >
                    {[
                      "cash",
                      "UPI",
                      "card",
                      "bank",
                      "credit",
                      "store credit",
                      "split",
                      "mixed",
                    ]
                      .filter(
                        (x) =>
                          !payingPart ||
                          ["cash", "UPI", "card", "bank"].includes(x),
                      )
                      .map((x) => (
                        <option value={x} key={x}>
                          {x === "store credit" ? "Store credit" : x}
                        </option>
                      ))}
                  </select>
                  {["cash", "UPI", "card"].includes(method) && (
                    <b aria-hidden="true">More</b>
                  )}
                </label>
              </div>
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
              <div className="bill-summary">
                {subtotalDiscount > discount && (
                  <p>
                    Discount applied <strong>{money(subtotalDiscount)}</strong>
                  </p>
                )}
                {s.shop.mode === "Regular" && (
                  <p>
                    GST in total{" "}
                    <strong>
                      {money(
                        prices.reduce(
                          (sum, line) =>
                            sum + line.cgst + line.sgst + line.igst,
                          0,
                        ),
                      )}
                    </strong>
                  </p>
                )}
                {!payingPart && method === "cash" && (
                  <label>
                    Cash received ₹
                    <input
                      ref={cashField}
                      type="number"
                      min="0"
                      step=".01"
                      placeholder={(total / 100).toFixed(2)}
                      value={cashReceived}
                      onChange={(ev) => setCashReceived(ev.target.value)}
                    />
                  </label>
                )}
                {!payingPart && method === "cash" && cashReceived !== "" && (
                  <p>
                    Change due{" "}
                    <strong>{money(Math.max(0, received - total))}</strong>
                  </p>
                )}
                {payingPart && portion >= total && total > 0 && (
                  <p role="alert">Paid now must be less than the total.</p>
                )}
                {received < total && (
                  <p>
                    Balance due{" "}
                    <strong>{money(Math.max(0, total - received))}</strong>
                  </p>
                )}
              </div>
            </div>
            <div className="checkout-footer">
              <div className="total">
                Total <strong>{money(total)}</strong>
              </div>
              <button
                disabled={!ready || task.busy || !cart.length}
                onClick={() => task.run(checkout)}
              >
                Complete sale <ArrowRight />
              </button>
              <p role="status">{error || task.error || msg}</p>
            </div>
          </Panel>
        </div>
      </div>
      {picker && typeof picker === "object" ? (
        <SizeGrid
          variants={variants}
          initial={picker.grid}
          quantities={quantities}
          close={() => setPicker(null)}
          onAdd={(entries) => {
            for (const { item, qty } of entries) addProduct(item, qty);
            setPicker(null);
          }}
        />
      ) : (
        picker && (
          <ItemDialog
            grid={(filter) => setPicker({ grid: filter })}
            variants={variants}
            quantities={quantities}
            add={(v) => {
              setPicker(null);
              addProduct(v);
            }}
            close={() => setPicker(null)}
          />
        )
      )}
    </>
  );
}
