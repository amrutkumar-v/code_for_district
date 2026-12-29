import { describe, expect, it } from 'vitest';
import {
  calculateExpectedArrivalIso,
  classifyArrivalTiming,
  computeAverageDurationByPair,
  computeEarlyToleranceMinutes,
  computeLateToleranceMinutes,
  formatDeviationText,
  isEstimateStale,
} from '../../src/lib/travelTimeEngine';
import type { CheckpostRouteEstimate, JourneyLeg } from '../../src/types';

function makeEstimate(overrides: Partial<CheckpostRouteEstimate> = {}): CheckpostRouteEstimate {
  return {
    id: 'rte-1',
    originCheckpostId: 'cp-1',
    destinationCheckpostId: 'cp-3',
    roadDistanceKm: 60,
    estimatedDurationMinutes: 80,
    source: 'cached_road',
    calculatedAt: '2026-12-29T00:00:00.000Z',
    estimateQuality: 'high',
    ...overrides,
  };
}

describe('travelTimeEngine tolerances', () => {
  it('uses ratio-based early tolerance with minimum floor (5 min)', () => {
    expect(computeEarlyToleranceMinutes(100)).toBe(25);
    expect(computeEarlyToleranceMinutes(20)).toBe(5);
    expect(computeEarlyToleranceMinutes(0)).toBe(5);
  });
  it('prioritizes vehicle category override > explicit override > estimate override', () => {
    const est = makeEstimate({
      earlyToleranceMinutes: 20,
      lateToleranceMinutes: 40,
      vehicleCategoryTolerances: {
        Truck: { earlyToleranceMinutes: 15, lateToleranceMinutes: 60 },
      },
    });
    expect(computeEarlyToleranceMinutes(80, { overrideMinutes: 5, vehicleType: 'Truck', estimate: est })).toBe(15);
    expect(computeEarlyToleranceMinutes(80, { overrideMinutes: 5, vehicleType: 'Car', estimate: est })).toBe(5);
    expect(computeEarlyToleranceMinutes(80, { vehicleType: 'Car', estimate: est })).toBe(20);
    expect(computeLateToleranceMinutes({ overrideMinutes: 10, vehicleType: 'Truck', estimate: est })).toBe(60);
    expect(computeLateToleranceMinutes({ overrideMinutes: 10, vehicleType: 'Car', estimate: est })).toBe(10);
    expect(computeLateToleranceMinutes({ vehicleType: 'Car', estimate: est })).toBe(40);
    expect(computeLateToleranceMinutes({ globalDefault: 45 })).toBe(45);
  });
  it('ignores negative or NaN tolerance overrides', () => {
    expect(computeEarlyToleranceMinutes(80, { overrideMinutes: -5 })).toBe(20);
    expect(computeLateToleranceMinutes({ overrideMinutes: Number.NaN, globalDefault: 30 })).toBe(30);
  });
});

describe('travelTimeEngine.calculateExpectedArrivalIso & isEstimateStale', () => {
  it('adds duration minutes across midnight cleanly', () => {
    expect(calculateExpectedArrivalIso('2026-12-29T23:30:00.000Z', 60)).toBe('2026-12-30T00:30:00.000Z');
  });
  it('returns null for missing, zero, negative, or invalid inputs', () => {
    expect(calculateExpectedArrivalIso('', 60)).toBeNull();
    expect(calculateExpectedArrivalIso('2026-12-29T10:00:00.000Z', 0)).toBeNull();
    expect(calculateExpectedArrivalIso('2026-12-29T10:00:00.000Z', -10)).toBeNull();
    expect(calculateExpectedArrivalIso('2026-12-29T10:00:00.000Z', null)).toBeNull();
    expect(calculateExpectedArrivalIso('bad-date', 60)).toBeNull();
  });
  it('detects stale vs fresh estimates', () => {
    const now = new Date('2026-12-29T12:00:00.000Z').getTime();
    expect(isEstimateStale(makeEstimate({ expiresAt: '2026-12-29T11:59:59.000Z' }), now)).toBe(true);
    expect(isEstimateStale(makeEstimate({ expiresAt: '2026-12-29T12:00:01.000Z' }), now)).toBe(false);
    expect(isEstimateStale(makeEstimate({ expiresAt: undefined }), now)).toBe(false);
    expect(isEstimateStale(makeEstimate({ expiresAt: 'bad' }), now)).toBe(false);
    expect(isEstimateStale(null, now)).toBe(false);
  });
});

