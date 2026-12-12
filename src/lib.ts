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
const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
});
export const money = (n: number) => rupees.format(n / 100);
const shopPath =
  typeof location === "undefined"
    ? null
    : location.pathname.match(/^\/shop\/([^/]+)\/?$/);
export const siteSlug =
  shopPath?.[1] ??
  (typeof location !== "undefined" &&
  location.hostname.endsWith(".stichbill.com")
    ? location.hostname.split(".")[0]
    : "");
export const apiRoot = shopPath
  ? "/api/sites/" + encodeURIComponent(shopPath[1]) + "/"
  : "/api/";
export const scopeKeyName = siteSlug
  ? "stich-scope:" + siteSlug
  : "stich-scope";
export async function api(url: string, body?: unknown) {
  const res = await fetch(
    apiRoot + url,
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
async function raw(key: string, value?: unknown): Promise<any> {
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
const userPrefix = (key: string) => key.split("/").slice(0, 2).join("/") + "/";
const encode = (s: string) => new TextEncoder().encode(s);
async function cipherKey(key: string): Promise<CryptoKey> {
  const slot = userPrefix(key) + "device-key";
  const existing = await raw(slot);
  if (existing) return existing;
  const generated = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  await raw(slot, generated);
  return generated;
}
async function seal(key: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encode(key) },
    await cipherKey(key),
    encode(JSON.stringify(value)),
  );
  return { encrypted: 1, iv, bytes };
}
async function readDevice(key: string) {
  const value = await raw(key);
  if (value === undefined) return undefined;
  if (value.encrypted !== 1) {
    // Upgrade prior local drafts without discarding pending sales.
    await raw(key, await seal(key, value));
    return value;
  }
  const bytes = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: value.iv, additionalData: encode(key) },
    await cipherKey(key),
    value.bytes,
  );
  return JSON.parse(new TextDecoder().decode(bytes));
}
export function store(key: string, value?: unknown): Promise<any> {
  return navigator.locks.request(userPrefix(key), async () => {
    if (value === undefined) return readDevice(key);
    if (value === null) return raw(key, null);
    return raw(key, await seal(key, value));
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
// Web Locks serialize encryption and read/modify/write across tabs. Queue and cart commit together.
export async function queueUpdate(
  key: string,
  update: (items: Row[]) => Row[],
  clearDraft = false,
): Promise<Row[]> {
  return await navigator.locks.request(userPrefix(key), async () => {
    const next = update((await readDevice(key)) ?? []);
    const encrypted = await seal(key, next),
      database = await db;
    await new Promise<void>((ok, bad) => {
      const tx = database.transaction("retail", "readwrite"),
        obj = tx.objectStore("retail");
      obj.put(encrypted, key);
      if (clearDraft) obj.delete(key.replace(/queue$/, "draft"));
      tx.oncomplete = () => ok();
      tx.onabort = () => bad(tx.error);
    });
    return next;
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
  await navigator.locks.request(prefix, async () => {
    const database = await db;
    await new Promise<void>((ok, bad) => {
      const tx = database.transaction("retail", "readwrite");
      tx.objectStore("retail").delete(
        IDBKeyRange.bound(prefix, prefix + "\uffff"),
      );
      tx.oncomplete = () => ok();
      tx.onabort = () => bad(tx.error);
    });
  });
  for (const slot of Object.keys(sessionStorage)) {
    if (
      slot.startsWith("exchange/" + prefix.split("/")[1] + "/") ||
      slot.startsWith("wallet-adjust/" + prefix.split("/")[1] + "/")
    )
      sessionStorage.removeItem(slot);
  }
}
