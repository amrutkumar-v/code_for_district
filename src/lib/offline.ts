/**
 * Offline queue for BACKEND writes. Enabled only when the build opts in AND the server says it
 * holds sample data; real records are never written to the device until that policy is approved.
 */
import { create } from 'zustand';
import { ENV_CONFIG } from '../config/env';
import { useAppStore } from '../store';
import { apiClient, ApiError } from './apiClient';
import { defaultSyncQueue, type SyncQueueItem } from './syncQueue';
import { versionTarget } from './versionTargets';

const QUEUEABLE: Record<string, SyncQueueItem['entityType']> = {
  submitInspection: 'inspection',
  addInspectionAmendment: 'inspection_amendment',
  updateIncident: 'incident_update',
  sendCoordMessage: 'coord_message',
};

export class QueuedOfflineError extends Error {
  constructor() {
    super('No connection. Saved on this device and will be sent when the server is reachable.');
    this.name = 'QueuedOfflineError';
  }
}

export const useSyncStore = create<{ enabled: boolean; items: SyncQueueItem[] }>(() => ({ enabled: false, items: [] }));

const userId = () => useAppStore.getState().currentUser?.id ?? '';

async function publishItems(): Promise<void> {
  const items = await defaultSyncQueue.listForUser(userId());
  useSyncStore.setState({ items: items.filter((i) => i.status !== 'synced') });
}

export async function queueIfOffline(name: string, args: unknown[], key: string, version: number | undefined, error: unknown) {
  const unreachable = error instanceof ApiError && (!error.status || [502, 503, 504].includes(error.status));
  if (!useSyncStore.getState().enabled || !QUEUEABLE[name] || !unreachable) return;
  await defaultSyncQueue.enqueue({
    ownerUserId: userId(),
    entityType: QUEUEABLE[name],
    method: 'POST',
    endpoint: `/api/commands/${name}`,
    payload: { args },
    expectedVersion: version,
    idempotencyKey: key,
  });
  await publishItems();
  throw new QueuedOfflineError();
}

export async function flushQueue(refresh: () => Promise<void>, ignoreBackoff = false): Promise<void> {
  if (!useSyncStore.getState().enabled || useAppStore.getState().sessionStatus !== 'authenticated') return;
  const result = await defaultSyncQueue.flushForUser(
    userId(),
    async (item) => {
      const name = item.endpoint.split('/').pop()!;
      const target = versionTarget(name, (item.payload as { args: unknown[] }).args);
      // A conflict the officer chose to resend is based on the record as it is now.
      const version = target ? item.expectedVersion ?? useAppStore.getState().recordVersions?.[target] ?? 0 : undefined;
      try {
        await apiClient.post(item.endpoint, item.payload, {
          idempotencyKey: item.idempotencyKey,
          headers: version === undefined ? undefined : { 'X-Record-Version': String(version) },
        });
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err as Error };
      }
    },
    { ignoreBackoff }
  );
  await publishItems();
  if (result.synced || result.conflicts) await refresh().catch(() => undefined);
}

export async function resolveItem(item: SyncQueueItem, decision: 'resend' | 'discard', refresh: () => Promise<void>) {
  if (decision === 'discard') await defaultSyncQueue.discard(item.mutationId, userId());
  else if (item.status === 'conflict') {
    await refresh();
    await defaultSyncQueue.resolveConflict({
      mutationId: item.mutationId,
      actorUserId: userId(),
      decision: 'retry_local_with_note',
      note: 'Resent by the officer after reviewing the current record.',
    });
  }
  await publishItems();
  await flushQueue(refresh, true);
}

let timer: number | undefined;

/** Called whenever an account signs in or out. */
export async function onSessionChange(signedIn: boolean, refresh: () => Promise<void>): Promise<void> {
  window.clearInterval(timer);
  useSyncStore.setState({ enabled: false, items: [] });
  if (!signedIn || !ENV_CONFIG.allowOfflineBackendQueue) return;
  const health = await apiClient.get<{ environment?: string }>('/api/health').catch(() => null);
  if (health?.environment !== 'sample') return;
  useSyncStore.setState({ enabled: true });
  await defaultSyncQueue.resumeAfterReauth(userId());
  await publishItems();
  timer = window.setInterval(() => void flushQueue(refresh), 10_000);
  window.ononline = () => void flushQueue(refresh, true);
  await flushQueue(refresh, true);
}