describe('travelTimeEngine.classifyArrivalTiming', () => {
  const dep = '2026-12-29T08:00:00.000Z';

  it('classifies ON_TIME within tolerance boundaries (inclusive)', () => {
    const exactEarly = classifyArrivalTiming({
      departureAt: dep,
      actualArrivalAt: '2026-12-29T08:45:00.000Z', // 45m = 60 - 15
      estimatedDurationMinutes: 60,
      earlyToleranceMinutes: 15,
      lateToleranceMinutes: 30,
      hasReliableEstimate: true,
    });
    expect(exactEarly.classification).toBe('ON_TIME');
    expect(exactEarly.isAnomaly).toBe(false);

    const exactLate = classifyArrivalTiming({
      departureAt: dep,
      actualArrivalAt: '2026-12-29T09:30:00.000Z', // 90m = 60 + 30
      estimatedDurationMinutes: 60,
      earlyToleranceMinutes: 15,
      lateToleranceMinutes: 30,
      hasReliableEstimate: true,
    });
    expect(exactLate.classification).toBe('ON_TIME');
  });

  it('classifies EARLY_ARRIVAL when 1 minute earlier than tolerance', () => {
    const res = classifyArrivalTiming({
      departureAt: dep,
      actualArrivalAt: '2026-12-29T08:44:00.000Z', // 44m
      estimatedDurationMinutes: 60,
      earlyToleranceMinutes: 15,
      lateToleranceMinutes: 30,
      hasReliableEstimate: true,
      isStaleEstimate: true,
    });
    expect(res.classification).toBe('EARLY_ARRIVAL');
    expect(res.isAnomaly).toBe(true);
    expect(res.deviationMinutes).toBe(-16);
    expect(res.reason).toContain('freshness date');
  });

  it('classifies LATE_ARRIVAL when exceeding late tolerance', () => {
    const res = classifyArrivalTiming({
      departureAt: dep,
      actualArrivalAt: '2026-12-29T09:45:00.000Z', // 105m
      estimatedDurationMinutes: 60,
      earlyToleranceMinutes: 15,
      lateToleranceMinutes: 30,
      hasReliableEstimate: true,
    });
    expect(res.classification).toBe('LATE_ARRIVAL');
    expect(res.isAnomaly).toBe(true);
    expect(res.deviationMinutes).toBe(45);
  });

  it('classifies midnight-crossing journey accurately', () => {
    const res = classifyArrivalTiming({
      departureAt: '2026-12-29T23:30:00.000Z',
      actualArrivalAt: '2026-12-30T00:35:00.000Z',
      estimatedDurationMinutes: 60,
      earlyToleranceMinutes: 15,
      lateToleranceMinutes: 30,
      hasReliableEstimate: true,
    });
    expect(res.classification).toBe('ON_TIME');
    expect(res.actualDurationMinutes).toBe(65);
  });

  it('handles OVERDUE_NOT_ARRIVED vs pending ON_TIME', () => {
    const pending = classifyArrivalTiming({
      departureAt: dep,
      actualArrivalAt: null,
      estimatedDurationMinutes: 60,
      earlyToleranceMinutes: 15,
      lateToleranceMinutes: 30,
      hasReliableEstimate: true,
      nowMs: new Date('2026-12-29T09:20:00.000Z').getTime(),
    });
    expect(pending.classification).toBe('ON_TIME');
    expect(pending.isPending).toBe(true);

    const overdue = classifyArrivalTiming({
      departureAt: dep,
      actualArrivalAt: null,
      estimatedDurationMinutes: 60,
      earlyToleranceMinutes: 15,
      lateToleranceMinutes: 30,
      hasReliableEstimate: true,
      nowMs: new Date('2026-12-29T10:00:00.000Z').getTime(),
    });
    expect(overdue.classification).toBe('OVERDUE_NOT_ARRIVED');
    expect(overdue.isAnomaly).toBe(false);
  });

  it('returns INSUFFICIENT_DATA for unreliable estimate, wrong checkpoint pair, negative/impossible durations, or invalid timestamps', () => {
    expect(
      classifyArrivalTiming({
        departureAt: dep,
        actualArrivalAt: '2026-12-29T09:00:00.000Z',
        estimatedDurationMinutes: 60,
        earlyToleranceMinutes: 15,
        lateToleranceMinutes: 30,
        hasReliableEstimate: false,
      }).classification
    ).toBe('INSUFFICIENT_DATA');

    expect(
      classifyArrivalTiming({
        departureAt: dep,
        actualArrivalAt: '2026-12-29T09:00:00.000Z',
        estimatedDurationMinutes: 60,
        earlyToleranceMinutes: 15,
        lateToleranceMinutes: 30,
        expectedCheckpostId: 'cp-3',
        actualCheckpostId: 'cp-2',
        hasReliableEstimate: true,
      }).classification
    ).toBe('INSUFFICIENT_DATA');

    expect(
      classifyArrivalTiming({
        departureAt: dep,
        actualArrivalAt: '2026-12-29T07:50:00.000Z', // negative
        estimatedDurationMinutes: 60,
        earlyToleranceMinutes: 15,
        lateToleranceMinutes: 30,
        hasReliableEstimate: true,
      }).classification
    ).toBe('INSUFFICIENT_DATA');

    expect(
      classifyArrivalTiming({
        departureAt: dep,
        actualArrivalAt: '2027-01-10T09:00:00.000Z', // > 7 days
        estimatedDurationMinutes: 60,
        earlyToleranceMinutes: 15,
        lateToleranceMinutes: 30,
        hasReliableEstimate: true,
      }).classification
    ).toBe('INSUFFICIENT_DATA');

    expect(
      classifyArrivalTiming({
        departureAt: 'invalid',
        actualArrivalAt: '2026-12-29T09:00:00.000Z',
        estimatedDurationMinutes: 60,
        earlyToleranceMinutes: 15,
        lateToleranceMinutes: 30,
        hasReliableEstimate: true,
      }).classification
    ).toBe('INSUFFICIENT_DATA');

    expect(
      classifyArrivalTiming({
        departureAt: dep,
        actualArrivalAt: 'invalid',
        estimatedDurationMinutes: 60,
        earlyToleranceMinutes: 15,
        lateToleranceMinutes: 30,
        hasReliableEstimate: true,
      }).classification
    ).toBe('INSUFFICIENT_DATA');
  });
});

