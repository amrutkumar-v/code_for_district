// Simultaneous writes from many officers, then checks that nothing was lost or duplicated.
//   node server/tests/concurrency.mjs        (server running, sample data seeded)
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const BASE = process.env.ECP_TEST_BASE ?? 'http://127.0.0.1:8797';
const accounts = JSON.parse(readFileSync('server/.accounts.json', 'utf8'));
const PER_OFFICER = Number(process.env.ECP_LOAD_PER_OFFICER ?? 15);
let failed = 0;
const check = (name, ok, extra = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };

function totp(hex) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac('sha1', Buffer.from(hex, 'hex')).update(msg).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}
async function signIn(userId) {
  const a = accounts[userId];
  const jar = {};
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(BASE + path, {
      method,
      headers: {
        Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
        'X-CSRF-Token': jar.ecp_csrf ?? '',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  let res = await call('POST', '/api/auth/login', { identifier: a.username, password: a.password });
  if (res.body.mfaRequired) res = await call('POST', '/api/auth/mfa/verify', { challengeId: res.body.challengeId, code: totp(a.totpSecretHex) });
  if (res.status !== 200) throw new Error(`sign-in failed: ${userId} ${JSON.stringify(res.body)}`);
  return call;
}

const officers = await Promise.all(Array.from({ length: 7 }, (_, i) => signIn(`usr-off-${i + 1}`)));
const supervisor = await signIn('usr-sup-1');
const before = (await supervisor('GET', '/api/reports/consolidated')).body.inspections;

const times = [];
const timed = async (fn) => { const t = performance.now(); const r = await fn(); times.push(performance.now() - t); return r; };
const run = randomUUID().slice(0, 4).toUpperCase();
const inspection = (plate) => ({
  inspection: {
    vehicleNo: plate, vehicleType: 'Car', make: 'Sample', driver: { name: 'Load Driver' }, passengers: [], purpose: 'Load test',
    destination: 'Sagara Town', documents: [], cashAmount: null, cashCheckStatus: 'not_checked', goods: '', photos: [],
    remarks: '', result: 'cleared', inspectionMode: 'quick',
  },
});
const submit = (call, plate) =>
  timed(() => call('POST', '/api/commands/submitInspection', { args: [inspection(plate)] }, { 'Idempotency-Key': randomUUID() }));

const started = performance.now();
const results = (await Promise.all(officers.map(async (call, o) => {
  const out = [];
  for (let i = 0; i < PER_OFFICER; i++) out.push(await submit(call, `KA-14-${run}-${o}${String(i).padStart(3, '0')}`));
  return out;
}))).flat();
const elapsed = (performance.now() - started) / 1000;
const ok = results.filter((r) => r.status === 200);
check('every simultaneous submission succeeds', ok.length === results.length, `${ok.length}/${results.length} ${JSON.stringify(results.find((r) => r.status !== 200)?.body ?? '')}`);
check('reference numbers are unique', new Set(ok.map((r) => r.body.result.inspection.refNo)).size === ok.length);
check('nothing is lost', (await supervisor('GET', '/api/reports/consolidated')).body.inspections - before === ok.length);

// The same vehicle inspected by every officer at once.
const same = await Promise.all(officers.map((call) => submit(call, `KA-14-${run}-SAME`)));
check('one vehicle, seven officers at once', same.every((r) => r.status === 200), JSON.stringify(same.find((r) => r.status !== 200)?.body ?? ''));

// Lost-update check: everyone edits one record from the same version; exactly one may win.
const post = (await supervisor('GET', '/api/workspace')).body;
const admin = await signIn('usr-adm-1');
const version = post.recordVersions['check_posts/cp-1'];
const edits = await Promise.all(Array.from({ length: 10 }, (_, i) =>
  admin('POST', '/api/commands/updateCheckPost', { args: ['cp-1', { roadName: `Road ${i}` }] }, { 'X-Record-Version': String(version) })));
check('concurrent edits: one wins, the rest get 409', edits.filter((r) => r.status === 200).length === 1 && edits.filter((r) => r.status === 409).length === 9, edits.map((r) => r.status).join(','));
const after = (await supervisor('GET', '/api/workspace')).body;
check('version advanced exactly once', after.recordVersions['check_posts/cp-1'] === version + 1);
check('update without a version is refused', (await admin('POST', '/api/commands/updateCheckPost', { args: ['cp-1', { roadName: 'x' }] })).status === 428);

times.sort((a, b) => a - b);
const pct = (p) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * p))]);
console.log(`\nwrites: ${results.length} in ${elapsed.toFixed(1)} s (${Math.round(results.length / elapsed)}/s); ms p50=${pct(0.5)} p95=${pct(0.95)} max=${pct(1)}`);
const reads = [];
for (let i = 0; i < 10; i++) { const t = performance.now(); await supervisor('GET', '/api/workspace'); reads.push(performance.now() - t); }
const list = []; for (let i = 0; i < 20; i++) { const t = performance.now(); await supervisor('GET', '/api/inspections?pageSize=50'); list.push(performance.now() - t); }
console.log(`workspace read median ${Math.round(reads.sort((a, b) => a - b)[5])} ms; paged list median ${Math.round(list.sort((a, b) => a - b)[10])} ms`);
process.exit(failed ? 1 : 0);
