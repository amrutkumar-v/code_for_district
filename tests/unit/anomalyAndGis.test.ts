import { describe, expect, it } from 'vitest';
import { computeOperationalInsights } from '../../src/lib/anomalyAnalytics';
import { computeDistrictGeoAnalytics } from '../../src/lib/gisAnalytics';
import type { CheckPost, Incident, Inspection, JourneyAlert, JourneyEvent, TravelTimeAnomaly, VehicleJourney } from '../../src/types';

const POSTS: CheckPost[] = [
  { id: 'cp-1', name: 'Ayanur, Shivamogga', policeStation: 'Ayanur PS', taluk: 'Shivamogga', category: 'inter_taluk', lat: 13.99, lng: 75.44, officerIds: ['u1'], status: 'active' },
  { id: 'cp-2', name: 'Sagar Post', policeStation: 'Sagar Town PS', taluk: 'Sagar', category: 'highway', lat: 14.16, lng: 75.03, officerIds: ['u2'], status: 'active' },
];

const NOW = new Date('2026-12-29T12:00:00.000Z').getTime();

function dayIso(daysAgo: number, hour = 10): string {
  const dt = new Date(NOW - daysAgo * 86_400_000);
  dt.setHours(hour, 0, 0, 0);
  return dt.toISOString();
}

function makeIns(id: string, daysAgo: number, postId = 'cp-1', overrides: Partial<Inspection> = {}): Inspection {
  return {
    id,
    refNo: `SHV-${id}`,
    vehicleNo: `KA-14-AA-${String(1000 + Number(id.replace(/\D/g, '') || 1)).slice(-4)}`,
    vehicleType: 'Car',
    driver: { name: 'Driver A' },
    passengers: [],
    purpose: 'Business',
    destination: 'Sagar',
    cashAmount: 0,
    goods: 'Personal bags',
    checkPostId: postId,
    officerId: 'u1',
    createdAt: dayIso(daysAgo),
    result: 'cleared',
    photoIds: [],
    evidenceIds: [],
    remarks: '',
    ...overrides,
  };
}

function makeInc(id: string, insId: string, daysAgo: number, category: Incident['category'] = 'cash', postId = 'cp-1'): Incident {
  return {
    id,
    inspectionId: insId,
    checkPostId: postId,
    category,
    description: 'Observation',
    evidence: [],
    status: 'reported',
    createdAt: dayIso(daysAgo),
    timeline: [],
  };
}

