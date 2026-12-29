import type pg from 'pg';
import type { User } from '../../src/types';
import type { Filter, Scope } from './scope';

/** store key -> [table, id field, newest first] */
export const COLLECTIONS = {
  users: ['users', 'id', false],
  checkPosts: ['check_posts', 'id', false],
  inspections: ['inspections', 'id', true],
  incidents: ['incidents', 'id', true],
  journeys: ['journeys', 'id', true],
  journeyEvents: ['journey_events', 'id', true],
  journeyAlerts: ['journey_alerts', 'id', true],
  journeyLegs: ['journey_legs', 'id', true],
  travelTimeAnomalies: ['travel_time_anomalies', 'id', true],
  routeEstimates: ['route_estimates', 'id', false],
  routeEstimateAudit: ['route_estimate_audit', 'id', true],
  evidenceRecords: ['evidence_records', 'mediaId', true],
  inspectionCorrections: ['inspection_corrections', 'id', true],
  seizureItems: ['seizure_items', 'id', true],
  coordMessages: ['coord_messages', 'id', true],
  auditLogs: ['audit_logs', 'id', true],
  officerAssignments: ['officer_assignments', 'id', true],
  reinforcementRequests: ['reinforcement_requests', 'id', true],
  personnelRecords: ['personnel_records', 'id', false],
  shiftDefinitions: ['shift_definitions', 'id', false],
  weeklyRosters: ['weekly_rosters', 'id', true],
  rosterAssignments: ['roster_assignments', 'id', false],
} as const;

export type CollectionKey = keyof typeof COLLECTIONS;
export const SETTING_KEYS = ['journeyGraceMinutes', 'duplicateWindowMinutes', 'anomalyConfig', 'roleRequirements'] as const;

/** Collections whose disappearance from memory must never delete a row (history, capped lists). */
const DELETABLE: ReadonlySet<CollectionKey> = new Set(['rosterAssignments']);

export interface Loaded {
  state: Record<string, unknown>;
  versions: Map<string, { version: number; json: string }>;
}

/** Always loaded: small reference tables that rules look things up in. */
const REFERENCE: ReadonlySet<CollectionKey> = new Set(['users', 'checkPosts', 'shiftDefinitions']);

/** `scope` omitted loads everything (row-level security decides what that is). */
export async function loadState(client: pg.PoolClient, defaults: Record<string, unknown>, scope?: Scope): Promise<Loaded> {
  const state: Record<string, unknown> = structuredClone(defaults);
  const versions: Loaded['versions'] = new Map();
  for (const [key, [table, , newestFirst]] of Object.entries(COLLECTIONS)) {
    const filter: Filter | undefined = !scope || REFERENCE.has(key as CollectionKey) ? 'all' : scope[key as CollectionKey];
    if (!filter) continue;
    const where = filter === 'all' ? '' : `where ${filter.where}`;
    const cap = !scope && key === 'auditLogs' ? 'limit 500' : '';
    const { rows } = await client.query(
      `select id, doc, version from ecp.${table} ${where} order by ord ${newestFirst ? 'desc' : 'asc'} ${cap}`,
      filter === 'all' ? [] : filter.params
    );
    if (rows.length === 0 && key === 'shiftDefinitions') continue;
    state[key] = rows.map((r) => r.doc);
    for (const r of rows) versions.set(`${table}/${r.id}`, { version: r.version, json: JSON.stringify(r.doc) });
  }
  const settings = await client.query('select id, doc, version from ecp.settings');
  for (const r of settings.rows) {
    state[r.id] = r.doc.value;
    versions.set(`settings/${r.id}`, { version: r.version, json: JSON.stringify(r.doc) });
  }
  const reviews = await client.query('select id, doc, version from ecp.insight_reviews');
  state.insightReviews = Object.fromEntries(reviews.rows.map((r) => [r.id, r.doc]));
  for (const r of reviews.rows) versions.set(`insight_reviews/${r.id}`, { version: r.version, json: JSON.stringify(r.doc) });
  // A list replaced as a whole is versioned as a whole.
  const shifts = [...versions].filter(([k]) => k.startsWith('shift_definitions/'));
  versions.set('shift_definitions/*', { version: shifts.reduce((n, [, v]) => n + v.version, 0), json: '' });
  return { state, versions };
}

/** Writes only what the business action changed. Returns the touched store keys. */
export async function persistState(
  client: pg.PoolClient,
  before: Loaded,
  next: Record<string, unknown>
): Promise<string[]> {
  const touched = new Set<string>();
  const upsert = async (key: string, table: string, id: string, doc: unknown) => {
    // Canonical form matches what jsonb round-trips (undefined dropped).
    const json = JSON.stringify(doc);
    const prior = before.versions.get(`${table}/${id}`);
    if (prior && sameJson(prior.json, json)) return;
    touched.add(key);
    if (!prior) {
      await client.query(`insert into ecp.${table} (id, doc) values ($1, $2)`, [id, json]);
    } else {
      await client.query(`update ecp.${table} set doc = $2, version = version + 1, updated_at = now() where id = $1`, [id, json]);
    }
  };

  for (const [key, [table, idField]] of Object.entries(COLLECTIONS)) {
    const list = (next[key] as Record<string, unknown>[] | undefined) ?? [];
    const present = new Set<string>();
    // Oldest first so identity order matches newest-first reloads.
    const ordered = COLLECTIONS[key as CollectionKey][2] ? [...list].reverse() : list;
    for (const item of ordered) {
      const id = String(item[idField]);
      present.add(id);
      await upsert(key, table, id, item);
    }
    if (DELETABLE.has(key as CollectionKey)) {
      for (const name of before.versions.keys()) {
        const [t, id] = name.split('/');
        if (t === table && !present.has(id)) {
          await client.query(`delete from ecp.${table} where id = $1`, [id]);
          touched.add(key);
        }
      }
    }
  }
  for (const key of SETTING_KEYS) {
    if (next[key] !== undefined) await upsert(key, 'settings', key, { value: next[key] });
  }
  for (const [id, doc] of Object.entries((next.insightReviews as Record<string, unknown>) ?? {})) {
    await upsert('insightReviews', 'insight_reviews', id, doc);
  }
  return [...touched];
}

function sameJson(a: string, b: string): boolean {
  return a === b || canonical(JSON.parse(a)) === canonical(JSON.parse(b));
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Everything the signed-in user may see, filtered by row-level security. */
/** Binds the signed-in identity for row-level security, for this transaction only. */
export async function setReadScope(client: pg.PoolClient, user: User): Promise<void> {
  await client.query(
    `select set_config('app.user_id', $1, true), set_config('app.role', $2, true),
            set_config('app.check_post_id', $3, true), set_config('app.stations', $4, true)`,
    [user.id, user.role, user.checkPostId ?? '', JSON.stringify(user.stationScope ?? [])]
  );
}

export async function readSnapshot(client: pg.PoolClient, user: User): Promise<Record<string, unknown>> {
  await setReadScope(client, user);
  const { state, versions } = await loadState(client, {});
  for (const key of Object.keys(COLLECTIONS)) state[key] ??= [];
  // Versions of everything that can be updated, so a write based on a stale copy can be refused.
  state.recordVersions = Object.fromEntries([...versions].map(([k, v]) => [k, v.version]));
  return state;
}
