import { addDaysToIsoDate, getLocalTodayIso } from '../lib/deploymentEngine';
import type {
  CheckPost,
  OfficerAssignment,
  ReinforcementRequest,
} from '../types';

function daysFromToday(offset: number): string {
  return addDaysToIsoDate(getLocalTodayIso(), offset);
}

function tsAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

/** Default Phase 15 lifecycle & staffing metadata applied back-compatibly to seeded checkposts. */
export const CHECKPOST_LIFECYCLE_DEFAULTS: Record<
  string,
  Pick<
    CheckPost,
    | 'deploymentType'
    | 'jurisdiction'
    | 'operationalStartDate'
    | 'operationalEndDate'
    | 'requiredPersonnelStrength'
  >
> = {
  'cp-1': {
    deploymentType: 'permanent',
    jurisdiction: 'Shivamogga Sub-Division',
    operationalStartDate: daysFromToday(-14),
    requiredPersonnelStrength: 3,
  },
  'cp-2': {
    deploymentType: 'permanent',
    jurisdiction: 'Bhadravati Sub-Division',
    operationalStartDate: daysFromToday(-14),
    requiredPersonnelStrength: 3,
  },
  'cp-3': {
    deploymentType: 'permanent',
    jurisdiction: 'Sagar Sub-Division',
    operationalStartDate: daysFromToday(-14),
    requiredPersonnelStrength: 2,
  },
  'cp-4': {
    deploymentType: 'permanent',
    jurisdiction: 'Shikaripura Sub-Division',
    operationalStartDate: daysFromToday(-14),
    requiredPersonnelStrength: 2,
  },
  'cp-5': {
    deploymentType: 'permanent',
    jurisdiction: 'Soraba Border Zone',
    operationalStartDate: daysFromToday(-14),
    requiredPersonnelStrength: 2,
  },
  'cp-6': {
    deploymentType: 'temporary',
    jurisdiction: 'Thirthahalli Ghat Corridor',
    operationalStartDate: daysFromToday(-5),
    operationalEndDate: daysFromToday(2),
    requiredPersonnelStrength: 2,
  },
  'cp-7': {
    deploymentType: 'temporary',
    jurisdiction: 'Hosanagara Town Entry',
    operationalStartDate: daysFromToday(-10),
    operationalEndDate: daysFromToday(-1),
    requiredPersonnelStrength: 2,
  },
};

/** Fictional 7-day weekly deployment cycle seed data demonstrating current, expiring, expired-needs-renewal, upcoming, and completed records. */
export const SAMPLE_OFFICER_ASSIGNMENTS: OfficerAssignment[] = [
  // Current active 7-day assignments
  {
    id: 'asg-01',
    officerId: 'usr-off-1',
    checkPostId: 'cp-1',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(-3),
    endDate: daysFromToday(3),
    status: 'current',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(72),
    notes: 'Regular weekly shift cycle.',
  },
  {
    id: 'asg-02',
    officerId: 'usr-off-2',
    checkPostId: 'cp-2',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(-5),
    endDate: daysFromToday(1), // Expiring soon (tomorrow)
    status: 'current',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(120),
    notes: 'Cycle ending tomorrow — review renewal.',
  },
  {
    id: 'asg-03',
    officerId: 'usr-off-3',
    checkPostId: 'cp-3',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(-2),
    endDate: daysFromToday(4),
    status: 'current',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(48),
  },
  {
    id: 'asg-04',
    officerId: 'usr-off-4',
    checkPostId: 'cp-4',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(-8),
    endDate: daysFromToday(-2), // Expired — stays flagged for admin renewal, NOT auto-terminated!
    status: 'current',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(192),
    notes: 'Past 7-day cycle end; coverage retained pending admin renewal.',
  },
  {
    id: 'asg-05',
    officerId: 'usr-off-5',
    checkPostId: 'cp-5',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(-3),
    endDate: daysFromToday(3),
    status: 'current',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(72),
  },
  {
    id: 'asg-06',
    officerId: 'usr-off-6',
    checkPostId: 'cp-6',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(-4),
    endDate: daysFromToday(2),
    status: 'current',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(96),
  },
  // Upcoming next-week 7-day assignments
  {
    id: 'asg-07',
    officerId: 'usr-off-1',
    checkPostId: 'cp-1',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(4),
    endDate: daysFromToday(10),
    status: 'upcoming',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(12),
    notes: 'Scheduled next weekly rotation.',
  },
  {
    id: 'asg-08',
    officerId: 'usr-off-7',
    checkPostId: 'cp-2',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(2),
    endDate: daysFromToday(8),
    status: 'upcoming',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(10),
    notes: 'Upcoming rotation to reinforce Bhadravati junction.',
  },
  // Completed historical cycles
  {
    id: 'asg-09',
    officerId: 'usr-off-1',
    checkPostId: 'cp-1',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(-10),
    endDate: daysFromToday(-4),
    status: 'completed',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(240),
  },
  {
    id: 'asg-10',
    officerId: 'usr-off-5',
    checkPostId: 'cp-5',
    assignmentKind: 'weekly_cycle',
    startDate: daysFromToday(-10),
    endDate: daysFromToday(-4),
    status: 'completed',
    createdBy: 'usr-adm-1',
    createdAt: tsAgo(240),
  },
];