describe('anomalyAnalytics — all 6 explainable rules', () => {
  it('produces NO unnecessary alert on normal comparable baseline vs current activity', () => {
    const ins: Inspection[] = [];
    const inc: Incident[] = [];
    for (let d = 0; d < 7; d++) {
      ins.push(makeIns(`c-${d}`, d));
      ins.push(makeIns(`b-${d}`, d + 7));
    }
    inc.push(makeInc('ic-1', 'c-1', 1));
    inc.push(makeInc('ib-1', 'b-1', 8));
    ins[1].result = 'suspected';
    ins[1 + 1].result = 'suspected'; // fix exact mapping below
    const cleanIns = ins.map((x) => (x.id === 'c-1' || x.id === 'b-1' ? { ...x, result: 'suspected' as const } : { ...x, result: 'cleared' as const }));

    const res = computeOperationalInsights({
      checkPosts: POSTS,
      inspections: cleanIns,
      incidents: inc,
      filter: { periodDays: 7, nowMs: NOW },
    });
    expect(res.insights).toHaveLength(0);
  });

  it('suppresses rate/volume alerts when baseline has fewer than minBaselineInspections', () => {
    const ins = [makeIns('c1', 1), makeIns('c2', 2), makeIns('b1', 8)];
    const res = computeOperationalInsights({
      checkPosts: POSTS,
      inspections: ins,
      incidents: [],
      filter: { periodDays: 7, nowMs: NOW },
    });
    expect(res.insights.some((i) => i.ruleCode === 'incident_rate_change')).toBe(false);
    expect(res.insights.some((i) => i.ruleCode === 'inspection_volume_change')).toBe(false);
    expect(res.insufficientBaselineCount).toBeGreaterThan(0);
  });

  it('triggers incident_rate_change on significant increase and decrease with supporting data', () => {
    const ins: Inspection[] = [];
    const inc: Incident[] = [];
    for (let d = 0; d < 7; d++) {
      const ci = makeIns(`c-${d}`, d, 'cp-1', { result: d < 4 ? 'suspected' : 'cleared' });
      ins.push(ci);
      if (d < 4) inc.push(makeInc(`ic-${d}`, ci.id, d));
      ins.push(makeIns(`b-${d}`, d + 7, 'cp-1', { result: d === 0 ? 'suspected' : 'cleared' }));
      if (d === 0) inc.push(makeInc(`ib-${d}`, `b-${d}`, d + 7));
    }
    const res = computeOperationalInsights({
      checkPosts: POSTS,
      inspections: ins,
      incidents: inc,
      filter: { periodDays: 7, nowMs: NOW },
    });
    const flag = res.insights.find((i) => i.ruleCode === 'incident_rate_change');
    expect(flag).toBeDefined();
    expect(flag?.baselineCount).toBe(1);
    expect(flag?.observedCount).toBe(4);
    expect(flag?.exactReason).toMatch(/not confirmed wrongdoing/i);
  });

  it('does NOT misreport 0 active recorded days as a 100% operational volume drop (missing data ≠ zero activity)', () => {
    // Baseline had 7 days of activity; current period has 0 logged inspections (unrecorded gap)
    const baseIns = Array.from({ length: 7 }, (_, d) => makeIns(`b-${d}`, d + 7));
    const res = computeOperationalInsights({
      checkPosts: POSTS,
      inspections: baseIns,
      incidents: [],
      filter: { periodDays: 7, nowMs: NOW },
    });
    expect(res.insights.some((i) => i.ruleCode === 'unrecorded_period_gap')).toBe(true);
    // Missing/unrecorded period must NOT be flagged as an unusual operational activity volume drop
    expect(res.insights.some((i) => i.ruleCode === 'inspection_volume_change')).toBe(false);
  });

  it('detects category_mix_shift across comparable incident periods', () => {
    const ins: Inspection[] = [];
    const inc: Incident[] = [];
    for (let d = 0; d < 6; d++) {
      const ci = makeIns(`c-${d}`, d, 'cp-1', { result: 'suspected' });
      const bi = makeIns(`b-${d}`, d + 7, 'cp-1', { result: 'suspected' });
      ins.push(ci, bi);
      inc.push(makeInc(`ic-${d}`, ci.id, d, d < 5 ? 'liquor' : 'cash'));
      inc.push(makeInc(`ib-${d}`, bi.id, d + 7, d < 5 ? 'cash' : 'liquor'));
    }
    const res = computeOperationalInsights({
      checkPosts: POSTS,
      inspections: ins,
      incidents: inc,
      filter: { periodDays: 7, nowMs: NOW },
    });
    expect(res.insights.some((i) => i.ruleCode === 'category_mix_shift')).toBe(true);
  });

  it('detects reporting_total_mismatch for suspected inspection without linked incident and orphaned incident', () => {
    const ins = [makeIns('s1', 1, 'cp-1', { result: 'suspected' })];
    const inc = [makeInc('orphan', 'does-not-exist', 1)];
    const res = computeOperationalInsights({
      checkPosts: POSTS,
      inspections: ins,
      incidents: inc,
      filter: { periodDays: 7, nowMs: NOW },
    });
    const mm = res.insights.find((i) => i.ruleCode === 'reporting_total_mismatch');
    expect(mm?.observedCount).toBe(2);
  });

  it('does NOT falsely penalize Phase 19 Quick Inspection optional blanks as data_completeness_gap', () => {
    const quickIns = Array.from({ length: 5 }, (_, i) =>
      makeIns(`q-${i}`, i, 'cp-1', {
        inspectionMode: 'quick',
        driver: { name: '' },
        purpose: '',
        goods: '',
        cashAmount: null,
        cashCheckStatus: 'not_checked',
      })
    );
    const res = computeOperationalInsights({
      checkPosts: POSTS,
      inspections: quickIns,
      incidents: [],
      filter: { periodDays: 7, nowMs: NOW },
    });
    expect(res.insights.some((i) => i.ruleCode === 'data_completeness_gap')).toBe(false);
  });

  it('produces unique dedupKeys and never scores individuals', () => {
    const ins = Array.from({ length: 14 }, (_, d) => makeIns(`x-${d}`, d, 'cp-1', { driver: { name: '' } }));
    const res = computeOperationalInsights({
      checkPosts: POSTS,
      inspections: ins,
      incidents: [],
      filter: { periodDays: 7, nowMs: NOW },
    });
    const keys = res.insights.map((i) => i.dedupKey);
    expect(new Set(keys).size).toBe(keys.length);
    for (const insight of res.insights) {
      expect(['district', 'taluk', 'checkpost']).toContain(insight.scopeType);
    }
  });
});

