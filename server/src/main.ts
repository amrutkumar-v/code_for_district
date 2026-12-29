import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { User } from '../../src/types';
import * as auth from './auth';
import { createDb, HttpError, transaction } from './db';
import { runCommand } from './engine';
import * as media from './media';
import { readSnapshot } from './state';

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
const MFA_KEY = Buffer.from(need('ECP_MFA_KEY'), 'base64');
const URL_SECRET = need('ECP_URL_SECRET');
const EVIDENCE_DIR = path.resolve(need('ECP_EVIDENCE_DIR'));
const STATIC_DIR = env.ECP_STATIC_DIR ? path.resolve(env.ECP_STATIC_DIR) : null;

// ---------------------------------------------------------------- realtime
interface Listener { res: ServerResponse; tokenHash: string }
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

const snapshotFor = (user: User) => transaction(db.reader, (c) => readSnapshot(c, user));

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

/** GET collections of the handover contract, served from the caller's scoped snapshot. */
const LISTS: Record<string, string> = {
  '/api/admin/users': 'users', '/api/checkposts': 'checkPosts', '/api/inspections': 'inspections',
  '/api/incidents': 'incidents', '/api/journeys': 'journeys', '/api/journey-alerts': 'journeyAlerts',
  '/api/travel-time-anomalies': 'travelTimeAnomalies', '/api/route-estimates': 'routeEstimates',
  '/api/inspection-corrections': 'inspectionCorrections', '/api/seizures': 'seizureItems',
  '/api/coordination/messages': 'coordMessages', '/api/coordination/reinforcements': 'reinforcementRequests',
  '/api/deployments/assignments': 'officerAssignments', '/api/rosters/personnel': 'personnelRecords',
  '/api/rosters/shifts': 'shiftDefinitions', '/api/audit-logs': 'auditLogs',
};
const FILTERS = ['checkPostId', 'status', 'category', 'result', 'vehicleType', 'vehicleNo', 'officerId', 'policeStation', 'department', 'entityType', 'entityId', 'incidentId', 'disposition'];

function listResponse(items: Record<string, unknown>[], url: URL) {
  let out = items;
  for (const f of FILTERS) {
    const want = url.searchParams.get(f);
    if (want) out = out.filter((r) => String(r[f]) === want);
  }
  const at = (r: Record<string, unknown>) => String(r.createdAt ?? r.time ?? '');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (from) out = out.filter((r) => at(r) >= from);
  if (to) out = out.filter((r) => at(r) <= `${to}\uffff`);
  const sortBy = url.searchParams.get('sortBy');
  if (sortBy) {
    const dir = url.searchParams.get('sortDir') === 'asc' ? 1 : -1;
    out = [...out].sort((a, b) => dir * String(a[sortBy] ?? '').localeCompare(String(b[sortBy] ?? '')));
  }
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const pageSize = Math.min(500, Math.max(1, Number(url.searchParams.get('pageSize')) || 100));
  return { items: out.slice((page - 1) * pageSize, page * pageSize), total: out.length, page, pageSize };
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
    await readSnapshotScope(c, user);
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
const readSnapshotScope = (c: import('pg').PoolClient, user: User) =>
  c.query(
    `select set_config('app.user_id', $1, true), set_config('app.role', $2, true),
            set_config('app.check_post_id', $3, true), set_config('app.stations', $4, true)`,
    [user.id, user.role, user.checkPostId ?? '', JSON.stringify(user.stationScope ?? [])]
  );

// ---------------------------------------------------------------- router
async function handle(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://local');
  const p = url.pathname;
  const method = req.method ?? 'GET';
  const ip = req.socket.remoteAddress ?? '';

  if (!p.startsWith('/api/')) return serveStatic(res, p);
  if (p === '/api/health') {
    await db.engine.query('select 1');
    return send(res, 200, { ok: true });
  }
  if (method === 'POST' && (p === '/api/auth/login' || p === '/api/auth/mfa/verify')) {
    const b = await json(req);
    const out = p.endsWith('login')
      ? await auth.login(db, b.identifier, b.password, ip)
      : await auth.verifyMfa(db, MFA_KEY, b.challengeId, b.code, ip);
    if ('challenge' in out) return send(res, 200, out.challenge);
    return send(res, 200, out.user, { 'Set-Cookie': auth.sessionCookies(out.session.token, out.session.csrf, SECURE) });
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
  if (p === '/api/events/stream' && method === 'GET') {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    // Tells a (re)connecting client to reconcile: anything missed is in the snapshot.
    res.write(`retry: 3000\ndata: ${JSON.stringify({ id: `sync-${++eventId}`, type: 'sync', entityId: 'workspace', occurredAt: new Date().toISOString() })}\n\n`);
    const listener = { res, tokenHash: session.tokenHash };
    listeners.add(listener);
    res.on('close', () => listeners.delete(listener));
    return;
  }
  if (p === '/api/workspace' && method === 'GET') return send(res, 200, await snapshotFor(user));
  if (p === '/api/reports/consolidated' && method === 'GET') return send(res, 200, await consolidatedReport(user, url));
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
    const version = Number(req.headers['x-record-version']);
    const firstArg = command.args[0];
    const out = await runCommand(db, {
      ...command,
      user,
      idempotencyKey: String(req.headers['idempotency-key'] ?? '').slice(0, 120) || undefined,
      expected: version && typeof firstArg === 'string' ? { id: firstArg, version } : undefined,
    });
    publish(out.changed);
    return send(res, 200, { result: out.result, replayed: out.replayed });
  }

  // Evidence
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
    const bytes = await media.readContent(EVIDENCE_DIR, m);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': m.mime_type,
      'Content-Length': bytes.length,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(m.name)}`,
    });
    return res.end(bytes);
  }

  if (method === 'GET' && Object.hasOwn(LISTS, p)) {
    const snapshot = await snapshotFor(user);
    return send(res, 200, listResponse(snapshot[LISTS[p]] as Record<string, unknown>[], url));
  }
  const one = method === 'GET' && /^\/api\/(inspections|incidents|checkposts|journeys)\/([^/]+)$/.exec(p);
  if (one) {
    const key = one[1] === 'checkposts' ? 'checkPosts' : one[1];
    const found = ((await snapshotFor(user))[key] as { id: string }[]).find((r) => r.id === one[2]);
    if (!found) throw new HttpError(404, 'NOT_FOUND', 'Record not found.');
    const table = key === 'checkPosts' ? 'check_posts' : key;
    const v = await db.engine.query(`select version from ecp.${table} where id = $1`, [one[2]]);
    return send(res, 200, found, { 'X-Record-Version': String(v.rows[0]?.version ?? '') });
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
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  });
  res.end(body);
}

createServer((req, res) => {
  handle(req, res).catch((err) => {
    if (err instanceof HttpError) {
      return send(res, err.status, { code: err.code, message: err.message }, err.headers);
    }
    const pgCode = (err as { code?: string }).code;
    if (pgCode === '23505') return send(res, 409, { code: 'CONFLICT', message: 'That record already exists or the slot is taken.' });
    if (pgCode === '23503' || pgCode === '23514') return send(res, 422, { code: 'VALIDATION', message: 'The data breaks a database rule.' });
    console.error(err);
    if (res.headersSent) return res.end();
    send(res, 500, { code: 'INTERNAL', message: 'The server could not complete the request.' });
  });
}).listen(PORT, HOST, () => console.log(`ECP backend listening on http://${HOST}:${PORT}`));
