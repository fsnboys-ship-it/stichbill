import { sql } from 'kysely';
import { createDatabase } from './connection.js';
import { readSupabaseTestConnection } from './supabase-test-connection.js';
import { inspectSecurity, validateSecurity } from './security.js';

async function run() {
  let info;
  try { info=readSupabaseTestConnection(); }
  catch { console.error('Explicit test-only Supabase connection settings are missing or invalid. No database was contacted.');process.exitCode=1;return; }
  const db=createDatabase(info.url,info.target);
  try {
    const result=await db.transaction().execute(async trx=>{
      await sql`set transaction read only`.execute(trx);
      await sql`set local search_path = pg_catalog`.execute(trx);
      const {rows}=await sql<{database:string;role:string}>`select current_database() as database,current_user as role`.execute(trx);
      if(rows[0]?.database!=='stichbill_test'||rows[0].role!=='stichbill_test_runtime')return 'identity_mismatch';
      const snapshot=await inspectSecurity(trx);
      if(!snapshot.adminSafe)return 'database_owner_incompatible';
      try { validateSecurity(snapshot,'ready'); }
      catch { return 'not_ready'; }
      return 'compatible';
    });
    if(result==='compatible'){console.log('Connected over verified TLS. The isolated test database passed Stichbill’s existing readiness checks.');return;}
    if(result==='identity_mismatch')console.error('Connected, but the database or restricted runtime role did not match. No changes made.');
    else if(result==='database_owner_incompatible')console.error('Connected, but the managed database owner does not meet the current verified readiness model. No changes made.');
    else console.error('Connected, but the isolated database did not pass the current readiness checks. No changes made.');
    process.exitCode=1;
  } catch {
    console.error('Could not verify the isolated Supabase test connection. Check endpoint reachability, restricted role, and CA certificate. No credentials are logged.');
    process.exitCode=1;
  } finally { await db.destroy(); }
}

await run();
