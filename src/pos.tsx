import {
  ScanBarcode,
  Search,
  UserPlus,
  Pause,
  Plus,
  PackagePlus,
  Check,
  Trash2,
  Banknote,
  CreditCard,
  QrCode,
  ChevronRight,
} from "lucide-react";
import {
  ItemDialog,
  ProductPhoto,
  available,
  variantLabel,
} from "./bill-items";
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
      {doc.amount !== undefined && (
        <span>Sale saved · {money(doc.amount)}</span>
      )}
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
    [picker, setPicker] = useState<"browse" | "create" | null>(null),
    [tileLimit, moreTiles] = useState(48),
    [party, pick] = useState(""),
    [customerSearch, searchCustomer] = useState(""),
    [cashReceived, setCashReceived] = useState(""),
    [offerCode, setOfferCode] = useState(""),
    [desktop, setDesktop] = useState(
      () => matchMedia("(min-width: 851px)").matches,
    ),
    [newCustomer, showNewCustomer] = useState(false),
    [sizeProduct, chooseSize] = useState(""),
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
    productSearch = useRef<HTMLInputElement>(null),
    cashField = useRef<HTMLInputElement>(null),
    methodField = useRef<HTMLSelectElement>(null),
    billList = useRef<HTMLDivElement>(null),
    [highlight, setHighlight] = useState(-1),
    paymentPanel = useRef<HTMLDivElement>(null),
    [showPayShortcut, setShowPayShortcut] = useState(false),
    ref = useRef(false),
    task = useTask();
  useEffect(() => {
    const media = matchMedia("(min-width: 851px)");
    const update = () => setDesktop(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (desktop || !paymentPanel.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      setShowPayShortcut(!entry.isIntersecting);
    });
    observer.observe(paymentPanel.current);
    return () => observer.disconnect();
  }, [desktop]);
  useEffect(() => {
    if (!receipt || !billList.current) return;
    const success = billList.current.querySelector(".sale-success");
    if (success) success.scrollIntoView({ block: "nearest" });
  }, [receipt]);

  function focusPayment() {
    if (cashField.current) {
      cashField.current.focus();
      cashField.current.select();
    } else {
      methodField.current?.focus();
    }
  }
  useEffect(() => {
    if (!ready || !desktop || newCustomer || sizeProduct || picker) return;
    productSearch.current?.focus();
    function shortcut(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return;
      if (event.key === "F2") {
        event.preventDefault();
        productSearch.current?.select();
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
  }, [ready, desktop, newCustomer, sizeProduct, picker]);
  function resetSearch() {
    q("");
    setHighlight(-1);
    moreTiles(48);
  }
  function addProduct(product: Row) {
    const remaining = available(product, quantities.get(product.id));
    if (!remaining) {
      tell(
        product.stock
          ? "All available stock is already on this bill."
          : "This item is out of stock.",
      );
      productSearch.current?.select();
      return;
    }
    change(product.id, Math.min(1, remaining));
    setReceipt(null);
    resetSearch();
    tell("");
    productSearch.current?.focus();
    requestAnimationFrame(() => {
      const row = billList.current?.querySelector(
        '[data-item="' + product.id + '"]',
      );
      row?.scrollIntoView({ block: "nearest" });
    });
  }
  function selectGroup(group: Row[]) {
    if (group.length === 1) addProduct(group[0]);
    else chooseSize(group[0].product);
  }
  const variants = useMemo(
      () => s.products.filter((p) => p.active !== 0 && p.style_active !== 0),
      [s.products],
    ),
    change = (v: string, delta: number) =>
      setCart((c) =>
        c.some((i) => i.variant === v)
          ? c
              .map((i) =>
                i.variant === v
                  ? { ...i, qty: Math.round((i.qty + delta) * 1000) / 1000 }
                  : i,
              )
              .filter((i) => i.qty > 0)
          : [...c, { variant: v, qty: delta, discount: 0 }],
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
  const directOptions = useMemo(
    () =>
      variants.map((v) => {
        const left = available(v, quantities.get(v.id));
        return (
          <option key={v.id} value={v.id} disabled={!left}>
            {v.name} · {variantLabel(v)} · {money(v.price)} · {left} left
          </option>
        );
      }),
    [variants, quantities],
  );
  const styles = useMemo(() => {
    const grouped = new Map<string, Row[]>();
    for (const v of variants) {
      if (!grouped.has(v.product)) grouped.set(v.product, []);
      grouped.get(v.product)!.push(v);
    }
    return grouped;
  }, [variants]);
  const detailed: (Cart[number] & Row)[] = cart.map((l) => ({
    ...variants.find((v) => v.id === l.variant),
    ...l,
    ...(l.priceOverride !== undefined ? { price: l.priceOverride } : {}),
  }));
  const customer = s.contacts.find((c) => c.id === party);
  let customerDiscount = 0,
    catalogueSubtotal = 0;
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
    catalogueSubtotal =
      subtotal + detailed.reduce((sum, line) => sum + line.discount, 0);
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
    term = query.trim().toLowerCase(),
    matched = !term
      ? []
      : variants.filter((p) =>
          [p.name, p.sku, p.barcode, p.size, p.colour]
            .join(" ")
            .toLowerCase()
            .includes(term),
        );
  const byStyle = new Map<string, Row[]>();
  for (const p of matched) {
    const group = byStyle.get(p.product);
    if (group) group.push(p);
    else byStyle.set(p.product, [p]);
  }
  const groups = [...byStyle.values()];
  const sizeOptions = variants.filter((p) => p.product === sizeProduct);
  const problemLine = detailed.find((l) => !l.id || l.qty > l.stock);
  if (problemLine)
    error = problemLine.id
      ? problemLine.name +
        " · Only " +
        problemLine.stock +
        " in stock. Reduce the quantity."
      : "This item is unavailable. Remove it from the bill.";
  const customers = s.contacts.filter(
    (p) =>
      p.kind === "customer" &&
      (p.id === party ||
        [p.name, p.phone, p.email]
          .join(" ")
          .toLowerCase()
          .includes(customerSearch.toLowerCase())),
  );
  const searchPhone = desktop ? phoneIdentity(customerSearch) : null;
  const phoneMatches = searchPhone
    ? s.contacts.filter(
        (c) =>
          c.kind === "customer" && phoneIdentity(c.phone ?? "") === searchPhone,
      )
    : [];
  const visibleCustomers = phoneMatches.length ? phoneMatches : customers;
  const inputCash =
    cashReceived === "" ? total : Math.round(Number(cashReceived) * 100);
  const subtotalDiscount = prices.reduce((sum, line) => sum + line.discount, 0);
  const paid =
    method === "credit"
      ? 0
      : method === "mixed"
        ? Object.values(tenders).reduce((a, b) => a + b, 0)
        : method === "split" && second === "credit"
          ? part
          : total;
  const received = method === "cash" ? inputCash : paid;
  function lookupCustomer(value: string) {
    searchCustomer(value);
    if (!desktop) return;
    const key = phoneIdentity(value);
    const matches = key
      ? s.contacts.filter(
          (c) => c.kind === "customer" && phoneIdentity(c.phone ?? "") === key,
        )
      : [];
    pick(matches.length === 1 ? matches[0].id : "");
  }
  async function checkout() {
    if (!cart.length || error) throw Error("Add an item and check discounts");
    if (
      method === "cash" &&
      (!Number.isSafeInteger(inputCash) || inputCash < total)
    )
      throw Error(
        "Cash received is less than the total. Check payment or choose another payment method.",
      );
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
    const code = normalizeOfferCode(offerCode);
    if (code && !offerCodePattern.test(code))
      throw Error(
        "Use 1–24 letters, digits, hyphens or underscores for the offer code.",
      );
    const body = {
      offerCode: code || undefined,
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
    setCashReceived("");
    setOfferCode("");
    searchCustomer("");
    setReceipt(null);
    pay("cash");
    interstate(false);
    resetSearch();
    tell("");
    if (desktop) productSearch.current?.focus();
    await sync();
  }
  const customerControls = (
    <div className="customer-fields">
      <label>
        {desktop ? "Customer phone lookup" : "Search customers"}
        <input
          value={customerSearch}
          disabled={!ready}
          onChange={(e) => lookupCustomer(e.target.value)}
          placeholder={
            desktop ? "Phone number or customer name" : "Name, phone or email"
          }
        />
      </label>
      <label>
        Customer
        <select
          value={party}
          disabled={!ready}
          onChange={(e) => {
            pick(e.target.value);
            searchCustomer("");
          }}
        >
          <option value="">Walk-in customer</option>
          {visibleCustomers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.phone ? " · " + p.phone : ""}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={!ready}
        onClick={() => showNewCustomer(true)}
      >
        <UserPlus /> New customer
      </button>
      {desktop && phoneMatches.length > 1 && (
        <p role="status">
          More than one customer has this number. Choose the correct customer.
        </p>
      )}

      <label>
        Salesperson
        <select value={seller} onChange={(e) => chooseSeller(e.target.value)}>
          {(s.salespeople ?? [{ id: s.user.id, name: s.user.name }]).map(
            (p) => (
              <option value={p.id} key={p.id}>
                {p.name}
              </option>
            ),
          )}
        </select>
      </label>
    </div>
  );
  return (
    <>
      <div className="pos">
        <div className="customer-panel">
          {desktop ? (
            <Panel title="Customer and salesperson">{customerControls}</Panel>
          ) : (
            <details className="panel">
              <summary>
                {customer?.name || "Walk-in customer"} · Salesperson
              </summary>
              {customerControls}
            </details>
          )}
        </div>
        <div className="items-panel">
          <Panel title="Current bill">
            <div className="counter-hints">
              <button onClick={() => productSearch.current?.select()}>
                Search <kbd>F2</kbd>
              </button>
              <button onClick={focusPayment}>
                Payment <kbd>F4</kbd>
              </button>
            </div>
            <div className="bill-tools">
              <button
                className="add-item"
                disabled={!ready}
                onClick={() => setPicker("browse")}
                aria-label="Add item"
                aria-keyshortcuts="F3"
              >
                <Plus />
                Add item <kbd>F3</kbd>
              </button>
              <div className="item-search">
                <Search />
                <input
                  disabled={!ready}
                  ref={productSearch}
                  aria-label="Search products"
                  placeholder="Scan barcode or search"
                  value={query}
                  onChange={(e) => {
                    q(e.target.value);
                    tell("");
                    setHighlight(-1);
                    moreTiles(48);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") resetSearch();
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault();
                      const next = Math.max(
                        0,
                        Math.min(
                          Math.min(groups.length, tileLimit) - 1,
                          highlight + (e.key === "ArrowDown" ? 1 : -1),
                        ),
                      );
                      setHighlight(next);
                      document
                        .getElementById("match-" + next)
                        ?.scrollIntoView({ block: "nearest" });
                    }
                    if (e.key !== "Enter" || !term || e.nativeEvent.isComposing)
                      return;
                    e.preventDefault();
                    const exact = matched.find(
                      (v) =>
                        v.barcode === query.trim() || v.sku === query.trim(),
                    );
                    if (highlight >= 0 && groups[highlight])
                      selectGroup(groups[highlight]);
                    else if (exact) addProduct(exact);
                    else if (groups.length === 1) selectGroup(groups[0]);
                  }}
                />
                <ScanBarcode />
                {term && (
                  <div className="bill-search-results">
                    {groups.slice(0, tileLimit).map((group, index) => {
                      const p = group[0];
                      const stock =
                        Math.round(
                          group.reduce(
                            (sum, v) =>
                              sum + available(v, quantities.get(v.id)),
                            0,
                          ) * 1000,
                        ) / 1000;
                      return (
                        <button
                          key={p.product}
                          id={"match-" + index}
                          className={index === highlight ? "highlighted" : ""}
                          disabled={stock <= 0}
                          onClick={() => selectGroup(group)}
                        >
                          <span>
                            <strong>{p.name}</strong>
                            <small>
                              {group.length > 1
                                ? group.length + " size options"
                                : [p.sku, p.size, p.colour]
                                    .filter(Boolean)
                                    .join(" · ")}{" "}
                              · {stock} left
                            </small>
                          </span>
                          <b>{money(p.price)}</b>
                        </button>
                      );
                    })}
                    {groups.length > tileLimit && (
                      <button onClick={() => moreTiles(tileLimit + 48)}>
                        More products
                      </button>
                    )}
                    {!groups.length && <p>No matching products.</p>}
                  </div>
                )}
              </div>
              {["owner", "manager"].includes(s.user.role) && (
                <button
                  disabled={!ready}
                  className="new-product"
                  onClick={() => setPicker("create")}
                >
                  <PackagePlus />
                  New product
                </button>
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
                    resetSearch();
                    interstate(false);
                    setCart([]);
                    pick("");
                    disc(0);
                    split(0);
                    setTenders({});
                    setCashReceived("");
                    setOfferCode("");
                    searchCustomer("");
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
                      resetSearch();
                      setCart(h.cart);
                      pick(h.party);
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
              {receipt && !cart.length && !term && (
                <div className="sale-success">
                  <Receipt key={receipt.id} doc={receipt} />
                  <button
                    className="primary"
                    onClick={() => {
                      setReceipt(null);
                      productSearch.current?.focus();
                    }}
                  >
                    Next bill <ChevronRight />
                  </button>
                </div>
              )}
              {(!receipt || !!cart.length) && (
                <div className="bill-column-head" aria-hidden="true">
                  <span>Item / size</span>
                  <span>Qty</span>
                  <span>Price ₹</span>
                  <span>Disc. ₹</span>
                  <span>Amount</span>
                  <span />
                </div>
              )}
              {detailed.map((l, index) => {
                const updateLine = (values: Partial<Cart[number]>) =>
                  setCart((lines) =>
                    lines.map((line) =>
                      line.variant === l.variant
                        ? { ...line, ...values }
                        : line,
                    ),
                  );
                return (
                  <div
                    key={l.variant}
                    data-item={l.variant}
                    className={
                      "cartline" + (desktop ? " desktop-bill-line" : "")
                    }
                    tabIndex={desktop ? 0 : undefined}
                    onKeyDown={(ev) => {
                      if (
                        ev.key === "Enter" &&
                        !(ev.target instanceof HTMLButtonElement)
                      ) {
                        ev.preventDefault();
                        productSearch.current?.focus();
                      }
                    }}
                  >
                    <div className="item-name">
                      <ProductPhoto product={l} />
                      <div>
                        <strong>{l.name || "Unavailable item"}</strong>
                        {(styles.get(l.product)?.length ?? 0) > 1 ? (
                          <>
                            <select
                              aria-label={"Size and colour " + l.sku}
                              value={l.variant}
                              onChange={(e) =>
                                updateLine({
                                  variant: e.target.value,
                                  priceOverride: undefined,
                                })
                              }
                            >
                              {styles.get(l.product)!.map((v) => (
                                <option
                                  key={v.id}
                                  value={v.id}
                                  disabled={
                                    v.id !== l.variant &&
                                    (quantities.has(v.id) || l.qty > v.stock)
                                  }
                                >
                                  {variantLabel(v)}
                                  {v.id === l.variant
                                    ? ""
                                    : quantities.has(v.id)
                                      ? " (in bill)"
                                      : l.qty > v.stock
                                        ? " (insufficient stock)"
                                        : ""}
                                </option>
                              ))}
                            </select>
                            <small>{l.category}</small>
                          </>
                        ) : (
                          <small>
                            {[l.size, l.colour, l.category, l.sku]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        )}
                      </div>
                    </div>
                    <div className="bill-quantity">
                      <button
                        aria-label={"Decrease quantity " + l.sku}
                        onClick={() => change(l.variant, -1)}
                      >
                        −
                      </button>
                      <input
                        aria-label={"Quantity " + l.sku}
                        type="number"
                        step={1 / (l.scale ?? 1)}
                        min={1 / (l.scale ?? 1)}
                        value={l.qty || ""}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) =>
                          updateLine({ qty: Number(e.target.value) })
                        }
                      />
                      <button
                        aria-label={"Increase quantity " + l.sku}
                        disabled={!available(l, l.qty)}
                        onClick={() =>
                          change(l.variant, Math.min(1, available(l, l.qty)))
                        }
                      >
                        +
                      </button>
                    </div>
                    <label>
                      <span>Price ₹</span>
                      {s.user.role === "cashier" ? (
                        money(l.price ?? 0)
                      ) : (
                        <input
                          aria-label={"Unit price " + l.sku}
                          type="number"
                          step=".01"
                          min="0"
                          value={(l.price ?? 0) / 100}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) =>
                            updateLine({
                              priceOverride: Math.round(
                                Number(e.target.value) * 100,
                              ),
                            })
                          }
                        />
                      )}
                    </label>
                    <label>
                      <span>Line discount ₹</span>
                      <input
                        type="number"
                        step=".01"
                        min="0"
                        value={l.discount / 100}
                        onFocus={(e) => e.target.select()}
                        onChange={(e) =>
                          updateLine({
                            discount: Math.round(Number(e.target.value) * 100),
                          })
                        }
                      />
                    </label>
                    <strong className="line-amount">
                      {prices[index] ? money(prices[index].total) : "—"}
                    </strong>
                    <button
                      className="remove-item"
                      title="Remove item"
                      aria-label={"Remove " + (l.sku || l.variant)}
                      onClick={() =>
                        setCart((lines) =>
                          lines.filter((line) => line.variant !== l.variant),
                        )
                      }
                    >
                      <Trash2 />
                    </button>
                  </div>
                );
              })}
              {(!receipt || !!cart.length) && (
                <div className="direct-entry">
                  <Plus />
                  <select
                    aria-label="Add item directly"
                    value=""
                    disabled={!ready || !variants.length}
                    onChange={(e) => {
                      const v = variants.find((p) => p.id === e.target.value);
                      if (v) addProduct(v);
                    }}
                  >
                    <option value="" disabled>
                      {variants.length
                        ? cart.length
                          ? "Add another item"
                          : "Select item and size"
                        : "No products in this branch"}
                    </option>
                    {directOptions}
                  </select>
                </div>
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
                          pick(i.body.party ?? "");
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
          <Panel title="Discounts and tax">
            <div className="discount-fields">
              <label>
                Bill discount ₹
                <input
                  type="number"
                  min="0"
                  value={discount / 100}
                  onChange={(e) =>
                    disc(Math.round(Number(e.target.value) * 100))
                  }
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
                Offer code (optional)
                <input
                  value={offerCode}
                  onChange={(e) => setOfferCode(e.target.value)}
                  maxLength={24}
                  autoComplete="off"
                />
              </label>
              {offerCode && (
                <small>
                  Links this bill to the campaign; it does not change the total.
                </small>
              )}
            </div>
          </Panel>
        </div>
        {!desktop && showPayShortcut && !!cart.length && (
          <button
            className="jump-payment"
            onClick={() =>
              paymentPanel.current?.scrollIntoView({ block: "end" })
            }
          >
            Payment · {money(total)} <ChevronRight />
          </button>
        )}
        <div className="payment-panel" ref={paymentPanel}>
          <Panel title="Payment summary">
            <div className="payment-body">
              <div className="pay-options">
                {["cash", "UPI", "card"].map((value, i) => {
                  const Icon = [Banknote, QrCode, CreditCard][i];
                  return (
                    <button
                      key={value}
                      aria-pressed={method === value}
                      onClick={() => pay(value)}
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
                  aria-label="Payment method"
                  ref={methodField}
                  value={method}
                  onChange={(e) => pay(e.target.value)}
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
              <div className="bill-summary">
                <p>
                  Subtotal <strong>{money(catalogueSubtotal)}</strong>
                </p>
                <p>
                  Discount <strong>{money(subtotalDiscount)}</strong>
                </p>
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
                {method === "cash" && (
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
                {method !== "cash" && (
                  <p>
                    Payment applied <strong>{money(received)}</strong>
                  </p>
                )}
                {method === "cash" && (
                  <p>
                    Change due{" "}
                    <strong>{money(Math.max(0, received - total))}</strong>
                  </p>
                )}
                <p>
                  Balance due{" "}
                  <strong>{money(Math.max(0, total - received))}</strong>
                </p>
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
                <Check /> Complete sale
              </button>
              <p role="status">{error || task.error || msg}</p>
            </div>
          </Panel>
        </div>
      </div>
      {picker && (
        <ItemDialog
          s={s}
          variants={variants}
          quantities={quantities}
          initial={query.trim()}
          create={picker === "create"}
          add={(v) => {
            setPicker(null);
            addProduct(v);
          }}
          close={() => setPicker(null)}
          reload={reload}
        />
      )}
      {sizeProduct && (
        <div className="modal-backdrop" role="presentation">
          <Panel title={"Choose size · " + sizeOptions[0]?.name}>
            <div
              className="actions"
              onKeyDown={(ev) => {
                if (ev.key === "Escape") chooseSize("");
              }}
            >
              {sizeOptions.map((p) => (
                <button
                  key={p.id}
                  autoFocus={
                    desktop && p.id === sizeOptions.find((v) => v.stock > 0)?.id
                  }
                  disabled={!available(p, quantities.get(p.id))}
                  onClick={() => {
                    addProduct(p);
                    chooseSize("");
                  }}
                >
                  {[p.size, p.colour].filter(Boolean).join(" · ")} ·{" "}
                  {available(p, quantities.get(p.id))} left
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
                {
                  ...field("phone", "Phone with country code", true),
                  value: desktop && searchPhone ? "+" + searchPhone : "",
                },
                ...(desktop
                  ? [
                      {
                        name: "consent",
                        title: "Customer agreed to WhatsApp messages",
                        type: "checkbox",
                      },
                    ]
                  : []),
                {
                  name: "email",
                  title: "Email",
                  type: "email",
                  optional: true,
                },
              ]}
              action="Save customer"
              submit={async (d) => {
                const typedPhone =
                  typeof d.phone === "string" ? d.phone.trim() : "";
                const identity = desktop ? phoneIdentity(typedPhone) : null;
                if (desktop && typedPhone && !identity)
                  throw Error("Enter a valid phone number, or leave it blank.");
                const saved = await api("master/contact", {
                  ...d,
                  ...(desktop
                    ? {
                        phone: identity ? "+" + identity : "",
                        reusePhone: true,
                      }
                    : {}),
                  kind: "customer",
                });
                await reload();
                pick(saved.id);
                searchCustomer("");
                showNewCustomer(false);
              }}
            >
              {desktop && (
                <small>
                  Leave the phone blank if they prefer not to share it. WhatsApp
                  permission is optional.
                </small>
              )}
            </Form>
            <button onClick={() => showNewCustomer(false)}>Cancel</button>
          </Panel>
        </div>
      )}
    </>
  );
}
