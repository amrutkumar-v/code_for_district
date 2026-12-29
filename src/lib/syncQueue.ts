import { ENV_CONFIG, isBackendMode } from '../config/env';
import { ApiError, generateIdempotencyKey } from './apiClient';

export type SyncMutationStatus =
  | 'pending'
  | 'syncing'
  | 'synced'
  | 'failed'
  | 'conflict'
  | 'paused_auth';

export type ConflictResolutionDecision =
  | 'keep_server'
  | 'retry_local_with_note'
  | 'discard_local';

export interface SyncQueueItem<TPayload = unknown> {
  mutationId: string;
  idempotencyKey: string;
  /** Strictly scopes queued operations to the originating authenticated account. */
  ownerUserId: string;
  entityType: 'inspection' | 'inspection_amendment' | 'incident_update' | 'coord_message' | 'roster_assignment';
  method: 'POST' | 'PUT' | 'PATCH';
  endpoint: string;
  payload: TPayload;
  /** Optional optimistic-concurrency version captured before offline edit. */
  expectedVersion?: string | number | null;
  status: SyncMutationStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAtMs: number;
  createdAt: string;
  updatedAt: string;
  lastError?: string;
  /** Snapshot returned on HTTP 409 for human-controlled conflict resolution. */
  serverSnapshot?: unknown;
  resolutionNote?: string;
}

export interface SyncQueueSummary {
  pending: number;
  syncing: number;
  synced: number;
  failed: number;
  conflict: number;
  pausedAuth: number;
}

const IDB_NAME = 'ecpms_sync_queue_v1';
const IDB_STORE = 'mutations';
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 60_000;
const DEFAULT_MAX_ATTEMPTS = 5;

/**
 * Backend-mode privacy gate: real operational data MUST NOT be persisted offline
 * unless explicit device-security, encryption, retention, and access-control
 * approval has been enabled via VITE_ALLOW_OFFLINE_BACKEND_QUEUE=true.
 */
export function isOfflinePersistencePermitted(): boolean {
  if (!isBackendMode()) return true;
  return ENV_CONFIG.allowOfflineBackendQueue;
}

/**
 * Bounded exponential backoff with optional deterministic jitter for testing.
 */
export function computeSyncBackoffMs(
  attempt: number,
  jitterFraction: number = Math.random()
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (safeAttempt - 1));
  const jitter = Math.floor(Math.max(0, Math.min(1, jitterFraction)) * Math.min(500, exp * 0.2));
  return Math.min(MAX_BACKOFF_MS, exp + jitter);
}

export interface SyncStorageBackend {
  loadAll(): Promise<SyncQueueItem[]>;
  saveAll(items: SyncQueueItem[]): Promise<void>;
  clear(): Promise<void>;
}

/** In-memory backend for restricted environments, unit tests, and non-approved backend sessions. */
export function createMemorySyncStorage(): SyncStorageBackend {
  let records: SyncQueueItem[] = [];
  return {
    async loadAll() {
      return structuredClone(records);
    },
    async saveAll(items) {
      records = structuredClone(items);
    },
    async clear() {
      records = [];
    },
  };
}

/** Durable IndexedDB backend used strictly when offline persistence is permitted. */
export function createIndexedDbSyncStorage(): SyncStorageBackend {
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable.'));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE, { keyPath: 'mutationId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open sync queue DB.'));
    });

  return {
    async loadAll() {
      const db = await open();
      return new Promise<SyncQueueItem[]>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve((req.result as SyncQueueItem[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error('Failed to read sync queue.'));
      });
    },
    async saveAll(items) {
      const db = await open();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        store.clear();
        for (const item of items) {
          store.put(item);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to save sync queue.'));
      });
    },
    async clear() {
      const db = await open();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed to clear sync queue.'));
      });
    },
  };
}

