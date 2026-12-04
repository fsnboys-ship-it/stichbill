import { X509Certificate } from 'node:crypto';

export type SupabaseTestConnection = Readonly<{
  projectRef: string;
  ca: string;
  sessionPoolerHost?: string;
  role: 'runtime';
}>;

export function readSupabaseTestConnection(env: NodeJS.ProcessEnv = process.env): {url:string; target:SupabaseTestConnection} {
  const ref=env.SUPABASE_TEST_PROJECT_REF, ca=env.SUPABASE_TEST_CA_CERT, url=env.SUPABASE_TEST_DATABASE_URL;
  if (env.APP_ENV !== 'test' || !ref || !ca || !url) throw new Error('Set explicit Supabase test connection settings; application runtime remains local.');
  const target:SupabaseTestConnection = {
    role:'runtime', projectRef:ref, ca,
    ...(env.SUPABASE_TEST_SESSION_POOLER_HOST ? {sessionPoolerHost:env.SUPABASE_TEST_SESSION_POOLER_HOST} : {}),
  };
  return {url:validateSupabaseTestDatabaseUrl(url,target), target};
}

export function validateSupabaseTestDatabaseUrl(value: string, target: SupabaseTestConnection): string {
  const fail = () => new Error('Use the isolated Supabase stichbill_test database, the matching restricted role, and a trusted certificate.');
  let url: URL;
  try { url = new URL(value); } catch { throw fail(); }
  const ref = target.projectRef;
  const pooler = target.sessionPoolerHost;
  if (!/^[a-z]{20}$/.test(ref) || (pooler && !/^aws-[0-9]{1,3}-[a-z]{2}-[a-z0-9-]+-[0-9]+\.pooler\.supabase\.com$/.test(pooler)) ||
      target.role !== 'runtime') throw fail();
  const isDirect = url.hostname === `db.${ref}.supabase.co`;
  const isPooler = pooler !== undefined && url.hostname === pooler;
  const user = `stichbill_test_${target.role}`;
  const expectedUser = isPooler ? `${user}.${ref}` : user;
  if ((!isDirect && !isPooler) || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.port !== '5432' || url.pathname !== '/stichbill_test' ||
      url.username !== expectedUser || !url.password || url.search || url.hash) throw fail();
  try {
    const password = decodeURIComponent(url.password);
    if (!password || /replace-with|your-password/i.test(password)) throw fail();
    if (!/^-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----\s*$/.test(target.ca.trim()) ||
        target.ca.length > 32_000 || !new X509Certificate(target.ca).ca) throw fail();
  } catch { throw fail(); }
  return value;
}
