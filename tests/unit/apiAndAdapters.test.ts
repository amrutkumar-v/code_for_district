import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, generateIdempotencyKey } from '../../src/lib/apiClient';
import { createBackendDataProvider } from '../../src/lib/dataProvider';
import { createRealtimeAdapter } from '../../src/lib/realtimeAdapter';
import { resolveRouteEstimate, type RoutingProviderAdapter } from '../../src/lib/routingService';
import type { CheckPost, CheckpostRouteEstimate, JourneyRealtimeEvent } from '../../src/types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('apiClient failure injection & retry safety', () => {
  it('sends credentials=include, bearer token, and Idempotency-Key', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ ok: true }));
    const client = createApiClient({ baseUrl: 'https://api.example.test/', fetchImpl: fetchMock });
    client.setAccessTokenGetter(() => 'tok-123');

    const res = await client.post<{ ok: boolean }>(
      '/api/inspections',
      { vehicleNo: 'KA14AA1111' },
      { idempotencyKey: 'key-1' }
    );
    expect(res.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.example.test/api/inspections');
    expect(init?.credentials).toBe('include');
    const hdrs = init?.headers as Record<string, string>;
    expect(hdrs.Authorization).toBe('Bearer tok-123');
    expect(hdrs['Idempotency-Key']).toBe('key-1');
  });

  it('triggers onUnauthorized listener on HTTP 401', async () => {
    const onUnauth = vi.fn();
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({ code: 'SESSION_EXPIRED', message: 'Expired' }, 401)
    );
    const client = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: fetchMock });
    client.onUnauthorized(onUnauth);

    await expect(client.get('/api/inspections')).rejects.toMatchObject({
      status: 401,
      code: 'SESSION_EXPIRED',
    });
    expect(onUnauth).toHaveBeenCalledTimes(1);
  });

  it.each([403, 404, 409, 429, 500])('surfaces HTTP %i without retrying POST', async (status) => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse({ message: `Err ${status}` }, status)
    );
    const client = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: fetchMock });
    await expect(client.post('/api/inspections', { a: 1 })).rejects.toMatchObject({ status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries transient HTTP 503 for GET requests', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ message: 'Down' }, 503))
      .mockResolvedValueOnce(jsonResponse({ items: [1, 2] }, 200));
    const client = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: fetchMock });
    const res = await client.get<{ items: number[] }>('/api/checkposts', { maxRetries: 1 });
    expect(res.items).toEqual([1, 2]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('NEVER retries non-idempotent POST on 503 even when retryIdempotentMutation=true without key', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ message: 'Down' }, 503));
    const client = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: fetchMock });
    await expect(
      client.post('/api/inspections', { a: 1 }, { retryIdempotentMutation: true, maxRetries: 2 })
    ).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries POST on 503 when BOTH retryIdempotentMutation and idempotencyKey are set', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ message: 'Down' }, 503))
      .mockResolvedValueOnce(jsonResponse({ id: 'ins-1' }, 200));
    const client = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: fetchMock });
    const res = await client.post<{ id: string }>(
      '/api/inspections',
      { a: 1 },
      { retryIdempotentMutation: true, idempotencyKey: generateIdempotencyKey('ins'), maxRetries: 1 }
    );
    expect(res.id).toBe('ins-1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed HTML 200 response instead of silently returning HTML string as typed JSON', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response('<!doctype html><html><body>SPA fallback</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    );
    const client = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: fetchMock });
    await expect(client.get('/api/checkposts')).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  });

  it('handles HTTP 204 No Content cleanly', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    const client = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: fetchMock });
    expect(await client.delete('/api/checkposts/cp-1')).toBeUndefined();
  });

  it('converts network failure into ApiError with isNetworkError=true', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new TypeError('Failed to fetch');
    });
    const client = createApiClient({ baseUrl: 'https://api.example.test', fetchImpl: fetchMock });
    await expect(client.get('/api/checkposts', { maxRetries: 0 })).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      isNetworkError: true,
    });
  });

  it('handles request timeout cleanly with isTimeout=true', async () => {
    const fetchMock = vi.fn<typeof fetch>((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    });
    const client = createApiClient({ baseUrl: 'https://api.example.test', timeoutMs: 25, fetchImpl: fetchMock });
    await expect(client.get('/api/checkposts')).rejects.toMatchObject({
      code: 'TIMEOUT',
      isTimeout: true,
    });
  });
});

describe('backendDataProvider contract & privacy', () => {
  it('unwraps both bare arrays and { items: [] } envelopes cleanly', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const s = String(url);
      if (s.includes('/api/admin/users')) return jsonResponse({ items: [{ id: 'u1', name: 'A', role: 'admin', badgeNo: '1' }] });
      if (s.includes('/api/checkposts')) return jsonResponse([{ id: 'cp-1', name: 'P1' }]);
      if (s.includes('/api/journey-alerts')) return jsonResponse({ alerts: [{ id: 'al-1' }] });
      return jsonResponse({ items: [] });
    });
    const provider = createBackendDataProvider(createApiClient({ baseUrl: '', fetchImpl: fetchMock }));
    const snap = await provider.fetchWorkspaceSnapshot();
    expect(snap.users).toHaveLength(1);
    expect(snap.checkPosts).toHaveLength(1);
    expect(snap.journeyAlerts).toHaveLength(1);
  });

  it('propagates errors instead of returning fictional demo records in backend mode', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ message: 'Server error' }, 500));
    const provider = createBackendDataProvider(createApiClient({ baseUrl: '', fetchImpl: fetchMock }));
    await expect(provider.fetchWorkspaceSnapshot()).rejects.toMatchObject({ status: 500 });
  });

  it('transmits ONLY checkpoint IDs in requestRouteEstimate (zero PII)', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ id: 'rte-1' }));
    const provider = createBackendDataProvider(createApiClient({ baseUrl: '', fetchImpl: fetchMock }));
    await provider.requestRouteEstimate('cp-1', 'cp-3');
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(init?.body))).toEqual({
      originCheckpostId: 'cp-1',
      destinationCheckpostId: 'cp-3',
    });
  });

  it('encodes URL path segments against path injection', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse({ id: 'inc-1' }));
    const provider = createBackendDataProvider(createApiClient({ baseUrl: '', fetchImpl: fetchMock }));
    await provider.updateIncident('inc/../../admin', { status: 'closed' });
    expect(String(fetchMock.mock.calls[0][0])).toContain('inc%2F..%2F..%2Fadmin');
  });
});

