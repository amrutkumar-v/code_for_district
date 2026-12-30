import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { User } from '../../src/types';
import * as accounts from './accounts';
import { analytics } from './analytics';
import { routeEstimate } from './routing';
import * as auth from './auth';
import { createDb, HttpError, transaction } from './db';
import { runCommand } from './engine';
import * as media from './media';
import { readSnapshot, setReadScope } from './state';

const env = process.env;
const need = (name: string) => {
  const v = env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};
const db = createDb(env);
const PORT = Number(env.ECP_PORT ?? 8797);
const HOST = env.ECP_HOST ?? '127.0.0.1';
const SECURE = env.ECP_SECURE_COOKIES === 'true';
// Behind a TLS-terminating proxy every socket has the proxy's address, so sign-in limits would be shared
// by all users. Only then take the address the proxy appended; never trust the header otherwise.
const TRUST_PROXY = env.ECP_TRUST_PROXY === 'true';
const MFA_KEY = Buffer.from(need('ECP_MFA_KEY'), 'base64');
const URL_SECRET = need('ECP_URL_SECRET');
const EVIDENCE_DIR = path.resolve(need('ECP_EVIDENCE_DIR'));
const STATIC_DIR = env.ECP_STATIC_DIR ? path.resolve(env.ECP_STATIC_DIR) : null;

// ---------------------------------------------------------------- realtime
interface Listener { res: ServerResponse; tokenHash: string; userId: string }
function dropListeners(match: (l: Listener) => boolean) {
  for (const l of listeners) if (match(l)) l.res.end();
}
const listeners = new Set<Listener>();
let eventId = Date.now();
/** Events carry no record data: each client re-reads its own row-level-secured snapshot. */
function publish(changed: string[]) {
  if (changed.length === 0) return;
  const frame = `id: ${++eventId}\ndata: ${JSON.stringify({ id: String(eventId), type: 'workspace.changed', entityId: 'workspace', changed, occurredAt: new Date().toISOString() })}\n\n`;
  for (const l of listeners) l.res.write(frame);
}
setInterval(async () => {
  for (const l of listeners) {
    const alive = await db.engine
      .query('select 1 from ecp.sessions where token_hash = $1 and revoked_at is null and expires_at > now()', [l.tokenHash])
      .catch(() => null);
    if (alive && alive.rowCount === 0) l.res.end();
    else l.res.write(': keepalive\n\n');
  }
}, 25_000).unref();

