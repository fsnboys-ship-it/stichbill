import { useState } from "react";
import { Building2, Copy, ExternalLink, KeyRound, Plus } from "lucide-react";
import { businessDay, dateBoundary } from "../shared/business-date";
import { type Row, useTask } from "./lib";
import { Panel, Table } from "./ui";
import "./portal.css";

const base = "https://stich-bill-retail.fsnboys-stichbill-2026.workers.dev";
const shopURL = (slug: string) => base + "/shop/" + slug;
const day = (time: number) => businessDay(new Date(time * 1000).toISOString());
export function Admin() {
  const [token, set] = useState(""),
    [clients, list] = useState<Row[] | null>(null),
    [invite, reveal] = useState(""),
    [notice, notify] = useState(""),
    [chosen, choose] = useState(""),
    task = useTask();
  async function request(data?: Row) {
    const res = await fetch("/api/admin", {
      method: data ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    const r: any = await res.json();
    if (!res.ok) throw Error(r.error);
    return r;
  }
  async function update(data: Row) {
    reveal("");
    notify("");
    const result = await request(data);
    if (result.token) reveal(shopURL(result.slug) + "#setup=" + result.token);
    else notify("Changes saved.");
    list(await request());
  }
  const active = clients?.filter((c) => c.id) ?? [];
  const current = active.find((c) => c.id === chosen) ?? active[0];
  return (
    <main className="client-admin">
      <div className="admin-heading">
        <img src="/stitchbill-logo.png" alt="StitchBill" />
        <h1>Client management</h1>
        {clients && (
          <button
            className="link"
            onClick={() => {
              list(null);
              set("");
              reveal("");
              notify("");
            }}
          >
            Lock
          </button>
        )}
      </div>
      {!clients ? (
        <Panel title="Platform administration">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void task.run(async () => list(await request()));
            }}
          >
            <label>
              Platform access key
              <input
                type="password"
                required
                autoComplete="off"
                value={token}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            <button disabled={task.busy}>
              <KeyRound />
              Unlock admin
            </button>
          </form>
        </Panel>
      ) : (
        <>
          <Panel title="Shops and usage">
            <Table
              headers={[
                "Client",
                "Shop address",
                "Plan",
                "Access",
                "Through",
                "Branches",
                "Active staff",
                "Bills",
                "Last sale",
                "",
              ]}
              rows={clients.map((c) => [
                c.name,
                c.slug ? (
                  <div key="url">
                    {c.slug}.stichbill.com
                    <br />
                    <a href={shopURL(c.slug)} target="_blank" rel="noreferrer">
                      Open shop link <ExternalLink size={14} />
                    </a>
                  </div>
                ) : (
                  "Unassigned"
                ),
                c.plan ?? "—",
                !c.id
                  ? "Awaiting setup"
                  : c.expires < Date.now() / 1000
                    ? "Expired"
                    : c.status,
                c.expires ? day(c.expires) : "—",
                c.branches ?? "—",
                c.staff ?? "—",
                c.bills ?? "—",
                c.last_bill ? businessDay(c.last_bill) : "—",
                c.id ? (
                  <button
                    key="edit"
                    onClick={() => {
                      choose(c.id);
                      document
                        .getElementById("subscriptions")
                        ?.scrollIntoView();
                    }}
                  >
                    Manage
                  </button>
                ) : (
                  <button
                    key="issue"
                    disabled={task.busy}
                    onClick={() => {
                      if (
                        confirm(
                          "Create a new private link and invalidate any previous one?",
                        )
                      )
                        void task.run(() =>
                          update({ action: "reissue", slug: c.slug }),
                        );
                    }}
                  >
                    New setup link
                  </button>
                ),
              ])}
            />
            <p>
              Shop links work immediately. Custom addresses also need DNS and
              HTTPS activation.
            </p>
          </Panel>
          <Panel title="New client">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const d = new FormData(form);
                void task.run(async () => {
                  await update({
                    action: "invite",
                    name: d.get("name"),
                    slug: d.get("slug"),
                  });
                  form.reset();
                });
              }}
            >
              <label>
                Business name
                <input name="name" required maxLength={140} />
              </label>
              <label>
                Address before .stichbill.com
                <input
                  name="slug"
                  required
                  minLength={2}
                  maxLength={48}
                  pattern="[a-z0-9]([a-z0-9]|-)*[a-z0-9]"
                  placeholder="e.g. menscorner"
                />
              </label>
              <button disabled={task.busy}>
                <Plus />
                Create setup link
              </button>
            </form>
            <p>
              Send the link privately to the owner. They choose their own
              password and start a 14-day trial.
            </p>
          </Panel>
          {invite && (
            <Panel title="Private setup link · expires in 24 hours">
              <input
                aria-label="Private link"
                readOnly
                onFocus={(e) => e.target.select()}
                value={invite}
              />
              <button
                onClick={() =>
                  void task.run(async () => {
                    await navigator.clipboard.writeText(invite);
                    notify("Link copied.");
                  })
                }
              >
                <Copy />
                Copy private link
              </button>
              <button className="link" onClick={() => reveal("")}>
                Hide
              </button>
            </Panel>
          )}
          {current && (
            <div id="subscriptions">
              <Panel title="Subscription and access">
                <label>
                  Client
                  <select
                    value={current.id}
                    onChange={(e) => choose(e.target.value)}
                  >
                    {active.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {c.slug ?? c.id}
                      </option>
                    ))}
                  </select>
                </label>
                {!current.slug && (
                  <form
                    key={"assign" + current.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const slug = new FormData(e.currentTarget).get("slug");
                      void task.run(() =>
                        update({ action: "assign", tenant: current.id, slug }),
                      );
                    }}
                  >
                    <label>
                      Shop address
                      <input
                        name="slug"
                        required
                        placeholder="Before .stichbill.com"
                      />
                    </label>
                    <button disabled={task.busy}>
                      <Building2 />
                      Assign address
                    </button>
                  </form>
                )}
                <form
                  key={current.id}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const d = new FormData(e.currentTarget);
                    void task.run(() =>
                      update({
                        tenant: current.id,
                        plan: d.get("plan"),
                        status: d.get("status"),
                        expires:
                          Date.parse(
                            dateBoundary(String(d.get("date")), true),
                          ) /
                            1000 -
                          1,
                      }),
                    );
                  }}
                >
                  <label>
                    Plan
                    <select name="plan" defaultValue={current.plan}>
                      {["trial", "standard", "pro"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Status
                    <select name="status" defaultValue={current.status}>
                      {["trial", "active", "suspended"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Access through (India)
                    <input
                      type="date"
                      required
                      name="date"
                      defaultValue={day(current.expires)}
                    />
                  </label>
                  <button disabled={task.busy}>Update subscription</button>
                </form>
                <p>Suspended and expired subscriptions are read-only.</p>
              </Panel>
            </div>
          )}
        </>
      )}
      {(task.error || notice) && <p role="alert">{task.error || notice}</p>}
    </main>
  );
}
