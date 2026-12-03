import {useState,type FormEvent} from 'react';
const header='style_code,product_name,sku,size,colour,cost_price,selling_price,mrp,barcode';
const example=header+'\nSUMMER-01,"Summer shirt, cotton",SHIRT-S-NAVY,S,NAVY,170.00,350.00,399.00,00012345';
type Preview={rows:{line:number;styleCode:string;name:string;sku:string;size:string;colour:string}[];
  issues:{line:number;message:string}[];message?:string;saved:false};

export function CatalogueCsvPreview({ url, csrf }: { url:string; csrf:string }) {
  const[csv,setCsv]=useState(''),[busy,setBusy]=useState(false),[preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState('');
  function change(text:string){setCsv(text);setPreview(null);setError('');}
  async function run(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy)return;
    setError('');setPreview(null);setBusy(true);
    try{
      const response=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({csv})});
      const data=await response.json() as Preview;
      if(!response.ok)throw new Error(data.message??'Could not check this CSV.');
      setPreview(data);
    }catch(failure:unknown){setError(failure instanceof Error?failure.message:'Could not check this CSV.');}
    finally{setBusy(false);}
  }
  return <details className="cat-panel" aria-label="Catalogue CSV preview">
    <summary>Preview catalogue CSV</summary>
    <p>Check up to 100 rows for new styles and variants. This preview saves nothing.</p>
    <form className="cat-stack" onSubmit={e=>void run(e)}>
      <button type="button" className="cat-secondary" disabled={busy} onClick={()=>change(example)}>Use example CSV</button>
      <label className="cat-label">Catalogue CSV<textarea value={csv} onChange={e=>change(e.target.value)} maxLength={32000} disabled={busy} rows={4} required /></label>
      <label className="cat-label">Choose a catalogue CSV file<input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>{
        const f=e.target.files?.[0];e.target.value='';if(!f)return;
        if(f.size>32000){change('');setError('Choose a CSV under 32 KB.');return;}
        setBusy(true);void f.text().then(change).catch(()=>{change('');setError('Could not read this file.');}).finally(()=>setBusy(false));
      }} /></label>
      <button className="cat-primary" disabled={busy}>Check catalogue file</button>
    </form>
    {error&&<p role="alert" className="cat-error">{error}</p>}
    {preview&&<>
      <p role="status">{preview.issues.length?'Review the flagged rows.':'No issues found.'} Nothing was saved.</p>
      {preview.issues.length>0&&<ul aria-label="Catalogue CSV errors">{preview.issues.map((issue,index)=><li key={index}>Row {issue.line}: {issue.message}</li>)}</ul>}
      {preview.rows.length>0&&<ul aria-label="Parsed catalogue rows">{preview.rows.map(row=><li key={row.line}>{row.sku}: {row.name} ({row.size}, {row.colour})</li>)}</ul>}
    </>}
  </details>;
}
