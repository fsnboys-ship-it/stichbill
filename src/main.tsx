import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, money, scope, store, type State, type Row, useTask } from "./lib";
import { POS } from "./pos";
import { Reports } from "./reports";
import { Spending } from "./spending";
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
  async function refresh(b?: string) {
    const x: State = await api("state" + (b ? "?branch=" + b : ""));
    set(x);
    const k = scope(x);
    sessionStorage.setItem("stich-scope", k);
    await store(k + "/state", {
      ...x,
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
          if (saved) {
            set(saved);
            return;
          }
        }
        if (e.status !== 401) err(e.message);
      })
      .finally(() => load(false));
  }, []);
  if (location.pathname === "/admin") return <Admin />;
  if (loading) return <main>Opening Stich Bill…</main>;
  if (!s)
    return (
      <div className="auth">
        <div className="authbrand">
          <b className="brand">STICH / BILL</b>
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
              await refresh();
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
    lead = s.user.role !== "cashier",
    nav = [
      "Dashboard",
      "Billing",
      ...(lead ? ["Purchase entry / return", "Reports", "Expenses"] : []),
      ...(owner ? ["Payroll"] : []),
      ...(lead ? ["Inventory"] : []),
      "Customers",
      ...(owner ? ["Settings"] : []),
    ],
    props = { s, reload: () => refresh(s.branch) };
  const tabs: Record<string, string[]> = {
    Billing: ["New bill", "Sales history", "Sales returns"],
    "Purchase entry / return": ["Purchases", "Purchase returns", "Suppliers"],
    Inventory: ["Stock", "Products"],
    Customers: ["Customer list", "Payments"],
    Settings: ["Business", "Staff", "WhatsApp"],
  };
  const selected = tabs[screen]?.includes(tab) ? tab : tabs[screen]?.[0];
  const open = (name: string, nextTab = "") => {
    go(name);
    setTab(nextTab);
  };
  const indiaDay = (value: string) =>
    new Date(new Date(value).getTime() + 19800000).toISOString().slice(0, 10);
  const today = indiaDay(new Date().toISOString());
  return (
    <div className="layout">
      <aside>
        <b className="brand">STICH / BILL</b>
        <nav>
          {nav.map((n) => (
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
              await api("logout", {});
              sessionStorage.removeItem("stich-scope");
              set(null);
              open("Dashboard");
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
                onClick={() => setTab(name)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        <div key={scope(s) + screen + selected}>
          {screen === "Dashboard" ? (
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
          ) : screen === "Inventory" ? (
            <Inventory {...props} />
          ) : screen === "Settings" && selected === "Business" ? (
            <Business {...props} />
          ) : screen === "Settings" && selected === "Staff" ? (
            <Staff {...props} />
          ) : screen === "Reports" ? (
            <Reports s={s} />
          ) : screen === "Expenses" ? (
            <Spending s={s} kind="expense" />
          ) : screen === "Payroll" ? (
            <Spending s={s} kind="payroll" />
          ) : screen === "Settings" && selected === "WhatsApp" ? (
            <Marketing {...props} />
          ) : screen === "Billing" && selected === "Sales returns" ? (
            <>
              <Operations {...props} kinds={["return", "cancel"]} />
              <Exchange {...props} />
            </>
          ) : screen === "Customers" && selected === "Payments" ? (
            <Operations {...props} kinds={["customer-payment"]} />
          ) : screen === "Purchase entry / return" &&
            selected === "Purchases" ? (
            <Operations
              {...props}
              kinds={["order", "receive", "supplier-payment"]}
            />
          ) : screen === "Purchase entry / return" &&
            selected === "Purchase returns" ? (
            <Operations {...props} kinds={["purchase-return"]} />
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
