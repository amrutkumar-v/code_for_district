import { describe, expect, it } from 'vitest';
import {
  evaluateArrivalOutcome,
  formatDurationMinutes,
  getEffectiveJourneyStatus,
  getObservedCheckpostSequence,
  getVehicleJourneyIntelligence,
  isActiveJourneyStatus,
  isJourneyOverdue,
  normalizePlate,
} from '../../src/lib/journeyEngine';
import type {
  CheckPost,
  Incident,
  Inspection,
  JourneyAlert,
  JourneyEvent,
  VehicleJourney,
} from '../../src/types';

const POSTS: CheckPost[] = [
  { id: 'cp-1', name: 'Ayanur Check Post', policeStation: 'Ayanur PS', category: 'inter_taluk', lat: 13.99, lng: 75.44, officerIds: ['u1'], status: 'active' },
  { id: 'cp-2', name: 'Bhadravathi Post', policeStation: 'Bhadravathi PS', category: 'highway', lat: 13.85, lng: 75.7, officerIds: ['u2'], status: 'active' },
  { id: 'cp-3', name: 'Sagar Post', policeStation: 'Sagar Town PS', category: 'highway', lat: 14.16, lng: 75.03, officerIds: ['u3'], status: 'active' },
];

function makeJourney(overrides: Partial<VehicleJourney> = {}): VehicleJourney {
  return {
    id: 'jrn-1',
    vehicleNumber: 'KA14MC4821',
    displayVehicleNumber: 'KA-14-MC-4821',
    origin: 'Shivamogga',
    declaredDestination: 'Sagar',
    purposeOfTravel: 'Business',
    originCheckpostId: 'cp-1',
    lastSeenCheckpostId: 'cp-1',
    expectedNextCheckpostId: 'cp-3',
    expectedArrivalAt: '2026-12-29T10:00:00.000Z',
    startedAt: '2026-12-29T08:00:00.000Z',
    lastSeenAt: '2026-12-29T08:00:00.000Z',
    updatedAt: '2026-12-29T08:00:00.000Z',
    status: 'ACTIVE',
    createdBy: 'u1',
    ...overrides,
  };
}

describe('journeyEngine.normalizePlate', () => {
  it('uppercases and strips spaces and hyphens', () => {
    expect(normalizePlate('ka-14 mc-4821')).toBe('KA14MC4821');
  });
  it('handles empty string', () => {
    expect(normalizePlate('')).toBe('');
  });
  it('strips multiple whitespace and hyphens', () => {
    expect(normalizePlate('  KA - 14   AB -- 0001 ')).toBe('KA14AB0001');
  });
  it('preserves BH series characters', () => {
    expect(normalizePlate('22-bh-1234-aa')).toBe('22BH1234AA');
  });
});

describe('journeyEngine.isActiveJourneyStatus', () => {
  it.each(['ACTIVE', 'ARRIVED', 'OVERDUE', 'DISCREPANCY'] as const)(
    'treats %s as active',
    (status) => {
      expect(isActiveJourneyStatus(status)).toBe(true);
    }
  );
  it.each(['COMPLETED', 'CANCELLED'] as const)(
    'treats %s as inactive',
    (status) => {
      expect(isActiveJourneyStatus(status)).toBe(false);
    }
  );
});