describe('realtimeAdapter deduplication, stale rejection, and malformed payload safety', () => {
  it('suppresses duplicate event IDs, rejects stale out-of-order journey events, and ignores invalid JSON', () => {
    const received: JourneyRealtimeEvent[] = [];
    const origES = globalThis.EventSource;
    let instance: { onmessage: ((ev: { data: string }) => void) | null; onopen: (() => void) | null; close: () => void } | null = null;
    class MockES {
      onmessage: ((ev: { data: string }) => void) | null = null;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        instance = this;
      }
      close() {}
    }
    globalThis.EventSource = MockES as unknown as typeof EventSource;
    try {
      const handle = createRealtimeAdapter({
        url: '/api/events/stream',
        protocol: 'sse',
        onEvent: (ev) => received.push(ev),
      });
      handle.connect();
      instance?.onopen?.();
      instance?.onmessage?.({ data: '{broken-json' });
      instance?.onmessage?.({ data: JSON.stringify({ id: 'e2', type: 'CHECKPOINT_ARRIVED', journeyId: 'j1', occurredAt: '2026-12-29T10:05:00.000Z', summary: 'newer' }) });
      instance?.onmessage?.({ data: JSON.stringify({ id: 'e2', type: 'CHECKPOINT_ARRIVED', journeyId: 'j1', occurredAt: '2026-12-29T10:05:00.000Z', summary: 'dup' }) });
      instance?.onmessage?.({ data: JSON.stringify({ id: 'e1', type: 'JOURNEY_STARTED', journeyId: 'j1', occurredAt: '2026-12-29T10:00:00.000Z', summary: 'stale' }) });
      instance?.onmessage?.({ data: JSON.stringify({ id: 'e3', type: 'ROUTE_DISCREPANCY', journeyId: 'j1', occurredAt: '2026-12-29T10:10:00.000Z', summary: 'latest' }) });
      handle.disconnect();
      expect(received.map((r) => r.id)).toEqual(['e2', 'e3']);
    } finally {
      globalThis.EventSource = origES;
    }
  });
});

describe('routingService resolution priority & failure fallback', () => {
  const origin: CheckPost = { id: 'cp-1', name: 'A', policeStation: 'PS', category: 'highway', lat: 13.99, lng: 75.44, officerIds: [], status: 'active' };
  const dest: CheckPost = { id: 'cp-3', name: 'B', policeStation: 'PS', category: 'highway', lat: 14.16, lng: 75.03, officerIds: [], status: 'active' };

  it('prefers admin_configured override over network call', async () => {
    const provider: RoutingProviderAdapter = {
      id: 'osrm',
      label: 'mock',
      fetchEstimate: vi.fn(),
    };
    const adminEst: CheckpostRouteEstimate = {
      id: 'rte-1',
      originCheckpostId: 'cp-1',
      destinationCheckpostId: 'cp-3',
      roadDistanceKm: 65,
      estimatedDurationMinutes: 75,
      source: 'admin_configured',
      calculatedAt: '2026-12-29T00:00:00.000Z',
      estimateQuality: 'high',
    };
    const res = await resolveRouteEstimate({ originPost: origin, destPost: dest, estimates: [adminEst], provider });
    expect(res.status).toBe('admin_override');
    expect(provider.fetchEstimate).not.toHaveBeenCalled();
  });

  it('falls back to stale cache or unavailable (never fabricating straight-line distance) when routing fails', async () => {
    const failingProvider: RoutingProviderAdapter = {
      id: 'osrm',
      label: 'mock',
      fetchEstimate: vi.fn(async () => {
        throw new Error('OSRM timeout');
      }),
    };
    const staleEst: CheckpostRouteEstimate = {
      id: 'rte-1',
      originCheckpostId: 'cp-1',
      destinationCheckpostId: 'cp-3',
      roadDistanceKm: 60,
      estimatedDurationMinutes: 70,
      source: 'osrm',
      calculatedAt: '2026-12-01T00:00:00.000Z',
      expiresAt: '2026-12-08T00:00:00.000Z',
      estimateQuality: 'high',
    };
    const resStale = await resolveRouteEstimate({ originPost: origin, destPost: dest, estimates: [staleEst], provider: failingProvider });
    expect(resStale.status).toBe('stale_cache');
    expect(resStale.isStale).toBe(true);

    const resUnavail = await resolveRouteEstimate({ originPost: origin, destPost: dest, estimates: [], provider: failingProvider });
    expect(resUnavail.status).toBe('unavailable');
    expect(resUnavail.estimate).toBeNull();
  });
});
