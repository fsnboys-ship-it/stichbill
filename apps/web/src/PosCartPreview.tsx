import {useState,type FormEvent} from 'react';
import {money} from './catalogue-model';

type Option={variantId:string;sku:string;name:string;size:string;colour:string;unitPrice:string;available:number|null};
type CartLine=Option&{draftQty:string};
type Total={ catalogueSubtotal:string; units:number; invoiceIssued:false; stockReserved:false;
  lines:(Option&{quantity:number;subtotal:string;stockStatus:'unrecorded'|'short'|'enough'})[]; };
type HoldSummary={id:string;label:string;version:number;lineCount:number;updatedAt:string};
type HoldDetail=HoldSummary&{items:{variantId:string;quantity:number}[];variants:Option[]};
type HoldCommand={requestId:string;expectedVersion:number}&(
  {action:'save';holdId:string|null;label:string;items:{variantId:string;quantity:number}[]} |
  {action:'discard';holdId:string}
);
const max=2_147_483_647;

export function PosCartPreview({tenant,shop,branch,csrf}:{tenant:string;shop:string;branch:string;csrf:string}){
  const[code,setCode]=useState(''),[opts,setOpts]=useState<Option[]>([]),[cart,setCart]=useState<CartLine[]>([]);
  const[busy,setBusy]=useState(false),[error,setError]=useState(''),[total,setTotal]=useState<Total|null>(null);
  const scope=new URLSearchParams({shopId:shop,branchId:branch}), api='/api/v1/auth/pos/'+tenant;
  const[holds,setHolds]=useState<HoldSummary[]|null>(null),[current,setCurrent]=useState<{id:string;version:number}|null>(null);
  const[label,setLabel]=useState(''),[pending,setPending]=useState<HoldCommand|null>(null),[confirmDiscard,setConfirmDiscard]=useState(false);
  const[notice,setNotice]=useState('');

  function add(option:Option){
    const old=cart.find(line=>line.variantId===option.variantId), oldQty=Number(old?.draftQty??'0');
    if((!old&&cart.length>=100)||oldQty>=max){setError('This preview cart is at its limit.');return;}
    setCart(lines=>old?lines.map(line=>line.variantId===option.variantId?{
      ...option,draftQty:String(Number.isSafeInteger(oldQty)&&oldQty>0?oldQty+1:1),
    }:line):[...lines,{...option,draftQty:'1'}]);
    setTotal(null);setOpts([]);setCode('');setError('');
  }

  async function lookup(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy||pending)return;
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
    if(busy||pending||!cart.length)return;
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
  function clearCart(){
    setCart([]);setCurrent(null);setLabel('');setTotal(null);setOpts([]);setCode('');setError('');setNotice('');setConfirmDiscard(false);
  }

  async function fetchHolds(){
    if(busy||pending)return;
    setBusy(true);setError('');setNotice('');
    try{
      const response=await fetch(api+'/held?'+scope), data=await response.json() as {holds:HoldSummary[];message?:string};
      if(!response.ok)throw new Error(data.message??'Could not load held carts.');
      setHolds(data.holds);
    }catch(failure:unknown){setError(failure instanceof Error?failure.message:'Could not load held carts.');}
    finally{setBusy(false);}
  }

  async function recall(hold:HoldSummary){
    if(busy||pending)return;
    if(cart.length&&current?.id!==hold.id){setError('Clear this preview before resuming a different held cart.');return;}
    setBusy(true);setError('');setNotice('');
    try{
      const response=await fetch(api+'/held/'+hold.id+'?'+scope), data=await response.json() as HoldDetail&{message?:string};
      if(!response.ok)throw new Error(data.message??'Could not resume the held cart.');
      const available=new Map(data.variants.map(row=>[row.variantId,row]));
      const lines=data.items.flatMap(line=>{
        const selected=available.get(line.variantId);
        return selected?[{...selected,draftQty:String(line.quantity)}]:[];
      });
      setCart(lines);setTotal(null);setCurrent({id:data.id,version:data.version});setLabel(data.label);setOpts([]);setCode('');
      setNotice(lines.length===data.items.length?'Held cart resumed. Prices and stock will be checked again in the preview.':
        'Some items are no longer available. I left those out of the preview. The saved cart has not changed.');
    }catch(failure:unknown){setError(failure instanceof Error?failure.message:'Could not resume the held cart.');}
    finally{setBusy(false);}
  }

  async function writeHold(command:HoldCommand){
    if(busy)return;
    setBusy(true);setError('');setNotice('');setConfirmDiscard(false);
    try{
      const response=await fetch(api+'/held?'+scope,{method:'POST',
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(command)});
      if(response.status>=500)throw new Error('Unconfirmed held cart');
      if(!response.ok){
        const data=await response.json() as {message?:string};
        setPending(null);setError(data.message??'Could not change the held cart.');return;
      }
      const data=await response.json() as {id:string;version:number;status:'held'|'discarded'};
      setPending(null);setHolds(null);
      if(data.status==='discarded'){clearCart();setNotice('Held cart discarded.');}
      else {setCurrent({id:data.id,version:data.version});setNotice('Cart held. Stock was not reserved.');}
    }catch{
      setPending(command);setError('This request wasn’t confirmed. Retry it without changing the cart.');
    }finally{setBusy(false);}
  }

  function saveHold(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(busy||pending)return;
    const items=cart.map(row=>({variantId:row.variantId,quantity:Number(row.draftQty)}));
    const title=label.trim();
    if(!title||!items.length||items.some(row=>!Number.isInteger(row.quantity)||row.quantity<1||row.quantity>max)){
      setError('Use a label and valid whole quantities before holding the cart.');return;
    }
    void writeHold({requestId:crypto.randomUUID(),action:'save',
      holdId:current?.id??null,expectedVersion:current?.version??0,label:title,items});
  }

  return <details className="cat-panel" aria-label="Checkout preview">
    <summary>Checkout preview</summary>
    <p>Add an exact SKU or barcode. This preview does not reserve stock, calculate tax, take payment, or issue an invoice. You can hold a cart and return to it later.</p>
    <form className="cat-stack" onSubmit={e=>void lookup(e)}>
      <label className="cat-label">Scan or enter SKU or barcode<input value={code} maxLength={64} required
        disabled={busy||!!pending} onChange={e=>{setCode(e.target.value);setOpts([]);}} /></label>
      <button className="cat-secondary" disabled={busy||!!pending}>Find item</button>
    </form>
    {opts.length>1&&<section aria-label="Matching variants">
      <p>This code matched more than one variant. Choose the exact item:</p>
      {opts.map(o=><button type="button" className="cat-secondary" disabled={busy||!!pending} key={o.variantId}
        onClick={()=>add(o)}>{o.sku} · {o.name} · {o.size}/{o.colour}</button>)}
    </section>}
    {error&&<p role="alert" className="cat-error">{error}</p>}
    {cart.length>0&&<ul className="cat-stack" aria-label="Cart items">{cart.map(line=>{
      const result=total?.lines.find(item=>item.variantId===line.variantId);
      return <li key={line.variantId} className="cat-panel cat-stack">
        <strong>{line.name} · {line.sku}</strong><p>{line.size} · {line.colour}</p>
        <p>Unit price: {money(result?.unitPrice??line.unitPrice)}</p>
        <label className="cat-label">Quantity for {line.sku}<input type="number" min={1} max={max} step={1}
          disabled={busy||!!pending} value={line.draftQty} onChange={e=>{
            const value=e.target.value;setTotal(null);
            setCart(items=>items.map(item=>item.variantId===line.variantId?{...item,draftQty:value}:item));
          }} /></label>
        {result&&<p>Line subtotal: {money(result.subtotal)}. {result.stockStatus==='unrecorded'?'Stock not recorded.':
          result.stockStatus==='short'?`Only ${result.available} on hand.`:`${result.available} on hand.`}</p>}
        <button type="button" className="cat-secondary" disabled={busy||!!pending} onClick={()=>{
          setCart(items=>items.filter(item=>item.variantId!==line.variantId));setTotal(null);
        }}>Remove {line.sku}</button>
      </li>;
    })}</ul>}
    <button type="button" className="cat-primary" disabled={busy||!!pending||!cart.length} onClick={()=>void preview()}>Preview cart total</button>
    {total&&<p role="status">Catalogue subtotal: {money(total.catalogueSubtotal)} for {total.units} {total.units===1?'item':'items'}. No invoice issued.</p>}
    <section aria-label="Held checkout carts" className="cat-panel cat-stack">
      {notice&&<p role="status">{notice}</p>}
      {cart.length>0&&<form className="cat-stack" onSubmit={saveHold}>
        <label className="cat-label">Cart label<input value={label} maxLength={80} required
          disabled={busy||!!pending} onChange={e=>setLabel(e.target.value)} /></label>
        <small>Use a short label, not customer or payment details.</small>
        <button className="cat-primary" disabled={busy||!!pending}>{current?'Save held cart':'Hold cart'}</button>
      </form>}
      {pending&&<button type="button" className="cat-secondary" disabled={busy} onClick={()=>void writeHold(pending)}>Retry same hold request</button>}
      {(cart.length>0||current)&&<button type="button" className="cat-secondary" disabled={busy||!!pending} onClick={clearCart}>Clear current preview</button>}
      {current&&!confirmDiscard&&<button type="button" className="cat-secondary" disabled={busy||!!pending}
        onClick={()=>setConfirmDiscard(true)}>Discard held cart</button>}
      {current&&confirmDiscard&&<div className="cat-actions">
        <button type="button" className="cat-primary" disabled={busy||!!pending} onClick={()=>void writeHold({
          action:'discard',requestId:crypto.randomUUID(),holdId:current.id,expectedVersion:current.version,
        })}>Confirm discard</button>
        <button type="button" className="cat-secondary" onClick={()=>setConfirmDiscard(false)}>Keep held cart</button>
      </div>}
      <button type="button" className="cat-secondary" disabled={busy||!!pending} onClick={()=>void fetchHolds()}>Load held carts</button>
      {holds&&holds.length===0&&<p>No held carts for this branch.</p>}
      {holds&&holds.length>0&&<ul className="cat-stack">{holds.map(hold=><li key={hold.id}>
        <button className="cat-secondary" type="button" disabled={busy||!!pending}
          onClick={()=>void recall(hold)}>Resume {hold.label}</button> · {hold.lineCount} {hold.lineCount===1?'line':'lines'} · <time dateTime={hold.updatedAt}>{new Date(hold.updatedAt).toLocaleString()}</time>
      </li>)}</ul>}
    </section>
  </details>;
}
