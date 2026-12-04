import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, scope, store, type State, type Row, useTask } from "./lib";
import { POS } from "./pos";
import { Reports } from "./reports";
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
    [screen, go] = useState("Point of sale"),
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
      "Point of sale",
      "Sales history",
      "Catalogue",
      "Customers",
      "Payments",
      ...(lead
        ? [
            "Inventory",
            "Purchases",
            "Suppliers",
            "Returns & exchanges",
            "Reports",
          ]
        : []),
      ...(owner ? ["Business", "Staff", "WhatsApp"] : []),
    ],
    props = { s, reload: () => refresh(s.branch) };
  return (
    <div className="layout">
      <aside>
        <b className="brand">STICH / BILL</b>
        <nav>
          {nav.map((n) => (
            <button
              aria-current={screen === n ? "page" : undefined}
              key={n}
              onClick={() => go(n)}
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
              go("Point of sale");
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
        <div key={scope(s) + screen}>
          {screen === "Point of sale" ? (
            <POS {...props} />
          ) : screen === "Sales history" ? (
            <Sales {...props} />
          ) : screen === "Catalogue" ? (
            <Catalogue {...props} />
          ) : screen === "Inventory" ? (
            <Inventory {...props} />
          ) : screen === "Business" ? (
            <Business {...props} />
          ) : screen === "Staff" ? (
            <Staff {...props} />
          ) : screen === "Reports" ? (
            <Reports s={s} />
          ) : screen === "WhatsApp" ? (
            <Marketing {...props} />
          ) : screen === "Returns & exchanges" ? (
            <>
              <Operations {...props} kinds={["return", "cancel"]} />
              <Exchange {...props} />
            </>
          ) : screen === "Payments" ? (
            <Operations {...props} kinds={["customer-payment"]} />
          ) : screen === "Purchases" ? (
            <Operations
              {...props}
              kinds={[
                "order",
                "receive",
                "supplier-payment",
                "purchase-return",
              ]}
            />
          ) : (
            <Contacts {...props} supplier={screen === "Suppliers"} />
          )}
        </div>
      </main>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("/sw.js").catch(() => {});
