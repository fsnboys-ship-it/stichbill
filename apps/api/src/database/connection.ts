import { Kysely, PostgresDialect } from 'kysely';
import { Pool } from 'pg';
import { validateLocalDatabaseUrl } from '../config.js';
import { validateSupabaseTestDatabaseUrl, type SupabaseTestConnection } from './supabase-test-connection.js';
import { assertDatabaseSecurity } from './security.js';
// Access queries use explicit typed SQL. Business CRUD is a later increment.
export type Database = Record<string, never>;
export function createDatabase(url: string, target?: SupabaseTestConnection): Kysely<Database> {
  if (target) validateSupabaseTestDatabaseUrl(url, target);
  else validateLocalDatabaseUrl(url);
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({
    connectionString: url, max: target ? 2 : 5, connectionTimeoutMillis: target ? 5000 : 2000,
    ...(target ? { ssl: { ca: target.ca, rejectUnauthorized: true } } : {}),
    idleTimeoutMillis: 10000, query_timeout: 2000, statement_timeout: 2000,
    application_name: target ? 'stichbill-supabase-test' : 'stichbill-development',
  }) }) });
}
export async function probeDatabase(db: Kysely<Database>): Promise<void> {
  await assertDatabaseSecurity(db, 'ready');
}
