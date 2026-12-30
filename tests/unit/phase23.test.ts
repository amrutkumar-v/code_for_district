import { describe, expect, it } from 'vitest';
import { istDate, istHour } from '../../src/lib/ist';
import { computeWorkload, type WorkloadInput } from '../../src/lib/workload';
import { computeBriefing } from '../../src/lib/briefing';
import { buildReplay } from '../../src/lib/replay';
import { DEFAULT_ROLE_REQUIREMENTS, DEFAULT_SHIFT_DEFINITIONS } from '../../src/lib/rosterEngine';
import type { CheckPost, Inspection, JourneyEvent, VehicleJourney } from '../../src/types';

const post = { id: 'cp', name: 'Post', status: 'active', officerIds: [], requiredPersonnelStrength: 2, policeStation: 'PS', taluk: 'Sagar' } as unknown as CheckPost;
const inspection = (id: string, createdAt: string, extra: Partial<Inspection> = {}) =>
  ({ id, refNo: id, checkPostId: 'cp', vehicleNo: 'KA14', createdAt, cashAmount: null, goods: '', ...extra }) as Inspection;
const input: WorkloadInput = {
  checkPosts: [post],
  // 18:45 UTC on the 1st is 00:15 IST on the 2nd.
  inspections: [inspection('a', '2026-03-01T18:45:00Z', { quickFindings: ['cash'] }), inspection('b', '2026-03-02T05:00:00Z', { cashAmount: 500 })],
  incidents: [], officerAssignments: [], reinforcementRequests: [], weeklyRosters: [], rosterAssignments: [],
  shiftDefinitions: DEFAULT_SHIFT_DEFINITIONS, roleRequirements: DEFAULT_ROLE_REQUIREMENTS,
  coordMessages: [
    { id: 'm', checkPostId: 'cp', createdAt: '2026-03-02T05:00:00Z', congestionLevel: 'heavy' } as WorkloadInput['coordMessages'][number],
  ],
};
const filter = { from: '2026-03-02', to: '2026-03-02', shiftId: 'all', station: 'all', taluk: 'all' };
const now = new Date('2026-03-02T06:00:00Z');

describe('Phase 23 calculations', () => {
  it('uses IST days and hours', () => {
    expect(istDate('2026-03-01T18:45:00Z')).toBe('2026-03-02');
    expect(istHour('2026-03-01T18:45:00Z')).toBe(0);
  });

  it('counts workload by IST hour, shift, staffing and fresh congestion reports', () => {
    const [row] = computeWorkload(input, filter, now);
    expect(row.total).toBe(2);
    expect(row.byHour[0]).toBe(1);
    expect(row.byHour[10]).toBe(1);
    expect(row.staffing).toMatchObject({ basis: 'assignments', required: 2, available: 0, shortage: 2 });
    expect(row.congestion?.level).toBe('heavy');
    expect(row.overloaded).toBe(true);
    expect(computeWorkload(input, { ...filter, shiftId: 'shift-c' }, now)[0].total).toBe(1);
    expect(computeWorkload(input, { ...filter, taluk: 'Sorab' }, now)).toHaveLength(0);
    expect(computeWorkload(input, filter, new Date('2026-03-02T09:00:00Z'))[0].congestion).toBeNull();
  });

  it('never counts an unrecorded cash amount as zero rupees of evidence', () => {
    const b = computeBriefing(
      { ...input, seizureItems: [], journeys: [], journeyAlerts: [], travelTimeAnomalies: [], workload: computeWorkload(input, filter, now) },
      '2026-03-02', '2026-03-02', now
    );
    expect(b.cashObservations).toHaveLength(2);
    expect(b.cashKnownTotal).toBe(500);
    expect(b.cashUnknownCount).toBe(1);
    expect([b.previousFrom, b.previousTo]).toEqual(['2026-03-01', '2026-03-01']);
    expect(b.actions.map((a) => a.code)).toEqual(['staffing']);
  });

  it('replays only observed visits, and keeps the declared sequence separate', () => {
    const journey = { id: 'j', originCheckpostId: 'x', expectedNextCheckpostId: 'y' } as VehicleJourney;
    const event = (eventType: string, checkpostId: string, at: string, inspectionId: string | null) =>
      ({ id: at + eventType, journeyId: 'j', eventType, checkpostId, observedAt: at, createdAt: at, inspectionId }) as JourneyEvent;
    const replay = buildReplay(journey, [
      event('CHECKPOINT_ARRIVED', 'z', '2026-03-02T02:00:00Z', 'i2'),
      event('JOURNEY_STARTED', 'x', '2026-03-02T01:00:00Z', 'i1'),
      event('ROUTE_DISCREPANCY', 'z', '2026-03-02T02:00:01Z', 'i2'),
      event('ALERT_REVIEWED', 'q', '2026-03-02T03:00:00Z', null),
    ], []);
    expect(replay.visits.map((v) => v.checkpostId)).toEqual(['x', 'z']);
    expect(replay.expected).toEqual(['x', 'y']);
    expect(replay.timeline).toHaveLength(4);
  });

  it('keeps an off-route sighting recorded without an inspection', () => {
    const journey = { id: 'j', originCheckpostId: 'x', expectedNextCheckpostId: 'y' } as VehicleJourney;
    const event = (eventType: string, checkpostId: string, at: string) =>
      ({ id: at + eventType, journeyId: 'j', eventType, checkpostId, observedAt: at, createdAt: at, inspectionId: null }) as JourneyEvent;
    const replay = buildReplay(journey, [
      event('JOURNEY_STARTED', 'x', '2026-03-02T01:00:00Z'),
      event('ROUTE_DISCREPANCY', 'z', '2026-03-02T02:00:00Z'),
      event('DISCREPANCY_ACKNOWLEDGED', 'z', '2026-03-02T02:00:00Z'),
    ], []);
    expect(replay.visits.map((v) => v.checkpostId)).toEqual(['x', 'z']);
  });
});
