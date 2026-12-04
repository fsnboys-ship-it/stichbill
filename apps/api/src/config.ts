import { X509Certificate } from 'node:crypto';
import { z } from 'zod';
const schema = z.object({
  APP_ENV: z.enum(['development', 'test']).default('development'),
  API_HOST: z.literal('127.0.0.1').default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1024).max(65535).default(3001),
  DATABASE_URL: z.string().min(1),
  ALLOW_MIGRATIONS: z.enum(['true', 'false']).default('false'),
});
type LocalConfig = z.infer<typeof schema>;
export type ProductionConfig = Pick<LocalConfig, 'DATABASE_URL'> & {
  APP_ENV: 'production';
  APP_ORIGIN: string;
  SUPABASE_CA_CERT: string;
};
export type AppConfig = LocalConfig | ProductionConfig;

export function readProductionConfig(env: NodeJS.ProcessEnv = process.env): ProductionConfig {
  const databaseUrl = env.DATABASE_URL ?? '';
  const origin = env.APP_ORIGIN ?? '';
  const ca = env.SUPABASE_CA_CERT ?? '';
  const project = env.SUPABASE_PROJECT_REF ?? '';
  try {
    const url = new URL(databaseUrl);
    const appUrl = new URL(origin);
    if (env.APP_ENV !== 'production' || !/^[a-z]{20}$/.test(project) ||
      url.protocol !== 'postgresql:' || !/^aws-\d+-[a-z]{2}-[a-z0-9-]+-\d+\.pooler\.supabase\.com$/.test(url.hostname) ||
      url.port !== '6543' || url.pathname !== '/stichbill_prod' || url.username !== `stichbill_prod_runtime.${project}` ||
      !/^[a-f0-9]{48}$/.test(url.password) || url.search || url.hash ||
      appUrl.protocol !== 'https:' || appUrl.origin !== origin || !new X509Certificate(ca).ca) {
      throw new Error();
    }
  } catch {
    throw new Error('Invalid production configuration. Check the HTTPS origin and restricted Supabase Postgres settings.');
  }
  return { APP_ENV: 'production', DATABASE_URL: databaseUrl, APP_ORIGIN: origin, SUPABASE_CA_CERT: ca };
}
export function validateLocalDatabaseUrl(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('DATABASE_URL must be a valid local PostgreSQL URL'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      !/^\/stichbill_(dev|test(?:_security_[a-f0-9]{8})?)$/.test(url.pathname) ||
      !url.username || !url.password || url.search || url.hash) {
    throw new Error('Only dedicated local stichbill_dev/stichbill_test PostgreSQL databases are permitted');
  }
  if (decodeURIComponent(url.password) === 'replace-with-local-password') {
    throw new Error('Replace the example database password using npm run setup:env');
  }
  return value;
}
export function readConfig(env: NodeJS.ProcessEnv = process.env): LocalConfig {
  const result = schema.safeParse(env);
  if (!result.success) throw new Error(`Invalid environment fields: ${result.error.issues.map(i => i.path.join('.')).join(', ')}`);
  validateLocalDatabaseUrl(result.data.DATABASE_URL);
  return result.data;
}