// ---------------------------------------------------------------- helpers
const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  ...(SECURE ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
};
// Everything is served from this origin except the OpenStreetMap tiles. 'wasm-unsafe-eval' and blob:
// are what the local OCR worker and the evidence previews need; inline styles come from the map library.
const PAGE_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=(self)',
  'Content-Security-Policy': [
    "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://*.tile.openstreetmap.org", "media-src 'self' blob:", "worker-src 'self' blob:",
    "connect-src 'self' blob: data:", "frame-src 'self' blob:", "object-src 'none'", "base-uri 'self'",
    "form-action 'self'", "frame-ancestors 'none'",
  ].join('; '),
  ...(SECURE ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
};
function send(res: ServerResponse, status: number, body?: unknown, headers: Record<string, string | string[]> = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}
async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'TOO_LARGE', 'Request body is too large.');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}
async function json(req: IncomingMessage): Promise<Record<string, unknown>> {
  const raw = await readBody(req, 1 << 20);
  if (raw.length === 0) return {};
  if (!(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, 'UNSUPPORTED_TYPE', 'Send JSON.');
  try {
    const v = JSON.parse(raw.toString('utf8'));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch { /* fall through */ }
  throw new HttpError(400, 'BAD_JSON', 'Request body is not a JSON object.');
}

const SIGN_IN_PATHS = new Set(['/api/auth/login', '/api/auth/mfa/verify', '/api/auth/mfa/enrol', '/api/auth/password/complete']);
const snapshotFor = (user: User) => transaction(db.reader, (c) => readSnapshot(c, user));
const asUser = <T>(user: User, work: (c: import('pg').PoolClient) => Promise<T>) =>
  transaction(db.reader, async (c) => {
    await setReadScope(c, user);
    return work(c);
  });

// ---------------------------------------------------------------- REST contract -> business commands
type Rest = [method: string, pattern: RegExp, command: string, args: (m: string[], b: Record<string, unknown>) => unknown[], pick?: string];
const REST: Rest[] = [
  ['POST', /^\/api\/inspections$/, 'submitInspection', (_, b) => [b]],
  ['PATCH', /^\/api\/incidents\/([^/]+)$/, 'updateIncident', (m, b) => [m[1], b, b.note ? { action: 'Supervisory review note', note: b.note } : undefined]],
  ['POST', /^\/api\/incidents\/([^/]+)\/notes$/, 'updateIncident', (m, b) => [m[1], {}, { action: 'Supervisory review note', note: b.note }]],
  ['POST', /^\/api\/checkposts$/, 'addCheckPost', (_, b) => [b]],
  ['PATCH', /^\/api\/checkposts\/([^/]+)(?:\/coordinates)?$/, 'updateCheckPost', (m, b) => [m[1], b]],
  ['POST', /^\/api\/checkposts\/([^/]+)\/extend$/, 'extendCheckPostDates', (m, b) => [{ checkPostId: m[1], newEndDate: b.newEndDate, reason: b.reason }]],
  ['PATCH', /^\/api\/admin\/users\/([^/]+)$/, 'updateUser', (m, b) => [m[1], b]],
  ['PATCH', /^\/api\/journey-alerts\/([^/]+)$/, 'reviewJourneyAlert', (m, b) => [{ ...b, alertId: m[1] }]],
  ['PATCH', /^\/api\/travel-time-anomalies\/([^/]+)$/, 'reviewTravelTimeAnomaly', (m, b) => [{ ...b, anomalyId: m[1] }]],
  ['POST', /^\/api\/inspections\/([^/]+)\/corrections$/, 'requestInspectionCorrection', (m, b) => [{ ...b, inspectionId: m[1] }]],
  ['POST', /^\/api\/inspections\/([^/]+)\/amendments$/, 'addInspectionAmendment', (m, b) => [{ ...b, inspectionId: m[1] }]],
  ['PATCH', /^\/api\/inspection-corrections\/([^/]+)$/, 'reviewInspectionCorrection', (m, b) => [{ correctionId: m[1], decision: b.approvalStatus, approvalNote: b.approvalNote }]],
  ['POST', /^\/api\/journeys\/([^/]+)\/arrivals$/, 'recordJourneyArrival', (m, b) => [{ ...b, journeyId: m[1] }]],
  ['POST', /^\/api\/inspections\/([^/]+)\/ocr-reviews$/, 'attachOcrReview', (m, b) => [{ inspectionId: m[1], review: b.review }]],
  ['POST', /^\/api\/inspections\/([^/]+)\/duplicate-acknowledgement$/, 'acknowledgeDuplicateInspection', (m, b) => [{ inspectionId: m[1], ack: b }]],
  ['PUT', /^\/api\/route-estimates\/([^/]+)\/([^/]+)$/, 'upsertRouteEstimate', (m, b) => [{ ...(b.estimate as object), originCheckpostId: m[1], destinationCheckpostId: m[2] }, 'OVERRIDDEN', b.reason]],
  ['POST', /^\/api\/evidence\/metadata$/, 'registerEvidenceMetadata', (_, b) => [b.records ?? [b]]],
  ['POST', /^\/api\/seizures$/, 'addSeizureItem', (_, b) => [b]],
  ['PATCH', /^\/api\/seizures\/([^/]+)$/, 'updateSeizureDisposition', (m, b) => [{ ...b, seizureId: m[1], nextDisposition: b.disposition ?? b.nextDisposition }]],
  ['POST', /^\/api\/coordination\/messages$/, 'sendCoordMessage', (_, b) => [b]],
  ['POST', /^\/api\/coordination\/messages\/([^/]+)\/acknowledge$/, 'acknowledgeCoordMessage', (m, b) => [{ messageId: m[1], responseNote: b.responseNote }]],
  ['POST', /^\/api\/coordination\/messages\/([^/]+)\/resolve$/, 'resolveCoordMessage', (m, b) => [{ messageId: m[1], resolutionNote: b.resolutionNote }]],
  ['POST', /^\/api\/coordination\/reinforcements$/, 'submitReinforcementRequest', (_, b) => [b]],
  ['PATCH', /^\/api\/coordination\/reinforcements\/([^/]+)$/, 'updateReinforcementRequestStatus', (m, b) => [{ ...b, requestId: m[1] }]],
  ['POST', /^\/api\/deployments\/assignments$/, 'createOfficerAssignment', (_, b) => [b]],
  ['POST', /^\/api\/deployments\/assignments\/([^/]+)\/renew$/, 'renewOfficerAssignment', (m, b) => [{ ...b, assignmentId: m[1] }]],
  ['POST', /^\/api\/rosters\/personnel$/, 'upsertPersonnelRecord', (_, b) => [{ ...b, id: undefined }]],
  ['PATCH', /^\/api\/rosters\/personnel\/([^/]+)$/, 'upsertPersonnelRecord', (m, b) => [{ ...b, id: m[1] }]],
  ['PUT', /^\/api\/rosters\/shifts$/, 'updateShiftDefinitions', (_, b) => [b.shifts]],
  ['PUT', /^\/api\/rosters\/role-requirements$/, 'updateRoleRequirements', (_, b) => [b.counts ?? b]],
  ['POST', /^\/api\/rosters\/weekly$/, 'createWeeklyRoster', (_, b) => [b]],
  ['POST', /^\/api\/rosters\/weekly\/([^/]+)\/assignments$/, 'assignRosterShift', (m, b) => [{ ...b, rosterId: m[1] }]],
  ['POST', /^\/api\/rosters\/weekly\/([^/]+)\/publish$/, 'publishWeeklyRoster', (m, b) => [{ rosterId: m[1], exceptionReason: b.exceptionReason }]],
  ['POST', /^\/api\/analytics\/insights\/([^/]+)\/review$/, 'reviewOperationalInsight', (m, b) => [{ ...b, dedupKey: decodeURIComponent(m[1]) }]],
];

/** GET collections of the handover contract: paginated SQL under the caller's row-level security. */
const LISTS: Record<string, string> = {
  '/api/admin/users': 'users', '/api/checkposts': 'check_posts', '/api/inspections': 'inspections',
  '/api/incidents': 'incidents', '/api/journeys': 'journeys', '/api/journey-alerts': 'journey_alerts',
  '/api/travel-time-anomalies': 'travel_time_anomalies', '/api/route-estimates': 'route_estimates',
  '/api/inspection-corrections': 'inspection_corrections', '/api/seizures': 'seizure_items',
  '/api/coordination/messages': 'coord_messages', '/api/coordination/reinforcements': 'reinforcement_requests',
  '/api/deployments/assignments': 'officer_assignments', '/api/rosters/personnel': 'personnel_records',
  '/api/rosters/shifts': 'shift_definitions', '/api/audit-logs': 'audit_logs',
};
const FILTERS = ['checkPostId', 'status', 'category', 'result', 'vehicleType', 'vehicleNo', 'officerId', 'policeStation', 'department', 'entityType', 'entityId', 'incidentId', 'disposition'];
const CREATED = `coalesce(doc->>'createdAt', doc->>'time', '')`;

async function listRecords(user: User, table: string, url: URL) {
  const params: unknown[] = [];
  const where = ['true'];
  const bind = (value: unknown) => `$${params.push(value)}`;
  for (const field of FILTERS) {
    const want = url.searchParams.get(field);
    if (want) where.push(`doc->>'${field}' = ${bind(want)}`); // field names come from the fixed list above
  }
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (from) where.push(`${CREATED} >= ${bind(from)}`);
  if (to) where.push(`${CREATED} <= ${bind(`${to}\uffff`)}`);
  const sortBy = url.searchParams.get('sortBy');
  const direction = url.searchParams.get('sortDir') === 'asc' ? 'asc' : 'desc';
  const order = sortBy ? `doc->>${bind(sortBy)} ${direction}, ord desc` : 'ord desc';
  const page = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1));
  const pageSize = Math.min(500, Math.max(1, Math.floor(Number(url.searchParams.get('pageSize')) || 100)));
  const condition = where.join(' and ');
  return asUser(user, async (c) => {
    const countParams = params.slice(0, sortBy ? -1 : params.length);
    const total = await c.query(`select count(*)::int n from ecp.${table} where ${condition}`, countParams);
    const rows = await c.query(
      `select doc from ecp.${table} where ${condition} order by ${order} limit ${pageSize} offset ${(page - 1) * pageSize}`,
      params
    );
    return { items: rows.rows.map((r) => r.doc), total: total.rows[0].n, page, pageSize };
  });
}

