import { useState, type FormEvent } from 'react';

type Result = { applied: boolean; rows: {line:number;sku:string;quantity:number}[];
  issues: {line:number;message:string}[]; reviewKey?:string | null; message?:string };

export function OpeningStockImport({ url, csrf }: { url:string; csrf:string }) {
  const [csv,setCsv]=useState(''), [result,setResult]=useState<Result|null>(null), [batch,setBatch]=useState('');
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  function change(value:string) { setCsv(value);setResult(null);setBatch('');setError(''); }
  async function run(mode:'preview'|'apply',event?:FormEvent) {
    event?.preventDefault();
    if(busy || (mode==='apply'&&(!result?.reviewKey||result.issues.length)))return;
    const id=mode==='preview'?crypto.randomUUID():batch;
    setBusy(true);setError('');
    if(mode==='preview')setResult(null);
    try {
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},
        body:JSON.stringify({csv,mode,batchId:id,...(mode==='apply'?{reviewKey:result?.reviewKey}:{})})});
      const data=await response.json() as Result;
      if(!response.ok)throw new Error(data.message??'Stock import unavailable.');
      setResult(data);setBatch(id);
    }catch(failure:unknown){
      setError(failure instanceof Error?failure.message:'Stock import wasn’t confirmed. Retry the same file.');
    }finally{setBusy(false);}
  }
  return <details className="cat-panel" aria-label="Opening stock import">
    <summary>Import opening stock</summary>
    <form className="cat-stack" onSubmit={e=>void run('preview',e)}>
      <p>Use <code>sku,quantity</code> for up to 100 existing SKUs. Previewing does not change stock.</p>
      <label className="cat-label">Opening stock CSV
        <textarea required rows={4} maxLength={12000} disabled={busy} value={csv} onChange={e=>change(e.target.value)}
          placeholder={'sku,quantity\nSHIRT-S-BLACK,12'} />
      </label>
      <label className="cat-label">Or select a CSV file<input type="file" accept=".csv,text/csv" disabled={busy}
        onChange={e=>{
          const file=e.target.files?.[0];e.target.value='';
          if(!file)return;
          if(file.size>12000){change('');setError('Choose a CSV up to 12 KB.');return;}
          setBusy(true);
          void file.text().then(change).catch(()=>{change('');setError('Cannot read that CSV.');}).finally(()=>setBusy(false));
        }} /></label>
      <button className="cat-secondary" disabled={busy}>Preview rows</button>
    </form>
    {error&&<p className="cat-error" role="alert">{error}</p>}
    {result?.applied&&<p role="status">Imported {result.rows.length} opening stock rows.</p>}
    {result&&!result.applied&&<>
      {result.issues.length>0
        ? <ul aria-label="Import errors">{result.issues.map((issue,index)=><li key={index}>Row {issue.line}: {issue.message}</li>)}</ul>
        : <><p role="status">{result.rows.length} opening stock rows ready.</p>
          <ul aria-label="Previewed stock rows">{result.rows.map(row=><li key={row.line}>{row.sku}: {row.quantity}</li>)}</ul>
          <button className="cat-primary" type="button" disabled={busy} onClick={()=>void run('apply')}>Apply opening stock</button></>}
    </>}
  </details>;
}
