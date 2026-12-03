import {test,expect} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {parseEnv} from 'node:util';
import pg from 'pg';
import {removeUncommittedImage} from '../../apps/api/src/catalogue/storage';
test.use({trace:'off'});
test('mobile catalogue form components, images, variants, persistence and cashier read-only view',async({page,browser})=>{
 test.setTimeout(90000);
 const email=randomUUID()+'@example.test',staffEmail=randomUUID()+'@example.test',password='Synthetic-catalogue-browser-123';
 const env=parseEnv(await readFile('.env.test.db','utf8')),url=env.MIGRATION_DATABASE_URL;
 if(!url||new URL(url).pathname!=='/stichbill_test')throw new Error('Isolated test database required');
 const setup=new pg.Client({connectionString:url});await setup.connect();
 try{await setup.query('DELETE FROM auth.attempt_buckets');}finally{await setup.end();}
 await page.setViewportSize({width:360,height:740});
 try{
  await page.goto('/');await page.getByRole('button',{name:'Create owner account',exact:true}).click();
  await page.getByLabel('Email address').fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Create account',exact:true}).click();
  await page.getByLabel('Business name').fill('Catalogue browser business');await page.getByLabel('Your name').fill('Catalogue owner');await page.getByRole('button',{name:'Create business',exact:true}).click();
  await page.getByLabel('Location code').fill('CAT');await page.getByLabel('Location name').fill('Catalogue shop');await page.getByLabel('Address',{exact:true}).fill('Test street');await page.getByLabel('Business contact').fill('Test contact');await page.getByRole('button',{name:'Save shop',exact:true}).click();
  await expect(page.getByRole('button',{name:'Edit shop CAT',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'New branch',exact:true}).click();
  await page.getByLabel('Location code').fill('STOCK');await page.getByLabel('Location name').fill('Stock branch');
  await page.getByLabel('Address',{exact:true}).fill('Test branch street');
  await page.getByRole('button',{name:'Save branch',exact:true}).click();
  await expect(page.getByRole('button',{name:'Edit branch STOCK',exact:true})).toBeVisible();
  const catalogue=page.getByRole('region',{name:'Product catalogue',exact:true});
  await catalogue.getByRole('button',{name:'Reload shops'}).click();await expect(catalogue.getByText('No matching products',{exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'Categories',exact:true}).click();await catalogue.getByLabel('Category name',{exact:true}).fill('Shirts');await catalogue.getByRole('button',{name:'Save category',exact:true}).click();await expect(catalogue.getByRole('button',{name:'Edit Shirts'})).toBeVisible();
  await catalogue.getByRole('button',{name:'Brands',exact:true}).click();await catalogue.getByLabel('Brand name',{exact:true}).fill('House label');await catalogue.getByRole('button',{name:'Save brand',exact:true}).click();await expect(catalogue.getByRole('button',{name:'Edit House label'})).toBeVisible();
  await catalogue.getByRole('button',{name:'Products',exact:true}).click();
  await catalogue.getByLabel('Catalogue branch').selectOption({label:'Stock branch'});
  await catalogue.getByRole('button',{name:'Add product',exact:true}).click();
  const editor=catalogue.getByRole('form',{name:'Add product',exact:true});await editor.getByRole('button',{name:'Save product',exact:true}).click();expect(await editor.getByLabel('Product name').evaluate((input: HTMLInputElement)=>input.validity.valid)).toBe(false);
  await editor.getByLabel('Product name').fill('Cotton summer shirt');await editor.getByLabel('Style code').fill('COTTON-01');await editor.getByLabel('Product description').fill('Everyday cotton shirt');await editor.getByLabel('HSN metadata').fill('6205');
  await editor.getByLabel('Category',{exact:true}).selectOption({label:'Shirts'});await editor.getByLabel('Brand',{exact:true}).selectOption({label:'House label'});
  await editor.getByLabel('Variant 1 SKU',{exact:true}).fill('COTTON-S-RED');await editor.getByLabel('Variant 1 Size',{exact:true}).fill('S');await editor.getByLabel('Variant 1 Colour',{exact:true}).fill('RED');await editor.getByLabel('Variant 1 Cost price',{exact:true}).fill('50.123456');await editor.getByLabel('Variant 1 Selling price',{exact:true}).fill('99.50');await editor.getByLabel('Variant 1 MRP',{exact:true}).fill('149');await editor.getByLabel('Variant 1 Barcode aliases',{exact:true}).fill('00001234\nALIAS-RED');
  await editor.getByRole('button',{name:'Add variant row'}).click();await editor.getByLabel('Variant 2 SKU',{exact:true}).fill('COTTON-L-BLUE');await editor.getByLabel('Variant 2 Size',{exact:true}).fill('L');await editor.getByLabel('Variant 2 Colour',{exact:true}).fill('BLUE');await editor.getByLabel('Variant 2 Selling price',{exact:true}).fill('120');await editor.getByLabel('Variant 2 MRP',{exact:true}).fill('160');
  await editor.getByRole('button',{name:'Save product',exact:true}).click();await expect(catalogue.getByRole('article',{name:'Product details'})).toBeVisible();await expect(catalogue.getByText('COTTON-S-RED',{exact:true})).toBeVisible();await expect(catalogue.getByText('COTTON-L-BLUE',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy();
  await catalogue.getByRole('button',{name:'Branch stock for COTTON-S-RED',exact:true}).click();
  const stock=catalogue.getByRole('region',{name:'Stock for COTTON-S-RED'});
  await stock.getByLabel('Stock operation').selectOption('opening');
  await stock.getByLabel('Quantity',{exact:true}).fill('10');await stock.getByLabel('Reason',{exact:true}).fill('Opening rack count');
  await stock.getByRole('button',{name:'Save stock'}).click();
  await expect(stock.getByText('On hand: 10',{exact:true})).toBeVisible();
  await stock.getByLabel('Stock operation').selectOption('adjustment');
  await stock.getByLabel('Change in quantity').fill('-2');await stock.getByLabel('Reason',{exact:true}).fill('Damaged pieces');
  await stock.getByRole('button',{name:'Save stock'}).click();
  await expect(stock.getByText('On hand: 8',{exact:true})).toBeVisible();
  await stock.getByRole('textbox',{name:'Reorder level',exact:true}).fill('8');
  await stock.getByRole('button',{name:'Save reorder level',exact:true}).click();
  await expect(stock.getByText('Low stock',{exact:true})).toBeVisible();
  await catalogue.getByText('Import opening stock',{exact:true}).click();
  await catalogue.getByLabel('Opening stock CSV',{exact:true}).fill('sku,quantity\nCOTTON-L-BLUE,4');
  await catalogue.getByRole('button',{name:'Preview rows',exact:true}).click();
  await expect(catalogue.getByText('COTTON-L-BLUE: 4',{exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'Apply opening stock',exact:true}).click();
  await expect(catalogue.getByText('Imported 1 opening stock rows.',{exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'Branch stock for COTTON-L-BLUE',exact:true}).click();
  await expect(catalogue.getByRole('region',{name:'Stock for COTTON-L-BLUE'}).getByText('On hand: 4',{exact:true})).toBeVisible();
  await catalogue.getByText('Preview catalogue CSV',{exact:true}).click();
  await catalogue.getByRole('button',{name:'Use example CSV',exact:true}).click();
  await catalogue.getByRole('button',{name:'Check catalogue file',exact:true}).click();
  await expect(catalogue.getByText('No issues found. Nothing was saved.',{exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'Create styles and variants',exact:true}).click();
  await expect(catalogue.getByText('Created 1 style and 1 variant.',{exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'Barcode label for COTTON-S-RED',exact:true}).click();
  const label=page.getByRole('dialog',{name:'Variant barcode label'});
  await expect(label.getByRole('img',{name:'Barcode 00001234',exact:true})).toBeVisible();
  expect(await label.locator('svg rect').count()).toBeGreaterThan(2);
  await label.getByLabel('Barcode to print').selectOption('ALIAS-RED');
  await expect(label.getByRole('img',{name:'Barcode ALIAS-RED',exact:true})).toBeVisible();
  await label.getByRole('button',{name:'Close label',exact:true}).click();
  await expect(label).toHaveCount(0);
  await catalogue.getByText('Checkout preview',{exact:true}).click();
  await catalogue.getByLabel('Scan or enter SKU or barcode',{exact:true}).fill('00001234');
  await catalogue.getByRole('button',{name:'Find item',exact:true}).click();
  await catalogue.getByLabel('Quantity for COTTON-S-RED',{exact:true}).fill('2');
  await catalogue.getByRole('button',{name:'Preview cart total',exact:true}).click();
  await expect(catalogue.getByText('Catalogue subtotal: ₹199.00 for 2 items. No invoice issued.',{exact:true})).toBeVisible();
  await catalogue.getByLabel('Cart label',{exact:true}).fill('Counter 2');
  await catalogue.getByRole('button',{name:'Hold cart',exact:true}).click();
  await expect(catalogue.getByText('Cart held. Stock was not reserved.',{exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'Clear current preview',exact:true}).click();
  await catalogue.getByRole('button',{name:'Load held carts',exact:true}).click();
  await catalogue.getByRole('button',{name:'Resume Counter 2',exact:true}).click();
  await expect(catalogue.getByLabel('Quantity for COTTON-S-RED',{exact:true})).toHaveValue('2');
  await catalogue.getByRole('button',{name:'Discard held cart',exact:true}).click();
  await catalogue.getByRole('button',{name:'Confirm discard',exact:true}).click();
  await expect(catalogue.getByText('Held cart discarded.',{exact:true})).toBeVisible();
  await catalogue.getByLabel('Product image',{exact:true}).setInputFiles({name:'tiny.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')});
  await expect(catalogue.getByRole('img',{name:'Cotton summer shirt'})).toBeVisible();
  await catalogue.getByRole('button',{name:'Edit variant COTTON-S-RED',exact:true}).click();const variant=catalogue.getByRole('form',{name:'Variant management'});await variant.getByLabel('Variant Cost price',{exact:true}).fill('49.000001');await variant.getByRole('button',{name:'Save variant',exact:true}).click();await expect(catalogue.getByText(/Cost ₹49.000001/)).toBeVisible();
  await catalogue.getByRole('button',{name:'Add size / colour variant',exact:true}).click();await variant.getByLabel('Variant SKU',{exact:true}).fill('COTTON-M-GREEN');await variant.getByLabel('Variant Size',{exact:true}).fill('M');await variant.getByLabel('Variant Colour',{exact:true}).fill('GREEN');await variant.getByRole('button',{name:'Save variant',exact:true}).click();await expect(catalogue.getByText('COTTON-M-GREEN',{exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'Edit product',exact:true}).click();const edit=catalogue.getByRole('form',{name:'Edit product'});await edit.getByLabel('Product name').fill('Updated cotton shirt');await edit.getByRole('button',{name:'Save product',exact:true}).click();await expect(catalogue.getByRole('heading',{name:'Updated cotton shirt',exact:true})).toBeVisible();
  await page.reload();await expect(catalogue.getByRole('button',{name:'View Updated cotton shirt',exact:true})).toBeVisible(); // real cookie/session + persistent DB records
  await catalogue.getByRole('button',{name:'Reload shops',exact:true}).click();
  await expect(catalogue.getByRole('button',{name:'View Updated cotton shirt',exact:true})).toBeVisible(); // unchanged shop and first page still reload products
  await catalogue.getByLabel('Search products').fill('00001234');await catalogue.getByRole('button',{name:'Search',exact:true}).click();await expect(catalogue.getByRole('button',{name:'View Updated cotton shirt',exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'View Updated cotton shirt',exact:true}).click();await catalogue.getByRole('button',{name:'Edit product',exact:true}).click();await catalogue.getByLabel('Product active',{exact:true}).uncheck();await catalogue.getByRole('button',{name:'Save product',exact:true}).click();await expect(catalogue.getByRole('article',{name:'Product details'}).getByText('Inactive · COTTON-01',{exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'Edit product',exact:true}).click();await catalogue.getByLabel('Product active',{exact:true}).check();await catalogue.getByRole('button',{name:'Save product',exact:true}).click();
  await catalogue.getByRole('button',{name:'Categories',exact:true}).click();await catalogue.getByRole('button',{name:'Edit Shirts',exact:true}).click();await catalogue.getByLabel('Category name').fill('Clothing');await catalogue.getByLabel('Category active',{exact:true}).uncheck();await catalogue.getByRole('button',{name:'Save category',exact:true}).click();await expect(catalogue.getByRole('button',{name:'Edit Clothing',exact:true})).toBeVisible();
  await catalogue.getByRole('button',{name:'Brands',exact:true}).click();await catalogue.getByRole('button',{name:'Edit House label',exact:true}).click();await catalogue.getByLabel('Brand active',{exact:true}).uncheck();await catalogue.getByRole('button',{name:'Save brand',exact:true}).click();
  const staffContext=await browser.newContext();try{const staff=await staffContext.newPage();await staff.goto('/');await staff.getByRole('button',{name:'Create owner account',exact:true}).click();await staff.getByLabel('Email address').fill(staffEmail);await staff.getByLabel('Password',{exact:true}).fill(password);await staff.getByRole('button',{name:'Create account',exact:true}).click();await expect(staff.getByRole('heading',{name:'Set up your business'})).toBeVisible();}finally{await staffContext.close();}
  await page.getByLabel('Staff email').fill(staffEmail);await page.getByLabel('Staff name').fill('Catalogue cashier');await page.getByLabel('Catalogue shop: all branches',{exact:true}).check();await page.getByRole('button',{name:'Save staff access',exact:true}).click();await expect(page.getByRole('button',{name:'Edit access for Catalogue cashier',exact:true})).toBeVisible();
  const cashierContext=await browser.newContext();try{
   const cashier=await cashierContext.newPage();await cashier.goto('/');await cashier.getByLabel('Email address').fill(staffEmail);await cashier.getByLabel('Password',{exact:true}).fill(password);await cashier.getByRole('button',{name:'Sign in',exact:true}).click();
   const readOnly=cashier.getByRole('region',{name:'Product catalogue',exact:true});await expect(readOnly.getByRole('button',{name:'View Updated cotton shirt',exact:true})).toBeVisible();await expect(readOnly.getByRole('button',{name:'Add product',exact:true})).toHaveCount(0);await expect(readOnly.getByRole('button',{name:'Categories',exact:true})).toHaveCount(0);
   await readOnly.getByRole('button',{name:'View Updated cotton shirt',exact:true}).click();await expect(readOnly.getByText('COTTON-S-RED',{exact:true})).toBeVisible();await expect(readOnly.getByText(/Cost ₹/)).toHaveCount(0);await expect(readOnly.getByRole('button',{name:'Edit product',exact:true})).toHaveCount(0);
   await readOnly.getByRole('button',{name:'Branch stock for COTTON-S-RED',exact:true}).click();
   const cashierStock=readOnly.getByRole('region',{name:'Stock for COTTON-S-RED'});
   await expect(cashierStock.getByText('On hand: 8',{exact:true})).toBeVisible();
   await expect(cashierStock.getByText('Low stock',{exact:true})).toBeVisible();
   await expect(cashierStock.getByRole('button',{name:'Save reorder level',exact:true})).toHaveCount(0);
   await expect(cashierStock.getByRole('button',{name:'Save stock'})).toHaveCount(0);
   await expect(cashierStock.getByText('Recent stock activity')).toHaveCount(0);
  }finally{await cashierContext.close();}
 }finally{
  const db=new pg.Client({connectionString:url});await db.connect();
  try{
   const tenants=(await db.query('SELECT tenant_id FROM public.memberships WHERE identity_id IN (SELECT id FROM auth.identity_accounts WHERE normalised_email=$1)',[email])).rows;
   for(const{tenant_id:tenant}of tenants){
    const images=(await db.query('SELECT id FROM public.product_images WHERE tenant_id=$1',[tenant])).rows;for(const image of images)await removeUncommittedImage(tenant,image.id).catch(()=>{});
    await db.query('BEGIN');await db.query('UPDATE public.products SET image_id=NULL WHERE tenant_id=$1',[tenant]);
    for(const table of ['auth.pos_hold_events','auth.pos_held_carts','auth.catalogue_csv_batches','auth.stock_reorder_levels','auth.branch_stock_events','auth.branch_stock','auth.catalogue_events','public.product_images','public.variant_barcodes','public.catalogue_prices','public.product_variants','public.product_shops','public.products','public.categories','public.brands','auth.access_events','public.membership_sessions','public.membership_roles','public.membership_scopes','public.branches','public.shops','public.memberships','public.roles'])await db.query(`DELETE FROM ${table} WHERE tenant_id=$1`,[tenant]);await db.query('DELETE FROM public.tenants WHERE id=$1',[tenant]);await db.query('COMMIT');
   }
   for(const address of [email,staffEmail]){const identities=(await db.query('SELECT id FROM auth.identity_accounts WHERE normalised_email=$1',[address])).rows;for(const{id}of identities){await db.query('DELETE FROM auth.password_resets WHERE identity_id=$1',[id]);await db.query('DELETE FROM auth.identity_sessions WHERE identity_id=$1',[id]);await db.query('DELETE FROM auth.identity_accounts WHERE id=$1',[id]);}}
  }finally{await db.end();}
 }
});