/** IST calendar-day boundaries over UTC timestamps; runs under the caller's row-level security. */
async function consolidatedReport(user: User, url: URL) {
  if (user.role !== 'admin' && user.role !== 'supervisor') throw new HttpError(403, 'FORBIDDEN', 'Reports are restricted.');
  const day = (name: string) => {
    const v = url.searchParams.get(name);
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(422, 'VALIDATION', `${name} must be YYYY-MM-DD.`);
    return v || null;
  };
  const params = [day('from'), day('to'), url.searchParams.get('checkPostId') || null];
  const where = `($1::date is null or (doc->>'createdAt')::timestamptz >= ($1::date::timestamp at time zone 'Asia/Kolkata'))
    and ($2::date is null or (doc->>'createdAt')::timestamptz < (($2::date + 1)::timestamp at time zone 'Asia/Kolkata'))
    and ($3::text is null or check_post_id = $3)`;
  return transaction(db.reader, async (c) => {
    await setReadScope(c, user);
    const totals = await c.query(
      `select count(*)::int as inspections,
         count(*) filter (where result = 'suspected')::int as suspected,
         count(*) filter (where result <> 'suspected')::int as cleared,
         coalesce(sum((doc->>'cashAmount')::numeric), 0)::float8 as "reportedCash",
         count(*) filter (where doc->>'cashAmount' is null)::int as "uncheckedCashCount"
       from ecp.inspections where ${where}`, params);
    const byPost = await c.query(
      `select check_post_id as "checkPostId", count(*)::int as inspections,
         count(*) filter (where result = 'suspected')::int as suspected
       from ecp.inspections where ${where} group by check_post_id order by check_post_id`, params);
    const incidents = await c.query(
      `select doc->>'category' as category, status, count(*)::int as count
       from ecp.incidents where ${where} group by 1, 2 order by 1, 2`, params);
    await db.engine.query('insert into ecp.security_audit (actor_id, action, ok) values ($1, $2, true)', [user.id, 'report.consolidated']);
    return { ...totals.rows[0], byCheckPost: byPost.rows, incidents: incidents.rows, timezone: 'Asia/Kolkata', generatedAt: new Date().toISOString() };
  });
}
// ---------------------------------------------------------------- router
async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://local');
  const p = url.pathname;
  const method = req.method ?? 'GET';
  const forwarded = TRUST_PROXY ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : '';
  const ip = forwarded || (req.socket.remoteAddress ?? '');

  if (!p.startsWith('/api/')) return serveStatic(res, p);
  if (p === '/api/health') {
    await db.engine.query('select 1');
    return send(res, 200, { ok: true, environment: process.env.ECP_ENVIRONMENT ?? 'production' });
  }
  if (method === 'POST' && SIGN_IN_PATHS.has(p)) {
    const b = await json(req);
    const out =
      p === '/api/auth/login' ? await auth.login(db, MFA_KEY, b.identifier, b.password, ip)
      : p === '/api/auth/mfa/verify' ? await auth.verifyMfa(db, MFA_KEY, b.challengeId, b.code, ip)
      : p === '/api/auth/mfa/enrol' ? await auth.completeEnrolment(db, MFA_KEY, b.challengeId, b.code, ip)
      : await auth.completePasswordChange(db, MFA_KEY, b.challengeId, b.newPassword, ip);
    if ('challenge' in out) return send(res, 200, out.challenge);
    const body = 'recoveryCodes' in out ? { ...out.user, recoveryCodes: out.recoveryCodes } : out.user;
    return send(res, 200, body, { 'Set-Cookie': auth.sessionCookies(out.session.token, out.session.csrf, SECURE) });
  }

  const session = await auth.readSession(db, req);
  if (!session) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in to continue.');
  const { user } = session;
  auth.rateLimit(`user:${user.id}`, 600, 60_000);
  if (method !== 'GET' && req.headers['x-csrf-token'] !== session.csrf) {
    throw new HttpError(403, 'CSRF', 'Your session token is missing or out of date. Reload and try again.');
  }

  if (p === '/api/auth/me') return send(res, 200, user);
  if (p === '/api/auth/logout' && method === 'POST') {
    await auth.logout(db, session.tokenHash);
    for (const l of listeners) if (l.tokenHash === session.tokenHash) l.res.end();
    return send(res, 204, undefined, { 'Set-Cookie': auth.sessionCookies('', '', SECURE, 0) });
  }
  if (p === '/api/auth/password' && method === 'POST') {
    const b = await json(req);
    await auth.changePassword(db, session, b.currentPassword, b.newPassword, ip);
    dropListeners((l) => l.userId === user.id && l.tokenHash !== session.tokenHash);
    return send(res, 204);
  }
  if (p === '/api/admin/accounts' || p.startsWith('/api/admin/accounts/')) {
    if (user.role !== 'admin') {
      await auth.securityLog(db, user.id, 'account.denied', false, ip, p);
      throw new HttpError(403, 'FORBIDDEN', 'Account management is restricted to administrators.');
    }
    if (p === '/api/admin/accounts' && method === 'GET') return send(res, 200, { items: await accounts.listAccounts(db) });
    if (p === '/api/admin/accounts' && method === 'POST') {
      const created = await accounts.createAccount(db, user, await json(req));
      publish(['users']);
      return send(res, 201, created);
    }
    const action = method === 'POST' && /^\/api\/admin\/accounts\/([^/]+)\/([a-z-]+)$/.exec(p);
    if (action) {
      const out = await accounts.accountAction(db, user, action[1], action[2]);
      if (action[2] !== 'activate') dropListeners((l) => l.userId === action[1]);
      return send(res, 200, out);
    }
    throw new HttpError(404, 'NOT_FOUND', 'No such endpoint.');
  }
  if (p === '/api/events/stream' && method === 'GET') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    // Tells a (re)connecting client to reconcile: anything missed is in the snapshot.
    res.write(`retry: 3000\ndata: ${JSON.stringify({ id: `sync-${++eventId}`, type: 'sync', entityId: 'workspace', occurredAt: new Date().toISOString() })}\n\n`);
    const listener = { res, tokenHash: session.tokenHash, userId: user.id };
    listeners.add(listener);
    res.on('close', () => listeners.delete(listener));
    return;
  }
  if (p === '/api/workspace' && method === 'GET') return send(res, 200, await snapshotFor(user));
  if (p === '/api/reports/consolidated' && method === 'GET') return send(res, 200, await consolidatedReport(user, url));
  if (method === 'GET' && ['/api/analytics/geo', '/api/analytics/insights', '/api/deployments/summary'].includes(p)) {
    return send(res, 200, await analytics(db, user, p, url));
  }
  if (method === 'GET' && p === '/api/rosters/weekly') {
    const post = url.searchParams.get('checkPostId');
    const station = url.searchParams.get('policeStation');
    return send(res, 200, await asUser(user, async (c) => {
      const rosters = await c.query(
        `select doc from ecp.weekly_rosters where ($1::text is null or check_post_id = $1)
           and ($2::text is null or doc->>'policeStation' = $2) order by ord desc limit 200`,
        [post, station]
      );
      const assignments = await c.query(`select doc from ecp.roster_assignments where doc->>'rosterId' = any($1) order by ord`, [
        rosters.rows.map((r) => r.doc.id),
      ]);
      return { rosters: rosters.rows.map((r) => r.doc), assignments: assignments.rows.map((r) => r.doc) };
    }));
  }
  if (method === 'POST' && p === '/api/routing/estimate') {
    const b = await json(req);
    const estimate = await routeEstimate(db, user, b.originCheckpostId, b.destinationCheckpostId);
    if (estimate.source === 'authorized_provider') {
      const out = await runCommand(db, { name: 'upsertRouteEstimate', args: [estimate, 'REFRESHED', 'Authorised routing provider'], user });
      publish(out.changed);
    }
    return send(res, 200, estimate);
  }
  if (p === '/api/users/me/preferences' && method === 'GET') {
    const { rows } = await db.engine.query('select doc from ecp.settings where id = $1', [`pref:${user.id}`]);
    return send(res, 200, rows[0]?.doc.value ?? {});
  }
  if (p === '/api/users/me/preferences' && method === 'PUT') {
    const b = await json(req);
    if (b.language !== 'en' && b.language !== 'kn') throw new HttpError(422, 'VALIDATION', 'Unsupported language.');
    const pref = { language: b.language, updatedAt: new Date().toISOString() };
    await db.engine.query(
      `insert into ecp.settings (id, doc) values ($1, $2) on conflict (id) do update set doc = excluded.doc, updated_at = now()`,
      [`pref:${user.id}`, JSON.stringify({ value: pref })]
    );
    return send(res, 200, pref);
  }

  // Business commands: the generic endpoint used by the web app, and the REST contract.
  let command: { name: string; args: unknown[] } | null = null;
  const cmd = method === 'POST' && /^\/api\/commands\/([A-Za-z]+)$/.exec(p);
  if (cmd) {
    const b = await json(req);
    if (!Array.isArray(b.args)) throw new HttpError(422, 'VALIDATION', 'args must be a list.');
    command = { name: cmd[1], args: b.args };
  } else if (method !== 'GET') {
    const route = REST.find(([m, re]) => m === method && re.test(p));
    if (route) command = { name: route[2], args: route[3](route[1].exec(p)!, await json(req)) };
  }
  if (command) {
    const header = req.headers['x-record-version'];
    const version = header === undefined || header === '' ? undefined : Number(header);
    const out = await runCommand(db, {
      ...command,
      user,
      idempotencyKey: String(req.headers['idempotency-key'] ?? '').slice(0, 120) || undefined,
      expectedVersion: Number.isInteger(version) ? version : undefined,
    });
    // A changed role or assignment takes effect by signing the person in again.
    if (command.name === 'updateUser' && command.args[0] !== user.id) {
      await accounts.revokeSessions(db.engine, String(command.args[0]));
      dropListeners((l) => l.userId === command!.args[0]);
    }
    publish(out.changed);
    // The command endpoint keeps its envelope; REST routes answer with the record, as the provider contract expects.
    if (cmd) return send(res, 200, { result: out.result, replayed: out.replayed });
    if (out.result === null) throw new HttpError(404, 'NOT_FOUND', 'Record not found.');
    return send(res, 200, out.result ?? {});
  }

  // Evidence
  const verify = method === 'POST' && /^\/api\/media\/([^/]+)\/verify$/.exec(p);
  if (verify) {
    const b = await json(req);
    const m = await media.authorizeMedia(db, user, verify[1]);
    await media.readContent(db, EVIDENCE_DIR, m); // the stored bytes still match the hash taken at upload
    const match = b.expectedSha256 === m.sha256;
    const out = await runCommand(db, {
      name: 'recordEvidenceCheck',
      args: [{
        mediaId: m.id,
        action: match ? 'server_verified' : 'verified_local_mismatch',
        verificationStatus: match ? 'server_verified' : 'mismatch',
        note: match ? 'Server compared the stored file with the supplied hash: match.' : 'Supplied hash does not match the stored file.',
      }],
      user,
    });
    publish(out.changed);
    return send(res, 200, out.result ?? {});
  }
  const upload = method === 'PUT' && /^\/api\/media\/([^/]+)$/.exec(p);
  if (upload) {
    auth.rateLimit(`upload:${user.id}`, 60, 60_000);
    const bytes = await readBody(req, media.MAX_UPLOAD);
    const stored = await media.storeMedia(db, EVIDENCE_DIR, user, upload[1], url.searchParams.get('kind') ?? '', url.searchParams.get('name') ?? '', bytes);
    await auth.securityLog(db, user.id, 'media.upload', true, ip, upload[1]);
    return send(res, 201, stored);
  }
  const link = method === 'GET' && /^\/api\/media\/([^/]+)\/url$/.exec(p);
  if (link) {
    const m = await media.authorizeMedia(db, user, link[1]);
    await auth.securityLog(db, user.id, 'media.access', true, ip, m.id);
    return send(res, 200, {
      downloadUrl: media.signUrl(URL_SECRET, m.id, user.id),
      name: m.name, mimeType: m.mime_type, sizeBytes: Number(m.size_bytes), kind: m.kind, sha256: m.sha256,
      createdAt: m.created_at, expiresAt: new Date(Date.now() + 120_000).toISOString(),
    });
  }
  const content = method === 'GET' && /^\/api\/media\/([^/]+)\/content$/.exec(p);
  if (content) {
    media.checkSignature(URL_SECRET, content[1], user.id, url.searchParams.get('exp') ?? '', url.searchParams.get('sig') ?? '');
    const m = await media.authorizeMedia(db, user, content[1]);
    const bytes = await media.readContent(db, EVIDENCE_DIR, m);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': m.mime_type,
      'Content-Length': bytes.length,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(m.name)}`,
    });
    return res.end(bytes);
  }

  if (method === 'GET' && Object.hasOwn(LISTS, p)) return send(res, 200, await listRecords(user, LISTS[p], url));
  const one = method === 'GET' && /^\/api\/(inspections|incidents|checkposts|journeys)\/([^/]+)$/.exec(p);
  if (one) {
    const table = one[1] === 'checkposts' ? 'check_posts' : one[1];
    const { rows } = await asUser(user, (c) => c.query(`select doc, version from ecp.${table} where id = $1`, [one[2]]));
    if (!rows[0]) throw new HttpError(404, 'NOT_FOUND', 'Record not found.');
    return send(res, 200, rows[0].doc, { 'X-Record-Version': String(rows[0].version) });
  }
  throw new HttpError(404, 'NOT_FOUND', 'No such endpoint.');
}

// ---------------------------------------------------------------- built web app (optional, same origin)
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.geojson': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.gz': 'application/gzip',
};
async function serveStatic(res: ServerResponse, pathname: string) {
  if (!STATIC_DIR) return send(res, 404, { code: 'NOT_FOUND', message: 'No such endpoint.' });
  let file = path.join(STATIC_DIR, path.normalize(decodeURIComponent(pathname)));
  if (!file.startsWith(STATIC_DIR) || !path.extname(file)) file = path.join(STATIC_DIR, 'index.html');
  const body = await readFile(file).catch(() => null);
  if (!body) return send(res, 404, { code: 'NOT_FOUND', message: 'Not found.' });
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    ...PAGE_HEADERS,
  });
  res.end(body);
}

const ACCESS_LOG = process.env.ECP_ACCESS_LOG === 'true';

const server = createServer((req, res) => {
  if (ACCESS_LOG) {
    // Method, path without query string, status and duration only: no identifiers beyond the path, no bodies.
    const started = Date.now();
    const route = (req.url ?? '').split('?')[0];
    console.log(`> ${req.method} ${route}`);
    res.on('close', () => console.log(`< ${res.writableFinished ? res.statusCode : 'aborted'} ${req.method} ${route} ${Date.now() - started}ms`));
  }
  handle(req, res).catch((err) => {
    if (err instanceof HttpError) {
      return send(res, err.status, { code: err.code, message: err.message, details: err.details }, err.headers);
    }
    const pgCode = (err as { code?: string }).code;
    if (pgCode === '23505') return send(res, 409, { code: 'CONFLICT', message: 'That record already exists or the slot is taken.' });
    if (pgCode === '23503' || pgCode === '23514') return send(res, 422, { code: 'VALIDATION', message: 'The data breaks a database rule.' });
    console.error(err);
    if (res.headersSent) return res.end();
    send(res, 500, { code: 'INTERNAL', message: 'The server could not complete the request.' });
  });
}).listen(PORT, HOST, () => console.log(`ECP backend listening on http://${HOST}:${PORT}`));

// Hosts stop a container with SIGTERM: stop accepting work, let requests in flight finish, then exit.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close(() => void Promise.allSettled([db.engine.end(), db.reader.end()]).then(() => process.exit(0)));
    for (const l of listeners) l.res.end();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
