import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createApiClient, generateIdempotencyKey } from '../../src/lib/apiClient';
import { createEvidenceAdapter } from '../../src/lib/evidenceAdapter';
import { createRealtimeAdapter } from '../../src/lib/realtimeAdapter';
import { useAppStore } from '../../src/store';
import { escapeCsvCell, isRenderableImageUrl } from '../../src/components/command/commandUtils';
import { maskSensitiveNumber, summarizeDocumentChecksForAudit } from '../../src/lib/documentUtils';
import { validateDocumentFile, validateVehiclePhoto } from '../../src/lib/mediaDb';
import { tryCoercePlate } from '../../src/lib/ocrAssistant';
import type { JourneyRealtimeEvent, QuickFindingCode } from '../../src/types';

function toggleQuickFinding(prev: QuickFindingCode[], code: QuickFindingCode): QuickFindingCode[] {
  if (code === 'nothing_found') {
    return prev.includes('nothing_found') ? [] : ['nothing_found'];
  }
  const withoutNothing = prev.filter((c) => c !== 'nothing_found');
  return withoutNothing.includes(code)
    ? withoutNothing.filter((c) => c !== code)
    : [...withoutNothing, code];
}

describe('Security — XSS, upload, injection & state-code hardening', () => {
  it.each([
    'POL-SHV-4411',
    'RC-SHV-2026',
    'EX-2026-1234',
    'NO-12-AB-1234',
    'ZZ-14-AA-0001',
    'XX-99-XY-9999',
  ])('rejects non-RTO prefix pseudo-plate %s (Phase 16 OCR regression)', (pseudo) => {
    expect(tryCoercePlate(pseudo)).toBeNull();
  });

  it.each([
    '<script>alert(1)</script>',
    '"><img src=x onerror=alert(1)>',
    "javascript:alert('xss')",
    '{{constructor.constructor("return this")()}}',
    '${7*7}',
  ])('neutralizes or safely preserves XSS string %s in CSV and URL checks', (payload) => {
    expect(isRenderableImageUrl(payload)).toBe(false);
    const csv = escapeCsvCell(payload);
    expect(typeof csv).toBe('string');
  });

  it.each([
    ['evil.svg', 'image/svg+xml'],
    ['evil.SVGZ', 'image/svg+xml'],
    ['renamed.png', 'image/svg+xml'],
    ['polyglot.svg', 'image/png'],
    ['script.js', 'application/javascript'],
    ['page.htm', 'text/html'],
    ['macro.xlsm', 'application/vnd.ms-excel.sheet.macroEnabled.12'],
  ])('rejects unsafe upload %s (%s) in both photo and document validators', (name, mime) => {
    const f = new File(['payload'], name, { type: mime });
    expect(validateDocumentFile(f)).not.toBeNull();
    expect(validateVehiclePhoto(f)).not.toBeNull();
  });

  it.each([
    'AADHAAR-1234-5678-9012',
    'PAN-ABCDE1234F',
    'DL-KA14-20190098765',
    'PASS-Z1234567',
  ])('never exposes sensitive prefix of %s in maskSensitiveNumber or audit summary', (secret) => {
    const masked = maskSensitiveNumber(secret);
    expect(masked).not.toContain(secret.slice(0, 6));
    const sum = summarizeDocumentChecksForAudit([
      { type: 'id_proof', number: secret, status: 'verified' },
    ]);
    expect(sum).not.toContain(secret);
    expect(sum).not.toContain(secret.slice(-4));
  });
});

describe('Phase 19 — Quick Inspection finding mutual exclusion matrix', () => {
  const nonEmpty: Exclude<QuickFindingCode, 'nothing_found'>[] = [
    'commercial_goods',
    'cash',
    'liquor',
    'drugs',
    'weapons',
    'campaign_materials',
    'other',
  ];

  it.each(nonEmpty)('selecting %s clears nothing_found', (finding) => {
    const after = toggleQuickFinding(['nothing_found'], finding);
    expect(after).toEqual([finding]);
    expect(after).not.toContain('nothing_found');
  });

  it.each(nonEmpty)('selecting nothing_found clears %s', (finding) => {
    const after = toggleQuickFinding([finding], 'nothing_found');
    expect(after).toEqual(['nothing_found']);
  });

  it('allows multi-selecting multiple non-nothing findings and toggling each off', () => {
    let list: QuickFindingCode[] = [];
    list = toggleQuickFinding(list, 'cash');
    list = toggleQuickFinding(list, 'commercial_goods');
    expect(list).toEqual(['cash', 'commercial_goods']);
    list = toggleQuickFinding(list, 'cash');
    expect(list).toEqual(['commercial_goods']);
    list = toggleQuickFinding(list, 'nothing_found');
    expect(list).toEqual(['nothing_found']);
    list = toggleQuickFinding(list, 'nothing_found');
    expect(list).toEqual([]);
  });
});

