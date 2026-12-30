// Fail closed before a destructive local-demo reset. Never print database URLs or keys.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

function reject(reason) {
  console.error('Refusing local sample reset: ' + reason);
  process.exit(1);
}

let config;
try { config = parseEnv(readFileSync('server/.env', 'utf8')); }
catch { reject('server/.env is missing or unreadable. Run server:setup for a new local database first.'); }

if (config.ECP_ENVIRONMENT !== 'sample') reject('not a sample environment.');
if (config.ECP_EVIDENCE_DIR !== 'server/.data/evidence') reject('evidence directory is not the local demo directory.');
if (config.ECP_PORT !== '8797' || (config.ECP_HOST && config.ECP_HOST !== '127.0.0.1')) reject('expected the standard loopback server on port 8797.');
if (config.ECP_DB_PORT !== '55432') reject('expected the dedicated local Docker database port 55432.');
for (const name of ['ECP_ADMIN_DATABASE_URL', 'ECP_ENGINE_DATABASE_URL', 'ECP_READER_DATABASE_URL']) {
  let url;
  try { url = new URL(config[name]); } catch { reject(name + ' is invalid.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.port !== config.ECP_DB_PORT || url.search || url.hash) {
    reject(name + ' does not point to the local Docker database.');
  }
}
// Node's --env-file does not override inherited process variables.
for (const name of ['ECP_ENVIRONMENT', 'ECP_ADMIN_DATABASE_URL', 'ECP_ENGINE_DATABASE_URL',
  'ECP_READER_DATABASE_URL', 'ECP_DB_PORT', 'ECP_EVIDENCE_DIR', 'ECP_PORT', 'ECP_MFA_KEY', 'ECP_URL_SECRET']) {
  if (process.env[name] !== undefined && process.env[name] !== config[name]) reject('conflicting inherited ' + name + '.');
}
if (process.env.ECP_HOST && process.env.ECP_HOST !== '127.0.0.1') reject('conflicting inherited ECP_HOST.');
if (process.env.ECP_DB_CONTAINER && process.env.ECP_DB_CONTAINER !== 'ecp-phase22-db') reject('unexpected Docker container.');
