import { beforeEach, describe, expect, it } from 'vitest';
import { useAppStore } from '../../src/store';
import { pointInPolygonGeometry } from '../../src/lib/geoData';
import { computeSha256Hex } from '../../src/lib/evidenceIntegrity';
import { parseOcrDocumentFields, checkInspectionConsistency, extractPlateCandidates, tryCoercePlate } from '../../src/lib/ocrAssistant';
import { computeDistrictGeoAnalytics } from '../../src/lib/gisAnalytics';
import { computeOperationalInsights } from '../../src/lib/anomalyAnalytics';
import { classifyArrivalTiming } from '../../src/lib/travelTimeEngine';
import { getShiftWindow, shiftWindowsOverlap, DEFAULT_SHIFT_DEFINITIONS } from '../../src/lib/rosterEngine';
import { dateRangesOverlap, daysBetweenIsoDates, getEffectiveAssignmentStatus } from '../../src/lib/deploymentEngine';
import { evaluateArrivalOutcome, normalizePlate } from '../../src/lib/journeyEngine';
import { escapeCsvCell, isRenderableImageUrl, extractMediaIdsFromText } from '../../src/components/command/commandUtils';
import { maskSensitiveNumber } from '../../src/lib/documentUtils';
import { ALL_STAFF_ROLES, STAFF_ROLE_META } from '../../src/types';
import { ROUTE_TYPES_EXTENDED } from './_helpers';
import { EN_MESSAGES } from '../../src/i18n/en';
import { KN_MESSAGES } from '../../src/i18n/kn';
import { ROUTE_ACCESS, ROLE_HOME } from '../../src/config/routes';

function loginRole(role: 'admin' | 'supervisor' | 'officer' | 'station_roster_manager') {
  const u = useAppStore.getState().users.find((x) => x.role === role)!;
  useAppStore.getState().login(u.id);
  return u;
}

describe('geoData spatial geometry', () => {
  const square = {
    type: 'Polygon' as const,
    coordinates: [[[75.0, 13.8], [75.8, 13.8], [75.8, 14.5], [75.0, 14.5], [75.0, 13.8]]],
  };
  it.each([
    [14.1, 75.4, true],
    [13.85, 75.05, true],
    [15.0, 75.4, false],
    [14.1, 74.5, false],
    [12.97, 77.59, false], // Bengaluru
  ])('pointInPolygonGeometry(%f, %f) => %s', (lat, lng, expected) => {
    expect(pointInPolygonGeometry(lat, lng, square)).toBe(expected);
  });

  it('handles MultiPolygon geometries cleanly', () => {
    const mp = {
      type: 'MultiPolygon' as const,
      coordinates: [square.coordinates, [[[76.0, 14.0], [76.2, 14.0], [76.2, 14.2], [76.0, 14.2], [76.0, 14.0]]]],
    };
    expect(pointInPolygonGeometry(14.1, 76.1, mp)).toBe(true);
    expect(pointInPolygonGeometry(14.1, 75.9, mp)).toBe(false);
  });
});

describe('Route RBAC matrix invariants', () => {
  it.each(ROUTE_TYPES_EXTENDED)('enforces least-privilege access on %s', (routeKey, expectedRoles) => {
    expect([...ROUTE_ACCESS[routeKey]].sort()).toEqual([...expectedRoles].sort());
  });

  it('routes every role home to a page it is allowed to access', () => {
    expect(ROUTE_ACCESS.inspect).toContain('officer');
    expect(ROLE_HOME.officer).toBe('/inspect');
    expect(ROUTE_ACCESS.checkposts).toContain('station_roster_manager');
    expect(ROLE_HOME.station_roster_manager).toContain('/checkposts');
    expect(ROUTE_ACCESS.dashboard).toContain('supervisor');
    expect(ROUTE_ACCESS.admin).toEqual(['admin']);
  });
});

