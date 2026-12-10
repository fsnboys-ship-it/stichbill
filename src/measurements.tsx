import { useEffect, useRef, useState } from "react";
import { businessDay } from "../shared/business-date";
import {
  garmentTypes,
  measurementTemplates,
  type GarmentOrder,
  type GarmentType,
  type Measurement,
  type MeasurementValues,
} from "../shared/measurements";
import { api, type Row, type State, useTask } from "./lib";
import { field, type Field, Form, Panel, Table } from "./ui";

function parameters(branch: string, customer: string) {
  return new URLSearchParams({ branch, customer }).toString();
}

function useRecords<T>(path: string, revision: number) {
  const key = path + "#" + revision;
  const [result, set] = useState<{
    key: string;
    items: T[];
    more: boolean;
    error: string;
  }>();
  useEffect(() => {
    let current = true;
    if (!navigator.onLine) {
      set({
        key,
        items: [],
        more: false,
        error: "Connect to the internet to load measurements.",
      });
    } else {
      void api(path).then(
        (data) => {
          if (current) set({ key, ...data, error: "" });
        },
        (error: Error) => {
          if (current)
            set({ key, items: [], more: false, error: error.message });
        },
      );
    }
    return () => {
      current = false;
    };
  }, [key, path]);
  return result?.key === key ? result : undefined;
}

function useRetryKey() {
  const pending = useRef<{ payload: string; key: string } | null>(null);
  return {
    get(body: unknown) {
      const payload = JSON.stringify(body);
      if (pending.current?.payload !== payload)
        pending.current = { payload, key: crypto.randomUUID() };
      return pending.current.key;
    },
    clear() {
      pending.current = null;
    },
  };
}

function summary(garment: GarmentType, values: MeasurementValues) {
  return Object.entries(measurementTemplates[garment].fields)
    .map(([name, label]) => label + ": " + values[name] + " cm")
    .join(" · ");
}

function LatestList({
  records,
  showNotes = false,
}: {
  records: Measurement[];
  showNotes?: boolean;
}) {
  if (!records.length) return <p>No measurements on file at this branch.</p>;
  return garmentTypes.map((garment) => {
    const m = records.find((v) => v.garment_type === garment);
    if (!m) return null;
    return (
      <div key={garment}>
        <strong>{measurementTemplates[garment].label}</strong>
        <p>{summary(garment, m.values)}</p>
        {showNotes && (
          <p>
            {m.taken_on} · {m.taken_by_name}
            {m.notes && " · " + m.notes}
          </p>
        )}
      </div>
    );
  });
}

export function POSMeasurements({
  branch,
  customer,
}: {
  branch: string;
  customer: string;
}) {
  const [revision, refresh] = useState(0);
  const latest = useRecords<Measurement>(
    "measurements?" + parameters(branch, customer),
    revision,
  );
  useEffect(() => {
    const reconnect = () => refresh((n) => n + 1);
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, []);
  return (
    <section aria-label="Customer measurements">
      <h3>Customer measurements</h3>
      {!latest ? (
        <p>Loading measurements…</p>
      ) : latest.error ? (
        <p>{latest.error}</p>
      ) : (
        <LatestList records={latest.items} />
      )}
    </section>
  );
}

function GarmentPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: GarmentType;
  onChange: (newValue: GarmentType) => void;
  disabled?: boolean;
}) {
  return (
    <label>
      Garment type
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as GarmentType)}
      >
        {garmentTypes.map((g) => (
          <option key={g} value={g}>
            {measurementTemplates[g].label}
          </option>
        ))}
      </select>
    </label>
  );
}

function dimensionFields(garment: GarmentType): Field[] {
  return Object.entries(measurementTemplates[garment].fields).map(
    ([name, label]) => ({
      name,
      title: label + " (cm)",
      type: "number",
      min: 0.01,
    }),
  );
}
function valuesOf(garment: GarmentType, form: Row) {
  return Object.fromEntries(
    Object.keys(measurementTemplates[garment].fields).map((name) => [
      name,
      form[name],
    ]),
  );
}

