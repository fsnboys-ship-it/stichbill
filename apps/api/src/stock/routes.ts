import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import { withCatalogueContext } from '../catalogue/routes.js';
import type { Database } from '../database/connection.js';
import { AccessDeniedError } from '../database/tenant-context.js';

const max = 2_147_483_647;
export const stockScope = z.object({ shopId: z.uuid(), branchId: z.uuid() }).strict();
const location = z.object({ tenant: z.uuid(), productId: z.uuid(), variantId: z.uuid() }).strict();
export const reorderCommand = z.strictObject({ level: z.number().int().min(0).max(max).nullable(), expectedVersion: z.number().int().min(0).max(max) });
export const stockCommand = z.strictObject({
  requestId: z.uuid(), kind: z.enum(['opening', 'adjustment', 'count']),
  amount: z.number().int().min(-max).max(max), expectedVersion: z.number().int().min(0).max(max),
  reason: z.string().trim().min(1).max(240),
}).refine(value => (value.kind === 'opening' && value.amount > 0)
  || (value.kind === 'adjustment' && value.amount !== 0)
  || (value.kind === 'count' && value.amount >= 0), 'Invalid amount for stock operation.');

function failure(reply: FastifyReply, error: unknown) {
  const code = (error as { code?: string }).code;
  if (code === '40001') return reply.code(409).send({ message: 'The stock record changed. Reload before saving.' });
  if (code === '23505') return reply.code(409).send({ message: 'This stock request was already used.' });
  if (code === '23514') return reply.code(409).send({ message: 'The result would be an invalid stock quantity.' });
  if (code === '22023') return reply.code(400).send({ message: 'Check the quantity and operation.' });
  if (code === '42501' || error instanceof AccessDeniedError) return reply.code(403).send({ message: 'Stock is unavailable for this branch or account.' });
  return reply.code(503).send({ message: 'Stock service unavailable.' });
}

export function stockRoutes(server: FastifyInstance, db: Kysely<Database>, session: (request: FastifyRequest) => string) {
  const path = '/api/v1/auth/stock/:tenant/products/:productId/variants/:variantId';
  server.get(path, async (request, reply) => {
    const params = location.safeParse(request.params), scope = stockScope.safeParse(request.query);
    if (!params.success || !scope.success) return reply.code(400).send({ message: 'Select a shop, branch and size/colour variant.' });
    const { tenant, productId, variantId } = params.data;
    try {
      return await withCatalogueContext(db, session(request), tenant, scope.data, async trx =>
        (await sql<{ data: unknown }>`select auth.stock_level_read(${tenant}::uuid,${productId}::uuid,${variantId}::uuid) as data`.execute(trx)).rows[0]!.data);
    } catch (error) { return failure(reply, error); }
  });
  server.post(path + '/reorder-level', async (request, reply) => {
    const params = location.safeParse(request.params), scope = stockScope.safeParse(request.query);
    const body = reorderCommand.safeParse(request.body);
    if (!params.success || !scope.success || !body.success) return reply.code(400).send({ message: 'Check the branch and reorder level.' });
    const { tenant, productId, variantId } = params.data;
    const { level, expectedVersion } = body.data;
    try {
      return await withCatalogueContext(db, session(request), tenant, scope.data, async trx =>
        (await sql<{ data: unknown }>`select auth.stock_level_save(${tenant}::uuid,${productId}::uuid,${variantId}::uuid,
          ${level}::integer,${expectedVersion}::integer) as data`.execute(trx)).rows[0]!.data);
    } catch (error) { return failure(reply, error); }
  });
  server.post(path, async (request, reply) => {
    const params = location.safeParse(request.params), scope = stockScope.safeParse(request.query);
    const body = stockCommand.safeParse(request.body);
    if (!params.success || !scope.success || !body.success) return reply.code(400).send({ message: 'Check the branch, quantity, reason and version.' });
    const { tenant, productId, variantId } = params.data;
    const { requestId, kind, amount, expectedVersion, reason } = body.data;
    try {
      return await withCatalogueContext(db, session(request), tenant, scope.data, async trx =>
        (await sql<{ data: unknown }>`select auth.stock_post(${tenant}::uuid,${productId}::uuid,${variantId}::uuid,
          ${requestId}::uuid,${kind},${amount}::integer,${expectedVersion}::integer,${reason}) as data`.execute(trx)).rows[0]!.data);
    } catch (error) { return failure(reply, error); }
  });
}
