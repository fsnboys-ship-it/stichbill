import { z } from "zod";
import { businessDay } from "../shared/business-date";
import {
  garmentTypes,
  measurementTemplates,
  type GarmentOrder,
  type Measurement,
} from "../shared/measurements";
import {
  branch,
  digest,
  fail,
  id,
  one,
  optional,
  permit,
  rows,
  sql,
  type Env,
  type User,
} from "./core";

const targetSchema = z.object({ branch: z.uuid(), customer: z.uuid() });
const writeSchema = targetSchema.extend({
  key: z.uuid(),
  notes: optional,
  garment_type: z.enum(garmentTypes),
});
const measurementSchema = writeSchema
  .extend({
    values: z.unknown(),
    taken_on: z.iso.date().refine((day) => day <= businessDay(), {
      message: "Date taken cannot be in the future.",
    }),
  })
  .strict();
const orderSchema = writeSchema
  .extend({
    values: z.unknown().optional(),
    source_measurement: z.uuid().optional(),
  })
  .strict();
const pageSize = 25;
const offsetSchema = z.coerce.number().int().min(0).max(1_000_000);
const dimensions = z.number().min(0.01).max(500).multipleOf(0.01);
const valuesSchemas = Object.fromEntries(
  garmentTypes.map((garment) => [
    garment,
    z.strictObject(
      Object.fromEntries(
        Object.keys(measurementTemplates[garment].fields).map((field) => [
          field,
          dimensions,
        ]),
      ),
    ),
  ]),
);

async function checkedTarget(
  e: Env,
  u: User,
  input: z.infer<typeof targetSchema>,
) {
  permit(u, "owner", "manager", "cashier");
  await branch(e, u, input.branch);
  if (
    !(await one(
      e,
      "select id from contacts where t=? and id=? and kind='customer'",
      u.t,
      input.customer,
    ))
  )
    fail("Customer unavailable", 404);
}

function measurementRecord({ values_json, ...r }: Record<string, any>) {
  return { ...r, values: JSON.parse(values_json) } as Measurement;
}
function orderRecord({ values_json, ...r }: Record<string, any>) {
  return { ...r, values: JSON.parse(values_json) } as GarmentOrder;
}
const measurementColumns =
  'm.id,m.garment_type,m."values" values_json,m.taken_on,m.taken_by,u.name taken_by_name,m.notes,m.created_at';
const measurementSource =
  "from customer_measurements m join users u on u.t=m.t and u.id=m.taken_by";
const chronological = "m.taken_on desc,m.created_at desc,m.rowid desc";

export async function listMeasurements(e: Env, u: User, url: URL) {
  const input = targetSchema.parse(Object.fromEntries(url.searchParams));
  const mode = z
    .enum(["latest", "history"])
    .parse(url.searchParams.get("view") ?? "latest");
  await checkedTarget(e, u, input);
  if (mode === "history") {
    permit(u, "owner", "manager");
    const offset = offsetSchema.parse(url.searchParams.get("offset") ?? 0);
    const records = await rows(
      e,
      `select ${measurementColumns} ${measurementSource}
       where m.t=? and m.branch=? and m.customer=?
       order by ${chronological} limit ? offset ?`,
      u.t,
      input.branch,
      input.customer,
      pageSize + 1,
      offset,
    );
    return {
      items: records.slice(0, pageSize).map(measurementRecord),
      more: records.length > pageSize,
    };
  }

  const records = await rows(
    e,
    `select id,garment_type,values_json,taken_on,taken_by,taken_by_name,notes,created_at
     from (select ${measurementColumns},
                  row_number() over(partition by m.garment_type order by ${chronological}) newest
           ${measurementSource}
           where m.t=? and m.branch=? and m.customer=?)
     where newest=1 order by garment_type`,
    u.t,
    input.branch,
    input.customer,
  );
  return { items: records.map(measurementRecord), more: false };
}

