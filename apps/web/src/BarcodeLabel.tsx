import JsBarcode from 'jsbarcode';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {Variant} from './catalogue-model';

export function BarcodeLabel({variant,product,onClose}:{variant:Variant;product:string;onClose:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null), svg=useRef<SVGSVGElement>(null);
  const[barcode,setBarcode]=useState(variant.barcodes[0]??''),[error,setError]=useState('');
  useEffect(()=>{
    const target=dialog.current;if(!target)return;
    target.showModal();
    return()=>{target.close();};
  },[]);
  useEffect(()=>{
    if(!svg.current||!barcode)return;
    try{
      JsBarcode(svg.current,barcode,{format:'CODE128',width:2,height:60,margin:20,displayValue:false});
      svg.current.removeAttribute('data-render-error');
    }catch{
      svg.current.replaceChildren();
      svg.current.setAttribute('data-render-error','true');
    }
  },[barcode]);
  return createPortal(<dialog ref={dialog} aria-label="Variant barcode label" className="barcode-dialog"
    onCancel={event=>{event.preventDefault();onClose();}}>
    <div className="cat-stack">
      <h3>Barcode label</h3>
      <div className="barcode-controls cat-stack">
        <label className="cat-label">Barcode to print
          <select value={barcode} onChange={e=>{setBarcode(e.target.value);setError('');}}>
            {variant.barcodes.map(alias=><option key={alias}>{alias}</option>)}
          </select>
        </label>
        {error&&<p role="alert" className="cat-error">{error}</p>}
        <p>Use a label size that fits the preview. Check alignment and scan a test print before printing a batch.</p>
      </div>
      <div className="barcode-preview">
        <div className="barcode-print-label">
          <strong>{product}</strong>
          <p>{variant.sku} · {variant.size} · {variant.colour}</p>
          <svg ref={svg} role="img" aria-label={`Barcode ${barcode}`} />
          <p className="barcode-value">{barcode}</p>
        </div>
      </div>
      <div className="barcode-controls cat-actions">
        <button type="button" className="cat-primary" onClick={()=>{
          if(!svg.current?.querySelector('rect')||svg.current.hasAttribute('data-render-error')){
            setError('This barcode could not be rendered.');return;
          }
          window.print();
        }}>Print label</button>
        <button type="button" className="cat-secondary" onClick={onClose}>Close label</button>
      </div>
    </div>
  </dialog>,document.body);
}
