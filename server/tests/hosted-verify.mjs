// Focused check of a running SAMPLE deployment (local or public). Adds ONE clearly synthetic suspected
// inspection with a photo and deletes nothing.
//   ECP_BASE=https://host ECP_ACCOUNTS_FILE=server/.data/hosted/accounts.json node server/tests/hosted-verify.mjs
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const BASE = (process.env.ECP_BASE ?? 'http://127.0.0.1:8797').replace(/\/$/, '');
const accounts = JSON.parse(readFileSync(process.env.ECP_ACCOUNTS_FILE || 'server/.accounts.json', 'utf8'));
let failed = 0;
const check = (ok, name, why = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' :: ' + String(why).slice(0, 300)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function totp(hex) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac('sha1', Buffer.from(hex, 'hex')).update(msg).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}

function client() {
  const jar = {};
  const req = async (method, url, body, headers = {}) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(BASE + url, {
      method,
      headers: {
        Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
        Origin: BASE,
        ...(method === 'GET' ? {} : { 'X-CSRF-Token': jar.ecp_csrf ?? '' }),
        ...(body === undefined ? {} : { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const set = res.headers.getSetCookie();
    for (const c of set) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
    const json = (res.headers.get('content-type') ?? '').includes('json');
    return { status: res.status, set, headers: res.headers, body: json ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  };
  return { jar, req };
}
async function signIn(id) {
  const account = accounts[id];
  const c = client();
  let res = await c.req('POST', '/api/auth/login', { identifier: account.username, password: account.password });
  const mfa = Boolean(res.body.mfaRequired);
  if (mfa) {
    check(!c.jar.ecp_session, `${account.username}: password alone gives no session`);
    res = await c.req('POST', '/api/auth/mfa/verify', { challengeId: res.body.challengeId, code: totp(account.totpSecretHex) });
  }
  check(res.status === 200, `${account.username} signs in${mfa ? ' with MFA' : ''}`, `${res.status} ${JSON.stringify(res.body)}`);
  if (BASE.startsWith('https:')) check(res.set.some((s) => /ecp_session=.*HttpOnly/i.test(s) && /Secure/i.test(s)), `${account.username}: session cookie is Secure and HttpOnly`);
  return c;
}

const started = Date.now();
const health = await client().req('GET', '/api/health');
check(health.status === 200 && health.body.ok, 'health endpoint answers', health.status);
check((await client().req('GET', '/api/workspace')).status === 401, 'signed-out reads are refused');
const page = await client().req('GET', '/reports');
check(page.status === 200 && page.headers.has('content-security-policy'), 'web app is served with security headers', page.status);

const officer = await signIn('usr-off-1');
const other = await signIn('usr-off-2');
const sup = await signIn('usr-sup-1');

const events = [];
const abort = new AbortController();
const stream = await fetch(`${BASE}/api/events/stream`, { headers: { Cookie: `ecp_session=${sup.jar.ecp_session}` }, signal: abort.signal });
const reader = stream.body.getReader();
(async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; events.push(Buffer.from(value).toString()); } } catch { /* aborted */ } })();

const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`synthetic ${randomUUID()}`)]);
const mediaId = `img_${randomUUID().slice(0, 12)}`;
let res = await officer.req('PUT', `/api/media/${mediaId}?kind=vehicle_photo&name=synthetic-check.jpg`, photo);
const sha = createHash('sha256').update(photo).digest('hex');
check(res.status === 201 && res.body.sha256 === sha, 'evidence uploads with a server hash', `${res.status} ${JSON.stringify(res.body)}`);

const plate = `KA14ZY${String(Date.now()).slice(-4)}`;
const description = 'Synthetic deployment check. Not a real event.';
const before = events.length;
res = await officer.req('POST', '/api/commands/submitInspection', {
  args: [{
    inspection: {
      vehicleNo: plate, vehicleType: 'Car', make: 'Synthetic', driver: { name: 'Synthetic driver' }, passengers: [], purpose: 'Deployment check',
      destination: 'Synthetic destination', documents: [], cashAmount: null, cashCheckStatus: 'not_checked', goods: '', photos: [], photoIds: [mediaId],
      remarks: description, result: 'suspected', issues: ['other'], issueDescription: description, inspectionMode: 'detailed',
    },
    incident: { category: 'other', description, evidence: ['Synthetic photo'] },
  }],
}, { 'Idempotency-Key': randomUUID() });
check(res.status === 200, 'inspection submits', `${res.status} ${JSON.stringify(res.body)}`);
const inspection = res.body.result?.inspection;
for (let i = 0; i < 40 && !events.slice(before).join('').includes('workspace.changed'); i++) await sleep(250);
check(events.slice(before).join('').includes('workspace.changed'), 'supervisor session receives the live update');
abort.abort();
const seen = (await sup.req('GET', '/api/workspace')).body;
check(seen.inspections?.some((i) => i.id === inspection?.id), 'supervisor sees the stored inspection');
const link = await sup.req('GET', `/api/media/${mediaId}/url`);
const file = link.status === 200 ? await sup.req('GET', link.body.downloadUrl) : link;
check(file.status === 200 && createHash('sha256').update(file.body).digest('hex') === sha, 'supervisor downloads identical evidence', file.status);
check((await other.req('GET', `/api/media/${mediaId}/url`)).status === 404, 'another post’s officer cannot open it');
check((await client().req('GET', `/api/media/${mediaId}/url`)).status === 401, 'signed-out request cannot open it');

console.log(`\n${failed ? failed + ' check(s) FAILED' : 'All checks passed'} in ${Math.round((Date.now() - started) / 1000)}s. Added ${inspection?.refNo ?? 'nothing'} (${plate}), evidence ${mediaId}.`);
process.exit(failed ? 1 : 0);
