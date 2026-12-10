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
import { Form, field, Panel, select, Table } from "./ui";
import "./style.css";
function Admin() {
  const [token, set] = useState(""),
    [tenants, list] = useState<Row[]>([]),
    task = useTask();
  async function req(d?: Row) {
    const r = await fetch("/api/admin", {
      method: d ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: d ? JSON.stringify(d) : undefined,
    });
    const x: any = await r.json();
    if (!r.ok) throw Error(x.error);
    return x;
  }
  return (
    <main>
      <h1>Platform administration</h1>
      <Panel title="Tenant subscriptions">
        <label>
          Platform access key
          <input
            type="password"
            value={token}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <button onClick={() => task.run(async () => list(await req()))}>
          Load tenants
        </button>
        <p>{task.error}</p>
        <Table
          headers={["Tenant", "Plan", "Status", "Shops", "Branches", "Staff"]}
          rows={tenants.map((t) => [
            t.name,
            t.plan,
            t.status,
            t.shops,
            t.branches,
            t.staff,
          ])}
        />
        {!!tenants.length && (
          <Form
            fields={[
              select(
                "tenant",
                "Tenant",
                tenants.map((t) => [t.id, t.name]),
              ),
              select("plan", "Plan", ["trial", "standard", "pro"]),
              select("status", "Status", ["trial", "active", "suspended"]),
              { name: "date", title: "Access through", type: "date" },
            ]}
            action="Update subscription"
            submit={async (d) => {
              await req({
                ...d,
                expires: Math.floor(Date.parse(d.date + "T23:59:59Z") / 1000),
              });
              list(await req());
            }}
          />
        )}
      </Panel>
    </main>
  );
}
function App() {
  const [s, set] = useState<State | null>(null),
    [screen, go] = useState("Dashboard"),
    [tab, setTab] = useState(""),
    [register, reg] = useState(false),
    [loading, load] = useState(true),
    [problem, err] = useState(""),
    task = useTask();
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
        const scopeKey = sessionStorage.getItem("stich-scope");
        sessionStorage.removeItem("stich-scope");
        set(null);
        if (scopeKey)
          await clearDeviceUser(
            scopeKey.split("/").slice(0, 2).join("/") + "/",
          );
      }
      throw error;
    });
    if (seq !== request.current) return;
    set(x);
    const k = scope(x);
    sessionStorage.setItem("stich-scope", k);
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
        const k = sessionStorage.getItem("stich-scope");
        if (!e.status && k) {
          const saved = await store(k + "/state");
          if (saved && saved.user.sessionExpires <= Date.now() / 1000) {
            sessionStorage.removeItem("stich-scope");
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
        sessionStorage.removeItem("stich-scope");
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
      sessionStorage.removeItem("stich-scope");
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
  if (location.pathname === "/admin") return <Admin />;
  if (loading) return <main>Opening Stich Bill…</main>;
  if (!s)
    return (
      <div className="auth">
        <div className="authbrand">
          <div className="app-logo">
            <img src="/stitchbill-logo.png" alt="StitchBill" />
          </div>
          <h1>Your retail workspace.</h1>
          <p>Stock, sales and customer accounts for your shop.</p>
        </div>
        <Panel title={register ? "Set up your shop" : "Sign in to your shop"}>
          <Form
            key={String(register)}
            fields={[
              ...(register
                ? [
                    field("business", "Business name"),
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
              await api(register ? "register" : "login", d);
              await refresh(undefined, register ? "Billing/" : "Dashboard/");
              go(register ? "Billing" : "Dashboard");
            }}
          />
          <button className="link" onClick={() => reg(!register)}>
            {register
              ? "Already registered? Sign in"
              : "Create a business account"}
          </button>
          <p>{problem}</p>
        </Panel>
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
  const today = indiaDay(new Date().toISOString());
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
  const weekMax = Math.max(1, ...salesWeek.map((d) => d.amount));
  return (
    <div className="layout">
      <aside>
        <div className="app-logo">
          <img src="/stitchbill-logo.png" alt="StitchBill" />
        </div>
        <nav>
          {(s.user.role === "staff" ? [] : nav).map((n) => (
            <button
              aria-current={screen === n ? "page" : undefined}
              key={n}
              onClick={() => open(n)}
            >
              {n}
            </button>
          ))}
        </nav>
        <small>
          {s.user.name} · {s.user.role}
        </small>
        <button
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
              sessionStorage.removeItem("stich-scope");
              set(null);
              go("Dashboard");
              setTab("");
            })
          }
        >
          Sign out
        </button>
      </aside>
      <main>
        <header>
          <div>
            <small>{s.tenant.name}</small>
            <h1>{screen}</h1>
          </div>
          <label>
            Branch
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
        <p role="alert">{task.error || problem}</p>
        {tabs[screen] && (
          <div className="section-tabs" aria-label={screen + " sections"}>
            {tabs[screen].map((name) => (
              <button
                key={name}
                aria-current={selected === name ? "page" : undefined}
                onClick={() => open(screen, name)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <div key={scope(s) + screen + selected}>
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
              <div className="metrics">
                <div>
                  <small>Sales today</small>
                  <strong>
                    {money(
                      s.docs
                        .filter(
                          (d) =>
                            ["sale", "return", "cancel"].includes(d.kind) &&
                            indiaDay(d.created) === today,
                        )
                        .reduce((n, d) => n + d.total, 0),
                    )}
                  </strong>
                </div>
                <div>
                  <small>Items in stock</small>
                  <strong>{s.products.reduce((n, p) => n + p.stock, 0)}</strong>
                </div>
                <div>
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
              <Panel title="Sales this week">
                <div className="week-chart">
                  {salesWeek.map((day) => (
                    <div key={day.date}>
                      <strong>{money(day.amount)}</strong>
                      <div
                        className="week-bar"
                        style={{
                          height:
                            Math.max(4, (day.amount / weekMax) * 100) + "%",
                        }}
                      />
                      <small>{day.date.slice(5)}</small>
                    </div>
                  ))}
                </div>
              </Panel>
              {owner && <OwnerSummary />}
              <Panel title="What would you like to do?">
                <div className="actions">
                  <button onClick={() => open("Billing", "New bill")}>
                    Create a bill
                  </button>
                  {lead && (
                    <button onClick={() => open("Inventory", "Products")}>
                      Add a product
                    </button>
                  )}
                  {lead && (
                    <button onClick={() => open("Inventory", "Stock")}>
                      Enter stock
                    </button>
                  )}
                </div>
              </Panel>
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
            <PurchaseEntry {...props} />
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
createRoot(document.getElementById("root")!).render(<App />);
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
