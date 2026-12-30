/**
 * Check-post workload from recorded inspections, plus the staffing and request state beside it.
 * Intensity describes how much work was recorded. It is not a risk or crime score, and congestion is
 * only what an officer at the post reported: there is no traffic feed.
 */
import type {
  CheckPost, CoordinationMessage, CongestionLevel, Incident, Inspection, OfficerAssignment,
  ReinforcementRequest, RoleRequirementsConfig, RosterShiftAssignment, ShiftDefinition, WeeklyRoster,
} from '../types';
import { computeStaffingSummary } from './deploymentEngine';
import { getRequiredRoleCounts, totalRequiredPerShift } from './rosterEngine';
import { istDate, istHour } from './ist';

/** A congestion report describes conditions for this long after it is sent. */
export const CONGESTION_VALID_MS = 2 * 3_600_000;

export interface WorkloadFilter {
  from: string;
  to: string;
  shiftId: string;
  station: string;
  taluk: string;
}

export interface WorkloadInput {
  checkPosts: CheckPost[];
  inspections: Inspection[];
  incidents: Incident[];
  officerAssignments: OfficerAssignment[];
  reinforcementRequests: ReinforcementRequest[];
  weeklyRosters: WeeklyRoster[];
  rosterAssignments: RosterShiftAssignment[];
  shiftDefinitions: ShiftDefinition[];
  roleRequirements: RoleRequirementsConfig;
  coordMessages: CoordinationMessage[];
}

export type Intensity = 0 | 1 | 2 | 3;

export interface Staffing {
  /** `roster`: a published roster covers the chosen day and shift. `assignments`: today's officer assignments. */
  basis: 'roster' | 'assignments';
  required: number;
  available: number;
  shortage: number;
}

export interface PostWorkload {
  post: CheckPost;
  total: number;
  byHour: number[];
  byDay: Record<string, number>;
  intensity: Intensity;
  staffing: Staffing;
  pendingIncidents: Incident[];
  pendingRequests: ReinforcementRequest[];
  congestion: { level: CongestionLevel; at: string; messageId: string } | null;
  /** Shortage together with high volume, open incidents or heavy congestion. */
  overloaded: boolean;
}

export function inShift(hour: number, shift: ShiftDefinition | undefined): boolean {
  if (!shift) return true;
  const start = Number(shift.startTime.slice(0, 2));
  return (hour - start + 24) % 24 < shift.durationHours;
}

export function intensityOf(count: number, busiest: number): Intensity {
  if (!count) return 0;
  const share = count / busiest;
  return share > 2 / 3 ? 3 : share > 1 / 3 ? 2 : 1;
}

export function computeWorkload(data: WorkloadInput, filter: WorkloadFilter, now = new Date()): PostWorkload[] {
  const shift = data.shiftDefinitions.find((s) => s.id === filter.shiftId);
  const posts = data.checkPosts.filter(
    (p) => (filter.station === 'all' || p.policeStation === filter.station) && (filter.taluk === 'all' || p.taluk === filter.taluk)
  );
  const assigned = computeStaffingSummary(data.checkPosts, data.officerAssignments, data.reinforcementRequests);
  const rows = posts.map((post) => {
    const byHour = Array<number>(24).fill(0);
    const byDay: Record<string, number> = {};
    let total = 0;
    for (const i of data.inspections) {
      if (i.checkPostId !== post.id) continue;
      const day = istDate(i.createdAt);
      const hour = istHour(i.createdAt);
      if (day < filter.from || day > filter.to || !inShift(hour, shift)) continue;
      total += 1;
      byHour[hour] += 1;
      byDay[day] = (byDay[day] ?? 0) + 1;
    }

    // Staffing is for the last day of the range: that roster if one is published, else current assignments.
    const published = data.weeklyRosters.find(
      (r) => r.checkPostId === post.id && (r.status === 'published' || r.status === 'active') &&
        r.weekStartDate <= filter.to && r.weekEndDate >= filter.to
    );
    let staffing: Staffing;
    if (published) {
      const shifts = shift ? [shift] : data.shiftDefinitions;
      const required = totalRequiredPerShift(getRequiredRoleCounts(post, data.roleRequirements)) * shifts.length;
      const available = data.rosterAssignments.filter(
        (a) => a.rosterId === published.id && a.date === filter.to && shifts.some((s) => s.id === a.shiftId)
      ).length;
      staffing = { basis: 'roster', required, available, shortage: post.status === 'active' ? Math.max(0, required - available) : 0 };
    } else {
      const row = assigned.byPost.find((r) => r.post.id === post.id)!;
      staffing = { basis: 'assignments', required: row.required, available: row.assignedCurrent, shortage: row.shortfall };
    }

    const report = data.coordMessages
      .filter((m) => m.congestionLevel && (m.targetCheckPostId ?? m.checkPostId) === post.id &&
        now.getTime() - new Date(m.createdAt).getTime() < CONGESTION_VALID_MS)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

    return {
      post,
      total,
      byHour,
      byDay,
      staffing,
      pendingIncidents: data.incidents.filter((i) => i.checkPostId === post.id && i.status !== 'closed'),
      pendingRequests: data.reinforcementRequests.filter(
        (r) => r.checkPostId === post.id && (r.status === 'pending' || r.status === 'acknowledged')
      ),
      congestion: report ? { level: report.congestionLevel!, at: report.createdAt, messageId: report.id } : null,
    };
  });
  const busiest = Math.max(1, ...rows.map((r) => r.total));
  return rows
    .map((r) => {
      const intensity = intensityOf(r.total, busiest);
      return {
        ...r,
        intensity,
        overloaded: r.staffing.shortage > 0 && (intensity === 3 || r.pendingIncidents.length > 0 || r.congestion?.level === 'heavy'),
      };
    })
    .sort((a, b) => b.total - a.total || a.post.name.localeCompare(b.post.name));
}