export type SyncDispatchFn = (
  item: SyncQueueItem
) => Promise<{ ok: true; serverData?: unknown } | { ok: false; error: ApiError | Error; serverSnapshot?: unknown }>;

export interface EnqueueMutationInput<TPayload = unknown> {
  ownerUserId: string;
  entityType: SyncQueueItem['entityType'];
  method: SyncQueueItem['method'];
  endpoint: string;
  payload: TPayload;
  expectedVersion?: string | number | null;
  idempotencyKey?: string;
  maxAttempts?: number;
}

export interface FlushResult {
  processed: number;
  synced: number;
  conflicts: number;
  failed: number;
  pausedForAuth: boolean;
  skippedWrongUser: number;
}

/**
 * Durable, user-scoped offline synchronization queue manager.
 * Guarantees:
 * - Zero cross-account leakage (only flushes mutations matching activeUserId).
 * - Deduplication via unique idempotencyKey.
 * - Automatic pause on HTTP 401 (never discards pending work on session expiry).
 * - Explicit HTTP 409 conflict capture for human-controlled resolution.
 * - Refuses to persist offline in BACKEND mode unless explicitly approved.
 */
export class OfflineSyncQueue {
  private readonly storage: SyncStorageBackend;
  private readonly nowFn: () => number;
  private readonly jitterFn: () => number;
  private inFlightFlush = false;
  private lock: Promise<unknown> = Promise.resolve();

  /** One read-modify-write at a time, so an enqueue during a flush is never overwritten. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.lock.then(work, work);
    this.lock = run.catch(() => undefined);
    return run;
  }

  private persist(changed: SyncQueueItem[]): Promise<void> {
    const byId = new Map(changed.map((i) => [i.mutationId, i]));
    return this.exclusive(async () => {
      const current = await this.storage.loadAll();
      await this.storage.saveAll(current.map((i) => byId.get(i.mutationId) ?? i));
    });
  }

  /** Drops one of the caller's own unsent changes. */
  discard(mutationId: string, userId: string): Promise<void> {
    return this.exclusive(async () => {
      const items = await this.storage.loadAll();
      await this.storage.saveAll(items.filter((i) => i.mutationId !== mutationId || i.ownerUserId !== userId));
    });
  }

  constructor(options?: {
    storage?: SyncStorageBackend;
    nowFn?: () => number;
    jitterFn?: () => number;
  }) {
    this.storage =
      options?.storage ??
      (isOfflinePersistencePermitted() && typeof indexedDB !== 'undefined'
        ? createIndexedDbSyncStorage()
        : createMemorySyncStorage());
    this.nowFn = options?.nowFn ?? (() => Date.now());
    this.jitterFn = options?.jitterFn ?? (() => Math.random());
  }

