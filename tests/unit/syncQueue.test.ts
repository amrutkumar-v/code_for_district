import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/lib/apiClient';
import {
  OfflineSyncQueue,
  computeSyncBackoffMs,
  createMemorySyncStorage,
} from '../../src/lib/syncQueue';

describe('OfflineSyncQueue — reliability, isolation, backoff & conflict resolution', () => {
  it('computes bounded exponential backoff with deterministic jitter', () => {
    expect(computeSyncBackoffMs(1, 0)).toBe(1000);
    expect(computeSyncBackoffMs(2, 0)).toBe(2000);
    expect(computeSyncBackoffMs(3, 0)).toBe(4000);
    expect(computeSyncBackoffMs(20, 1)).toBe(60_000);
  });

  it('deduplicates repeated enqueue calls sharing the same idempotencyKey within one user', async () => {
    const q = new OfflineSyncQueue({ storage: createMemorySyncStorage() });
    const a = await q.enqueue({
      ownerUserId: 'usr-1',
      entityType: 'inspection',
      method: 'POST',
      endpoint: '/api/inspections',
      payload: { vehicleNo: 'KA-14-AA-1111' },
      idempotencyKey: 'idem-001',
    });
    const b = await q.enqueue({
      ownerUserId: 'usr-1',
      entityType: 'inspection',
      method: 'POST',
      endpoint: '/api/inspections',
      payload: { vehicleNo: 'KA-14-AA-1111' },
      idempotencyKey: 'idem-001',
    });
    expect(a.mutationId).toBe(b.mutationId);
    expect(await q.listForUser('usr-1')).toHaveLength(1);
  });

  it('strictly prevents pending mutations from flushing under a different user account', async () => {
    const q = new OfflineSyncQueue({ storage: createMemorySyncStorage() });
    await q.enqueue({
      ownerUserId: 'usr-a',
      entityType: 'inspection',
      method: 'POST',
      endpoint: '/api/inspections',
      payload: { vehicleNo: 'KA-14-AA-1001' },
    });
    const dispatch = vi.fn(async () => ({ ok: true as const }));
    const resB = await q.flushForUser('usr-b', dispatch);
    expect(dispatch).not.toHaveBeenCalled();
    expect(resB.skippedWrongUser).toBe(1);
    expect(resB.synced).toBe(0);
    expect((await q.listForUser('usr-a'))[0].status).toBe('pending');
  });

  it('pauses ALL pending items on HTTP 401 and resumes cleanly after same user re-authenticates', async () => {
    let clock = 1_000_000;
    const q = new OfflineSyncQueue({
      storage: createMemorySyncStorage(),
      nowFn: () => clock,
      jitterFn: () => 0,
    });
    await q.enqueue({ ownerUserId: 'u1', entityType: 'inspection', method: 'POST', endpoint: '/api/inspections', payload: { n: 1 } });
    await q.enqueue({ ownerUserId: 'u1', entityType: 'inspection', method: 'POST', endpoint: '/api/inspections', payload: { n: 2 } });

    const r1 = await q.flushForUser('u1', async () => ({
      ok: false,
      error: new ApiError({ status: 401, message: 'Expired' }),
    }));
    expect(r1.pausedForAuth).toBe(true);
    expect((await q.getSummary('u1')).pausedAuth).toBe(2);

    // Different user cannot resume u1's paused mutations
    expect(await q.resumeAfterReauth('u2')).toBe(0);
    expect(await q.resumeAfterReauth('u1')).toBe(2);

    const r2 = await q.flushForUser('u1', async () => ({ ok: true }));
    expect(r2.synced).toBe(2);
    expect((await q.getSummary('u1')).synced).toBe(2);
  });

  it('captures HTTP 409 conflict for human review, blocks cross-user resolution & requires note', async () => {
    const q = new OfflineSyncQueue({ storage: createMemorySyncStorage() });
    const item = await q.enqueue({
      ownerUserId: 'u1',
      entityType: 'incident_update',
      method: 'PATCH',
      endpoint: '/api/incidents/inc-1',
      payload: { status: 'closed' },
      expectedVersion: 3,
    });

    const flushRes = await q.flushForUser('u1', async () => ({
      ok: false,
      error: new ApiError({ status: 409, message: 'Version mismatch' }),
      serverSnapshot: { id: 'inc-1', status: 'investigating', version: 4 },
    }));
    expect(flushRes.conflicts).toBe(1);

    await expect(
      q.resolveConflict({ mutationId: item.mutationId, actorUserId: 'u2', decision: 'keep_server', note: 'steal' })
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      q.resolveConflict({ mutationId: item.mutationId, actorUserId: 'u1', decision: 'keep_server', note: '  ' })
    ).rejects.toThrow(/note/i);

    const resolved = await q.resolveConflict({
      mutationId: item.mutationId,
      actorUserId: 'u1',
      decision: 'retry_local_with_note',
      note: 'Reviewed latest server version; re-submitting closure.',
    });
    expect(resolved.status).toBe('pending');
    expect(resolved.idempotencyKey).not.toBe(item.idempotencyKey);
    expect(resolved.expectedVersion).toBeUndefined();
  });

  it('retries HTTP 429 respecting Retry-After and marks non-retryable HTTP 403 failed immediately', async () => {
    let clock = 10_000;
    const q = new OfflineSyncQueue({
      storage: createMemorySyncStorage(),
      nowFn: () => clock,
      jitterFn: () => 0,
    });
    await q.enqueue({ ownerUserId: 'u1', entityType: 'coord_message', method: 'POST', endpoint: '/api/coordination/messages', payload: { s: 'rate' } });
    await q.flushForUser('u1', async () => ({
      ok: false,
      error: new ApiError({ status: 429, message: 'Slow down', retryAfterMs: 15_000 }),
    }));
    const item429 = (await q.listForUser('u1'))[0];
    expect(item429.status).toBe('pending');
    expect(item429.nextRetryAtMs).toBe(25_000);

    // Before backoff expires, flush skips it
    const earlyDispatch = vi.fn(async () => ({ ok: true as const }));
    await q.flushForUser('u1', earlyDispatch);
    expect(earlyDispatch).not.toHaveBeenCalled();

    // Non-retryable 403 transitions immediately to failed
    await q.enqueue({ ownerUserId: 'u1', entityType: 'roster_assignment', method: 'POST', endpoint: '/api/rosters/1', payload: {} });
    clock = 30_000;
    await q.flushForUser('u1', async (it) =>
      it.endpoint.includes('rosters')
        ? { ok: false, error: new ApiError({ status: 403, message: 'Forbidden' }) }
        : { ok: true }
    );
    const all = await q.listForUser('u1');
    expect(all.find((i) => i.endpoint.includes('coordination'))?.status).toBe('synced');
    expect(all.find((i) => i.endpoint.includes('rosters'))?.status).toBe('failed');
  });

  it('rejects enqueue without ownerUserId and purges user-specific entries cleanly', async () => {
    const q = new OfflineSyncQueue({ storage: createMemorySyncStorage() });
    await expect(
      q.enqueue({ ownerUserId: '', entityType: 'inspection', method: 'POST', endpoint: '/api/inspections', payload: {} })
    ).rejects.toThrow(/ownerUserId/i);
    await q.enqueue({ ownerUserId: 'u1', entityType: 'inspection', method: 'POST', endpoint: '/api/inspections', payload: {} });
    await q.enqueue({ ownerUserId: 'u2', entityType: 'inspection', method: 'POST', endpoint: '/api/inspections', payload: {} });
    await q.purgeUser('u1');
    expect(await q.listForUser('u1')).toHaveLength(0);
    expect(await q.listForUser('u2')).toHaveLength(1);
  });
});

