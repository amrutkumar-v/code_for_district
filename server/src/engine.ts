import { createHash } from 'node:crypto';
import type pg from 'pg';
import { useAppStore, useStoreStateAsBackendSource } from '../../src/store';
import type { EvidenceMetadataRecord, User } from '../../src/types';
import { COMMANDS } from './commands';
import { HttpError, transaction, type Db } from './db';
import { versionTarget } from '../../src/lib/versionTargets';
import { scopeFor } from './scope';
import { loadState, persistState, type Loaded } from './state';

useStoreStateAsBackendSource();
const DEFAULTS = (() => {
  const s = useAppStore.getState() as unknown as Record<string, unknown>;
  return {
    journeyGraceMinutes: s.journeyGraceMinutes,
    duplicateWindowMinutes: s.duplicateWindowMinutes,
    anomalyConfig: s.anomalyConfig,
    roleRequirements: s.roleRequirements,
    shiftDefinitions: s.shiftDefinitions,
    insightReviews: {},
    recentJourneyRealtimeEvents: [],
    ...Object.fromEntries(
      ['users', 'checkPosts', 'inspections', 'incidents', 'journeys', 'journeyEvents', 'journeyAlerts', 'journeyLegs',
        'travelTimeAnomalies', 'routeEstimates', 'routeEstimateAudit', 'evidenceRecords', 'inspectionCorrections',
        'seizureItems', 'coordMessages', 'auditLogs', 'officerAssignments', 'reinforcementRequests',
        'personnelRecords', 'weeklyRosters', 'rosterAssignments'].map((k) => [k, []])
    ),
  } as Record<string, unknown>;
})();

export interface CommandRequest {
  name: string;
  args: unknown[];
  user: User;
  idempotencyKey?: string;
  /** Optimistic concurrency: the version of the record the client was looking at (0 = did not exist). */
  expectedVersion?: number;
}

export interface CommandOutcome {
  result: unknown;
  changed: string[];
  replayed: boolean;
}

export function runCommand(db: Db, req: CommandRequest): Promise<CommandOutcome> {
  const command = Object.hasOwn(COMMANDS, req.name) ? COMMANDS[req.name] : undefined;
  if (!command) return Promise.reject(new HttpError(404, 'UNKNOWN_COMMAND', 'Unknown operation.'));
  if (!command.roles.includes(req.user.role)) {
    return Promise.reject(new HttpError(403, 'FORBIDDEN', 'Your role does not permit this action.'));
  }
  const requestHash = createHash('sha256').update(JSON.stringify([req.name, req.args])).digest('hex');

  return retrying(() => transaction(db.engine, (client) => execute(client, command, req, requestHash), 'serializable'));
}

/** Serialization conflicts are expected under load: the whole transaction is safe to run again. */
async function retrying<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (err) {
      const { code, constraint } = err as { code?: string; constraint?: string };
      const transient = code === '40001' || code === '40P01' || (code === '23505' && constraint === 'idempotency_keys_pkey');
      if (!transient) throw err;
      if (attempt >= 25) throw new HttpError(503, 'BUSY', 'The server is busy. Try again.', { 'Retry-After': '1' });
      await new Promise((r) => setTimeout(r, Math.random() * Math.min(400, 10 * attempt * attempt)));
    }
  }
}

