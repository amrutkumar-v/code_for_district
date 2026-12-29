import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROLE_REQUIREMENTS,
  DEFAULT_SHIFT_DEFINITIONS,
  getRequiredRoleCounts,
  getRosterDates,
  getShiftWindow,
  resolveCurrentAndUpcomingShift,
  shiftWindowsOverlap,
  totalRequiredPerShift,
  validateRosterForPublication,
  validateSingleShiftAssignment,
} from '../../src/lib/rosterEngine';
import {
  addDaysToIsoDate,
  computeStaffingSummary,
  computeWeeklyEndDate,
  dateRangesOverlap,
  daysBetweenIsoDates,
  findConflictingAssignments,
  getEffectiveAssignmentStatus,
  isAssignmentExpiredNeedsRenewal,
  isAssignmentExpiringSoon,
} from '../../src/lib/deploymentEngine';
import {
  ALL_STAFF_ROLES,
  type CheckPost,
  type OfficerAssignment,
  type PersonnelRecord,
  type ReinforcementRequest,
  type RosterShiftAssignment,
  type WeeklyRoster,
} from '../../src/types';

const POSTS: CheckPost[] = [
  {
    id: 'cp-1',
    name: 'Ayanur Check Post',
    policeStation: 'Ayanur PS',
    category: 'inter_taluk',
    lat: 13.99,
    lng: 75.44,
    officerIds: ['u1'],
    status: 'active',
    deploymentType: 'permanent',
    operationalStartDate: '2026-12-01',
    operationalEndDate: '2027-01-31',
    requiredPersonnelStrength: 6,
  },
  {
    id: 'cp-2',
    name: 'Temp Nakabandi',
    policeStation: 'Sagar Town PS',
    category: 'highway',
    lat: 14.16,
    lng: 75.03,
    officerIds: [],
    status: 'active',
    deploymentType: 'temporary',
    operationalStartDate: '2026-12-28',
    operationalEndDate: '2026-12-30',
    requiredPersonnelStrength: 4,
  },
];

function makePersonnel(id: string, roleCode: PersonnelRecord['roleCode'], overrides: Partial<PersonnelRecord> = {}): PersonnelRecord {
  const dept: PersonnelRecord['department'] =
    roleCode === 'revenue_rep'
      ? 'revenue'
      : roleCode === 'excise_rep'
        ? 'excise'
        : roleCode === 'home_guard'
          ? 'home_guard'
          : 'police';
  return {
    id,
    name: `Staff ${id}`,
    badgeNo: `BG-${id}`,
    department: dept,
    roleCode,
    designation: roleCode,
    assignedStation: 'Ayanur PS',
    availability: 'available',
    active: true,
    ...overrides,
  };
}

describe('rosterEngine shifts & overnight calculations', () => {
  it('computes 3 daily shifts covering 24h including overnight crossing midnight', () => {
    const a = getShiftWindow('2026-12-29', DEFAULT_SHIFT_DEFINITIONS[0]);
    const b = getShiftWindow('2026-12-29', DEFAULT_SHIFT_DEFINITIONS[1]);
    const c = getShiftWindow('2026-12-29', DEFAULT_SHIFT_DEFINITIONS[2]);
    expect(a.crossesMidnight).toBe(false);
    expect(a.startLabel).toBe('06:00');
    expect(a.endLabel).toBe('14:00');
    expect(b.crossesMidnight).toBe(false);
    expect(c.crossesMidnight).toBe(true);
    expect(c.endLabel).toBe('06:00 (+1d)');
    expect(c.endMs - c.startMs).toBe(8 * 3600_000);
    expect(a.endMs).toBe(b.startMs);
    expect(b.endMs).toBe(c.startMs);
  });

  it('detects overlap between Day 1 overnight shift and Day 2 early shift if shifted', () => {
    const customShift = { ...DEFAULT_SHIFT_DEFINITIONS[0], startTime: '05:00' };
    expect(shiftWindowsOverlap('2026-12-29', DEFAULT_SHIFT_DEFINITIONS[2], '2026-12-30', customShift)).toBe(true);
    expect(shiftWindowsOverlap('2026-12-29', DEFAULT_SHIFT_DEFINITIONS[2], '2026-12-30', DEFAULT_SHIFT_DEFINITIONS[0])).toBe(false);
  });

  it('resolves 02:30 AM inside yesterday night shift', () => {
    const dt = new Date(2026, 11, 30, 2, 30, 0);
    const { current, upcoming } = resolveCurrentAndUpcomingShift(dt, DEFAULT_SHIFT_DEFINITIONS);
    expect(current?.date).toBe('2026-12-29');
    expect(current?.shift.id).toBe('shift-c');
    expect(upcoming?.date).toBe('2026-12-30');
    expect(upcoming?.shift.id).toBe('shift-a');
  });

  it('resolves exact boundary 06:00 to morning shift', () => {
    const dt = new Date(2026, 11, 30, 6, 0, 0);
    const { current, upcoming } = resolveCurrentAndUpcomingShift(dt, DEFAULT_SHIFT_DEFINITIONS);
    expect(current?.shift.id).toBe('shift-a');
    expect(upcoming?.shift.id).toBe('shift-b');
  });

  it('returns 7 roster dates across month/year rollover', () => {
    expect(getRosterDates('2026-12-29')).toEqual([
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
      '2027-01-04',
    ]);
  });

  it('calculates per-shift required counts with post overrides', () => {
    const base = getRequiredRoleCounts(POSTS[0], DEFAULT_ROLE_REQUIREMENTS);
    expect(totalRequiredPerShift(base)).toBe(6);
    const customPost = { ...POSTS[0], requiredRolesByShift: { constable: 3, home_guard: 0 } };
    expect(totalRequiredPerShift(getRequiredRoleCounts(customPost, DEFAULT_ROLE_REQUIREMENTS))).toBe(7);
  });
});