describe('OfflineSyncQueue durability', () => {
  const input = (n: number) => ({
    ownerUserId: 'u1', entityType: 'inspection' as const, method: 'POST' as const,
    endpoint: '/api/commands/submitInspection', payload: { n }, idempotencyKey: `k${n}`,
  });

  it('keeps a change enqueued while a flush is in progress', async () => {
    const q = new OfflineSyncQueue({ storage: createMemorySyncStorage() });
    await q.enqueue(input(1));
    await q.flushForUser('u1', async () => {
      await q.enqueue(input(2));
      return { ok: true };
    });
    const items = await q.listForUser('u1');
    expect(items.map((i) => i.status)).toEqual(['synced', 'pending']);
  });

  it('retries a send that was interrupted mid-flight, with the same idempotency key', async () => {
    const storage = createMemorySyncStorage();
    const q = new OfflineSyncQueue({ storage });
    await q.enqueue(input(1));
    await storage.saveAll((await storage.loadAll()).map((i) => ({ ...i, status: 'syncing' as const })));
    const sent: string[] = [];
    await q.flushForUser('u1', async (item) => {
      sent.push(item.idempotencyKey);
      return { ok: true };
    });
    expect(sent).toEqual(['k1']);
  });

  it('lets only the owner discard a change', async () => {
    const q = new OfflineSyncQueue({ storage: createMemorySyncStorage() });
    const item = await q.enqueue(input(1));
    await q.discard(item.mutationId, 'someone-else');
    expect(await q.listForUser('u1')).toHaveLength(1);
    await q.discard(item.mutationId, 'u1');
    expect(await q.listForUser('u1')).toHaveLength(0);
  });
});
