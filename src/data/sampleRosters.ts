import { addDaysToIsoDate, computeWeeklyEndDate, getLocalTodayIso } from '../lib/deploymentEngine';
import type {
  PersonnelRecord,
  RosterShiftAssignment,
  User,
  WeeklyRoster,
} from '../types';

const TODAY = getLocalTodayIso();
const WEEK_START = addDaysToIsoDate(TODAY, -((new Date().getDay() + 6) % 7)); // Monday of current week
const PREV_WEEK_START = addDaysToIsoDate(WEEK_START, -7);
const NEXT_WEEK_START = addDaysToIsoDate(WEEK_START, 7);

/** Optional station roster manager demo account injected back-compatibly. */
export const SAMPLE_ROSTER_MANAGER_USER: User = {
  id: 'usr-rm-1',
  name: 'Shankar Murthy',
  role: 'station_roster_manager',
  stationScope: ['Shivamogga Rural PS', 'Bhadravathi Old Town PS'],
};

/**
 * Fictional multi-department personnel records across police, home guard,
 * revenue, and excise departments. Zero personal phone/address/Aadhaar PII stored.
 */
export const SAMPLE_PERSONNEL_RECORDS: PersonnelRecord[] = [
  // Shivamogga Rural PS (cp-1) — full 6-role pool + extra relief
  { id: 'per-01', name: 'Raghavendra Kulkarni', department: 'police', designation: 'asi', policeStation: 'Shivamogga Rural PS', badgeRef: 'SMG-ASI-01', active: true, availability: 'available', userId: 'usr-off-1' },
  { id: 'per-02', name: 'Mahesh Naik', department: 'police', designation: 'asi', policeStation: 'Shivamogga Rural PS', badgeRef: 'SMG-ASI-02', active: true, availability: 'available' },
  { id: 'per-03', name: 'Savitha Rao', department: 'police', designation: 'asi', policeStation: 'Shivamogga Rural PS', badgeRef: 'SMG-ASI-03', active: true, availability: 'available' },
  { id: 'per-04', name: 'Basavaraj Gowda', department: 'police', designation: 'head_constable', policeStation: 'Shivamogga Rural PS', badgeRef: 'SMG-HC-11', active: true, availability: 'available' },
  { id: 'per-05', name: 'Rekha Patil', department: 'police', designation: 'head_constable', policeStation: 'Shivamogga Rural PS', badgeRef: 'SMG-HC-12', active: true, availability: 'available' },
  { id: 'per-06', name: 'Suresh Shetty', department: 'police', designation: 'head_constable', policeStation: 'Shivamogga Rural PS', badgeRef: 'SMG-HC-13', active: true, availability: 'available' },
  { id: 'per-07', name: 'Naveen Kumar', department: 'police', designation: 'constable', policeStation: 'Shivamogga Rural PS', badgeRef: 'SMG-PC-21', active: true, availability: 'available' },
  { id: 'per-08', name: 'Divya Hegde', department: 'police', designation: 'constable', policeStation: 'Shivamogga Rural PS', badgeRef: 'SMG-PC-22', active: true, availability: 'available' },
  { id: 'per-09', name: 'Raju Acharya', department: 'police', designation: 'constable', policeStation: 'Shivamogga Rural PS', badgeRef: 'SMG-PC-23', active: true, availability: 'available' },
  { id: 'per-10', name: 'Vinayaka Bhat', department: 'home_guard', designation: 'home_guard', policeStation: 'Shivamogga Rural PS', badgeRef: 'HG-SMG-01', active: true, availability: 'available' },
  { id: 'per-11', name: 'Lakshmi Devi', department: 'home_guard', designation: 'home_guard', policeStation: 'Shivamogga Rural PS', badgeRef: 'HG-SMG-02', active: true, availability: 'available' },
  { id: 'per-12', name: 'Ashok Poojari', department: 'home_guard', designation: 'home_guard', policeStation: 'Shivamogga Rural PS', badgeRef: 'HG-SMG-03', active: true, availability: 'available' },
  { id: 'per-13', name: 'Girish Shastri', department: 'revenue', designation: 'revenue_rep', policeStation: 'Shivamogga Rural PS', badgeRef: 'REV-SMG-01', active: true, availability: 'available' },
  { id: 'per-14', name: 'Nandini Kamath', department: 'revenue', designation: 'revenue_rep', policeStation: 'Shivamogga Rural PS', badgeRef: 'REV-SMG-02', active: true, availability: 'available' },
  { id: 'per-15', name: 'Venkatesh Iyer', department: 'revenue', designation: 'revenue_rep', policeStation: 'Shivamogga Rural PS', badgeRef: 'REV-SMG-03', active: true, availability: 'available' },
  { id: 'per-16', name: 'Kiran Desai', department: 'excise', designation: 'excise_rep', policeStation: 'Shivamogga Rural PS', badgeRef: 'EXC-SMG-01', active: true, availability: 'available' },
  { id: 'per-17', name: 'Deepika Nair', department: 'excise', designation: 'excise_rep', policeStation: 'Shivamogga Rural PS', badgeRef: 'EXC-SMG-02', active: true, availability: 'available' },
  { id: 'per-18', name: 'Praveen Joshi', department: 'excise', designation: 'excise_rep', policeStation: 'Shivamogga Rural PS', badgeRef: 'EXC-SMG-03', active: true, availability: 'available' },

  // Bhadravathi Old Town PS (cp-2) — partial pool + 1 on_leave & 1 inactive for validation testing
  { id: 'per-19', name: 'Manjula Shetty', department: 'police', designation: 'asi', policeStation: 'Bhadravathi Old Town PS', badgeRef: 'BDR-ASI-01', active: true, availability: 'available', userId: 'usr-off-2' },
  { id: 'per-20', name: 'Ramesh Verma', department: 'police', designation: 'head_constable', policeStation: 'Bhadravathi Old Town PS', badgeRef: 'BDR-HC-10', active: true, availability: 'available' },
  { id: 'per-21', name: 'Sunitha Bai', department: 'police', designation: 'constable', policeStation: 'Bhadravathi Old Town PS', badgeRef: 'BDR-PC-20', active: true, availability: 'available' },
  { id: 'per-22', name: 'Yogesh Reddy', department: 'home_guard', designation: 'home_guard', policeStation: 'Bhadravathi Old Town PS', badgeRef: 'HG-BDR-01', active: true, availability: 'on_leave' },
  { id: 'per-23', name: 'Sudha Murthy (Retd)', department: 'revenue', designation: 'revenue_rep', policeStation: 'Bhadravathi Old Town PS', badgeRef: 'REV-BDR-09', active: false, availability: 'unavailable' },

  // Sagara Town PS (cp-3) — outside Shankar Murthy's station scope
  { id: 'per-24', name: 'Prakash Naik', department: 'police', designation: 'asi', policeStation: 'Sagara Town PS', badgeRef: 'SGR-ASI-01', active: true, availability: 'available', userId: 'usr-off-3' },
  { id: 'per-25', name: 'Arun Kulkarni', department: 'excise', designation: 'excise_rep', policeStation: 'Sagara Town PS', badgeRef: 'EXC-SGR-01', active: true, availability: 'available' },
];

