import {useState,type FormEvent} from 'react';
import {money} from './catalogue-model';

type Option={variantId:string;sku:string;name:string;size:string;colour:string;unitPrice:string;available:number|null};
type CartLine=Option&{draftQty:string};
type Total={ catalogueSubtotal:string; units:number; invoiceIssued:false; stockReserved:false;
  lines:(Option&{quantity:number;subtotal:string;stockStatus:'unrecorded'|'short'|'enough'})[]; };
const max=2_147_483_647;

export function PosCartPreview({tenant,shop,branch,csrf}:{tenant:string;shop:string;branch:string;csrf:string}){
  const[code,setCode]=useState(''),[opts,setOpts]=useState<Option[]>([]),[cart,setCart]=useState<CartLine[]>([]);
  const[busy,setBusy]=useState(false),[error,setError]=useState(''),[total,setTotal]=useState<Total|null>(null);
  const scope=new URLSearchParams({shopId:shop,branchId:branch}), api='/api/v1/auth/pos/'+tenant;

  function add(option:Option){
    const old=cart.find(line=>line.variantId===option.variantId), oldQty=Number(old?.draftQty??'0');
    if((!old&&cart.length>=100)||oldQty>=max){setError('This preview cart is at its limit.');return;}
    setCart(lines=>old?lines.map(line=>line.variantId===option.variantId?{
      ...option,draftQty:String(Number.isSafeInteger(oldQty)&&oldQty>0?oldQty+1:1),
    }:line):[...lines,{...option,draftQty:'1'}]);
    setTotal(null);setOpts([]);setCode('');setError('');
  }

  async function lookup(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy)return;
    setBusy(true);setError('');setOpts([]);
    const query=new URLSearchParams(scope);
    query.set('code',code.trim());
    try{
      const response=await fetch(api+'/lookup?'+query);
      const data=await response.json() as {matches:Option[];message?:string};
      if(!response.ok)throw new Error(data.message??'Item lookup unavailable.');
      if(data.matches.length===0){setError('No active variant matches that exact code in this branch.');return;}
      if(data.matches.length===1)add(data.matches[0]!);
      else setOpts(data.matches);
    }catch(failure:unknown){setError(failure instanceof Error?failure.message:'Item lookup unavailable.');}
    finally{setBusy(false);}
  }

  async function preview(){
    if(busy||!cart.length)return;
    setError('');setTotal(null);
    const lines=cart.map(line=>({variantId:line.variantId,quantity:Number(line.draftQty)}));
    if(lines.some(line=>!Number.isInteger(line.quantity)||line.quantity<1||line.quantity>max)){
      setError('Enter a positive whole quantity for each item.');return;
    }
    setBusy(true);
    try{
      const response=await fetch(api+'/preview?'+scope,{method:'POST',
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({lines})});
      const data=await response.json() as Total&{message?:string};
      if(!response.ok)throw new Error(data.message??'Cart preview unavailable.');
      setTotal(data);
    }catch(failure:unknown){setError(failure instanceof Error?failure.message:'Cart preview unavailable.');}
    finally{setBusy(false);}
  }
  return <details className="cat-panel" aria-label="Checkout preview">
    <summary>Checkout preview</summary>
    <p>Add an exact SKU or barcode. This preview does not reserve stock, calculate tax, take payment, or issue an invoice.</p>
    <form className="cat-stack" onSubmit={e=>void lookup(e)}>
      <label className="cat-label">Scan or enter SKU or barcode<input value={code} maxLength={64} required
        disabled={busy} onChange={e=>{setCode(e.target.value);setOpts([]);}} /></label>
      <button className="cat-secondary" disabled={busy}>Find item</button>
    </form>
    {opts.length>1&&<section aria-label="Matching variants">
      <p>This code matched more than one variant. Choose the exact item:</p>
      {opts.map(o=><button type="button" className="cat-secondary" disabled={busy} key={o.variantId}
        onClick={()=>add(o)}>{o.sku} · {o.name} · {o.size}/{o.colour}</button>)}
    </section>}
    {error&&<p role="alert" className="cat-error">{error}</p>}
    {cart.length>0&&<ul className="cat-stack" aria-label="Cart items">{cart.map(line=>{
      const result=total?.lines.find(item=>item.variantId===line.variantId);
      return <li key={line.variantId} className="cat-panel cat-stack">
        <strong>{line.name} · {line.sku}</strong><p>{line.size} · {line.colour}</p>
        <p>Unit price: {money(result?.unitPrice??line.unitPrice)}</p>
        <label className="cat-label">Quantity for {line.sku}<input type="number" min={1} max={max} step={1}
          disabled={busy} value={line.draftQty} onChange={e=>{
            const value=e.target.value;setTotal(null);
            setCart(items=>items.map(item=>item.variantId===line.variantId?{...item,draftQty:value}:item));
          }} /></label>
        {result&&<p>Line subtotal: {money(result.subtotal)}. {result.stockStatus==='unrecorded'?'Stock not recorded.':
          result.stockStatus==='short'?`Only ${result.available} on hand.`:`${result.available} on hand.`}</p>}
        <button type="button" className="cat-secondary" disabled={busy} onClick={()=>{
          setCart(items=>items.filter(item=>item.variantId!==line.variantId));setTotal(null);
        }}>Remove {line.sku}</button>
      </li>;
    })}</ul>}
    <button type="button" className="cat-primary" disabled={busy||!cart.length} onClick={()=>void preview()}>Preview cart total</button>
    {total&&<p role="status">Catalogue subtotal: {money(total.catalogueSubtotal)} for {total.units} {total.units===1?'item':'items'}. No invoice issued.</p>}
  </details>;
}
