// End-to-end checks against a running server with freshly seeded SAMPLE data:
//   node server/scripts/setup.mjs && npm run server:build && npm run server:seed && npm run server:start
//   node server/tests/integration.mjs
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { versionTarget } from '../../src/lib/versionTargets.ts';

const BASE = process.env.ECP_TEST_BASE ?? 'http://127.0.0.1:8797';
const accounts = JSON.parse(readFileSync('server/.accounts.json', 'utf8'));
const env = Object.fromEntries(readFileSync('server/.env', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : String(extra).slice(0, 300)}`); };

function totp(hex, offset = 0) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + offset));
  const h = createHmac('sha1', Buffer.from(hex, 'hex')).update(msg).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}

const usedCodes = {}; // the exact codes already spent, so the replay check does not depend on the clock
class Client {
  jar = {};
  async req(method, path, body, headers = {}) {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(BASE + path, {
      method,
      headers: {
        Cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '),
        ...(method === 'GET' ? {} : { 'X-CSRF-Token': this.jar.ecp_csrf ?? '' }),
        ...(body === undefined ? {} : { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); this.jar[k] = v; }
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  }
  /** Sends the version the client currently sees, as the web app does. Pass headers to override. */
  async cmd(name, args, headers = {}) {
    const target = versionTarget(name, args);
    if (target && !('X-Record-Version' in headers)) {
      const known = (await this.workspace())?.recordVersions ?? {};
      headers = { ...headers, 'X-Record-Version': String(known[target] ?? 0) };
    }
    return this.req('POST', `/api/commands/${name}`, { args }, headers);
  }
  workspace() { return this.req('GET', '/api/workspace').then((r) => r.body); }
}

async function signIn(userId) {
  const a = accounts[userId];
  const c = new Client();
  let res = await c.req('POST', '/api/auth/login', { identifier: a.username, password: a.password });
  if (res.body.mfaRequired) {
    check(`${a.username}: password alone gives no session`, !c.jar.ecp_session);
    usedCodes[a.username] = totp(a.totpSecretHex);
    res = await c.req('POST', '/api/auth/mfa/verify', { challengeId: res.body.challengeId, code: usedCodes[a.username] });
  }
  if (res.status !== 200) throw new Error(`sign-in failed for ${userId}: ${JSON.stringify(res.body)}`);
  c.user = res.body;
  return c;
}

async function listen(client, sink) {
  const controller = new AbortController();
  const res = await fetch(`${BASE}/api/events/stream`, { headers: { Cookie: `ecp_session=${client.jar.ecp_session}` }, signal: controller.signal });
  const reader = res.body.getReader();
  (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; sink.push(Buffer.from(value).toString()); } } catch { /* aborted */ } })();
  return () => controller.abort();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- authentication
const anon = new Client();
check('anonymous cannot read', (await anon.req('GET', '/api/workspace')).status === 401);
check('anonymous cannot write', (await anon.req('POST', '/api/commands/addCheckPost', { args: [{}] })).status === 401);
check('wrong password rejected', (await anon.req('POST', '/api/auth/login', { identifier: accounts['usr-off-7'].username, password: 'nope-nope' })).status === 401);
check('unknown user gets the same answer', (await anon.req('POST', '/api/auth/login', { identifier: 'ghost', password: 'x' })).status === 401);

const admin = await signIn('usr-adm-1');
const officer1 = await signIn('usr-off-1');
const officer2 = await signIn('usr-off-2');
const supervisor = await signIn('usr-sup-1');
const manager = await signIn('usr-rm-1');
check('session restores', (await officer1.req('GET', '/api/auth/me')).body.id === 'usr-off-1');
{
  const a = accounts['usr-sup-1'];
  const c = new Client();
  const ch = (await c.req('POST', '/api/auth/login', { identifier: a.username, password: a.password })).body;
  check('wrong MFA code rejected', (await c.req('POST', '/api/auth/mfa/verify', { challengeId: ch.challengeId, code: totp(a.totpSecretHex, 40) })).status === 401);
  check('used TOTP step cannot be replayed', (await c.req('POST', '/api/auth/mfa/verify', { challengeId: ch.challengeId, code: usedCodes[a.username] })).status === 401);
}
check('missing CSRF token rejected', (await officer1.req('POST', '/api/commands/sendCoordMessage', { args: [{}] }, { 'X-CSRF-Token': 'wrong' })).status === 403);

// ---- 1. administrator registers a check post
let r = await admin.cmd('addCheckPost', [{ name: 'Sample Ring Road Post', lat: 13.93, lng: 75.57, policeStation: 'Shivamogga Rural PS', category: 'Highway', status: 'active', officerIds: [] }]);
check('1. admin registers a check post', r.status === 200 && r.body.result.id, JSON.stringify(r.body));
check('officer cannot register a check post', (await officer1.cmd('addCheckPost', [{ name: 'x' }])).status === 403);

// ---- 2. station roster manager publishes a weekly roster
const monday = new Date(); monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) + 7);
const weekStartDate = monday.toISOString().slice(0, 10);
r = await manager.cmd('createWeeklyRoster', [{ checkPostId: 'cp-1', weekStartDate }]);
check('2a. manager creates a draft roster', r.status === 200, JSON.stringify(r.body));
const rosterId = r.body.result?.id;
r = await manager.cmd('publishWeeklyRoster', [{ rosterId }]);
check('incomplete roster cannot publish', r.status === 422, JSON.stringify(r.body));
r = await manager.cmd('createWeeklyRoster', [{ checkPostId: 'cp-3', weekStartDate }]);
check('manager blocked outside station scope', r.status === 422, JSON.stringify(r.body));
const ws = await manager.workspace();
check('manager sees no inspections', ws.inspections.length === 0 && ws.personnelRecords.length > 0 && ws.personnelRecords.every((p) => manager.user.stationScope.includes(p.policeStation)));
const roles = ['asi', 'head_constable', 'constable', 'home_guard', 'revenue_rep', 'excise_rep'];
const pool = Object.fromEntries(roles.map((role) => [role, ws.personnelRecords.filter((p) => p.designation === role && p.active && p.availability === 'available' && p.policeStation === 'Shivamogga Rural PS')]));
let assigned = 0, lastError = '';
for (let d = 0; d < 7; d++) {
  const date = new Date(monday.getTime() + d * 86400000).toISOString().slice(0, 10);
  for (const [s, shiftId] of ws.shiftDefinitions.map((x) => x.id).entries()) {
    for (const roleCode of roles) {
      const res = await manager.cmd('assignRosterShift', [{ rosterId, date, shiftId, roleCode, personnelId: pool[roleCode][s % pool[roleCode].length].id }]);
      res.status === 200 ? assigned++ : (lastError = res.body.message);
    }
  }
}
check('126 roster slots assigned', assigned === 126, `${assigned} ${lastError}`);
r = await manager.cmd('publishWeeklyRoster', [{ rosterId }]);
check('2b. manager publishes the weekly roster', r.status === 200 && r.body.result.status !== 'draft', JSON.stringify(r.body));

// ---- realtime listeners on separate sessions
const supEvents = [], rogue = [];
const stopSup = await listen(supervisor, supEvents);
check('events require a session', (await anon.req('GET', '/api/events/stream')).status === 401);

// ---- 3-5. officer quick inspection with expected next check post
const base = (vehicleNo, extra = {}) => ({
  vehicleNo, vehicleType: 'Car', make: 'Sample', driver: { name: 'Sample Driver' }, passengers: [], purpose: 'Business travel',
  destination: 'Sagara Town', documents: [], cashAmount: null, cashCheckStatus: 'not_checked', goods: '', photos: [], remarks: '',
  result: 'cleared', inspectionMode: 'quick', ...extra,
});
const eta = new Date(Date.now() + 3 * 3600e3).toISOString();
const firstKey = randomUUID();
const first = [{ inspection: base('KA-14-SM-1001', { officerId: 'usr-off-2', checkPostId: 'cp-2', refNo: 'FAKE-1' }), journeyAction: { kind: 'start', payload: { origin: 'Shivamogga', declaredDestination: 'Sagara Town', purposeOfTravel: 'Business travel', expectedNextCheckpostId: 'cp-3', expectedArrivalAt: eta } } }];
r = await officer1.cmd('submitInspection', first, { 'Idempotency-Key': firstKey });
check('3-4. officer completes a quick inspection', r.status === 200, JSON.stringify(r.body));
const ins1 = r.body.result?.inspection;
check('server decides officer, post and reference', ins1?.officerId === 'usr-off-1' && ins1.checkPostId === 'cp-1' && /^SHV-\d{4}-\d{4}$/.test(ins1.refNo), JSON.stringify(ins1));
check('unknown cash stays unknown', ins1?.cashAmount === null);
const journeyId = r.body.result?.journeyOutcome?.journey?.id;
check('5. expected next check post recorded', r.body.result?.journeyOutcome?.journey?.expectedNextCheckpostId === 'cp-3', JSON.stringify(r.body.result?.journeyOutcome));
r = await officer1.cmd('submitInspection', first, { 'Idempotency-Key': firstKey });
check('duplicate submission is replayed, not repeated', r.body.replayed === true && r.body.result.inspection.id === ins1.id);
r = await officer1.cmd('submitInspection', [{ inspection: base('KA-14-SM-9999') }], { 'Idempotency-Key': firstKey });
check('idempotency key cannot be reused for other data', r.status === 422);
r = await officer1.cmd('submitInspection', [{ inspection: base('KA-14-SM-9998', { cashCheckStatus: 'checked_none', cashAmount: 500 }) }]);
check('database rejects contradictory cash status', r.status === 422, JSON.stringify(r.body));

// ---- 6-7. discrepancy at another post, evidence and incident
const pdf = Buffer.from('%PDF-1.4\n% sample evidence\n%%EOF\n');
const mediaId = `doc_${randomUUID().slice(0, 12)}`;
r = await officer2.req('PUT', `/api/media/${mediaId}?kind=document&name=sample.pdf`, pdf);
check('7a. officer uploads PDF evidence', r.status === 201 && r.body.sha256.length === 64, JSON.stringify(r.body));
r = await officer2.req('PUT', `/api/media/doc_${randomUUID().slice(0, 12)}?kind=document&name=evil.pdf`, Buffer.from('<svg onload=alert(1)>'));
check('content that is not an allowed type is rejected', r.status === 415);
r = await officer2.req('PUT', `/api/media/${mediaId}?kind=document&name=again.pdf`, pdf);
check('existing evidence cannot be overwritten', r.status === 409);
r = await officer2.cmd('submitInspection', [{
  inspection: base('KA-14-SM-1001', { result: 'suspected', issues: ['cash'], issueDescription: 'Sample: unexplained cash.', cashCheckStatus: 'cash_found', cashAmount: 120000, evidenceIds: [mediaId], inspectionMode: 'detailed' }),
  incident: { category: 'cash', description: 'Sample: unexplained cash.', evidence: [`Evidence PDF file ID: ${mediaId} (sample.pdf)`], status: 'closed', checkPostId: 'cp-7' },
  journeyAction: { kind: 'continue', journeyId, acknowledgeDiscrepancy: true, driverExplanation: 'Sample detour.' },
}]);
check('6-7. second post records discrepancy and incident', r.status === 200 && r.body.result.journeyOutcome?.alert?.alertType === 'ROUTE_DISCREPANCY', JSON.stringify(r.body));
const incident = r.body.result?.incident;
check('incident starts as reported at the officer’s own post', incident?.status === 'reported' && incident.checkPostId === 'cp-2', JSON.stringify(incident));
r = await officer2.cmd('registerEvidenceMetadata', [[{ mediaId, sha256: '0'.repeat(64), hashSource: 'client_local', checkPostId: 'cp-1', inspectionId: ins1.id }]]);
let sw = await supervisor.workspace();
const ev = sw.evidenceRecords.find((e) => e.mediaId === mediaId);
check('evidence hash comes from the server', ev?.hashSource === 'server_authoritative' && ev.sha256 !== '0'.repeat(64) && ev.checkPostId === 'cp-2', JSON.stringify(ev ?? r.body));

// ---- 8. supervisor on another device
await sleep(400);
check('8. supervisor receives a live event', supEvents.join('').includes('workspace.changed'));
check('events carry no record data', !supEvents.join('').includes('KA-14-SM'));
check('supervisor sees the incident and alert', sw.incidents.some((i) => i.id === incident.id) && sw.journeyAlerts.some((a) => a.journeyId === journeyId));
const linkRes = await supervisor.req('GET', `/api/media/${mediaId}/url`);
const dl = await supervisor.req('GET', linkRes.body.downloadUrl);
check('supervisor downloads the evidence unchanged', dl.status === 200 && dl.body.equals(pdf) && dl.headers.get('content-disposition').startsWith('attachment'));
check('signed link does not work without a session', (await anon.req('GET', linkRes.body.downloadUrl)).status === 401);
check('tampered link rejected', (await supervisor.req('GET', linkRes.body.downloadUrl.replace(/sig=./, 'sig=x'))).status === 403);

// ---- isolation
const o1 = await officer1.workspace();
check('officer sees only own post records', o1.inspections.every((i) => i.checkPostId === 'cp-1') && !o1.incidents.some((i) => i.id === incident.id) && o1.auditLogs.length === 0);
check('other post’s evidence is hidden', (await officer1.req('GET', `/api/media/${mediaId}/url`)).status === 404);
check('other post’s record cannot be amended', (await officer1.cmd('addInspectionAmendment', [{ inspectionId: r.body.result?.[0]?.inspectionId ?? sw.inspections.find((i) => i.checkPostId === 'cp-2').id, note: 'x' }])).status === 403);
check('officer cannot change incident status', (await officer2.cmd('updateIncident', [incident.id, { status: 'closed' }])).status === 403);
check('officer cannot escalate own role', (await officer1.req('PATCH', '/api/admin/users/usr-off-1', { role: 'admin' })).status === 403);
check('officer cannot run reports', (await officer1.req('GET', '/api/reports/consolidated')).status === 403);
check('unknown command rejected', (await admin.cmd('resetDemoData', [])).status === 404 && (await admin.cmd('__proto__', [])).status === 404);

// ---- 9. follow-up with concurrency control
const got = await supervisor.req('GET', `/api/incidents/${incident.id}`);
const version = got.headers.get('x-record-version');
r = await supervisor.cmd('updateIncident', [incident.id, { status: 'acknowledged', timeline: [] }], { 'X-Record-Version': version });
check('9. supervisor acknowledges', r.status === 200 && r.body.result.status === 'acknowledged', JSON.stringify(r.body));
check('timeline cannot be rewritten by the client', r.body.result.timeline.length >= 2 && r.body.result.timeline.at(-1).userId === 'usr-sup-1');
r = await supervisor.cmd('updateIncident', [incident.id, { status: 'investigating' }], { 'X-Record-Version': version });
check('stale update returns 409', r.status === 409, JSON.stringify(r.body));
r = await supervisor.cmd('reviewJourneyAlert', [{ alertId: sw.journeyAlerts.find((a) => a.journeyId === journeyId).id, status: 'RESOLVED', resolutionNotes: 'Verified with both posts.' }]);
check('supervisor resolves the route alert', r.status === 200 && r.body.result.reviewedBy === 'usr-sup-1', JSON.stringify(r.body));
r = await supervisor.cmd('sendCoordMessage', [{ type: 'supervisory_instruction', priority: 'urgent', targetCheckPostId: 'cp-2', subject: 'Sample instruction', body: 'Hold records for review.', requiresAcknowledgement: true }]);
const msgId = r.body.result?.id;
r = await officer2.cmd('acknowledgeCoordMessage', [{ messageId: msgId }]);
check('message is acknowledged by the target post', r.status === 200, JSON.stringify(r.body));
check('other posts do not see the message', !(await officer1.workspace()).coordMessages.some((m) => m.id === msgId));
r = await officer2.cmd('submitReinforcementRequest', [{ checkPostId: 'cp-1', additionalOfficersNeeded: 1, reason: 'Sample surge', urgency: 'high', expectedDuration: '1 shift' }]);
check('reinforcement request is pinned to own post', r.status === 200 && r.body.result.checkPostId === 'cp-2', JSON.stringify(r.body));

check('snapshot carries record versions', (await supervisor.workspace()).recordVersions['incidents/' + incident.id] > Number(version));

// ---- 10. report
const rep = (await supervisor.req('GET', '/api/reports/consolidated')).body;
check('10. supervisor gets the consolidated report', rep.inspections === 2 && rep.suspected === 1 && rep.reportedCash === 120000 && rep.uncheckedCashCount === 1, JSON.stringify(rep));
check('audit entries are server authoritative', (await supervisor.workspace()).auditLogs.every((a) => a.source === 'server_authoritative'));
stopSup();

// ---- database-level guarantees
const reader = new pg.Client({ connectionString: env.ECP_READER_DATABASE_URL }); await reader.connect();
check('RLS: no identity, no rows', (await reader.query('select count(*)::int n from ecp.inspections')).rows[0].n === 0);
const denied = async (c, sql) => c.query(sql).then(() => false, () => true);
check('read role cannot write', await denied(reader, "update ecp.inspections set doc = doc"));
check('read role cannot see credentials', await denied(reader, 'select * from ecp.credentials'));
await reader.end();
const engine = new pg.Client({ connectionString: env.ECP_ENGINE_DATABASE_URL }); await engine.connect();
check('audit log is append-only', await denied(engine, 'update ecp.audit_logs set doc = doc') && await denied(engine, 'delete from ecp.audit_logs'));
check('inspections cannot be deleted by the app', await denied(engine, 'delete from ecp.inspections'));
await engine.end();

// ---- remaining provider contracts
const g = (c, path) => c.req('GET', path);
const geo = await g(supervisor, '/api/analytics/geo');
check('GIS analytics reflects stored records', geo.status === 200 && geo.body.totals.inspectionsTotal > 0, JSON.stringify(geo.body).slice(0, 200));
check('officer cannot read district analytics', (await g(officer1, '/api/analytics/geo')).status === 403);
const staffing = await g(supervisor, '/api/deployments/summary');
check('deployment summary is computed', staffing.status === 200 && typeof staffing.body === 'object', JSON.stringify(staffing.body).slice(0, 200));
const insights = await g(supervisor, '/api/analytics/insights');
check('insights endpoint returns insights and reviews', insights.status === 200 && Array.isArray(insights.body.insights) && typeof insights.body.reviews === 'object');
const weekly = await g(supervisor, '/api/rosters/weekly');
check('weekly rosters endpoint', weekly.status === 200 && Array.isArray(weekly.body.rosters) && Array.isArray(weekly.body.assignments));
const est = await officer1.req('POST', '/api/routing/estimate', { originCheckpostId: 'cp-1', destinationCheckpostId: 'cp-2' });
check('routing answers from storage or says no provider is configured', est.status === 503 ? est.body.code === 'ROUTING_NOT_CONFIGURED' : est.status === 200, JSON.stringify(est.body).slice(0, 200));
const put = await admin.req('PUT', '/api/route-estimates/cp-1/cp-2', { reason: 'Surveyed road distance', estimate: { id: 'route-cp-1-cp-2', roadDistanceKm: 22.5, estimatedDurationMinutes: 40, source: 'admin_configured', calculatedAt: new Date().toISOString(), estimateQuality: 'high' } });
const stored = (await g(admin, '/api/route-estimates')).body.items.find((e) => e.originCheckpostId === 'cp-1' && e.destinationCheckpostId === 'cp-2');
check('route override is persisted', put.status === 200 && stored?.roadDistanceKm === 22.5, JSON.stringify(put.body));
const after = await officer1.req('POST', '/api/routing/estimate', { originCheckpostId: 'cp-1', destinationCheckpostId: 'cp-2' });
check('stored override is served as the estimate', after.status === 200 && after.body.roadDistanceKm === 22.5);
const inspectionId = (await g(officer1, '/api/inspections?limit=1')).body.items[0].id;
const ocr = await officer1.req('POST', `/api/inspections/${inspectionId}/ocr-reviews`, { review: { docType: 'driving_licence', scannedAt: new Date().toISOString(), assetMode: 'local_self_hosted', engineConfidence: null, confidenceNote: 'synthetic', fields: [], verificationSource: 'officer_confirmed_local_ocr' } });
const reread = async () => (await g(officer1, `/api/inspections/${inspectionId}`)).body;
check('OCR review is persisted on the inspection', ocr.status === 200 && (await reread()).ocrReviews?.some((r) => r.id === ocr.body.id), JSON.stringify(ocr.body));
const ack = { previousInspectionIds: [], previousRefNos: [], windowMinutes: 30, classification: 'legitimate_subsequent_candidate' };
const ackRes = await officer1.req('POST', `/api/inspections/${inspectionId}/duplicate-acknowledgement`, ack);
check('duplicate acknowledgement is persisted once', ackRes.status === 200 && (await reread()).duplicateReview?.acknowledgedBy === 'usr-off-1' && (await officer1.req('POST', `/api/inspections/${inspectionId}/duplicate-acknowledgement`, ack)).status >= 400, JSON.stringify(ackRes.body));
check('arrival on an unknown journey is refused', (await officer1.req('POST', '/api/journeys/none/arrivals', {})).status >= 400);

// ---- account management
const acct = (c, path, body) => c.req('POST', `/api/admin/accounts${path}`, body);
check('non-administrator cannot manage accounts', (await acct(supervisor, '', { name: 'x y', username: 'intruder', role: 'admin' })).status === 403);
let made = await acct(admin, '', { name: 'New Excise', username: 'newexcise', role: 'excise_officer', checkPostId: 'cp-2' });
check('administrator creates a department account', made.status === 201 && made.body.temporaryPassword, JSON.stringify(made.body));
check('duplicate username refused', (await acct(admin, '', { name: 'Again', username: 'newexcise', role: 'officer', checkPostId: 'cp-1' })).status === 409);
const fresh = new Client();
let step = (await fresh.req('POST', '/api/auth/login', { identifier: 'newexcise', password: made.body.temporaryPassword })).body;
check('temporary password gives no session', step.passwordChangeRequired && !fresh.jar.ecp_session);
const complete = (p) => fresh.req('POST', '/api/auth/password/complete', { challengeId: step.challengeId, newPassword: p });
check('weak password refused', (await complete('short')).status === 422);
check('temporary password cannot be kept', (await complete(made.body.temporaryPassword)).status === 422);
let res = await complete('Sample-Excise-Pass-1');
check('first sign-in sets a new password', res.status === 200 && res.body.role === 'excise_officer', JSON.stringify(res.body));
const exciseView = await fresh.workspace();
check('department account sees only its post and categories', exciseView.journeys.length === 0 && exciseView.incidents.every((i) => i.checkPostId === 'cp-2' && ['liquor', 'drugs'].includes(i.category)) && !exciseView.incidents.some((i) => i.id === incident.id));
check('department account cannot submit inspections', (await fresh.cmd('submitInspection', [{ inspection: base('KA-14-XX-1') }])).status === 403);
check('excise cannot add seizure to a cash incident', (await fresh.cmd('addSeizureItem', [{ incidentId: incident.id, category: 'cash', description: 'x', quantity: 1, unit: 'items' }])).status === 403);
const newId = made.body.id;
check('session is listed', (await admin.req('GET', '/api/admin/accounts')).body.items.find((a) => a.id === newId).sessions >= 1);
await acct(admin, `/${newId}/deactivate`);
check('deactivation ends sessions', (await fresh.req('GET', '/api/auth/me')).status === 401);
check('deactivated account cannot sign in', (await fresh.req('POST', '/api/auth/login', { identifier: 'newexcise', password: 'Sample-Excise-Pass-1' })).status === 401);
await acct(admin, `/${newId}/activate`);
check('activation restores sign-in', (await fresh.req('POST', '/api/auth/login', { identifier: 'newexcise', password: 'Sample-Excise-Pass-1' })).status === 200);
check('administrator cannot deactivate self', (await acct(admin, '/usr-adm-1/deactivate')).status === 422);

// privileged account: forced password change, then authenticator enrolment, recovery code, password change
made = await acct(admin, '', { name: 'Second Supervisor', username: 'newsup', role: 'supervisor' });
const sup2 = new Client();
step = (await sup2.req('POST', '/api/auth/login', { identifier: 'newsup', password: made.body.temporaryPassword })).body;
step = (await sup2.req('POST', '/api/auth/password/complete', { challengeId: step.challengeId, newPassword: 'Sample-Supervisor-Pass-1' })).body;
check('privileged account must enrol MFA', step.mfaEnrolRequired && !sup2.jar.ecp_session, JSON.stringify(step));
const unbase32 = (t) => Buffer.from([...t].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('').match(/.{8}/g).map((b) => parseInt(b, 2)));
const hex = unbase32(step.secret).toString('hex');
check('wrong enrolment code refused', (await sup2.req('POST', '/api/auth/mfa/enrol', { challengeId: step.challengeId, code: totp(hex, 40) })).status === 401);
res = await sup2.req('POST', '/api/auth/mfa/enrol', { challengeId: step.challengeId, code: totp(hex) });
check('enrolment signs in and returns recovery codes', res.status === 200 && res.body.recoveryCodes?.length === 8, JSON.stringify(res.body));
const [code] = res.body.recoveryCodes;
const viaRecovery = async () => {
  const c = new Client();
  const ch = (await c.req('POST', '/api/auth/login', { identifier: 'newsup', password: 'Sample-Supervisor-Pass-1' })).body;
  return { client: c, status: (await c.req('POST', '/api/auth/mfa/verify', { challengeId: ch.challengeId, code })).status };
};
const second = await viaRecovery();
check('recovery code works once', second.status === 200 && (await viaRecovery()).status === 401);
check('wrong current password refused', (await sup2.req('POST', '/api/auth/password', { currentPassword: 'nope', newPassword: 'Another-Long-Pass-22' })).status === 422);
check('password change succeeds', (await sup2.req('POST', '/api/auth/password', { currentPassword: 'Sample-Supervisor-Pass-1', newPassword: 'Another-Long-Pass-22' })).status === 204);
check('password change keeps this session, ends others', (await sup2.req('GET', '/api/auth/me')).status === 200 && (await second.client.req('GET', '/api/auth/me')).status === 401);
await acct(admin, `/${made.body.id}/reset-mfa`);
check('MFA reset signs the account out', (await sup2.req('GET', '/api/auth/me')).status === 401);
made = await acct(admin, `/${newId}/reset-password`);
check('password reset issues a new temporary password', Boolean(made.body.temporaryPassword) && (await fresh.req('POST', '/api/auth/login', { identifier: 'newexcise', password: 'Sample-Excise-Pass-1' })).status === 401);
const engineRows = await (async () => { const c = new pg.Client({ connectionString: env.ECP_ENGINE_DATABASE_URL }); await c.connect(); const r = await c.query("select distinct action from ecp.security_audit where action like 'account.%' or action like 'auth.password%'"); await c.end(); return r.rows.map((x) => x.action); })();
check('account changes are audited', ['account.create', 'account.deactivate', 'account.activate', 'account.reset-password', 'account.reset-mfa', 'auth.password.change', 'account.denied'].every((a) => engineRows.includes(a)), engineRows.join());

// ---- logout and lockout
await officer1.req('POST', '/api/auth/logout');
check('logout ends the session', (await officer1.req('GET', '/api/auth/me')).status === 401);
for (let i = 0; i < 5; i++) await anon.req('POST', '/api/auth/login', { identifier: accounts['usr-off-6'].username, password: 'bad-password' });
check('account locks after repeated failures', (await anon.req('POST', '/api/auth/login', { identifier: accounts['usr-off-6'].username, password: accounts['usr-off-6'].password })).status === 401);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