async function execute(
  client: pg.PoolClient,
  command: (typeof COMMANDS)[string],
  req: CommandRequest,
  requestHash: string
): Promise<CommandOutcome> {
  // Small tables would otherwise be scanned whole, which makes unrelated writes conflict.
  await client.query('set local enable_seqscan = off');
  if (req.idempotencyKey) {
    const { rows } = await client.query(
      'select request_hash, response from ecp.idempotency_keys where user_id = $1 and key = $2',
      [req.user.id, req.idempotencyKey]
    );
    if (rows[0]) {
      if (rows[0].request_hash !== requestHash) {
        throw new HttpError(422, 'IDEMPOTENCY_MISMATCH', 'This submission key was already used for different data.');
      }
      return { result: rows[0].response.result, changed: [], replayed: true };
    }
  }

  const loaded: Loaded = await loadState(client, DEFAULTS, scopeFor(req.name, req.args, req.user));
  const user = (loaded.state.users as User[]).find((u) => u.id === req.user.id);
  if (!user) throw new HttpError(403, 'FORBIDDEN', 'Account is not active.');
  let args = command.prepare ? command.prepare(req.args, user, loaded.state) : req.args;
  if (req.name === 'registerEvidenceMetadata') args = [await serverEvidence(client, args[0], user)];

  const target = versionTarget(req.name, req.args);
  if (target) {
    if (req.expectedVersion === undefined) {
      throw new HttpError(428, 'VERSION_REQUIRED', 'Reload the record before changing it.');
    }
    const current = loaded.versions.get(target)?.version ?? 0;
    if (current !== req.expectedVersion) {
      const prior = loaded.versions.get(target)?.json;
      // Scope was already enforced by the command's prepare step and by the role policy.
      throw new HttpError(409, 'CONFLICT', 'This record was changed by someone else. Review the newer version before saving.', {}, {
        target,
        currentVersion: current,
        current: prior && !target.startsWith('users/') ? JSON.parse(prior) : null,
      });
    }
  }
  if (req.name === 'submitInspection') {
    const { rows } = await client.query("select nextval('ecp.inspection_ref_seq') n");
    const input = args[0] as { inspection: Record<string, unknown> };
    input.inspection.refNo = `SHV-${new Date().getFullYear()}-${String(rows[0].n).padStart(4, '0')}`;
  }

  // From here to the reset the code is synchronous, so requests cannot see each other's state.
  let result: unknown;
  let next: Record<string, unknown>;
  try {
    useAppStore.setState({ ...loaded.state, currentUser: user } as never);
    const action = (useAppStore.getState() as unknown as Record<string, (...a: unknown[]) => unknown>)[req.name];
    result = action(...args);
    next = { ...(useAppStore.getState() as unknown as Record<string, unknown>) };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(422, 'RULE_VIOLATION', err instanceof Error ? err.message : 'The action was rejected.');
  } finally {
    useAppStore.setState({ ...structuredClone(DEFAULTS), currentUser: null } as never);
  }
  if (result === null) throw new HttpError(422, 'REJECTED', 'The action was not permitted or the record was not found.');

  // Audit entries written by this transaction carry server authority, actor and clock.
  next.auditLogs = (next.auditLogs as Record<string, unknown>[]).map((entry) =>
    loaded.versions.has(`audit_logs/${entry.id}`)
      ? entry
      : { ...entry, actorId: user.id, actorRole: user.role, time: new Date().toISOString(), source: 'server_authoritative' }
  );
  const changed = await persistState(client, loaded, next);
  const plain = result === undefined ? null : JSON.parse(JSON.stringify(result));
  if (req.idempotencyKey) {
    await client.query(
      'insert into ecp.idempotency_keys (user_id, key, command, request_hash, response) values ($1,$2,$3,$4,$5)',
      [req.user.id, req.idempotencyKey, req.name, requestHash, JSON.stringify({ result: plain })]
    );
  }
  await client.query(
    'insert into ecp.security_audit (actor_id, action, target, ok) values ($1,$2,$3,true)',
    [req.user.id, `command.${req.name}`, (plain as { id?: string } | null)?.id ?? null]
  );
  return { result: plain, changed, replayed: false };
}

/** Evidence hashes, sizes and ownership come from the stored bytes, never from the browser. */
async function serverEvidence(client: pg.PoolClient, input: unknown, user: User): Promise<EvidenceMetadataRecord[]> {
  if (!Array.isArray(input)) throw new HttpError(422, 'VALIDATION', 'Evidence records must be a list.');
  const out: EvidenceMetadataRecord[] = [];
  for (const record of input as EvidenceMetadataRecord[]) {
    const { rows } = await client.query('select * from ecp.media where id = $1', [record.mediaId]);
    const media = rows[0];
    if (!media || (media.uploaded_by !== user.id && user.role === 'officer')) {
      throw new HttpError(422, 'VALIDATION', 'Evidence file was not uploaded to the server.');
    }
    const now = new Date().toISOString();
    out.push({
      ...record,
      originalFilename: media.name,
      mimeType: media.mime_type,
      sizeBytes: Number(media.size_bytes),
      kind: media.kind,
      sha256: media.sha256,
      hashSource: 'server_authoritative',
      verificationStatus: 'server_verified',
      uploadedAt: media.created_at.toISOString(),
      uploadedBy: media.uploaded_by,
      checkPostId: media.check_post_id ?? record.checkPostId,
      history: [{ id: `ev-${record.mediaId}`, time: now, actorId: user.id, action: 'server_verified', note: 'SHA-256 computed by the server from stored bytes.' }],
    });
  }
  return out;
}
