import {
  ALL_DEPARTMENTS,
  ALL_STAFF_ROLES,
  STAFF_ROLE_META,
  type CheckPost,
  type PersonnelRecord,
  type RoleRequirementsConfig,
  type RosterShiftAssignment,
  type ShiftDefinition,
  type StaffDepartment,
  type StaffRoleCode,
  type WeeklyRoster,
} from '../types';
import { addDaysToIsoDate, getLocalTodayIso } from './deploymentEngine';

export const DEFAULT_SHIFT_DEFINITIONS: ShiftDefinition[] = [
  { id: 'shift-a', code: 'morning', name: 'Shift A (Morning)', startTime: '06:00', durationHours: 8 },
  { id: 'shift-b', code: 'afternoon', name: 'Shift B (Afternoon)', startTime: '14:00', durationHours: 8 },
  { id: 'shift-c', code: 'night', name: 'Shift C (Night)', startTime: '22:00', durationHours: 8 },
];

export const DEFAULT_ROLE_REQUIREMENTS: RoleRequirementsConfig = {
  counts: {
    asi: 1,
    head_constable: 1,
    constable: 1,
    home_guard: 1,
    revenue_rep: 1,
    excise_rep: 1,
  },
};

export interface ShiftWindow {
  startMs: number;
  endMs: number;
  startLabel: string;
  endLabel: string;
  crossesMidnight: boolean;
}

function parseStartTimeMinutes(hhmm: string): number {
  const [hStr, mStr] = (hhmm || '00:00').split(':');
  const h = Math.max(0, Math.min(23, Number(hStr) || 0));
  const m = Math.max(0, Math.min(59, Number(mStr) || 0));
  return h * 60 + m;
}

function formatHHMMFromMinutes(totalMin: number): string {
  const norm = ((totalMin % 1440) + 1440) % 1440;
  const h = String(Math.floor(norm / 60)).padStart(2, '0');
  const m = String(norm % 60).padStart(2, '0');
  return `${h}:${m}`;
}

/**
 * Computes exact local epoch start/end window for a shift starting on `dateIso`.
 * Correctly handles overnight shifts crossing midnight (e.g., 22:00 + 8h -> next day 06:00).
 */
export function getShiftWindow(dateIso: string, shift: ShiftDefinition): ShiftWindow {
  const [y, m, d] = dateIso.split('-').map(Number);
  const startMin = parseStartTimeMinutes(shift.startTime);
  const durationMin = Math.max(60, Math.round((shift.durationHours || 8) * 60));
  const startDt = new Date(y, (m || 1) - 1, d || 1, Math.floor(startMin / 60), startMin % 60, 0, 0);
  const startMs = startDt.getTime();
  const endMs = startMs + durationMin * 60_000;
  const endMin = startMin + durationMin;
  const crossesMidnight = endMin > 1440;
  return {
    startMs,
    endMs,
    startLabel: formatHHMMFromMinutes(startMin),
    endLabel: `${formatHHMMFromMinutes(endMin)}${crossesMidnight ? ' (+1d)' : ''}`,
    crossesMidnight,
  };
}

/** True iff two shift assignments overlap in actual epoch time (midnight-safe). */
export function shiftWindowsOverlap(
  aDate: string,
  aShift: ShiftDefinition,
  bDate: string,
  bShift: ShiftDefinition
): boolean {
  const wa = getShiftWindow(aDate, aShift);
  const wb = getShiftWindow(bDate, bShift);
  return wa.startMs < wb.endMs && wb.startMs < wa.endMs;
}

/**
 * Resolves the current active shift and next upcoming shift for `now`,
 * checking yesterday's date so overnight shifts (e.g. 02:30 inside yesterday's 22:00–06:00)
 * resolve accurately.
 */
