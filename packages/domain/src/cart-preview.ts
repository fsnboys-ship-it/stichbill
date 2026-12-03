/** Exact catalogue-price arithmetic for a non-posting POS cart. */
export type CartPreviewLine = Readonly<{
  variantId: string;
  quantity: number;
  unitPrice: string;
}>;
type CartPreviewError = 'too_many_lines' | 'invalid_variant' | 'duplicate_variant' | 'invalid_quantity' | 'invalid_price';
type LineTotal = Readonly<{ variantId: string; quantity: number; unitPrice: string; subtotal: string }>;
export type CartPreview = Readonly<{
  ok: true; lines: readonly LineTotal[]; units: number; catalogueSubtotal: string;
}> | Readonly<{ ok: false; code: CartPreviewError; index?: number }>;

const maxLines=100;
const maxPieces=2_147_483_647;
const scale=1_000_000n;
const price=/^[0-9]{1,14}(\.[0-9]{1,6})?$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function convert(decimal:string):bigint{
  const [whole,fraction='']=decimal.split('.');
  return BigInt(whole!)*scale+BigInt(fraction.padEnd(6,'0'));
}
function format(value:bigint):string{
  return (value/scale).toString()+'.'+(value%scale).toString().padStart(6,'0');
}

/**
 * Totals catalogue prices without rounding or applying tax, discounts, or payments.
 * Supply current prices from the catalogue, not values claimed by the browser.
 * This does not reserve stock or produce an invoice.
 */
export function previewCart(input:readonly CartPreviewLine[]):CartPreview{
  if(input.length>maxLines)return {ok:false,code:'too_many_lines'};
  const seen=new Set<string>();
  const lines:LineTotal[]=[];
  let total=0n,units=0;
  for(const [index,line] of input.entries()){
    if(!uuid.test(line.variantId))return {ok:false,code:'invalid_variant',index};
    const variantId=line.variantId.toLowerCase();
    if(seen.has(variantId))return {ok:false,code:'duplicate_variant',index};
    if(!Number.isInteger(line.quantity)||line.quantity<1||line.quantity>maxPieces)return {ok:false,code:'invalid_quantity',index};
    if(typeof line.unitPrice!=='string'||!price.test(line.unitPrice))return {ok:false,code:'invalid_price',index};
    const unitPrice=convert(line.unitPrice), subtotal=unitPrice*BigInt(line.quantity);
    seen.add(variantId);total+=subtotal;units+=line.quantity;
    lines.push({variantId,quantity:line.quantity,unitPrice:format(unitPrice),subtotal:format(subtotal)});
  }
  return {ok:true,lines,units,catalogueSubtotal:format(total)};
}