export const SAMPLE_WEEKLY_ROSTERS: WeeklyRoster[] = [
  {
    id: 'rst-done-cp1',
    weekStartDate: PREV_WEEK_START,
    weekEndDate: computeWeeklyEndDate(PREV_WEEK_START),
    policeStation: 'Shivamogga Rural PS',
    checkPostId: 'cp-1',
    status: 'completed',
    createdBy: 'usr-rm-1',
    createdAt: `${PREV_WEEK_START}T06:00:00.000Z`,
    publishedBy: 'usr-rm-1',
    publishedAt: `${PREV_WEEK_START}T07:00:00.000Z`,
    notes: 'Previous completed rotation preserved for historical audit.',
  },
  {
    id: 'rst-active-cp1',
    weekStartDate: WEEK_START,
    weekEndDate: computeWeeklyEndDate(WEEK_START),
    policeStation: 'Shivamogga Rural PS',
    checkPostId: 'cp-1',
    status: 'active',
    createdBy: 'usr-rm-1',
    createdAt: `${addDaysToIsoDate(WEEK_START, -2)}T09:00:00.000Z`,
    publishedBy: 'usr-rm-1',
    publishedAt: `${addDaysToIsoDate(WEEK_START, -1)}T15:00:00.000Z`,
    notes: 'Current 7-day multi-department rotation covering all three 8-hour shifts.',
  },
  {
    id: 'rst-draft-cp2',
    weekStartDate: NEXT_WEEK_START,
    weekEndDate: computeWeeklyEndDate(NEXT_WEEK_START),
    policeStation: 'Bhadravathi Old Town PS',
    checkPostId: 'cp-2',
    status: 'draft',
    createdBy: 'usr-rm-1',
    createdAt: new Date().toISOString(),
    notes: 'Draft next-week roster — awaiting Revenue & Excise nominations before publication.',
  },
];