export async function saveMeasurement(e: Env, u: User, body: unknown) {
  const d = measurementSchema.parse(body);
  await checkedTarget(e, u, d);
  const values = JSON.stringify(valuesSchemas[d.garment_type].parse(d.values));
  const fingerprint = await digest(
    JSON.stringify([d.customer, d.garment_type, values, d.taken_on, d.notes]),
  );
  await sql(
    e,
    `insert into customer_measurements
       (t,id,branch,customer,garment_type,"values",taken_on,taken_by,notes,idem,fingerprint)
     values(?,?,?,?,?,?,?,?,?,?,?) on conflict(t,branch,idem) do nothing`,
    u.t,
    id(),
    d.branch,
    d.customer,
    d.garment_type,
    values,
    d.taken_on,
    u.id,
    d.notes,
    d.key,
    fingerprint,
  ).run();
  const saved = await one(
    e,
    `select ${measurementColumns},m.customer,m.fingerprint ${measurementSource}
     where m.t=? and m.branch=? and m.idem=?`,
    u.t,
    d.branch,
    d.key,
  );
  if (
    !saved ||
    saved.customer !== d.customer ||
    saved.taken_by !== u.id ||
    saved.fingerprint !== fingerprint
  )
    fail("This measurement request was already used", 409);
  const { customer, fingerprint: _, ...record } = saved;
  return measurementRecord(record);
}

const orderColumns =
  'id,garment_type,"values" values_json,source_measurement,created_by,notes,created_at';

export async function listGarmentOrders(e: Env, u: User, url: URL) {
  permit(u, "owner", "manager");
  const input = targetSchema.parse(Object.fromEntries(url.searchParams));
  const offset = offsetSchema.parse(url.searchParams.get("offset") ?? 0);
  await checkedTarget(e, u, input);
  const records = await rows(
    e,
    `select ${orderColumns} from garment_orders where t=? and branch=? and customer=?
     order by created_at desc,rowid desc limit ? offset ?`,
    u.t,
    input.branch,
    input.customer,
    pageSize + 1,
    offset,
  );
  return {
    items: records.slice(0, pageSize).map(orderRecord),
    more: records.length > pageSize,
  };
}

export async function saveGarmentOrder(e: Env, u: User, body: unknown) {
  const d = orderSchema.parse(body);
  await checkedTarget(e, u, d);
  if (d.source_measurement && d.values !== undefined)
    fail("Choose one measurement source for the order");
  const values = d.source_measurement
    ? null
    : JSON.stringify(valuesSchemas[d.garment_type].parse(d.values));
  const fingerprint = await digest(
    JSON.stringify([
      d.customer,
      d.garment_type,
      d.source_measurement ?? values,
      d.notes,
    ]),
  );
  const args = [u.t, id(), d.branch, d.customer, d.garment_type];
  const insert = `insert into garment_orders
    (t,id,branch,customer,garment_type,"values",source_measurement,created_by,notes,idem,fingerprint)`;
  if (d.source_measurement)
    await sql(
      e,
      `${insert}
       select ?,?,?,?,?,m."values",m.id,?,?,?,?
       from customer_measurements m
       where m.t=? and m.branch=? and m.customer=? and m.garment_type=? and m.id=?
         and m.id=(select x.id from customer_measurements x
           where x.t=m.t and x.branch=m.branch and x.customer=m.customer and x.garment_type=m.garment_type
           order by x.taken_on desc,x.created_at desc,x.rowid desc limit 1)
       on conflict(t,branch,idem) do nothing`,
      ...args,
      u.id,
      d.notes,
      d.key,
      fingerprint,
      u.t,
      d.branch,
      d.customer,
      d.garment_type,
      d.source_measurement,
    ).run();
  else
    await sql(
      e,
      `${insert} values(?,?,?,?,?,?,null,?,?,?,?) on conflict(t,branch,idem) do nothing`,
      ...args,
      values,
      u.id,
      d.notes,
      d.key,
      fingerprint,
    ).run();
  const saved = await one(
    e,
    `select ${orderColumns},customer,fingerprint from garment_orders
     where t=? and branch=? and idem=?`,
    u.t,
    d.branch,
    d.key,
  );
  if (!saved)
    fail(
      "The selected measurements are no longer available or no longer latest. Refresh and copy them again.",
      409,
    );
  if (
    saved.customer !== d.customer ||
    saved.created_by !== u.id ||
    saved.fingerprint !== fingerprint
  )
    fail("This order request was already used", 409);
  const { customer, fingerprint: _, ...record } = saved;
  return orderRecord(record);
}