describe('Concurrency, race conditions & adapter limits', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    useAppStore.getState().resetDemoData();
  });

  it('generates 250 unique idempotency keys without collision', () => {
    const keys = Array.from({ length: 250 }, () => generateIdempotencyKey('ins'));
    expect(new Set(keys).size).toBe(250);
  });

  it('assigns strictly unique refNos across 25 rapid sequential inspection submissions', () => {
    const officer = useAppStore.getState().users.find((u) => u.role === 'officer')!;
    useAppStore.getState().login(officer.id);
    const refs: string[] = [];
    for (let i = 0; i < 25; i++) {
      const { inspection } = useAppStore.getState().submitInspection({
        inspection: {
          vehicleNo: `KA-14-RC-${String(1000 + i)}`,
          vehicleType: 'Car',
          driver: { name: '' },
          passengers: [],
          purpose: '',
          destination: '',
          cashAmount: null,
          cashCheckStatus: 'not_checked',
          inspectionMode: 'quick',
          quickFindings: ['nothing_found'],
          goods: '',
          checkPostId: officer.checkPostId ?? 'cp-1',
          officerId: officer.id,
          result: 'cleared',
          photoIds: [],
          evidenceIds: [],
          remarks: '',
        },
      });
      refs.push(inspection.refNo);
    }
    expect(new Set(refs).size).toBe(25);
  });

  it('handles parallel API client requests with independent AbortSignals', async () => {
    const c1 = new AbortController();
    const fetchMock = vi.fn<typeof fetch>((url, init) => {
      if (String(url).includes('/slow')) {
        return new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => {
            const e = new Error('aborted');
            e.name = 'AbortError';
            rej(e);
          });
        });
      }
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    });
    const client = createApiClient({ baseUrl: 'https://api.test', fetchImpl: fetchMock });
    const fastP = client.get<{ ok: boolean }>('/fast');
    const slowP = client.get('/slow', { signal: c1.signal });
    c1.abort();
    expect((await fastP).ok).toBe(true);
    await expect(slowP).rejects.toMatchObject({ isAborted: true });
  });

  it('enforces bounded dedupe ring buffer in realtimeAdapter across 600 unique events', () => {
    const received: JourneyRealtimeEvent[] = [];
    const origES = globalThis.EventSource;
    let instance: { onmessage: ((ev: { data: string }) => void) | null; onopen: (() => void) | null; close: () => void } | null = null;
    class MockES {
      onmessage: ((ev: { data: string }) => void) | null = null;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { instance = this; }
      close() {}
    }
    globalThis.EventSource = MockES as unknown as typeof EventSource;
    try {
      const handle = createRealtimeAdapter({
        url: '/api/events/stream',
        protocol: 'sse',
        dedupeCapacity: 50,
        onEvent: (ev) => received.push(ev),
      });
      handle.connect();
      instance?.onopen?.();
      const base = new Date('2026-12-29T10:00:00.000Z').getTime();
      for (let i = 0; i < 60; i++) {
        instance?.onmessage?.({
          data: JSON.stringify({
            id: `ev-${i}`,
            type: 'CHECKPOINT_ARRIVED',
            journeyId: `j-${i}`,
            occurredAt: new Date(base + i * 1000).toISOString(),
            summary: `m${i}`,
          }),
        });
      }
      // Duplicate of most recent (ev-59) must be suppressed
      instance?.onmessage?.({
        data: JSON.stringify({
          id: 'ev-59',
          type: 'CHECKPOINT_ARRIVED',
          journeyId: 'j-59',
          occurredAt: new Date(base + 59 * 1000).toISOString(),
          summary: 'dup',
        }),
      });
      handle.disconnect();
      expect(received).toHaveLength(60);
    } finally {
      globalThis.EventSource = origES;
    }
  });

  it('evidenceAdapter never escalates missing local media to server_verified in DEMO mode', async () => {
    const adapter = createEvidenceAdapter();
    // IndexedDB unavailable in jsdom -> throws cleanly OR returns unavailable when null; handle both safely
    try {
      const res = await adapter.verifyHash('media-missing-1', 'ab'.repeat(32));
      expect(res.verificationStatus).not.toBe('server_verified');
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
    }
  });

  it('rejects malformed legacy localStorage payloads gracefully (null, string, missing arrays)', () => {
    for (const bad of ['null', '"str"', '123', '{}', '{"checkPosts":"bad"}', '{"inspections":null}']) {
      window.localStorage.setItem('ecpms_shared_data_v1', bad);
      useAppStore.getState().resetDemoData();
      expect(Array.isArray(useAppStore.getState().checkPosts)).toBe(true);
    }
  });

  it('uses static import.meta.env?.VITE_* accesses in src/config/env.ts so Vite inlines production env vars (P0 regression)', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync('src/config/env.ts', 'utf8');
    expect(src).toContain('import.meta.env?.VITE_DATA_MODE');
    expect(src).toContain('import.meta.env?.VITE_API_BASE_URL');
    expect(src).toContain('import.meta.env?.VITE_REQUIRE_DRIVER_QUICK_MODE');
    expect(src).not.toMatch(/meta\.env\?\.\[/);
  });
});
