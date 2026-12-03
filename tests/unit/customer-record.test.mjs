import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeCustomerRecord} from '../../packages/domain/dist/index.js';

test('customer names support locale text and contacts remain optional',()=>{
 assert.deepEqual(normalizeCustomerRecord({code:' c-1 ',name:'  ആശ  ',phone:'',email:null}),{
   ok:true,record:{code:'C-1',name:'ആശ',phone:null,email:null},
 });
});
test('contact cleanup preserves explicit country prefix and does not guess missing prefix',()=>{
 const normal=normalizeCustomerRecord({code:'R-1',name:'Synthetic customer',phone:'+91 (00000) 00001',email:'Example+Tag@EXAMPLE.TEST'});
 assert.equal(normal.record.phone,'+910000000001');assert.equal(normal.record.email,'Example+Tag@example.test');
 assert.equal(normalizeCustomerRecord({code:'R-2',name:'Synthetic family member',phone:'00000 00001'}).record.phone,'0000000001');
});
test('rejects invalid identifiers and contacts without returning their content',()=>{
 const base={code:'C-1',name:'Synthetic contact'};
 for(const [field,value] of [['code','a b'],['name','   '],['name','Bad\u202eName'],['phone','123-4'],
  ['phone','+1234567 ext 2'],['email','one..two@example.test'],['email','name@example..test']]){
   assert.deepEqual(normalizeCustomerRecord({...base,[field]:value}),{ok:false,field});
 }
});