function buildActiveCp1Assignments(): RosterShiftAssignment[] {
  const out: RosterShiftAssignment[] = [];
  const shiftPools: Record<string, [string, string][]> = {
    'shift-a': [
      ['asi', 'per-01'],
      ['head_constable', 'per-04'],
      ['constable', 'per-07'],
      ['home_guard', 'per-10'],
      ['revenue_rep', 'per-13'],
      ['excise_rep', 'per-16'],
    ],
    'shift-b': [
      ['asi', 'per-02'],
      ['head_constable', 'per-05'],
      ['constable', 'per-08'],
      ['home_guard', 'per-11'],
      ['revenue_rep', 'per-14'],
      ['excise_rep', 'per-17'],
    ],
    'shift-c': [
      ['asi', 'per-03'],
      ['head_constable', 'per-06'],
      ['constable', 'per-09'],
      ['home_guard', 'per-12'],
      ['revenue_rep', 'per-15'],
      ['excise_rep', 'per-18'],
    ],
  };

  for (let d = 0; d < 7; d += 1) {
    const date = addDaysToIsoDate(WEEK_START, d);
    for (const [shiftId, pairs] of Object.entries(shiftPools)) {
      for (const [roleCode, personnelId] of pairs) {
        out.push({
          id: `ra-cp1-${d}-${shiftId}-${roleCode}`,
          rosterId: 'rst-active-cp1',
          checkPostId: 'cp-1',
          policeStation: 'Shivamogga Rural PS',
          date,
          shiftId,
          roleCode: roleCode as RosterShiftAssignment['roleCode'],
          personnelId,
          status: 'assigned',
          assignedBy: 'usr-rm-1',
          assignedAt: `${addDaysToIsoDate(WEEK_START, -1)}T15:00:00.000Z`,
        });
      }
    }
  }
  return out;
}

export const SAMPLE_ROSTER_ASSIGNMENTS: RosterShiftAssignment[] = [
  // Historical completed week sample record (day 0 Shift A preserved)
  {
    id: 'ra-prev-cp1-0',
    rosterId: 'rst-done-cp1',
    checkPostId: 'cp-1',
    policeStation: 'Shivamogga Rural PS',
    date: PREV_WEEK_START,
    shiftId: 'shift-a',
    roleCode: 'asi',
    personnelId: 'per-01',
    status: 'assigned',
    assignedBy: 'usr-rm-1',
    assignedAt: `${PREV_WEEK_START}T07:00:00.000Z`,
  },
  ...buildActiveCp1Assignments(),
  // Draft cp-2 next week (partially staffed — triggers missing department/position warnings)
  {
    id: 'ra-cp2-0-a-asi',
    rosterId: 'rst-draft-cp2',
    checkPostId: 'cp-2',
    policeStation: 'Bhadravathi Old Town PS',
    date: NEXT_WEEK_START,
    shiftId: 'shift-a',
    roleCode: 'asi',
    personnelId: 'per-19',
    status: 'assigned',
    assignedBy: 'usr-rm-1',
    assignedAt: new Date().toISOString(),
  },
  {
    id: 'ra-cp2-0-a-hc',
    rosterId: 'rst-draft-cp2',
    checkPostId: 'cp-2',
    policeStation: 'Bhadravathi Old Town PS',
    date: NEXT_WEEK_START,
    shiftId: 'shift-a',
    roleCode: 'head_constable',
    personnelId: 'per-20',
    status: 'assigned',
    assignedBy: 'usr-rm-1',
    assignedAt: new Date().toISOString(),
  },
];
