// Fills a freshly seeded SAMPLE deployment with SYNTHETIC demonstration records, through the same
// public API and accounts the screens use, so every rule and permission applies.
//   ECP_BASE=https://host ECP_ACCOUNTS_FILE=path/to/accounts.json node server/scripts/demo-data.mjs
// Needs ffmpeg on the path (labelled test-pattern photo and video). Existing records are kept: rosters
// already made for this week are skipped, and it refuses once its own inspections are present.
import { execFileSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { versionTarget } from '../../src/lib/versionTargets.ts';
// The server stores shift definitions only once an administrator changes them.
const DEFAULT_SHIFT_IDS = ['shift-a', 'shift-b', 'shift-c'];

const BASE = (process.env.ECP_BASE ?? 'http://127.0.0.1:8797').replace(/\/$/, '');
const accounts = JSON.parse(readFileSync(process.env.ECP_ACCOUNTS_FILE || 'server/.accounts.json', 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const counts = {};
const skipped = [];

function totp(hex) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac('sha1', Buffer.from(hex, 'hex')).update(msg).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
}

async function signIn(userId) {
  const account = accounts[userId];
  const jar = {};
  const req = async (method, url, body, headers = {}) => {
    const raw = Buffer.isBuffer(body);
    for (let attempt = 0; ; attempt++) {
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
      if (res.status === 429 && attempt < 3) { await sleep(20000); continue; }
      for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
      const json = (res.headers.get('content-type') ?? '').includes('json');
      return { status: res.status, body: json ? await res.json() : await res.text() };
    }
  };
  const workspace = () => req('GET', '/api/workspace').then((r) => r.body);
  const cmd = async (name, args, label = name) => {
    const target = versionTarget(name, args);
    const headers = { 'Idempotency-Key': randomUUID() };
    if (target) headers['X-Record-Version'] = String((await workspace()).recordVersions?.[target] ?? 0);
    const res = await req('POST', `/api/commands/${name}`, { args }, headers);
    if (res.status !== 200) { skipped.push(`${account.username} ${label}: ${res.status} ${res.body.message ?? ''}`); return null; }
    counts[label] = (counts[label] ?? 0) + 1;
    return res.body.result ?? true;
  };
  let res = await req('POST', '/api/auth/login', { identifier: account.username, password: account.password });
  if (res.body.mfaRequired) res = await req('POST', '/api/auth/mfa/verify', { challengeId: res.body.challengeId, code: totp(account.totpSecretHex) });
  if (res.status !== 200) throw new Error(`Sign-in failed for ${account.username}: ${res.status}`);
  return { req, cmd, workspace, user: res.body };
}

const admin = await signIn('usr-adm-1');
const sup = await signIn('usr-sup-1');
const officers = [];
for (let i = 1; i <= 7; i++) officers.push(await signIn(`usr-off-${i}`));
if ((await sup.workspace()).inspections.some((i) => i.vehicleNo.replace(/\W/g, '') === 'KA14ZZ1001')) throw new Error('The demonstration records are already loaded; nothing was changed.');

// Labelled test-pattern media: obviously not a real scene.
const dir = mkdtempSync(path.join(tmpdir(), 'ecp-demo-'));
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=640x480', '-frames:v', '1', path.join(dir, 'photo.jpg'));
ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=15:duration=3', '-c:v', 'libvpx', '-b:v', '300k', path.join(dir, 'video.webm'));
const photo = readFileSync(path.join(dir, 'photo.jpg'));
const video = readFileSync(path.join(dir, 'video.webm'));
rmSync(dir, { recursive: true, force: true });

async function upload(officer, kind, name, bytes) {
  const id = `${kind === 'video' ? 'vid' : 'img'}_${randomUUID().slice(0, 12)}`;
  const res = await officer.req('PUT', `/api/media/${id}?kind=${kind}&name=${name}`, bytes);
  if (res.status !== 201) { skipped.push(`upload ${name}: ${res.status}`); return null; }
  counts[`${kind} uploads`] = (counts[`${kind} uploads`] ?? 0) + 1;
  return { id, kind, name, mimeType: res.body.mimeType, sizeBytes: res.body.size, sha256: res.body.sha256 };
}

// ---- weekly rosters for the current week, from each post's own station personnel
const monday = new Date();
monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
const weekStartDate = monday.toISOString().slice(0, 10);
let state = await admin.workspace();
const posts = [...state.checkPosts].sort((a, b) => a.id.localeCompare(b.id)).slice(0, 7);
const roles = ['asi', 'head_constable', 'constable', 'home_guard', 'revenue_rep', 'excise_rep'];
// Three people per role and station, one per shift. Added names are plainly synthetic.
const department = { asi: 'police', head_constable: 'police', constable: 'police', home_guard: 'home_guard', revenue_rep: 'revenue', excise_rep: 'excise' };
const usable = (station, role) => state.personnelRecords.filter((p) => p.active && p.availability === 'available' && p.policeStation === station && p.designation === role);
for (const post of posts) {
  for (const role of roles) {
    for (let n = usable(post.policeStation, role).length + 1; n <= 3; n++) {
      await admin.cmd('upsertPersonnelRecord', [{
        name: `Synthetic ${role.replaceAll('_', ' ')} ${post.id.toUpperCase()}-${n}`, department: department[role], designation: role,
        policeStation: post.policeStation, badgeRef: `SYN-${post.id}-${role}-${n}`.toUpperCase(), active: true, availability: 'available',
      }], 'synthetic personnel');
    }
  }
}
state = await admin.workspace();
for (const post of posts) {
  const existing = state.weeklyRosters.find((r) => r.checkPostId === post.id && r.weekStartDate === weekStartDate);
  if (existing && existing.status !== 'draft') continue; // already published
  // A draft left by an interrupted run is finished, not duplicated.
  const roster = existing ?? await admin.cmd('createWeeklyRoster', [{ checkPostId: post.id, weekStartDate }], 'rosters');
  if (!roster) continue;
  const local = state.personnelRecords.filter((p) => p.active && p.availability === 'available' && p.policeStation === post.policeStation);
  let filled = 0, wanted = 0;
  for (let day = 0; day < 7; day++) {
    const date = new Date(monday.getTime() + day * 86400000).toISOString().slice(0, 10);
    for (const [s, shiftId] of (state.shiftDefinitions.length ? state.shiftDefinitions.map((x) => x.id) : DEFAULT_SHIFT_IDS).entries()) {
      for (const roleCode of roles) {
        const pool = local.filter((p) => p.designation === roleCode);
        if (!pool.length) continue;
        wanted++;
        if (state.rosterAssignments.some((a) => a.rosterId === roster.id && a.date === date && a.shiftId === shiftId && a.roleCode === roleCode)) { filled++; continue; }
        if (await admin.cmd('assignRosterShift', [{ rosterId: roster.id, date, shiftId, roleCode, personnelId: pool[s % pool.length].id }], 'roster slots')) filled++;
      }
    }
  }
  if (filled) await admin.cmd('publishWeeklyRoster', [{ rosterId: roster.id, exceptionReason: 'Synthetic demonstration roster: some roles are intentionally unfilled.' }], 'published rosters');
  if (filled < wanted) console.log(`${post.id}: ${filled}/${wanted} roster slots`);
}

// ---- inspections, evidence and incidents
const types = ['Car', 'SUV', 'Truck', 'Bus', 'Car', 'Two-Wheeler'];
const base = (plate, type, extra = {}) => ({
  vehicleNo: plate, vehicleType: type, make: 'Synthetic', driver: { name: 'Synthetic driver' }, passengers: [],
  purpose: 'Synthetic demonstration', destination: 'Synthetic destination', documents: [], cashAmount: null,
  cashCheckStatus: 'not_checked', goods: '', photos: [], remarks: 'Synthetic demonstration record.', result: 'cleared',
  inspectionMode: 'quick', ...extra,
});
let serial = 1000;
const plate = () => `KA14ZZ${++serial}`;
const submit = async (officer, inspection, incident, journeyAction, media = []) => {
  const done = await officer.cmd('submitInspection', [{ inspection, incident, journeyAction }], 'inspections');
  if (done && media.length) {
    const now = new Date().toISOString();
    await officer.cmd('registerEvidenceMetadata', [media.map((m) => ({
      mediaId: m.id, originalFilename: m.name, mimeType: m.mimeType, sizeBytes: m.sizeBytes, kind: m.kind, sha256: m.sha256,
      hashSource: 'client_local', verificationStatus: 'local_unverified', uploadedAt: now, uploadedBy: officer.user.id,
      checkPostId: officer.user.checkPostId, inspectionId: done.inspection.id, incidentId: done.incident?.id,
      description: 'Synthetic test pattern, not a real scene.', history: [],
    }))], 'evidence registrations');
  }
  return done;
};

// Different volumes per post, so the workload heatmap shows contrast.
const volume = [9, 7, 5, 4, 3, 2, 2];
for (const [i, officer] of officers.entries()) {
  for (let n = 0; n < volume[i]; n++) await submit(officer, base(plate(), types[(i + n) % types.length]));
}

const violations = [
  { officer: 0, category: 'cash', cash: 185000, goods: 'Currency bundle (synthetic)', video: true },
  { officer: 1, category: 'liquor', goods: '36 bottles (synthetic)', video: false },
  { officer: 2, category: 'other', goods: 'Campaign material (synthetic)', video: false },
  { officer: 3, category: 'cash', cash: 92000, goods: 'Currency (synthetic)', video: false },
  { officer: 0, category: 'weapons', goods: 'Replica item (synthetic)', video: false },
];
const incidents = [];
for (const v of violations) {
  const officer = officers[v.officer];
  const media = [await upload(officer, 'vehicle_photo', 'synthetic-photo.jpg', photo)];
  if (v.video) media.push(await upload(officer, 'video', 'synthetic-video.webm', video));
  const stored = media.filter(Boolean);
  const description = `Synthetic ${v.category} observation recorded for demonstration. Not a real event.`;
  const done = await submit(officer, base(plate(), 'SUV', {
    result: 'suspected', issues: [v.category], issueDescription: description, goods: v.goods, inspectionMode: 'detailed',
    cashAmount: v.cash ?? null, cashCheckStatus: v.cash ? 'cash_found' : 'not_checked',
    photoIds: stored.filter((m) => m.kind === 'vehicle_photo').map((m) => m.id),
    ...(stored.some((m) => m.kind === 'video') ? { videoId: stored.find((m) => m.kind === 'video').id } : {}),
  }), { category: v.category, description, evidence: stored.map((m) => `Evidence file ${m.name}`) }, undefined, stored);
  if (done?.incident) incidents.push({ ...done.incident, v });
}
// Optional evidence on a normal inspection.
const optional = (await upload(officers[0], 'vehicle_photo', 'optional-photo.jpg', Buffer.concat([photo, Buffer.from('optional')])));
if (optional) await submit(officers[0], base(plate(), 'Car', { photoIds: [optional.id] }), undefined, undefined, [optional]);

// ---- custody records and supervisory review
for (const [n, incident] of incidents.entries()) {
  if (n < 3) {
    const cash = incident.v.cash;
    await sup.cmd('addSeizureItem', [{
      incidentId: incident.id, itemCategory: incident.v.category === 'other' ? 'other' : incident.v.category,
      description: `Synthetic custody entry: ${incident.v.goods}`, quantity: incident.v.category === 'liquor' ? 36 : 1,
      unit: incident.v.category === 'liquor' ? 'bottles' : 'bundle', ...(cash ? { reportedAmountOrValue: cash } : {}),
      disposition: n === 1 ? 'referred_for_examination' : 'reported', evidenceIds: [],
    }], 'custody records');
  }
  if (n === 0 || n === 1) await sup.cmd('updateIncident', [incident.id, { status: n === 0 ? 'acknowledged' : 'investigating' }, { action: 'Supervisory review note', note: 'Synthetic review.' }], 'incident reviews');
}

// ---- journeys: a route discrepancy, a travel-time anomaly and one on the way
const journey = (officer, vehicleNumber, expected, minutes) => officer.cmd('startJourney', [{
  vehicleNumber, origin: 'Synthetic origin', declaredDestination: 'Synthetic destination', purposeOfTravel: 'Synthetic run',
  expectedNextCheckpostId: expected, expectedArrivalAt: new Date(Date.now() + minutes * 60000).toISOString(), estimatedDurationMinutes: minutes,
}], 'journeys');
const arrive = async (officer, vehicleNumber) => {
  const found = (await sup.workspace()).journeys.find((j) => j.vehicleNumber.replace(/\W/g, '') === vehicleNumber);
  if (found) await officer.cmd('recordJourneyArrival', [{ journeyId: found.id, expectedNextCheckpostId: null, explanation: 'Synthetic explanation' }], 'arrivals');
};
await journey(officers[0], 'KA14ZZ2001', 'cp-3', 90);
await arrive(officers[1], 'KA14ZZ2001'); // observed somewhere other than declared
await journey(officers[2], 'KA14ZZ2002', 'cp-4', 600);
await arrive(officers[3], 'KA14ZZ2002'); // far earlier than the estimate
await journey(officers[4], 'KA14ZZ2003', 'cp-6', 120);

// ---- coordination and reinforcement
for (const [i, level] of [[0, 'heavy'], [1, 'moderate']]) {
  await officers[i].cmd('sendCoordMessage', [{ type: 'operational_update', priority: 'urgent', subject: 'Synthetic congestion report', body: 'Synthetic demonstration message.', congestionLevel: level }], 'messages');
}
await sup.cmd('sendCoordMessage', [{ type: 'supervisory_instruction', priority: 'urgent', targetCheckPostId: 'cp-2', subject: 'Synthetic instruction', body: 'Synthetic demonstration message.', requiresAcknowledgement: true }], 'messages');
await officers[0].cmd('submitReinforcementRequest', [{ checkPostId: 'cp-1', additionalOfficersNeeded: 2, urgency: 'high', reason: 'Synthetic heavy traffic', expectedDuration: 'Current shift' }], 'reinforcement requests');
await officers[1].cmd('submitReinforcementRequest', [{ checkPostId: 'cp-2', additionalOfficersNeeded: 1, urgency: 'normal', reason: 'Synthetic relief', expectedDuration: '1 shift' }], 'reinforcement requests');

state = await sup.workspace();
console.log('created', counts);
console.log('stored', {
  inspections: state.inspections.length, incidents: state.incidents.length, journeys: state.journeys.length,
  journeyAlerts: state.journeyAlerts.length, travelTimeAnomalies: state.travelTimeAnomalies?.length,
  custody: state.seizureItems?.length, evidence: state.evidenceRecords?.length,
});
if (skipped.length) console.log(`${skipped.length} step(s) refused:\n` + [...new Set(skipped)].slice(0, 15).join('\n'));
