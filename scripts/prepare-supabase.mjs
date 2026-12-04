import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const directory = new URL('../database/migrations/', import.meta.url);
export async function readSetupSql() {
  const migrations = (await readdir(directory)).filter(name => name.endsWith('.sql')).sort();
  if (migrations.length === 0 || migrations.some(name => !/^\d{14}_[a-z0-9_]+\.sql$/.test(name))) {
    throw new Error('Expected the reviewed Stichbill migration files.');
  }

  let setup = `BEGIN;
DO $bootstrap$
BEGIN
  IF current_database() <> 'stichbill_prod' OR session_user <> 'postgres'
     OR NOT EXISTS (
       SELECT FROM pg_database
       WHERE datname = current_database() AND datdba = to_regrole('stichbill_prod_owner')
     ) THEN
    RAISE EXCEPTION 'Use the project administrator on the dedicated Stichbill production database';
  END IF;
END
$bootstrap$;
SELECT pg_advisory_xact_lock(731003, 2);
SET LOCAL ROLE stichbill_prod_owner;
REVOKE ALL ON DATABASE stichbill_prod FROM PUBLIC;
GRANT CONNECT ON DATABASE stichbill_prod TO stichbill_prod_runtime, stichbill_prod_migrator;
GRANT CREATE ON DATABASE stichbill_prod TO stichbill_prod_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO stichbill_prod_migrator;
SET LOCAL ROLE stichbill_prod_migrator;
GRANT USAGE ON SCHEMA public TO stichbill_prod_runtime;
CREATE TABLE public.migration_history (
  version text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
);
`;

  for (const name of migrations) {
    const source = await readFile(new URL(name, directory), 'utf8');
    const checksum = createHash('sha256').update(source).digest('hex');
    setup += `${source}\nINSERT INTO public.migration_history(version, checksum) VALUES ('${name}', '${checksum}');\n`;
  }

  return setup + `RESET ROLE;
REVOKE stichbill_prod_migrator FROM stichbill_prod_owner GRANTED BY postgres;
REVOKE stichbill_prod_owner FROM postgres GRANTED BY postgres;
COMMIT;
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write('\\set ON_ERROR_STOP on\n' + await readSetupSql());
}