  async enqueue<TPayload>(input: EnqueueMutationInput<TPayload>): Promise<SyncQueueItem<TPayload>> {
    if (!input.ownerUserId.trim()) {
      throw new Error('Cannot enqueue offline mutation without an authenticated ownerUserId.');
    }
    if (isBackendMode() && !ENV_CONFIG.allowOfflineBackendQueue) {
      throw new Error(
        'Offline persistence of backend operational records is disabled until approved device-security and encryption requirements are satisfied.'
      );
    }

    return this.exclusive(async () => {
    const items = await this.storage.loadAll();
    const key = input.idempotencyKey ?? generateIdempotencyKey('mut');
    // Prevent duplicate enqueue with the same idempotencyKey inside the same account
    const existing = items.find(
      (i) => i.ownerUserId === input.ownerUserId && i.idempotencyKey === key
    );
    if (existing) {
      return existing as SyncQueueItem<TPayload>;
    }

    const nowIso = new Date(this.nowFn()).toISOString();
    const record: SyncQueueItem<TPayload> = {
      mutationId: generateIdempotencyKey('mq'),
      idempotencyKey: key,
      ownerUserId: input.ownerUserId,
      entityType: input.entityType,
      method: input.method,
      endpoint: input.endpoint,
      payload: input.payload,
      expectedVersion: input.expectedVersion,
      status: 'pending',
      attempts: 0,
      maxAttempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      nextRetryAtMs: this.nowFn(),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    items.push(record);
    await this.storage.saveAll(items);
    return record;
    });
  }

  async listForUser(userId: string): Promise<SyncQueueItem[]> {
    if (!userId) return [];
    const items = await this.storage.loadAll();
    return items.filter((i) => i.ownerUserId === userId);
  }

  async getSummary(userId: string): Promise<SyncQueueSummary> {
    const items = await this.listForUser(userId);
    return items.reduce<SyncQueueSummary>(
      (acc, i) => {
        if (i.status === 'pending') acc.pending += 1;
        else if (i.status === 'syncing') acc.syncing += 1;
        else if (i.status === 'synced') acc.synced += 1;
        else if (i.status === 'failed') acc.failed += 1;
        else if (i.status === 'conflict') acc.conflict += 1;
        else if (i.status === 'paused_auth') acc.pausedAuth += 1;
        return acc;
      },
      { pending: 0, syncing: 0, synced: 0, failed: 0, conflict: 0, pausedAuth: 0 }
    );
  }

  /** Resumes paused_auth mutations after the SAME user re-authenticates. */
  async resumeAfterReauth(activeUserId: string): Promise<number> {
    if (!activeUserId) return 0;
    const items = await this.storage.loadAll();
    let resumed = 0;
    const now = this.nowFn();
    const updated = items.map((item) => {
      if (item.ownerUserId === activeUserId && item.status === 'paused_auth') {
        resumed += 1;
        return {
          ...item,
          status: 'pending' as const,
          nextRetryAtMs: now,
          updatedAt: new Date(now).toISOString(),
        };
      }
      return item;
    });
    if (resumed > 0) await this.storage.saveAll(updated);
    return resumed;
  }

  async resolveConflict(params: {
    mutationId: string;
    actorUserId: string;
    decision: ConflictResolutionDecision;
    note: string;
  }): Promise<SyncQueueItem> {
    const cleanNote = params.note.trim();
    if (!cleanNote) {
      throw new Error('A human resolution note is required before resolving a sync conflict.');
    }
    const items = await this.storage.loadAll();
    const idx = items.findIndex((i) => i.mutationId === params.mutationId);
    if (idx === -1) throw new Error('Conflict item not found.');
    const target = items[idx];
    if (target.ownerUserId !== params.actorUserId) {
      throw new Error('Unauthorized: Users can only resolve conflicts belonging to their own session.');
    }
    if (target.status !== 'conflict') {
      throw new Error('Only items in conflict state can be resolved via conflict workflow.');
    }

    const now = this.nowFn();
    let next: SyncQueueItem;
    if (params.decision === 'retry_local_with_note') {
      // Uses a fresh idempotencyKey because the operator intentionally creates a new reviewed attempt
      next = {
        ...target,
        idempotencyKey: generateIdempotencyKey('res'),
        status: 'pending',
        attempts: 0,
        nextRetryAtMs: now,
        resolutionNote: cleanNote,
        expectedVersion: undefined, // Must be verified against latest server version upon re-send
        updatedAt: new Date(now).toISOString(),
        lastError: undefined,
      };
    } else {
      // keep_server or discard_local: never silently overwrites server state
      next = {
        ...target,
        status: 'synced',
        resolutionNote: `${params.decision}: ${cleanNote}`,
        updatedAt: new Date(now).toISOString(),
        lastError: undefined,
      };
    }
    items[idx] = next;
    await this.storage.saveAll(items);
    return next;
  }

  async flushForUser(
    activeUserId: string,
    dispatch: SyncDispatchFn,
    options?: { ignoreBackoff?: boolean }
  ): Promise<FlushResult> {
    const result: FlushResult = {
      processed: 0,
      synced: 0,
      conflicts: 0,
      failed: 0,
      pausedForAuth: false,
      skippedWrongUser: 0,
    };
    if (!activeUserId || this.inFlightFlush) return result;
    this.inFlightFlush = true;

    try {
      // A send interrupted by a reload is retried; the idempotency key stops a second effect.
      const items = (await this.storage.loadAll()).map((i) => (i.status === 'syncing' ? { ...i, status: 'pending' as const } : i));
      const now = this.nowFn();

      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.ownerUserId !== activeUserId) {
          if (item.status === 'pending' || item.status === 'paused_auth') {
            result.skippedWrongUser += 1;
          }
          continue;
        }
        if (item.status !== 'pending') continue;
        if (!options?.ignoreBackoff && item.nextRetryAtMs > now) continue;

        items[i] = { ...item, status: 'syncing', updatedAt: new Date(now).toISOString() };
        await this.persist([items[i]]);

        result.processed += 1;
        const outcome = await dispatch(items[i]);
        const doneAt = this.nowFn();

        if (outcome.ok) {
          items[i] = {
            ...items[i],
            status: 'synced',
            attempts: items[i].attempts + 1,
            lastError: undefined,
            updatedAt: new Date(doneAt).toISOString(),
          };
          result.synced += 1;
          continue;
        }

        const err = outcome.error;
        const status = err instanceof ApiError ? err.status : 0;

        // Pause ALL remaining pending mutations for this user on HTTP 401
        if (status === 401) {
          result.pausedForAuth = true;
          for (let j = i; j < items.length; j += 1) {
            if (items[j].ownerUserId === activeUserId && (items[j].status === 'pending' || items[j].status === 'syncing')) {
              items[j] = {
                ...items[j],
                status: 'paused_auth',
                lastError: 'Session expired — sign in again to resume synchronization.',
                updatedAt: new Date(doneAt).toISOString(),
              };
            }
          }
          break;
        }

        // Capture concurrent-edit HTTP 409 conflicts for human review
        if (status === 409) {
          items[i] = {
            ...items[i],
            status: 'conflict',
            attempts: items[i].attempts + 1,
            lastError: err.message || 'Record modified by another user. Human review required.',
            serverSnapshot: outcome.serverSnapshot ?? (err instanceof ApiError ? err.details : undefined),
            updatedAt: new Date(doneAt).toISOString(),
          };
          result.conflicts += 1;
          continue;
        }

        const nextAttempts = items[i].attempts + 1;
        const retryable =
          status === 0 || status === 429 || status === 502 || status === 503 || status === 504;
        if (retryable && nextAttempts < items[i].maxAttempts) {
          const serverDelay = err instanceof ApiError && err.retryAfterMs ? err.retryAfterMs : 0;
          const delay = Math.max(serverDelay, computeSyncBackoffMs(nextAttempts, this.jitterFn()));
          items[i] = {
            ...items[i],
            status: 'pending',
            attempts: nextAttempts,
            nextRetryAtMs: doneAt + delay,
            lastError: err.message,
            updatedAt: new Date(doneAt).toISOString(),
          };
        } else {
          items[i] = {
            ...items[i],
            status: 'failed',
            attempts: nextAttempts,
            lastError: err.message || 'Synchronization failed.',
            updatedAt: new Date(doneAt).toISOString(),
          };
          result.failed += 1;
        }
      }

      await this.persist(items);
      return result;
    } finally {
      this.inFlightFlush = false;
    }
  }

  /** Removes pending/synced entries strictly belonging to one user (e.g. approved logout wipe). */
  async purgeUser(userId: string): Promise<void> {
    const items = await this.storage.loadAll();
    await this.storage.saveAll(items.filter((i) => i.ownerUserId !== userId));
  }

  async clearAll(): Promise<void> {
    await this.storage.clear();
  }
}

export const defaultSyncQueue = new OfflineSyncQueue();
