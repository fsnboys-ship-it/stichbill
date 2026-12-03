import {useState,type FormEvent} from 'react';
const header='style_code,product_name,sku,size,colour,cost_price,selling_price,mrp,barcode';
const example=header+'\nSUMMER-01,"Summer shirt, cotton",SHIRT-S-NAVY,S,NAVY,170.00,350.00,399.00,00012345';
type Preview={rows:{line:number;styleCode:string;name:string;sku:string;size:string;colour:string}[];
  issues:{line:number;message:string}[];message?:string;saved:false;reviewKey:string|null};
type Saved={saved:true;styles:number;variants:number;replayed:boolean};

export function CatalogueCsvPreview({ url, applyUrl, csrf, onApplied }: { url:string; applyUrl:string; csrf:string; onApplied:()=>void }) {
  const[csv,setCsv]=useState(''),[busy,setBusy]=useState(false),[preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState('');
  const[batchId,setBatchId]=useState(''),[saved,setSaved]=useState<Saved|null>(null),[uncertain,setUncertain]=useState(false);
  function change(text:string){setCsv(text);setPreview(null);setError('');setBatchId('');setSaved(null);setUncertain(false);}
  async function run(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy||uncertain)return;
    setError('');setPreview(null);setSaved(null);setBusy(true);
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({csv})});
      const data=await response.json() as Preview;
      if(!response.ok)throw new Error(data.message??'Could not check this CSV.');
      setPreview(data);setBatchId(crypto.randomUUID());
    }catch(failure:unknown){setError(failure instanceof Error?failure.message:'Could not check this CSV.');}
    finally{setBusy(false);}
  }
  async function apply(){
    if(busy||!preview?.reviewKey||preview.issues.length||!batchId)return;
    setBusy(true);setError('');
    try{
      const response=await fetch(applyUrl,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},
        body:JSON.stringify({csv,batchId,reviewKey:preview.reviewKey})});
      if(response.status>=500)throw new Error('Unconfirmed catalogue import');
      if(!response.ok){
        const failure=await response.json() as {message?:string};
        setUncertain(false);setPreview(null);setError(failure.message??'Nothing was imported. Preview again.');
        return;
      }
      const result=await response.json() as Saved;
      setSaved(result);setUncertain(false);setPreview(null);onApplied();
    }catch{
      setUncertain(true);setError('The save wasn’t confirmed. Retry the same reviewed file to avoid duplicates.');
    }finally{setBusy(false);}
  }
  return <details className="cat-panel" aria-label="Catalogue CSV preview">
    <summary>Preview catalogue CSV</summary>
    <p>Check up to 100 rows for new styles and variants. Previewing saves nothing; choose Create after reviewing the rows.</p>
    <form className="cat-stack" onSubmit={e=>void run(e)}>
      <button type="button" className="cat-secondary" disabled={busy||uncertain} onClick={()=>change(example)}>Use example CSV</button>
      <label className="cat-label">Catalogue CSV<textarea value={csv} onChange={e=>change(e.target.value)} maxLength={32000} disabled={busy||uncertain} rows={4} required /></label>
      <label className="cat-label">Choose a catalogue CSV file<input type="file" accept=".csv,text/csv" disabled={busy||uncertain} onChange={e=>{
        const f=e.target.files?.[0];e.target.value='';if(!f)return;
        if(f.size>32000){change('');setError('Choose a CSV under 32 KB.');return;}
        setBusy(true);void f.text().then(change).catch(()=>{change('');setError('Could not read this file.');}).finally(()=>setBusy(false));
      }} /></label>
      <button className="cat-primary" disabled={busy||uncertain}>Check catalogue file</button>
    </form>
    {error&&<p role="alert" className="cat-error">{error}</p>}
    {saved&&<p role="status">Created {saved.styles} {saved.styles===1?'style':'styles'} and {saved.variants} {saved.variants===1?'variant':'variants'}.</p>}
    {preview&&<>
      <p role="status">{preview.issues.length?'Review the flagged rows.':'No issues found.'} Nothing was saved.</p>
      {preview.issues.length>0&&<ul aria-label="Catalogue CSV errors">{preview.issues.map((issue,index)=><li key={index}>Row {issue.line}: {issue.message}</li>)}</ul>}
      {preview.rows.length>0&&<ul aria-label="Parsed catalogue rows">{preview.rows.map(row=><li key={row.line}>{row.sku}: {row.name} ({row.size}, {row.colour})</li>)}</ul>}
      {preview.reviewKey&&preview.issues.length===0&&<button type="button" className="cat-primary" disabled={busy}
        onClick={()=>void apply()}>{uncertain?'Retry same import':'Create styles and variants'}</button>}
    </>}
  </details>;
}
