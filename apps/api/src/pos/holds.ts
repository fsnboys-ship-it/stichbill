import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import { withCatalogueContext } from '../catalogue/routes.js';
import type { Database } from '../database/connection.js';
import { AccessDeniedError } from '../database/tenant-context.js';
import { stockScope } from '../stock/routes.js';

const requestId=z.uuid();
const version=z.number().int().min(0).max(2_147_483_647);
const holdItems=z.array(z.strictObject({variantId:z.uuid().transform(v=>v.toLowerCase()),
  quantity:z.number().int().min(1).max(2_147_483_647)})).min(1).max(100)
  .refine(rows=>new Set(rows.map(row=>row.variantId)).size===rows.length,'Use one line per variant.');
export const holdInput=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('save'),requestId,expectedVersion:version,holdId:z.uuid().nullable(),
    label:z.string().trim().min(1).max(80),items:holdItems}),
  z.strictObject({action:z.literal('discard'),requestId,expectedVersion:version,holdId:z.uuid()}),
]);

function failure(reply:FastifyReply,error:unknown){
  const code=(error as {code?:string}).code;
  if(error instanceof AccessDeniedError||code==='42501')return reply.code(403).send({message:'That held cart is not available to this account or branch.'});
  if(code==='22023'||code==='22P02')return reply.code(400).send({message:'Check the held cart details.'});
  if(code==='40001'||code==='23505')return reply.code(409).send({message:'The held cart or catalogue changed. Reload before saving.'});
  return reply.code(503).send({message:'The held cart request wasn’t confirmed.'});
}

export function posHoldRoutes(server:FastifyInstance,db:Kysely<Database>,session:(request:FastifyRequest)=>string){
  const prefix='/api/v1/auth/pos/:tenant/held';
  const parse=(request:FastifyRequest)=>z.object({tenant:z.uuid(),id:z.uuid().optional()}).safeParse(request.params);
  for(const details of [false,true])server.get(prefix+(details?'/:id':''),async(request,reply)=>{
    const p=parse(request),scope=stockScope.safeParse(request.query);
    if(!p.success||!scope.success||(details&&!p.data.id))return reply.code(400).send({message:'Select a valid branch and held cart.'});
    const t=p.data.tenant;
    try{
      const data=await withCatalogueContext(db,session(request),t,scope.data,async trx=>
        (await sql<{data:unknown}>`select auth.pos_held_read(${t}::uuid,${p.data.id??null}::uuid) as data`.execute(trx)).rows[0]!.data);
      if(data===null)return reply.code(404).send({message:'That held cart is not available.'});
      return data;
    }catch(error){return failure(reply,error);}
  });
  server.post(prefix,async(request,reply)=>{
    const p=parse(request),scope=stockScope.safeParse(request.query),body=holdInput.safeParse(request.body);
    if(!p.success||!scope.success||!body.success)return reply.code(400).send({message:'Check the branch and held cart fields.'});
    const t=p.data.tenant,b=body.data;
    try{
      return await withCatalogueContext(db,session(request),t,scope.data,async trx=>
        (await sql<{data:unknown}>`select auth.pos_held_command(${t}::uuid,${b.requestId}::uuid,${b.holdId}::uuid,
          ${b.action},${b.expectedVersion}::integer,${b.action==='save'?b.label:null},
          ${b.action==='save'?JSON.stringify(b.items):null}::jsonb) as data`.execute(trx)).rows[0]!.data);
    }catch(error){return failure(reply,error);}
  });
}
