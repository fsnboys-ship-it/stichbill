// Keep lookup independent of WhatsApp consent. Local 10-digit numbers are Indian.
export function phoneIdentity(raw: string): string | null {
  const compact = raw.trim().replace(/[\s()-]/g, "");
  if (!/^\+?\d{7,15}$/.test(compact)) return null;
  return /^\d{10}$/.test(compact) ? "91" + compact : compact.replace(/^\+/, "");
}
export function phoneSpellings(identity: string): [string, string, string] {
  const local = /^91\d{10}$/.test(identity) ? identity.slice(2) : null;
  return [
    "+" + identity,
    identity.length === 10 ? "+" + identity : identity,
    local ?? "+" + identity,
  ];
}