export function resolveCurrentAndUpcomingShift(
  now: Date,
  shifts: ShiftDefinition[]
): {
  current: { date: string; shift: ShiftDefinition; window: ShiftWindow } | null;
  upcoming: { date: string; shift: ShiftDefinition; window: ShiftWindow } | null;
} {
  const todayIso = getLocalTodayIso(now);
  const candidateDates = [addDaysToIsoDate(todayIso, -1), todayIso, addDaysToIsoDate(todayIso, 1)];
  const nowMs = now.getTime();

  const windows: { date: string; shift: ShiftDefinition; window: ShiftWindow }[] = [];
  for (const date of candidateDates) {
    for (const shift of shifts) {
      windows.push({ date, shift, window: getShiftWindow(date, shift) });
    }
  }
  windows.sort((a, b) => a.window.startMs - b.window.startMs);

  const current = windows.find((w) => w.window.startMs <= nowMs && nowMs < w.window.endMs) ?? null;
  const upcoming = windows.find((w) => w.window.startMs > (current ? current.window.startMs : nowMs)) ?? null;
  return { current, upcoming };
}

export function getRosterDates(weekStartDate: string, days = 7): string[] {
  const out: string[] = [];
  for (let i = 0; i < days; i += 1) {
    out.push(addDaysToIsoDate(weekStartDate, i));
  }
  return out;
}

export function getRequiredRoleCounts(
  post: CheckPost | undefined,
  districtDefaults: RoleRequirementsConfig
): Record<StaffRoleCode, number> {
  const out: Record<StaffRoleCode, number> = { ...districtDefaults.counts };
  if (post?.requiredRolesByShift) {
    for (const role of ALL_STAFF_ROLES) {
      const override = post.requiredRolesByShift[role];
      if (typeof override === 'number' && Number.isFinite(override) && override >= 0) {
        out[role] = Math.round(override);
      }
    }
  }
  return out;
}

export function totalRequiredPerShift(counts: Record<StaffRoleCode, number>): number {
  return ALL_STAFF_ROLES.reduce((sum, r) => sum + Math.max(0, counts[r] ?? 0), 0);
}

export type RosterIssueCode =
  | 'overlapping_shift'
  | 'simultaneous_multi_post'
  | 'unfilled_position'
  | 'missing_department'
  | 'outside_station_jurisdiction'
  | 'outside_checkpost_dates'
  | 'inactive_or_unavailable';

export interface RosterValidationIssue {
  code: RosterIssueCode;
  severity: 'conflict' | 'warning';
  date?: string;
  shiftId?: string;
  personnelId?: string;
  roleCode?: StaffRoleCode;
  department?: StaffDepartment;
  message: string;
}

export interface RosterValidationReport {
  conflicts: RosterValidationIssue[];
  warnings: RosterValidationIssue[];
  unfilledSlotCount: number;
  requiredSlotCount: number;
  filledSlotCount: number;
  canPublishWithoutException: boolean;
}

/**
 * Validates a single candidate assignment against existing active assignments,
 * personnel status, station jurisdiction, and checkpost operational dates.
 */
