import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import { previewCart } from '@stichbill/domain';
import { withCatalogueContext } from '../catalogue/routes.js';
import type { Database } from '../database/connection.js';
import { AccessDeniedError } from '../database/tenant-context.js';
import { stockScope } from '../stock/routes.js';

const findQuery=stockScope.extend({code:z.string().trim().regex(/^[!-~]{1,64}$/)});
export const posCartInput=z.strictObject({lines:z.array(z.strictObject({
  variantId:z.uuid().transform(value=>value.toLowerCase()),quantity:z.number().int().min(1).max(2_147_483_647),
})).max(100)}).refine(value=>new Set(value.lines.map(line=>line.variantId)).size===value.lines.length,'Use one line per variant.');

type Variant={variantId:string;sku:string;name:string;size:string;colour:string;unitPrice:string;available:number|null};

async function variants(trx:Transaction<Database>,tenant:string,code:string|null,ids:string[]|null) {
  return (await sql<{data:Variant[]}>`select auth.pos_preview_variants(${tenant}::uuid,${code}::text,${ids}::uuid[]) as data`.execute(trx)).rows[0]!.data;
}

function failure(reply:FastifyReply,error:unknown){
  const code=(error as {code?:string}).code;
  if(error instanceof AccessDeniedError||code==='42501')return reply.code(403).send({message:'This account cannot preview a cart for that branch.'});
  if(code==='22023')return reply.code(400).send({message:'Check the code and quantities.'});
  return reply.code(503).send({message:'Cart preview unavailable. Nothing was posted.'});
}

export function posRoutes(server:FastifyInstance,db:Kysely<Database>,session:(request:FastifyRequest)=>string){
  const path='/api/v1/auth/pos/:tenant';
  const tenant=(req:FastifyRequest)=>z.uuid().safeParse((req.params as {tenant:unknown}).tenant);
  server.get(path+'/lookup',async(request,reply)=>{
    const t=tenant(request),q=findQuery.safeParse(request.query);
    if(!t.success||!q.success)return reply.code(400).send({message:'Select a branch and enter an exact SKU or barcode.'});
    const {code,...scope}=q.data;
    try{
      const matches=await withCatalogueContext(db,session(request),t.data,scope,trx=>variants(trx,t.data,code,null));
      return {matches};
    }catch(error){return failure(reply,error);}
  });
  server.post(path+'/preview',async(request,reply)=>{
    const t=tenant(request),s=stockScope.safeParse(request.query),b=posCartInput.safeParse(request.body);
    if(!t.success||!s.success||!b.success)return reply.code(400).send({message:'Check the branch and keep one line per variant.'});
    try{
      return await withCatalogueContext(db,session(request),t.data,s.data,async trx=>{
        const results=await variants(trx,t.data,null,b.data.lines.map(line=>line.variantId));
        const items=new Map(results.map(v=>[v.variantId,v]));
        if(items.size!==b.data.lines.length)return reply.code(409).send({message:'A variant is no longer available. Remove it or look it up again.'});
        const total=previewCart(b.data.lines.map(line=>({...line,unitPrice:items.get(line.variantId)!.unitPrice})));
        if(!total.ok)return reply.code(400).send({message:'Check the cart lines.'});
        return {
          catalogueSubtotal:total.catalogueSubtotal,units:total.units,
          lines:total.lines.map(line=>{const item=items.get(line.variantId)!;return {...item,...line,
            stockStatus:item.available===null?'unrecorded':item.available<line.quantity?'short':'enough'};}),
          invoiceIssued:false,stockReserved:false,
        };
      });
    }catch(error){return failure(reply,error);}
  });
}