describe('journeyEngine.isJourneyOverdue & getEffectiveJourneyStatus', () => {
  const etaMs = new Date('2026-12-29T10:00:00.000Z').getTime();

  it('returns false exactly at ETA + grace boundary', () => {
    const j = makeJourney();
    expect(isJourneyOverdue(j, etaMs + 30 * 60_000, 30)).toBe(false);
  });
  it('returns true 1ms after ETA + grace boundary', () => {
    const j = makeJourney();
    expect(isJourneyOverdue(j, etaMs + 30 * 60_000 + 1, 30)).toBe(true);
    expect(getEffectiveJourneyStatus(j, etaMs + 31 * 60_000, 30)).toBe('OVERDUE');
  });
  it('returns false when COMPLETED even far past ETA', () => {
    const j = makeJourney({ status: 'COMPLETED' });
    expect(isJourneyOverdue(j, etaMs + 86_400_000, 0)).toBe(false);
    expect(getEffectiveJourneyStatus(j, etaMs + 86_400_000, 0)).toBe('COMPLETED');
  });
  it('returns false when CANCELLED', () => {
    expect(isJourneyOverdue(makeJourney({ status: 'CANCELLED' }), etaMs + 86_400_000, 0)).toBe(false);
  });
  it('returns false when expectedNextCheckpostId is null', () => {
    expect(isJourneyOverdue(makeJourney({ expectedNextCheckpostId: null }), etaMs + 86_400_000, 0)).toBe(false);
  });
  it('returns false when expectedArrivalAt is null', () => {
    expect(isJourneyOverdue(makeJourney({ expectedArrivalAt: null }), etaMs + 86_400_000, 0)).toBe(false);
  });
  it('returns false when expectedArrivalAt is malformed', () => {
    expect(isJourneyOverdue(makeJourney({ expectedArrivalAt: 'not-a-date' }), etaMs, 0)).toBe(false);
  });
  it('clamps negative graceMinutes to 0', () => {
    expect(isJourneyOverdue(makeJourney(), etaMs + 1, -15)).toBe(true);
  });
  it('preserves DISCREPANCY status even when overdue', () => {
    const j = makeJourney({ status: 'DISCREPANCY' });
    expect(getEffectiveJourneyStatus(j, etaMs + 60 * 60_000, 10)).toBe('DISCREPANCY');
  });
});

describe('journeyEngine.evaluateArrivalOutcome', () => {
  it('returns none when journey is null or undefined', () => {
    expect(evaluateArrivalOutcome(null, 'cp-3', '2026-12-29T10:00:00.000Z').kind).toBe('none');
    expect(evaluateArrivalOutcome(undefined, 'cp-3', '2026-12-29T10:00:00.000Z').kind).toBe('none');
  });
  it('returns none when journey is COMPLETED', () => {
    expect(evaluateArrivalOutcome(makeJourney({ status: 'COMPLETED' }), 'cp-3', '2026-12-29T10:00:00.000Z').kind).toBe('none');
  });
  it('returns none when actualCheckpostId is empty', () => {
    expect(evaluateArrivalOutcome(makeJourney(), '', '2026-12-29T10:00:00.000Z').kind).toBe('none');
  });
  it('returns expected_arrival on time when matching destination', () => {
    const res = evaluateArrivalOutcome(makeJourney(), 'cp-3', '2026-12-29T10:15:00.000Z', 30);
    expect(res.kind).toBe('expected_arrival');
    expect(res.isOverdue).toBe(false);
  });
  it('returns expected_arrival with isOverdue=true past grace period', () => {
    const res = evaluateArrivalOutcome(makeJourney(), 'cp-3', '2026-12-29T10:45:00.000Z', 30);
    expect(res.kind).toBe('expected_arrival');
    expect(res.isOverdue).toBe(true);
    expect(res.explanation).toContain('30 min');
  });
  it('returns discrepancy when arriving at wrong checkpoint', () => {
    const res = evaluateArrivalOutcome(makeJourney(), 'cp-2', '2026-12-29T09:30:00.000Z', 30);
    expect(res.kind).toBe('discrepancy');
    expect(res.expectedCheckpostId).toBe('cp-3');
    expect(res.actualCheckpostId).toBe('cp-2');
    expect(res.explanation).toMatch(/not proof of wrongdoing/i);
  });
  it('returns unscheduled_checkpoint when no onward checkpoint was declared', () => {
    const res = evaluateArrivalOutcome(makeJourney({ expectedNextCheckpostId: null }), 'cp-2', '2026-12-29T09:30:00.000Z');
    expect(res.kind).toBe('unscheduled_checkpoint');
    expect(res.isOverdue).toBe(false);
  });
  it('does NOT trigger discrepancy when re-inspected at lastSeenCheckpostId', () => {
    const res = evaluateArrivalOutcome(makeJourney({ lastSeenCheckpostId: 'cp-1' }), 'cp-1', '2026-12-29T08:30:00.000Z');
    expect(res.kind).toBe('unscheduled_checkpoint');
  });
});

