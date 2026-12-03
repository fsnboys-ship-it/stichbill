import test from 'node:test';
import assert from 'node:assert/strict';
import {previewCart} from '../../packages/domain/dist/index.js';

const a='00000000-0000-4000-8000-0000000000aa', b='00000000-0000-4000-8000-0000000000bb';
test('cart preview totals exact decimals without pretending to post a bill',()=>{
  assert.deepEqual(previewCart([{variantId:a,quantity:3,unitPrice:'0.100001'},
    {variantId:b,quantity:2,unitPrice:'99.95'}]),{
    ok:true,units:5,catalogueSubtotal:'200.200003',lines:[
      {variantId:a,quantity:3,unitPrice:'0.100001',subtotal:'0.300003'},
      {variantId:b,quantity:2,unitPrice:'99.950000',subtotal:'199.900000'},
    ],
  });
  assert.deepEqual(previewCart([]),{ok:true,lines:[],units:0,catalogueSubtotal:'0.000000'});
});
test('cart preview rejects ambiguous lines, invalid pieces and invalid catalogue prices',()=>{
  const line={variantId:a,quantity:1,unitPrice:'4'};
  assert.deepEqual(previewCart([line,{...line,variantId:a.toUpperCase()}]),{ok:false,code:'duplicate_variant',index:1});
  assert.deepEqual(previewCart([{...line,variantId:'SKU-1'}]),{ok:false,code:'invalid_variant',index:0});
  for(const value of [0,-1,0.5,Infinity,2_147_483_648])
    assert.deepEqual(previewCart([{...line,quantity:value}]),{ok:false,code:'invalid_quantity',index:0});
  for(const value of ['-1','1e3','0.0000001','9000000000000000',1.2])
    assert.deepEqual(previewCart([{...line,unitPrice:value}]),{ok:false,code:'invalid_price',index:0});
  assert.deepEqual(previewCart(Array.from({length:101},()=>line)),{ok:false,code:'too_many_lines'});
});
