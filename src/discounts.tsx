import { useState, useEffect } from "react";
import { api, money, useTask, type Row, type State } from "./lib";
import { Form, num, Panel, Table } from "./ui";
export function Discounts({ s }: { s: State }) {
  const [data, set] = useState<Row>(),
    task = useTask();
  const load = async () => set(await api("discounts?branch=" + s.branch));
  useEffect(() => {
    void task.run(load);
  }, [s.branch]);
  return (
    <Panel title="Discount approvals">
      <button onClick={() => task.run(load)}>Refresh requests</button>
      {data && (
        <>
          {s.user.role === "owner" && (
            <Form
              fields={[
                num("percent", "Cashier maximum %", data.policy.bps / 100),
                num("amount", "Cashier maximum ₹", data.policy.amount / 100),
              ]}
              action="Save discount limits"
              submit={async (d) => {
                await api("discount-policy", {
                  bps: Math.round(d.percent * 100),
                  amount: Math.round(d.amount * 100),
                });
                await load();
              }}
            />
          )}
          <Table
            headers={[
              "Requested by",
              "Original merchandise value",
              "Discount",
              "Bill total",
              "Decision",
            ]}
            rows={data.requests.map((r: Row) => [
              r.name,
              money(r.original),
              money(r.discount),
              money(r.total),
              <div>
                {["approve", "reject"].map((decision) => (
                  <button
                    key={decision}
                    onClick={() =>
                      task.run(async () => {
                        await api("discounts/" + r.request, {
                          decision,
                          branch: s.branch,
                        });
                        await load();
                      })
                    }
                  >
                    {decision}
                  </button>
                ))}
              </div>,
            ])}
          />
        </>
      )}
      <p>{task.error}</p>
    </Panel>
  );
}
