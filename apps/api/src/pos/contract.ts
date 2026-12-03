import type {OpenAPIObject} from '@nestjs/swagger';
import {z} from 'zod';
import {posCartInput} from './routes.js';

export function addPosContract(document:OpenAPIObject){
  const path='/api/v1/auth/pos/{tenant}';
  const scope=[{name:'tenant',in:'path' as const,required:true,schema:{type:'string',format:'uuid'}},
    ...['shopId','branchId'].map(name=>({name,in:'query' as const,required:true,schema:{type:'string',format:'uuid'}}))];
  const errors={400:{description:'Invalid selection'},403:{description:'Branch access required'},503:{description:'Preview unavailable'}};
  document.paths[path+'/lookup']={get:{operationId:'pos_variant_lookup',tags:['POS preview'],
    parameters:[...scope,{name:'code',in:'query',required:true,schema:{type:'string'}}],
    responses:{200:{description:'Active exact SKU/barcode matches and a branch stock snapshot'},...errors}}};
  document.paths[path+'/preview']={post:{operationId:'pos_cart_preview',tags:['POS preview'],
    description:'Read-only totals from current catalogue selling prices. No tax, payment, invoice, reservation or stock movement.',
    parameters:[...scope,{name:'X-CSRF-Token',in:'header',required:true,schema:{type:'string'}}],
    requestBody:{required:true,content:{'application/json':{schema:z.toJSONSchema(posCartInput,{io:'input'}) as never}}},
    responses:{200:{description:'Exact catalogue subtotal and per-variant branch stock warnings'},...errors,409:{description:'Variant no longer available'}}}};
}