function RecordHistory({
  branch,
  customer,
  revision,
  orders,
}: {
  branch: string;
  customer: string;
  revision: number;
  orders: boolean;
}) {
  const [offset, setOffset] = useState(0);
  const query = parameters(branch, customer) + "&offset=" + offset;
  const history = useRecords<Measurement | GarmentOrder>(
    orders ? "garment-orders?" + query : "measurements?view=history&" + query,
    revision,
  );
  const backwards = () => setOffset((x) => Math.max(0, x - 25));
  return (
    <Panel title={orders ? "Saved garment orders" : "Measurement history"}>
      {!history ? (
        <p>Loading records…</p>
      ) : history.error ? (
        <p role="alert">{history.error}</p>
      ) : (
        <>
          <Table
            headers={
              orders
                ? ["Order", "Garment", "Created", "Measurements", "Notes"]
                : ["Garment", "Taken on", "Taken by", "Measurements", "Notes"]
            }
            rows={history.items.map((entry) =>
              "taken_on" in entry
                ? [
                    measurementTemplates[entry.garment_type].label,
                    entry.taken_on,
                    entry.taken_by_name,
                    summary(entry.garment_type, entry.values),
                    entry.notes,
                  ]
                : [
                    entry.id,
                    measurementTemplates[entry.garment_type].label,
                    businessDay(entry.created_at),
                    summary(entry.garment_type, entry.values),
                    entry.notes,
                  ],
            )}
          />
          <div className="actions">
            {offset > 0 && <button onClick={backwards}>Previous page</button>}
            {history.more && (
              <button onClick={() => setOffset((x) => x + 25)}>
                Next page
              </button>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

function MeasurementWorkspace({
  branch,
  customer,
  historyAllowed,
}: {
  branch: string;
  customer: string;
  historyAllowed: boolean;
}) {
  const [garment, setGarment] = useState<GarmentType>("shirt");
  const [revision, refresh] = useState(0);
  const [saved, setSaved] = useState(false);
  const latest = useRecords<Measurement>(
    "measurements?" + parameters(branch, customer),
    revision,
  );
  const request = useRetryKey();
  return (
    <>
      <Panel title="Latest measurements">
        {!latest ? (
          <p>Loading measurements…</p>
        ) : latest.error ? (
          <>
            <p role="alert">{latest.error}</p>
            <button onClick={() => refresh((n) => n + 1)}>
              Refresh measurements
            </button>
          </>
        ) : (
          <LatestList records={latest.items} showNotes />
        )}
      </Panel>
      <Panel title="Add measurements">
        <GarmentPicker value={garment} onChange={setGarment} />
        <Form
          key={garment + ":" + revision}
          fields={[
            ...dimensionFields(garment),
            {
              name: "taken_on",
              title: "Date taken",
              type: "date",
              value: businessDay(),
            },
            field("notes", "Measurement notes", true),
          ]}
          action="Save measurements"
          submit={async (form) => {
            setSaved(false);
            const body = {
              branch,
              customer,
              garment_type: garment,
              values: valuesOf(garment, form),
              taken_on: form.taken_on,
              notes: form.notes,
            };
            await api("measurements", { ...body, key: request.get(body) });
            request.clear();
            setSaved(true);
            refresh((n) => n + 1);
          }}
        />
        {saved && <p role="status">Measurements saved.</p>}
      </Panel>
      {historyAllowed && (
        <RecordHistory
          key={revision}
          branch={branch}
          customer={customer}
          revision={revision}
          orders={false}
        />
      )}
    </>
  );
}

function GarmentOrderWorkspace({
  branch,
  customer,
  historyAllowed,
}: {
  branch: string;
  customer: string;
  historyAllowed: boolean;
}) {
  const [garment, setGarment] = useState<GarmentType>("shirt");
  const [copy, setCopy] = useState<Measurement | null>(null);
  const [revision, refresh] = useState(0);
  const [lastOrder, setLastOrder] = useState<string>("");
  const request = useRetryKey();
  const copyTask = useTask();
  return (
    <>
      <Panel title="New garment order">
        <GarmentPicker
          value={garment}
          disabled={copyTask.busy}
          onChange={(g) => {
            setGarment(g);
            setCopy(null);
          }}
        />
        <div className="actions">
          <button
            disabled={copyTask.busy}
            onClick={() =>
              void copyTask.run(async () => {
                const { items }: { items: Measurement[] } = await api(
                  "measurements?" + parameters(branch, customer),
                );
                const latest = items.find((m) => m.garment_type === garment);
                if (!latest)
                  throw Error(
                    "No measurements for this garment at this branch.",
                  );
                setCopy(latest);
              })
            }
          >
            Same as last time
          </button>
          {copy && (
            <button onClick={() => setCopy(null)}>
              Enter new measurements
            </button>
          )}
        </div>
        {copyTask.error && <p role="alert">{copyTask.error}</p>}
        {copy && (
          <p>
            Copied from {copy.taken_on}. {summary(garment, copy.values)}
          </p>
        )}
        <Form
          key={garment + ":" + revision + ":" + (copy?.id ?? "manual")}
          fields={[
            ...(!copy ? dimensionFields(garment) : []),
            field("notes", "Order notes", true),
          ]}
          action="Save garment order"
          submit={async (form) => {
            setLastOrder("");
            const body = {
              branch,
              customer,
              garment_type: garment,
              notes: form.notes,
              ...(copy
                ? { source_measurement: copy.id }
                : { values: valuesOf(garment, form) }),
            };
            const order: GarmentOrder = await api("garment-orders", {
              ...body,
              key: request.get(body),
            });
            request.clear();
            setCopy(null);
            setLastOrder(order.id);
            refresh((n) => n + 1);
          }}
        />
        {lastOrder && <p role="status">Garment order saved: {lastOrder}</p>}
      </Panel>
      {historyAllowed && (
        <RecordHistory
          key={revision}
          branch={branch}
          customer={customer}
          revision={revision}
          orders
        />
      )}
    </>
  );
}

export function CustomerSizing({
  s,
  orders = false,
}: {
  s: State;
  orders?: boolean;
}) {
  const customers = s.contacts.filter((contact) => contact.kind === "customer");
  const [customer, selectCustomer] = useState("");
  const chosen = customers.some((c) => c.id === customer) ? customer : "";
  const historyAllowed = ["owner", "manager"].includes(s.user.role);
  return (
    <>
      <Panel title={orders ? "Garment orders" : "Measurements"}>
        {!customers.length ? (
          <p>
            Add a customer in Customer list before recording measurements or
            orders.
          </p>
        ) : (
          <label>
            Customer
            <select
              value={chosen}
              onChange={(e) => selectCustomer(e.target.value)}
            >
              <option value="">Choose a customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.phone && " · " + c.phone}
                </option>
              ))}
            </select>
          </label>
        )}
      </Panel>
      {chosen &&
        (orders ? (
          <GarmentOrderWorkspace
            key={s.branch + "/" + chosen}
            branch={s.branch}
            customer={chosen}
            historyAllowed={historyAllowed}
          />
        ) : (
          <MeasurementWorkspace
            key={s.branch + "/" + chosen}
            branch={s.branch}
            customer={chosen}
            historyAllowed={historyAllowed}
          />
        ))}
    </>
  );
}
