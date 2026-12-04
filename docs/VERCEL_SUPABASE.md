# Vercel and Supabase deployment

The Vercel project builds the Vite frontend and the NestJS API from the repository root. Both use the production domain. The browser sends the existing HTTPS session and CSRF cookies to the API on the same origin.

Supabase hosts a dedicated PostgreSQL database named `stichbill_prod`. Owner accounts use Stichbill's existing email and password flow. The `auth` schema inside `stichbill_prod` belongs to Stichbill. Supabase's own Auth and Data API operate on the separate `postgres` database.

## Vercel production settings

- `APP_ENV` is `production`.
- `APP_ORIGIN` is the canonical HTTPS origin without a trailing slash. Use that domain for sign-in and business setup.
- `SUPABASE_PROJECT_REF` is the project's reference.
- `SUPABASE_CA_CERT` is Supabase's PEM root certificate.
- `DATABASE_URL` is a sensitive production variable. Use the project's Supavisor transaction pooler on port 6543 with the `stichbill_prod_runtime.<project-ref>` login and the `stichbill_prod` database.

The API verifies the database role, grants, policies and functions before accepting requests. Vercel builds and API startup perform no database writes to install or upgrade the schema. Use the database owner for provisioning and the database-specific migrator for reviewed SQL. Keep both credentials out of the Vercel project. The database owner is a NOLOGIN role during normal operation.

## Initialize the Stichbill database from a trusted terminal

This project already has the `stichbill_prod` database and the database-specific roles. Run the following from the repository root with Node.js and `psql` installed. Use the existing Supabase PostgreSQL database password when `psql` prompts.

```sh
curl -fsSLo supabase-ca.crt https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt
node scripts/prepare-supabase.mjs | psql "host=aws-1-ap-south-1.pooler.supabase.com port=5432 dbname=stichbill_prod user=postgres.wwtpmnwkytavrvkjgbdd sslmode=verify-full sslrootcert=supabase-ca.crt" -W -f -
```

In Windows PowerShell, use `curl.exe`. The setup succeeds when `psql` prints `COMMIT`. It verifies the target, installs the reviewed migrations in one transaction and removes the temporary role memberships.

## Current hosted features

Create an owner account from the sign-in page, then enter the business and owner names. Password recovery email requires a delivery provider. The hosted sign-in page hides the recovery link until delivery is configured. Catalogue image uploads currently use the local filesystem and require persistent storage before they can be used on Vercel.
