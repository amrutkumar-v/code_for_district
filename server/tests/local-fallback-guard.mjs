// No Docker or real credentials required. Commands are mocked in an isolated temporary directory.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), 'ecp-fallback-test-'));
const localEnv = [
  'ECP_ENVIRONMENT=sample', 'ECP_DB_PORT=55432',
  ...['ADMIN','ENGINE','READER'].map((role) => 'ECP_' + role + '_DATABASE_URL=postgres://mock:mock@127.0.0.1:55432/postgres'),
  'ECP_EVIDENCE_DIR=server/.data/evidence', 'ECP_PORT=8797',
  'ECP_MFA_KEY=mock', 'ECP_URL_SECRET=mock', '',
].join('\n');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ECP_')));
env.PATH = path.join(scratch, 'bin') + path.delimiter + env.PATH;
function put(file, value) { writeFileSync(path.join(scratch, file), value); }
function reset(overrides = {}) {
  return spawnSync('sh', ['server/scripts/reset-sample.sh'], { cwd: scratch, env: {...env, ...overrides}, encoding: 'utf8' });
}
try {
  for (const dir of ['bin', 'server/scripts', 'server/.data/hosted', 'server/.data/evidence']) mkdirSync(path.join(scratch, dir), { recursive: true });
  for (const file of ['reset-sample.sh', 'assert-local-sample.mjs']) copyFileSync(path.join(root, 'server/scripts', file), path.join(scratch, 'server/scripts', file));
  for (const cmd of ['docker', 'npm']) {
    writeFileSync(path.join(scratch, 'bin', cmd), '#!/bin/sh\nprintf "%s %s\\n" "' + cmd + '" "$*" >> commands.log\n', { mode: 0o755 });
  }
  put('server/.data/hosted/accounts.json', 'hosted dummy marker');
  put('server/.data/hosted/runtime.env', 'hosted dummy marker');
  put('server/.data/evidence/photo.jpg', 'local dummy marker');
  put('server/.accounts.json', 'local dummy marker');

  put('server/.env', localEnv.replace('127.0.0.1:55432', 'hosted.invalid:5432'));
  assert.notEqual(reset().status, 0);
  assert.equal(existsSync(path.join(scratch, 'commands.log')), false);
  console.log('PASS remote DB refused before Docker or cleanup');

  put('server/.env', localEnv);
  assert.notEqual(reset({ECP_ENGINE_DATABASE_URL:'postgres://mock:mock@hosted.invalid/db'}).status, 0);
  assert.equal(existsSync(path.join(scratch, 'commands.log')), false);
  console.log('PASS conflicting inherited DB URL refused');
  assert.notEqual(reset({ECP_DB_CONTAINER:'unrelated-project'}).status, 0);
  assert.equal(existsSync(path.join(scratch, 'commands.log')), false);
  console.log('PASS unrelated Docker container refused');

  const result = reset({ ECP_ACCOUNTS_FILE: 'server/.data/hosted/accounts.json' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(path.join(scratch, 'server/.data/hosted/accounts.json'), 'utf8'), 'hosted dummy marker');
  assert.equal(readFileSync(path.join(scratch, 'server/.data/hosted/runtime.env'), 'utf8'), 'hosted dummy marker');
  assert.equal(existsSync(path.join(scratch, 'server/.accounts.json')), false);
  assert.equal(existsSync(path.join(scratch, 'server/.data/evidence/photo.jpg')), false);
  assert.match(readFileSync(path.join(scratch, 'commands.log'),'utf8'), /npm run server:seed/);
  console.log('PASS local evidence/credentials reset; hosted files preserved');
} finally {
  rmSync(scratch, {recursive:true,force:true});
}
