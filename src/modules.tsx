import { useState } from "react";
import { api, money, csv, type Row, type State, useTask } from "./lib";
import { Table, Panel, Form, field, num, select, type Field } from "./ui";
import { Receipt } from "./pos";
type Props = { s: State; reload: () => Promise<void> };
const pairs = (list: Row[], key = "name") =>
  list.map((v) => [v.id, v[key]] as [string, string]);
const paise = (v: number) => Math.round(v * 100);
async function upload(file: File | null) {
  if (!file) return "";
  const r = await fetch("/api/file", { method: "POST", body: file });
  const v: any = await r.json();
  if (!r.ok) throw Error(v.error);
  return v.id;
}
export function Catalogue({ s, reload }: Props) {
  const [file, pick] = useState<File | null>(null),
    [q, search] = useState(""),
    [edit, editing] = useState<Row | null>(null);
  return (
    <>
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
            "",
          ]}
          rows={s.products
            .filter((p) =>
              [p.name, p.brand, p.sku]
                .join(" ")
                .toLowerCase()
                .includes(q.toLowerCase()),
            )
            .map((p) => [
              p.name,
              p.category,
              p.size + " / " + p.colour,
              p.sku,
              money(p.price),
              p.stock,
              s.user.role !== "cashier" && (
                <button onClick={() => editing(p)}>Edit</button>
              ),
            ])}
        />
      </Panel>
      {s.user.role !== "cashier" && (
        <Panel title={edit ? "Edit variant" : "Add a style"}>
          {edit && <button onClick={() => editing(null)}>New style</button>}
          <Form
            key={edit?.id ?? "new"}
            fields={[
              field("name", "Product name"),
              field("category", "Category"),
              field("brand", "Brand", true),
              select("department", "Department", ["Women", "Men", "Unisex"]),
              field("hsn", "HSN", true),
              field("sku", "SKU"),
              field("barcode", "Barcode", true),
              field("size", "Sizes (comma separated)"),
              field("colour", "Colours (comma separated)"),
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
                colours = d.colour.split(",").map((x: string) => x.trim());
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
                      : [d.sku, size, colour].join("-"),
                  rate: paise(d.rate),
                  mrp: paise(d.mrp),
                  cost: paise(d.cost),
                  price: paise(d.price),
                })),
              );
              await api("master/product", {
                ...d,
                variants,
                image: await upload(file),
              });
              await reload();
            }}
          >
            {!edit && (
              <label>
                Product photo
                <input
                  type="file"
                  accept="image/jpeg,image/png"
                  onChange={(e) => pick(e.target.files?.[0] ?? null)}
                />
              </label>
            )}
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
    [chosen, set] = useState(""),
    v = list.find((v) => v.id === chosen) ?? {};
  return (
    <>
      <Panel title={supplier ? "Supplier accounts" : "Customer accounts"}>
        <button
          onClick={() =>
            csv(
              supplier ? "suppliers" : "customers",
              list.map((p) => ({
                name: p.name,
                phone: p.phone,
                email: p.email,
                purchases: p.visits,
                spent_rupees: (p.spend / 100).toFixed(2),
              })),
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
          rows={list.map((p) => [
            p.name,
            p.phone,
            ...(supplier ? [] : [p.email]),
            money(p.balance),
            supplier ? "" : Math.max(0, Math.floor(p.spend / 10000)),
            <button onClick={() => set(p.id)}>View account</button>,
          ])}
        />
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
          ].map((f) => ({ ...f, value: v[f.name] }))}
          action="Save contact"
          submit={async (d) => {
            await api("master/contact", {
              ...d,
              id: chosen || undefined,
              kind,
            });
            await reload();
          }}
        />
      </Panel>
      {chosen && (
        <Panel title="Account ledger">
          <Table
            headers={["Document", "Date", "Type", "Total", "Credit change"]}
            rows={s.docs
              .filter((d) => d.party === chosen)
              .map((d) => [
                d.number,
                d.created.slice(0, 10),
                d.kind,
                money(d.total),
                money(d.credit),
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
            select("role", "Role", ["cashier", "manager"]),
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
        <Table
          headers={["Time (UTC)", "Staff", "Action"]}
          rows={s.history.map((v) => [v.at, v.name, v.action])}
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
  transfer: "Transfer stock",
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
      ? [
          select(
            "destination",
            "Destination branch",
            pairs(s.branches.filter((b) => b.id !== s.branch)),
          ),
        ]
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
    field("note", "Reference or reason", true),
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
                step="1"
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
                !Number.isInteger(qty) ||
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
          const x = await api("doc", {
            kind: k,
            key: crypto.randomUUID(),
            branch: s.branch,
            party: d.party || null,
            original: d.original || null,
            destination: d.destination,
            lines: ls,
            payments: d.amount
              ? [{ method: d.method, amount: paise(d.amount) }]
              : [],
            note: d.note,
          });
          save(x);
          lines([]);
          await reload();
        }}
      />
      {result && <Receipt doc={result} />}
    </Panel>
  );
}
export function Sales({ s }: Props) {
  const [query, search] = useState(""),
    [v, set] = useState<Row | null>(null);
  return (
    <Panel title="Find an invoice">
      <input
        placeholder="Invoice number"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <Table
        headers={["Number", "Type", "Date", "Amount", ""]}
        rows={s.docs
          .filter((v) => v.number.toLowerCase().includes(query.toLowerCase()))
          .map((v) => [
            v.number,
            v.kind,
            v.created.slice(0, 10),
            money(v.total),
            <button onClick={() => set(v)}>Open</button>,
          ])}
      />
      {v && <Receipt doc={v} />}
    </Panel>
  );
}
export function Inventory({ s, reload }: Props) {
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
          headers={[
            "SKU",
            "Style",
            "Available",
            "Value at catalogue cost",
            "Level",
          ]}
          rows={s.products.map((v) => [
            v.sku,
            v.name,
            v.stock,
            money(v.stock * v.cost),
            v.stock <= v.low ? "Low" : "In stock",
          ])}
        />
      </Panel>
      <Operations
        s={s}
        reload={reload}
        kinds={["opening", "adjust-add", "adjust-remove", "damage", "transfer"]}
      />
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
  return (
    <>
      <Panel title="New WhatsApp campaign">
        <Form
          fields={[
            field("name", "Campaign name"),
            select("segment", "Audience", [
              "repeat",
              "inactive",
              "birthday",
              "purchase",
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
          headers={["Campaign", "Audience", "Created"]}
          rows={s.campaigns.map((c) => [c.name, c.segment, c.created])}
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
