import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {sql} from 'kysely';
import {createApp} from '../../apps/api/dist/app.js';
import {readConfig} from '../../apps/api/dist/config.js';
import {createDatabase,probeDatabase} from '../../apps/api/dist/database/connection.js';
import {applyMigrations} from '../../apps/api/dist/database/migrate.js';
import {withTenantContext} from '../../apps/api/dist/database/tenant-context.js';
import {withCatalogueContext} from '../../apps/api/dist/catalogue/routes.js';
import {hashPassword,secret,digest} from '../../apps/api/dist/auth/password.js';
import {removeUncommittedImage} from '../../apps/api/dist/catalogue/storage.js';
const config=readConfig({...process.env,APP_ENV:'test'});
if(new URL(config.DATABASE_URL).pathname!=='/stichbill_test')throw new Error('Isolated test database required');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const sampleVariant=(sku='TEE-S-RED',size='S',colour='RED',barcodes=['000123','ALIAS-1'])=>({id:null,version:null,sku,size,colour,active:true,costPrice:'12.123456',sellingPrice:'99.123456',mrp:'199',barcodes});
const productBody=p=>({id:p.id,version:p.version,styleCode:p.styleCode,name:p.name,description:p.description,categoryId:p.categoryId,brandId:p.brandId,hsnCode:p.hsnCode,active:p.active,shopIds:p.shopIds,variants:[]});
test('catalogue HTTP, PostgreSQL RLS, precision, images and owner/cashier authorization',async t=>{
 const db=createDatabase(config.DATABASE_URL),admin=createDatabase(process.env.MIGRATION_DATABASE_URL);await applyMigrations(admin,'database/migrations');await probeDatabase(db);
 const {app}=await createApp(config,{logger:false});await app.init();await app.getHttpAdapter().getInstance().ready();
 const accounts=[],tenants=[],images=[];const encoded=await hashPassword('Synthetic-catalogue-password-123');
 async function account(){const email=randomUUID()+'@example.test',token=secret();await sql`select auth.register_owner(${email},${encoded},${digest(token)})`.execute(db);const id=(await sql`select id from auth.identity_accounts where normalised_email=${email}`.execute(admin)).rows[0].id;const a={email,token,id,csrf:secret(),ip:'127.'+[...randomBytes(3)].join('.')};accounts.push(a);return a;}
 async function onboard(a){const tenant=(await sql`select auth.onboard(${digest(a.token)},'Synthetic catalogue business','Owner') as id`.execute(db)).rows[0].id;tenants.push(tenant);return tenant;}
 const location=(a,tenant,kind,shop,code)=>withTenantContext(db,a.token,tenant,async trx=>(await sql`select auth.save_location(${tenant}::uuid,${kind},null,${shop}::uuid,${code},${'Location '+code},'Test address','Test contact',true) as id`.execute(trx)).rows[0].id);
 async function request(a,tenant,scope,path='',body,headers={}){const query=new URLSearchParams(scope);const route=path.startsWith('/stock/')?'stock':path.startsWith('/pos/')?'pos':'catalogue';if(route!=='catalogue')path=path.slice(route.length+1);const r=await app.inject({remoteAddress:a.ip,method:body===undefined?'GET':'POST',url:`/api/v1/auth/${route}/${tenant}${path}?${query}`,headers:{origin:'http://127.0.0.1:5173',cookie:`__Host-stich-session=${a.token}; __Host-stich-csrf=${a.csrf}`,'x-csrf-token':a.csrf,...headers},...(body===undefined?{}:{payload:body})});return{status:r.statusCode,data:r.headers['content-type']?.includes('json')?r.json():null,response:r};}
 const details=async(a,tenant,scope,id)=>(await request(a,tenant,scope,'/products/'+id)).data.products[0];
 const make=(scope,style,variants=[sampleVariant()])=>({id:null,version:null,styleCode:style,name:'Cotton shirt',description:'A real catalogue record',categoryId:null,brandId:null,hsnCode:'6205',active:true,shopIds:[scope.shopId],variants});
 try{
  const owner=await account(),foreign=await account(),cashier=await account();const tenant=await onboard(owner),other=await onboard(foreign);
  const shop=await location(owner,tenant,'shop',null,'SHOP'),secondShop=await location(owner,tenant,'shop',null,'SECOND'),foreignShop=await location(foreign,other,'shop',null,'FOREIGN');
  const branch=await location(owner,tenant,'branch',shop,'B1'),sibling=await location(owner,tenant,'branch',shop,'B2'),otherBranch=await location(owner,tenant,'branch',secondShop,'B3');
  const scope={shopId:shop},cashScope={shopId:shop,branchId:branch},scope2={shopId:secondShop},foreignScope={shopId:foreignShop};
  await withTenantContext(db,owner.token,tenant,trx=>sql`select auth.save_staff(${tenant}::uuid,null,${cashier.email},'Test cashier','cashier',true,${JSON.stringify([{shopId:shop,branchId:branch}])}::jsonb)`.execute(trx));
  cashier.token=secret();await sql`select auth.login(${cashier.email},${encoded},${digest(cashier.token)})`.execute(db);
  let category,brand,product,foreignProduct;
  await t.test('category/brand create, normalized duplicate rejection and independent tenants',async()=>{
   const c=await request(owner,tenant,scope,'/categories',{id:null,version:null,name:'Clothing',active:true});assert.equal(c.status,200);category=c.data.id;
   const b=await request(owner,tenant,scope,'/brands',{id:null,version:null,name:'House brand',active:true});assert.equal(b.status,200);brand=b.data.id;
   assert.equal((await request(owner,tenant,scope,'/categories',{id:null,version:null,name:'clothing',active:true})).status,409);
   assert.equal((await request(foreign,other,foreignScope,'/categories',{id:null,version:null,name:'Clothing',active:true})).status,200);
  });
  await t.test('atomic product with sizes/colours, exact string money and barcode aliases',async()=>{
   const created=await request(owner,tenant,scope,'/products',{...make(scope,'TEE'),categoryId:category,brandId:brand,variants:[sampleVariant(),sampleVariant('TEE-XL-BLUE','XL','BLUE',['000124'])]});assert.equal(created.status,200);product=created.data.id;
   const value=await details(owner,tenant,scope,product);assert.equal(value.variants.length,2);assert.equal(value.variants.find(v=>v.sku==='TEE-S-RED').costPrice,'12.123456');assert.equal(value.variants[0].mrp,'199.000000');
   const b=await request(foreign,other,foreignScope,'/products',make(foreignScope,'TEE'));assert.equal(b.status,200);foreignProduct=b.data.id;
   assert.equal((await request(owner,tenant,scope2,'/products',make(scope2,'HIDDEN',[sampleVariant('HIDDEN-S','S','RED',['HIDDEN'])]))).status,200);
   const failed=await request(owner,tenant,scope,'/products',make(scope,'ROLLBACK',[sampleVariant('UNIQUE-FIRST','M','RED',['ATOMIC']),sampleVariant('TEE-S-RED','L','BLUE',['ATOMIC-2'])]));assert.equal(failed.status,409);
   assert.equal((await sql`select count(*)::int as n from public.products where tenant_id=${tenant}::uuid and style_code='ROLLBACK'`.execute(admin)).rows[0].n,0);
   assert.equal((await sql`select count(*)::int as n from public.product_variants where tenant_id=${tenant}::uuid and sku='UNIQUE-FIRST'`.execute(admin)).rows[0].n,0);
  });
  await t.test('branch stock persists exact piece counts, retries once and does not leak to cashiers',async()=>{
   const p=await details(owner,tenant,scope,product);
   const path='/stock/products/'+p.id+'/variants/'+p.variants[0].id,otherPath='/stock/products/'+p.id+'/variants/'+p.variants[1].id;
   const siblingScope={shopId:shop,branchId:sibling};
   const send=(a=owner,b=undefined,where=cashScope,which=path)=>request(a,tenant,where,which,b);
   const cmd=(kind,amount,expectedVersion)=>({requestId:randomUUID(),kind,amount,expectedVersion,reason:'Synthetic test'});
   assert.deepEqual((await send()).data,{quantity:0,version:0,canEdit:true,history:[],reorderLevel:null,reorderVersion:0,lowStock:false});
   assert.equal((await send(owner,undefined,scope)).status,400);
   assert.equal((await send(cashier,undefined,siblingScope)).status,403);
   assert.equal((await request(foreign,tenant,cashScope,path)).status,403);
   assert.equal((await request(owner,tenant,{shopId:secondShop,branchId:branch},path)).status,403);
   assert.equal((await send(cashier,cmd('opening',8,0))).status,403);
   const opening=cmd('opening',8,0);
   const first=await send(owner,opening);assert.equal(first.status,200);assert.equal(first.data.replayed,false);
   const retry=await send(owner,opening);assert.equal(retry.status,200);assert.equal(retry.data.replayed,true);assert.equal(retry.data.version,1);
   assert.equal((await send(owner,{...opening,amount:9})).status,409);
   assert.equal((await send(owner,opening,siblingScope)).status,409);
   assert.equal((await send(owner,cmd('adjustment',-9,1))).status,409);
   assert.equal((await send(owner,cmd('count',2.5,1))).status,400);
   assert.equal((await request(owner,tenant,cashScope,path,cmd('adjustment',1,1),{'x-csrf-token':''})).status,403);
   const race=await Promise.all([send(owner,cmd('adjustment',-1,1)),send(owner,cmd('adjustment',-1,1))]);
   assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
   assert.equal((await send(owner,cmd('count',7,2))).status,200);
   const ownerStock=(await send()).data;
   assert.equal(ownerStock.quantity,7);assert.equal(ownerStock.version,3);
   assert.deepEqual(ownerStock.history.map(e=>[e.kind,e.delta]),[['count',0],['adjustment',-1],['opening',8]]);
   assert.deepEqual((await send(cashier)).data,{quantity:7,version:3,canEdit:false,history:[],reorderLevel:null,reorderVersion:0,lowStock:false});
   assert.equal((await send(owner,undefined,siblingScope)).data.quantity,0);
   assert.equal((await send(owner,cmd('count',0,0),cashScope,otherPath)).status,200);
   assert.equal((await send(owner,cmd('opening',12,1),cashScope,otherPath)).status,400);
   const firstCount=(await send(owner,undefined,cashScope,otherPath)).data;
   assert.equal(firstCount.version,1);assert.equal(firstCount.history[0].delta,0);
   for(const table of ['auth.branch_stock','auth.branch_stock_events']){
    await assert.rejects(()=>sql`select * from ${sql.table(table)}`.execute(db),{code:'42501'});
    await assert.rejects(()=>sql`delete from ${sql.table(table)}`.execute(db),{code:'42501'});
   }
  });
  await t.test('low-stock levels are branch-specific, versioned and only owner editable',async()=>{
   const p=await details(owner,tenant,scope,product);
   const path='/stock/products/'+p.id+'/variants/'+p.variants[0].id;
   const siblingScope={shopId:shop,branchId:sibling};
   const save=(value,version,where=cashScope,account=owner)=>request(account,tenant,where,path+'/reorder-level',{level:value,expectedVersion:version});
   assert.equal((await save(7,0,cashScope,cashier)).status,403);
   assert.equal((await save(-1,0)).status,400);
   assert.equal((await save(2.5,0)).status,400);
   const uncounted=await save(5,0,siblingScope);
   assert.equal(uncounted.status,200);assert.equal(uncounted.data.lowStock,false);assert.equal(uncounted.data.reorderVersion,1);
   const at=await save(7,0);assert.equal(at.status,200);assert.equal(at.data.lowStock,true);assert.equal(at.data.reorderVersion,1);
   assert.equal((await save(7,1)).data.reorderVersion,1);
   assert.equal((await save(6,0)).status,409);
   const cashierView=await request(cashier,tenant,cashScope,path);
   assert.equal(cashierView.data.lowStock,true);assert.equal(cashierView.data.quantity,7);
   const cleared=await save(null,1);assert.equal(cleared.status,200);assert.equal(cleared.data.lowStock,false);
   assert.equal((await request(owner,tenant,siblingScope,path)).data.reorderLevel,5);
   assert.equal((await request(owner,tenant,cashScope,path)).data.reorderVersion,2);
   await assert.rejects(()=>sql`select * from auth.stock_reorder_levels`.execute(db),{code:'42501'});
  });
  await t.test('opening-stock import previews without writes, rolls back a changed batch and replays exactly once',async()=>{
   const p=await details(owner,tenant,scope,product),first=p.variants[0],second=p.variants[1];
   const siblingScope={shopId:shop,branchId:sibling};
   const newBranch=await location(owner,tenant,'branch',shop,'IMPORT'),importScope={shopId:shop,branchId:newBranch};
   const csv=`sku,quantity\n${first.sku},2\n${second.sku},4`;
   const stockPath=v=>'/stock/products/'+p.id+'/variants/'+v.id;
   const read=(v,where)=>request(owner,tenant,where,stockPath(v));
   const send=(b,where=importScope,actor=owner)=>request(actor,tenant,where,'/stock/opening-import',b);
   const preview={csv,mode:'preview',batchId:randomUUID()};
   assert.equal((await send(preview,cashScope,cashier)).status,403);
   const invalid=await send({...preview,csv:`${csv}\n${first.sku.toLowerCase()},1\nMISSING-SKU,2`});
   assert.equal(invalid.status,200);assert.deepEqual(invalid.data.issues.map(x=>x.line),[4,5]);assert.equal(invalid.data.reviewKey,null);
   const before=await send(preview,siblingScope);
   assert.equal(before.status,200);assert.equal(before.data.applied,false);assert.equal((await read(first,siblingScope)).data.version,0);
   assert.equal((await request(owner,tenant,siblingScope,stockPath(second),{kind:'opening',amount:1,expectedVersion:0,reason:'Intervening stock',requestId:randomUUID()})).status,200);
   assert.equal((await send({...preview,mode:'apply',reviewKey:before.data.reviewKey},siblingScope)).status,409);
   assert.equal((await read(first,siblingScope)).data.version,0);
   const ready=await send(preview);assert.equal(ready.data.issues.length,0);
   assert.equal((await send({...preview,mode:'apply'})).status,400);
   const apply={...preview,mode:'apply',reviewKey:ready.data.reviewKey};
   assert.equal((await send(apply)).data.applied,true);
   assert.equal((await send(apply)).data.applied,true);
   assert.equal((await send({...apply,csv:csv.replace(',4',',5')})).status,409);
   assert.equal((await read(first,importScope)).data.quantity,2);
   const last=await read(second,importScope);assert.equal(last.data.quantity,4);assert.equal(last.data.history.length,1);
  });
  await t.test('catalogue CSV dry-run checks other shops and never creates catalogue records',async()=>{
   const header='style_code,product_name,sku,size,colour,cost_price,selling_price,mrp,barcode';
   const csv=header+'\nNEWCSV,"New shirt, linen",NEWCSV-ONE,S,WHITE,30.000001,60,75,000909\nNEWCSV2,Hidden candidate,HIDDEN-S,S,BLACK,9,20,25,';
   const result=await request(owner,tenant,scope,'/csv-preview',{csv});
   assert.equal(result.status,200); assert.equal(result.data.saved,false);
   assert.equal(result.data.rows[0].barcode,'000909');assert.equal(result.data.rows[0].name,'New shirt, linen');
   assert.equal(result.data.issues.length,1);assert.equal(result.data.issues[0].line,3);
   assert.equal((await request(cashier,tenant,cashScope,'/csv-preview',{csv})).status,403);
   assert.equal((await request(owner,tenant,scope,'/csv-preview',{csv},{'x-csrf-token':''})).status,403);
   assert.equal((await request(owner,tenant,{...scope,search:'NEWCSV'})).data.total,0);
  });
  await t.test('SKU/barcode search, metadata filters and bounded pagination',async()=>{
   for(const search of ['TEE-S-RED','000123','BLUE','Cotton']){const r=await request(owner,tenant,{...scope,search});assert.equal(r.status,200);assert.equal(r.data.total,1);}
   assert.equal((await request(owner,tenant,{...scope,categoryId:category,brandId:brand})).data.total,1);
   assert.equal((await request(owner,tenant,{...scope,page:'2'})).data.products.length,0);
   assert.equal((await request(owner,tenant,{...scope,page:'0'})).status,400);
  });
  await t.test('cashier reads only active assigned scope and never receives cost prices',async()=>{
   const r=await request(cashier,tenant,cashScope);assert.equal(r.status,200);assert.equal(r.data.owner,false);assert.equal(r.data.products.length,1);assert.ok(!JSON.stringify(r.data).includes('costPrice'));assert.ok(!JSON.stringify(r.data).includes('HIDDEN'));
   for(const forbidden of [scope,{shopId:shop,branchId:sibling},{shopId:secondShop,branchId:otherBranch}])assert.equal((await request(cashier,tenant,forbidden)).status,403);
   assert.equal((await request(owner,other,foreignScope)).status,403);
   assert.equal((await request(owner,tenant,scope,'/products/'+foreignProduct)).status,404);
   assert.equal((await request(cashier,tenant,cashScope,'/categories',{id:null,version:null,name:'Denied',active:true})).status,403);
   assert.equal((await request(cashier,tenant,cashScope,'/products',make(cashScope,'DENIED'))).status,403);
  });
  await t.test('actual runtime RLS denies missing context and other tenant/shop rows',async()=>{
   assert.equal((await sql`select id from public.products`.execute(db)).rows.length,0);
   await withCatalogueContext(db,cashier.token,tenant,cashScope,async trx=>{
    assert.equal((await sql`select id from public.products where tenant_id=${other}::uuid`.execute(trx)).rows.length,0);
    assert.equal((await sql`select sku from public.product_variants where sku='HIDDEN-S'`.execute(trx)).rows.length,0);
    assert.equal((await sql`select barcode from public.variant_barcodes where tenant_id=${other}::uuid`.execute(trx)).rows.length,0);
   });
   for(const table of ['public.catalogue_prices','auth.catalogue_events'])await assert.rejects(()=>sql`select * from ${sql.table(table)}`.execute(db),{code:'42501'});
   await assert.rejects(()=>sql`update public.products set active=false`.execute(db),{code:'42501'});
   await assert.rejects(()=>sql`delete from public.product_variants`.execute(db),{code:'42501'});
  });
  await t.test('strict API validation, CSRF and cross-tenant foreign keys prevent forged mutations',async()=>{
   const body=make(scope,'INVALID');
   for(const patch of [{role:'owner'},{tenantId:other},{variants:[{...sampleVariant(),sellingPrice:'NaN'}]},{variants:[{...sampleVariant(),sellingPrice:1.23}]},{variants:[{...sampleVariant(),sellingPrice:'200',mrp:'100'}]}])assert.equal((await request(owner,tenant,scope,'/products',{...body,...patch})).status,400);
   assert.equal((await request(owner,tenant,scope,'/products',{...body,shopIds:[foreignShop,shop]})).status,403);
   const foreignCategory=(await request(foreign,other,foreignScope)).data.categories[0].id;
   assert.equal((await request(owner,tenant,scope,'/products',{...body,categoryId:foreignCategory})).status,403);
   assert.equal((await request(owner,tenant,scope,'/products',body,{'x-csrf-token':''})).status,403);
   assert.equal((await request(owner,tenant,scope,'/products',body,{origin:'https://evil.example.test'})).status,403);
  });
  await t.test('versioned edits, deactivation and reactivation retain records',async()=>{
   let p=await details(owner,tenant,scope,product);const old=productBody(p);
   assert.equal((await request(owner,tenant,scope,'/products',{...old,name:'Updated cotton shirt'})).status,200);
   assert.equal((await request(owner,tenant,scope,'/products',{...old,name:'Lost update'})).status,409);
   p=await details(owner,tenant,scope,product);assert.equal((await request(owner,tenant,scope,'/products',{...productBody(p),active:false})).status,200);
   assert.equal((await request(cashier,tenant,cashScope,'/products/'+product)).status,404);
   assert.equal((await request(owner,tenant,{...scope,status:'inactive'})).data.total,1);
   p=await details(owner,tenant,scope,product);assert.equal((await request(owner,tenant,scope,'/products',{...productBody(p),active:true})).status,200);
  });
  await t.test('variant identity, precision, barcode history and tenant-level uniqueness',async()=>{
   let p=await details(owner,tenant,scope,product);const v=p.variants.find(v=>v.sku==='TEE-S-RED');
   assert.equal((await request(owner,tenant,scope,`/products/${product}/variants`,sampleVariant('DIFFERENT','S','RED',['OTHER']))).status,409);
   assert.equal((await request(owner,tenant,scope,`/products/${product}/variants`,{...sampleVariant(),id:v.id,version:v.version,costPrice:'0.000001',barcodes:['NEW-PRIMARY','NEW-ALIAS']})).status,200);
   p=await details(owner,tenant,scope,product);assert.equal(p.variants.find(row=>row.id===v.id).costPrice,'0.000001');
   assert.equal((await request(owner,tenant,scope,`/products/${product}/variants`,sampleVariant('NEW-SKU','XXL','GREEN',['000123']))).status,409);
   assert.equal((await request(cashier,tenant,cashScope,`/products/${product}/variants`,sampleVariant('CASH','XXL','GREEN',['CASH']))).status,403);
   await assert.rejects(()=>withCatalogueContext(db,owner.token,tenant,scope,trx=>sql`select auth.catalogue_save(${tenant}::uuid,'variant',null,${JSON.stringify({...sampleVariant('BAD','M','GREEN',[]),id:undefined,productId:product,costPrice:'NaN'})}::jsonb)`.execute(trx)),{code:'22023'});
  });
  await t.test('private image upload/read/removal respects scope and preserves history',async()=>{
   let p=await details(owner,tenant,scope,product);
   assert.equal((await request(owner,tenant,scope,`/products/${product}/image`,{version:p.version,base64:Buffer.from('<svg></svg>').toString('base64')})).status,400);
   assert.equal((await request(cashier,tenant,cashScope,`/products/${product}/image`,{version:p.version,base64:png})).status,403);
   assert.equal((await request(owner,tenant,scope,`/products/${product}/image`,{version:p.version,base64:png})).status,200);
   p=await details(owner,tenant,scope,product);images.push([tenant,p.imageId]);const imageId=p.imageId;
   const image=await request(cashier,tenant,cashScope,'/images/'+imageId);assert.equal(image.status,200);assert.deepEqual(image.response.rawPayload,Buffer.from(png,'base64'));assert.equal(image.response.headers['x-content-type-options'],'nosniff');assert.equal(image.response.headers['cache-control'],'private, no-store');
   assert.equal((await request(foreign,tenant,scope,'/images/'+imageId)).status,404);
   assert.equal((await request(owner,tenant,scope,`/products/${product}/image`,{version:p.version-1,base64:png})).status,409);
   assert.equal((await request(owner,tenant,scope,`/products/${product}/image`,{version:p.version,base64:null})).status,200);
   assert.equal((await request(owner,tenant,scope,'/images/'+imageId)).status,404);
  });
  await t.test('term edit/deactivation and private immutable audit are functional',async()=>{
   const data=(await request(owner,tenant,scope)).data;
   const c=data.categories.find(c=>c.id===category),b=data.brands.find(b=>b.id===brand);
   assert.equal((await request(owner,tenant,scope,'/categories',{...c,name:'Renamed clothing',active:false})).status,200);
   assert.equal((await request(owner,tenant,scope,'/brands',{...b,name:'Renamed house',active:false})).status,200);
   const audit=(await sql`select count(*)::int as n from auth.catalogue_events where tenant_id=${tenant}::uuid and before_data is not null`.execute(admin)).rows[0].n;assert.ok(audit>=5);
   await assert.rejects(()=>sql`insert into auth.catalogue_events(tenant_id,actor_id,entity_kind,entity_id,after_data) values(${tenant}::uuid,${owner.id}::uuid,'product',${product}::uuid,'{}')`.execute(db),{code:'42501'});
   await probeDatabase(db);
  });
  await t.test('POS previews exact codes and current selling price without reserving stock',async()=>{
   const lookup=(a,where,code)=>request(a,tenant,{...where,code},'/pos/lookup');
   const cart=(a,where,body,headers)=>request(a,tenant,where,'/pos/preview',body,headers);
   const p=await details(owner,tenant,scope,product),variant=p.variants.find(v=>v.sku==='TEE-S-RED');
   const alias=(await lookup(cashier,cashScope,'NEW-PRIMARY')).data.matches;
   assert.equal(alias.length,1);assert.equal(alias[0].variantId,variant.id);assert.equal(alias[0].unitPrice,'99.123456');
   assert.equal((await lookup(cashier,cashScope,'new-primary')).data.matches.length,0);
   assert.equal((await lookup(cashier,cashScope,'tee-s-red')).data.matches[0].variantId,variant.id);
   assert.equal((await lookup(cashier,cashScope,'TEE-S')).data.matches.length,0);
   assert.equal((await lookup(cashier,cashScope,'HIDDEN-S')).data.matches.length,0);
   assert.equal((await lookup(cashier,{shopId:shop,branchId:sibling},variant.sku)).status,403);
   assert.equal((await lookup(cashier,scope,variant.sku)).status,400);
   const one={variantId:variant.id,quantity:2},body={lines:[one]};
   assert.equal((await cart(cashier,cashScope,{lines:[{...one,unitPrice:'0.01'}]})).status,400);
   assert.equal((await cart(cashier,cashScope,{lines:[one,one]})).status,400);
   assert.equal((await cart(cashier,cashScope,body,{'x-csrf-token':''})).status,403);
   const result=await cart(cashier,cashScope,body);
   assert.equal(result.status,200);assert.equal(result.data.catalogueSubtotal,'198.246912');
   assert.equal(result.data.invoiceIssued,false);assert.equal(result.data.stockReserved,false);
   assert.equal(result.data.lines[0].available,7);assert.equal(result.data.lines[0].stockStatus,'enough');
   assert.equal((await cart(cashier,cashScope,{lines:[{...one,quantity:8}]})).data.lines[0].stockStatus,'short');
   const noRecord=await location(owner,tenant,'branch',shop,'POS-EMPTY');
   assert.equal((await cart(owner,{shopId:shop,branchId:noRecord},body)).data.lines[0].stockStatus,'unrecorded');
   const current=await request(owner,tenant,cashScope,'/stock/products/'+p.id+'/variants/'+variant.id);
   assert.equal(current.data.quantity,7);assert.equal(current.data.version,3);
   const outside=await details(foreign,other,foreignScope,foreignProduct);
   assert.equal((await cart(cashier,cashScope,{lines:[{...one,variantId:outside.variants[0].id}]})).status,409);
   const added=await request(owner,tenant,scope,'/products',make(scope,'COLLISION',[sampleVariant('POS-OTHER-S','S','OTHER',['TEE-S-RED'])]));
   assert.equal(added.status,200);
   assert.equal((await lookup(cashier,cashScope,'TEE-S-RED')).data.matches.length,2);
  });
  await t.test('catalogue CSV apply is owner-only, all-or-nothing and repeat-safe',async()=>{
   const header='style_code,product_name,sku,size,colour,cost_price,selling_price,mrp,barcode';
   const csv=header+'\nBATCH1,Import Shirt,BATCH-S,S,BLUE,12.50,50,70,000022\nBATCH1,Import Shirt,BATCH-L,L,BLUE,12.50,55,70,000023\nBATCH2,Import Trousers,BATCH-XL,XL,BLACK,14,65,90,';
   const preview=(text,where=scope)=>request(owner,tenant,where,'/csv-preview',{csv:text});
   const apply=(data,where=scope,actor=owner)=>request(actor,tenant,where,'/csv-apply',data);
   const review=await preview(csv),reviewKey=review.data.reviewKey;
   assert.equal(review.status,200);assert.equal(typeof reviewKey,'string');
   const body={csv,reviewKey,batchId:randomUUID()};
   assert.equal((await apply({...body,csv:csv.replaceAll('Import Shirt','Changed')})).status,409);
   assert.equal((await apply(body,scope2)).status,409);
   const cashierKey=(await preview(csv,cashScope)).data.reviewKey;
   assert.equal((await apply({...body,reviewKey:cashierKey},cashScope,cashier)).status,403);
   const saved=await apply(body);
   assert.equal(saved.status,200);assert.deepEqual(saved.data,{saved:true,styles:2,variants:3,replayed:false});
   assert.equal((await apply(body)).data.replayed,true);
   const batch=(await request(owner,tenant,{...scope,search:'BATCH1'})).data.products[0];
   assert.equal(batch.variants.length,2);assert.ok(batch.variants.some(v=>v.barcodes.includes('000022')));
   const secondFile=header+'\nATOMIC1,First row,ATOMIC-ONE,S,RED,3,10,20,\nATOMIC2,Second row,ATOMIC-TWO,S,RED,3,10,20,';
   const key2=(await preview(secondFile)).data.reviewKey;
   const intervening=await request(owner,tenant,scope,'/products',make(scope,'ATOMIC2',[sampleVariant('UNRELATED-SKU','S','RED',['UNRELATED-BC'])]));
   assert.equal(intervening.status,200);
   assert.equal((await apply({csv:secondFile,reviewKey:key2,batchId:randomUUID()})).status,409);
   assert.equal((await request(owner,tenant,{...scope,search:'ATOMIC1'})).data.total,0);
   await assert.rejects(()=>sql`select * from auth.catalogue_csv_batches`.execute(db),{code:'42501'});
  });
  await t.test('held carts are isolated, versioned and repeat-safe without reserving stock',async()=>{
   const p=await details(owner,tenant,scope,product),info=p.variants.find(v=>v.sku==='TEE-S-RED');
   const held=(actor,where,body,id)=>request(actor,tenant,where,'/pos/held'+(id?'/'+id:''),body);
   const input={action:'save',requestId:randomUUID(),holdId:null,expectedVersion:0,label:'Counter 1',items:[{variantId:info.id,quantity:2}]};
   const response=await held(cashier,cashScope,input),id=response.data.id;
   assert.equal(response.status,200);assert.equal(response.data.version,1);
   assert.deepEqual((await held(cashier,cashScope,input)).data,{id,version:1,status:'held',replayed:true});
   assert.equal((await held(cashier,cashScope,{...input,label:'Changed'})).status,409);
   assert.equal((await held(owner,cashScope,undefined,id)).data.items[0].quantity,2);
   assert.equal((await held(owner,{shopId:shop,branchId:sibling},undefined,id)).status,404);
   assert.equal((await held(cashier,{shopId:shop,branchId:sibling})).status,403);
   assert.equal((await held(foreign,cashScope)).status,403);
   const ownerCart=await held(owner,cashScope,{...input,requestId:randomUUID(),label:'Owner cart'});
   assert.equal(ownerCart.status,200);
   assert.equal((await held(cashier,cashScope,undefined,ownerCart.data.id)).status,404);
   assert.equal((await held(cashier,cashScope)).data.holds.length,1);
   const newer={...input,holdId:id,expectedVersion:1,items:[{variantId:info.id,quantity:3}]};
   const races=await Promise.all([held(cashier,cashScope,{...newer,requestId:randomUUID()}),held(cashier,cashScope,{...newer,requestId:randomUUID()})]);
   assert.deepEqual(races.map(row=>row.status).sort(),[200,409]);
   assert.equal((await held(cashier,cashScope,undefined,id)).data.items[0].quantity,3);
   const discard={action:'discard',requestId:randomUUID(),holdId:id,expectedVersion:2};
   assert.equal((await held(cashier,cashScope,discard)).data.status,'discarded');
   assert.equal((await held(cashier,cashScope,discard)).data.replayed,true);
   assert.equal((await held(owner,cashScope,undefined,id)).status,404);
   assert.equal((await held(cashier,cashScope)).data.holds.length,0);
   const stock=await request(owner,tenant,cashScope,'/stock/products/'+p.id+'/variants/'+info.id);
   assert.equal(stock.data.quantity,7);assert.equal(stock.data.version,3);
   for(const table of ['auth.pos_hold_events','auth.pos_held_carts'])
    await assert.rejects(()=>sql`select * from ${sql.table(table)}`.execute(db),{code:'42501'});
  });
 }finally{
  await app.close();
  for(const [tenant,id] of images)await removeUncommittedImage(tenant,id).catch(()=>{});
  for(const tenant of tenants)await admin.transaction().execute(async trx=>{
   await sql`update public.products set image_id=null where tenant_id=${tenant}::uuid`.execute(trx);
   for(const table of ['auth.pos_hold_events','auth.pos_held_carts','auth.catalogue_csv_batches','auth.stock_reorder_levels','auth.branch_stock_events','auth.branch_stock','auth.catalogue_events','public.product_images','public.variant_barcodes','public.catalogue_prices','public.product_variants','public.product_shops','public.products','public.categories','public.brands','auth.access_events','public.membership_sessions','public.membership_roles','public.membership_scopes','public.branches','public.shops','public.memberships','public.roles'])await sql`delete from ${sql.table(table)} where tenant_id=${tenant}::uuid`.execute(trx);
   await sql`delete from public.tenants where id=${tenant}::uuid`.execute(trx);
  });
  for(const a of accounts){await sql`delete from auth.password_resets where identity_id=${a.id}::uuid`.execute(admin);await sql`delete from auth.identity_sessions where identity_id=${a.id}::uuid`.execute(admin);await sql`delete from auth.identity_accounts where id=${a.id}::uuid`.execute(admin);}
  await Promise.all([db.destroy(),admin.destroy()]);
 }
});
