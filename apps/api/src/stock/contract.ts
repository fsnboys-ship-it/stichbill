import type { OpenAPIObject } from '@nestjs/swagger';
import { z } from 'zod';
import { stockCommand } from './routes.js';

export function addStockContract(document: OpenAPIObject) {
  const path = '/api/v1/auth/stock/{tenant}/products/{productId}/variants/{variantId}';
  const parameters = [
    ...['tenant', 'productId', 'variantId'].map(name => ({ name, in: 'path' as const, required: true, schema: { type: 'string', format: 'uuid' } })),
    ...['shopId', 'branchId'].map(name => ({ name, in: 'query' as const, required: true, schema: { type: 'string', format: 'uuid' } })),
  ];
  const errors = { 400: { description: 'Invalid stock inputs or branch' }, 403: { description: 'Unauthorised branch or operation' }, 503: { description: 'Stock service unavailable; retry mutations with the same request ID' } };
  document.paths[path] = {
    get: { operationId: 'branch_stock_read', tags: ['Inventory'], parameters,
      responses: { 200: { description: 'Branch stock quantity and version; latest count and movement history for owners' }, ...errors } },
    post: { operationId: 'branch_stock_post', tags: ['Inventory'],
      parameters: [...parameters, { name: 'X-CSRF-Token', in: 'header', required: true, schema: { type: 'string' } }],
      requestBody: { required: true, content: { 'application/json': { schema: z.toJSONSchema(stockCommand) as never } } },
      responses: { 200: { description: 'Saved once; an exact retry returns the original version' }, ...errors,
        409: { description: 'Stale version, conflicting request ID or invalid resulting quantity' } } },
  };
}
