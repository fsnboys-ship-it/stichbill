import { readFile } from 'node:fs/promises';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { Client } from 'pg';
import { readSetupSql } from './prepare-supabase.mjs';

async function readPassword() {
  if (!stdin.isTTY) throw new Error('Open an interactive terminal to enter your Supabase database password.');

  const silentOutput = new Writable({
    write(_chunk, _encoding, done) { done(); },
  });
  const readline = createInterface({ input: stdin, output: silentOutput, terminal: true });
  const canceled = new AbortController();
  readline.once('SIGINT', () => canceled.abort());
  try {
    stdout.write('Supabase database password: ');
    return await readline.question('', { signal: canceled.signal });
  } finally {
    readline.close();
    stdout.write('\n');
  }
}

async function main() {
  const sql = await readSetupSql();
  const ca = await readFile(new URL('./supabase-root-ca.pem', import.meta.url), 'utf8');
  const password = await readPassword();
  if (!password) throw new Error('Enter the current Supabase database password.');

  const client = new Client({
    host: 'aws-1-ap-south-1.pooler.supabase.com',
    port: 5432,
    database: 'stichbill_prod',
    user: 'postgres.wwtpmnwkytavrvkjgbdd',
    password,
    ssl: { ca, rejectUnauthorized: true },
    connectionTimeoutMillis: 10000,
  });
  try {
    await client.connect();
    const results = await client.query(sql);
    if (!Array.isArray(results) || results.at(-1)?.command !== 'COMMIT') {
      throw new Error('PostgreSQL did not confirm the setup transaction.');
    }
    console.log('COMMIT. Stichbill database setup is complete.');
  } finally {
    await client.end();
  }
}

try {
  await main();
} catch (error) {
  const message = error.name === 'AbortError' ? 'Setup canceled.'
    : error.code === '28P01' ? 'Supabase rejected the database password. Check it and run setup again.'
      : error.message;
  console.error(message);
  process.exitCode = 1;
}
