import { CustomerSizing } from "./measurements";
import { ExchangeDesk } from "./exchange";
import { OwnerSummary, Register } from "./accounts";
import { Discounts } from "./discounts";
import { businessDay } from "../shared/business-date";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  api,
  money,
  scope,
  clearDeviceUser,
  deviceKeys,
  store,
  type State,
  type Row,
  useTask,
} from "./lib";
import { POS } from "./pos";
import { Reports } from "./reports";
import { Spending } from "./spending";
import { ProductFlow } from "./product-flow";
import { PurchaseHistory } from "./purchase-history";
import { PurchaseEntry } from "./purchase-entry";
import { Printing } from "./printing";
import {
  Business,
  Catalogue,
  Staff,
  Sales,
  Contacts,
  Operations,
  Inventory,
  Marketing,
  Exchange,
} from "./modules";
import { Admin } from "./portal";
import { siteSlug, scopeKeyName, apiRoot } from "./lib";
import { Form, field, Panel, Table, WeekChart } from "./ui";
import {
  PanelLeft,
  CalendarDays,
  History,
  BookOpen,
  Undo2,
  BadgePercent,
  Receipt,
  ArrowDownLeft,
  Truck,
  ShoppingCart,
  Package,
  ChartNoAxesCombined,
  Ruler,
  Scissors,
  CreditCard,
  Building2,
  MessageCircle,
  Printer,
  UserRound,
  BarChart3,
  LayoutDashboard,
  ReceiptText,
  ShoppingBag,
  Wallet,
  BadgeIndianRupee,
  Boxes,
  Users,
  Settings,
  LogOut,
  Store,
  ChevronRight,
  PackagePlus,
  Plus,
  PackageOpen,
  IndianRupee,
  HandCoins,
  type LucideIcon,
} from "lucide-react";
import "@fontsource-variable/dm-sans";
import "./style.css";
import "./counter.css";
import "./workspace.css";
import "./menswear.css";
import { ShopBrand, PlatformSignature } from "./branding";
import "./branding.css";

const navigationIcons: Record<string, LucideIcon> = {
  Dashboard: LayoutDashboard,
  Billing: ReceiptText,
  "Purchase entry / return": ShoppingBag,
  Reports: BarChart3,
  Expenses: Wallet,
  Payroll: BadgeIndianRupee,
  Inventory: Boxes,
  Customers: Users,
  Settings,
};

