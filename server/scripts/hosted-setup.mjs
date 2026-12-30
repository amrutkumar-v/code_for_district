// Prepares an external PostgreSQL/PostGIS database for the hosted SYNTHETIC demonstration.
// 1. Use the Neon CLI's DATABASE_URL_UNPOOLED / DATABASE_URL, or put the database
//    owner's direct connection string in server/.data/hosted/database-url.txt (ignored by git).
// 2. node server/scripts/hosted-setup.mjs   (needs `npm run server:build` first)
// It creates the secrets once, applies migrations, seeds sample accounts into an empty database and
// writes render.env (paste into the host) and accounts.json (private handover) next to the input.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { migrate } from './migrate.mjs';

// Keep credentials and sample-account handover private even on a newly created directory.
process.umask(0o077);
const DIR = 'server/.data/hosted';
mkdirSync(DIR, { recursive: true, mode: 0o700 });
const read = (file) => Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));

const input = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL ||
  (existsSync(`${DIR}/database-url.txt`) ? readFileSync(`${DIR}/database-url.txt`, 'utf8') : '');
if (!input.trim()) throw new Error('Set DATABASE_URL_UNPOOLED or DATABASE_URL with neon env pull, or provide the private database-url.txt file.');
const owner = new URL(input.trim().replace(/^psql\s+/, '').replace(/^['"]|['"]$/g, ''));
owner.hostname = owner.hostname.replace('-pooler.', '.'); // migrations and row-level security use a direct connection
owner.searchParams.delete('channel_binding');
if (owner.hostname.endsWith('.neon.tech')) owner.searchParams.set('sslmode', 'verify-full');

if (!existsSync(`${DIR}/render.env`)) {
  // Never replace existing role passwords or the MFA encryption key if the original
  // private configuration has been lost. Check before generating anything.
  const preflight = new pg.Client({ connectionString: owner.toString(), connectionTimeoutMillis: 10000 });
  await preflight.connect();
  try {
    const { rows: [catalog] } = await preflight.query("select to_regclass('ecp.users') is not null as initialized");
    if (catalog.initialized) {
      const { rows: [counts] } = await preflight.query('select count(*)::int as n from ecp.users');
      if (counts.n > 0) throw new Error('This database already has accounts. Restore its original private render.env and MFA key; do not generate new secrets.');
    }
  } finally { await preflight.end(); }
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
for (const name of ['ECP_ENGINE_DATABASE_URL', 'ECP_READER_DATABASE_URL']) {
  const runtime = new URL(secrets[name]);
  if (runtime.hostname !== owner.hostname || runtime.port !== owner.port || runtime.pathname !== owner.pathname) {
    throw new Error('Existing hosted runtime credentials refer to another database; preserve them and use a separate checkout.');
  }
}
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
// This file is intentionally local-only; production HTTPS flags are supplied by the host.
writeFileSync(`${DIR}/runtime.env`, [
  ...Object.entries(secrets).map(([key, value]) => `${key}=${value}`),
  'ECP_ENVIRONMENT=sample', 'ECP_HOST=127.0.0.1', 'ECP_PORT=8797',
  'ECP_EVIDENCE_STORE=database', 'ECP_EVIDENCE_DIR=server/.data/hosted/evidence',
  'ECP_STATIC_DIR=dist-backend', 'ECP_SECURE_COOKIES=false', 'ECP_TRUST_PROXY=false', '',
].join('\n'), { mode: 0o600 });
console.log(`Ready. Host variables: ${DIR}/render.env  Accounts: ${DIR}/accounts.json`);
