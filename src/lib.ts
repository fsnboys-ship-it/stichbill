import { useState } from "react";
export type Row = Record<string, any>;
export interface State {
  user: Row;
  tenant: Row;
  shop: Row;
  branches: Row[];
  branch: string;
  products: Row[];
  contacts: Row[];
  docs: Row[];
  payments: Row[];
  movements: Row[];
  staff: Row[];
  salespeople: Row[];
  messages: Row[];
  campaigns: Row[];
  history: Row[];
}
export const money = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    n / 100,
  );
export async function api(url: string, body?: unknown) {
  const res = await fetch(
    "/api/" + url,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data: any = await res.json();
  if (!res.ok)
    throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}
const db = new Promise<IDBDatabase>((ok, bad) => {
  const req = indexedDB.open("stich-retail", 1);
  req.onupgradeneeded = () => req.result.createObjectStore("retail");
  req.onsuccess = () => ok(req.result);
  req.onerror = () => bad(req.error);
});
export async function store(key: string, value?: unknown): Promise<any> {
  const database = await db;
  return new Promise((ok, bad) => {
    const tx = database.transaction(
      "retail",
      value === undefined ? "readonly" : "readwrite",
    );
    const obj = tx.objectStore("retail");
    const r =
      value === undefined
        ? obj.get(key)
        : value === null
          ? obj.delete(key)
          : obj.put(value, key);
    tx.oncomplete = () => ok(r.result);
    tx.onerror = () => bad(tx.error);
  });
}
export const scope = (s: State) => [s.user.t, s.user.id, s.branch].join("/");
export function useTask() {
  const [busy, set] = useState(false),
    [error, err] = useState("");
  return {
    busy,
    error,
    run: async (fn: () => Promise<void>) => {
      set(true);
      err("");
      try {
        await fn();
      } catch (e: any) {
        err(e.message);
      } finally {
        set(false);
      }
    },
  };
}
export function csv(name: string, data: Row[]) {
  if (!data.length) return;
  const keys = Object.keys(data[0]),
    esc = (v: unknown) =>
      '"' +
      String(v ?? "")
        .replace(/^[=+@-]/, "'$&")
        .replaceAll('"', '""') +
      '"';
  const href = URL.createObjectURL(
    new Blob(
      [
        [keys, ...data.map((r) => keys.map((k) => r[k]))]
          .map((row) => row.map(esc).join(","))
          .join("\r\n"),
      ],
      { type: "text/csv" },
    ),
  );
  const a = document.createElement("a");
  a.href = href;
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
// Serialize queue updates across tabs using a single IndexedDB read/write transaction.
export async function queueUpdate(
  key: string,
  update: (items: Row[]) => Row[],
  clearDraft = false,
): Promise<Row[]> {
  const database = await db;
  return new Promise((ok, bad) => {
    const tx = database.transaction("retail", "readwrite"),
      obj = tx.objectStore("retail"),
      r = obj.get(key);
    let next: Row[] = [];
    r.onsuccess = () => {
      next = update(r.result ?? []);
      obj.put(next, key);
      if (clearDraft) obj.delete(key.replace(/queue$/, "draft"));
    };
    tx.oncomplete = () => ok(next);
    tx.onerror = () => bad(tx.error);
  });
}

export async function deviceKeys(prefix: string) {
  const database = await db;
  return new Promise<string[]>((ok, bad) => {
    const req = database
      .transaction("retail")
      .objectStore("retail")
      .getAllKeys();
    req.onsuccess = () =>
      ok(req.result.map(String).filter((k) => k.startsWith(prefix)));
    req.onerror = () => bad(req.error);
  });
}
export async function clearDeviceUser(prefix: string) {
  const keys = await deviceKeys(prefix);
  for (const key of keys) await store(key, null);
}