describe('rosterEngine validation (all 7 conflict checks)', () => {
  const staff = ALL_STAFF_ROLES.map((role, i) => makePersonnel(`p-${i}`, role));
  const inactive = makePersonnel('p-off', 'constable', { active: false });
  const onLeave = makePersonnel('p-leave', 'constable', { availability: 'on_leave' });

  it('rejects inactive and unavailable personnel', () => {
    expect(
      validateSingleShiftAssignment({
        candidate: { checkPostId: 'cp-1', policeStation: 'Ayanur PS', date: '2026-12-29', shiftId: 'shift-a', roleCode: 'constable', personnelId: 'p-off' },
        personnel: [inactive],
        checkPosts: POSTS,
        shifts: DEFAULT_SHIFT_DEFINITIONS,
        existingAssignments: [],
      })[0]?.code
    ).toBe('inactive_or_unavailable');

    expect(
      validateSingleShiftAssignment({
        candidate: { checkPostId: 'cp-1', policeStation: 'Ayanur PS', date: '2026-12-29', shiftId: 'shift-a', roleCode: 'constable', personnelId: 'p-leave' },
        personnel: [onLeave],
        checkPosts: POSTS,
        shifts: DEFAULT_SHIFT_DEFINITIONS,
        existingAssignments: [],
      })[0]?.code
    ).toBe('inactive_or_unavailable');
  });

  it('rejects outside station jurisdiction', () => {
    const issues = validateSingleShiftAssignment({
      candidate: { checkPostId: 'cp-1', policeStation: 'Ayanur PS', date: '2026-12-29', shiftId: 'shift-a', roleCode: 'asi', personnelId: 'p-0' },
      personnel: staff,
      checkPosts: POSTS,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      existingAssignments: [],
      authorizedStations: ['Sagar Town PS'],
    });
    expect(issues.some((i) => i.code === 'outside_station_jurisdiction')).toBe(true);
  });

  it('rejects dates before/after temporary checkpost operational window', () => {
    const before = validateSingleShiftAssignment({
      candidate: { checkPostId: 'cp-2', policeStation: 'Sagar Town PS', date: '2026-12-27', shiftId: 'shift-a', roleCode: 'asi', personnelId: 'p-0' },
      personnel: staff,
      checkPosts: POSTS,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      existingAssignments: [],
    });
    const after = validateSingleShiftAssignment({
      candidate: { checkPostId: 'cp-2', policeStation: 'Sagar Town PS', date: '2026-12-31', shiftId: 'shift-a', roleCode: 'asi', personnelId: 'p-0' },
      personnel: staff,
      checkPosts: POSTS,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      existingAssignments: [],
    });
    expect(before.some((i) => i.code === 'outside_checkpost_dates')).toBe(true);
    expect(after.some((i) => i.code === 'outside_checkpost_dates')).toBe(true);
  });

  it('detects overlapping_shift and simultaneous_multi_post conflicts', () => {
    const existing: RosterShiftAssignment[] = [
      { id: 'ra-1', rosterId: 'r-1', checkPostId: 'cp-1', policeStation: 'Ayanur PS', date: '2026-12-29', shiftId: 'shift-a', roleCode: 'asi', personnelId: 'p-0', source: 'weekly_roster', status: 'assigned', assignedBy: 'u1', assignedAt: '' },
    ];
    const samePost = validateSingleShiftAssignment({
      candidate: { checkPostId: 'cp-1', policeStation: 'Ayanur PS', date: '2026-12-29', shiftId: 'shift-a', roleCode: 'asi', personnelId: 'p-0' },
      personnel: staff,
      checkPosts: POSTS,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      existingAssignments: existing,
    });
    const multiPost = validateSingleShiftAssignment({
      candidate: { checkPostId: 'cp-2', policeStation: 'Sagar Town PS', date: '2026-12-29', shiftId: 'shift-a', roleCode: 'asi', personnelId: 'p-0' },
      personnel: staff,
      checkPosts: POSTS,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      existingAssignments: existing,
    });
    expect(samePost.some((i) => i.code === 'overlapping_shift')).toBe(true);
    expect(multiPost.some((i) => i.code === 'simultaneous_multi_post')).toBe(true);
  });

  it('ignores superseded historical assignments', () => {
    const existing: RosterShiftAssignment[] = [
      { id: 'ra-1', rosterId: 'r-1', checkPostId: 'cp-1', policeStation: 'Ayanur PS', date: '2026-12-29', shiftId: 'shift-a', roleCode: 'asi', personnelId: 'p-0', source: 'weekly_roster', status: 'superseded', assignedBy: 'u1', assignedAt: '' },
    ];
    const issues = validateSingleShiftAssignment({
      candidate: { checkPostId: 'cp-1', policeStation: 'Ayanur PS', date: '2026-12-29', shiftId: 'shift-a', roleCode: 'asi', personnelId: 'p-0' },
      personnel: staff,
      checkPosts: POSTS,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      existingAssignments: existing,
    });
    expect(issues).toHaveLength(0);
  });

  it('validates complete 126-slot (7d × 3 shifts × 6 roles) roster cleanly', () => {
    const roster: WeeklyRoster = {
      id: 'rst-1',
      checkPostId: 'cp-1',
      policeStation: 'Ayanur PS',
      weekStartDate: '2026-12-29',
      weekEndDate: '2027-01-04',
      status: 'draft',
      createdBy: 'u1',
      createdAt: '',
    };
    const pool = ALL_STAFF_ROLES.flatMap((role) => [
      makePersonnel(`${role}-0`, role),
      makePersonnel(`${role}-1`, role),
      makePersonnel(`${role}-2`, role),
    ]);
    const assignments: RosterShiftAssignment[] = [];
    getRosterDates(roster.weekStartDate).forEach((date) => {
      DEFAULT_SHIFT_DEFINITIONS.forEach((shift, sIdx) => {
        ALL_STAFF_ROLES.forEach((role) => {
          assignments.push({
            id: `${date}-${shift.id}-${role}`,
            rosterId: roster.id,
            checkPostId: roster.checkPostId,
            policeStation: roster.policeStation,
            date,
            shiftId: shift.id,
            roleCode: role,
            personnelId: `${role}-${sIdx}`,
            source: 'weekly_roster',
            status: 'assigned',
            assignedBy: 'u1',
            assignedAt: '',
          });
        });
      });
    });
    const report = validateRosterForPublication({
      roster,
      allAssignments: assignments,
      personnel: pool,
      checkPosts: POSTS,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      districtDefaults: DEFAULT_ROLE_REQUIREMENTS,
    });
    expect(report.requiredSlotCount).toBe(126);
    expect(report.filledSlotCount).toBe(126);
    expect(report.unfilledSlotCount).toBe(0);
    expect(report.conflicts).toHaveLength(0);
    expect(report.warnings).toHaveLength(0);
    expect(report.canPublishWithoutException).toBe(true);
  });

  it('flags unfilled positions and missing departments on empty roster', () => {
    const roster: WeeklyRoster = {
      id: 'rst-empty',
      checkPostId: 'cp-1',
      policeStation: 'Ayanur PS',
      weekStartDate: '2026-12-29',
      weekEndDate: '2027-01-04',
      status: 'draft',
      createdBy: 'u1',
      createdAt: '',
    };
    const report = validateRosterForPublication({
      roster,
      allAssignments: [],
      personnel: staff,
      checkPosts: POSTS,
      shifts: DEFAULT_SHIFT_DEFINITIONS,
      districtDefaults: DEFAULT_ROLE_REQUIREMENTS,
    });
    expect(report.requiredSlotCount).toBe(126);
    expect(report.filledSlotCount).toBe(0);
    expect(report.warnings.some((w) => w.code === 'unfilled_position')).toBe(true);
    expect(report.warnings.some((w) => w.code === 'missing_department')).toBe(true);
    expect(report.canPublishWithoutException).toBe(false);
  });
});

