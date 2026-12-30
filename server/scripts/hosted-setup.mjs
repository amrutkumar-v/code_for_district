// Prepares an external PostgreSQL/PostGIS database for the hosted SYNTHETIC demonstration.
// 1. Put the database owner's connection string in server/.data/hosted/database-url.txt (ignored by git).
// 2. node server/scripts/hosted-setup.mjs   (needs `npm run server:build` first)
// It creates the secrets once, applies migrations, seeds sample accounts into an empty database and
// writes render.env (paste into the host) and accounts.json (private handover) next to the input.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { migrate } from './migrate.mjs';

const DIR = 'server/.data/hosted';
const read = (file) => Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));

const owner = new URL(readFileSync(`${DIR}/database-url.txt`, 'utf8').trim().replace(/^psql\s+/, '').replace(/^['"]|['"]$/g, ''));
owner.hostname = owner.hostname.replace('-pooler.', '.'); // migrations and row-level security use a direct connection
owner.searchParams.delete('channel_binding');

if (!existsSync(`${DIR}/render.env`)) {
  const roleUrl = (role) => {
    const url = new URL(owner);
    url.username = role;
    url.password = randomBytes(24).toString('hex');
    return url.toString();
  };
  writeFileSync(`${DIR}/render.env`, [
    `ECP_ENGINE_DATABASE_URL=${roleUrl('ecp_engine')}`,
    `ECP_READER_DATABASE_URL=${roleUrl('ecp_reader')}`,
    `ECP_MFA_KEY=${randomBytes(32).toString('base64')}`,
    `ECP_URL_SECRET=${randomBytes(32).toString('hex')}`,
    '',
  ].join('\n'));
}
const secrets = read(`${DIR}/render.env`);
const env = { ...secrets, ECP_ADMIN_DATABASE_URL: owner.toString() };
await migrate(env);

const client = new pg.Client({ connectionString: env.ECP_ADMIN_DATABASE_URL });
await client.connect();
const { rows } = await client.query('select count(*)::int as n from ecp.users');
await client.end();
if (rows[0].n) {
  console.log(`Database already has ${rows[0].n} accounts; not seeded again.`);
} else {
  execFileSync(process.execPath, ['server/dist/seed.js'], {
    stdio: 'inherit',
    env: { ...process.env, ...secrets, ECP_ENVIRONMENT: 'sample', ECP_ACCOUNTS_FILE: `${DIR}/accounts.json` },
  });
}
console.log(`Ready. Host variables: ${DIR}/render.env  Accounts: ${DIR}/accounts.json`);
