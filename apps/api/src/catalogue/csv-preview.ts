import {createHash} from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import type { Database } from '../database/connection.js';
import { AccessDeniedError } from '../database/tenant-context.js';
import { withCatalogueContext } from './routes.js';
import { scopeInput, productFields, variantInput } from './validation.js';

export const catalogueCsvInput = z.strictObject({csv:z.string().min(1).max(32_000)});
export const catalogueCsvApplyInput = catalogueCsvInput.extend({batchId:z.uuid(),reviewKey:z.string().regex(/^[a-f0-9]{64}$/)});
const columns = ['style_code','product_name','sku','size','colour','cost_price','selling_price','mrp','barcode'];
type Issue = { line:number; message:string };
type Row = { line:number; styleCode:string; name:string; sku:string; size:string; colour:string; barcode:string;
  costPrice:string; sellingPrice:string; mrp:string };
type Conflicts = { styles:string[]; skus:string[]; barcodes:string[] };
const emptyResult = (message:string)=>({ rows: [] as Row[], issues:[{line:1,message}] });
const styleSchema = productFields.pick({ styleCode:true, name:true });
const linePattern = /(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))/gy;

function parseLine(line:string): string[] | null {
  const cells:string[]=[];
  linePattern.lastIndex=0;
  while (true) {
    const match=linePattern.exec(line);
    if (!match) return null;
    cells.push((match[1]?.replaceAll('""','"')??match[2]??'').trim());
    if(linePattern.lastIndex===line.length)return cells;
    // A quote may only end a field and must be followed by a comma.
    if(line[linePattern.lastIndex]!==',' || cells.length>=columns.length)return null;
  }
}

export function parseCatalogueCsv(csv:string) {
  const lines=csv.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
  const header=parseLine(lines[0]??'');
  if(!header || header.map(x=>x.toLowerCase()).join(',')!==columns.join(','))return emptyResult('Use the catalogue template header.');
  if(lines.length<2 || lines.length>101)return emptyResult('Include 1 to 100 variant rows.');
  const rows:Row[]=[],issues:Issue[]=[],skus=new Set<string>(),barcodes=new Set<string>(),variants=new Set<string>();
  const styles=new Map<string,{name:string; count:number}>();
  for(const [idx,line] of lines.slice(1).entries()){
    const cells=parseLine(line), number=idx+2;
    if(cells?.length!==columns.length){issues.push({line:number,message:'Use nine columns and quote values that contain commas.'});continue;}
    const [styleCode,name,sku,size,colour,costPrice,sellingPrice,mrp,barcode]=cells as [string,string,string,string,string,string,string,string,string];
    const style=styleSchema.safeParse({styleCode,name});
    const variant=variantInput.safeParse({id:null,version:null,active:true,sku,size,colour,costPrice,sellingPrice,mrp,barcodes:barcode?[barcode]:[]});
    if(!style.success || !variant.success){issues.push({line:number,message:'Check style, SKU, size, colour, decimal prices and barcode. Selling price must not exceed MRP.'});continue;}
    const {styleCode:code,name:title}=style.data,{sku:key,size:sz,colour:col}=variant.data;
    const combination=JSON.stringify([code,sz,col]), prior=styles.get(code);
    if(prior&&prior.name!==title){issues.push({line:number,message:'Use the same product name for each row of this style.'});continue;}
    if((prior?.count??0)>=50){issues.push({line:number,message:'One style can have at most 50 variants in this template.'});continue;}
    if(skus.has(key)||variants.has(combination)||(barcode&&barcodes.has(barcode))){
      issues.push({line:number,message:'Duplicate SKU, barcode, or size/colour for this style.'});continue;
    }
    styles.set(code,{name:title,count:(prior?.count??0)+1});skus.add(key);variants.add(combination);
    if(barcode)barcodes.add(barcode);
    rows.push({line:number,styleCode:code,name:title,sku:key,size:sz,colour:col,barcode,costPrice,sellingPrice,mrp});
  }
  return {rows,issues};
}

