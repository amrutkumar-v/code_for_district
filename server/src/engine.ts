import { createHash } from 'node:crypto';
import type pg from 'pg';
import { useAppStore, useStoreStateAsBackendSource } from '../../src/store';
import type { EvidenceMetadataRecord, User } from '../../src/types';
import { COMMANDS } from './commands';
import { HttpError, transaction, type Db } from './db';
import { loadState, persistState } from './state';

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

// The store is a process-wide singleton, so commands run strictly one at a time.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

export interface CommandRequest {
  name: string;
  args: unknown[];
  user: User;
  idempotencyKey?: string;
  /** Optimistic concurrency: the version of the record the client was looking at. */
  expected?: { id: string; version: number };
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

  return exclusive(() =>
    transaction(db.engine, async (client) => {
      // Serialises writers across server instances too.
      await client.query('select pg_advisory_xact_lock(424242)');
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

      const loaded = await loadState(client, DEFAULTS);
      if (req.expected) {
        const entry = [...loaded.versions.entries()].find(([k]) => k.endsWith(`/${req.expected!.id}`));
        if (entry && entry[1].version !== req.expected.version) {
          throw new HttpError(409, 'CONFLICT', 'This record was changed by someone else. Reload and review before saving.');
        }
      }

      const user = (loaded.state.users as User[]).find((u) => u.id === req.user.id);
      if (!user) throw new HttpError(403, 'FORBIDDEN', 'Account is not active.');
      let args = command.prepare ? command.prepare(req.args, user, loaded.state) : req.args;
      if (req.name === 'registerEvidenceMetadata') args = [await serverEvidence(client, args[0], user)];

      useAppStore.setState({ ...loaded.state, currentUser: user } as never);
      let result: unknown;
      try {
        const action = (useAppStore.getState() as unknown as Record<string, (...a: unknown[]) => unknown>)[req.name];
        result = action(...args);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(422, 'RULE_VIOLATION', err instanceof Error ? err.message : 'The action was rejected.');
      }
      if (result === null) throw new HttpError(422, 'REJECTED', 'The action was not permitted or the record was not found.');

      const next = useAppStore.getState() as unknown as Record<string, unknown>;
      // Audit entries written by this transaction carry server authority, actor and clock.
      next.auditLogs = (next.auditLogs as Record<string, unknown>[]).map((entry) =>
        loaded.versions.has(`audit_logs/${entry.id}`)
          ? entry
          : { ...entry, actorId: user.id, actorRole: user.role, time: new Date().toISOString(), source: 'server_authoritative' }
      );
      const changed = await persistState(client, loaded, next);
      const plain = result === undefined ? null : JSON.parse(JSON.stringify(result));
      useAppStore.setState({ ...structuredClone(DEFAULTS), currentUser: null } as never);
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
    })
  );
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