export const SAMPLE_REINFORCEMENT_REQUESTS: ReinforcementRequest[] = [
  {
    id: 'rf-01',
    checkPostId: 'cp-2',
    requestedBy: 'usr-off-2',
    requestedAt: tsAgo(6),
    additionalOfficersNeeded: 2,
    reason: 'Heavy diversion queue and ongoing inspection of unmarked cargo vehicle.',
    urgency: 'urgent',
    expectedDuration: '12 hours',
    remarks: 'One officer needed for traffic lane management, one for inspection log.',
    status: 'pending',
    history: [
      {
        id: 'rfh-01a',
        time: tsAgo(6),
        actorId: 'usr-off-2',
        action: 'Reinforcement requested',
        status: 'pending',
        note: 'Requested 2 additional officers for 12 hours (urgent).',
      },
    ],
    updatedAt: tsAgo(6),
  },
  {
    id: 'rf-02',
    checkPostId: 'cp-1',
    requestedBy: 'usr-off-1',
    requestedAt: tsAgo(4),
    additionalOfficersNeeded: 1,
    reason: 'Peak evening inter-district vehicle flow exceeding single-officer capacity.',
    urgency: 'high',
    expectedDuration: '2 days',
    status: 'acknowledged',
    reviewedBy: 'usr-sup-1',
    reviewedAt: tsAgo(3),
    reviewNote: 'Verified peak evening workload; recommending admin approval.',
    history: [
      {
        id: 'rfh-02a',
        time: tsAgo(4),
        actorId: 'usr-off-1',
        action: 'Reinforcement requested',
        status: 'pending',
        note: 'Requested 1 additional officer for 2 days.',
      },
      {
        id: 'rfh-02b',
        time: tsAgo(3),
        actorId: 'usr-sup-1',
        action: 'Acknowledged by supervisor',
        status: 'acknowledged',
        note: 'Verified peak evening workload; recommending admin approval.',
      },
    ],
    updatedAt: tsAgo(3),
  },
  {
    id: 'rf-03',
    checkPostId: 'cp-5',
    requestedBy: 'usr-off-5',
    requestedAt: tsAgo(48),
    additionalOfficersNeeded: 1,
    reason: 'Weekly border market increased goods carrier movement.',
    urgency: 'normal',
    expectedDuration: '1 day',
    status: 'closed',
    reviewedBy: 'usr-sup-2',
    reviewedAt: tsAgo(46),
    reviewNote: 'Recommended temporary reinforcement.',
    approvedBy: 'usr-adm-1',
    approvedAt: tsAgo(45),
    approvalNote: 'Completed; original weekly cycle preserved.',
    assignedOfficerIds: ['usr-off-7'],
    history: [
      {
        id: 'rfh-03a',
        time: tsAgo(48),
        actorId: 'usr-off-5',
        action: 'Reinforcement requested',
        status: 'pending',
        note: 'Border market reinforcement request.',
      },
      {
        id: 'rfh-03b',
        time: tsAgo(45),
        actorId: 'usr-adm-1',
        action: 'Approved & fulfilled',
        status: 'fulfilled',
        note: 'Assigned temporary support officer.',
      },
      {
        id: 'rfh-03c',
        time: tsAgo(20),
        actorId: 'usr-adm-1',
        action: 'Closed',
        status: 'closed',
        note: 'Market concluded; temporary reinforcement closed.',
      },
    ],
    updatedAt: tsAgo(20),
  },
];
