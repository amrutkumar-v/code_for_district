// Creates server/.env with random secrets, starts a local PostGIS database and applies migrations.
// Safe to re-run: migrations are additive and existing data is kept.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';

const ENV = 'server/.env';
const NAME = process.env.ECP_DB_CONTAINER ?? 'ecp-phase22-db';
const IMAGE = 'public.ecr.aws/supabase/postgres:17.6.1.171';
const hex = () => randomBytes(18).toString('hex');

if (!existsSync(ENV)) {
  const port = 55432;
  const [admin, engine, reader] = [hex(), hex(), hex()];
  writeFileSync(ENV, [
    'ECP_ENVIRONMENT=sample',
    `ECP_DB_PORT=${port}`,
    `ECP_ADMIN_DATABASE_URL=postgres://supabase_admin:${admin}@127.0.0.1:${port}/postgres`,
    `ECP_ENGINE_DATABASE_URL=postgres://ecp_engine:${engine}@127.0.0.1:${port}/postgres`,
    `ECP_READER_DATABASE_URL=postgres://ecp_reader:${reader}@127.0.0.1:${port}/postgres`,
    `ECP_MFA_KEY=${randomBytes(32).toString('base64')}`,
    `ECP_URL_SECRET=${hex()}`,
    'ECP_EVIDENCE_DIR=server/.data/evidence',
    'ECP_PORT=8797',
    'ECP_STATIC_DIR=dist-backend',
    '',
  ].join('\n'));
  console.log('Created server/.env');
}
const env = Object.fromEntries(readFileSync(ENV, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const password = (url) => new URL(url).password;
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();

const exists = docker('ps', '-a', '--filter', `name=^${NAME}$`, '--format', '{{.Names}}') === NAME;
if (!exists) {
  docker('run', '-d', '--name', NAME, '-e', `POSTGRES_PASSWORD=${password(env.ECP_ADMIN_DATABASE_URL)}`,
    '-p', `127.0.0.1:${env.ECP_DB_PORT}:5432`, '-v', `${NAME}_data:/var/lib/postgresql/data`, IMAGE);
} else docker('start', NAME);

let client;
for (let i = 0; ; i++) {
  client = new pg.Client({ connectionString: env.ECP_ADMIN_DATABASE_URL });
  try { await client.connect(); await client.query('select 1'); break; } catch (err) {
    await client.end().catch(() => {});
    if (i > 40) throw err;
    await new Promise((r) => setTimeout(r, 3000));
  }
}
for (const file of readdirSync('server/migrations').sort()) {
  await client.query(readFileSync(`server/migrations/${file}`, 'utf8'));
  console.log('applied', file);
}
await client.query(`alter role ecp_engine password '${password(env.ECP_ENGINE_DATABASE_URL).replace(/'/g, '')}'`);
await client.query(`alter role ecp_reader password '${password(env.ECP_READER_DATABASE_URL).replace(/'/g, '')}'`);
await client.end();
console.log('Database ready.');
