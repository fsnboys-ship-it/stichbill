import { useEffect, useState, type FormEvent } from 'react';

type Kind = 'opening' | 'adjustment' | 'count';
type StockRecord = { kind: Kind; reason: string; quantity: number; delta: number; version: number; at: string };
type Snapshot = { quantity: number; version: number; canEdit: boolean; reorderLevel: number | null; reorderVersion: number; lowStock: boolean; history: StockRecord[] };
type Command = { requestId: string; kind: Kind; amount: number; expectedVersion: number; reason: string };
const max = 2_147_483_647;
const names: Record<Kind, string> = { opening: 'Opening stock', adjustment: 'Adjustment', count: 'Physical count' };

export function StockPanel({ url, csrf, sku }: { url: string; csrf: string; sku: string }) {
  const [data, setData] = useState<Snapshot | null>(null), [error, setError] = useState('');
  const [kind, setKind] = useState<Kind | ''>(''), [quantity, setQuantity] = useState(''), [reason, setReason] = useState('');
  const [pending, setPending] = useState<Command | null>(null), [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0), [loading, setLoading] = useState(true), [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Stock is unavailable for this branch.');
      const snapshot = await response.json() as Snapshot;
      if (!controller.signal.aborted) { setData(snapshot); setLoading(false); }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) {
        setData(null); setError(failure instanceof Error ? failure.message : 'Could not load stock.'); setLoading(false);
      }
    });
    return () => controller.abort();
  }, [url, revision]);

  function reload() { setLoading(true); setError(''); setRevision(n => n + 1); }

  async function send(command: Command) {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(url, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(command) });
      if (response.status >= 500) throw new Error('Uncertain save');
      if (!response.ok) {
        const value = await response.json() as { message?: string };
        setPending(null); setError(value.message ?? 'Could not save stock.');
        return;
      }
      setPending(null); setKind(''); setQuantity(''); setReason(''); setNotice('Stock saved.'); reload();
    } catch {
      setPending(command); setError('The save wasn’t confirmed. Retry the same request to avoid a duplicate.');
    } finally { setBusy(false); }
  }

  async function saveReorder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data?.canEdit || busy || loading || pending) return;
    const form = new FormData(event.currentTarget);
    const raw = String(form.get('reorder-level') ?? '').trim(), value = raw === '' ? null : Number(raw);
    if (value !== null && (!/^[0-9]+$/.test(raw) || !Number.isInteger(value) || value > max)) {
      setError('Enter a whole number from zero, or leave it blank to clear the level.'); return;
    }
    const endpoint = new URL(url, window.location.origin);
    endpoint.pathname += '/reorder-level';
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(endpoint, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ level: value, expectedVersion: data.reorderVersion }) });
      if (!response.ok) {
        const result = await response.json() as { message?: string };
        throw new Error(result.message ?? 'Reorder level wasn’t saved.');
      }
      setData(await response.json() as Snapshot);
      setNotice('Reorder level saved.');
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : 'Could not save reorder level.');
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data?.canEdit || !kind || busy || loading || pending) return;
    const amount = Number(quantity);
    if (!/^-?[0-9]+$/.test(quantity) || !Number.isInteger(amount) || Math.abs(amount) > max ||
      (kind === 'opening' && amount <= 0) || (kind === 'count' && amount < 0) || (kind === 'adjustment' && amount === 0) || !reason.trim()) {
      setError('Enter a valid whole number of garments and a reason.'); return;
    }
    void send({ requestId: crypto.randomUUID(), expectedVersion: data.version, kind, amount, reason: reason.trim() });
  }

  return <section aria-label={`Stock for ${sku}`} className="cat-panel cat-stack" aria-busy={busy || loading}>
    <h4>Branch stock</h4>
    {loading && <p role="status">Loading stock…</p>}
    {error && <p className="cat-error" role="alert">{error}</p>}
    {notice && <p className="cat-success" role="status">{notice}</p>}
    {pending ? <button className="cat-secondary" type="button" disabled={busy} onClick={() => void send(pending)}>Retry same save</button>
      : <button className="cat-secondary" type="button" disabled={busy || loading} onClick={reload}>Reload stock</button>}
    {data && !loading && <>
      <p>On hand: <strong>{data.quantity}</strong></p>
      {data.lowStock && <p className="cat-error" role="status">Low stock</p>}
      {data.reorderLevel !== null && data.version === 0 && <p>Low-stock status starts after the first stock record.</p>}
    </>}
    {data?.canEdit && !pending && <form aria-label="Reorder level settings" onSubmit={event => void saveReorder(event)}
      key={data.reorderVersion} className="cat-stack">
      <fieldset disabled={busy || loading} className="cat-stack">
        <legend>Low-stock warning</legend>
        <label className="cat-label">Reorder level<input name="reorder-level" inputMode="numeric" maxLength={10}
          defaultValue={data.reorderLevel ?? ''} /></label>
        <small>Show Low stock at or below this quantity. Leave blank to turn it off.</small>
        <button className="cat-secondary">Save reorder level</button>
      </fieldset>
    </form>}
    {data?.canEdit && !pending && <form className="cat-stack" onSubmit={submit}>
      <fieldset className="cat-stack" disabled={busy || loading}>
        <legend>Record stock</legend>
        <label className="cat-label">Stock operation
          <select required value={kind} onChange={e => setKind(e.target.value as Kind | '')}>
            <option value="">Choose operation</option>
            {data.version === 0 && <option value="opening">Opening stock</option>}
            <option value="adjustment">Adjustment</option>
            <option value="count">Physical count</option>
          </select>
        </label>
        {kind && <>
          <label className="cat-label">{kind === 'adjustment' ? 'Change in quantity' : 'Quantity'}
            <input required value={quantity} maxLength={11} inputMode={kind === 'adjustment' ? 'text' : 'numeric'} onChange={e => setQuantity(e.target.value)} />
          </label>
          {kind === 'adjustment' && <small>Use a minus sign to deduct stock.</small>}
          <label className="cat-label">Reason<input required value={reason} maxLength={240} onChange={e => setReason(e.target.value)} /></label>
          <button className="cat-primary">Save stock</button>
        </>}
      </fieldset>
    </form>}
    {data?.canEdit && data.history.length > 0 && <details><summary>Recent stock activity</summary>
      <ul>{data.history.map(entry => <li key={entry.version}>{names[entry.kind]}: {entry.delta > 0 ? '+' : ''}{entry.delta} to {entry.quantity}. {entry.reason}</li>)}</ul>
    </details>}
  </section>;
}
