import fs from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createApiClient, sanitizeErrorMessage } from '../../src/lib/apiClient';
import { clearSensitiveBrowserStorage, isMfaChallenge } from '../../src/lib/dataProvider';
import {
  formatKolkataDateIso,
  formatKolkataDateTime,
  isWithinKolkataDateRange,
} from '../../src/components/command/commandUtils';
import {
  DEFAULT_SHIFT_DEFINITIONS,
  findReplacementCandidates,
} from '../../src/lib/rosterEngine';
import type { CheckPost, PersonnelRecord, RosterShiftAssignment } from '../../src/types';

describe('Phase 21 security hardening — CSRF, Retry-After, redaction & storage wipe', () => {
  it('attaches X-CSRF-Token ONLY on mutating requests (not GET)', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    const client = createApiClient({ baseUrl: 'https://api.test', fetchImpl: fetchMock });
    client.setCsrfTokenGetter(() => 'csrf-abc-123');

    await client.get('/api/checkposts');
    await client.post('/api/inspections', { a: 1 });

    const getHdrs = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    const postHdrs = fetchMock.mock.calls[1][1]?.headers as Record<string, string>;
    expect(getHdrs['X-CSRF-Token']).toBeUndefined();
    expect(postHdrs['X-CSRF-Token']).toBe('csrf-abc-123');
  });

  it('parses Retry-After header on HTTP 429 into ApiError.retryAfterMs', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ message: 'Rate limited' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '12' },
      })
    );
    const client = createApiClient({ baseUrl: 'https://api.test', fetchImpl: fetchMock });
    await expect(client.post('/api/inspections', {})).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 12_000,
    });
  });

  it('redacts HTML tags, Bearer tokens, passwords, and cookies in sanitizeErrorMessage', () => {
    const raw = '<b>Err</b> Bearer eyJhbGciOiJIUzI1NiJ9 password=supersecret token:abcd cookie=sid123';
    const clean = sanitizeErrorMessage(raw);
    expect(clean).not.toContain('<b>');
    expect(clean).not.toContain('eyJhbGci');
    expect(clean).not.toContain('supersecret');
    expect(clean).not.toContain('sid123');
    expect(clean).toContain('[redacted]');
  });

  it('clears sensitive ecpms_* keys while preserving ecpms_lang_v1 preference', () => {
    window.localStorage.setItem('ecpms_shared_data_v1', '{"secret":1}');
    window.localStorage.setItem('ecpms_draft_u1', '{"plate":"KA"}');
    window.localStorage.setItem('ecpms_lang_v1', 'kn');
    window.sessionStorage.setItem('ecpms_session_user_v1', '{"id":"u1"}');

    clearSensitiveBrowserStorage();

    expect(window.localStorage.getItem('ecpms_shared_data_v1')).toBeNull();
    expect(window.localStorage.getItem('ecpms_draft_u1')).toBeNull();
    expect(window.localStorage.getItem('ecpms_lang_v1')).toBe('kn');
    expect(window.sessionStorage.getItem('ecpms_session_user_v1')).toBeNull();
  });

  it('distinguishes MFA challenge payload from User response', () => {
    expect(isMfaChallenge({ mfaRequired: true, challengeId: 'chg-1', method: 'totp' })).toBe(true);
    expect(isMfaChallenge({ id: 'u1', name: 'Admin', role: 'admin' })).toBe(false);
  });

  it('verifies public/sw.js never caches /api/* and vercel.json enforces CSP/HSTS/Permissions-Policy', () => {
    const sw = fs.readFileSync('public/sw.js', 'utf8');
    expect(sw).toContain("pathname.startsWith('/api/')");
    expect(sw).toContain("req.method !== 'GET'");

    const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    const allHdrs = vercel.headers.flatMap((h) => h.headers);
    const keys = new Set(allHdrs.map((h) => h.key));
    expect(keys.has('Content-Security-Policy')).toBe(true);
    expect(keys.has('Strict-Transport-Security')).toBe(true);
    expect(keys.has('Permissions-Policy')).toBe(true);
    expect(allHdrs.find((h) => h.key === 'Permissions-Policy')?.value).toContain('camera=(self)');
  });
});

describe('Phase 21 operational reporting — Asia/Kolkata (IST) dates & roster leave replacements', () => {
  it('rolls over UTC 19:00 on Dec 29 into Dec 30 in Asia/Kolkata (IST = UTC+05:30)', () => {
    expect(formatKolkataDateIso('2026-12-29T19:00:00.000Z')).toBe('2026-12-30');
    expect(formatKolkataDateTime('2026-12-29T19:00:00.000Z')).toContain('IST');
    expect(isWithinKolkataDateRange('2026-12-29T19:00:00.000Z', '2026-12-30', '2026-12-30')).toBe(true);
    expect(isWithinKolkataDateRange('2026-12-29T19:00:00.000Z', '2026-12-29', '2026-12-29')).toBe(false);
  });

  it('finds eligible leave-replacement candidates respecting availability, role priority, station scope & overnight conflicts', () => {
    const posts: CheckPost[] = [
      { id: 'cp-1', name: 'Ayanur', policeStation: 'Ayanur PS', category: 'highway', lat: 14, lng: 75.4, officerIds: [], status: 'active' },
    ];
    const personnel: PersonnelRecord[] = [
      { id: 'p-leave', name: 'On Leave', badgeRef: '1', department: 'police', designation: 'constable', policeStation: 'Ayanur PS', availability: 'on_leave', active: true },
      { id: 'p-busy', name: 'Busy Same Shift', badgeRef: '2', department: 'police', designation: 'constable', policeStation: 'Ayanur PS', availability: 'available', active: true },
      { id: 'p-match', name: 'Match Constable', badgeRef: '3', department: 'police', designation: 'constable', policeStation: 'Ayanur PS', availability: 'available', active: true },
      { id: 'p-dept', name: 'Same Dept HC', badgeRef: '4', department: 'police', designation: 'head_constable', policeStation: 'Ayanur PS', availability: 'available', active: true },
      { id: 'p-other-st', name: 'Other Station', badgeRef: '5', department: 'police', designation: 'constable', policeStation: 'Sagar PS', availability: 'available', active: true },
    ];
    const existing: RosterShiftAssignment[] = [
      { id: 'ra-1', rosterId: 'r1', checkPostId: 'cp-1', policeStation: 'Ayanur PS', date: '2026-12-29', shiftId: 'shift-c', roleCode: 'constable', personnelId: 'p-busy', status: 'assigned', assignedBy: 'a', assignedAt: '' },
    ];
    const res = findReplacementCandidates({
      targetSlot: { checkPostId: 'cp-1', policeStation: 'Ayanur PS', date: '2026-12-29', shiftId: 'shift-c', roleCode: 'constable' },
      personnel,
      checkPosts: posts,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      existingAssignments: existing,
      authorizedStations: ['Ayanur PS'],
    });
    expect(res.map((p) => p.id)).toEqual(['p-match', 'p-dept']);
  });
});