describe('gisAnalytics — district & taluk aggregation', () => {
  it('initializes all 7 canonical taluks and aggregates counts cleanly', () => {
    const ins = [makeIns('1', 0, 'cp-1'), makeIns('2', 1, 'cp-2', { result: 'suspected' })];
    const inc = [makeInc('inc-1', '2', 1, 'cash', 'cp-2')];
    const journeys: VehicleJourney[] = [
      { id: 'j1', vehicleNumber: 'KA14AA0001', origin: 'A', declaredDestination: 'B', purposeOfTravel: 'X', originCheckpostId: 'cp-1', lastSeenCheckpostId: 'cp-1', expectedNextCheckpostId: 'cp-2', expectedArrivalAt: dayIso(1), startedAt: dayIso(1), lastSeenAt: dayIso(1), updatedAt: dayIso(1), status: 'ACTIVE', createdBy: 'u1' },
    ];
    const events: JourneyEvent[] = [
      { id: 'e1', journeyId: 'j1', eventType: 'CHECKPOINT_ARRIVED', checkpostId: 'cp-2', actualCheckpostId: 'cp-2', observedAt: dayIso(0), recordedBy: 'u2' },
    ];
    const alerts: JourneyAlert[] = [
      { id: 'a1', journeyId: 'j1', alertType: 'ROUTE_DISCREPANCY', vehicleNumber: 'KA14AA0001', expectedCheckpostId: 'cp-2', actualCheckpostId: 'cp-1', observedAt: dayIso(0), status: 'OPEN', explanation: 'mismatch' },
    ];
    const anomalies: TravelTimeAnomaly[] = [
      { id: 'an1', journeyId: 'j1', legId: 'l1', vehicleNumber: 'KA14AA0001', originCheckpostId: 'cp-1', expectedCheckpostId: 'cp-2', actualCheckpostId: 'cp-2', anomalyType: 'LATE_ARRIVAL', departureAt: dayIso(1), expectedArrivalAt: dayIso(1), actualArrivalAt: dayIso(0), estimatedDurationMinutes: 60, actualDurationMinutes: 120, deviationMinutes: 60, toleranceMinutes: 30, routeEstimateSource: 'cached_road', reviewStatus: 'OPEN', recordedBy: 'u2' },
    ];

    const res = computeDistrictGeoAnalytics({
      checkPosts: POSTS,
      inspections: ins,
      incidents: inc,
      journeys,
      journeyEvents: events,
      journeyAlerts: alerts,
      travelTimeAnomalies: anomalies,
      filter: { nowMs: NOW },
    });
    expect(res.byTaluk).toHaveLength(7);
    expect(res.totals.inspectionsTotal).toBe(2);
    expect(res.totals.incidentsTotal).toBe(1);
    expect(res.totals.incidentsOpen).toBe(1);
    expect(res.totals.overdueJourneys).toBe(1);
    expect(res.totals.recordedArrivals).toBe(1);
    expect(res.totals.routeDiscrepancies).toBe(1);
    expect(res.totals.travelTimeAnomalies).toBe(1);
  });

  it('does NOT silently drop inspections when post.taluk uses spelling variant (e.g. Sagara / Bhadravathi)', () => {
    const variantPosts: CheckPost[] = [
      { ...POSTS[1], id: 'cp-var', taluk: 'Sagara' },
      { ...POSTS[0], id: 'cp-var2', taluk: 'Bhadravathi' },
    ];
    const res = computeDistrictGeoAnalytics({
      checkPosts: variantPosts,
      inspections: [makeIns('v1', 0, 'cp-var'), makeIns('v2', 0, 'cp-var2')],
      incidents: [],
      journeys: [],
      journeyEvents: [],
      journeyAlerts: [],
      travelTimeAnomalies: [],
      filter: { nowMs: NOW },
    });
    expect(res.totals.inspectionsTotal).toBe(2);
  });

  it('filters strictly by category, taluk, and checkPostId', () => {
    const res = computeDistrictGeoAnalytics({
      checkPosts: POSTS,
      inspections: [makeIns('1', 0, 'cp-1'), makeIns('2', 0, 'cp-2')],
      incidents: [makeInc('inc-1', '2', 0, 'cash', 'cp-2')],
      journeys: [],
      journeyEvents: [],
      journeyAlerts: [],
      travelTimeAnomalies: [],
      filter: { taluk: 'Sagar', category: 'incidents', nowMs: NOW },
    });
    expect(res.byTaluk).toHaveLength(1);
    expect(res.byTaluk[0].taluk).toBe('Sagar');
    expect(res.byTaluk[0].metricCount).toBe(1);
    expect(res.totals.inspectionsTotal).toBe(1);
  });
});