export function validateSingleShiftAssignment(params: {
  candidate: {
    checkPostId: string;
    policeStation: string;
    date: string;
    shiftId: string;
    roleCode: StaffRoleCode;
    personnelId: string;
  };
  personnel: PersonnelRecord[];
  checkPosts: CheckPost[];
  shifts: ShiftDefinition[];
  existingAssignments: RosterShiftAssignment[];
  excludeAssignmentId?: string;
  authorizedStations?: string[] | null;
}): RosterValidationIssue[] {
  const issues: RosterValidationIssue[] = [];
  const { candidate, personnel, checkPosts, shifts, existingAssignments, excludeAssignmentId, authorizedStations } =
    params;

  const person = personnel.find((p) => p.id === candidate.personnelId);
  const post = checkPosts.find((cp) => cp.id === candidate.checkPostId);
  const shift = shifts.find((s) => s.id === candidate.shiftId);

  if (!person) {
    issues.push({
      code: 'inactive_or_unavailable',
      severity: 'conflict',
      personnelId: candidate.personnelId,
      message: 'Selected personnel record was not found.',
    });
    return issues;
  }

  if (!person.active || person.availability !== 'available') {
    issues.push({
      code: 'inactive_or_unavailable',
      severity: 'conflict',
      date: candidate.date,
      shiftId: candidate.shiftId,
      personnelId: person.id,
      message: `${person.name} is ${!person.active ? 'inactive' : person.availability.replace('_', ' ')} and cannot be assigned.`,
    });
  }

  if (authorizedStations && authorizedStations.length > 0 && !authorizedStations.includes(candidate.policeStation)) {
    issues.push({
      code: 'outside_station_jurisdiction',
      severity: 'conflict',
      date: candidate.date,
      personnelId: person.id,
      message: `Station "${candidate.policeStation}" is outside the authorized roster manager jurisdiction.`,
    });
  }

  if (post?.operationalStartDate && candidate.date < post.operationalStartDate) {
    issues.push({
      code: 'outside_checkpost_dates',
      severity: 'conflict',
      date: candidate.date,
      message: `${candidate.date} is before checkpost operational start date (${post.operationalStartDate}).`,
    });
  }
  if (post?.operationalEndDate && candidate.date > post.operationalEndDate) {
    issues.push({
      code: 'outside_checkpost_dates',
      severity: 'conflict',
      date: candidate.date,
      message: `${candidate.date} is after checkpost operational end date (${post.operationalEndDate}).`,
    });
  }

  if (shift) {
    for (const existing of existingAssignments) {
      if (existing.id === excludeAssignmentId) continue;
      if (existing.status === 'superseded') continue;
      if (existing.personnelId !== candidate.personnelId) continue;
      const otherShift = shifts.find((s) => s.id === existing.shiftId);
      if (!otherShift) continue;
      if (shiftWindowsOverlap(candidate.date, shift, existing.date, otherShift)) {
        const otherPost = checkPosts.find((cp) => cp.id === existing.checkPostId)?.name ?? existing.checkPostId;
        const multiPost = existing.checkPostId !== candidate.checkPostId;
        issues.push({
          code: multiPost ? 'simultaneous_multi_post' : 'overlapping_shift',
          severity: 'conflict',
          date: candidate.date,
          shiftId: candidate.shiftId,
          personnelId: person.id,
          message: multiPost
            ? `${person.name} is already assigned to ${otherPost} on ${existing.date} (${otherShift.name}) — simultaneous multi-checkpost conflict.`
            : `${person.name} already has an overlapping shift (${existing.date} ${otherShift.name}) including overnight hours.`,
        });
      }
    }
  }

  return issues;
}

/**
 * Full 7-day weekly roster validation report (all 7 required Phase 18 checks).
 */
