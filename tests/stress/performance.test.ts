import { describe, expect, it } from 'vitest';
import { computeOperationalInsights } from '../../src/lib/anomalyAnalytics';
import { computeDistrictGeoAnalytics } from '../../src/lib/gisAnalytics';
import { detectDuplicateInspections } from '../../src/lib/duplicateDetection';
import { getVehicleJourneyIntelligence } from '../../src/lib/journeyEngine';
import { buildCsvContent } from '../../src/components/command/commandUtils';
import {
  DEFAULT_ROLE_REQUIREMENTS,
  DEFAULT_SHIFT_DEFINITIONS,
  getRosterDates,
  validateRosterForPublication,
} from '../../src/lib/rosterEngine';
import { ALL_STAFF_ROLES, type CheckPost, type Incident, type Inspection, type PersonnelRecord, type RosterShiftAssignment, type WeeklyRoster } from '../../src/types';

function makePosts(): CheckPost[] {
  return Array.from({ length: 12 }, (_, i) => ({
    id: `cp-${i + 1}`,
    name: `Post ${i + 1}`,
    policeStation: `PS ${Math.floor(i / 2) + 1}`,
    taluk: ['Shivamogga', 'Bhadravati', 'Sagar', 'Shikaripura', 'Soraba', 'Thirthahalli', 'Hosanagara'][i % 7],
    category: 'highway',
    lat: 13.9 + i * 0.03,
    lng: 75.1 + i * 0.04,
    officerIds: [`u-${i}`],
    status: 'active',
  }));
}

function generateDataset(count: number): { inspections: Inspection[]; incidents: Incident[] } {
  const now = new Date('2026-12-29T12:00:00.000Z').getTime();
  const inspections: Inspection[] = new Array(count);
  const incidents: Incident[] = [];
  for (let i = 0; i < count; i++) {
    const dayAgo = i % 28;
    const isSuspected = i % 25 === 0;
    const ins: Inspection = {
      id: `ins-${i}`,
      refNo: `SHV-2026-${String(i + 1).padStart(5, '0')}`,
      vehicleNo: `KA-14-AA-${String(i % 10000).padStart(4, '0')}`,
      vehicleType: i % 3 === 0 ? 'Truck' : i % 2 === 0 ? 'Car' : 'Two-Wheeler',
      driver: { name: `Driver ${i % 500}` },
      passengers: [],
      purpose: 'Commercial',
      destination: 'Sagar',
      cashAmount: i % 5 === 0 ? null : i % 4 === 0 ? 15000 : 0,
      cashCheckStatus: i % 5 === 0 ? 'not_checked' : i % 4 === 0 ? 'cash_found' : 'checked_none',
      goods: 'General goods',
      checkPostId: `cp-${(i % 12) + 1}`,
      officerId: `u-${i % 12}`,
      createdAt: new Date(now - dayAgo * 86_400_000 - (i % 600) * 60_000).toISOString(),
      result: isSuspected ? 'suspected' : 'cleared',
      issues: isSuspected ? ['cash'] : undefined,
      photoIds: [],
      evidenceIds: [],
      remarks: `Synthetic stress record #${i}`,
    };
    inspections[i] = ins;
    if (isSuspected) {
      incidents.push({
        id: `inc-${i}`,
        inspectionId: ins.id,
        checkPostId: ins.checkPostId,
        category: 'cash',
        description: `Synthetic incident #${i}`,
        evidence: [],
        status: i % 50 === 0 ? 'closed' : 'reported',
        createdAt: ins.createdAt,
        timeline: [],
      });
    }
  }
  return { inspections, incidents };
}