describe('deploymentEngine weekly cycles & staffing summaries', () => {
  it('computes inclusive 7-day end date and date math', () => {
    expect(computeWeeklyEndDate('2026-12-29')).toBe('2027-01-04');
    expect(addDaysToIsoDate('2026-12-29', -1)).toBe('2026-12-28');
    expect(daysBetweenIsoDates('2026-12-29', '2027-01-04')).toBe(6);
    expect(dateRangesOverlap('2026-12-01', '2026-12-07', '2026-12-07', '2026-12-13')).toBe(true);
    expect(dateRangesOverlap('2026-12-01', '2026-12-07', '2026-12-08', '2026-12-14')).toBe(false);
  });

  it('derives assignment statuses, expiring soon, and expired-needs-renewal accurately', () => {
    const base: OfficerAssignment = {
      id: 'a1',
      officerId: 'u1',
      checkPostId: 'cp-1',
      startDate: '2026-12-23',
      endDate: '2026-12-29',
      assignmentKind: 'weekly_cycle',
      status: 'current',
      assignedBy: 'admin',
      assignedAt: '',
    };
    expect(getEffectiveAssignmentStatus(base, '2026-12-29')).toBe('current');
    expect(isAssignmentExpiringSoon(base, '2026-12-29', 2)).toBe(true);
    expect(isAssignmentExpiredNeedsRenewal(base, '2026-12-30')).toBe(true);
    expect(getEffectiveAssignmentStatus({ ...base, startDate: '2027-01-01', endDate: '2027-01-07' }, '2026-12-29')).toBe('upcoming');
    expect(getEffectiveAssignmentStatus({ ...base, status: 'early_reassigned' }, '2026-12-29')).toBe('early_reassigned');
  });

  it('detects conflicting active assignments and ignores completed/early_reassigned', () => {
    const list: OfficerAssignment[] = [
      { id: 'a1', officerId: 'u1', checkPostId: 'cp-1', startDate: '2026-12-28', endDate: '2027-01-03', assignmentKind: 'weekly_cycle', status: 'current', assignedBy: 'a', assignedAt: '' },
      { id: 'a2', officerId: 'u1', checkPostId: 'cp-2', startDate: '2026-12-28', endDate: '2027-01-03', assignmentKind: 'weekly_cycle', status: 'early_reassigned', assignedBy: 'a', assignedAt: '' },
    ];
    expect(findConflictingAssignments(list, 'u1', '2027-01-02', '2027-01-08', { todayIso: '2026-12-29' })).toHaveLength(1);
    expect(findConflictingAssignments(list, 'u1', '2027-01-02', '2027-01-08', { excludeIds: ['a1'], todayIso: '2026-12-29' })).toHaveLength(0);
    expect(findConflictingAssignments(list, 'u1', '2027-01-04', '2027-01-10', { todayIso: '2026-12-29' })).toHaveLength(0);
  });

  it('computes district staffing summary without double-counting officers', () => {
    const assignments: OfficerAssignment[] = [
      { id: 'a1', officerId: 'u1', checkPostId: 'cp-1', startDate: '2026-12-28', endDate: '2027-01-03', assignmentKind: 'weekly_cycle', status: 'current', assignedBy: 'a', assignedAt: '' },
      { id: 'a2', officerId: 'u1', checkPostId: 'cp-1', startDate: '2026-12-29', endDate: '2026-12-30', assignmentKind: 'reinforcement_temporary', status: 'current', assignedBy: 'a', assignedAt: '' },
    ];
    const reqs: ReinforcementRequest[] = [
      { id: 'rf-1', checkPostId: 'cp-1', requestedBy: 'u1', requestedAt: '', additionalOfficersNeeded: 2, reason: 'Heavy traffic', urgency: 'high', expectedDuration: '2 days', status: 'pending', history: [] },
    ];
    const summary = computeStaffingSummary(POSTS, assignments, reqs, '2026-12-29');
    expect(summary.totalRequired).toBe(10);
    expect(summary.totalAssignedCurrent).toBe(1); // deduplicated u1
    expect(summary.totalShortfall).toBe(9);
    expect(summary.activeReinforcementCount).toBe(1);
    expect(summary.pendingReinforcementCount).toBe(1);
    expect(summary.byPost[1].isTemporaryExpiringSoon).toBe(true);
  });
});