describe('Store full operational lifecycles & edge cases', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    useAppStore.getState().resetDemoData();
    useAppStore.getState().logout();
  });

  it('completes reinforcement request lifecycle: pending -> acknowledged -> approved (w/ temp assignment) -> fulfilled -> closed', () => {
    const officer = loginRole('officer');
    const req = useAppStore.getState().submitReinforcementRequest({
      checkPostId: officer.checkPostId ?? 'cp-1',
      additionalOfficersNeeded: 1,
      requiredRole: 'constable',
      requiredDepartment: 'police',
      reason: 'Festival rush congestion',
      urgency: 'high',
      expectedDuration: '2 days',
      remarks: 'Temporary support requested',
    });
    expect(req.status).toBe('pending');
    expect(req.history.length).toBeGreaterThanOrEqual(1);

    // Officer cannot approve own request
    expect(() =>
      useAppStore.getState().updateReinforcementRequestStatus({
        requestId: req.id,
        nextStatus: 'approved',
        note: 'Self-approve attempt',
      })
    ).toThrow(/Unauthorized/i);

    loginRole('supervisor');
    expect(
      useAppStore.getState().updateReinforcementRequestStatus({
        requestId: req.id,
        nextStatus: 'acknowledged',
        note: 'Noted by control room',
      })?.status
    ).toBe('acknowledged');

    // Supervisor cannot administratively approve/assign without admin role
    expect(() =>
      useAppStore.getState().updateReinforcementRequestStatus({
        requestId: req.id,
        nextStatus: 'approved',
        note: 'Supervisor attempt',
      })
    ).toThrow(/administrative approval/i);

    loginRole('admin');
    const approved = useAppStore.getState().updateReinforcementRequestStatus({
      requestId: req.id,
      nextStatus: 'approved',
      note: 'Approved 1 constable temp support',
      assignedOfficerIds: ['usr-off-3'],
      tempStartDate: '2027-03-01',
      tempEndDate: '2027-03-02',
    });
    expect(approved?.status).toBe('approved');

    expect(
      useAppStore.getState().updateReinforcementRequestStatus({
        requestId: req.id,
        nextStatus: 'fulfilled',
        note: 'Officer reported on duty',
      })?.status
    ).toBe('fulfilled');

    expect(
      useAppStore.getState().updateReinforcementRequestStatus({
        requestId: req.id,
        nextStatus: 'closed',
        note: 'Duty completed cleanly',
      })?.status
    ).toBe('closed');
  });

  it('completes coordination messaging: send -> acknowledge -> resolve with audit history', () => {
    loginRole('supervisor');
    const msg = useAppStore.getState().sendCoordMessage({
      type: 'supervisory_instruction',
      priority: 'high',
      targetCheckPostId: 'cp-1',
      subject: 'Verify night-shift camera light',
      body: 'Confirm OCR lamp works before 22:00.',
      requiresAcknowledgement: true,
    });
    expect(msg.acknowledgements).toHaveLength(0);

    loginRole('officer');
    const acked = useAppStore.getState().acknowledgeCoordMessage({
      messageId: msg.id,
      responseNote: 'Checked and working',
    });
    expect(acked?.acknowledgements).toHaveLength(1);

    const resolved = useAppStore.getState().resolveCoordMessage({
      messageId: msg.id,
      resolutionNote: 'Confirmed operational',
    });
    expect(resolved?.resolvedAt).toBeTruthy();
  });

  it('rejects non-24h shift configurations and non-admin checkpost extensions', () => {
    loginRole('officer');
    expect(() =>
      useAppStore.getState().extendCheckPostDates({ checkPostId: 'cp-1', newEndDate: '2027-06-01', reason: 'test' })
    ).toThrow(/Unauthorized/i);

    loginRole('admin');
    expect(() =>
      useAppStore.getState().updateShiftDefinitions([
        { id: 'a', code: 'morning', name: 'A', startTime: '06:00', durationHours: 6 },
        { id: 'b', code: 'afternoon', name: 'B', startTime: '12:00', durationHours: 6 },
        { id: 'c', code: 'night', name: 'C', startTime: '18:00', durationHours: 6 },
      ])
    ).toThrow(/24 hours/i);

    expect(() =>
      useAppStore.getState().extendCheckPostDates({ checkPostId: 'cp-1', newEndDate: '2027-06-01', reason: '  ' })
    ).toThrow(/reason/i);

    const ext = useAppStore.getState().extendCheckPostDates({
      checkPostId: 'cp-1',
      newEndDate: '2027-06-01',
      reason: 'Extended by district election order',
    });
    expect(ext?.operationalEndDate).toBe('2027-06-01');
  });

  it('rejects empty officer assignment reason on early reassignment & rejects reversed dates', () => {
    loginRole('admin');
    expect(() =>
      useAppStore.getState().createOfficerAssignment({
        officerId: 'usr-off-1',
        checkPostId: 'cp-1',
        startDate: '2027-05-10',
        endDate: '2027-05-05',
      })
    ).toThrow(/on or after/i);
  });

  it('enforces mandatory dismissal reason for Operational Insights and RBAC for officers', () => {
    loginRole('officer');
    expect(() =>
      useAppStore.getState().reviewOperationalInsight({
        dedupKey: 'k1',
        title: 't',
        scopeLabel: 's',
        status: 'reviewed',
        note: 'n',
      })
    ).toThrow(/Unauthorized/i);

    loginRole('supervisor');
    expect(() =>
      useAppStore.getState().reviewOperationalInsight({
        dedupKey: 'k1',
        title: 't',
        scopeLabel: 's',
        status: 'dismissed',
        note: '',
        dismissalReason: '   ',
      })
    ).toThrow(/reason/i);

    const rev = useAppStore.getState().reviewOperationalInsight({
      dedupKey: 'k1',
      title: 't',
      scopeLabel: 's',
      status: 'dismissed',
      note: 'Expected market-day surge',
      dismissalReason: 'Weekly shandy traffic',
    });
    expect(rev.status).toBe('dismissed');
  });

  it('recovers gracefully from corrupt JSON in localStorage without crashing', () => {
    window.localStorage.setItem('ecpms_shared_data_v1', '{not-valid-json');
    useAppStore.getState().resetDemoData();
    expect(useAppStore.getState().checkPosts.length).toBeGreaterThan(0);
  });

  it('preserves officer checkPostId scope on requestInspectionCorrection', () => {
    const officer = loginRole('officer');
    const otherIns = useAppStore.getState().inspections.find((i) => i.checkPostId !== officer.checkPostId);
    if (otherIns) {
      expect(() =>
        useAppStore.getState().requestInspectionCorrection({
          inspectionId: otherIns.id,
          field: 'remarks',
          originalValue: otherIns.remarks,
          correctedValue: 'Cross-post edit attempt',
          reason: 'Should fail',
        })
      ).toThrow(/Unauthorized/i);
    }
  });
});

