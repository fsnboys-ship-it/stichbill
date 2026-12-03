import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { sql, type Kysely, type Transaction } from 'kysely';
import { z } from 'zod';
import { withCatalogueContext } from '../catalogue/routes.js';
import type { Database } from '../database/connection.js';
import { AccessDeniedError } from '../database/tenant-context.js';
import { stockScope } from './routes.js';

export const openingImport = z.strictObject({ csv: z.string().min(1).max(12_000), mode: z.enum(['preview','apply']), batchId: z.uuid(), reviewKey: z.string().regex(/^[a-f0-9]{64}$/).optional() });
const limit = 100;
type Row = { line: number; sku: string; quantity: number };
type Issue = { line: number; message: string };
type Parsed = { rows: Row[]; issues: Issue[] };
type Match = { sku: string; product_id: string; variant_id: string };

export function parseOpeningCsv(csv: string): Parsed {
  const lines = csv.replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
  if (!/^\s*(?:sku|"sku")\s*,\s*(?:quantity|"quantity")\s*$/i.test(lines[0] ?? '')) {
    return { rows: [], issues: [{line: 1, message: 'Use the header sku,quantity.'}] };
  }
  if (lines.length < 2 || lines.length > limit+1) {
    return { rows: [], issues: [{line: 1, message: 'Include 1 to 100 SKU rows.'}] };
  }
  const rows: Row[] = [], issues: Issue[] = [], seen = new Set<string>();
  for (const [index, line] of lines.slice(1).entries()) {
    const cells = line.split(',').map(cell => cell.trim().replace(/^"([^"]*)"$/, '$1'));
    const sku = (cells[0] ?? '').toUpperCase(), raw = cells[1] ?? '', quantity = Number(raw);
    if (cells.length !== 2 || !/^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(sku) ||
        !/^[0-9]{1,10}$/.test(raw) || quantity < 1 || quantity > 2_147_483_647) {
      issues.push({line: index+2, message: 'Use an exact SKU and a positive whole quantity.'});continue;
    }
    if (seen.has(sku)) { issues.push({line:index+2,message:'Duplicate SKU in this file.'});continue; }
    rows.push({line:index+2,sku,quantity});seen.add(sku);
  }
  return {rows,issues};
}

function rowRequestId(batch: string, index: number) {
  if (index===0) return batch;
  const h=createHash('sha256').update('stichbill-opening-stock\0'+batch.toLowerCase()+'\0'+index).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;
}

async function resolveRows(trx: Transaction<Database>, tenant: string, rows: Row[]) {
  if (!rows.length) return new Map<string,Match>();
  const result=await sql<Match>`select v.sku,p.id as product_id,v.id as variant_id
    from public.product_variants v join public.products p on (p.tenant_id,p.id)=(v.tenant_id,v.product_id)
    where v.tenant_id=${tenant}::uuid and v.active and p.active and v.sku=any(${rows.map(row=>row.sku)}::text[])`.execute(trx);
  return new Map(result.rows.map(row=>[row.sku,row]));
}

export function openingImportRoute(server: FastifyInstance, db: Kysely<Database>, session: (request: FastifyRequest)=>string) {
  server.post('/api/v1/auth/stock/:tenant/opening-import', {bodyLimit:32_000}, async (request,reply)=>{
    const tenant=z.uuid().safeParse((request.params as {tenant:unknown}).tenant);
    const scope=stockScope.safeParse(request.query), body=openingImport.safeParse(request.body);
    if (!tenant.success||!scope.success||!body.success) return reply.code(400).send({message:'Select a branch and provide a small stock CSV.'});
    const { rows, issues }=parseOpeningCsv(body.data.csv);
    const {mode,batchId,reviewKey}=body.data;
    if(mode==='apply'&&!reviewKey)return reply.code(400).send({message:'Preview this file before importing.'});
    try {
      return await withCatalogueContext(db,session(request),tenant.data,scope.data,async trx=>{
        const owner=(await sql<{yes:boolean}>`select auth.is_owner(${tenant.data}::uuid) as yes`.execute(trx)).rows[0]?.yes;
        if(!owner) throw new AccessDeniedError();
        const variants=await resolveRows(trx,tenant.data,rows);
        for (const row of rows) {
          const v=variants.get(row.sku);
          if (!v) {issues.push({line:row.line,message:'SKU is unavailable in this shop.'});continue;}
          if(mode==='preview'){
            const current=(await sql<{version:number}>`select (auth.stock_read(${tenant.data}::uuid,${v.product_id}::uuid,
              ${v.variant_id}::uuid)->>'version')::integer as version`.execute(trx)).rows[0]?.version;
            if(current!==0) issues.push({line:row.line,message:'This branch already has a stock record for the SKU.'});
          }
        }
        const fingerprint=(matches: Map<string,Match>)=>createHash('sha256').update(JSON.stringify([
          tenant.data.toLowerCase(),scope.data.shopId.toLowerCase(),scope.data.branchId.toLowerCase(),
          ...rows.map(r=>[r.sku,r.quantity,matches.get(r.sku)?.variant_id]),
        ])).digest('hex');
        const digest=fingerprint(variants);
        if (mode==='preview'||issues.length) return { applied:false, rows, issues:issues.sort((a,b)=>a.line-b.line), reviewKey:issues.length?null:digest };
        if(reviewKey!==digest)throw Object.assign(new Error('Stock import changed'),{code:'40001'});
        // The reason binds the first request ID to every SKU, target and quantity. Changing the
        // file while retaining the batch ID cannot append rows to an existing import.
        for (const [i,row] of rows.entries()) {
          const v=variants.get(row.sku)!;
          await sql`select auth.stock_post(${tenant.data}::uuid,${v.product_id}::uuid,${v.variant_id}::uuid,
            ${rowRequestId(batchId,i)}::uuid,'opening',${row.quantity}::integer,0,${'Opening stock CSV '+digest})`.execute(trx);
          // stock_post holds the tenant lock until commit. Confirm the catalogue mapping after
          // taking it, rolling back the first row too if anything changed during preflight.
          if(i===0&&fingerprint(await resolveRows(trx,tenant.data,rows))!==digest)
            throw Object.assign(new Error('Stock import changed'),{code:'40001'});
        }
        return {applied:true,rows,issues:[]};
      });
    } catch(error) {
      const code=(error as {code?:string}).code;
      if(error instanceof AccessDeniedError||code==='42501') return reply.code(403).send({message:'Opening-stock import requires owner access to this branch.'});
      if(['40001','23505','23514','22023'].includes(code??'')) return reply.code(409).send({message:'Stock or this import has changed. No new rows were saved; preview again.'});
      return reply.code(503).send({message:'The import wasn’t confirmed. Retry the same file and batch.'});
    }
  });
}