function productsFrom(rows:Row[]){
  const products=new Map<string,{styleCode:string;name:string;variants:object[]}>();
  for(const row of rows){
    let product=products.get(row.styleCode);
    if(!product){product={styleCode:row.styleCode,name:row.name,variants:[]};products.set(row.styleCode,product);}
    const {sku,size,colour,costPrice,sellingPrice,mrp,barcode}=row;
    product.variants.push({sku,size,colour,costPrice,sellingPrice,mrp,barcodes:barcode?[barcode]:[]});
  }
  return [...products.values()];
}
function reviewFingerprint(tenant:string,scope:z.infer<typeof scopeInput>,products:ReturnType<typeof productsFrom>){
  return createHash('sha256').update(JSON.stringify([tenant.toLowerCase(),scope.shopId.toLowerCase(),scope.branchId?.toLowerCase()??null,products])).digest('hex');
}

export function catalogueCsvRoute(server:FastifyInstance,db:Kysely<Database>,session:(request:FastifyRequest)=>string) {
  server.post('/api/v1/auth/catalogue/:tenant/csv-preview',{bodyLimit:80_000},async(request,reply)=>{
    const t=z.uuid().safeParse((request.params as {tenant:unknown}).tenant);
    const s=scopeInput.safeParse(request.query),b=catalogueCsvInput.safeParse(request.body);
    if(!t.success||!s.success||!b.success)return reply.code(400).send({message:'Select a shop and a catalogue CSV of up to 32 KB.'});
    const {rows,issues}=parseCatalogueCsv(b.data.csv);
    try{
      return await withCatalogueContext(db,session(request),t.data,s.data,async trx=>{
        const check=(await sql<{data:Conflicts}>`select auth.catalogue_csv_conflicts(${t.data}::uuid,
          ${[...new Set(rows.map(r=>r.styleCode))]}::text[],${rows.map(r=>r.sku)}::text[],
          ${rows.flatMap(r=>r.barcode?[r.barcode]:[])}::text[]) as data`.execute(trx)).rows[0]!.data;
        const conflicts={styles:new Set(check.styles),skus:new Set(check.skus),barcodes:new Set(check.barcodes)};
        for(const row of rows){
          if(conflicts.styles.has(row.styleCode)||conflicts.skus.has(row.sku)||conflicts.barcodes.has(row.barcode)){
            issues.push({line:row.line,message:'The style, SKU, or barcode is already used or reserved in this business.'});
          }
        }
        return {rows,issues:issues.sort((a,b)=>a.line-b.line),saved:false,reviewKey:issues.length?null:reviewFingerprint(t.data,s.data,productsFrom(rows))};
      });
    }catch(failure){
      if(failure instanceof AccessDeniedError||(failure as {code?:string}).code==='42501'){
        return reply.code(403).send({message:'Catalogue CSV preview requires owner access.'});
      }
      return reply.code(503).send({message:'Catalogue CSV preview is unavailable.'});
    }
  });
  server.post('/api/v1/auth/catalogue/:tenant/csv-apply',{bodyLimit:80_000},async(request,reply)=>{
    const t=z.uuid().safeParse((request.params as {tenant:unknown}).tenant);
    const s=scopeInput.safeParse(request.query),b=catalogueCsvApplyInput.safeParse(request.body);
    if(!t.success||!s.success||!b.success)return reply.code(400).send({message:'Review the file before applying it.'});
    const {rows,issues}=parseCatalogueCsv(b.data.csv);
    if(issues.length)return reply.code(400).send({message:'Fix the flagged rows before applying this file.'});
    const products=productsFrom(rows);
    if(b.data.reviewKey!==reviewFingerprint(t.data,s.data,products)){
      return reply.code(409).send({message:'The file or shop changed after preview. Run the preview again.'});
    }
    try{
      return await withCatalogueContext(db,session(request),t.data,s.data,async trx=>
        (await sql<{data:unknown}>`select auth.catalogue_csv_apply(${t.data}::uuid,${b.data.batchId}::uuid,
          ${JSON.stringify(products)}::jsonb) as data`.execute(trx)).rows[0]!.data);
    }catch(failure){
      const code=(failure as {code?:string}).code;
      if(failure instanceof AccessDeniedError||code==='42501')return reply.code(403).send({message:'Catalogue import requires owner access.'});
      if(['23505','23514','40001'].includes(code??''))return reply.code(409).send({message:'One or more identifiers are already used or the batch changed. No new rows were saved; preview again.'});
      if(['22023','22P02','23502'].includes(code??''))return reply.code(400).send({message:'The file contains invalid catalogue values.'});
      return reply.code(503).send({message:'Import was not confirmed. Retry the same reviewed file to avoid duplicates.'});
    }
  });
}