const sectionIcons: Record<string, LucideIcon> = {
  "New bill": Receipt,
  "Sales history": History,
  "Payment register": BookOpen,
  "Sales returns": Undo2,
  "Discount approvals": BadgePercent,
  Purchases: ShoppingCart,
  "Purchase returns": Undo2,
  "Purchase history": History,
  "Supplier payments": ArrowDownLeft,
  Suppliers: Truck,
  Stock: Boxes,
  Products: Package,
  "Product flow": ChartNoAxesCombined,
  "Customer list": Users,
  Measurements: Ruler,
  "Garment orders": Scissors,
  Payments: CreditCard,
  Business: Building2,
  Staff: UserRound,
  WhatsApp: MessageCircle,
  Printing: Printer,
};
function ShopStatus() {
  const [online, setOnline] = useState(navigator.onLine);
  const [today, setToday] = useState(() => businessDay());
  useEffect(() => {
    const change = () => setOnline(navigator.onLine);
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    const clock = setInterval(() => setToday(businessDay()), 60000);
    return () => {
      clearInterval(clock);
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, []);
  return (
    <div className="shop-status">
      <time dateTime={today}>
        <CalendarDays />
        {new Intl.DateTimeFormat("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "Asia/Kolkata",
        }).format(new Date(today))}
      </time>
      <span
        aria-live="polite"
        className={online ? "connected" : "disconnected"}
      >
        {online ? "Online" : "Offline"}
      </span>
    </div>
  );
}

function Portal() {
  const [site, loadSite] = useState<Row | null>(null),
    [failure, fail] = useState("");
  const [invite] = useState(
    () => new URLSearchParams(location.hash.slice(1)).get("setup") ?? "",
  );
  useEffect(() => {
    if (invite) history.replaceState(null, "", location.pathname);
    api("site")
      .then((data) => {
        if (!data || data.slug !== siteSlug) throw Error("Unknown shop link");
        document.title = data.name + " | StitchBill";
        loadSite(data);
      })
      .catch((e) => {
        const cached = sessionStorage.getItem(scopeKeyName + ":brand");
        if (!e.status && cached && sessionStorage.getItem(scopeKeyName))
          loadSite(JSON.parse(cached));
        else fail(e.message);
      });
  }, []);
  if (!site)
    return (
      <section className="panel site-message">
        <img src="/stitchbill-logo.png" alt="StitchBill" />
        <h2>{failure || "Opening your shop…"}</h2>
      </section>
    );
  return <App site={site} invite={invite} />;
}
function App({ site, invite = "" }: { site?: Row; invite?: string }) {
  const [s, set] = useState<State | null>(null),
    [compact, collapse] = useState(
      () => localStorage.getItem("stitchbill-compact") === "true",
    ),
    [screen, go] = useState("Dashboard"),
    [tab, setTab] = useState(""),
    [register, reg] = useState(!!site?.pending && !!invite),
    [loading, load] = useState(true),
    [problem, err] = useState(""),
    task = useTask();
  const supplierShortcut = useRef<(() => void) | null>(null);
  const request = useRef(0);
  async function refresh(b?: string, view = screen + "/" + tab) {
    const seq = ++request.current;
    const x: State = await api(
      "state?view=" + encodeURIComponent(view) + (b ? "&branch=" + b : ""),
    ).catch(async (error) => {
      if (
        seq === request.current &&
        (error.status === 401 || error.status === 403)
      ) {
        const scopeKey = sessionStorage.getItem(scopeKeyName);
        sessionStorage.removeItem(scopeKeyName);
        set(null);
        if (scopeKey)
          await clearDeviceUser(
            scopeKey.split("/").slice(0, 2).join("/") + "/",
          );
      }
      throw error;
    });
    if (seq !== request.current) return;
    if (site)
      sessionStorage.setItem(
        scopeKeyName + ":brand",
        JSON.stringify({ ...site, pending: false }),
      );
    set(x);
    const k = scope(x);
    sessionStorage.setItem(scopeKeyName, k);
    if (
      view.startsWith("Dashboard") ||
      view === "Billing/" ||
      view === "Billing/New bill"
    )
      await store(k + "/state", {
        ...x,
        products: x.products.map(({ cost, stock_value, ...p }) => p),
        contacts: x.contacts
          .filter((c) => c.kind === "customer")
          .map((c) => ({ id: c.id, kind: c.kind, name: c.name })),
        history: [],
        staff: [],
        messages: [],
        campaigns: [],
        docs: [],
        payments: [],
        movements: [],
      });
    err("");
  }
  useEffect(() => {
    refresh()
      .catch(async (e) => {
        const k = sessionStorage.getItem(scopeKeyName);
        if (!e.status && k) {
          const saved = await store(k + "/state");
          if (saved && saved.user.sessionExpires <= Date.now() / 1000) {
            sessionStorage.removeItem(scopeKeyName);
            await clearDeviceUser(k.split("/").slice(0, 2).join("/") + "/");
          }
          if (saved && saved.user.sessionExpires > Date.now() / 1000) {
            set(saved);
            return;
          }
        }
        if (e.status !== 401) err(e.message);
      })
      .finally(() => load(false));
  }, []);
  useEffect(() => {
    if (!s?.user.sessionExpires) return;
    const timer = setTimeout(
      () => {
        sessionStorage.removeItem(scopeKeyName);
        set(null);
        void clearDeviceUser(s.user.t + "/" + s.user.id + "/");
        err("Session expired. Sign in to continue.");
      },
      Math.max(0, s.user.sessionExpires * 1000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [s?.user.sessionExpires]);
  useEffect(() => {
    if (!s) return;
    let current = true;
    const prefix = s.user.t + "/" + s.user.id + "/";
    const check = async () => {
      if (!navigator.onLine) return;
      try {
        const account = await api("session?branch=" + s.branch);
        if (account.user === s.user.id && account.role === s.user.role) return;
      } catch (e) {
        if (![401, 403].includes((e as { status: number }).status)) return;
      }
      if (!current) return;
      ++request.current;
      sessionStorage.removeItem(scopeKeyName);
      set(null);
      await clearDeviceUser(prefix);
      err("Access changed. Sign in again.");
    };
    const interval = setInterval(check, 60000);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    return () => {
      current = false;
      clearInterval(interval);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
    };
  }, [s?.user.id, s?.user.role, s?.branch]);

  if (loading) return <main>Opening StitchBill…</main>;
  if (!s)
    return (
      <div className={site ? "auth client-login" : "auth"}>
        <div className="authbrand">
          <h1>{site?.name ?? "Your retail workspace"}</h1>
          <p>Manage sales, stock and customers in one place.</p>
        </div>
        <section className="panel">
          {site ? (
            <ShopBrand
              name={site.name}
              src={site.logo ? apiRoot + "site-logo" : undefined}
            />
          ) : (
            <img
              className="app-logo"
              src="/stitchbill-logo.png"
              alt="StitchBill"
            />
          )}
          {site?.pending && !register ? (
            <>
              <h2>{site.name}</h2>
              <p>
                This shop is awaiting setup. The owner needs a private setup
                link from StitchBill.
              </p>
            </>
          ) : (
            <>
              <h2>
                {register
                  ? "Set up " + (site?.name ?? "your shop")
                  : site
                    ? "Sign in to " + site.name
                    : "Sign in to your shop"}
              </h2>
              <Form
                key={String(register)}
                fields={[
                  ...(register
                    ? [
                        ...(!site ? [field("business", "Business name")] : []),
                        field("name", "Your name"),
                        field("shop", "Shop name"),
                        field("branch", "First branch"),
                        field("phone", "Shop phone", true),
                      ]
                    : []),
                  { name: "email", title: "Email", type: "email" },
                  {
                    name: "password",
                    title: "Password (12+ characters)",
                    type: "password",
                  },
                ]}
                action={register ? "Create shop and open billing" : "Sign in"}
                submit={async (d) => {
                  await api(
                    register ? "register" : "login",
                    site && register
                      ? { ...d, business: site.name, invite }
                      : d,
                  );
                  if (site && register) {
                    location.replace(location.pathname);
                    return;
                  }
                  await refresh(
                    undefined,
                    register ? "Billing/" : "Dashboard/",
                  );
                  go(register ? "Billing" : "Dashboard");
                }}
              />
              {!site && (
                <button className="link" onClick={() => reg(!register)}>
                  {register
                    ? "Already registered? Sign in"
                    : "Create a business account"}
                </button>
              )}
            </>
          )}
          <p>{problem}</p>
        </section>
        {site && <PlatformSignature />}
      </div>
    );
  const owner = s.user.role === "owner",
    lead = ["owner", "manager"].includes(s.user.role),
    nav = [
      "Dashboard",
      "Billing",
      ...(lead ? ["Purchase entry / return", "Reports", "Expenses"] : []),
      ...(owner ? ["Payroll"] : []),
      ...(lead ? ["Inventory"] : []),
      "Customers",
      ...(lead ? ["Settings"] : []),
    ],
    props = { s, reload: () => refresh(s.branch) };
  const tabs: Record<string, string[]> = {
    Billing: [
      "New bill",
      "Sales history",
      "Payment register",
      ...(lead ? ["Sales returns", "Discount approvals"] : []),
    ],
    "Purchase entry / return": [
      "Purchases",
      "Purchase returns",
      "Purchase history",
      "Supplier payments",
      "Suppliers",
    ],
    Inventory: ["Stock", "Products", "Product flow"],
    Customers: ["Customer list", "Measurements", "Garment orders", "Payments"],
    Settings: owner
      ? ["Business", "Staff", "WhatsApp", "Printing"]
      : ["Printing"],
  };
  const selected = tabs[screen]?.includes(tab) ? tab : tabs[screen]?.[0];
  const counter = screen === "Billing" && selected === "New bill";
  const open = (name: string, nextTab = "") => {
    if (!navigator.onLine) {
      go(name);
      setTab(nextTab);
      return;
    }
    void task.run(async () => {
      await refresh(s.branch, name + "/" + nextTab);
      go(name);
      setTab(nextTab);
    });
  };
  const indiaDay = businessDay;

  const salesWeek = Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(Date.now() + 19800000 - (6 - offset) * 86400000)
      .toISOString()
      .slice(0, 10);
    return {
      date,
      amount: s.docs
        .filter(
          (d) =>
            ["sale", "return", "cancel"].includes(d.kind) &&
            indiaDay(d.created) === date,
        )
        .reduce((n, d) => n + d.total, 0),
    };
  });

  return (
    <div
      className={[
        "layout",
        counter ? "counter" : "",
        compact ? "compact" : "",
        screen === "Dashboard" ? "dashboard" : "",
      ].join(" ")}
    >
      <aside>
        <div className="brand">
          <ShopBrand
            name={s.shop.name}
            src={
              s.shop.logo
                ? apiRoot + "file/" + encodeURIComponent(s.shop.logo)
                : undefined
            }
          />
        </div>
        <nav aria-label="Main menu">
          {(s.user.role === "staff" ? [] : nav).map((n) => {
            const Icon = navigationIcons[n];
            return (
              <button
                aria-current={screen === n ? "page" : undefined}
                key={n}
                data-page={n}
                aria-label={n}
                title={n}
                onClick={() => open(n)}
              >
                <Icon />{" "}
                <span>{n === "Purchase entry / return" ? "Purchases" : n}</span>
              </button>
            );
          })}
        </nav>
        <div className="account">
          <span className="avatar">
            {s.user.name.slice(0, 1).toUpperCase()}
          </span>
          <div>
            <strong>{s.user.name}</strong>
            <small>{s.user.role}</small>
          </div>
          <button
            title="Sign out"
            aria-label="Sign out"
            onClick={() =>
              task.run(async () => {
                const prefix = s.user.t + "/" + s.user.id + "/";
                for (const k of await deviceKeys(prefix))
                  if (k.endsWith("/queue") && (await store(k))?.length)
                    throw Error(
                      "Sync pending bills in their branches before signing out.",
                    );
                await api("logout", {});
                await clearDeviceUser(prefix);
                sessionStorage.removeItem(scopeKeyName);
                set(null);
                go("Dashboard");
                setTab("");
              })
            }
          >
            <LogOut />
          </button>
        </div>
        <PlatformSignature />
      </aside>
      <main>
        <header>
          <button
            type="button"
            className="nav-toggle"
            aria-label={compact ? "Expand menu" : "Collapse menu"}
            aria-expanded={!compact}
            onClick={() => {
              localStorage.setItem("stitchbill-compact", String(!compact));
              collapse(!compact);
            }}
          >
            <PanelLeft />
          </button>
          {counter && <h1>Billing</h1>}
          <div className="business">
            <Store />
            {s.tenant.name}
          </div>
          <ShopStatus />
          <label className="branch">
            <span>Branch</span>
            <select
              value={s.branch}
              onChange={(e) => task.run(() => refresh(e.target.value))}
            >
              {s.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.shopName} / {b.name}
                </option>
              ))}
            </select>
          </label>
        </header>
        {!counter && (
          <div className="page-title">
            <h1>
              {screen === "Purchase entry / return" ? "Purchases" : screen}
            </h1>
            {screen === "Purchase entry / return" && selected === "Purchases" && (
              <button className="supplier-shortcut" onClick={() => supplierShortcut.current?.()}>
                <Plus /> New supplier
              </button>
            )}
            {screen === "Dashboard" && s.user.role !== "staff" && (
              <button
                className="primary"
                onClick={() => open("Billing", "New bill")}
              >
                <Plus /> Create a bill
              </button>
            )}
          </div>
        )}
        <p role="alert">{task.error || problem}</p>
        {tabs[screen] && (
          <div className="section-tabs" aria-label={screen + " sections"}>
            {tabs[screen].map((name) => {
              const Icon = sectionIcons[name];
              return (
                <button
                  key={name}
                  aria-current={selected === name ? "page" : undefined}
                  onClick={() => open(screen, name)}
                >
                  {Icon && <Icon />}
                  {name === "Purchases" ? "New purchase" : name}
                </button>
              );
            })}
          </div>
        )}
        <datalist id="mens-categories">
          {[
            "Formal shirts",
            "Casual shirts",
            "T-shirts",
            "Polos",
            "Jeans",
            "Trousers",
            "Chinos",
            "Shorts",
            "Blazers",
            "Suits",
            "Kurtas",
            "Mundus",
            "Innerwear",
            "Belts",
            "Accessories",
          ].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <div className="workspace" key={scope(s) + screen + selected}>
          {screen === "Billing" && selected === "Payment register" ? (
            <Register s={s} />
          ) : s.user.role === "staff" ? (
            <Panel title="Available stock">
              <Table
                headers={["Item", "SKU", "Available"]}
                rows={s.products.map((p) => [p.name, p.sku, p.stock])}
              />
            </Panel>
          ) : screen === "Billing" && selected === "Discount approvals" ? (
            <Discounts s={s} />
          ) : screen === "Dashboard" ? (
            <>
              <div className="metrics overview">
                <div>
                  <span className="metric-icon green">
                    <IndianRupee />
                  </span>
                  <small>Sales today</small>
                  <strong>{money(salesWeek[6].amount)}</strong>
                </div>
                <div>
                  <span className="metric-icon">
                    <Boxes />
                  </span>
                  <small>Items in stock</small>
                  <strong>{s.products.reduce((n, p) => n + p.stock, 0)}</strong>
                </div>
                <div>
                  <span className="metric-icon amber">
                    <HandCoins />
                  </span>
                  <small>Customer balances</small>
                  <strong>
                    {money(
                      s.contacts
                        .filter((c) => c.kind === "customer")
                        .reduce((n, c) => n + c.balance, 0),
                    )}
                  </strong>
                </div>
              </div>
              <div className="dashboard-row">
                <Panel title="Sales over the last 7 days">
                  <div className="weekly-total">
                    {money(salesWeek.reduce((sum, d) => sum + d.amount, 0))}
                  </div>
                  <WeekChart days={salesWeek} />
                </Panel>
                <Panel title="Quick actions">
                  <div className="shortcuts">
                    {lead && (
                      <button onClick={() => open("Inventory", "Products")}>
                        <PackagePlus />
                        Add a product
                        <ChevronRight />
                      </button>
                    )}
                    {lead && (
                      <button onClick={() => open("Inventory", "Stock")}>
                        <PackageOpen />
                        Enter stock
                        <ChevronRight />
                      </button>
                    )}
                    <button onClick={() => open("Billing", "Sales history")}>
                      <ReceiptText />
                      View sales
                      <ChevronRight />
                    </button>
                    <button onClick={() => open("Customers", "Customer list")}>
                      <Users />
                      View customers
                      <ChevronRight />
                    </button>
                  </div>
                </Panel>
              </div>
              {owner && <OwnerSummary />}
            </>
          ) : screen === "Billing" && selected === "New bill" ? (
            <POS {...props} />
          ) : screen === "Billing" && selected === "Sales history" ? (
            <Sales {...props} />
          ) : screen === "Inventory" && selected === "Products" ? (
            <Catalogue {...props} />
          ) : screen === "Inventory" && selected === "Product flow" ? (
            <ProductFlow s={s} />
          ) : screen === "Inventory" ? (
            <Inventory {...props} />
          ) : screen === "Settings" && selected === "Printing" ? (
            <Printing branch={s.branch} />
          ) : screen === "Settings" && selected === "Business" ? (
            <Business {...props} />
          ) : screen === "Settings" && selected === "Staff" ? (
            <Staff {...props} />
          ) : screen === "Reports" ? (
            <Reports s={s} />
          ) : screen === "Expenses" ? (
            <Spending s={s} kind="expense" />
          ) : screen === "Payroll" ? (
            <Spending s={s} kind="payroll" reload={props.reload} />
          ) : screen === "Settings" && selected === "WhatsApp" ? (
            <Marketing {...props} />
          ) : screen === "Billing" && selected === "Sales returns" ? (
            <>
              <Operations {...props} kinds={["return", "cancel"]} />
              <ExchangeDesk {...props} />
            </>
          ) : screen === "Customers" && selected === "Measurements" ? (
            <CustomerSizing s={s} />
          ) : screen === "Customers" && selected === "Garment orders" ? (
            <CustomerSizing s={s} orders />
          ) : screen === "Customers" && selected === "Payments" ? (
            <Operations {...props} kinds={["customer-payment"]} />
          ) : screen === "Purchase entry / return" &&
            selected === "Purchases" ? (
            <PurchaseEntry {...props} shortcut={supplierShortcut} />
          ) : screen === "Purchase entry / return" &&
            selected === "Purchase returns" ? (
            <Operations {...props} kinds={["purchase-return"]} />
          ) : screen === "Purchase entry / return" &&
            selected === "Purchase history" ? (
            <PurchaseHistory s={s} />
          ) : screen === "Purchase entry / return" &&
            selected === "Supplier payments" ? (
            <Operations {...props} kinds={["supplier-payment"]} />
          ) : (
            <Contacts
              {...props}
              supplier={screen === "Purchase entry / return"}
            />
          )}
        </div>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  location.hostname === "admin.stichbill.com" ||
    (!siteSlug && location.pathname === "/admin") ? (
    <Admin />
  ) : siteSlug ? (
    <Portal />
  ) : (
    <App />
  ),
);
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
