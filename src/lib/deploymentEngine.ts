import {
  DEFAULT_WEEKLY_CYCLE_DAYS,
  type CheckPost,
  type OfficerAssignment,
  type OfficerAssignmentStatus,
  type ReinforcementRequest,
} from '../types';

/** Local calendar date formatted as YYYY-MM-DD (avoiding UTC off-by-one shifts). */
export function getLocalTodayIso(reference: Date = new Date()): string {
  const y = reference.getFullYear();
  const m = String(reference.getMonth() + 1).padStart(2, '0');
  const d = String(reference.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToIsoDate(dateIso: string, deltaDays: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  if (!y || !m || !d) return dateIso;
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return getLocalTodayIso(dt);
}

/** Inclusive 7-day cycle end date (start + 6 days). */
export function computeWeeklyEndDate(
  startDate: string,
  cycleDays: number = DEFAULT_WEEKLY_CYCLE_DAYS
): string {
  return addDaysToIsoDate(startDate, Math.max(0, cycleDays - 1));
}

export function daysBetweenIsoDates(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return 0;
  const fromMs = new Date(fy, fm - 1, fd).getTime();
  const toMs = new Date(ty, tm - 1, td).getTime();
  return Math.round((toMs - fromMs) / 86_400_000);
}

/** Inclusive date-range overlap check on YYYY-MM-DD strings. */
export function dateRangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/**
 * Computes live assignment status from stored status + today's local date.
 * NOTE: `completed` assignments from expired weekly cycles remain surfaced for
 * renewal review — operational checkpost coverage is NEVER auto-terminated.
 */
export function getEffectiveAssignmentStatus(
  assignment: OfficerAssignment,
  todayIso: string = getLocalTodayIso()
): OfficerAssignmentStatus {
  if (assignment.status === 'early_reassigned') return 'early_reassigned';
  if (assignment.status === 'completed') return 'completed';
  if (assignment.startDate > todayIso) return 'upcoming';
  if (assignment.endDate < todayIso) return 'completed';
  return 'current';
}

/** True if an assignment is active and ending within `windowDays` (inclusive). */
export function isAssignmentExpiringSoon(
  assignment: OfficerAssignment,
  todayIso: string = getLocalTodayIso(),
  windowDays = 2
): boolean {
  if (assignment.status === 'early_reassigned' || assignment.status === 'completed') {
    return false;
  }
  const eff = getEffectiveAssignmentStatus(assignment, todayIso);
  if (eff !== 'current') return false;
  const remaining = daysBetweenIsoDates(todayIso, assignment.endDate);
  return remaining >= 0 && remaining <= windowDays;
}

/**
 * True if a weekly assignment's endDate has passed while still stored as active/current
 * (never auto-terminated; flagged for admin renewal/review).
 */
export function isAssignmentExpiredNeedsRenewal(
  assignment: OfficerAssignment,
  todayIso: string = getLocalTodayIso()
): boolean {
  if (assignment.assignmentKind !== 'weekly_cycle') return false;
  if (assignment.status === 'early_reassigned' || assignment.status === 'completed') {
    return false;
  }
  return assignment.endDate < todayIso;
}

/**
 * Finds conflicting active/upcoming assignments for the same officer across
 * both weekly cycles and temporary reinforcement assignments.
 */
export function findConflictingAssignments(
  assignments: OfficerAssignment[],
  officerId: string,
  startDate: string,
  endDate: string,
  options?: { excludeIds?: string[]; todayIso?: string }
): OfficerAssignment[] {
  const excluded = new Set(options?.excludeIds ?? []);
  const todayIso = options?.todayIso ?? getLocalTodayIso();
  return assignments.filter((a) => {
    if (excluded.has(a.id)) return false;
    if (a.officerId !== officerId) return false;
    if (a.status === 'early_reassigned' || a.status === 'completed') return false;
    // Also skip assignments already past their endDate unless explicitly current
    if (a.endDate < todayIso) return false;
    return dateRangesOverlap(a.startDate, a.endDate, startDate, endDate);
  });
}

export interface CheckPostStaffingRow {
  post: CheckPost;
  required: number;
  assignedCurrent: number;
  reinforcementActive: number;
  shortfall: number;
  expiringCount: number;
  expiredNeedsRenewalCount: number;
  pendingRequests: number;
  isTemporaryExpiringSoon: boolean;
}

export interface DistrictStaffingSummary {
  totalRequired: number;
  totalAssignedCurrent: number;
  totalShortfall: number;
  activeWeeklyCount: number;
  upcomingWeeklyCount: number;
  activeReinforcementCount: number;
  expiringSoonCount: number;
  expiredNeedsRenewalCount: number;
  pendingReinforcementCount: number;
  openReinforcementCount: number;
  byPost: CheckPostStaffingRow[];
}

export function computeStaffingSummary(
  checkPosts: CheckPost[],
  assignments: OfficerAssignment[],
  reinforcementRequests: ReinforcementRequest[],
  todayIso: string = getLocalTodayIso()
): DistrictStaffingSummary {
  let totalRequired = 0;
  let totalAssignedCurrent = 0;
  let totalShortfall = 0;
  let activeWeeklyCount = 0;
  let upcomingWeeklyCount = 0;
  let activeReinforcementCount = 0;
  let expiringSoonCount = 0;
  let expiredNeedsRenewalCount = 0;

  for (const a of assignments) {
    if (a.status === 'early_reassigned') continue;
    const eff = getEffectiveAssignmentStatus(a, todayIso);
    if (eff === 'current') {
      if (a.assignmentKind === 'reinforcement_temporary') activeReinforcementCount += 1;
      else activeWeeklyCount += 1;
    } else if (eff === 'upcoming' && a.assignmentKind === 'weekly_cycle') {
      upcomingWeeklyCount += 1;
    }
    if (isAssignmentExpiringSoon(a, todayIso, 2)) expiringSoonCount += 1;
    if (isAssignmentExpiredNeedsRenewal(a, todayIso)) expiredNeedsRenewalCount += 1;
  }

  const byPost: CheckPostStaffingRow[] = checkPosts.map((post) => {
    const required = post.requiredPersonnelStrength ?? Math.max(1, post.officerIds.length || 2);
    const activePostAssignments = assignments.filter(
      (a) =>
        a.checkPostId === post.id &&
        a.status !== 'early_reassigned' &&
        a.status !== 'completed' &&
        (getEffectiveAssignmentStatus(a, todayIso) === 'current' ||
          isAssignmentExpiredNeedsRenewal(a, todayIso))
    );
    const uniqueAssignedOfficers = new Set(activePostAssignments.map((a) => a.officerId));
    const assignedCurrent = uniqueAssignedOfficers.size;
    const reinforcementActive = activePostAssignments.filter(
      (a) => a.assignmentKind === 'reinforcement_temporary'
    ).length;
    const shortfall =
      post.status === 'active' ? Math.max(0, required - assignedCurrent) : 0;
    const expiringCount = activePostAssignments.filter((a) =>
      isAssignmentExpiringSoon(a, todayIso, 2)
    ).length;
    const expiredPostCount = activePostAssignments.filter((a) =>
      isAssignmentExpiredNeedsRenewal(a, todayIso)
    ).length;
    const pendingRequests = reinforcementRequests.filter(
      (r) =>
        r.checkPostId === post.id &&
        (r.status === 'pending' || r.status === 'acknowledged')
    ).length;
    const isTemporaryExpiringSoon =
      post.deploymentType === 'temporary' &&
      Boolean(post.operationalEndDate) &&
      daysBetweenIsoDates(todayIso, post.operationalEndDate!) <= 3 &&
      post.status === 'active';

    if (post.status === 'active') {
      totalRequired += required;
      totalAssignedCurrent += assignedCurrent;
      totalShortfall += shortfall;
    }

    return {
      post,
      required,
      assignedCurrent,
      reinforcementActive,
      shortfall,
      expiringCount,
      expiredNeedsRenewalCount: expiredPostCount,
      pendingRequests,
      isTemporaryExpiringSoon,
    };
  });

  const pendingReinforcementCount = reinforcementRequests.filter(
    (r) => r.status === 'pending'
  ).length;
  const openReinforcementCount = reinforcementRequests.filter(
    (r) => r.status !== 'closed' && r.status !== 'rejected'
  ).length;

  return {
    totalRequired,
    totalAssignedCurrent,
    totalShortfall,
    activeWeeklyCount,
    upcomingWeeklyCount,
    activeReinforcementCount,
    expiringSoonCount,
    expiredNeedsRenewalCount,
    pendingReinforcementCount,
    openReinforcementCount,
    byPost,
  };
}