describe('journeyEngine.getVehicleJourneyIntelligence', () => {
  const inspections: Inspection[] = [
    {
      id: 'ins-1',
      refNo: 'SHV-2026-0001',
      vehicleNo: 'KA-14-MC-4821',
      vehicleType: 'Car',
      driver: { name: 'Ravi' },
      passengers: [],
      purpose: 'Travel',
      destination: 'Sagar',
      cashAmount: 0,
      goods: '',
      checkPostId: 'cp-1',
      officerId: 'u1',
      createdAt: '2026-12-29T08:00:00.000Z',
      result: 'suspected',
      issues: ['cash'],
      photoIds: [],
      evidenceIds: [],
      remarks: '',
    },
    {
      id: 'ins-2',
      refNo: 'SHV-2026-0002',
      vehicleNo: 'KA14MC4821',
      vehicleType: 'Car',
      driver: { name: 'Ravi' },
      passengers: [],
      purpose: 'Travel',
      destination: 'Sagar',
      cashAmount: null,
      goods: '',
      checkPostId: 'cp-3',
      officerId: 'u3',
      createdAt: '2026-12-29T10:00:00.000Z',
      result: 'cleared',
      photoIds: [],
      evidenceIds: [],
      remarks: '',
    },
  ];
  const incidents: Incident[] = [
    {
      id: 'inc-1',
      inspectionId: 'ins-1',
      checkPostId: 'cp-1',
      category: 'cash',
      description: 'Cash observation',
      evidence: [],
      status: 'reported',
      createdAt: '2026-12-29T08:01:00.000Z',
      timeline: [],
    },
  ];
  const events: JourneyEvent[] = [
    { id: 'ev-1', journeyId: 'jrn-1', eventType: 'JOURNEY_STARTED', checkpostId: 'cp-1', observedAt: '2026-12-29T08:00:00.000Z', recordedBy: 'u1' },
    { id: 'ev-2', journeyId: 'jrn-1', eventType: 'ROUTE_DISCREPANCY', checkpostId: 'cp-2', actualCheckpostId: 'cp-2', expectedCheckpostId: 'cp-3', observedAt: '2026-12-29T09:15:00.000Z', recordedBy: 'u2' },
  ];
  const alerts: JourneyAlert[] = [
    { id: 'al-1', journeyId: 'jrn-1', alertType: 'ROUTE_DISCREPANCY', vehicleNumber: 'KA14MC4821', expectedCheckpostId: 'cp-3', actualCheckpostId: 'cp-2', observedAt: '2026-12-29T09:15:00.000Z', status: 'OPEN', explanation: 'Mismatch' },
  ];

  it('returns empty structure for blank plate', () => {
    const res = getVehicleJourneyIntelligence('', inspections, incidents, [makeJourney()], events, alerts, POSTS);
    expect(res.activeJourney).toBeNull();
    expect(res.checkpointMovements).toHaveLength(0);
  });

  it('correlates normalized plate across spaced/unspaced formats', () => {
    const res = getVehicleJourneyIntelligence(
      'ka 14 mc 4821',
      inspections,
      incidents,
      [makeJourney(), makeJourney({ id: 'jrn-old', status: 'COMPLETED', updatedAt: '2026-12-01T00:00:00.000Z' })],
      events,
      alerts,
      POSTS,
      30,
      new Date('2026-12-29T11:00:00.000Z').getTime()
    );
    expect(res.activeJourney?.id).toBe('jrn-1');
    expect(res.pastJourneys).toHaveLength(1);
    expect(res.previousInspection?.id).toBe('ins-2');
    expect(res.unresolvedIncidents).toHaveLength(1);
    expect(res.activeJourneyAlerts).toHaveLength(1);
    expect(res.isOverdue).toBe(true);
    expect(res.effectiveStatus).toBe('OVERDUE');
    expect(res.checkpointMovements.length).toBeGreaterThanOrEqual(4);
  });

  it('collects observed checkpost sequence without adjacent duplicates', () => {
    const j = makeJourney({ lastSeenCheckpostId: 'cp-2' });
    const seq = getObservedCheckpostSequence(j, [
      ...events,
      { id: 'ev-dup', journeyId: 'jrn-1', eventType: 'CHECKPOINT_ARRIVED', checkpostId: 'cp-2', actualCheckpostId: 'cp-2', observedAt: '2026-12-29T09:20:00.000Z', recordedBy: 'u2' },
    ]);
    expect(seq).toEqual(['cp-1', 'cp-2']);
  });
});

describe('journeyEngine.formatDurationMinutes', () => {
  it.each([
    [undefined, '—'],
    [0, '—'],
    [-10, '—'],
    [NaN, '—'],
    [45, '45 min'],
    [60, '1h'],
    [95, '1h 35m'],
    [120, '2h'],
  ])('formats %s -> %s', (input, expected) => {
    expect(formatDurationMinutes(input)).toBe(expected);
  });
});