describe('travelTimeEngine.formatDeviationText & computeAverageDurationByPair', () => {
  it.each([
    [null, '—'],
    [undefined, '—'],
    [Number.NaN, '—'],
    [0, 'On schedule (0 min)'],
    [25, '+25 min late'],
    [-12, '12 min early'],
  ])('formats deviation %s', (input, expected) => {
    expect(formatDeviationText(input)).toBe(expected);
  });

  it('aggregates valid pair durations and ignores negative or >7d outliers', () => {
    const baseLeg: Omit<JourneyLeg, 'id' | 'actualDurationMinutes'> = {
      journeyId: 'j1',
      originCheckpostId: 'cp-1',
      expectedDestinationCheckpostId: 'cp-3',
      actualDestinationCheckpostId: 'cp-3',
      departureAt: '2026-12-29T08:00:00.000Z',
      actualArrivalAt: '2026-12-29T09:00:00.000Z',
      estimatedDurationMinutes: 60,
      earlyToleranceMinutes: 15,
      lateToleranceMinutes: 30,
      deviationMinutes: 0,
      classification: 'ON_TIME',
      routeEstimateSource: 'cached_road',
    };
    const legs: JourneyLeg[] = [
      { ...baseLeg, id: 'l1', actualDurationMinutes: 50 },
      { ...baseLeg, id: 'l2', actualDurationMinutes: 70 },
      { ...baseLeg, id: 'l3', actualDurationMinutes: -10 },
      { ...baseLeg, id: 'l4', actualDurationMinutes: 99999 },
      { ...baseLeg, id: 'l5', actualDurationMinutes: null },
    ];
    const stats = computeAverageDurationByPair(legs);
    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({ count: 2, avgMinutes: 60, minMinutes: 50, maxMinutes: 70 });
  });
});