describe('Stress & performance benchmarks (100 / 1,000 / 10,000 / 50,000 inspections)', () => {
  const posts = makePosts();
  const now = new Date('2026-12-29T12:00:00.000Z').getTime();

  for (const size of [100, 1_000, 10_000, 50_000]) {
    it(`processes ${size.toLocaleString()} inspections across analytics, GIS, duplicate detection, and journey lookup`, () => {
      const memBefore = process.memoryUsage().heapUsed;
      const tGenStart = performance.now();
      const { inspections, incidents } = generateDataset(size);
      const tGen = performance.now() - tGenStart;

      const tInsStart = performance.now();
      const insights = computeOperationalInsights({
        checkPosts: posts,
        inspections,
        incidents,
        filter: { periodDays: 7, nowMs: now },
      });
      const tIns = performance.now() - tInsStart;

      const tGisStart = performance.now();
      const geo = computeDistrictGeoAnalytics({
        checkPosts: posts,
        inspections,
        incidents,
        journeys: [],
        journeyEvents: [],
        journeyAlerts: [],
        travelTimeAnomalies: [],
        filter: { nowMs: now },
      });
      const tGis = performance.now() - tGisStart;

      const tDupStart = performance.now();
      detectDuplicateInspections({
        inspections,
        vehicleNo: 'KA-14-AA-0042',
        checkPostId: 'cp-1',
        nowMs: now,
        windowMinutes: 30,
      });
      const tDup = performance.now() - tDupStart;

      const tJrnStart = performance.now();
      getVehicleJourneyIntelligence('KA-14-AA-0042', inspections, incidents, [], [], [], posts, 30, now);
      const tJrn = performance.now() - tJrnStart;

      const tCsvStart = performance.now();
      const csvSample = buildCsvContent(
        ['Ref', 'Vehicle', 'Cash', 'Remarks'],
        inspections.slice(0, Math.min(size, 10_000)).map((x) => [x.refNo, x.vehicleNo, x.cashAmount ?? '', x.remarks])
      );
      const tCsv = performance.now() - tCsvStart;

      const memAfter = process.memoryUsage().heapUsed;
      const deltaMb = (memAfter - memBefore) / (1024 * 1024);

      console.info(
        `[STRESS ${size}] gen=${tGen.toFixed(1)}ms | insights=${tIns.toFixed(1)}ms (${insights.insights.length} flags) | gis=${tGis.toFixed(1)}ms | dup=${tDup.toFixed(1)}ms | journey=${tJrn.toFixed(1)}ms | csv=${tCsv.toFixed(1)}ms (${(csvSample.length / 1024).toFixed(0)}KB) | heapDelta=${deltaMb.toFixed(1)}MB`
      );

      expect(geo.totals.inspectionsTotal).toBe(size);
      expect(insights.currentInspections + insights.baselineInspections).toBeGreaterThan(0);
      // Sanity responsiveness bounds (generous for CI CPU variance)
      if (size <= 10_000) {
        expect(tGis).toBeLessThan(2000);
        expect(tDup).toBeLessThan(500);
      }
      if (size === 50_000) {
        expect(tGis).toBeLessThan(8000);
        expect(tIns).toBeLessThan(15000);
      }
    });
  }

  it('validates 5MB localStorage JSON quota boundary at scale', () => {
    const { inspections } = generateDataset(10_000);
    const jsonBytes = new TextEncoder().encode(JSON.stringify(inspections)).byteLength;
    const jsonMb = jsonBytes / (1024 * 1024);
    console.info(`[STORAGE] 10,000 inspections serialized JSON = ${jsonMb.toFixed(2)} MB (typical browser localStorage cap ~5 MB)`);
    expect(jsonMb).toBeGreaterThan(3); // Documents real DEMO-mode localStorage limit!
  });

  it('validates large multi-week roster (12 posts × 126 slots = 1,512 assignments) cleanly', () => {
    const pool: PersonnelRecord[] = [];
    const assignments: RosterShiftAssignment[] = [];
    const start = performance.now();
    for (let pIdx = 0; pIdx < 12; pIdx++) {
      const post = posts[pIdx];
      const roster: WeeklyRoster = {
        id: `rst-${pIdx}`,
        checkPostId: post.id,
        policeStation: post.policeStation,
        weekStartDate: '2026-12-29',
        weekEndDate: '2027-01-04',
        status: 'draft',
        createdBy: 'admin',
        createdAt: '',
      };
      for (let s = 0; s < 3; s++) {
        for (const role of ALL_STAFF_ROLES) {
          pool.push({
            id: `p-${pIdx}-${s}-${role}`,
            name: `Staff ${pIdx}-${s}-${role}`,
            badgeNo: `B-${pIdx}-${s}-${role}`,
            department: role === 'revenue_rep' ? 'revenue' : role === 'excise_rep' ? 'excise' : 'police',
            roleCode: role,
            designation: role,
            assignedStation: post.policeStation,
            availability: 'available',
            active: true,
          });
        }
      }
      for (const date of getRosterDates('2026-12-29')) {
        DEFAULT_SHIFT_DEFINITIONS.forEach((shift, sIdx) => {
          for (const role of ALL_STAFF_ROLES) {
            assignments.push({
              id: `ra-${pIdx}-${date}-${shift.id}-${role}`,
              rosterId: roster.id,
              checkPostId: post.id,
              policeStation: post.policeStation,
              date,
              shiftId: shift.id,
              roleCode: role,
              personnelId: `p-${pIdx}-${sIdx}-${role}`,
              source: 'weekly_roster',
              status: 'assigned',
              assignedBy: 'admin',
              assignedAt: '',
            });
          }
        });
      }
    }
    const r0 = validateRosterForPublication({
      roster: { id: 'rst-0', checkPostId: 'cp-1', policeStation: 'PS 1', weekStartDate: '2026-12-29', weekEndDate: '2027-01-04', status: 'draft', createdBy: 'admin', createdAt: '' },
      allAssignments: assignments,
      personnel: pool,
      checkPosts: posts,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      districtDefaults: DEFAULT_ROLE_REQUIREMENTS,
    });
    const elapsed = performance.now() - start;
    console.info(`[ROSTER STRESS] 1,512 assignments validated in ${elapsed.toFixed(1)}ms (conflicts=${r0.conflicts.length}, filled=${r0.filledSlotCount}/${r0.requiredSlotCount})`);
    expect(r0.conflicts).toHaveLength(0);
    expect(r0.filledSlotCount).toBe(126);
    expect(elapsed).toBeLessThan(3000);
  });
});