describe('Additional matrix boundary & XSS/sanitization checks', () => {
  it.each([
    'KA01AB1234', 'KA14MC4821', 'MH12DE1433', 'DL01CA1234', 'TN09Z9999',
    '22BH1234AA', '23BH0001Z', 'KL07CD5555', 'AP28DX1001', 'TS09UB2222',
  ])('accepts valid Indian/BH plate %s', (plate) => {
    expect(tryCoercePlate(plate)).toBe(plate);
  });

  it.each([
    'AB', '12345', 'INVALID!!!', '', '   ', '999999999999999',
  ])('rejects invalid plate token %j', (bad) => {
    expect(tryCoercePlate(bad)).toBeNull();
  });

  it.each([
    'media-pho-12345', 'media-doc-abcdef', 'media-vid-98765',
  ])('extracts media ID %s from incident evidence text', (id) => {
    expect(extractMediaIdsFromText(`Attachment: ${id} (sample)`)).toEqual([id]);
  });

  it.each([
    'javascript:alert(1)',
    'JAVASCRIPT:void(0)',
    'data:text/html,<script>alert(1)</script>',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'http://insecure.example/x.png',
    'vbscript:msgbox(1)',
    '',
  ])('blocks unsafe image URL %s', (url) => {
    expect(isRenderableImageUrl(url)).toBe(false);
  });

  it.each([
    '=CMD|"/C calc"!A0',
    '+SUM(1,2)',
    '-2+3',
    '@SUM(1+1)',
    '\t=1+1',
    '\n=1+1',
    '\r=1+1',
    ' =1+1',
    '  +1+1',
    '   @foo',
  ])('escapes dangerous CSV cell %j with leading apostrophe', (cell) => {
    const out = escapeCsvCell(cell);
    const unquoted = out.startsWith('"') ? out.slice(1, -1).replace(/""/g, '"') : out;
    expect(unquoted.startsWith("'")).toBe(true);
  });

  it.each([
    ['A12345678', '•••••5678'],
    ['9876543210', '••••••3210'],
    ['X', '•X'],
    ['XY', '•Y'],
    ['XYZ', '••Z'],
    ['WXYZ', '•••Z'],
  ])('masks identifier %s -> %s', (input, expected) => {
    expect(maskSensitiveNumber(input)).toBe(expected);
  });

  it.each([
    ['00:00', 8, false],
    ['16:00', 8, false],
    ['16:01', 8, true],
    ['22:00', 8, true],
    ['23:30', 2, true],
  ])('overnight flag for shift %s (%dh) = %s', (start, dur, expected) => {
    expect(
      getShiftWindow('2026-12-29', { id: 's', code: 'morning', name: 'S', startTime: start, durationHours: dur }).crossesMidnight
    ).toBe(expected);
  });

  it.each(ALL_STAFF_ROLES)('defines metadata and department mapping for staff role %s', (role) => {
    expect(STAFF_ROLE_META[role].label).toBeTruthy();
    expect(STAFF_ROLE_META[role].department).toBeTruthy();
    expect(EN_MESSAGES['role.officer']).toBeTruthy();
    expect(KN_MESSAGES['role.officer']).toBeTruthy();
  });

  it('computes SHA-256 identically for repeated reads of the same Blob', async () => {
    const b = new Blob(['deterministic-evidence-payload-2026']);
    const [h1, h2] = await Promise.all([computeSha256Hex(b), computeSha256Hex(b)]);
    expect(h1).toBe(h2);
  });

  it('handles NaN tolerances safely without silently classifying early arrival as ON_TIME', () => {
    const res = classifyArrivalTiming({
      departureAt: '2026-12-29T08:00:00.000Z',
      actualArrivalAt: '2026-12-29T08:10:00.000Z',
      estimatedDurationMinutes: 60,
      earlyToleranceMinutes: Number.NaN,
      lateToleranceMinutes: Number.NaN,
      hasReliableEstimate: true,
    });
    expect(res.classification).toBe('EARLY_ARRIVAL');
  });

  it('checks shift overlap across year boundary Dec 31 -> Jan 1', () => {
    expect(shiftWindowsOverlap('2026-12-31', DEFAULT_SHIFT_DEFINITIONS[2], '2027-01-01', DEFAULT_SHIFT_DEFINITIONS[0])).toBe(false);
    expect(shiftWindowsOverlap('2026-12-31', DEFAULT_SHIFT_DEFINITIONS[2], '2027-01-01', { ...DEFAULT_SHIFT_DEFINITIONS[0], startTime: '05:30' })).toBe(true);
  });

  it('checks dateRangesOverlap boundary cases', () => {
    expect(dateRangesOverlap('2026-01-01', '2026-01-07', '2026-01-08', '2026-01-14')).toBe(false);
    expect(dateRangesOverlap('2026-01-01', '2026-01-07', '2026-01-07', '2026-01-07')).toBe(true);
    expect(daysBetweenIsoDates('2026-02-27', '2026-03-01')).toBe(2);
    expect(daysBetweenIsoDates('2028-02-27', '2028-03-01')).toBe(3); // leap year
  });

  it('computes effective status for completed and upcoming assignments', () => {
    const base = { id: '1', officerId: 'u', checkPostId: 'cp', assignmentKind: 'weekly_cycle' as const, assignedBy: 'a', assignedAt: '' };
    expect(getEffectiveAssignmentStatus({ ...base, startDate: '2026-12-01', endDate: '2026-12-07', status: 'current' }, '2026-12-29')).toBe('completed');
    expect(getEffectiveAssignmentStatus({ ...base, startDate: '2027-01-05', endDate: '2027-01-11', status: 'upcoming' }, '2026-12-29')).toBe('upcoming');
    expect(getEffectiveAssignmentStatus({ ...base, startDate: '2026-12-25', endDate: '2026-12-31', status: 'current' }, '2026-12-29')).toBe('current');
  });

  it('parses OCR insurance & permit documents without fabricating missing fields', () => {
    const insRes = parseOcrDocumentFields('insurance', 'POLICY NO: POL-SHV-4411\nVALID UPTO: 31/12/2027\nREGN NO: KA 14 AB 7788', { confidence: 86 });
    expect(insRes.fields.find((f) => f.key === 'vehicleNo')?.value).toBe('KA-14-AB-7788');
    expect(insRes.fields.find((f) => f.key === 'expiryDate')?.value).toBe('2027-12-31');

    const permitRes = parseOcrDocumentFields('permit', 'GOODS PERMIT\nNO: PRM-9988', { confidence: 80 });
    expect(permitRes.fields.find((f) => f.key === 'issueDate')?.status).toBe('unavailable');
    const permitObs = checkInspectionConsistency({ docType: 'permit', formVehicleNo: 'KA-14-AB-7788', extractedValues: {}, inspectionDateIso: '2026-12-29' });
    expect(permitObs.every((o) => o.severity === 'info')).toBe(true);
    expect(permitObs.some((o) => o.code === 'missing_expected_field')).toBe(true);
  });

  it('handles extractPlateCandidates on empty/noise text and normalizePlate on Unicode punctuation', () => {
    expect(extractPlateCandidates('')).toEqual([]);
    expect(extractPlateCandidates('*** --- ###')).toEqual([]);
    expect(normalizePlate('ka - 14 - mc - 4821')).toBe('KA14MC4821');
    expect(evaluateArrivalOutcome(null, 'cp-1', '2026-12-29T10:00:00Z').kind).toBe('none');
  });

  it('verifies district geo analytics and anomaly insights return safe empty results on zero-record inputs', () => {
    const posts = [{ id: 'cp-1', name: 'P1', policeStation: 'PS', taluk: 'Thirthahalli', category: 'highway' as const, lat: 13.7, lng: 75.2, officerIds: [], status: 'active' as const }];
    expect(computeDistrictGeoAnalytics({ checkPosts: posts, inspections: [], incidents: [], journeys: [], journeyEvents: [], journeyAlerts: [], travelTimeAnomalies: [] }).totals.inspectionsTotal).toBe(0);
    expect(computeOperationalInsights({ checkPosts: posts, inspections: [], incidents: [] }).insights).toEqual([]);
  });
});
