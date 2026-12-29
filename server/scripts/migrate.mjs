// Applies pending migrations, once each, and sets the two application roles' passwords.
//   node --env-file=server/.env server/scripts/migrate.mjs
// Needs ECP_ADMIN_DATABASE_URL (a database owner that may create roles and extensions; no superuser
// required) and the engine/reader URLs whose passwords the roles should have. Migrations only move
// forward: to roll back, restore the dump taken before migrating (docs/phase22/SETUP_AND_DEPLOYMENT.md).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import pg from 'pg';

const DIR = new URL('../migrations/', import.meta.url);

export async function migrate(env, log = console.log) {
  for (const name of ['ECP_ADMIN_DATABASE_URL', 'ECP_ENGINE_DATABASE_URL', 'ECP_READER_DATABASE_URL']) {
    if (!env[name]) throw new Error(`${name} is required.`);
  }
  const client = new pg.Client({ connectionString: env.ECP_ADMIN_DATABASE_URL });
  await client.connect();
  try {
    // Two instances starting together must not migrate at once.
    await client.query(`select pg_advisory_lock(hashtext('ecp-migrations'))`);
    await client.query('create schema if not exists ecp_ops');
    await client.query('create table if not exists ecp_ops.schema_migrations (name text primary key, sha256 text not null, applied_at timestamptz not null default now())');
    const done = new Map((await client.query('select name, sha256 from ecp_ops.schema_migrations')).rows.map((r) => [r.name, r.sha256]));
    for (const file of readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = readFileSync(new URL(file, DIR), 'utf8').replace(/\r\n/g, '\n');
      const sha = createHash('sha256').update(sql).digest('hex');
      if (done.has(file)) {
        if (done.get(file) !== sha) throw new Error(`${file} changed after it was applied. Add a new migration instead.`);
        continue;
      }
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into ecp_ops.schema_migrations (name, sha256) values ($1, $2)', [file, sha]);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw new Error(`${file}: ${err.message}`);
      }
      log('applied', file);
    }
    for (const [role, url] of [['ecp_engine', env.ECP_ENGINE_DATABASE_URL], ['ecp_reader', env.ECP_READER_DATABASE_URL]]) {
      const password = decodeURIComponent(new URL(url).password);
      if (!password) throw new Error(`The ${role} connection URL has no password.`);
      await client.query(`alter role ${role} password ${client.escapeLiteral(password)}`);
    }
  } finally {
    await client.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await migrate(process.env);
  console.log('Database ready.');
}
