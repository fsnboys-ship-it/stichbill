# Supabase test connection, read-only preflight

Stichbill's runtime, local bootstrap, and migration commands remain local-only.
The optional `npm run db:check:supabase-test` checks a separately provisioned,
empty PostgreSQL test database without applying SQL migrations or modifying
the Supabase project's `postgres` database, Auth, or Data API.

- Set `APP_ENV=test`, `SUPABASE_TEST_PROJECT_REF`, and
  `SUPABASE_TEST_CA_CERT` (PEM from the dashboard). Supply
  `SUPABASE_TEST_DATABASE_URL` as a secret environment variable, never in Git
  or chat. Use port 5432, database `stichbill_test`, and the restricted
  `stichbill_test_runtime` role. Do not use the built-in `postgres` account.
- A direct database hostname must match the project reference. For an
  IPv4-only environment, use the exact **Session pooler** hostname provided
  by the dashboard, specify it as `SUPABASE_TEST_SESSION_POOLER_HOST`, and
  use the pooler's project-qualified username. Never guess the host or use
  its transaction pooler port. The connection requires hostname and CA
  verification and rejects URL query overrides. See [Supabase connection
  options](https://supabase.com/docs/guides/database/connecting-to-postgres).
- The script starts a read-only transaction, confirms database and login
  identity, and uses the unchanged readiness checks. A successful wire
  connection is not the same as a compatible database. In particular,
  Stichbill's current checks expect a distinct superuser database owner
  and two restricted roles. A managed non-superuser owner will fail this
  preflight. Do not bypass the check, change the platform-owned default
  database, or use elevated credentials as the app runtime to make it pass.

A managed-database readiness profile still needs review and verification with
dedicated synthetic test fixtures before applying any app migration remotely.
