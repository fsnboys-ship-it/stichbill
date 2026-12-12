import {apiRoot} from "./lib";
import { CatalogueFile } from "./catalogue-file";
import { GreetingCardCampaign } from "./campaign-cards";
import { BarcodeLabel } from "./barcode";
import { usePage } from "./paging";
import { businessDay } from "../shared/business-date";
import { useEffect, useState } from "react";
import {
  api,
  money,
  csv,
  store,
  scope,
  type Row,
  type State,
  useTask,
} from "./lib";
import { Table, Panel, Form, field, num, select, type Field } from "./ui";
import { Receipt } from "./pos";
type Props = { s: State; reload: () => Promise<void> };
const pairs = (list: Row[], key = "name") =>
  list.map((v) => [v.id, v[key]] as [string, string]);
const paise = (v: number) => Math.round(v * 100);
async function upload(file: File | null) {
  if (!file) return "";
  const r = await fetch(apiRoot+"file", { method: "POST", body: file });
  const v: any = await r.json();
  if (!r.ok) throw Error(v.error);
  return v.id;
}
export function Catalogue({ s, reload }: Props) {
  const [file, pick] = useState<File | null>(null),
    [q, search] = useState(""),
    [edit, editing] = useState<Row | null>(null);
  const [label, showLabel] = useState<Row | null>(null);
  const [history, setHistory] = useState<Row[] | null>(null);
  const historyTask = useTask();
  const results = usePage("catalogue", s.branch, q, "", s);
  return (
    <>
      <datalist id="mens-sizes">
        <option value="S,M,L,XL,XXL">T-shirts &amp; polos</option>
        <option value="36,38,40,42,44,46">Shirts &amp; blazers</option>
        <option value="28,30,32,34,36,38,40">Jeans &amp; trousers</option>
        <option value="One size">Accessories</option>
      </datalist>
      <Panel title="Product catalogue">
        <input
          placeholder="Filter by style, brand or SKU"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <Table
          headers={[
            "Style",
            "Category",
            "Variant",
            "SKU",
            "Price",
            "Available",
            "Label",
            "",
          ]}
          rows={results.items.map((p) => [
            p.name,
            p.category,
            p.size + " / " + p.colour,
            p.sku,
            money(p.price),
            p.stock,
            <button onClick={() => showLabel(p)}>Barcode label</button>,
            s.user.role !== "cashier" && (
              <button
                onClick={() => {
                  pick(null);
                  setHistory(null);
                  editing(p);
                }}
              >
                Edit
              </button>
            ),
          ])}
        />
        {results.controls}
        <CatalogueFile s={s} reload={reload} />
        {label && (
          <BarcodeLabel variant={label} close={() => showLabel(null)} />
        )}
      </Panel>
      {s.user.role !== "cashier" && (
        <Panel title={edit ? "Edit variant" : "Add a style"}>
          {edit && (
            <>
              <button
                onClick={() => {
                  editing(null);
                  setHistory(null);
                }}
              >
                New style
              </button>
              <button
                onClick={() =>
                  historyTask.run(async () =>
                    setHistory(await api("product-history/" + edit.id)),
                  )
                }
              >
                Variant edit history
              </button>
              {history && (
                <Table
                  headers={["Date", "Staff", "Changed fields"]}
                  rows={history.map((h) => [
                    businessDay(h.at),
                    h.name,
                    Object.entries(JSON.parse(h.after_json))
                      .map(
                        ([k, v]) =>
                          k +
                          ": " +
                          String(JSON.parse(h.before_json)[k] ?? "—") +
                          " → " +
                          v,
                      )
                      .join(", "),
                  ])}
                />
              )}
              {historyTask.error && <p role="alert">{historyTask.error}</p>}
            </>
          )}
          <Form
            key={edit?.id ?? "new"}
            fields={[
              field("name", "Product name"),
              field("description", "Description", true),
              ...(edit
                ? [
                    {
                      name: "remove_photo",
                      title: "Remove product photo",
                      type: "checkbox",
                    },
                    {
                      name: "active",
                      title: "Active variant",
                      type: "checkbox",
                    },
                    {
                      name: "style_active",
                      title: "Active style",
                      type: "checkbox",
                    },
                  ]
                : [
                    field(
                      "unit",
                      "Stock unit (piece, metre, kg, set or custom)",
                    ),
                    select("scale", "Quantity precision", [
                      ["1", "Whole"],
                      ["10", "1 decimal"],
                      ["100", "2 decimals"],
                      ["1000", "3 decimals"],
                    ]),
                  ]),
              { ...field("category", "Category"), list: "mens-categories" },
              field("brand", "Brand", true),
              select("department", "Department", ["Men", "Unisex", "Women"]),
              field("hsn", "HSN", true),
              field("sku", "SKU"),
              field("barcode", "Barcode", true),
              {
                ...field("size", "Sizes (comma separated)"),
                list: edit ? undefined : "mens-sizes",
              },
              field("colour", "Colours (comma separated)", true),
              num("mrp", "MRP ₹"),
              num("cost", "Purchase price ₹"),
              num("price", "Selling price ₹"),
              num("rate", "GST %"),
              {
                name: "inclusive",
                title: "Price includes GST",
                type: "checkbox",
              },
              num("low", "Low-stock threshold", 2),
            ].map((f) => ({
              ...f,
              value: edit
                ? ["mrp", "price", "cost", "rate"].includes(f.name)
                  ? edit[f.name] / 100
                  : edit[f.name]
                : f.name === "unit"
                  ? "piece"
                  : "value" in f
                    ? f.value
                    : undefined,
            }))}
            action="Save product"
            submit={async (d) => {
              if (edit) {
                await api("master/variant", {
                  ...d,
                  id: edit.id,
                  image: file
                    ? await upload(file)
                    : d.remove_photo
                      ? ""
                      : undefined,
                  rate: paise(d.rate),
                  mrp: paise(d.mrp),
                  cost: paise(d.cost),
                  price: paise(d.price),
                });
                await reload();
                editing(null);
                return;
              }
              const sizes = d.size.split(",").map((x: string) => x.trim()),
                colourNames = d.colour
                  .split(",")
                  .map((x: string) => x.trim())
                  .filter(Boolean),
                colours = colourNames.length ? colourNames : [""];
              if (d.barcode && sizes.length * colours.length > 1)
                throw Error(
                  "Use one barcode per variant or leave the barcode blank",
                );
              const variants = sizes.flatMap((size: string) =>
                colours.map((colour: string) => ({
                  ...d,
                  size,
                  colour,
                  sku:
                    sizes.length * colours.length === 1
                      ? d.sku
                      : [d.sku, size, colour].filter(Boolean).join("-"),
                  rate: paise(d.rate),
                  mrp: paise(d.mrp),
                  cost: paise(d.cost),
                  price: paise(d.price),
                })),
              );
              await api("master/product", {
                ...d,
                variants,
                scale: Number(d.scale),
                image: await upload(file),
              });
              await reload();
            }}
          >
            {
              <label>
                Product photo
                <input
                  type="file"
                  accept="image/jpeg,image/png"
                  onChange={(e) => pick(e.target.files?.[0] ?? null)}
                />
              </label>
            }
          </Form>
        </Panel>
      )}
    </>
  );
}
export function Contacts({
  s,
  reload,
  supplier = false,
}: Props & { supplier?: boolean }) {
  const kind = supplier ? "supplier" : "customer",
    list = s.contacts.filter((v) => v.kind === kind),
    [query, search] = useState(""),
    [group, chooseGroup] = useState(""),
    [chosen, set] = useState(""),
    v = list.find((v) => v.id === chosen) ?? {};
  const results = usePage(
    "contacts",
    s.branch,
    query,
    "&kind=" + kind + "&group=" + encodeURIComponent(group),
    s,
  );
  const visible = list.filter(
    (p) =>
      (!group || p.groupname === group) &&
      [p.name, p.email, p.phone]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  return (
    <>
      <Panel title={supplier ? "Supplier accounts" : "Customer accounts"}>
        <label>
          Search accounts
          <input value={query} onChange={(e) => search(e.target.value)} />
        </label>
        {!supplier && (
          <label>
            Customer group
            <select value={group} onChange={(e) => chooseGroup(e.target.value)}>
              <option value="">All groups</option>
              {[
                ...new Set(
                  list.map((p) => String(p.groupname)).filter(Boolean),
                ),
              ].map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </label>
        )}
        <button
          onClick={() =>
            csv(
              supplier ? "suppliers" : "customers",
              visible.map((p) =>
                supplier
                  ? {
                      name: p.name,
                      purchases_rupees: (
                        s.docs
                          .filter(
                            (d) => d.party === p.id && d.kind === "receive",
                          )
                          .reduce((n, d) => n + d.total, 0) / 100
                      ).toFixed(2),
                      returns_rupees: (
                        -s.docs
                          .filter(
                            (d) =>
                              d.party === p.id && d.kind === "purchase-return",
                          )
                          .reduce((n, d) => n + d.total, 0) / 100
                      ).toFixed(2),
                      outstanding_rupees: (p.balance / 100).toFixed(2),
                    }
                  : {
                      name: p.name,
                      phone: p.phone,
                      email: p.email,
                      purchases: p.visits,
                      spent_rupees: (p.spend / 100).toFixed(2),
                    },
              ),
            )
          }
          disabled={!list.length}
        >
          Export CSV for Excel
        </button>
        <Table
          headers={[
            "Name",
            "Phone",
            ...(supplier ? [] : ["Email"]),
            "Balance at branch",
            supplier ? "" : "Loyalty points",
            "",
          ]}
          rows={results.items.map((p) => [
            p.name,
            p.phone,
            ...(supplier ? [] : [p.email]),
            money(p.balance),
            supplier ? "" : Math.max(0, Math.floor(p.spend / 10000)),
            <button onClick={() => set(p.id)}>View account</button>,
          ])}
        />
        {results.controls}
      </Panel>
      <Panel title={chosen ? "Edit " + v.name : "New " + kind}>
        {chosen && <button onClick={() => set("")}>New {kind}</button>}
        <Form
          key={chosen}
          fields={[
            field("name", "Name"),
            field("phone", "Phone with country code", true),
            ...(supplier
              ? []
              : [
                  {
                    name: "email",
                    title: "Email",
                    type: "email",
                    optional: true,
                  },
                ]),
            field("location", "Address", true),
            field("state", "State", true),
            field("gstin", "GSTIN", true),
            ...(supplier
              ? []
              : [
                  ...(s.user.role === "cashier"
                    ? []
                    : [
                        field("notes", "Customer notes", true),
                        num("percent", "Customer discount %"),
                        field(
                          "limit",
                          "Credit limit ₹ (blank for unlimited)",
                          true,
                        ),
                      ]),
                  field("groupname", "Customer group", true),
                  {
                    name: "birthday",
                    title: "Birthday",
                    type: "date",
                    optional: true,
                  },
                  {
                    name: "anniversary",
                    title: "Anniversary",
                    type: "date",
                    optional: true,
                  },
                  {
                    name: "consent",
                    title: "Customer agreed to WhatsApp messages",
                    type: "checkbox",
                  },
                ]),
          ]
            .filter(
              (f) =>
                !(chosen && s.user.role === "cashier") ||
                ["name", "phone"].includes(f.name),
            )
            .map((f) => ({
              ...f,
              value:
                f.name === "percent"
                  ? (v.discount_bps ?? 0) / 100
                  : f.name === "limit"
                    ? v.credit_limit == null
                      ? ""
                      : v.credit_limit / 100
                    : v[f.name],
            }))}
          action="Save contact"
          submit={async (d) => {
            await api("master/contact", {
              ...d,
              ...(d.percent !== undefined
                ? {
                    discount_bps: paise(d.percent),
                    credit_limit: d.limit ? paise(Number(d.limit)) : null,
                  }
                : {}),
              id: chosen || undefined,
              kind,
            });
            await reload();
          }}
        />
      </Panel>
      {chosen && (
        <Panel title="Account ledger">
          {!supplier && s.user.role === "owner" && (
            <Form
              fields={[
                select("direction", "Adjustment", ["Increase", "Decrease"]),
                num("amount", "Store credit adjustment ₹"),
                field("reason", "Reason for adjustment"),
              ]}
              action="Adjust store credit"
              submit={async (d) => {
                const slot =
                  "wallet-adjust/" + s.user.id + "/" + s.branch + "/" + chosen;
                const key = sessionStorage.getItem(slot) ?? crypto.randomUUID();
                sessionStorage.setItem(slot, key);
                await api("wallet-adjustment", {
                  branch: s.branch,
                  party: chosen,
                  key,
                  delta:
                    paise(d.amount) * (d.direction === "Increase" ? 1 : -1),
                  reason: d.reason,
                });
                sessionStorage.removeItem(slot);
                await reload();
              }}
            />
          )}
          {!supplier && (
            <p>Available store credit {money(v.wallet_balance ?? 0)}</p>
          )}
          <Table
            headers={[
              "Document",
              "Date",
              "Type",
              "Total",
              "Debt change",
              "Store credit change",
            ]}
            rows={s.docs
              .filter((d) => d.party === chosen)
              .map((d) => [
                d.number,
                businessDay(d.created),
                d.kind,
                money(d.total),
                money(d.credit),
                money(-d.wallet_tender),
              ])}
          />
        </Panel>
      )}
    </>
  );
}
export function Business({ s, reload }: Props) {
  const [add, set] = useState(false),
    [file, pick] = useState<File | null>(null),
    shop = add ? {} : s.shop;
  return (
    <>
      <Panel title="Shop profile">
 {s.tenant.slug&&<p>Client link · <a href={"https://stich-bill-retail.fsnboys-stichbill-2026.workers.dev/shop/"+s.tenant.slug} target="_blank" rel="noreferrer">{s.tenant.slug} ↗</a></p>}
        <button onClick={() => set(!add)}>
          {add ? "Edit current shop" : "Add another shop"}
        </button>
        <Form
          key={String(add) + s.branch}
          fields={[
            field("name", "Shop name"),
            field("address", "Address", true),
            field("phone", "Shop phone", true),
            field("website", "Website", true),
            field("instagram", "Instagram", true),
            field("google_review", "Google review link", true),
            field("state", "State", true),
            select("mode", "GST registration", [
              "Unregistered",
              "Regular",
              "Composition",
            ]),
            field("gstin", "GSTIN", true),
            field("prefix", "Invoice prefix"),
            field("note", "Invoice footer", true),
            ...(add ? [field("branchName", "First branch name")] : []),
          ].map((f) => ({
            ...f,
            value: shop[f.name] ?? (f.name === "prefix" ? "SB" : ""),
          }))}
          action="Save shop"
          submit={async (d) => {
            await api("master/shop", {
              ...d,
              id: shop.id,
              logo: file ? await upload(file) : (shop.logo ?? ""),
            });
            await reload();
          }}
        >
          <label>
            Shop logo
            <input
              type="file"
              accept="image/png,image/jpeg"
              onChange={(e) => pick(e.target.files?.[0] ?? null)}
            />
          </label>
        </Form>
      </Panel>
      <Panel title="Branches">
        <Table
          headers={["Shop", "Branch"]}
          rows={s.branches.map((b) => [b.shopName, b.name])}
        />
        <Form
          fields={[field("name", "New branch name")]}
          action="Add branch to current shop"
          submit={async (d) => {
            await api("master/branch", { ...d, shop: s.shop.id });
            await reload();
          }}
        />
      </Panel>
      <Panel title="Subscription">
        <p>
          {s.tenant.plan} · {s.tenant.status} · Expires{" "}
          {new Date(s.tenant.expires * 1000).toLocaleDateString()}
        </p>
        <p>
          {s.tenant.shops} shops · {s.tenant.branches} branches ·{" "}
          {s.tenant.staff} staff allowed
        </p>
      </Panel>
    </>
  );
}
export function Staff({ s, reload }: Props) {
  const [logSearch, setLogSearch] = useState(""),
    [page, paginate] = useState(0),
    [log, setLog] = useState<Row[]>([]),
    [logError, setLogError] = useState("");
  useEffect(() => {
    let active = true;
    api("audit?q=" + encodeURIComponent(logSearch) + "&offset=" + page * 50)
      .then((x) => {
        if (active) {
          setLog(x);
          setLogError("");
        }
      })
      .catch((e) => {
        if (active) setLogError(e.message);
      });
    return () => {
      active = false;
    };
  }, [logSearch, page, s]);
  const [selected, set] = useState(""),
    v = s.staff.find((x) => x.id === selected) ?? {},
    [access, setAccess] = useState<string[]>([s.branch]);
  return (
    <>
      <Panel title="Staff accounts">
        <Table
          headers={["Name", "Email", "Role", "Access", ""]}
          rows={s.staff.map((v) => [
            v.name,
            v.email,
            v.role,
            v.active ? "Active" : "Disabled",
            v.role !== "owner" && (
              <button
                onClick={() => {
                  set(v.id);
                  setAccess(v.branches?.split(",") ?? []);
                }}
              >
                Edit access
              </button>
            ),
          ])}
        />
      </Panel>
      <Panel title={selected ? "Edit staff" : "Add staff"}>
        {selected && (
          <button
            onClick={() => {
              set("");
              setAccess([s.branch]);
            }}
          >
            New staff member
          </button>
        )}
        <Form
          key={selected}
          fields={[
            field("name", "Staff name"),
            { name: "email", title: "Email", type: "email" },
            select("role", "Role", ["cashier", "manager", "staff"]),
            ...(selected
              ? []
              : [
                  {
                    name: "password",
                    title: "Initial password (12+ characters)",
                    type: "password",
                  },
                ]),
            { name: "active", title: "Active access", type: "checkbox" },
          ].map((f) => ({
            ...f,
            value: v[f.name] ?? (f.name === "active" ? true : undefined),
          }))}
          action="Save staff access"
          submit={async (d) => {
            await api("master/staff", {
              ...d,
              branches: access,
              id: selected || undefined,
            });
            await reload();
          }}
        >
          {s.branches.map((b) => (
            <label key={b.id}>
              <input
                type="checkbox"
                checked={access.includes(b.id)}
                onChange={(e) =>
                  setAccess(
                    e.target.checked
                      ? [...access, b.id]
                      : access.filter((i) => i !== b.id),
                  )
                }
              />
              {b.shopName} / {b.name}
            </label>
          ))}
        </Form>
      </Panel>
      <Panel title="Activity log">
        <label>
          Search activity
          <input
            value={logSearch}
            onChange={(e) => {
              setLogSearch(e.target.value);
              paginate(0);
            }}
          />
        </label>
        <button disabled={!page} onClick={() => paginate(page - 1)}>
          Previous
        </button>
        <button disabled={log.length < 51} onClick={() => paginate(page + 1)}>
          Next
        </button>
        <p>{logError}</p>
        <Table
          headers={["Time (UTC)", "Staff", "Action", "Before", "After"]}
          rows={log
            .slice(0, 50)
            .map((v) => [v.at, v.name, v.action, v.before_json, v.after_json])}
        />
      </Panel>
    </>
  );
}
const kindNames: Record<string, string> = {
  opening: "Opening stock",
  "adjust-add": "Increase stock",
  "adjust-remove": "Reduce stock",
  damage: "Damaged goods",
  transfer: "Request stock transfer",
  order: "Purchase order",
  receive: "Receive purchase",
  "supplier-payment": "Pay supplier",
  "purchase-return": "Return to supplier",
  return: "Return / refund",
  cancel: "Cancel entire sale",
  "customer-payment": "Receive customer payment",
};
export function Operations({ s, reload, kinds }: Props & { kinds: string[] }) {
  const [k, set] = useState(kinds[0]),
    [items, lines] = useState<Row[]>([]),
    [variant, choose] = useState(""),
    [qty, quantity] = useState(1),
    [cost, price] = useState(""),
    [result, save] = useState<Row | null>(null);
  const [destinations, setDestinations] = useState<Row[]>([]);
  useEffect(() => {
    if (k !== "transfer") return;
    let current = true;
    void api("transfer-destinations?branch=" + s.branch)
      .then((rows) => {
        if (current) setDestinations(rows);
      })
      .catch(() => setDestinations([]));
    return () => {
      current = false;
    };
  }, [k, s.branch]);
  const supplier = [
      "order",
      "receive",
      "purchase-return",
      "supplier-payment",
    ].includes(k),
    reverse = ["cancel", "purchase-return", "return"].includes(k),
    settle = k.endsWith("payment"),
    receipt = k === "receive",
    financial = reverse || receipt || settle,
    originalType = receipt
      ? "order"
      : k === "purchase-return"
        ? "receive"
        : "sale";
  const fields: Field[] = [
    ...(supplier || settle
      ? [
          select("party", supplier ? "Supplier" : "Customer", [
            ["", "Choose account"],
            ...pairs(
              s.contacts.filter(
                (v) => v.kind === (supplier ? "supplier" : "customer"),
              ),
            ),
          ]),
        ]
      : []),
    ...(reverse || receipt
      ? [
          {
            ...select("original", "Original document", [
              ["", receipt ? "Direct receipt" : "Choose invoice"],
              ...pairs(
                s.docs.filter((d) => d.kind === originalType),
                "number",
              ),
            ]),
            optional: receipt,
          },
        ]
      : []),
    ...(k === "transfer"
      ? [select("destination", "Destination branch", pairs(destinations))]
      : []),
    ...(financial
      ? [
          select("method", reverse ? "Refund method" : "Payment method", [
            "cash",
            "UPI",
            "card",
            "bank",
          ]),
          num(
            "amount",
            reverse ? "Refund paid ₹ (rest reduces credit)" : "Paid now ₹",
          ),
        ]
      : []),
    ...(["return", "cancel"].includes(k)
      ? [num("wallet", "Issue store credit ₹")]
      : []),
    field("note", "Reference or reason", !reverse),
  ];
  return (
    <Panel title="Record transaction">
      <label>
        Transaction
        <select
          value={k}
          onChange={(e) => {
            set(e.target.value);
            lines([]);
            save(null);
          }}
        >
          {kinds.map((x) => (
            <option value={x} key={x}>
              {kindNames[x]}
            </option>
          ))}
        </select>
      </label>
      {!settle && k !== "cancel" && (
        <>
          <div className="actions">
            <label>
              Product variant
              <select value={variant} onChange={(e) => choose(e.target.value)}>
                <option value="">Choose a variant</option>
                {s.products.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {v.sku}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Quantity
              <input
                type="number"
                min="1"
                step="any"
                value={qty}
                onChange={(e) => quantity(+e.target.value)}
              />
            </label>
            {supplier && (
              <label>
                Unit cost ₹
                <input
                  type="number"
                  min="0"
                  value={cost}
                  onChange={(e) => price(e.target.value)}
                />
              </label>
            )}
            <button
              disabled={
                !variant ||
                qty <= 0 ||
                !Number.isFinite(qty) ||
                items.some((x) => x.variant === variant)
              }
              onClick={() =>
                lines([
                  ...items,
                  {
                    variant,
                    qty,
                    ...(cost !== "" ? { cost: paise(+cost) } : {}),
                  },
                ])
              }
            >
              Add line
            </button>
          </div>
          {items.map((l) => (
            <p key={l.variant}>
              {s.products.find((x) => x.id === l.variant)?.sku} × {l.qty}{" "}
              <button onClick={() => lines(items.filter((i) => i !== l))}>
                Remove
              </button>
            </p>
          ))}
        </>
      )}
      <Form
        key={k}
        fields={fields}
        action={kindNames[k]}
        submit={async (d) => {
          let ls = items;
          if (k === "cancel") {
            const orig = await api("invoice/" + d.original);
            ls = orig.data.items.map((l: Row) => ({
              variant: l.variant,
              qty: l.qty,
            }));
          }
          const payload = {
            kind: k,
            walletAmount: paise(d.wallet ?? 0),
            branch: s.branch,
            party: d.party || null,
            original: d.original || null,
            destination: d.destination,
            lines: ls,
            payments: d.amount
              ? [{ method: d.method, amount: paise(d.amount) }]
              : [],
            note: d.note,
          };
          const slot = scope(s) + "/transaction-" + k,
            fingerprint = JSON.stringify(payload),
            prior = await store(slot);
          const key =
            prior?.fingerprint === fingerprint
              ? prior.key
              : crypto.randomUUID();
          await store(slot, { fingerprint, key });
          const x = await api(k === "transfer" ? "transfers" : "doc", {
            ...payload,
            key,
          });
          await store(slot, null);
          save(x);
          lines([]);
          await reload();
        }}
      />
      {result &&
        (k === "transfer" ? (
          <p>Transfer requested. Accept it at the destination branch.</p>
        ) : (
          <Receipt doc={result} />
        ))}
    </Panel>
  );
}
export function Sales({ s }: Props) {
  const [query, search] = useState(""),
    [v, set] = useState<Row | null>(null);
  const results = usePage("sales", s.branch, query, "", s);
  return (
    <Panel title="Find an invoice">
      <input
        placeholder="Invoice number"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <Table
        headers={["Number", "Type", "Date", "Amount", ""]}
        rows={results.items.map((v) => [
          v.number,
          v.kind,
          businessDay(v.created),
          money(v.total),
          <button onClick={() => set(v)}>Open</button>,
        ])}
      />
      {results.controls}
      {v && <Receipt doc={v} />}
    </Panel>
  );
}
export function Inventory({ s, reload }: Props) {
  const [incoming, setIncoming] = useState<Row[]>([]);
  const transfers = useTask();
  useEffect(() => {
    let current = true;
    setIncoming([]);
    void transfers.run(async () => {
      const items = await api("transfers?branch=" + s.branch);
      if (current) setIncoming(items);
    });
    return () => {
      current = false;
    };
  }, [s]);
  return (
    <>
      <Panel title="Branch inventory">
        <button
          onClick={() =>
            csv(
              "inventory",
              s.products.map((p) => ({
                name: p.name,
                sku: p.sku,
                size: p.size,
                colour: p.colour,
                stock: p.stock,
                price_rupees: (p.price / 100).toFixed(2),
                cost_rupees: (p.cost / 100).toFixed(2),
              })),
            )
          }
          disabled={!s.products.length}
        >
          Export CSV for Excel
        </button>
        <Table
          headers={["SKU", "Style", "Available", "Inventory value", "Level"]}
          rows={s.products.map((v) => [
            v.sku,
            v.name,
            v.stock,
            money(v.stock_value),
            v.stock <= v.low ? "Low" : "In stock",
          ])}
        />
      </Panel>
      <Operations
        s={s}
        reload={reload}
        kinds={["opening", "adjust-add", "adjust-remove", "damage", "transfer"]}
      />
      <Panel title="Incoming transfers">
        {incoming.length === 0 && <p>No transfers awaiting acceptance.</p>}
        {incoming.map((r) => (
          <div key={r.id}>
            <strong>{r.source}</strong>
            <p>
              {r.lines
                .map(
                  (l: Row) =>
                    (s.products.find((p) => p.id === l.variant)?.sku ??
                      l.variant) +
                    " × " +
                    l.qty,
                )
                .join(", ")}
            </p>
            <button
              disabled={transfers.busy}
              onClick={() =>
                transfers.run(async () => {
                  await api("transfers/" + r.id, {});
                  await reload();
                })
              }
            >
              Accept stock
            </button>
          </div>
        ))}
        {transfers.error && <p role="alert">{transfers.error}</p>}
      </Panel>
      <Panel title="Movement history">
        <Table
          headers={["Document", "Movement", "SKU", "Quantity"]}
          rows={s.movements.map((v) => [v.number, v.kind, v.sku, v.delta])}
        />
      </Panel>
    </>
  );
}
export function Marketing({ s, reload }: Props) {
  const [cardMode, toggle] = useState(false);
  const groups = [
    ...new Set<string>(
      s.contacts
        .filter((c) => c.kind === "customer" && c.groupname)
        .map((c) => c.groupname),
    ),
  ].sort();
  return (
    <>
      <Panel title="New WhatsApp campaign">
        <label>
          Campaign format
          <select
            value={cardMode ? "card" : "text"}
            onChange={(e) => toggle(e.target.value === "card")}
          >
            <option value="text">Text template</option>
            <option value="card">Greeting card</option>
          </select>
        </label>
        {cardMode ? (
          <GreetingCardCampaign
            key={s.branch}
            branch={s.branch}
            shopName={s.shop.name}
            logo={s.shop.logo}
            groups={groups}
            reload={reload}
          />
        ) : (
          <Form
            fields={[
              field("name", "Campaign name"),
              select("segment", "Audience", [
                "repeat",
                "inactive",
                "birthday",
                "purchase",
                "anniversary",
                "group",
              ]),
              field("audience_group", "Group name for group audience", true),
              select("occasion", "Campaign type", [
                "general",
                "festival",
                "new arrivals",
              ]),
              num("minimum", "Minimum spend ₹ for purchase segment"),
              field("template", "Approved WhatsApp template name"),
            ]}
            action="Queue campaign"
            submit={async (d) => {
              await api("campaign", { ...d, minimum: paise(d.minimum) });
              await reload();
            }}
          />
        )}
      </Panel>
      <Panel title="Transactional message">
        <Form
          fields={[
            select(
              "doc",
              "Document",
              pairs(
                s.docs.filter((d) => d.party),
                "number",
              ),
            ),
            select("purpose", "Message", [
              "invoice",
              "receipt",
              "reminder",
              "return",
            ]),
            field("template", "Approved template name"),
          ]}
          action="Queue message"
          submit={async (d) => {
            await api("invoice/" + d.doc + "/message", d);
            await reload();
          }}
        />
      </Panel>
      <Panel title="Campaign history">
        <Table
          headers={[
            "Campaign",
            "Segment",
            "Created",
            "Type",
            "Offer code",
            "Recipients",
            "Delivered",
            "Read",
          ]}
          rows={s.campaigns.map((c) => [
            c.name,
            c.segment,
            c.created,
            c.card_image ? (
              <a
                target="_blank"
                rel="noreferrer"
                href={apiRoot+"file/" + c.card_image}
              >
                Greeting card
              </a>
            ) : (
              c.occasion
            ),
            c.offer_code ?? "",
            c.audience,
            c.delivered,
            c.reads,
          ])}
        />
      </Panel>
      <Panel title="Delivery history">
        <Table
          headers={["Contact", "Purpose", "Status", "Attempts"]}
          rows={s.messages.map((m) => [
            s.contacts.find((c) => c.id === m.party)?.name,
            m.purpose,
            m.state,
            m.attempt,
          ])}
        />
      </Panel>
    </>
  );
}
export function Exchange({ s, reload }: Props) {
  const [receipt, set] = useState<Row | null>(null);
  return (
    <Panel title="Exchange items">
      <Form
        fields={[
          select(
            "original",
            "Original sale",
            pairs(
              s.docs.filter((v) => v.kind === "sale"),
              "number",
            ),
          ),
          select("back", "Returned SKU", pairs(s.products, "sku")),
          num("qty", "Return quantity", 1),
          num("refund", "Refund for returned items ₹"),
          select("out", "Replacement SKU", pairs(s.products, "sku")),
          num("units", "Replacement quantity", 1),
          num("paid", "Payment for replacement ₹"),
          select("method", "Method", ["cash", "UPI", "card"]),
        ]}
        action="Confirm exchange"
        submit={async (d) => {
          const original = await api("invoice/" + d.original);
          const common = { branch: s.branch, party: original.party },
            payments = (v: number) =>
              v ? [{ method: d.method, amount: paise(v) }] : [];
          const x = await api("exchange", {
            back: {
              ...common,
              kind: "return",
              original: d.original,
              key: crypto.randomUUID(),
              lines: [{ variant: d.back, qty: d.qty }],
              payments: payments(d.refund),
            },
            out: {
              ...common,
              kind: "sale",
              key: crypto.randomUUID(),
              lines: [{ variant: d.out, qty: d.units }],
              payments: payments(d.paid),
            },
          });
          set(await api("invoice/" + x.saleDoc));
          await reload();
        }}
      />
      {receipt && <Receipt doc={receipt} />}
    </Panel>
  );
}
