import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCatalogueCsv} from '../../apps/api/dist/catalogue/csv-preview.js';

const header='style_code,product_name,sku,size,colour,cost_price,selling_price,mrp,barcode';
test('catalogue preview preserves exact decimal prices, quoted names and leading zeroes',()=>{
 const preview=parseCatalogueCsv('\uFEFF'+header+'\r\nS1,"Shirt, ""Classic""",s1-red,s,red,12.000001,70.12,100,000012');
 assert.deepEqual(preview.issues,[]);
 assert.deepEqual(preview.rows[0],{line:2,styleCode:'S1',name:'Shirt, "Classic"',sku:'S1-RED',size:'S',colour:'RED',costPrice:'12.000001',sellingPrice:'70.12',mrp:'100',barcode:'000012'});
});
test('catalogue preview reports conflicts within a file and malformed rows',()=>{
 const rows=['A1,Shirt,A-RED,S,RED,1,3,4,','A1,Shirt,A-RED-2,S,RED,1,3,4,','A1,Other name,A-BLUE,S,BLUE,1,3,4,',
  'B1,"Broken quote,B-BLUE,S,BLUE,1,3,4,','C1,Too costly,C-BLUE,S,BLUE,1,6,4,'];
 const preview=parseCatalogueCsv([header,...rows].join('\n'));
 assert.deepEqual(preview.issues.map(r=>r.line),[3,4,5,6]);assert.equal(preview.rows.length,1);
 assert.equal(parseCatalogueCsv('sku,quantity\n001,20').rows.length,0);
});