export function validateRosterForPublication(params: {
  roster: WeeklyRoster;
  allAssignments: RosterShiftAssignment[];
  personnel: PersonnelRecord[];
  checkPosts: CheckPost[];
  shifts: ShiftDefinition[];
  districtDefaults: RoleRequirementsConfig;
  authorizedStations?: string[] | null;
}): RosterValidationReport {
  const { roster, allAssignments, personnel, checkPosts, shifts, districtDefaults, authorizedStations } =
    params;

  const post = checkPosts.find((cp) => cp.id === roster.checkPostId);
  const reqCounts = getRequiredRoleCounts(post, districtDefaults);
  const dates = getRosterDates(roster.weekStartDate, 7);
  const personMap = new Map(personnel.map((p) => [p.id, p]));

  const rosterAssignments = allAssignments.filter(
    (a) => a.rosterId === roster.id && a.status !== 'superseded'
  );

  const conflicts: RosterValidationIssue[] = [];
  const warnings: RosterValidationIssue[] = [];

  // Check each existing assignment in the roster
  for (const a of rosterAssignments) {
    const found = validateSingleShiftAssignment({
      candidate: a,
      personnel,
      checkPosts,
      shifts,
      existingAssignments: allAssignments,
      excludeAssignmentId: a.id,
      authorizedStations,
    });
    for (const iss of found) {
      if (iss.severity === 'conflict') conflicts.push(iss);
      else warnings.push(iss);
    }
  }

  // Check per-day & per-shift role counts & department representation
  let requiredSlotCount = 0;
  let filledSlotCount = 0;
  const requiredDepts = new Set<StaffDepartment>(
    ALL_DEPARTMENTS.filter((dept) =>
      ALL_STAFF_ROLES.some((r) => STAFF_ROLE_META[r].department === dept && reqCounts[r] > 0)
    )
  );

  for (const date of dates) {
    for (const shift of shifts) {
      const slotRows = rosterAssignments.filter((a) => a.date === date && a.shiftId === shift.id);
      const deptsPresent = new Set<StaffDepartment>();
      for (const a of slotRows) {
        const p = personMap.get(a.personnelId);
        if (p) deptsPresent.add(p.department);
        else deptsPresent.add(STAFF_ROLE_META[a.roleCode].department);
      }

      for (const role of ALL_STAFF_ROLES) {
        const needed = Math.max(0, reqCounts[role] ?? 0);
        if (needed === 0) continue;
        requiredSlotCount += needed;
        const filled = slotRows.filter((a) => a.roleCode === role).length;
        filledSlotCount += Math.min(needed, filled);
        if (filled < needed) {
          warnings.push({
            code: 'unfilled_position',
            severity: 'warning',
            date,
            shiftId: shift.id,
            roleCode: role,
            message: `${date} ${shift.name}: ${needed - filled} unfilled ${STAFF_ROLE_META[role].shortLabel} position(s).`,
          });
        }
      }

      for (const dept of requiredDepts) {
        if (!deptsPresent.has(dept)) {
          warnings.push({
            code: 'missing_department',
            severity: 'warning',
            date,
            shiftId: shift.id,
            department: dept,
            message: `${date} ${shift.name}: missing ${dept.replace('_', ' ')} representation.`,
          });
        }
      }
    }
  }

  // Deduplicate identical messages
  const dedupe = (list: RosterValidationIssue[]) => {
    const seen = new Set<string>();
    return list.filter((i) => {
      const k = `${i.code}:${i.date ?? ''}:${i.shiftId ?? ''}:${i.personnelId ?? ''}:${i.roleCode ?? ''}:${i.department ?? ''}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };

  const uniqueConflicts = dedupe(conflicts);
  const uniqueWarnings = dedupe(warnings);

  return {
    conflicts: uniqueConflicts,
    warnings: uniqueWarnings,
    unfilledSlotCount: Math.max(0, requiredSlotCount - filledSlotCount),
    requiredSlotCount,
    filledSlotCount,
    canPublishWithoutException: uniqueConflicts.length === 0 && uniqueWarnings.length === 0,
  };
}

/**
 * Finds eligible replacement personnel for a shift slot (e.g. leave/emergency absence).
 * Strictly filters for active & available staff with zero overlapping shifts (midnight-safe),
 * prioritizing matching roleCode then same department. Never auto-assigns without human action.
 */
export function findReplacementCandidates(params: {
  targetSlot: {
    checkPostId: string;
    policeStation: string;
    date: string;
    shiftId: string;
    roleCode: StaffRoleCode;
  };
  personnel: PersonnelRecord[];
  checkPosts: CheckPost[];
  shifts: ShiftDefinition[];
  existingAssignments: RosterShiftAssignment[];
  excludePersonnelIds?: string[];
  authorizedStations?: string[] | null;
}): PersonnelRecord[] {
  const excluded = new Set(params.excludePersonnelIds ?? []);
  const targetDept = STAFF_ROLE_META[params.targetSlot.roleCode].department;

  const eligible = params.personnel.filter((person) => {
    if (excluded.has(person.id)) return false;
    if (!person.active || person.availability !== 'available') return false;
    if (
      params.authorizedStations &&
      params.authorizedStations.length > 0 &&
      !params.authorizedStations.includes(person.policeStation)
    ) {
      return false;
    }
    const issues = validateSingleShiftAssignment({
      candidate: {
        ...params.targetSlot,
        personnelId: person.id,
      },
      personnel: params.personnel,
      checkPosts: params.checkPosts,
      shifts: params.shifts,
      existingAssignments: params.existingAssignments,
      authorizedStations: params.authorizedStations,
    });
    return issues.length === 0;
  });

  return eligible.sort((a, b) => {
    const aRole = a.designation === params.targetSlot.roleCode ? 0 : a.department === targetDept ? 1 : 2;
    const bRole = b.designation === params.targetSlot.roleCode ? 0 : b.department === targetDept ? 1 : 2;
    if (aRole !== bRole) return aRole - bRole;
    return a.name.localeCompare(b.name);
  });
}
