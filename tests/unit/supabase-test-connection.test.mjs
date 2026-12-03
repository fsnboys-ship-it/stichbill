import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getCACertificates} from 'node:tls';
import {readConfig} from '../../apps/api/dist/config.js';
import {readSupabaseTestConnection,validateSupabaseTestDatabaseUrl} from '../../apps/api/dist/database/supabase-test-connection.js';
const ref='abcdefghijklmnopqrst',cert=getCACertificates('bundled')[0];
const direct=`postgresql://stichbill_test_runtime:fixture-test-only@db.${ref}.supabase.co:5432/stichbill_test`;
const session='aws-0-ap-south-1.pooler.supabase.com';
const target={projectRef:ref,ca:cert,role:'runtime'};
test('Supabase preflight accepts only an explicit isolated test target',()=>{
  const info=readSupabaseTestConnection({APP_ENV:'test',SUPABASE_TEST_PROJECT_REF:ref,SUPABASE_TEST_CA_CERT:cert,SUPABASE_TEST_DATABASE_URL:direct});
  assert.equal(info.url,direct);assert.equal(info.target.role,'runtime');
  assert.throws(()=>readConfig({APP_ENV:'test',DATABASE_URL:direct}),/Only dedicated local/);
  assert.throws(()=>readSupabaseTestConnection({APP_ENV:'development',SUPABASE_TEST_PROJECT_REF:ref,SUPABASE_TEST_CA_CERT:cert,SUPABASE_TEST_DATABASE_URL:direct}),/explicit Supabase test/);
});
test('requires exact Supabase host, database, session port, role and a trusted CA',()=>{
  const pooled=`postgresql://stichbill_test_runtime.${ref}:fixture-test-only@${session}:5432/stichbill_test`;
  assert.equal(validateSupabaseTestDatabaseUrl(pooled,{...target,sessionPoolerHost:session}),pooled);
  for(const url of [pooled,direct.replace('/stichbill_test','/postgres'),direct.replace(':5432',':6543'),
    direct.replace('stichbill_test_runtime','postgres'),direct.replace('supabase.co','supabase.co.example.test'),
    direct+'?sslmode=disable',direct+'?options=unsafe',direct+'#other']){
    assert.throws(()=>validateSupabaseTestDatabaseUrl(url,target),error=>!error.message.includes('fixture-test-only'));
  }
  assert.throws(()=>validateSupabaseTestDatabaseUrl(direct,{...target,ca:'not a certificate'}),/trusted certificate/);
  assert.throws(()=>validateSupabaseTestDatabaseUrl(pooled.replace(ref,'abcdefghijklmnopqrzz'),{...target,sessionPoolerHost:session}),/matching restricted role/);
});
