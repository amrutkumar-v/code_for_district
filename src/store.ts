import { create } from 'zustand';
import type { CongestionLevel } from './types';
import {
  SAMPLE_CHECK_POSTS,
  SAMPLE_INCIDENTS,
  SAMPLE_INSPECTIONS,
  SAMPLE_USERS,
} from './data/sample';
import {
  SAMPLE_JOURNEY_ALERTS,
  SAMPLE_JOURNEY_EVENTS,
  SAMPLE_JOURNEYS,
} from './data/sampleJourneys';
import {
  SAMPLE_JOURNEY_LEGS,
  SAMPLE_ROUTE_ESTIMATE_AUDIT,
  SAMPLE_ROUTE_ESTIMATES,
  SAMPLE_TTAD_JOURNEY_ALERTS,
  SAMPLE_TTAD_JOURNEY_EVENTS,
  SAMPLE_TTAD_JOURNEYS,
  SAMPLE_TRAVEL_TIME_ANOMALIES,
} from './data/sampleRouteEstimates';
import { DEFAULT_ANOMALY_CONFIG } from './lib/anomalyAnalytics';
import { DEFAULT_DUPLICATE_WINDOW_MINUTES } from './lib/duplicateDetection';
import {
  DEFAULT_ROLE_REQUIREMENTS,
  DEFAULT_SHIFT_DEFINITIONS,
  validateRosterForPublication,
  validateSingleShiftAssignment,
} from './lib/rosterEngine';
import {
  SAMPLE_PERSONNEL_RECORDS,
  SAMPLE_ROSTER_ASSIGNMENTS,
  SAMPLE_ROSTER_MANAGER_USER,
  SAMPLE_WEEKLY_ROSTERS,
} from './data/sampleRosters';
import { isMeaningfulDocumentCheck, summarizeDocumentChecksForAudit } from './lib/documentUtils';
import {
  evaluateArrivalOutcome,
  isActiveJourneyStatus,
  isJourneyOverdue,
} from './lib/journeyEngine';
import { findLocalRouteEstimate } from './lib/routingService';
import {
  EXPLANATION_CATEGORY_LABELS,
  calculateExpectedArrivalIso,
  classifyArrivalTiming,
  computeEarlyToleranceMinutes,
  computeLateToleranceMinutes,
  isEstimateStale,
} from './lib/travelTimeEngine';
import {
  CHECKPOST_LIFECYCLE_DEFAULTS,
  SAMPLE_OFFICER_ASSIGNMENTS,
  SAMPLE_REINFORCEMENT_REQUESTS,
} from './data/sampleDeployments';
import {
  computeWeeklyEndDate,
  findConflictingAssignments,
  getLocalTodayIso,
} from './lib/deploymentEngine';
import {
  SAMPLE_AUDIT_LOGS,
  SAMPLE_COORDINATION_MESSAGES,
  SAMPLE_INSPECTION_CORRECTIONS,
  SAMPLE_SEIZURE_ITEMS,
} from './data/sampleExtensions';
import {
  DEFAULT_OVERDUE_GRACE_MINUTES,
  INCIDENT_CATEGORIES,
  AUTHORIZATION_REQUIRED_DISPOSITIONS,
  violationIssues,
  type AnomalyRuleConfig,
  type AuditLogEntry,
  type CheckPost,
  type CheckpostRouteEstimate,
  type InsightReviewRecord,
  type InsightReviewStatus,
  type PersonnelRecord,
  type RoleRequirementsConfig,
  type RosterShiftAssignment,
  type ShiftDefinition,
  type StaffDepartment,
  type StaffRoleCode,
  type WeeklyRoster,
  type CoordinationMessage,
  type CoordMessagePriority,
  type CoordMessageType,
  type CorrectableInspectionField,
  type EvidenceMetadataRecord,
  type EvidenceVerificationStatus,
  type Incident,
  type Inspection,
  type IncidentCategory,
  type InspectionCorrection,
  type JourneyAlert,
  type JourneyAlertStatus,
  type JourneyEvent,
  type JourneyLeg,
  type JourneyRealtimeEvent,
  type JourneyRealtimeEventType,
  type OfficerAssignment,
  type OfficerAssignmentKind,
  type ReinforcementRequest,
  type ReinforcementRequestStatus,
  type ReinforcementUrgency,
  type RouteEstimateAuditEntry,
  type SeizureDisposition,
  type SeizureItemRecord,
  type SharedData,
  type TimelineEntry,
  type TravelTimeAnomaly,
  type TravelTimeExplanationCategory,
  type TravelTimeReviewStatus,
  type User,
  type VehicleJourney,
  type VehicleType,
} from './types';
import { knownVersions } from './lib/versionTargets';
import type { OcrReviewRecord, DuplicateReviewAcknowledgement } from './types';
import {
  ENV_CONFIG,
  assertDemoModeOnly,
  isBackendMode,
  type DataMode,
} from './config/env';
import { clearSensitiveBrowserStorage, type HydratedWorkspaceSnapshot } from './lib/dataProvider';
import type { RealtimeConnectionStatus } from './lib/realtimeAdapter';

export type SessionStatus =
  | 'idle'
  | 'loading'
  | 'authenticated'
  | 'unauthenticated'
  | 'expired';

// ---------------------------------------------------------------------------
// Vehicle history helpers (shared across pages)
// ---------------------------------------------------------------------------
export function normalizeVehicleNo(value: string): string {
  return value.toUpperCase().replace(/[\s-]+/g, '');
}

const ISSUE_LABEL_MAP = new Map<IncidentCategory, string>(
  INCIDENT_CATEGORIES.map((item) => [item.value, item.label])
);

export interface VehicleHistoryIssue {
  key: IncidentCategory;
  label: string;
  count: number;
}

export interface VehicleHistoryVisit {
  inspection: Inspection;
  checkPostName: string;
  issues: string[];
  incidentId?: string;
}

export interface VehicleHistorySummary {
  normalizedVehicleNo: string;
  totalInspections: number;
  checkPostCount: number;
  pastIssues: VehicleHistoryIssue[];
  lastThreeVisits: VehicleHistoryVisit[];
}

export function getVehicleHistory(
  inspections: Inspection[],
  incidents: Incident[],
  checkPosts: CheckPost[],
  vehicleNo: string
): VehicleHistorySummary {
  const normalizedVehicleNo = normalizeVehicleNo(vehicleNo);
  if (!normalizedVehicleNo) {
    return {
      normalizedVehicleNo: '',
      totalInspections: 0,
      checkPostCount: 0,
      pastIssues: [],
      lastThreeVisits: [],
    };
  }

  const checkPostNameMap = new Map<string, string>();
  for (const cp of checkPosts) {
    checkPostNameMap.set(cp.id, cp.name);
  }

  const incidentsByInspection = new Map<string, Incident[]>();
  for (const inc of incidents) {
    const list = incidentsByInspection.get(inc.inspectionId) ?? [];
    list.push(inc);
    incidentsByInspection.set(inc.inspectionId, list);
  }

  const matched = inspections
    .filter((ins) => normalizeVehicleNo(ins.vehicleNo) === normalizedVehicleNo)
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

  const uniquePosts = new Set<string>();
  const issueCounts = new Map<IncidentCategory, number>();

  const visits: VehicleHistoryVisit[] = matched.map((ins) => {
    uniquePosts.add(ins.checkPostId);
    const linkedIncidents = incidentsByInspection.get(ins.id) ?? [];
    const visitIssueKeys = new Set<IncidentCategory>(violationIssues(ins.issues));
    for (const inc of linkedIncidents) {
      visitIssueKeys.add(inc.category);
    }

    for (const key of visitIssueKeys) {
      issueCounts.set(key, (issueCounts.get(key) ?? 0) + 1);
    }

    return {
      inspection: ins,
      checkPostName: checkPostNameMap.get(ins.checkPostId) ?? ins.checkPostId,
      issues: Array.from(visitIssueKeys).map(
        (key) => ISSUE_LABEL_MAP.get(key) ?? key
      ),
      incidentId: linkedIncidents[0]?.id,
    };
  });

  const pastIssues: VehicleHistoryIssue[] = Array.from(issueCounts.entries())
    .map(([key, count]) => ({
      key,
      label: ISSUE_LABEL_MAP.get(key) ?? key,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    normalizedVehicleNo,
    totalInspections: matched.length,
    checkPostCount: uniquePosts.size,
    pastIssues,
    lastThreeVisits: visits.slice(0, 3),
  };
}

// ---------------------------------------------------------------------------
// Storage adapter (swap these helpers for REST/WebSocket calls later)
// ---------------------------------------------------------------------------
const SHARED_STORAGE_KEY = 'ecpms_shared_data_v1';
const SESSION_USER_KEY = 'ecpms_session_user_v1';

interface StoredSharedData extends SharedData {
  users: User[];
  journeys: VehicleJourney[];
  journeyEvents: JourneyEvent[];
  journeyAlerts: JourneyAlert[];
  journeyGraceMinutes: number;
  recentJourneyRealtimeEvents: JourneyRealtimeEvent[];
  routeEstimates: CheckpostRouteEstimate[];
  routeEstimateAudit: RouteEstimateAuditEntry[];
  journeyLegs: JourneyLeg[];
  travelTimeAnomalies: TravelTimeAnomaly[];
  evidenceRecords: EvidenceMetadataRecord[];
  inspectionCorrections: InspectionCorrection[];
  seizureItems: SeizureItemRecord[];
  coordMessages: CoordinationMessage[];
  auditLogs: AuditLogEntry[];
  officerAssignments: OfficerAssignment[];
  reinforcementRequests: ReinforcementRequest[];
  // Phase 16 & 17
  duplicateWindowMinutes: number;
  anomalyConfig: AnomalyRuleConfig;
  insightReviews: Record<string, InsightReviewRecord>;
  // Phase 18
  personnelRecords: PersonnelRecord[];
  shiftDefinitions: ShiftDefinition[];
  roleRequirements: RoleRequirementsConfig;
  weeklyRosters: WeeklyRoster[];
  rosterAssignments: RosterShiftAssignment[];
}

function mergeSeedJourneys(): {
  journeys: VehicleJourney[];
  journeyEvents: JourneyEvent[];
  journeyAlerts: JourneyAlert[];
} {
  return {
    journeys: [
      ...structuredClone(SAMPLE_JOURNEYS),
      ...structuredClone(SAMPLE_TTAD_JOURNEYS),
    ],
    journeyEvents: [
      ...structuredClone(SAMPLE_JOURNEY_EVENTS),
      ...structuredClone(SAMPLE_TTAD_JOURNEY_EVENTS),
    ],
    journeyAlerts: [
      ...structuredClone(SAMPLE_JOURNEY_ALERTS),
      ...structuredClone(SAMPLE_TTAD_JOURNEY_ALERTS),
    ],
  };
}

function buildSeedData(): StoredSharedData {
  const merged = mergeSeedJourneys();
  return {
    users: [...structuredClone(SAMPLE_USERS), structuredClone(SAMPLE_ROSTER_MANAGER_USER)],
    checkPosts: structuredClone(SAMPLE_CHECK_POSTS).map((cp) => ({
      ...CHECKPOST_LIFECYCLE_DEFAULTS[cp.id],
      ...cp,
    })),
    inspections: structuredClone(SAMPLE_INSPECTIONS),
    incidents: structuredClone(SAMPLE_INCIDENTS),
    ...merged,
    journeyGraceMinutes: DEFAULT_OVERDUE_GRACE_MINUTES,
    recentJourneyRealtimeEvents: [],
    routeEstimates: structuredClone(SAMPLE_ROUTE_ESTIMATES),
    routeEstimateAudit: structuredClone(SAMPLE_ROUTE_ESTIMATE_AUDIT),
    journeyLegs: structuredClone(SAMPLE_JOURNEY_LEGS),
    travelTimeAnomalies: structuredClone(SAMPLE_TRAVEL_TIME_ANOMALIES),
    evidenceRecords: [],
    inspectionCorrections: structuredClone(SAMPLE_INSPECTION_CORRECTIONS),
    seizureItems: structuredClone(SAMPLE_SEIZURE_ITEMS),
    coordMessages: structuredClone(SAMPLE_COORDINATION_MESSAGES),
    auditLogs: structuredClone(SAMPLE_AUDIT_LOGS),
    officerAssignments: structuredClone(SAMPLE_OFFICER_ASSIGNMENTS),
    reinforcementRequests: structuredClone(SAMPLE_REINFORCEMENT_REQUESTS),
    duplicateWindowMinutes: DEFAULT_DUPLICATE_WINDOW_MINUTES,
    anomalyConfig: { ...DEFAULT_ANOMALY_CONFIG },
    insightReviews: {},
    personnelRecords: structuredClone(SAMPLE_PERSONNEL_RECORDS),
    shiftDefinitions: structuredClone(DEFAULT_SHIFT_DEFINITIONS),
    roleRequirements: structuredClone(DEFAULT_ROLE_REQUIREMENTS),
    weeklyRosters: structuredClone(SAMPLE_WEEKLY_ROSTERS),
    rosterAssignments: structuredClone(SAMPLE_ROSTER_ASSIGNMENTS),
  };
}

function reconcileLegacyUsers(checkPosts: CheckPost[]): User[] {
  const assignedPostByUser = new Map<string, string>();
  for (const cp of checkPosts) {
    if (!cp || !Array.isArray(cp.officerIds)) continue;
    for (const uid of cp.officerIds) {
      if (typeof uid === 'string' && !assignedPostByUser.has(uid)) {
        assignedPostByUser.set(uid, cp.id);
      }
    }
  }

  return structuredClone(SAMPLE_USERS).map((user) => {
    const postId = assignedPostByUser.get(user.id);
    if (postId) {
      return { ...user, checkPostId: postId };
    }
    const { checkPostId: _removed, ...rest } = user;
    return rest;
  });
}

function normalizeSharedData(value: unknown): StoredSharedData | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  if (
    !Array.isArray(candidate.checkPosts) ||
    !Array.isArray(candidate.inspections) ||
    !Array.isArray(candidate.incidents)
  ) {
    return null;
  }
  if (candidate.users !== undefined && !Array.isArray(candidate.users)) {
    return null;
  }
  if (candidate.journeys !== undefined && !Array.isArray(candidate.journeys)) {
    return null;
  }
  if (candidate.journeyEvents !== undefined && !Array.isArray(candidate.journeyEvents)) {
    return null;
  }
  if (candidate.journeyAlerts !== undefined && !Array.isArray(candidate.journeyAlerts)) {
    return null;
  }

  const samplePostMap = new Map(SAMPLE_CHECK_POSTS.map((p) => [p.id, p]));
  const checkPosts = (candidate.checkPosts as CheckPost[]).map((cp) => {
    const lifecycleDefaults = CHECKPOST_LIFECYCLE_DEFAULTS[cp.id];
    const seed = samplePostMap.get(cp.id);
    const enriched: CheckPost = {
      ...cp,
      taluk: cp.taluk ?? seed?.taluk,
      roadName: cp.roadName ?? seed?.roadName,
      verificationStatus: cp.verificationStatus ?? seed?.verificationStatus ?? 'unverified',
      coordinateSource: cp.coordinateSource ?? seed?.coordinateSource,
      updatedAt: cp.updatedAt ?? seed?.updatedAt,
      updatedBy: cp.updatedBy ?? seed?.updatedBy,
      deploymentType: cp.deploymentType ?? lifecycleDefaults?.deploymentType ?? 'permanent',
      jurisdiction: cp.jurisdiction ?? lifecycleDefaults?.jurisdiction ?? cp.policeStation,
      operationalStartDate: cp.operationalStartDate ?? lifecycleDefaults?.operationalStartDate,
      operationalEndDate: cp.operationalEndDate ?? lifecycleDefaults?.operationalEndDate,
      requiredPersonnelStrength:
        cp.requiredPersonnelStrength ?? lifecycleDefaults?.requiredPersonnelStrength ?? 2,
    };
    return enriched;
  });
  const rawUsers =
    candidate.users !== undefined
      ? (candidate.users as User[])
      : reconcileLegacyUsers(checkPosts);
  const users = rawUsers.some((u) => u.id === SAMPLE_ROSTER_MANAGER_USER.id)
    ? rawUsers
    : [...rawUsers, structuredClone(SAMPLE_ROSTER_MANAGER_USER)];

  const sampleRouteMap = new Map(
    SAMPLE_ROUTE_ESTIMATES.map((r) => [`${r.originCheckpostId}->${r.destinationCheckpostId}`, r])
  );
  const routeEstimates = Array.isArray(candidate.routeEstimates)
    ? (candidate.routeEstimates as CheckpostRouteEstimate[]).map((r) => {
        if (r.source === 'fictional_demo' && !r.configuredBy) {
          const cached = sampleRouteMap.get(`${r.originCheckpostId}->${r.destinationCheckpostId}`);
          if (cached) return structuredClone(cached);
        }
        return r;
      })
    : structuredClone(SAMPLE_ROUTE_ESTIMATES);
  const routeEstimateAudit = Array.isArray(candidate.routeEstimateAudit)
    ? (candidate.routeEstimateAudit as RouteEstimateAuditEntry[])
    : structuredClone(SAMPLE_ROUTE_ESTIMATE_AUDIT);
  const journeyLegs = Array.isArray(candidate.journeyLegs)
    ? (candidate.journeyLegs as JourneyLeg[])
    : structuredClone(SAMPLE_JOURNEY_LEGS);
  const travelTimeAnomalies = Array.isArray(candidate.travelTimeAnomalies)
    ? (candidate.travelTimeAnomalies as TravelTimeAnomaly[])
    : structuredClone(SAMPLE_TRAVEL_TIME_ANOMALIES);

  const rawJourneys =
    candidate.journeys !== undefined
      ? (candidate.journeys as VehicleJourney[])
      : structuredClone(SAMPLE_JOURNEYS);
  const existingJourneyIds = new Set(rawJourneys.map((j) => j.id));
  const journeys =
    candidate.travelTimeAnomalies === undefined
      ? [
          ...rawJourneys,
          ...structuredClone(SAMPLE_TTAD_JOURNEYS).filter(
            (j) => !existingJourneyIds.has(j.id)
          ),
        ]
      : rawJourneys;

  const rawEvents =
    candidate.journeyEvents !== undefined
      ? (candidate.journeyEvents as JourneyEvent[])
      : structuredClone(SAMPLE_JOURNEY_EVENTS);
  const existingEventIds = new Set(rawEvents.map((e) => e.id));
  const journeyEvents =
    candidate.travelTimeAnomalies === undefined
      ? [
          ...rawEvents,
          ...structuredClone(SAMPLE_TTAD_JOURNEY_EVENTS).filter(
            (e) => !existingEventIds.has(e.id)
          ),
        ]
      : rawEvents;

  const rawAlerts =
    candidate.journeyAlerts !== undefined
      ? (candidate.journeyAlerts as JourneyAlert[])
      : structuredClone(SAMPLE_JOURNEY_ALERTS);
  const existingAlertIds = new Set(rawAlerts.map((a) => a.id));
  const journeyAlerts =
    candidate.travelTimeAnomalies === undefined
      ? [
          ...rawAlerts,
          ...structuredClone(SAMPLE_TTAD_JOURNEY_ALERTS).filter(
            (a) => !existingAlertIds.has(a.id)
          ),
        ]
      : rawAlerts;

  const journeyGraceMinutes =
    typeof candidate.journeyGraceMinutes === 'number' &&
    Number.isFinite(candidate.journeyGraceMinutes) &&
    candidate.journeyGraceMinutes >= 0
      ? candidate.journeyGraceMinutes
      : DEFAULT_OVERDUE_GRACE_MINUTES;
  const recentJourneyRealtimeEvents = Array.isArray(candidate.recentJourneyRealtimeEvents)
    ? (candidate.recentJourneyRealtimeEvents as JourneyRealtimeEvent[]).slice(0, 30)
    : [];

  const evidenceRecords = Array.isArray(candidate.evidenceRecords)
    ? (candidate.evidenceRecords as EvidenceMetadataRecord[])
    : [];
  const inspectionCorrections = Array.isArray(candidate.inspectionCorrections)
    ? (candidate.inspectionCorrections as InspectionCorrection[])
    : structuredClone(SAMPLE_INSPECTION_CORRECTIONS);
  const seizureItems = Array.isArray(candidate.seizureItems)
    ? (candidate.seizureItems as SeizureItemRecord[])
    : structuredClone(SAMPLE_SEIZURE_ITEMS);
  const coordMessages = Array.isArray(candidate.coordMessages)
    ? (candidate.coordMessages as CoordinationMessage[])
    : structuredClone(SAMPLE_COORDINATION_MESSAGES);
  const auditLogs = Array.isArray(candidate.auditLogs)
    ? (candidate.auditLogs as AuditLogEntry[])
    : structuredClone(SAMPLE_AUDIT_LOGS);
  const officerAssignments = Array.isArray(candidate.officerAssignments)
    ? (candidate.officerAssignments as OfficerAssignment[])
    : structuredClone(SAMPLE_OFFICER_ASSIGNMENTS);
  const reinforcementRequests = Array.isArray(candidate.reinforcementRequests)
    ? (candidate.reinforcementRequests as ReinforcementRequest[])
    : structuredClone(SAMPLE_REINFORCEMENT_REQUESTS);
  const duplicateWindowMinutes =
    typeof candidate.duplicateWindowMinutes === 'number' &&
    Number.isFinite(candidate.duplicateWindowMinutes) &&
    candidate.duplicateWindowMinutes >= 5 &&
    candidate.duplicateWindowMinutes <= 240
      ? Math.round(candidate.duplicateWindowMinutes)
      : DEFAULT_DUPLICATE_WINDOW_MINUTES;
  const anomalyConfig: AnomalyRuleConfig =
    candidate.anomalyConfig && typeof candidate.anomalyConfig === 'object'
      ? { ...DEFAULT_ANOMALY_CONFIG, ...(candidate.anomalyConfig as Partial<AnomalyRuleConfig>) }
      : { ...DEFAULT_ANOMALY_CONFIG };
  const insightReviews: Record<string, InsightReviewRecord> =
    candidate.insightReviews && typeof candidate.insightReviews === 'object'
      ? (candidate.insightReviews as Record<string, InsightReviewRecord>)
      : {};
  const personnelRecords = Array.isArray(candidate.personnelRecords)
    ? (candidate.personnelRecords as PersonnelRecord[])
    : structuredClone(SAMPLE_PERSONNEL_RECORDS);
  const shiftDefinitions = Array.isArray(candidate.shiftDefinitions) && candidate.shiftDefinitions.length > 0
    ? (candidate.shiftDefinitions as ShiftDefinition[])
    : structuredClone(DEFAULT_SHIFT_DEFINITIONS);
  const roleRequirements: RoleRequirementsConfig =
    candidate.roleRequirements && typeof candidate.roleRequirements === 'object'
      ? (candidate.roleRequirements as RoleRequirementsConfig)
      : structuredClone(DEFAULT_ROLE_REQUIREMENTS);
  const weeklyRosters = Array.isArray(candidate.weeklyRosters)
    ? (candidate.weeklyRosters as WeeklyRoster[])
    : structuredClone(SAMPLE_WEEKLY_ROSTERS);
  const rosterAssignments = Array.isArray(candidate.rosterAssignments)
    ? (candidate.rosterAssignments as RosterShiftAssignment[])
    : structuredClone(SAMPLE_ROSTER_ASSIGNMENTS);

  return {
    users,
    checkPosts,
    inspections: candidate.inspections as Inspection[],
    incidents: candidate.incidents as Incident[],
    journeys,
    journeyEvents,
    journeyAlerts,
    journeyGraceMinutes,
    recentJourneyRealtimeEvents,
    routeEstimates,
    routeEstimateAudit,
    journeyLegs,
    travelTimeAnomalies,
    evidenceRecords,
    inspectionCorrections,
    seizureItems,
    coordMessages,
    auditLogs,
    officerAssignments,
    reinforcementRequests,
    duplicateWindowMinutes,
    anomalyConfig,
    insightReviews,
    personnelRecords,
    shiftDefinitions,
    roleRequirements,
    weeklyRosters,
    rosterAssignments,
  };
}

function makeRealtimeEvent(
  type: JourneyRealtimeEventType,
  journey: VehicleJourney,
  summary: string,
  extra?: { alertId?: string; checkpostId?: string; occurredAt?: string }
): JourneyRealtimeEvent {
  return {
    id: createId('jevt'),
    type,
    journeyId: journey.id,
    vehicleNumber: journey.displayVehicleNumber ?? journey.vehicleNumber,
    alertId: extra?.alertId,
    checkpostId: extra?.checkpostId ?? journey.lastSeenCheckpostId,
    occurredAt: extra?.occurredAt ?? new Date().toISOString(),
    summary,
  };
}

function prependRealtimeEvents(
  existing: JourneyRealtimeEvent[],
  added: JourneyRealtimeEvent[]
): JourneyRealtimeEvent[] {
  if (added.length === 0) return existing;
  return [...added, ...existing].slice(0, 30);
}

function buildEmptyBackendData(): StoredSharedData {
  return {
    users: [],
    checkPosts: [],
    inspections: [],
    incidents: [],
    journeys: [],
    journeyEvents: [],
    journeyAlerts: [],
    journeyGraceMinutes: DEFAULT_OVERDUE_GRACE_MINUTES,
    recentJourneyRealtimeEvents: [],
    routeEstimates: [],
    routeEstimateAudit: [],
    journeyLegs: [],
    travelTimeAnomalies: [],
    evidenceRecords: [],
    inspectionCorrections: [],
    seizureItems: [],
    coordMessages: [],
    auditLogs: [],
    officerAssignments: [],
    reinforcementRequests: [],
    duplicateWindowMinutes: DEFAULT_DUPLICATE_WINDOW_MINUTES,
    anomalyConfig: { ...DEFAULT_ANOMALY_CONFIG },
    insightReviews: {},
    personnelRecords: [],
    shiftDefinitions: structuredClone(DEFAULT_SHIFT_DEFINITIONS),
    roleRequirements: structuredClone(DEFAULT_ROLE_REQUIREMENTS),
    weeklyRosters: [],
    rosterAssignments: [],
  };
}

/**
 * In BACKEND mode the shared state lives in memory (hydrated from the server). The central
 * service sets this reader so the same business actions run against database-loaded state.
 */
let backendStateReader: (() => StoredSharedData) | null = null;

function writeSharedData(data: StoredSharedData): string | null {
  if (typeof window === 'undefined' || isBackendMode()) return null;
  try {
    window.localStorage.setItem(SHARED_STORAGE_KEY, JSON.stringify(data));
    return null;
  } catch (err) {
    console.error('Failed to persist shared data to localStorage:', err);
    if (err instanceof Error && (err.name === 'QuotaExceededError' || /quota/i.test(err.message))) {
      return 'Browser storage quota exceeded. Changes could not be saved locally — free storage or connect a backend server.';
    }
    return 'Failed to save changes to local browser storage.';
  }
}

function readSharedData(): StoredSharedData {
  // Never silently seed fictional data when running in BACKEND mode!
  if (isBackendMode()) return backendStateReader?.() ?? buildEmptyBackendData();
  if (typeof window === 'undefined') return buildSeedData();
  try {
    const raw = window.localStorage.getItem(SHARED_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      const normalized = normalizeSharedData(parsed);
      if (normalized) {
        return normalized;
      }
    }
  } catch (err) {
    console.warn('Corrupt shared data in localStorage; reseeding:', err);
  }
  const seed = buildSeedData();
  writeSharedData(seed);
  return seed;
}

function syncUserCheckPost(
  users: User[],
  checkPosts: CheckPost[],
  userId: string,
  nextCheckPostId: string | undefined
): { users: User[]; checkPosts: CheckPost[] } {
  const validCheckPostId =
    nextCheckPostId && checkPosts.some((cp) => cp.id === nextCheckPostId)
      ? nextCheckPostId
      : undefined;

  const nextCheckPosts = checkPosts.map((cp) => {
    const hasUser = cp.officerIds.includes(userId);
    if (cp.id === validCheckPostId) {
      return hasUser ? cp : { ...cp, officerIds: [...cp.officerIds, userId] };
    }
    if (hasUser) {
      return { ...cp, officerIds: cp.officerIds.filter((uid) => uid !== userId) };
    }
    return cp;
  });

  const nextUsers = users.map((user) => {
    if (user.id !== userId) return user;
    if (validCheckPostId) {
      return user.checkPostId === validCheckPostId
        ? user
        : { ...user, checkPostId: validCheckPostId };
    }
    if ('checkPostId' in user) {
      const { checkPostId: _removed, ...rest } = user;
      return rest;
    }
    return user;
  });

  return { users: nextUsers, checkPosts: nextCheckPosts };
}

function syncCheckPostAssignment(
  users: User[],
  checkPosts: CheckPost[],
  targetPostId: string,
  rawOfficerIds: string[]
): { users: User[]; checkPosts: CheckPost[] } {
  const officerIds = Array.from(new Set(rawOfficerIds));
  const assignedSet = new Set(officerIds);

  const nextCheckPosts = checkPosts.map((cp) => {
    if (cp.id === targetPostId) {
      return cp.officerIds.length === officerIds.length &&
        cp.officerIds.every((uid, i) => uid === officerIds[i])
        ? cp
        : { ...cp, officerIds };
    }
    const filtered = cp.officerIds.filter((uid) => !assignedSet.has(uid));
    return filtered.length === cp.officerIds.length
      ? cp
      : { ...cp, officerIds: filtered };
  });

  const nextUsers = users.map((user) => {
    if (assignedSet.has(user.id)) {
      return user.checkPostId === targetPostId
        ? user
        : { ...user, checkPostId: targetPostId };
    }
    if (user.checkPostId === targetPostId) {
      const { checkPostId: _removed, ...rest } = user;
      return rest;
    }
    return user;
  });

  return { users: nextUsers, checkPosts: nextCheckPosts };
}

function syncCurrentUser(
  currentUser: User | null,
  users: User[]
): User | null {
  if (!currentUser) return null;
  const matched = users.find((u) => u.id === currentUser.id);
  if (!matched) return currentUser;
  if (
    matched.name === currentUser.name &&
    matched.role === currentUser.role &&
    matched.checkPostId === currentUser.checkPostId
  ) {
    return currentUser;
  }
  writeSessionUser(matched);
  return matched;
}

function readSessionUser(users: User[]): User | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<User>;
    if (typeof parsed?.id !== 'string') return null;
    const matched = users.find((u) => u.id === parsed.id);
    if (matched) return matched;
    if (
      typeof parsed.name === 'string' &&
      (parsed.role === 'officer' ||
        parsed.role === 'station_roster_manager' ||
        parsed.role === 'supervisor' ||
        parsed.role === 'admin')
    ) {
      return parsed as User;
    }
    return null;
  } catch {
    return null;
  }
}

function writeSessionUser(user: User | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (user) {
      window.sessionStorage.setItem(SESSION_USER_KEY, JSON.stringify(user));
    } else {
      window.sessionStorage.removeItem(SESSION_USER_KEY);
    }
  } catch (err) {
    console.error('Failed to persist session user:', err);
  }
}

function createId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${randomPart}`;
}

function generateInspectionRefNo(existingInspections: Inspection[]): string {
  const year = new Date().getFullYear();
  const re = new RegExp(`^SHV-${year}-(\\d+)$`);
  let maxSeq = 0;
  for (const ins of existingInspections) {
    const match = ins.refNo?.match(re);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  const nextSeq = Math.max(maxSeq, existingInspections.length) + 1;
  return `SHV-${year}-${String(nextSeq).padStart(4, '0')}`;
}

// ---------------------------------------------------------------------------
// Store types
// ---------------------------------------------------------------------------
export type NewInspectionInput = Omit<Inspection, 'id' | 'refNo' | 'createdAt'> &
  Partial<Pick<Inspection, 'id' | 'refNo' | 'createdAt'>>;

export type NewIncidentInput = Omit<Incident, 'id' | 'createdAt' | 'timeline'> &
  Partial<Pick<Incident, 'id' | 'createdAt' | 'timeline'>>;

export interface StartJourneyInput {
  id?: string;
  vehicleNumber: string;
  origin: string;
  declaredDestination: string;
  purposeOfTravel: string;
  originCheckpostId: string;
  expectedNextCheckpostId: string | null;
  expectedArrivalAt: string | null;
  estimatedDurationMinutes?: number;
  routeNotes?: string;
  passengerCount?: number;
  officerRemarks?: string;
  inspectionId?: string | null;
  officerId?: string;
  observedAt?: string;
  vehicleType?: VehicleType;
  driverDeclaredArrivalAt?: string | null;
  routeEstimateSnapshot?: CheckpostRouteEstimate | null;
  durationOverrideReason?: string | null;
  departureTimeSource?: JourneyLeg['departureTimeSource'];
}

export interface JourneyStartAction {
  kind: 'start';
  payload: Omit<
    StartJourneyInput,
    'inspectionId' | 'officerId' | 'observedAt' | 'originCheckpostId' | 'vehicleNumber'
  > & {
    vehicleNumber?: string;
  };
}

export interface JourneyContinueAction {
  kind: 'continue';
  journeyId: string;
  acknowledgeDiscrepancy?: boolean;
  driverExplanation?: string;
  flagForSupervisoryReview?: boolean;
  vehicleType?: VehicleType;
  anomalyAcknowledged?: boolean;
  anomalyExplanationCategory?: TravelTimeExplanationCategory | null;
  anomalyExplanationNotes?: string;
  anomalyReferForReview?: boolean;
  updateNextLeg?: boolean;
  nextDestination?: string;
  nextExpectedCheckpostId?: string | null;
  nextExpectedArrivalAt?: string | null;
  nextEstimatedDurationMinutes?: number;
  nextRouteNotes?: string;
  nextRouteEstimateSnapshot?: CheckpostRouteEstimate | null;
  nextDurationOverrideReason?: string | null;
  routeUpdateReason?: string;
  officerRemarks?: string;
}

export interface JourneyCompleteAction {
  kind: 'complete';
  journeyId: string;
  closureReason: string;
  acknowledgeDiscrepancy?: boolean;
  driverExplanation?: string;
  flagForSupervisoryReview?: boolean;
  vehicleType?: VehicleType;
  anomalyAcknowledged?: boolean;
  anomalyExplanationCategory?: TravelTimeExplanationCategory | null;
  anomalyExplanationNotes?: string;
  anomalyReferForReview?: boolean;
}

export type SubmitJourneyAction =
  | JourneyStartAction
  | JourneyContinueAction
  | JourneyCompleteAction;

export interface SubmitInspectionInput {
  inspection: NewInspectionInput;
  incident?: Omit<NewIncidentInput, 'inspectionId' | 'checkPostId' | 'createdAt'>;
  journeyAction?: SubmitJourneyAction;
}

export interface JourneyActionOutcome {
  status:
    | 'created'
    | 'duplicate_active_prevented'
    | 'arrived'
    | 'discrepancy'
    | 'updated'
    | 'completed'
    | 'not_found';
  journey: VehicleJourney | null;
  leg?: JourneyLeg | null;
  events: JourneyEvent[];
  alert: JourneyAlert | null;
  travelTimeAnomaly?: TravelTimeAnomaly | null;
}

export interface SubmitInspectionResult {
  inspection: Inspection;
  incident: Incident | null;
  journeyOutcome?: JourneyActionOutcome;
}

export type ArrivalInput = Omit<JourneyContinueAction, 'kind'> & {
  checkpostId: string;
  inspectionId?: string | null;
};

export type NewCheckPostInput = Omit<CheckPost, 'id'> &
  Partial<Pick<CheckPost, 'id'>>;

export type UserPatch = Partial<Omit<User, 'id'>>;
export type IncidentPatch = Partial<Omit<Incident, 'id'>>;
export type CheckPostPatch = Partial<Omit<CheckPost, 'id'>>;

export interface TimelineEntryInput {
  time?: string;
  userId?: string;
  action: string;
  note?: string;
}

export interface AppStoreState {
  // Phase 5 integration readiness state
  dataMode: DataMode;
  sessionStatus: SessionStatus;
  connectionStatus: RealtimeConnectionStatus;
  lastSyncError: string | null;
  /** BACKEND mode: server versions of editable records, for conflict detection. */
  recordVersions?: Record<string, number>;

  currentUser: User | null;
  users: User[];
  checkPosts: CheckPost[];
  inspections: Inspection[];
  incidents: Incident[];
  journeys: VehicleJourney[];
  journeyEvents: JourneyEvent[];
  journeyAlerts: JourneyAlert[];
  journeyGraceMinutes: number;
  recentJourneyRealtimeEvents: JourneyRealtimeEvent[];
  routeEstimates: CheckpostRouteEstimate[];
  routeEstimateAudit: RouteEstimateAuditEntry[];
  journeyLegs: JourneyLeg[];
  travelTimeAnomalies: TravelTimeAnomaly[];
  evidenceRecords: EvidenceMetadataRecord[];
  inspectionCorrections: InspectionCorrection[];
  seizureItems: SeizureItemRecord[];
  coordMessages: CoordinationMessage[];
  auditLogs: AuditLogEntry[];
  officerAssignments: OfficerAssignment[];
  reinforcementRequests: ReinforcementRequest[];
  // Phase 16 & 17
  duplicateWindowMinutes: number;
  anomalyConfig: AnomalyRuleConfig;
  insightReviews: Record<string, InsightReviewRecord>;
  // Phase 18
  personnelRecords: PersonnelRecord[];
  shiftDefinitions: ShiftDefinition[];
  roleRequirements: RoleRequirementsConfig;
  weeklyRosters: WeeklyRoster[];
  rosterAssignments: RosterShiftAssignment[];

  // Integration & Auth lifecycle actions
  setSessionStatus: (status: SessionStatus) => void;
  setConnectionStatus: (status: RealtimeConnectionStatus) => void;
  setLastSyncError: (message: string | null) => void;
  setAuthenticatedUser: (user: User | null, status?: SessionStatus) => void;
  markSessionExpired: () => void;
  hydrateBackendSnapshot: (snapshot: HydratedWorkspaceSnapshot) => void;

  // Auth actions (sessionStorage — isolated per browser tab in DEMO mode)
  login: (userId: string) => User | null;
  logout: () => void;

  // Shared record actions (localStorage — synced live across browser tabs)
  updateUser: (id: string, patch: UserPatch) => User | null;
  addInspection: (input: NewInspectionInput) => Inspection;
  submitInspection: (input: SubmitInspectionInput) => SubmitInspectionResult;
  recordJourneyArrival: (input: ArrivalInput) => JourneyActionOutcome | null;
  attachOcrReview: (input: { inspectionId: string; review: OcrReviewRecord }) => OcrReviewRecord | null;
  acknowledgeDuplicateInspection: (input: { inspectionId: string; ack: DuplicateReviewAcknowledgement }) => DuplicateReviewAcknowledgement | null;
  addIncident: (input: NewIncidentInput) => Incident;
  updateIncident: (
    id: string,
    patch: IncidentPatch,
    timelineEntry?: TimelineEntryInput
  ) => Incident | null;
  addCheckPost: (input: NewCheckPostInput) => CheckPost;
  updateCheckPost: (id: string, patch: CheckPostPatch) => CheckPost | null;

  // Vehicle Journey Monitoring actions (API adapter boundary)
  startJourney: (input: StartJourneyInput) => JourneyActionOutcome;
  updateJourneyRoute: (input: {
    journeyId: string;
    checkpostId: string;
    declaredDestination?: string;
    purposeOfTravel?: string;
    expectedNextCheckpostId: string | null;
    expectedArrivalAt: string | null;
    estimatedDurationMinutes?: number;
    routeNotes?: string;
    reason: string;
  }) => JourneyActionOutcome;
  acknowledgeJourneyDiscrepancy: (input: {
    journeyId: string;
    alertId?: string;
    checkpostId: string;
    explanation: string;
    flagForSupervisoryReview?: boolean;
  }) => JourneyAlert | null;
  completeJourney: (input: {
    journeyId: string;
    checkpostId: string;
    closureReason: string;
  }) => JourneyActionOutcome;
  cancelJourney: (input: {
    journeyId: string;
    checkpostId: string;
    closureReason: string;
  }) => JourneyActionOutcome;
  reviewJourneyAlert: (input: {
    alertId: string;
    status: Extract<JourneyAlertStatus, 'ACKNOWLEDGED' | 'RESOLVED'>;
    resolutionNotes: string;
  }) => JourneyAlert | null;
  detectOverdueJourneys: (graceMinutesOverride?: number) => JourneyAlert[];
  setJourneyGraceMinutes: (minutes: number) => void;

  // Travel Time Anomaly Detection (TTAD) & Route Estimate Matrix actions
  upsertRouteEstimate: (
    estimate: CheckpostRouteEstimate,
    action: RouteEstimateAuditEntry['action'],
    reason?: string
  ) => CheckpostRouteEstimate;
  reviewTravelTimeAnomaly: (input: {
    anomalyId: string;
    reviewStatus: Extract<TravelTimeReviewStatus, 'ACKNOWLEDGED' | 'RESOLVED'>;
    resolutionNotes: string;
  }) => TravelTimeAnomaly | null;

  // Phase 9, 11 & 12 — Evidence Integrity, Corrections, Seizures, Coordination & Audit
  registerEvidenceMetadata: (records: EvidenceMetadataRecord[]) => void;
  recordEvidenceCheck: (input: {
    mediaId: string;
    action: EvidenceMetadataRecord['history'][number]['action'];
    verificationStatus?: EvidenceVerificationStatus;
    note: string;
  }) => EvidenceMetadataRecord | null;
  requestInspectionCorrection: (input: {
    inspectionId: string;
    field: CorrectableInspectionField;
    correctedValue: string;
    reason: string;
  }) => InspectionCorrection;
  /** Phase 21 — Append-only supplementary remark/evidence amendment after submission (original preserved). */
  addInspectionAmendment: (input: {
    inspectionId: string;
    note: string;
    evidenceIds?: string[];
  }) => AuditLogEntry;
  reviewInspectionCorrection: (input: {
    correctionId: string;
    decision: 'approved' | 'rejected';
    approvalNote: string;
  }) => InspectionCorrection | null;
  addSeizureItem: (input: {
    incidentId: string;
    itemCategory: IncidentCategory;
    description: string;
    quantity: number;
    unit: string;
    reportedAmountOrValue?: number;
    disposition: 'reported' | 'referred_for_examination';
    evidenceIds: string[];
    custodyLocation?: string;
    receiptRefNo?: string;
    note?: string;
  }) => SeizureItemRecord;
  updateSeizureDisposition: (input: {
    seizureId: string;
    nextDisposition: SeizureDisposition;
    note: string;
    location?: string;
    referenceNo?: string;
    subsequentAction?: string;
    finalDisposition?: string;
    closureNotes?: string;
    authorize?: boolean;
    rejectAuthorization?: boolean;
  }) => SeizureItemRecord | null;
  sendCoordMessage: (input: {
    type: CoordMessageType;
    priority: CoordMessagePriority;
    targetCheckPostId?: string;
    incidentId?: string;
    subject: string;
    body: string;
    requiresAcknowledgement: boolean;
    congestionLevel?: CongestionLevel;
  }) => CoordinationMessage;
  acknowledgeCoordMessage: (input: {
    messageId: string;
    responseNote?: string;
  }) => CoordinationMessage | null;
  resolveCoordMessage: (input: {
    messageId: string;
    resolutionNote: string;
  }) => CoordinationMessage | null;

  // Phase 15 — Dynamic Checkpost Extension, Weekly Officer Deployment & Reinforcement
  extendCheckPostDates: (input: {
    checkPostId: string;
    newEndDate: string;
    reason: string;
  }) => CheckPost | null;
  createOfficerAssignment: (input: {
    officerId: string;
    checkPostId: string;
    startDate: string;
    endDate?: string;
    assignmentKind?: OfficerAssignmentKind;
    notes?: string;
    allowEarlyReassignment?: boolean;
    earlyReassignmentReason?: string;
    originatingRequestId?: string;
  }) => OfficerAssignment;
  renewOfficerAssignment: (input: {
    assignmentId: string;
    newStartDate: string;
    newEndDate?: string;
    notes?: string;
  }) => OfficerAssignment;
  submitReinforcementRequest: (input: {
    checkPostId: string;
    additionalOfficersNeeded: number;
    requiredRole?: StaffRoleCode;
    requiredDepartment?: StaffDepartment;
    reason: string;
    urgency: ReinforcementUrgency;
    expectedDuration: string;
    remarks?: string;
  }) => ReinforcementRequest;
  updateReinforcementRequestStatus: (input: {
    requestId: string;
    nextStatus: ReinforcementRequestStatus;
    note: string;
    assignedOfficerIds?: string[];
    assignedPersonnelIds?: string[];
    tempStartDate?: string;
    tempEndDate?: string;
    tempShiftId?: string;
    allowEarlyReassignment?: boolean;
    earlyReassignmentReason?: string;
  }) => ReinforcementRequest | null;

  // Phase 18 — Multi-Department Shift, Weekly Rotation & Personnel Management
  upsertPersonnelRecord: (input: Omit<PersonnelRecord, 'id'> & { id?: string }) => PersonnelRecord;
  updateShiftDefinitions: (shifts: ShiftDefinition[]) => void;
  updateRoleRequirements: (counts: Record<StaffRoleCode, number>) => void;
  createWeeklyRoster: (input: {
    checkPostId: string;
    weekStartDate: string;
    notes?: string;
  }) => WeeklyRoster;
  assignRosterShift: (input: {
    rosterId: string;
    date: string;
    shiftId: string;
    roleCode: StaffRoleCode;
    personnelId: string;
    modificationReason?: string;
    replaceAssignmentId?: string;
  }) => RosterShiftAssignment;
  removeRosterShiftAssignment: (input: {
    assignmentId: string;
    reason: string;
  }) => void;
  publishWeeklyRoster: (input: {
    rosterId: string;
    exceptionReason?: string;
  }) => WeeklyRoster;
  prepareNextRotationRoster: (sourceRosterId: string) => WeeklyRoster;
  archiveWeeklyRoster: (rosterId: string, reason?: string) => WeeklyRoster | null;

  // Phase 16 & 17 — Duplicate window, anomaly thresholds & insight review
  setDuplicateWindowMinutes: (minutes: number) => void;
  updateAnomalyConfig: (patch: Partial<AnomalyRuleConfig>) => void;
  reviewOperationalInsight: (input: {
    dedupKey: string;
    title: string;
    scopeLabel: string;
    status: InsightReviewStatus;
    note: string;
    dismissalReason?: string;
    followUpNote?: string;
  }) => InsightReviewRecord;

  // Utility
  resetDemoData: () => void;
}

// ---------------------------------------------------------------------------
// Zustand store
// ---------------------------------------------------------------------------
const initialShared = readSharedData();
const initialSessionUser = readSessionUser(initialShared.users);

function createLegSnapshot(options: {
  journeyId: string;
  originCheckpostId: string;
  expectedDestinationCheckpostId: string | null;
  departureAt: string;
  departureTimeSource: JourneyLeg['departureTimeSource'];
  routeEstimate: CheckpostRouteEstimate | null;
  overrideDurationMinutes?: number;
  durationOverrideReason?: string | null;
  driverDeclaredArrivalAt?: string | null;
  vehicleType?: VehicleType;
  globalLateTolerance: number;
  nowIso: string;
}): JourneyLeg {
  const {
    journeyId,
    originCheckpostId,
    expectedDestinationCheckpostId,
    departureAt,
    departureTimeSource,
    routeEstimate,
    overrideDurationMinutes,
    durationOverrideReason,
    driverDeclaredArrivalAt,
    vehicleType,
    globalLateTolerance,
    nowIso,
  } = options;

  const baseDuration =
    overrideDurationMinutes && overrideDurationMinutes > 0
      ? overrideDurationMinutes
      : routeEstimate?.estimatedDurationMinutes ?? null;
  const effectiveSource =
    overrideDurationMinutes &&
    overrideDurationMinutes > 0 &&
    (!routeEstimate || overrideDurationMinutes !== routeEstimate.estimatedDurationMinutes)
      ? 'manual_duration'
      : routeEstimate?.source ?? 'unavailable';
  const systemExpectedArrivalAt =
    expectedDestinationCheckpostId && routeEstimate
      ? calculateExpectedArrivalIso(departureAt, routeEstimate.estimatedDurationMinutes)
      : null;
  const effectiveExpectedArrivalAt = expectedDestinationCheckpostId
    ? calculateExpectedArrivalIso(departureAt, baseDuration) ??
      driverDeclaredArrivalAt ??
      null
    : null;

  const earlyTol = computeEarlyToleranceMinutes(baseDuration, {
    vehicleType,
    estimate: routeEstimate,
  });
  const lateTol = computeLateToleranceMinutes({
    vehicleType,
    estimate: routeEstimate,
    globalDefault: globalLateTolerance,
  });

  return {
    id: createId('leg'),
    journeyId,
    originCheckpostId,
    expectedDestinationCheckpostId,
    actualDestinationCheckpostId: null,
    departureAt,
    departureTimeSource,
    estimatedDistanceKm: routeEstimate?.roadDistanceKm ?? null,
    estimatedDurationMinutes: baseDuration,
    systemExpectedArrivalAt,
    driverDeclaredArrivalAt: driverDeclaredArrivalAt ?? null,
    effectiveExpectedArrivalAt,
    durationOverrideReason: durationOverrideReason?.trim() || null,
    actualArrivalAt: null,
    actualDurationMinutes: null,
    timeDeviationMinutes: null,
    earlyToleranceMinutes: earlyTol,
    lateToleranceMinutes: lateTol,
    estimateSource: effectiveSource,
    routeEstimateSnapshot: routeEstimate ? structuredClone(routeEstimate) : null,
    arrivalClassification:
      expectedDestinationCheckpostId && baseDuration ? 'ON_TIME' : 'INSUFFICIENT_DATA',
    officerExplanation: null,
    explanationCategory: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

function applyJourneyMutation(
  latest: StoredSharedData,
  actorId: string,
  observedAt: string,
  checkpostId: string,
  vehicleDisplay: string,
  inspectionId: string | null,
  action: SubmitJourneyAction
): {
  journeys: VehicleJourney[];
  journeyEvents: JourneyEvent[];
  journeyAlerts: JourneyAlert[];
  journeyLegs: JourneyLeg[];
  travelTimeAnomalies: TravelTimeAnomaly[];
  realtimeEvents: JourneyRealtimeEvent[];
  outcome: JourneyActionOutcome;
} {
  const now = new Date().toISOString();
  const normalized = normalizeVehicleNo(vehicleDisplay);
  let journeys = [...latest.journeys];
  let journeyEvents = [...latest.journeyEvents];
  let journeyAlerts = [...latest.journeyAlerts];
  let journeyLegs = [...latest.journeyLegs];
  let travelTimeAnomalies = [...latest.travelTimeAnomalies];
  const realtimeEvents: JourneyRealtimeEvent[] = [];
  const addedEvents: JourneyEvent[] = [];

  if (action.kind === 'start') {
    const existingActive = journeys.find(
      (j) =>
        normalizeVehicleNo(j.vehicleNumber) === normalized &&
        isActiveJourneyStatus(j.status)
    );
    if (existingActive) {
      return {
        journeys,
        journeyEvents,
        journeyAlerts,
        journeyLegs,
        travelTimeAnomalies,
        realtimeEvents,
        outcome: {
          status: 'duplicate_active_prevented',
          journey: existingActive,
          leg: null,
          events: [],
          alert: null,
          travelTimeAnomaly: null,
        },
      };
    }

    const p = action.payload;
    const displayNo = (p.vehicleNumber ?? vehicleDisplay).trim().toUpperCase();
    const matchedEstimate = p.expectedNextCheckpostId
      ? p.routeEstimateSnapshot ??
        findLocalRouteEstimate(
          checkpostId,
          p.expectedNextCheckpostId,
          latest.routeEstimates
        )
      : null;

    const journeyId = p.id ?? createId('jrn');
    const initialLeg = createLegSnapshot({
      journeyId,
      originCheckpostId: checkpostId,
      expectedDestinationCheckpostId: p.expectedNextCheckpostId || null,
      departureAt: observedAt,
      departureTimeSource: p.departureTimeSource ?? 'inspection_completion',
      routeEstimate: matchedEstimate,
      overrideDurationMinutes: p.estimatedDurationMinutes,
      durationOverrideReason: p.durationOverrideReason,
      driverDeclaredArrivalAt: p.expectedNextCheckpostId
        ? p.driverDeclaredArrivalAt ?? p.expectedArrivalAt ?? null
        : null,
      vehicleType: p.vehicleType,
      globalLateTolerance: latest.journeyGraceMinutes,
      nowIso: now,
    });

    const journey: VehicleJourney = {
      id: journeyId,
      vehicleNumber: normalizeVehicleNo(displayNo),
      displayVehicleNumber: displayNo,
      origin: p.origin.trim() || checkpostId,
      declaredDestination: p.declaredDestination.trim() || 'Not specified',
      purposeOfTravel: p.purposeOfTravel.trim() || 'Routine travel',
      originCheckpostId: checkpostId,
      expectedNextCheckpostId: p.expectedNextCheckpostId || null,
      expectedArrivalAt: initialLeg.effectiveExpectedArrivalAt,
      estimatedDurationMinutes: initialLeg.estimatedDurationMinutes ?? undefined,
      routeNotes: p.routeNotes?.trim() || undefined,
      passengerCount: p.passengerCount,
      officerRemarks: p.officerRemarks?.trim() || undefined,
      startedAt: observedAt,
      lastSeenAt: observedAt,
      lastSeenCheckpostId: checkpostId,
      status: 'ACTIVE',
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
      closedAt: null,
      closureReason: null,
    };

    const startEvent: JourneyEvent = {
      id: createId('jev'),
      journeyId: journey.id,
      inspectionId,
      checkpostId,
      officerId: actorId,
      observedAt,
      eventType: 'JOURNEY_STARTED',
      previousExpectedCheckpostId: null,
      actualCheckpostId: checkpostId,
      newDestination: journey.declaredDestination,
      newExpectedCheckpostId: journey.expectedNextCheckpostId,
      explanation: journey.expectedNextCheckpostId
        ? `Declared destination: ${journey.declaredDestination}; expected next checkpost: ${journey.expectedNextCheckpostId}. ${
            initialLeg.estimatedDurationMinutes
              ? `Snapshot: ${
                  initialLeg.estimatedDistanceKm !== null
                    ? `${initialLeg.estimatedDistanceKm} km, `
                    : ''
                }${initialLeg.estimatedDurationMinutes} min (${initialLeg.estimateSource}; departure proxy: ${initialLeg.departureTimeSource.replace('_', ' ')}).`
              : 'No reliable road estimate available (TTAD unavailable).'
          }`
        : `Declared destination: ${journey.declaredDestination} (terminates before another checkpost).`,
      createdAt: now,
    };

    journeys = [journey, ...journeys];
    journeyLegs = [initialLeg, ...journeyLegs];
    journeyEvents = [...journeyEvents, startEvent];
    addedEvents.push(startEvent);
    realtimeEvents.push(
      makeRealtimeEvent(
        'journey.created',
        journey,
        `Journey ${journey.id} started for ${displayNo} → ${journey.declaredDestination}.`,
        { checkpostId, occurredAt: observedAt }
      )
    );

    return {
      journeys,
      journeyEvents,
      journeyAlerts,
      journeyLegs,
      travelTimeAnomalies,
      realtimeEvents,
      outcome: {
        status: 'created',
        journey,
        leg: initialLeg,
        events: addedEvents,
        alert: null,
        travelTimeAnomaly: null,
      },
    };
  }

  const idx = journeys.findIndex((j) => j.id === action.journeyId);
  if (idx === -1) {
    return {
      journeys,
      journeyEvents,
      journeyAlerts,
      journeyLegs,
      travelTimeAnomalies,
      realtimeEvents,
      outcome: {
        status: 'not_found',
        journey: null,
        leg: null,
        events: [],
        alert: null,
        travelTimeAnomaly: null,
      },
    };
  }

  const existing = journeys[idx];
  const alreadyRecordedForInspection =
    inspectionId !== null &&
    journeyEvents.some(
      (ev) => ev.journeyId === existing.id && ev.inspectionId === inspectionId
    );

  // Locate most recent open leg (or latest leg)
  const openLegIdx = journeyLegs.findIndex(
    (l) => l.journeyId === existing.id && l.actualArrivalAt === null
  );
  let activeLeg: JourneyLeg | null = openLegIdx >= 0 ? journeyLegs[openLegIdx] : null;

  let updatedJourney: VehicleJourney = {
    ...existing,
    lastSeenAt: observedAt,
    lastSeenCheckpostId: checkpostId,
    updatedAt: now,
  };
  let createdAlert: JourneyAlert | null = null;
  let createdAnomaly: TravelTimeAnomaly | null = null;
  let outcomeStatus: JourneyActionOutcome['status'] = 'arrived';

  if (!alreadyRecordedForInspection) {
    const evalResult = evaluateArrivalOutcome(
      existing,
      checkpostId,
      observedAt,
      latest.journeyGraceMinutes
    );

    // Helper to evaluate TTAD on the applicable checkpoint pair
    const evaluateLegTiming = (
      legForTiming: JourneyLeg | null,
      isUnexpectedCheckpoint: boolean
    ) => {
      const originCp = legForTiming?.originCheckpostId ?? existing.lastSeenCheckpostId;
      const depAt = legForTiming?.departureAt ?? existing.lastSeenAt;
      // Never compare arrival at an unexpected checkpoint against the duration to a different checkpoint!
      const pairEstimate = isUnexpectedCheckpoint
        ? findLocalRouteEstimate(originCp, checkpostId, latest.routeEstimates)
        : legForTiming?.routeEstimateSnapshot ??
          findLocalRouteEstimate(originCp, checkpostId, latest.routeEstimates);

      const estDuration = isUnexpectedCheckpoint
        ? pairEstimate?.estimatedDurationMinutes ?? null
        : legForTiming?.estimatedDurationMinutes ??
          existing.estimatedDurationMinutes ??
          pairEstimate?.estimatedDurationMinutes ??
          null;
      const estSource = isUnexpectedCheckpoint
        ? pairEstimate?.source ?? 'unavailable'
        : legForTiming?.estimateSource ?? pairEstimate?.source ?? 'unavailable';
      const hasReliableEstimate =
        estDuration !== null && estDuration > 0 && estSource !== 'unavailable';
      const earlyTol = isUnexpectedCheckpoint
        ? computeEarlyToleranceMinutes(estDuration, {
            vehicleType: action.vehicleType,
            estimate: pairEstimate,
          })
        : legForTiming?.earlyToleranceMinutes ??
          computeEarlyToleranceMinutes(estDuration, {
            vehicleType: action.vehicleType,
            estimate: pairEstimate,
          });
      const lateTol = isUnexpectedCheckpoint
        ? computeLateToleranceMinutes({
            vehicleType: action.vehicleType,
            estimate: pairEstimate,
            globalDefault: latest.journeyGraceMinutes,
          })
        : legForTiming?.lateToleranceMinutes ??
          computeLateToleranceMinutes({
            vehicleType: action.vehicleType,
            estimate: pairEstimate,
            globalDefault: latest.journeyGraceMinutes,
          });

      const timing = classifyArrivalTiming({
        departureAt: depAt,
        actualArrivalAt: observedAt,
        estimatedDurationMinutes: estDuration,
        earlyToleranceMinutes: earlyTol,
        lateToleranceMinutes: lateTol,
        expectedCheckpostId: isUnexpectedCheckpoint ? checkpostId : existing.expectedNextCheckpostId,
        actualCheckpostId: checkpostId,
        hasReliableEstimate,
        isStaleEstimate: isEstimateStale(pairEstimate),
      });

      return {
        originCp,
        depAt,
        pairEstimate,
        estDuration,
        estSource,
        earlyTol,
        lateTol,
        timing,
      };
    };

    const recordTtadOutcome = (
      legObj: JourneyLeg,
      timingCtx: ReturnType<typeof evaluateLegTiming>,
      emitAlert: boolean
    ): JourneyLeg => {
      const updatedLeg: JourneyLeg = {
        ...legObj,
        actualDestinationCheckpostId: checkpostId,
        actualArrivalAt: observedAt,
        actualDurationMinutes: timingCtx.timing.actualDurationMinutes,
        timeDeviationMinutes: timingCtx.timing.deviationMinutes,
        arrivalClassification: timingCtx.timing.classification,
        officerExplanation: action.anomalyExplanationNotes?.trim() || legObj.officerExplanation,
        explanationCategory: action.anomalyExplanationCategory ?? legObj.explanationCategory ?? null,
        updatedAt: now,
      };

      // Deduplicate anomaly for the same (inspectionId, journeyLegId) OR identical (journeyLegId, anomalyType, actualCheckpostId)
      const duplicateAnomaly = travelTimeAnomalies.some(
        (a) =>
          (inspectionId !== null &&
            a.journeyLegId === legObj.id &&
            a.inspectionId === inspectionId) ||
          (a.journeyLegId === legObj.id &&
            a.anomalyType === timingCtx.timing.classification &&
            a.actualCheckpostId === checkpostId)
      );

      if (
        timingCtx.timing.isAnomaly &&
        !duplicateAnomaly &&
        (timingCtx.timing.classification === 'EARLY_ARRIVAL' ||
          timingCtx.timing.classification === 'LATE_ARRIVAL') &&
        timingCtx.estDuration !== null &&
        timingCtx.timing.actualDurationMinutes !== null &&
        timingCtx.timing.deviationMinutes !== null &&
        timingCtx.timing.expectedArrivalAt !== null
      ) {
        const anomalyType = timingCtx.timing.classification;
        const hasExplanation = Boolean(
          action.anomalyExplanationCategory || action.anomalyExplanationNotes?.trim()
        );
        const reviewStatus: TravelTimeReviewStatus = action.anomalyReferForReview
          ? 'REFERRED_FOR_REVIEW'
          : hasExplanation
            ? 'EXPLANATION_RECORDED'
            : 'OPEN';

        const anomaly: TravelTimeAnomaly = {
          id: createId('tta'),
          journeyId: existing.id,
          journeyLegId: legObj.id,
          inspectionId,
          vehicleNumber: existing.vehicleNumber,
          anomalyType,
          expectedDurationMinutes: timingCtx.estDuration,
          actualDurationMinutes: timingCtx.timing.actualDurationMinutes,
          deviationMinutes: timingCtx.timing.deviationMinutes,
          expectedArrivalAt: timingCtx.timing.expectedArrivalAt,
          actualArrivalAt: observedAt,
          originCheckpostId: timingCtx.originCp,
          expectedCheckpostId: existing.expectedNextCheckpostId,
          actualCheckpostId: checkpostId,
          estimateSource: timingCtx.estSource,
          earlyToleranceMinutes: timingCtx.earlyTol,
          lateToleranceMinutes: timingCtx.lateTol,
          explanationCategory: action.anomalyExplanationCategory ?? null,
          explanationNotes: action.anomalyExplanationNotes?.trim() || null,
          officerId: actorId,
          reviewStatus,
          reviewedBy: null,
          resolutionNotes: null,
          createdAt: now,
          resolvedAt: null,
        };
        travelTimeAnomalies = [anomaly, ...travelTimeAnomalies];
        createdAnomaly = anomaly;

        const ttEvent: JourneyEvent = {
          id: createId('jev'),
          journeyId: existing.id,
          inspectionId,
          checkpostId,
          officerId: actorId,
          observedAt,
          eventType: anomalyType,
          previousExpectedCheckpostId: existing.expectedNextCheckpostId,
          actualCheckpostId: checkpostId,
          explanation: timingCtx.timing.reason,
          createdAt: now,
        };
        journeyEvents = [...journeyEvents, ttEvent];
        addedEvents.push(ttEvent);

        if (hasExplanation) {
          const catLabel = action.anomalyExplanationCategory
            ? EXPLANATION_CATEGORY_LABELS.get(action.anomalyExplanationCategory) ??
              action.anomalyExplanationCategory
            : 'Note';
          const expEvent: JourneyEvent = {
            id: createId('jev'),
            journeyId: existing.id,
            inspectionId,
            checkpostId,
            officerId: actorId,
            observedAt,
            eventType: 'ANOMALY_EXPLAINED',
            previousExpectedCheckpostId: existing.expectedNextCheckpostId,
            actualCheckpostId: checkpostId,
            explanation: `Category: ${catLabel}.${
              action.anomalyExplanationNotes?.trim()
                ? ` ${action.anomalyExplanationNotes.trim()}`
                : ''
            }${action.anomalyReferForReview ? ' (Referred for supervisory review.)' : ''}`,
            createdAt: now,
          };
          journeyEvents = [...journeyEvents, expEvent];
          addedEvents.push(expEvent);
          realtimeEvents.push(
            makeRealtimeEvent(
              'journey.explanation.recorded',
              updatedJourney,
              `Travel time explanation recorded for ${existing.displayVehicleNumber ?? existing.vehicleNumber} (${catLabel}).`,
              { checkpostId, occurredAt: observedAt }
            )
          );
        }

        if (emitAlert) {
          const alert: JourneyAlert = {
            id: createId('jal'),
            journeyId: existing.id,
            vehicleNumber: existing.vehicleNumber,
            alertType: anomalyType,
            expectedCheckpostId: existing.expectedNextCheckpostId,
            actualCheckpostId: checkpostId,
            expectedArrivalAt: timingCtx.timing.expectedArrivalAt,
            observedAt,
            status: hasExplanation && !action.anomalyReferForReview ? 'ACKNOWLEDGED' : 'OPEN',
            driverExplanation: action.anomalyExplanationNotes?.trim() || null,
            flaggedForSupervisoryReview: Boolean(action.anomalyReferForReview),
            reviewedBy: null,
            reviewedAt: null,
            resolutionNotes: null,
            createdAt: now,
          };
          journeyAlerts = [alert, ...journeyAlerts];
          if (!createdAlert) createdAlert = alert;
        }

        realtimeEvents.push(
          makeRealtimeEvent(
            anomalyType === 'EARLY_ARRIVAL'
              ? 'journey.early_arrival'
              : 'journey.late_arrival',
            updatedJourney,
            `${
              anomalyType === 'EARLY_ARRIVAL' ? 'Early' : 'Late'
            } arrival for ${existing.displayVehicleNumber ?? existing.vehicleNumber}: ${
              timingCtx.timing.actualDurationMinutes
            } min actual vs ${timingCtx.estDuration} min expected.`,
            { checkpostId, occurredAt: observedAt }
          )
        );
      }

      return updatedLeg;
    };

    if (evalResult.kind === 'discrepancy') {
      const discEvent: JourneyEvent = {
        id: createId('jev'),
        journeyId: existing.id,
        inspectionId,
        checkpostId,
        officerId: actorId,
        observedAt,
        eventType: 'ROUTE_DISCREPANCY',
        previousExpectedCheckpostId: evalResult.expectedCheckpostId,
        actualCheckpostId: checkpostId,
        explanation: evalResult.explanation,
        createdAt: now,
      };
      journeyEvents = [...journeyEvents, discEvent];
      addedEvents.push(discEvent);

      const alert: JourneyAlert = {
        id: createId('jal'),
        journeyId: existing.id,
        vehicleNumber: existing.vehicleNumber,
        alertType: 'ROUTE_DISCREPANCY',
        expectedCheckpostId: evalResult.expectedCheckpostId,
        actualCheckpostId: checkpostId,
        expectedArrivalAt: existing.expectedArrivalAt,
        observedAt,
        status: action.acknowledgeDiscrepancy ? 'ACKNOWLEDGED' : 'OPEN',
        driverExplanation: action.driverExplanation?.trim() || null,
        flaggedForSupervisoryReview: Boolean(action.flagForSupervisoryReview),
        reviewedBy: null,
        reviewedAt: null,
        resolutionNotes: null,
        createdAt: now,
      };
      journeyAlerts = [alert, ...journeyAlerts];
      createdAlert = alert;

      if (action.acknowledgeDiscrepancy || action.driverExplanation?.trim()) {
        const ackEvent: JourneyEvent = {
          id: createId('jev'),
          journeyId: existing.id,
          inspectionId,
          checkpostId,
          officerId: actorId,
          observedAt,
          eventType: 'DISCREPANCY_ACKNOWLEDGED',
          previousExpectedCheckpostId: evalResult.expectedCheckpostId,
          actualCheckpostId: checkpostId,
          explanation: action.driverExplanation?.trim()
            ? `Driver explanation: ${action.driverExplanation.trim()}${
                action.flagForSupervisoryReview
                  ? ' (Marked for supervisory review.)'
                  : ''
              }`
            : 'Officer acknowledged route discrepancy.',
          createdAt: now,
        };
        journeyEvents = [...journeyEvents, ackEvent];
        addedEvents.push(ackEvent);
      }

      // Separate TTAD check strictly for the ACTUAL checkpoint pair (origin -> actualCheckpostId)
      const timingCtx = evaluateLegTiming(activeLeg, true);
      if (activeLeg && openLegIdx >= 0) {
        activeLeg = recordTtadOutcome(activeLeg, timingCtx, true);
        journeyLegs[openLegIdx] = activeLeg;
      }

      updatedJourney = { ...updatedJourney, status: 'DISCREPANCY' };
      outcomeStatus = 'discrepancy';
      realtimeEvents.push(
        makeRealtimeEvent(
          'journey.discrepancy',
          updatedJourney,
          `Route discrepancy for ${existing.displayVehicleNumber ?? existing.vehicleNumber}: expected ${evalResult.expectedCheckpostId}, observed at ${checkpostId}.`,
          { alertId: alert.id, checkpostId, occurredAt: observedAt }
        )
      );
    } else if (
      evalResult.kind === 'expected_arrival' ||
      evalResult.kind === 'unscheduled_checkpoint'
    ) {
      const arrivalEvent: JourneyEvent = {
        id: createId('jev'),
        journeyId: existing.id,
        inspectionId,
        checkpostId,
        officerId: actorId,
        observedAt,
        eventType: 'CHECKPOINT_ARRIVED',
        previousExpectedCheckpostId: existing.expectedNextCheckpostId,
        actualCheckpostId: checkpostId,
        explanation: evalResult.explanation,
        createdAt: now,
      };
      journeyEvents = [...journeyEvents, arrivalEvent];
      addedEvents.push(arrivalEvent);

      if (evalResult.kind === 'expected_arrival') {
        const timingCtx = evaluateLegTiming(activeLeg, false);
        const legToUpdate =
          activeLeg ??
          createLegSnapshot({
            journeyId: existing.id,
            originCheckpostId: existing.lastSeenCheckpostId,
            expectedDestinationCheckpostId: checkpostId,
            departureAt: existing.lastSeenAt,
            departureTimeSource: 'recorded_departure',
            routeEstimate: timingCtx.pairEstimate,
            overrideDurationMinutes: existing.estimatedDurationMinutes,
            vehicleType: action.vehicleType,
            globalLateTolerance: latest.journeyGraceMinutes,
            nowIso: now,
          });
        const finalizedLeg = recordTtadOutcome(legToUpdate, timingCtx, true);
        if (openLegIdx >= 0) {
          journeyLegs[openLegIdx] = finalizedLeg;
        } else {
          journeyLegs = [finalizedLeg, ...journeyLegs];
        }
        activeLeg = finalizedLeg;
      }

      updatedJourney = { ...updatedJourney, status: 'ARRIVED' };
      outcomeStatus = 'arrived';
      realtimeEvents.push(
        makeRealtimeEvent(
          'journey.arrived',
          updatedJourney,
          `Vehicle ${existing.displayVehicleNumber ?? existing.vehicleNumber} arrived at ${checkpostId}.`,
          { checkpostId, occurredAt: observedAt }
        )
      );
    }
  }

  if (action.kind === 'continue' && action.updateNextLeg) {
    const prevDest = updatedJourney.declaredDestination;
    const prevExp = updatedJourney.expectedNextCheckpostId;
    const nextDest = action.nextDestination?.trim() || prevDest;
    const nextExp =
      action.nextExpectedCheckpostId !== undefined
        ? action.nextExpectedCheckpostId || null
        : prevExp;

    const nextEstimate = nextExp
      ? action.nextRouteEstimateSnapshot ??
        findLocalRouteEstimate(checkpostId, nextExp, latest.routeEstimates)
      : null;

    // Create a fresh immutable JourneyLeg for the new route leg (preserving all prior legs!)
    const nextLeg = createLegSnapshot({
      journeyId: existing.id,
      originCheckpostId: checkpostId,
      expectedDestinationCheckpostId: nextExp,
      departureAt: observedAt,
      departureTimeSource: 'inspection_completion',
      routeEstimate: nextEstimate,
      overrideDurationMinutes: action.nextEstimatedDurationMinutes,
      durationOverrideReason: action.nextDurationOverrideReason,
      driverDeclaredArrivalAt: nextExp ? action.nextExpectedArrivalAt ?? null : null,
      vehicleType: action.vehicleType,
      globalLateTolerance: latest.journeyGraceMinutes,
      nowIso: now,
    });
    journeyLegs = [nextLeg, ...journeyLegs];
    activeLeg = nextLeg;

    const modEvent: JourneyEvent = {
      id: createId('jev'),
      journeyId: existing.id,
      inspectionId,
      checkpostId,
      officerId: actorId,
      observedAt,
      eventType: 'ROUTE_MODIFIED',
      previousExpectedCheckpostId: prevExp,
      actualCheckpostId: checkpostId,
      previousDestination: prevDest,
      newDestination: nextDest,
      newExpectedCheckpostId: nextExp,
      explanation:
        action.routeUpdateReason?.trim() ||
        `Continued next leg: destination ${nextDest}${
          nextExp ? `, expected checkpoint ${nextExp}` : ' (no onward checkpoint)'
        }.`,
      createdAt: now,
    };
    journeyEvents = [...journeyEvents, modEvent];
    addedEvents.push(modEvent);

    updatedJourney = {
      ...updatedJourney,
      declaredDestination: nextDest,
      expectedNextCheckpostId: nextExp,
      expectedArrivalAt: nextLeg.effectiveExpectedArrivalAt,
      estimatedDurationMinutes: nextLeg.estimatedDurationMinutes ?? undefined,
      routeNotes: action.nextRouteNotes?.trim() || updatedJourney.routeNotes,
      officerRemarks: action.officerRemarks?.trim() || updatedJourney.officerRemarks,
      status: outcomeStatus === 'discrepancy' ? 'DISCREPANCY' : 'ACTIVE',
    };
    if (outcomeStatus !== 'discrepancy') outcomeStatus = 'updated';
    realtimeEvents.push(
      makeRealtimeEvent(
        'journey.updated',
        updatedJourney,
        `Route updated for ${updatedJourney.displayVehicleNumber ?? updatedJourney.vehicleNumber} → ${nextDest}.`,
        { checkpostId, occurredAt: observedAt }
      )
    );
  }

  if (action.kind === 'complete') {
    const completeEvent: JourneyEvent = {
      id: createId('jev'),
      journeyId: existing.id,
      inspectionId,
      checkpostId,
      officerId: actorId,
      observedAt,
      eventType: 'JOURNEY_COMPLETED',
      previousExpectedCheckpostId: existing.expectedNextCheckpostId,
      actualCheckpostId: checkpostId,
      explanation: action.closureReason.trim() || 'Journey completed.',
      createdAt: now,
    };
    journeyEvents = [...journeyEvents, completeEvent];
    addedEvents.push(completeEvent);

    updatedJourney = {
      ...updatedJourney,
      status: 'COMPLETED',
      closedAt: now,
      closureReason: action.closureReason.trim() || 'Journey completed.',
    };
    outcomeStatus = 'completed';
    realtimeEvents.push(
      makeRealtimeEvent(
        'journey.completed',
        updatedJourney,
        `Journey ${updatedJourney.id} completed for ${updatedJourney.displayVehicleNumber ?? updatedJourney.vehicleNumber}.`,
        { checkpostId, occurredAt: observedAt }
      )
    );
  }

  journeys[idx] = updatedJourney;
  return {
    journeys,
    journeyEvents,
    journeyAlerts,
    journeyLegs,
    travelTimeAnomalies,
    realtimeEvents,
    outcome: {
      status: outcomeStatus,
      journey: updatedJourney,
      leg: activeLeg,
      events: addedEvents,
      alert: createdAlert,
      travelTimeAnomaly: createdAnomaly,
    },
  };
}

export const useAppStore = create<AppStoreState>((set, get) => {
  const commitSharedData = (next: StoredSharedData) => {
    const persistError = writeSharedData(next);
    set({
      ...next,
      currentUser: syncCurrentUser(get().currentUser, next.users),
      ...(persistError ? { lastSyncError: persistError } : {}),
    });
  };

  return {
    dataMode: ENV_CONFIG.dataMode,
    sessionStatus: isBackendMode()
      ? 'idle'
      : initialSessionUser
        ? 'authenticated'
        : 'unauthenticated',
    connectionStatus: isBackendMode() ? 'disconnected' : 'connected',
    lastSyncError: null,

    currentUser: initialSessionUser,
    users: initialShared.users,
    checkPosts: initialShared.checkPosts,
    inspections: initialShared.inspections,
    incidents: initialShared.incidents,
    journeys: initialShared.journeys,
    journeyEvents: initialShared.journeyEvents,
    journeyAlerts: initialShared.journeyAlerts,
    journeyGraceMinutes: initialShared.journeyGraceMinutes,
    recentJourneyRealtimeEvents: initialShared.recentJourneyRealtimeEvents,
    routeEstimates: initialShared.routeEstimates,
    routeEstimateAudit: initialShared.routeEstimateAudit,
    journeyLegs: initialShared.journeyLegs,
    travelTimeAnomalies: initialShared.travelTimeAnomalies,
    evidenceRecords: initialShared.evidenceRecords,
    inspectionCorrections: initialShared.inspectionCorrections,
    seizureItems: initialShared.seizureItems,
    coordMessages: initialShared.coordMessages,
    auditLogs: initialShared.auditLogs,
    officerAssignments: initialShared.officerAssignments,
    reinforcementRequests: initialShared.reinforcementRequests,
    duplicateWindowMinutes: initialShared.duplicateWindowMinutes,
    anomalyConfig: initialShared.anomalyConfig,
    insightReviews: initialShared.insightReviews,
    personnelRecords: initialShared.personnelRecords,
    shiftDefinitions: initialShared.shiftDefinitions,
    roleRequirements: initialShared.roleRequirements,
    weeklyRosters: initialShared.weeklyRosters,
    rosterAssignments: initialShared.rosterAssignments,

    setSessionStatus: (sessionStatus) => set({ sessionStatus }),
    setConnectionStatus: (connectionStatus) => set({ connectionStatus }),
    setLastSyncError: (lastSyncError) => set({ lastSyncError }),
    setAuthenticatedUser: (user, status) => {
      if (!isBackendMode()) {
        writeSessionUser(user);
      }
      set({
        currentUser: user,
        sessionStatus: status ?? (user ? 'authenticated' : 'unauthenticated'),
      });
    },
    markSessionExpired: () => {
      if (!isBackendMode()) {
        writeSessionUser(null);
      } else {
        clearSensitiveBrowserStorage();
      }
      set({
        currentUser: null,
        sessionStatus: 'expired',
        lastSyncError: 'Your session has expired. Please sign in again.',
      });
    },
    hydrateBackendSnapshot: (snapshot) => {
      set({
        recordVersions: (knownVersions.current = snapshot.recordVersions ?? {}),
        users: snapshot.users,
        checkPosts: snapshot.checkPosts,
        inspections: snapshot.inspections,
        incidents: snapshot.incidents,
        journeys: snapshot.journeys,
        journeyEvents: snapshot.journeyEvents,
        journeyAlerts: snapshot.journeyAlerts,
        journeyLegs: snapshot.journeyLegs,
        travelTimeAnomalies: snapshot.travelTimeAnomalies,
        routeEstimates: snapshot.routeEstimates,
        evidenceRecords: snapshot.evidenceRecords ?? [],
        inspectionCorrections: snapshot.inspectionCorrections ?? [],
        seizureItems: snapshot.seizureItems ?? [],
        coordMessages: snapshot.coordMessages ?? [],
        auditLogs: snapshot.auditLogs ?? [],
        officerAssignments: snapshot.officerAssignments ?? [],
        reinforcementRequests: snapshot.reinforcementRequests ?? [],
        insightReviews: snapshot.insightReviews ?? {},
        ...(snapshot.journeyGraceMinutes !== undefined ? { journeyGraceMinutes: snapshot.journeyGraceMinutes } : {}),
        ...(snapshot.duplicateWindowMinutes !== undefined ? { duplicateWindowMinutes: snapshot.duplicateWindowMinutes } : {}),
        ...(snapshot.anomalyConfig ? { anomalyConfig: snapshot.anomalyConfig } : {}),
        personnelRecords: snapshot.personnelRecords ?? [],
        shiftDefinitions: snapshot.shiftDefinitions ?? DEFAULT_SHIFT_DEFINITIONS,
        roleRequirements: snapshot.roleRequirements ?? DEFAULT_ROLE_REQUIREMENTS,
        weeklyRosters: snapshot.weeklyRosters ?? [],
        rosterAssignments: snapshot.rosterAssignments ?? [],
        lastSyncError: null,
      });
    },

    login: (userId) => {
      assertDemoModeOnly('demo account picker login');
      const user = get().users.find((u) => u.id === userId) ?? null;
      if (!user) return null;
      writeSessionUser(user);
      set({ currentUser: user, sessionStatus: 'authenticated', lastSyncError: null });
      return user;
    },

    logout: () => {
      if (!isBackendMode()) {
        writeSessionUser(null);
      } else {
        clearSensitiveBrowserStorage();
      }
      set({
        currentUser: null,
        sessionStatus: 'unauthenticated',
        lastSyncError: null,
      });
    },

    updateUser: (id, patch) => {
      const actor = get().currentUser;
      if (!actor || actor.role !== 'admin') {
        return null;
      }
      const latest = readSharedData();
      const idx = latest.users.findIndex((u) => u.id === id);
      if (idx === -1) return null;

      const existing = latest.users[idx];
      const baseUpdated: User = {
        ...existing,
        ...patch,
        id: existing.id,
      };

      let nextUsers = [...latest.users];
      nextUsers[idx] = baseUpdated;
      let nextCheckPosts = latest.checkPosts;

      if ('checkPostId' in patch) {
        const synced = syncUserCheckPost(
          nextUsers,
          latest.checkPosts,
          existing.id,
          patch.checkPostId
        );
        nextUsers = synced.users;
        nextCheckPosts = synced.checkPosts;
      }

      const next: StoredSharedData = {
        ...latest,
        users: nextUsers,
        checkPosts: nextCheckPosts,
      };
      commitSharedData(next);
      return nextUsers[idx];
    },

    addInspection: (input) => {
      const latest = readSharedData();
      const record: Inspection = {
        ...input,
        id: input.id ?? createId('ins'),
        refNo: input.refNo ?? generateInspectionRefNo(latest.inspections),
        createdAt: input.createdAt ?? new Date().toISOString(),
      };
      const next: StoredSharedData = {
        ...latest,
        inspections: [record, ...latest.inspections],
      };
      commitSharedData(next);
      return record;
    },

    recordJourneyArrival: ({ checkpostId, inspectionId, ...action }) => {
      const latest = readSharedData();
      const journey = latest.journeys.find((j) => j.id === action.journeyId);
      const actor = get().currentUser;
      if (!journey || !actor) return null;
      const mutated = applyJourneyMutation(
        latest,
        actor.id,
        new Date().toISOString(),
        checkpostId,
        journey.displayVehicleNumber ?? journey.vehicleNumber,
        inspectionId ?? null,
        { ...action, kind: 'continue' }
      );
      commitSharedData({
        ...latest,
        journeys: mutated.journeys,
        journeyEvents: mutated.journeyEvents,
        journeyAlerts: mutated.journeyAlerts,
        journeyLegs: mutated.journeyLegs,
        travelTimeAnomalies: mutated.travelTimeAnomalies,
        recentJourneyRealtimeEvents: prependRealtimeEvents(latest.recentJourneyRealtimeEvents, mutated.realtimeEvents),
      });
      return mutated.outcome;
    },

    attachOcrReview: ({ inspectionId, review }) => {
      const latest = readSharedData();
      const inspection = latest.inspections.find((i) => i.id === inspectionId);
      const actor = get().currentUser;
      if (!inspection || !actor) return null;
      const saved: OcrReviewRecord = { ...review, id: createId('ocr'), reviewedBy: actor.id, reviewedAt: new Date().toISOString() };
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: saved.reviewedAt,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'ocr_review',
        entityId: inspection.id,
        checkPostId: inspection.checkPostId,
        action: 'ocr.reviewed',
        summary: `Local OCR review (${saved.docType}) added to ${inspection.refNo} (not government-verified; sensitive values omitted).`,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        inspections: latest.inspections.map((i) => (i.id === inspectionId ? { ...i, ocrReviews: [...(i.ocrReviews ?? []), saved] } : i)),
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return saved;
    },

    acknowledgeDuplicateInspection: ({ inspectionId, ack }) => {
      const latest = readSharedData();
      const inspection = latest.inspections.find((i) => i.id === inspectionId);
      const actor = get().currentUser;
      if (!inspection || !actor) return null;
      if (inspection.duplicateReview) throw new Error('This inspection already has a duplicate acknowledgement.');
      const saved: DuplicateReviewAcknowledgement = { ...ack, acknowledgedBy: actor.id, acknowledgedAt: new Date().toISOString() };
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: saved.acknowledgedAt,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'inspection',
        entityId: inspection.id,
        checkPostId: inspection.checkPostId,
        action: 'inspection.duplicate_acknowledged',
        summary: `Repeat-vehicle notice acknowledged on ${inspection.refNo}.`,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        inspections: latest.inspections.map((i) => (i.id === inspectionId ? { ...i, duplicateReview: saved } : i)),
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return saved;
    },

    submitInspection: ({ inspection: input, incident: incidentInput, journeyAction }) => {
      const latest = readSharedData();
      const createdAt = input.createdAt ?? new Date().toISOString();
      const actorId = get().currentUser?.id ?? input.officerId ?? 'system';
      const inspectionRecord: Inspection = {
        ...input,
        id: input.id ?? createId('ins'),
        refNo: input.refNo ?? generateInspectionRefNo(latest.inspections),
        createdAt,
      };

      let incidentRecord: Incident | null = null;
      if (incidentInput) {
        const defaultTimeline: TimelineEntry[] = [
          {
            time: createdAt,
            userId: actorId,
            action: 'Incident reported',
            note: 'Logged as suspected violation pending officer review.',
          },
        ];
        incidentRecord = {
          ...incidentInput,
          id: incidentInput.id ?? createId('inc'),
          inspectionId: inspectionRecord.id,
          checkPostId: inspectionRecord.checkPostId,
          createdAt,
          timeline:
            incidentInput.timeline && incidentInput.timeline.length > 0
              ? incidentInput.timeline
              : defaultTimeline,
        };
      }

      let journeys = latest.journeys;
      let journeyEvents = latest.journeyEvents;
      let journeyAlerts = latest.journeyAlerts;
      let journeyLegs = latest.journeyLegs;
      let travelTimeAnomalies = latest.travelTimeAnomalies;
      let recentJourneyRealtimeEvents = latest.recentJourneyRealtimeEvents;
      let journeyOutcome: JourneyActionOutcome | undefined;

      if (journeyAction) {
        const mutated = applyJourneyMutation(
          latest,
          actorId,
          createdAt,
          inspectionRecord.checkPostId,
          inspectionRecord.vehicleNo,
          inspectionRecord.id,
          journeyAction
        );
        journeys = mutated.journeys;
        journeyEvents = mutated.journeyEvents;
        journeyAlerts = mutated.journeyAlerts;
        journeyLegs = mutated.journeyLegs;
        travelTimeAnomalies = mutated.travelTimeAnomalies;
        recentJourneyRealtimeEvents = prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          mutated.realtimeEvents
        );
        journeyOutcome = mutated.outcome;
      }

      const meaningfulDocs = (inspectionRecord.documents ?? []).filter(
        isMeaningfulDocumentCheck
      );
      const docAuditEntries: AuditLogEntry[] = [];
      const actorRole = get().currentUser?.role ?? 'officer';
      const auditSource = 'demo_local';
      if (meaningfulDocs.length > 0) {
        docAuditEntries.push({
          id: createId('aud'),
          time: createdAt,
          actorId,
          actorRole,
          entityType: 'inspection',
          entityId: inspectionRecord.id,
          checkPostId: inspectionRecord.checkPostId,
          action: 'documents.recorded',
          summary: `Officer-recorded relevant document checks on ${inspectionRecord.refNo}: ${summarizeDocumentChecksForAudit(meaningfulDocs)} (not government-verified; raw numbers omitted from audit summary).`,
          source: auditSource,
        });
      }
      if (inspectionRecord.ocrReviews && inspectionRecord.ocrReviews.length > 0) {
        for (const rev of inspectionRecord.ocrReviews) {
          const confirmedCount = rev.fields.filter((f) => f.decision === 'confirmed').length;
          const editedCount = rev.fields.filter((f) => f.decision === 'edited').length;
          const rejectedCount = rev.fields.filter((f) => f.decision === 'rejected').length;
          docAuditEntries.push({
            id: createId('aud'),
            time: rev.reviewedAt || createdAt,
            actorId: rev.reviewedBy || actorId,
            actorRole,
            entityType: 'ocr_review',
            entityId: inspectionRecord.id,
            checkPostId: inspectionRecord.checkPostId,
            action: 'ocr.reviewed',
            summary: `Local OCR review (${rev.docType}) on ${inspectionRecord.refNo}: ${confirmedCount} confirmed, ${editedCount} edited, ${rejectedCount} rejected (${rev.assetMode}; not govt-verified; sensitive values omitted).`,
            source: auditSource,
          });
        }
      }
      if (inspectionRecord.consistencyObservations && inspectionRecord.consistencyObservations.length > 0) {
        const dismissed = inspectionRecord.consistencyObservations.filter((o) => o.status === 'dismissed').length;
        const corrected = inspectionRecord.consistencyObservations.filter((o) => o.status === 'corrected').length;
        docAuditEntries.push({
          id: createId('aud'),
          time: createdAt,
          actorId,
          actorRole,
          entityType: 'ocr_review',
          entityId: inspectionRecord.id,
          checkPostId: inspectionRecord.checkPostId,
          action: 'consistency.reviewed',
          summary: `Inspection consistency checks on ${inspectionRecord.refNo}: ${inspectionRecord.consistencyObservations.length} observation(s) (${corrected} corrected, ${dismissed} dismissed).`,
          source: auditSource,
        });
      }
      if (inspectionRecord.duplicateReview) {
        docAuditEntries.push({
          id: createId('aud'),
          time: inspectionRecord.duplicateReview.acknowledgedAt || createdAt,
          actorId: inspectionRecord.duplicateReview.acknowledgedBy || actorId,
          actorRole,
          entityType: 'inspection',
          entityId: inspectionRecord.id,
          checkPostId: inspectionRecord.checkPostId,
          action: 'inspection.duplicate_acknowledged',
          summary: `Duplicate window review (${inspectionRecord.duplicateReview.windowMinutes}m, ${inspectionRecord.duplicateReview.classification}) acknowledged on ${inspectionRecord.refNo} vs ${inspectionRecord.duplicateReview.previousRefNos.join(', ')}.`,
          reason: inspectionRecord.duplicateReview.remark,
          source: auditSource,
        });
      }
      if (inspectionRecord.inspectionMode) {
        const cashDesc = inspectionRecord.cashCheckStatus ?? (inspectionRecord.cashAmount === null ? 'not_checked' : inspectionRecord.cashAmount > 0 ? 'cash_found' : 'checked_none');
        const findingsDesc = inspectionRecord.quickFindings?.length
          ? inspectionRecord.quickFindings.join(', ')
          : 'none';
        docAuditEntries.push({
          id: createId('aud'),
          time: createdAt,
          actorId,
          actorRole,
          entityType: 'inspection',
          entityId: inspectionRecord.id,
          checkPostId: inspectionRecord.checkPostId,
          action: 'inspection.submitted',
          summary: `Inspection ${inspectionRecord.refNo} submitted via ${inspectionRecord.inspectionMode} mode (cash=${cashDesc}; findings=${findingsDesc}; result=${inspectionRecord.result}).`,
          source: auditSource,
        });
      }

      const next: StoredSharedData = {
        ...latest,
        inspections: [inspectionRecord, ...latest.inspections],
        incidents: incidentRecord
          ? [incidentRecord, ...latest.incidents]
          : latest.incidents,
        journeys,
        journeyEvents,
        journeyAlerts,
        journeyLegs,
        travelTimeAnomalies,
        recentJourneyRealtimeEvents,
        auditLogs: [...docAuditEntries, ...latest.auditLogs].slice(0, 500),
      };
      commitSharedData(next);
      return {
        inspection: inspectionRecord,
        incident: incidentRecord,
        journeyOutcome,
      };
    },

    addIncident: (input) => {
      const latest = readSharedData();
      const createdAt = input.createdAt ?? new Date().toISOString();
      const actorId = get().currentUser?.id ?? 'system';
      const defaultTimeline: TimelineEntry[] = [
        {
          time: createdAt,
          userId: actorId,
          action: 'Incident reported',
          note: 'Logged as suspected violation pending officer review.',
        },
      ];
      const record: Incident = {
        ...input,
        id: input.id ?? createId('inc'),
        createdAt,
        timeline:
          input.timeline && input.timeline.length > 0
            ? input.timeline
            : defaultTimeline,
      };
      const next: StoredSharedData = {
        ...latest,
        incidents: [record, ...latest.incidents],
      };
      commitSharedData(next);
      return record;
    },

    updateIncident: (id, patch, timelineEntry) => {
      const actor = get().currentUser;
      if (!actor || (actor.role !== 'supervisor' && actor.role !== 'admin')) {
        return null;
      }
      const latest = readSharedData();
      const idx = latest.incidents.findIndex((inc) => inc.id === id);
      if (idx === -1) return null;

      const existing = latest.incidents[idx];
      const now = new Date().toISOString();
      const actorId = timelineEntry?.userId ?? get().currentUser?.id ?? 'system';

      const baseTimeline = patch.timeline ?? existing.timeline;
      const appendedEntries: TimelineEntry[] = [];

      if (timelineEntry) {
        appendedEntries.push({
          time: timelineEntry.time ?? now,
          userId: actorId,
          action: timelineEntry.action,
          note: timelineEntry.note,
        });
      } else if (!patch.timeline) {
        if (patch.assignedTo !== undefined && patch.assignedTo !== existing.assignedTo) {
          const assignee = latest.users.find((u) => u.id === patch.assignedTo);
          appendedEntries.push({
            time: now,
            userId: actorId,
            action: assignee
              ? `Assigned to ${assignee.name}`
              : patch.assignedTo
                ? `Assigned to ${patch.assignedTo}`
                : 'Assignment cleared',
          });
        }
        if (patch.status !== undefined && patch.status !== existing.status) {
          appendedEntries.push({
            time: now,
            userId: actorId,
            action: `Status changed to ${patch.status}`,
          });
        }
      }

      const updated: Incident = {
        ...existing,
        ...patch,
        id: existing.id,
        timeline: [...baseTimeline, ...appendedEntries],
      };

      const nextIncidents = [...latest.incidents];
      nextIncidents[idx] = updated;

      const auditAdditions: AuditLogEntry[] = appendedEntries.map((ev) => ({
        id: createId('aud'),
        time: ev.time,
        actorId: ev.userId,
        actorRole: get().currentUser?.role ?? 'system',
        entityType: 'incident',
        entityId: updated.id,
        checkPostId: updated.checkPostId,
        action:
          ev.action.toLowerCase().includes('closed')
            ? 'incident.closed'
            : ev.action.toLowerCase().includes('supervisory')
              ? 'incident.supervisory_note'
              : 'incident.updated',
        summary: `${updated.id}: ${ev.action}`,
        previousValue:
          patch.status !== undefined && patch.status !== existing.status
            ? existing.status
            : undefined,
        newValue:
          patch.status !== undefined && patch.status !== existing.status
            ? patch.status
            : undefined,
        reason: ev.note,
        source: 'demo_local',
      }));

      const next: StoredSharedData = {
        ...latest,
        incidents: nextIncidents,
        auditLogs: [...auditAdditions, ...latest.auditLogs].slice(0, 500),
      };
      commitSharedData(next);
      return updated;
    },

    addCheckPost: (input) => {
      const actor = get().currentUser;
      if (!actor || actor.role !== 'admin') {
        throw new Error('Unauthorized: Only administrators can add check posts.');
      }
      const latest = readSharedData();
      const id = input.id ?? createId('cp');
      const now = new Date().toISOString();
      const officerIds = Array.from(new Set(input.officerIds ?? []));
      const record: CheckPost = {
        ...input,
        id,
        officerIds,
        verificationStatus: input.verificationStatus ?? 'unverified',
        updatedAt: input.updatedAt ?? now,
        updatedBy: input.updatedBy ?? actor?.id ?? 'system',
      };
      const synced = syncCheckPostAssignment(
        latest.users,
        [...latest.checkPosts, record],
        id,
        officerIds
      );
      const createAudit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor?.id ?? 'system',
        actorRole: actor?.role ?? 'admin',
        entityType: 'check_post',
        entityId: id,
        checkPostId: id,
        action: 'check_post.created',
        summary: `Created ${record.deploymentType ?? 'permanent'} checkpost "${record.name}" (${record.policeStation}, strength: ${record.requiredPersonnelStrength ?? 2}).`,
        newValue: `${record.status} | ${record.operationalStartDate ?? '—'}..${record.operationalEndDate ?? 'open'}`,
        source: 'demo_local',
      };
      const next: StoredSharedData = {
        ...latest,
        users: synced.users,
        checkPosts: synced.checkPosts,
        auditLogs: [createAudit, ...latest.auditLogs].slice(0, 500),
      };
      commitSharedData(next);
      return synced.checkPosts[synced.checkPosts.length - 1];
    },

    updateCheckPost: (id, patch) => {
      const actor = get().currentUser;
      if (!actor || actor.role !== 'admin') {
        return null;
      }
      const latest = readSharedData();
      const idx = latest.checkPosts.findIndex((cp) => cp.id === id);
      if (idx === -1) return null;

      const existing = latest.checkPosts[idx];
      const now = new Date().toISOString();
      const coordsChanged =
        (patch.lat !== undefined && patch.lat !== existing.lat) ||
        (patch.lng !== undefined && patch.lng !== existing.lng);
      const updated: CheckPost = {
        ...existing,
        ...patch,
        id,
        officerIds: patch.officerIds ?? existing.officerIds,
        verificationStatus:
          patch.verificationStatus ??
          (coordsChanged && existing.verificationStatus === 'demo_placeholder'
            ? 'unverified'
            : existing.verificationStatus),
        updatedAt: patch.updatedAt ?? now,
        updatedBy: patch.updatedBy ?? actor?.id ?? 'system',
      };

      let nextCheckPosts = [...latest.checkPosts];
      nextCheckPosts[idx] = updated;
      let nextUsers = latest.users;

      if (patch.officerIds !== undefined) {
        const synced = syncCheckPostAssignment(
          latest.users,
          nextCheckPosts,
          id,
          patch.officerIds
        );
        nextUsers = synced.users;
        nextCheckPosts = synced.checkPosts;
      }

      const statusChanged = patch.status !== undefined && patch.status !== existing.status;
      const updateAudit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor?.id ?? 'system',
        actorRole: actor?.role ?? 'admin',
        entityType: 'check_post',
        entityId: id,
        checkPostId: id,
        action: statusChanged
          ? updated.status === 'active'
            ? 'check_post.activated'
            : 'check_post.deactivated'
          : 'check_post.updated',
        summary: statusChanged
          ? `Checkpost "${updated.name}" marked ${updated.status}.`
          : `Updated checkpost "${updated.name}" (${updated.deploymentType ?? 'permanent'}, strength: ${updated.requiredPersonnelStrength ?? 2}).`,
        previousValue: statusChanged ? existing.status : existing.name,
        newValue: statusChanged ? updated.status : updated.name,
        source: 'demo_local',
      };
      const next: StoredSharedData = {
        ...latest,
        users: nextUsers,
        checkPosts: nextCheckPosts,
        auditLogs: [updateAudit, ...latest.auditLogs].slice(0, 500),
      };
      commitSharedData(next);
      return nextCheckPosts[idx];
    },

    startJourney: (input) => {
      const latest = readSharedData();
      const actorId = input.officerId ?? get().currentUser?.id ?? 'system';
      const observedAt = input.observedAt ?? new Date().toISOString();
      const mutated = applyJourneyMutation(
        latest,
        actorId,
        observedAt,
        input.originCheckpostId,
        input.vehicleNumber,
        input.inspectionId ?? null,
        {
          kind: 'start',
          payload: {
            id: input.id,
            vehicleNumber: input.vehicleNumber,
            origin: input.origin,
            declaredDestination: input.declaredDestination,
            purposeOfTravel: input.purposeOfTravel,
            expectedNextCheckpostId: input.expectedNextCheckpostId,
            expectedArrivalAt: input.expectedArrivalAt,
            estimatedDurationMinutes: input.estimatedDurationMinutes,
            routeNotes: input.routeNotes,
            passengerCount: input.passengerCount,
            officerRemarks: input.officerRemarks,
            vehicleType: input.vehicleType,
            driverDeclaredArrivalAt: input.driverDeclaredArrivalAt,
            routeEstimateSnapshot: input.routeEstimateSnapshot,
            durationOverrideReason: input.durationOverrideReason,
            departureTimeSource: input.departureTimeSource,
          },
        }
      );
      if (mutated.outcome.status === 'created') {
        commitSharedData({
          ...latest,
          journeys: mutated.journeys,
          journeyEvents: mutated.journeyEvents,
          journeyAlerts: mutated.journeyAlerts,
          journeyLegs: mutated.journeyLegs,
          travelTimeAnomalies: mutated.travelTimeAnomalies,
          recentJourneyRealtimeEvents: prependRealtimeEvents(
            latest.recentJourneyRealtimeEvents,
            mutated.realtimeEvents
          ),
        });
      }
      return mutated.outcome;
    },

    updateJourneyRoute: (input) => {
      const latest = readSharedData();
      const idx = latest.journeys.findIndex((j) => j.id === input.journeyId);
      if (idx === -1) {
        return { status: 'not_found', journey: null, leg: null, events: [], alert: null, travelTimeAnomaly: null };
      }
      const existing = latest.journeys[idx];
      const now = new Date().toISOString();
      const actorId = get().currentUser?.id ?? 'system';
      const nextDest = input.declaredDestination?.trim() || existing.declaredDestination;
      const nextPurpose = input.purposeOfTravel?.trim() || existing.purposeOfTravel;
      const nextExp = input.expectedNextCheckpostId || null;
      const matchedEstimate = nextExp
        ? findLocalRouteEstimate(input.checkpostId, nextExp, latest.routeEstimates)
        : null;

      const newLeg = createLegSnapshot({
        journeyId: existing.id,
        originCheckpostId: input.checkpostId,
        expectedDestinationCheckpostId: nextExp,
        departureAt: now,
        departureTimeSource: 'recorded_departure',
        routeEstimate: matchedEstimate,
        overrideDurationMinutes: input.estimatedDurationMinutes,
        durationOverrideReason: input.reason,
        driverDeclaredArrivalAt: nextExp ? input.expectedArrivalAt ?? null : null,
        globalLateTolerance: latest.journeyGraceMinutes,
        nowIso: now,
      });

      const modEvent: JourneyEvent = {
        id: createId('jev'),
        journeyId: existing.id,
        inspectionId: null,
        checkpostId: input.checkpostId,
        officerId: actorId,
        observedAt: now,
        eventType: 'ROUTE_MODIFIED',
        previousExpectedCheckpostId: existing.expectedNextCheckpostId,
        actualCheckpostId: input.checkpostId,
        previousDestination: existing.declaredDestination,
        newDestination: nextDest,
        newExpectedCheckpostId: nextExp,
        explanation: input.reason.trim(),
        createdAt: now,
      };

      const updated: VehicleJourney = {
        ...existing,
        declaredDestination: nextDest,
        purposeOfTravel: nextPurpose,
        expectedNextCheckpostId: nextExp,
        expectedArrivalAt: newLeg.effectiveExpectedArrivalAt,
        estimatedDurationMinutes: newLeg.estimatedDurationMinutes ?? undefined,
        routeNotes: input.routeNotes?.trim() || existing.routeNotes,
        status: existing.status === 'OVERDUE' ? 'ACTIVE' : existing.status,
        updatedAt: now,
      };

      const nextJourneys = [...latest.journeys];
      nextJourneys[idx] = updated;
      const rt = makeRealtimeEvent(
        'journey.updated',
        updated,
        `Declared route modified for ${updated.displayVehicleNumber ?? updated.vehicleNumber}: ${nextDest}.`,
        { checkpostId: input.checkpostId, occurredAt: now }
      );

      commitSharedData({
        ...latest,
        journeys: nextJourneys,
        journeyLegs: [newLeg, ...latest.journeyLegs],
        journeyEvents: [...latest.journeyEvents, modEvent],
        recentJourneyRealtimeEvents: prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          [rt]
        ),
      });

      return { status: 'updated', journey: updated, leg: newLeg, events: [modEvent], alert: null, travelTimeAnomaly: null };
    },

    acknowledgeJourneyDiscrepancy: (input) => {
      const latest = readSharedData();
      const jIdx = latest.journeys.findIndex((j) => j.id === input.journeyId);
      if (jIdx === -1) return null;
      const journey = latest.journeys[jIdx];
      const now = new Date().toISOString();
      const actorId = get().currentUser?.id ?? 'system';

      let alertIdx = input.alertId
        ? latest.journeyAlerts.findIndex((a) => a.id === input.alertId)
        : latest.journeyAlerts.findIndex(
            (a) =>
              a.journeyId === input.journeyId &&
              a.alertType === 'ROUTE_DISCREPANCY' &&
              a.status === 'OPEN'
          );

      const nextAlerts = [...latest.journeyAlerts];
      let targetAlert: JourneyAlert;

      if (alertIdx >= 0) {
        targetAlert = {
          ...nextAlerts[alertIdx],
          status: 'ACKNOWLEDGED',
          driverExplanation: input.explanation.trim(),
          flaggedForSupervisoryReview:
            input.flagForSupervisoryReview ??
            nextAlerts[alertIdx].flaggedForSupervisoryReview,
        };
        nextAlerts[alertIdx] = targetAlert;
      } else {
        targetAlert = {
          id: createId('jal'),
          journeyId: journey.id,
          vehicleNumber: journey.vehicleNumber,
          alertType: 'ROUTE_DISCREPANCY',
          expectedCheckpostId: journey.expectedNextCheckpostId,
          actualCheckpostId: input.checkpostId,
          expectedArrivalAt: journey.expectedArrivalAt,
          observedAt: now,
          status: 'ACKNOWLEDGED',
          driverExplanation: input.explanation.trim(),
          flaggedForSupervisoryReview: Boolean(input.flagForSupervisoryReview),
          reviewedBy: null,
          reviewedAt: null,
          resolutionNotes: null,
          createdAt: now,
        };
        nextAlerts.unshift(targetAlert);
      }

      const ackEvent: JourneyEvent = {
        id: createId('jev'),
        journeyId: journey.id,
        inspectionId: null,
        checkpostId: input.checkpostId,
        officerId: actorId,
        observedAt: now,
        eventType: 'DISCREPANCY_ACKNOWLEDGED',
        previousExpectedCheckpostId: targetAlert.expectedCheckpostId,
        actualCheckpostId: input.checkpostId,
        explanation: `Driver explanation: ${input.explanation.trim()}${
          input.flagForSupervisoryReview ? ' (Flagged for supervisory review.)' : ''
        }`,
        createdAt: now,
      };

      const rt = makeRealtimeEvent(
        'journey.updated',
        journey,
        `Discrepancy acknowledged for ${journey.displayVehicleNumber ?? journey.vehicleNumber}.`,
        { alertId: targetAlert.id, checkpostId: input.checkpostId, occurredAt: now }
      );

      commitSharedData({
        ...latest,
        journeyAlerts: nextAlerts,
        journeyEvents: [...latest.journeyEvents, ackEvent],
        recentJourneyRealtimeEvents: prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          [rt]
        ),
      });

      return targetAlert;
    },

    completeJourney: (input) => {
      const latest = readSharedData();
      const idx = latest.journeys.findIndex((j) => j.id === input.journeyId);
      if (idx === -1) {
        return { status: 'not_found', journey: null, events: [], alert: null };
      }
      const existing = latest.journeys[idx];
      const now = new Date().toISOString();
      const actorId = get().currentUser?.id ?? 'system';
      const event: JourneyEvent = {
        id: createId('jev'),
        journeyId: existing.id,
        inspectionId: null,
        checkpostId: input.checkpostId,
        officerId: actorId,
        observedAt: now,
        eventType: 'JOURNEY_COMPLETED',
        previousExpectedCheckpostId: existing.expectedNextCheckpostId,
        actualCheckpostId: input.checkpostId,
        explanation: input.closureReason.trim(),
        createdAt: now,
      };
      const updated: VehicleJourney = {
        ...existing,
        status: 'COMPLETED',
        lastSeenAt: now,
        lastSeenCheckpostId: input.checkpostId,
        closedAt: now,
        closureReason: input.closureReason.trim(),
        updatedAt: now,
      };
      const nextJourneys = [...latest.journeys];
      nextJourneys[idx] = updated;
      const rt = makeRealtimeEvent(
        'journey.completed',
        updated,
        `Journey ${updated.id} completed for ${updated.displayVehicleNumber ?? updated.vehicleNumber}.`,
        { checkpostId: input.checkpostId, occurredAt: now }
      );
      commitSharedData({
        ...latest,
        journeys: nextJourneys,
        journeyEvents: [...latest.journeyEvents, event],
        recentJourneyRealtimeEvents: prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          [rt]
        ),
      });
      return { status: 'completed', journey: updated, events: [event], alert: null };
    },

    cancelJourney: (input) => {
      const latest = readSharedData();
      const idx = latest.journeys.findIndex((j) => j.id === input.journeyId);
      if (idx === -1) {
        return { status: 'not_found', journey: null, events: [], alert: null };
      }
      const existing = latest.journeys[idx];
      const now = new Date().toISOString();
      const actorId = get().currentUser?.id ?? 'system';
      const event: JourneyEvent = {
        id: createId('jev'),
        journeyId: existing.id,
        inspectionId: null,
        checkpostId: input.checkpostId,
        officerId: actorId,
        observedAt: now,
        eventType: 'JOURNEY_CANCELLED',
        previousExpectedCheckpostId: existing.expectedNextCheckpostId,
        actualCheckpostId: input.checkpostId,
        explanation: input.closureReason.trim(),
        createdAt: now,
      };
      const updated: VehicleJourney = {
        ...existing,
        status: 'CANCELLED',
        closedAt: now,
        closureReason: input.closureReason.trim(),
        updatedAt: now,
      };
      const nextJourneys = [...latest.journeys];
      nextJourneys[idx] = updated;
      const rt = makeRealtimeEvent(
        'journey.updated',
        updated,
        `Journey ${updated.id} cancelled for ${updated.displayVehicleNumber ?? updated.vehicleNumber}.`,
        { checkpostId: input.checkpostId, occurredAt: now }
      );
      commitSharedData({
        ...latest,
        journeys: nextJourneys,
        journeyEvents: [...latest.journeyEvents, event],
        recentJourneyRealtimeEvents: prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          [rt]
        ),
      });
      return { status: 'updated', journey: updated, events: [event], alert: null };
    },

    reviewJourneyAlert: (input) => {
      const latest = readSharedData();
      const aIdx = latest.journeyAlerts.findIndex((a) => a.id === input.alertId);
      if (aIdx === -1) return null;
      const existingAlert = latest.journeyAlerts[aIdx];
      const now = new Date().toISOString();
      const actorId = get().currentUser?.id ?? 'system';

      const updatedAlert: JourneyAlert = {
        ...existingAlert,
        status: input.status,
        reviewedBy: actorId,
        reviewedAt: now,
        resolutionNotes: input.resolutionNotes.trim(),
      };
      const nextAlerts = [...latest.journeyAlerts];
      nextAlerts[aIdx] = updatedAlert;

      const jIdx = latest.journeys.findIndex((j) => j.id === existingAlert.journeyId);
      const nextJourneys = [...latest.journeys];
      let journeyForEvent: VehicleJourney | null = null;
      if (jIdx !== -1) {
        const j = nextJourneys[jIdx];
        journeyForEvent = j;
        if (
          input.status === 'RESOLVED' &&
          j.status === 'DISCREPANCY' &&
          existingAlert.alertType === 'ROUTE_DISCREPANCY'
        ) {
          journeyForEvent = { ...j, status: 'ARRIVED', updatedAt: now };
          nextJourneys[jIdx] = journeyForEvent;
        }
      }

      const reviewEvent: JourneyEvent = {
        id: createId('jev'),
        journeyId: existingAlert.journeyId,
        inspectionId: null,
        checkpostId:
          existingAlert.actualCheckpostId ??
          existingAlert.expectedCheckpostId ??
          'command',
        officerId: actorId,
        observedAt: now,
        eventType: 'ALERT_REVIEWED',
        previousExpectedCheckpostId: existingAlert.expectedCheckpostId,
        actualCheckpostId: existingAlert.actualCheckpostId,
        explanation: `Supervisory review: ${input.status}. ${input.resolutionNotes.trim()}`,
        createdAt: now,
      };

      const rtEvents: JourneyRealtimeEvent[] = journeyForEvent
        ? [
            makeRealtimeEvent(
              'journey.alert.reviewed',
              journeyForEvent,
              `Alert ${updatedAlert.id} marked ${input.status} for ${journeyForEvent.displayVehicleNumber ?? journeyForEvent.vehicleNumber}.`,
              { alertId: updatedAlert.id, occurredAt: now }
            ),
          ]
        : [];

      // Sync any linked TravelTimeAnomaly so alert queue and TTAD panel stay consistent
      const nextAnomalies = latest.travelTimeAnomalies.map((an) =>
        an.journeyId === existingAlert.journeyId &&
        an.anomalyType === existingAlert.alertType &&
        an.reviewStatus !== 'RESOLVED'
          ? {
              ...an,
              reviewStatus: input.status,
              reviewedBy: actorId,
              resolutionNotes: input.resolutionNotes.trim(),
              resolvedAt: input.status === 'RESOLVED' ? now : an.resolvedAt,
            }
          : an
      );
      const touchedLegIds = new Set(
        nextAnomalies
          .filter(
            (an) =>
              an.journeyId === existingAlert.journeyId &&
              an.anomalyType === existingAlert.alertType
          )
          .map((an) => an.journeyLegId)
      );
      const nextLegs =
        touchedLegIds.size > 0
          ? latest.journeyLegs.map((leg) =>
              touchedLegIds.has(leg.id)
                ? { ...leg, reviewedBy: actorId, reviewedAt: now, updatedAt: now }
                : leg
            )
          : latest.journeyLegs;

      commitSharedData({
        ...latest,
        journeys: nextJourneys,
        journeyAlerts: nextAlerts,
        journeyLegs: nextLegs,
        travelTimeAnomalies: nextAnomalies,
        journeyEvents: [...latest.journeyEvents, reviewEvent],
        recentJourneyRealtimeEvents: prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          rtEvents
        ),
      });

      return updatedAlert;
    },

    detectOverdueJourneys: (graceMinutesOverride) => {
      const latest = readSharedData();
      const grace = graceMinutesOverride ?? latest.journeyGraceMinutes;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const nextJourneys = [...latest.journeys];
      const nextEvents = [...latest.journeyEvents];
      const nextAlerts = [...latest.journeyAlerts];
      const newAlerts: JourneyAlert[] = [];
      const newRtEvents: JourneyRealtimeEvent[] = [];

      for (let i = 0; i < nextJourneys.length; i += 1) {
        const j = nextJourneys[i];
        if (j.status !== 'ACTIVE' || !isJourneyOverdue(j, nowMs, grace)) continue;

        const hasOpenOverdueAlert = nextAlerts.some(
          (a) =>
            a.journeyId === j.id &&
            a.alertType === 'OVERDUE_ARRIVAL' &&
            a.status !== 'RESOLVED'
        );
        if (hasOpenOverdueAlert) continue;

        const alert: JourneyAlert = {
          id: createId('jal'),
          journeyId: j.id,
          vehicleNumber: j.vehicleNumber,
          alertType: 'OVERDUE_ARRIVAL',
          expectedCheckpostId: j.expectedNextCheckpostId,
          actualCheckpostId: null,
          expectedArrivalAt: j.expectedArrivalAt,
          observedAt: nowIso,
          status: 'OPEN',
          driverExplanation: null,
          flaggedForSupervisoryReview: false,
          reviewedBy: null,
          reviewedAt: null,
          resolutionNotes: null,
          createdAt: nowIso,
        };
        const ev: JourneyEvent = {
          id: createId('jev'),
          journeyId: j.id,
          inspectionId: null,
          checkpostId: j.expectedNextCheckpostId ?? j.lastSeenCheckpostId,
          officerId: 'system',
          observedAt: nowIso,
          eventType: 'JOURNEY_OVERDUE',
          previousExpectedCheckpostId: j.expectedNextCheckpostId,
          actualCheckpostId: null,
          explanation: `No arrival recorded within ${grace} min grace period after expected arrival. Missing record does not establish actual vehicle location.`,
          createdAt: nowIso,
        };

        nextJourneys[i] = { ...j, status: 'OVERDUE', updatedAt: nowIso };
        nextAlerts.unshift(alert);
        nextEvents.push(ev);
        newAlerts.push(alert);
        newRtEvents.push(
          makeRealtimeEvent(
            'journey.overdue',
            nextJourneys[i],
            `Overdue arrival alert for ${j.displayVehicleNumber ?? j.vehicleNumber} (expected ${j.expectedNextCheckpostId}).`,
            { alertId: alert.id, occurredAt: nowIso }
          )
        );
      }

      if (newAlerts.length > 0) {
        commitSharedData({
          ...latest,
          journeys: nextJourneys,
          journeyEvents: nextEvents,
          journeyAlerts: nextAlerts,
          recentJourneyRealtimeEvents: prependRealtimeEvents(
            latest.recentJourneyRealtimeEvents,
            newRtEvents
          ),
        });
      }

      return newAlerts;
    },

    setJourneyGraceMinutes: (minutes) => {
      const clamped = Math.max(0, Math.min(480, Math.round(minutes)));
      const latest = readSharedData();
      commitSharedData({
        ...latest,
        journeyGraceMinutes: clamped,
      });
    },

    upsertRouteEstimate: (estimate, action, reason) => {
      const latest = readSharedData();
      const now = new Date().toISOString();
      const actorId = get().currentUser?.id ?? 'system';
      const idx = latest.routeEstimates.findIndex(
        (e) =>
          e.originCheckpostId === estimate.originCheckpostId &&
          e.destinationCheckpostId === estimate.destinationCheckpostId
      );
      const previous = idx >= 0 ? latest.routeEstimates[idx] : null;
      const saved: CheckpostRouteEstimate = {
        ...estimate,
        id: previous?.id ?? estimate.id,
        configuredBy:
          estimate.source === 'admin_configured' ? actorId : estimate.configuredBy,
      };
      const nextEstimates = [...latest.routeEstimates];
      if (idx >= 0) nextEstimates[idx] = saved;
      else nextEstimates.unshift(saved);

      const auditEntry: RouteEstimateAuditEntry = {
        id: createId('raud'),
        routeEstimateId: saved.id,
        originCheckpostId: saved.originCheckpostId,
        destinationCheckpostId: saved.destinationCheckpostId,
        action,
        previousDistanceKm: previous?.roadDistanceKm ?? null,
        previousDurationMinutes: previous?.estimatedDurationMinutes ?? null,
        newDistanceKm: saved.roadDistanceKm,
        newDurationMinutes: saved.estimatedDurationMinutes,
        source: saved.source,
        reason:
          reason?.trim() ||
          saved.overrideReason ||
          `Route estimate ${action.toLowerCase()} (${saved.source}).`,
        actorId,
        createdAt: now,
      };

      const rtEvent: JourneyRealtimeEvent = {
        id: createId('jevt'),
        type: 'journey.estimate.updated',
        journeyId: saved.id,
        vehicleNumber: `${saved.originCheckpostId}→${saved.destinationCheckpostId}`,
        checkpostId: saved.originCheckpostId,
        occurredAt: now,
        summary: `Route estimate ${saved.originCheckpostId} → ${saved.destinationCheckpostId}: ${
          saved.roadDistanceKm !== null ? `${saved.roadDistanceKm} km, ` : ''
        }${saved.estimatedDurationMinutes} min (${saved.source}).`,
      };

      commitSharedData({
        ...latest,
        routeEstimates: nextEstimates,
        routeEstimateAudit: [auditEntry, ...latest.routeEstimateAudit].slice(0, 100),
        recentJourneyRealtimeEvents: prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          [rtEvent]
        ),
      });
      return saved;
    },

    reviewTravelTimeAnomaly: (input) => {
      const latest = readSharedData();
      const idx = latest.travelTimeAnomalies.findIndex((a) => a.id === input.anomalyId);
      if (idx === -1) return null;
      const existing = latest.travelTimeAnomalies[idx];
      const now = new Date().toISOString();
      const actorId = get().currentUser?.id ?? 'system';

      const updated: TravelTimeAnomaly = {
        ...existing,
        reviewStatus: input.reviewStatus,
        reviewedBy: actorId,
        resolutionNotes: input.resolutionNotes.trim(),
        resolvedAt: input.reviewStatus === 'RESOLVED' ? now : existing.resolvedAt,
      };
      const nextAnomalies = [...latest.travelTimeAnomalies];
      nextAnomalies[idx] = updated;

      // Sync corresponding JourneyAlert (no duplicate alert system)
      const nextAlerts = latest.journeyAlerts.map((al) =>
        al.journeyId === existing.journeyId &&
        al.alertType === existing.anomalyType &&
        al.status !== 'RESOLVED'
          ? {
              ...al,
              status: input.reviewStatus,
              reviewedBy: actorId,
              reviewedAt: now,
              resolutionNotes: input.resolutionNotes.trim(),
            }
          : al
      );

      const ev: JourneyEvent = {
        id: createId('jev'),
        journeyId: existing.journeyId,
        inspectionId: existing.inspectionId,
        checkpostId: existing.actualCheckpostId,
        officerId: actorId,
        observedAt: now,
        eventType: 'ALERT_REVIEWED',
        previousExpectedCheckpostId: existing.expectedCheckpostId,
        actualCheckpostId: existing.actualCheckpostId,
        explanation: `Travel time anomaly (${existing.anomalyType}) ${input.reviewStatus}. ${input.resolutionNotes.trim()}`,
        createdAt: now,
      };

      const journey = latest.journeys.find((j) => j.id === existing.journeyId);
      const rtEvents = journey
        ? [
            makeRealtimeEvent(
              'journey.alert.reviewed',
              journey,
              `Travel time anomaly ${updated.id} marked ${input.reviewStatus} for ${journey.displayVehicleNumber ?? journey.vehicleNumber}.`,
              { alertId: updated.id, occurredAt: now }
            ),
          ]
        : [];

      const nextLegs = latest.journeyLegs.map((leg) =>
        leg.id === existing.journeyLegId
          ? { ...leg, reviewedBy: actorId, reviewedAt: now, updatedAt: now }
          : leg
      );

      commitSharedData({
        ...latest,
        travelTimeAnomalies: nextAnomalies,
        journeyLegs: nextLegs,
        journeyAlerts: nextAlerts,
        journeyEvents: [...latest.journeyEvents, ev],
        recentJourneyRealtimeEvents: prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          rtEvents
        ),
      });
      return updated;
    },

    registerEvidenceMetadata: (records) => {
      if (records.length === 0) return;
      const latest = readSharedData();
      const map = new Map<string, EvidenceMetadataRecord>(
        latest.evidenceRecords.map((r) => [r.mediaId, r])
      );
      const newAudits: AuditLogEntry[] = [];
      for (const rec of records) {
        if (!map.has(rec.mediaId)) {
          map.set(rec.mediaId, rec);
          newAudits.push({
            id: createId('aud'),
            time: rec.uploadedAt,
            actorId: rec.uploadedBy,
            actorRole: get().currentUser?.role ?? 'officer',
            entityType: 'evidence',
            entityId: rec.mediaId,
            checkPostId: rec.checkPostId,
            action: rec.duplicateOfMediaId
              ? 'evidence.duplicate_flagged'
              : 'evidence.uploaded',
            summary: `${rec.originalFilename} attached (${rec.hashSource === 'client_local' ? 'local SHA-256' : 'server SHA-256'}: ${rec.sha256.slice(0, 12)}…)${
              rec.duplicateOfRef ? ` — duplicate match: ${rec.duplicateOfRef}` : ''
            }`,
            newValue: rec.sha256,
            source: 'demo_local',
          });
        }
      }
      commitSharedData({
        ...latest,
        evidenceRecords: Array.from(map.values()),
        auditLogs: [...newAudits, ...latest.auditLogs].slice(0, 500),
      });
    },

    recordEvidenceCheck: ({ mediaId, action, verificationStatus, note }) => {
      const latest = readSharedData();
      const idx = latest.evidenceRecords.findIndex((r) => r.mediaId === mediaId);
      if (idx === -1) return null;
      const existing = latest.evidenceRecords[idx];
      const now = new Date().toISOString();
      const actor = get().currentUser;
      const actorId = actor?.id ?? 'system';
      const updated: EvidenceMetadataRecord = {
        ...existing,
        verificationStatus: verificationStatus ?? existing.verificationStatus,
        lastVerifiedAt:
          action === 'verified_local_match' ||
          action === 'verified_local_mismatch' ||
          action === 'server_verified'
            ? now
            : existing.lastVerifiedAt,
        lastVerifiedBy:
          action === 'verified_local_match' ||
          action === 'verified_local_mismatch' ||
          action === 'server_verified'
            ? actorId
            : existing.lastVerifiedBy,
        history: [
          ...existing.history,
          { id: createId('evh'), time: now, actorId, action, note },
        ],
      };
      const nextRecords = [...latest.evidenceRecords];
      nextRecords[idx] = updated;
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId,
        actorRole: actor?.role ?? 'system',
        entityType: 'evidence',
        entityId: mediaId,
        checkPostId: existing.checkPostId,
        action: `evidence.${action}`,
        summary: `${existing.originalFilename}: ${note}`,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        evidenceRecords: nextRecords,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return updated;
    },

    requestInspectionCorrection: ({ inspectionId, field, correctedValue, reason }) => {
      const cleanReason = reason.trim();
      if (!cleanReason) {
        throw new Error('Mandatory correction reason is required.');
      }
      const latest = readSharedData();
      const inspection = latest.inspections.find((i) => i.id === inspectionId);
      if (!inspection) {
        throw new Error(`Inspection ${inspectionId} not found.`);
      }
      const actor = get().currentUser;
      // Officers can only propose corrections for their own assigned check post.
      if (actor?.role === 'officer' && actor.checkPostId && actor.checkPostId !== inspection.checkPostId) {
        throw new Error('Unauthorized: Officer scope is limited to the assigned check post.');
      }
      const rawOrig = inspection[field];
      const originalValue = rawOrig === undefined || rawOrig === null ? '' : String(rawOrig);
      if (originalValue === correctedValue.trim()) {
        throw new Error('Proposed corrected value must differ from the original value.');
      }
      const now = new Date().toISOString();
      const actorId = actor?.id ?? 'system';
      const correction: InspectionCorrection = {
        id: createId('cor'),
        inspectionId: inspection.id,
        checkPostId: inspection.checkPostId,
        field,
        originalValue,
        correctedValue: correctedValue.trim(),
        reason: cleanReason,
        submittedBy: actorId,
        submittedAt: now,
        approvalStatus: 'pending_review',
      };
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId,
        actorRole: actor?.role ?? 'system',
        entityType: 'inspection_correction',
        entityId: correction.id,
        checkPostId: inspection.checkPostId,
        action: 'correction.requested',
        summary: `Correction requested on ${inspection.refNo} field "${field}" (pending supervisory review).`,
        previousValue: originalValue,
        newValue: correction.correctedValue,
        reason: cleanReason,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        inspectionCorrections: [correction, ...latest.inspectionCorrections],
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return correction;
    },

    addInspectionAmendment: ({ inspectionId, note, evidenceIds }) => {
      const actor = get().currentUser;
      if (!actor) {
        throw new Error('Authentication required to add a supplementary inspection amendment.');
      }
      const cleanNote = note.trim();
      const extraIds = (evidenceIds ?? []).map((x) => x.trim()).filter(Boolean);
      if (!cleanNote && extraIds.length === 0) {
        throw new Error('Provide supplementary details or evidence references for the amendment.');
      }
      const latest = readSharedData();
      const inspection = latest.inspections.find((i) => i.id === inspectionId);
      if (!inspection) {
        throw new Error(`Inspection ${inspectionId} not found.`);
      }
      if (actor.role === 'officer' && actor.checkPostId && actor.checkPostId !== inspection.checkPostId) {
        throw new Error('Unauthorized: Officer scope is limited to the assigned check post.');
      }
      const now = new Date().toISOString();
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'inspection',
        entityId: inspection.id,
        checkPostId: inspection.checkPostId,
        action: 'inspection.amended',
        summary: `Supplementary amendment appended to ${inspection.refNo} (original record preserved)${extraIds.length > 0 ? ` — ${extraIds.length} evidence ref(s) added.` : '.'}`,
        newValue: extraIds.length > 0 ? `${cleanNote} [Evidence: ${extraIds.join(', ')}]`.trim() : cleanNote,
        reason: cleanNote || 'Supplementary evidence added post-submission.',
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return audit;
    },

    reviewInspectionCorrection: ({ correctionId, decision, approvalNote }) => {
      const actor = get().currentUser;
      if (actor?.role !== 'supervisor' && actor?.role !== 'admin') {
        throw new Error('Unauthorized: Only supervisors or administrators can approve or reject corrections.');
      }
      const latest = readSharedData();
      const idx = latest.inspectionCorrections.findIndex((c) => c.id === correctionId);
      if (idx === -1) return null;
      const existing = latest.inspectionCorrections[idx];
      const now = new Date().toISOString();
      const updated: InspectionCorrection = {
        ...existing,
        approvalStatus: decision,
        approvedBy: actor.id,
        approvedAt: now,
        approvalNote: approvalNote.trim() || (decision === 'approved' ? 'Approved (original value preserved).' : 'Rejected.'),
      };
      const nextCorrections = [...latest.inspectionCorrections];
      nextCorrections[idx] = updated;
      // NOTE: Original inspection record is NEVER silently overwritten; both original
      // and approved corrected values stay preserved in the correction history trail.
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'inspection_correction',
        entityId: updated.id,
        checkPostId: updated.checkPostId,
        action: decision === 'approved' ? 'correction.approved' : 'correction.rejected',
        summary: `Correction ${updated.id} (${updated.field}) ${decision}; original value preserved.`,
        previousValue: updated.originalValue,
        newValue: decision === 'approved' ? updated.correctedValue : updated.originalValue,
        reason: updated.approvalNote,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        inspectionCorrections: nextCorrections,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return updated;
    },

    addSeizureItem: (input) => {
      const actor = get().currentUser;
      if (!actor) {
        throw new Error('Authentication required to record custody/seizure items.');
      }
      const latest = readSharedData();
      const incident = latest.incidents.find((i) => i.id === input.incidentId);
      if (!incident) {
        throw new Error(`Incident ${input.incidentId} not found.`);
      }
      if (actor.role === 'officer' && actor.checkPostId && actor.checkPostId !== incident.checkPostId) {
        throw new Error('Unauthorized: Officer scope is limited to the assigned check post.');
      }
      const actorId = actor.id;
      const now = new Date().toISOString();
      // Officers/new entries can never jump directly to seized/detained/released/transferred.
      const safeDisposition: 'reported' | 'referred_for_examination' =
        input.disposition === 'referred_for_examination'
          ? 'referred_for_examination'
          : 'reported';

      const record: SeizureItemRecord = {
        id: createId('sz'),
        incidentId: incident.id,
        inspectionId: incident.inspectionId,
        checkPostId: incident.checkPostId,
        itemCategory: input.itemCategory,
        description: input.description.trim(),
        quantity: Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : 1,
        unit: input.unit.trim() || 'items',
        reportedAmountOrValue:
          input.reportedAmountOrValue !== undefined &&
          Number.isFinite(input.reportedAmountOrValue) &&
          input.reportedAmountOrValue >= 0
            ? input.reportedAmountOrValue
            : undefined,
        currency: 'INR',
        disposition: safeDisposition,
        authorizationStatus: 'pending_authorization',
        evidenceIds: input.evidenceIds.filter((e) => e.trim().length > 0),
        recordedBy: actorId,
        recordedAt: now,
        custodyLocation: input.custodyLocation?.trim() || undefined,
        receiptRefNo: input.receiptRefNo?.trim() || undefined,
        custodyHistory: [
          {
            id: createId('sch'),
            time: now,
            actorId,
            action:
              safeDisposition === 'referred_for_examination'
                ? 'Item recorded and referred for examination'
                : 'Item observation recorded (reported)',
            toDisposition: safeDisposition,
            location: input.custodyLocation?.trim() || undefined,
            referenceNo: input.receiptRefNo?.trim() || undefined,
            note:
              input.note?.trim() ||
              'Recorded as observation/reported item. Human authorization required before enforcement action.',
          },
        ],
        updatedAt: now,
      };

      const incIdx = latest.incidents.findIndex((i) => i.id === incident.id);
      const nextIncidents = [...latest.incidents];
      if (incIdx >= 0) {
        nextIncidents[incIdx] = {
          ...incident,
          timeline: [
            ...incident.timeline,
            {
              time: now,
              userId: actorId,
              action: `Item record added (${record.id})`,
              note: `${record.itemCategory} — ${record.quantity} ${record.unit} (${safeDisposition}; pending authorization).`,
            },
          ],
        };
      }

      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId,
        actorRole: actor?.role ?? 'system',
        entityType: 'seizure_item',
        entityId: record.id,
        checkPostId: record.checkPostId,
        action: 'seizure.item_recorded',
        summary: `Recorded ${record.itemCategory} item ${record.id} on ${incident.id} as "${safeDisposition}" (pending authorization).`,
        newValue: safeDisposition,
        reason: input.note?.trim(),
        source: 'demo_local',
      };

      commitSharedData({
        ...latest,
        seizureItems: [record, ...latest.seizureItems],
        incidents: nextIncidents,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return record;
    },

    updateSeizureDisposition: (input) => {
      const latest = readSharedData();
      const idx = latest.seizureItems.findIndex((s) => s.id === input.seizureId);
      if (idx === -1) return null;
      const existing = latest.seizureItems[idx];
      const actor = get().currentUser;
      const actorId = actor?.id ?? 'system';
      const isSupervisor = actor?.role === 'supervisor' || actor?.role === 'admin';
      const needsHumanAuth = AUTHORIZATION_REQUIRED_DISPOSITIONS.has(input.nextDisposition);

      // Critical safety rule: human supervisor/admin authorization required before
      // recording detention, seizure, release, or transfer as completed.
      if (needsHumanAuth && !isSupervisor) {
        throw new Error(
          'Human authorization required: Only a supervisor or administrator can record detained, seized, released, or transferred dispositions.'
        );
      }
      if (input.rejectAuthorization && !isSupervisor) {
        throw new Error('Unauthorized: Only a supervisor or administrator can reject authorization.');
      }

      const now = new Date().toISOString();
      const cleanNote = input.note.trim() || `Disposition updated to ${input.nextDisposition}.`;
      const nextAuthStatus = input.rejectAuthorization
        ? 'rejected'
        : needsHumanAuth || input.authorize
          ? 'authorized'
          : existing.authorizationStatus;

      const effectiveDisposition = input.rejectAuthorization
        ? existing.disposition
        : input.nextDisposition;

      const eventAction = input.rejectAuthorization
        ? 'Authorization rejected'
        : needsHumanAuth
          ? `Authorized disposition: ${effectiveDisposition}`
          : `Disposition updated: ${effectiveDisposition}`;

      const updated: SeizureItemRecord = {
        ...existing,
        disposition: effectiveDisposition,
        authorizationStatus: nextAuthStatus,
        authorizedBy:
          input.rejectAuthorization || needsHumanAuth || input.authorize
            ? actorId
            : existing.authorizedBy,
        authorizedAt:
          input.rejectAuthorization || needsHumanAuth || input.authorize
            ? now
            : existing.authorizedAt,
        authorizationNote:
          input.rejectAuthorization || needsHumanAuth || input.authorize
            ? cleanNote
            : existing.authorizationNote,
        custodyLocation: input.location?.trim() || existing.custodyLocation,
        receiptRefNo: input.referenceNo?.trim() || existing.receiptRefNo,
        subsequentAction: input.subsequentAction?.trim() || existing.subsequentAction,
        finalDisposition: input.finalDisposition?.trim() || existing.finalDisposition,
        closureNotes: input.closureNotes?.trim() || existing.closureNotes,
        custodyHistory: [
          ...existing.custodyHistory,
          {
            id: createId('sch'),
            time: now,
            actorId,
            action: eventAction,
            fromDisposition: existing.disposition,
            toDisposition: effectiveDisposition,
            location: input.location?.trim() || undefined,
            referenceNo: input.referenceNo?.trim() || undefined,
            note: cleanNote,
          },
        ],
        updatedAt: now,
      };

      const nextSeizures = [...latest.seizureItems];
      nextSeizures[idx] = updated;

      const incIdx = latest.incidents.findIndex((i) => i.id === existing.incidentId);
      const nextIncidents = [...latest.incidents];
      if (incIdx >= 0) {
        const inc = nextIncidents[incIdx];
        nextIncidents[incIdx] = {
          ...inc,
          timeline: [
            ...inc.timeline,
            {
              time: now,
              userId: actorId,
              action: `${existing.id}: ${eventAction}`,
              note: cleanNote,
            },
          ],
        };
      }

      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId,
        actorRole: actor?.role ?? 'system',
        entityType: 'seizure_item',
        entityId: updated.id,
        checkPostId: updated.checkPostId,
        action: input.rejectAuthorization
          ? 'seizure.authorization_rejected'
          : needsHumanAuth
            ? 'seizure.authorized'
            : 'seizure.updated',
        summary: `${updated.id} (${updated.incidentId}): ${eventAction}.`,
        previousValue: existing.disposition,
        newValue: updated.disposition,
        reason: cleanNote,
        source: 'demo_local',
      };

      commitSharedData({
        ...latest,
        seizureItems: nextSeizures,
        incidents: nextIncidents,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return updated;
    },

    sendCoordMessage: (input) => {
      const subject = input.subject.trim();
      const body = input.body.trim();
      if (!subject || !body) {
        throw new Error('Subject and message body are required.');
      }
      const latest = readSharedData();
      const actor = get().currentUser;
      const now = new Date().toISOString();
      // A congestion report is an officer's own observation of their own post.
      const congestion =
        actor?.role === 'officer' && actor.checkPostId && ['none', 'moderate', 'heavy'].includes(input.congestionLevel ?? '')
          ? input.congestionLevel
          : undefined;
      const msg: CoordinationMessage = {
        id: createId('msg'),
        type: input.type,
        priority: input.priority,
        senderId: actor?.id ?? 'system',
        senderRole: actor?.role ?? 'officer',
        checkPostId: actor?.checkPostId,
        targetCheckPostId: congestion ? actor!.checkPostId : input.targetCheckPostId || undefined,
        incidentId: input.incidentId || undefined,
        subject,
        body,
        createdAt: now,
        requiresAcknowledgement: input.requiresAcknowledgement,
        acknowledgements: [],
        ...(congestion ? { congestionLevel: congestion } : {}),
      };
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: msg.senderId,
        actorRole: msg.senderRole,
        entityType: 'coordination_message',
        entityId: msg.id,
        checkPostId: msg.targetCheckPostId ?? msg.checkPostId,
        action: 'coord.message_sent',
        summary: `[${msg.type}] ${msg.subject}${msg.incidentId ? ` (${msg.incidentId})` : ''}`,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        coordMessages: [msg, ...latest.coordMessages],
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return msg;
    },

    acknowledgeCoordMessage: ({ messageId, responseNote }) => {
      const latest = readSharedData();
      const idx = latest.coordMessages.findIndex((m) => m.id === messageId);
      if (idx === -1) return null;
      const existing = latest.coordMessages[idx];
      const actor = get().currentUser;
      const actorId = actor?.id ?? 'system';
      const now = new Date().toISOString();
      const updated: CoordinationMessage = {
        ...existing,
        acknowledgements: [
          ...existing.acknowledgements.filter((a) => a.userId !== actorId),
          {
            userId: actorId,
            acknowledgedAt: now,
            responseNote: responseNote?.trim() || undefined,
          },
        ],
      };
      const nextMessages = [...latest.coordMessages];
      nextMessages[idx] = updated;
      commitSharedData({ ...latest, coordMessages: nextMessages });
      return updated;
    },

    resolveCoordMessage: ({ messageId, resolutionNote }) => {
      const latest = readSharedData();
      const idx = latest.coordMessages.findIndex((m) => m.id === messageId);
      if (idx === -1) return null;
      const existing = latest.coordMessages[idx];
      const actor = get().currentUser;
      const actorId = actor?.id ?? 'system';
      const now = new Date().toISOString();
      const cleanNote = resolutionNote.trim() || 'Resolved.';
      const updated: CoordinationMessage = {
        ...existing,
        resolvedAt: now,
        resolvedBy: actorId,
        resolutionNote: cleanNote,
        acknowledgements: existing.acknowledgements.some((a) => a.userId === actorId)
          ? existing.acknowledgements
          : [...existing.acknowledgements, { userId: actorId, acknowledgedAt: now }],
      };
      const nextMessages = [...latest.coordMessages];
      nextMessages[idx] = updated;
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId,
        actorRole: actor?.role ?? 'system',
        entityType: 'coordination_message',
        entityId: updated.id,
        checkPostId: updated.targetCheckPostId ?? updated.checkPostId,
        action: 'coord.message_resolved',
        summary: `Resolved coordination message "${updated.subject}".`,
        reason: cleanNote,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        coordMessages: nextMessages,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return updated;
    },

    extendCheckPostDates: ({ checkPostId, newEndDate, reason }) => {
      const actor = get().currentUser;
      if (actor?.role !== 'admin') {
        throw new Error('Unauthorized: Only administrators can extend checkpost operational dates.');
      }
      const cleanReason = reason.trim();
      if (!cleanReason) {
        throw new Error('Mandatory reason required to extend checkpost operational dates.');
      }
      if (!newEndDate.trim()) {
        throw new Error('Valid new end date is required.');
      }
      const latest = readSharedData();
      const idx = latest.checkPosts.findIndex((cp) => cp.id === checkPostId);
      if (idx === -1) return null;
      const existing = latest.checkPosts[idx];
      const now = new Date().toISOString();
      const updated: CheckPost = {
        ...existing,
        operationalEndDate: newEndDate.trim(),
        updatedAt: now,
        updatedBy: actor.id,
      };
      const nextPosts = [...latest.checkPosts];
      nextPosts[idx] = updated;
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'check_post',
        entityId: checkPostId,
        checkPostId,
        action: 'check_post.extended',
        summary: `Extended operational end date for "${updated.name}" to ${updated.operationalEndDate}.`,
        previousValue: existing.operationalEndDate ?? 'open',
        newValue: updated.operationalEndDate,
        reason: cleanReason,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        checkPosts: nextPosts,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return updated;
    },

    createOfficerAssignment: (input) => {
      const actor = get().currentUser;
      if (actor?.role !== 'admin') {
        throw new Error('Unauthorized: Only administrators can manage officer deployments.');
      }
      const latest = readSharedData();
      const officer = latest.users.find((u) => u.id === input.officerId);
      const post = latest.checkPosts.find((cp) => cp.id === input.checkPostId);
      if (!officer || !post) {
        throw new Error('Valid officer and checkpost are required.');
      }
      const startDate = input.startDate.trim();
      const endDate = input.endDate?.trim() || computeWeeklyEndDate(startDate);
      if (!startDate || !endDate || endDate < startDate) {
        throw new Error('End date must be on or after the start date.');
      }
      const kind: OfficerAssignmentKind = input.assignmentKind ?? 'weekly_cycle';
      const todayIso = getLocalTodayIso();
      const conflicts = findConflictingAssignments(
        latest.officerAssignments,
        officer.id,
        startDate,
        endDate,
        { todayIso }
      );
      // Temporary reinforcement preserves original weekly deployment records when explicitly approved.
      const blockingConflicts =
        kind === 'reinforcement_temporary'
          ? conflicts.filter((c) => c.assignmentKind === 'reinforcement_temporary')
          : conflicts;

      if (blockingConflicts.length > 0 && !input.allowEarlyReassignment) {
        const first = blockingConflicts[0];
        const conflictPost = latest.checkPosts.find((p) => p.id === first.checkPostId)?.name ?? first.checkPostId;
        throw new Error(
          `Conflicting assignment: ${officer.name} is already assigned to ${conflictPost} (${first.startDate} to ${first.endDate}). Use Authorized Early Reassignment with a mandatory reason to override.`
        );
      }
      const cleanOverrideReason = input.earlyReassignmentReason?.trim() ?? '';
      if (blockingConflicts.length > 0 && input.allowEarlyReassignment && !cleanOverrideReason) {
        throw new Error('Mandatory reason is required for authorized early reassignment.');
      }

      const now = new Date().toISOString();
      const newId = createId('asg');
      const status: OfficerAssignment['status'] =
        startDate > todayIso ? 'upcoming' : endDate < todayIso ? 'completed' : 'current';

      const newAssignment: OfficerAssignment = {
        id: newId,
        officerId: officer.id,
        checkPostId: post.id,
        assignmentKind: kind,
        startDate,
        endDate,
        status,
        createdBy: actor.id,
        createdAt: now,
        originatingRequestId: input.originatingRequestId,
        notes: input.notes?.trim() || undefined,
      };

      const conflictIds = new Set(blockingConflicts.map((c) => c.id));
      const nextAssignments: OfficerAssignment[] = [
        newAssignment,
        ...latest.officerAssignments.map((a) =>
          conflictIds.has(a.id)
            ? {
                ...a,
                status: 'early_reassigned' as const,
                earlyReassignmentReason: cleanOverrideReason,
                earlyReassignedBy: actor.id,
                earlyReassignedAt: now,
                replacedByAssignmentId: newId,
              }
            : a
        ),
      ];

      let nextUsers = latest.users;
      let nextCheckPosts = latest.checkPosts;
      if (kind === 'weekly_cycle' && status === 'current') {
        const synced = syncUserCheckPost(latest.users, latest.checkPosts, officer.id, post.id);
        nextUsers = synced.users;
        nextCheckPosts = synced.checkPosts;
      }

      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'officer_assignment',
        entityId: newId,
        checkPostId: post.id,
        action:
          blockingConflicts.length > 0
            ? 'assignment.early_reassigned'
            : 'assignment.created',
        summary:
          blockingConflicts.length > 0
            ? `Early reassignment of ${officer.name} to ${post.name} (${startDate}..${endDate}); superseded ${blockingConflicts.length} overlapping record(s).`
            : `Assigned ${officer.name} to ${post.name} (${kind}, ${startDate}..${endDate}).`,
        previousValue:
          blockingConflicts.length > 0
            ? blockingConflicts.map((c) => `${c.checkPostId} ${c.startDate}..${c.endDate}`).join('; ')
            : undefined,
        newValue: `${post.id} ${startDate}..${endDate}`,
        reason: blockingConflicts.length > 0 ? cleanOverrideReason : input.notes?.trim(),
        source: 'demo_local',
      };

      commitSharedData({
        ...latest,
        users: nextUsers,
        checkPosts: nextCheckPosts,
        officerAssignments: nextAssignments,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return newAssignment;
    },

    renewOfficerAssignment: ({ assignmentId, newStartDate, newEndDate, notes }) => {
      const actor = get().currentUser;
      if (actor?.role !== 'admin') {
        throw new Error('Unauthorized: Only administrators can renew officer assignments.');
      }
      const latest = readSharedData();
      const idx = latest.officerAssignments.findIndex((a) => a.id === assignmentId);
      if (idx === -1) {
        throw new Error('Original assignment not found.');
      }
      const original = latest.officerAssignments[idx];
      const nextEnd = newEndDate?.trim() || computeWeeklyEndDate(newStartDate);
      const created = get().createOfficerAssignment({
        officerId: original.officerId,
        checkPostId: original.checkPostId,
        startDate: newStartDate,
        endDate: nextEnd,
        assignmentKind: 'weekly_cycle',
        notes: notes?.trim() || `Renewed from ${original.id} (${original.startDate}..${original.endDate}).`,
      });
      // Mark original cycle completed without deleting history
      const refreshed = readSharedData();
      const nextAssignments = refreshed.officerAssignments.map((a) =>
        a.id === original.id && a.status === 'current'
          ? { ...a, status: 'completed' as const }
          : a
      );
      commitSharedData({ ...refreshed, officerAssignments: nextAssignments });
      return created;
    },

    submitReinforcementRequest: (input) => {
      const actor = get().currentUser;
      if (!actor) throw new Error('Authentication required.');
      if (actor.role === 'officer' && actor.checkPostId && actor.checkPostId !== input.checkPostId) {
        throw new Error('Unauthorized: Officers can request reinforcements only for their assigned checkpost.');
      }
      const cleanReason = input.reason.trim();
      const cleanDuration = input.expectedDuration.trim();
      if (!cleanReason || !cleanDuration) {
        throw new Error('Operational reason and expected duration are required.');
      }
      const count = Math.max(1, Math.min(20, Math.round(Number(input.additionalOfficersNeeded) || 1)));
      const latest = readSharedData();
      const now = new Date().toISOString();
      const req: ReinforcementRequest = {
        id: createId('rf'),
        checkPostId: input.checkPostId,
        requestedBy: actor.id,
        requestedAt: now,
        additionalOfficersNeeded: count,
        requiredRole: input.requiredRole,
        requiredDepartment: input.requiredDepartment,
        reason: cleanReason,
        urgency: input.urgency,
        expectedDuration: cleanDuration,
        remarks: input.remarks?.trim() || undefined,
        status: 'pending',
        history: [
          {
            id: createId('rfh'),
            time: now,
            actorId: actor.id,
            action: 'Reinforcement requested',
            status: 'pending',
            note: `Requested +${count} officer(s) for ${cleanDuration} (${input.urgency}).`,
          },
        ],
        updatedAt: now,
      };
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'reinforcement_request',
        entityId: req.id,
        checkPostId: req.checkPostId,
        action: 'reinforcement.requested',
        summary: `Reinforcement request ${req.id} (+${count} officers, ${input.urgency}) at ${req.checkPostId}.`,
        reason: cleanReason,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        reinforcementRequests: [req, ...latest.reinforcementRequests],
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return req;
    },

    updateReinforcementRequestStatus: (input) => {
      const actor = get().currentUser;
      if (!actor || (actor.role !== 'supervisor' && actor.role !== 'admin')) {
        throw new Error('Unauthorized: Supervisory or administrative authority is required.');
      }
      const needsAdmin =
        input.nextStatus === 'approved' ||
        input.nextStatus === 'fulfilled' ||
        input.nextStatus === 'closed';
      if (needsAdmin && actor.role !== 'admin') {
        throw new Error(
          'Authorized administrative approval is required to approve, fulfill, or close reinforcement requests.'
        );
      }

      const latest = readSharedData();
      const idx = latest.reinforcementRequests.findIndex((r) => r.id === input.requestId);
      if (idx === -1) return null;
      const existing = latest.reinforcementRequests[idx];
      const now = new Date().toISOString();
      const cleanNote = input.note.trim() || `Status updated to ${input.nextStatus}.`;
      const todayIso = getLocalTodayIso();

      let nextAssignments = [...latest.officerAssignments];
      let nextRosterAssignments = [...latest.rosterAssignments];
      const tempIds: string[] = [...(existing.temporaryAssignmentIds ?? [])];
      const assignedIds: string[] = Array.from(
        new Set([
          ...(existing.assignedOfficerIds ?? []),
          ...(input.assignedOfficerIds ?? []),
        ])
      );
      const assignedPerIds: string[] = Array.from(
        new Set([
          ...(existing.assignedPersonnelIds ?? []),
          ...(input.assignedPersonnelIds ?? []),
        ])
      );

      // Atomic creation of temporary reinforcement assignments when approving/fulfilling
      if (
        (input.nextStatus === 'approved' || input.nextStatus === 'fulfilled') &&
        input.assignedPersonnelIds &&
        input.assignedPersonnelIds.length > 0
      ) {
        const startDate = input.tempStartDate?.trim() || todayIso;
        const shiftId = input.tempShiftId?.trim() || latest.shiftDefinitions[0]?.id || 'shift-a';
        const post = latest.checkPosts.find((cp) => cp.id === existing.checkPostId);
        for (const personnelId of input.assignedPersonnelIds) {
          const issues = validateSingleShiftAssignment({
            candidate: {
              checkPostId: existing.checkPostId,
              policeStation: post?.policeStation ?? '',
              date: startDate,
              shiftId,
              roleCode: existing.requiredRole ?? 'constable',
              personnelId,
            },
            personnel: latest.personnelRecords,
            checkPosts: latest.checkPosts,
            shifts: latest.shiftDefinitions,
            existingAssignments: nextRosterAssignments,
          });
          if (issues.length > 0) {
            throw new Error(issues[0].message);
          }
          const raId = createId('ra');
          tempIds.push(raId);
          nextRosterAssignments = [
            {
              id: raId,
              rosterId: `reinforce-${existing.id}`,
              checkPostId: existing.checkPostId,
              policeStation: post?.policeStation ?? '',
              date: startDate,
              shiftId,
              roleCode: existing.requiredRole ?? 'constable',
              personnelId,
              status: 'reinforcement_temporary',
              originatingRequestId: existing.id,
              assignedBy: actor.id,
              assignedAt: now,
              modificationReason: `Temporary reinforcement for ${existing.id} (weekly roster preserved). ${cleanNote}`,
            },
            ...nextRosterAssignments,
          ];
        }
      }

      // Atomic creation of temporary reinforcement assignments when approving/fulfilling
      if (
        (input.nextStatus === 'approved' || input.nextStatus === 'fulfilled') &&
        input.assignedOfficerIds &&
        input.assignedOfficerIds.length > 0
      ) {
        const startDate = input.tempStartDate?.trim() || todayIso;
        const endDate = input.tempEndDate?.trim() || computeWeeklyEndDate(startDate, 2);
        if (endDate < startDate) {
          throw new Error('Temporary assignment end date must be on or after start date.');
        }

        for (const officerId of input.assignedOfficerIds) {
          const conflicts = findConflictingAssignments(
            nextAssignments,
            officerId,
            startDate,
            endDate,
            { todayIso }
          ).filter((c) => c.assignmentKind === 'reinforcement_temporary');
          if (conflicts.length > 0 && !input.allowEarlyReassignment) {
            const name = latest.users.find((u) => u.id === officerId)?.name ?? officerId;
            throw new Error(
              `Conflicting temporary reinforcement assignment for ${name} (${conflicts[0].startDate}..${conflicts[0].endDate}). Select another officer or record an authorized override reason.`
            );
          }
          const tempId = createId('asg');
          tempIds.push(tempId);
          nextAssignments = [
            {
              id: tempId,
              officerId,
              checkPostId: existing.checkPostId,
              assignmentKind: 'reinforcement_temporary',
              startDate,
              endDate,
              status: startDate > todayIso ? 'upcoming' : 'current',
              createdBy: actor.id,
              createdAt: now,
              originatingRequestId: existing.id,
              notes: `Temporary reinforcement for ${existing.id} (original weekly deployment preserved). ${cleanNote}`,
            },
            ...nextAssignments,
          ];
        }
      }

      const updated: ReinforcementRequest = {
        ...existing,
        status: input.nextStatus,
        reviewedBy:
          input.nextStatus === 'acknowledged' || input.nextStatus === 'rejected'
            ? actor.id
            : existing.reviewedBy,
        reviewedAt:
          input.nextStatus === 'acknowledged' || input.nextStatus === 'rejected'
            ? now
            : existing.reviewedAt,
        reviewNote:
          input.nextStatus === 'acknowledged' || input.nextStatus === 'rejected'
            ? cleanNote
            : existing.reviewNote,
        approvedBy: needsAdmin ? actor.id : existing.approvedBy,
        approvedAt: needsAdmin ? now : existing.approvedAt,
        approvalNote: needsAdmin ? cleanNote : existing.approvalNote,
        assignedOfficerIds: assignedIds.length > 0 ? assignedIds : undefined,
        assignedPersonnelIds: assignedPerIds.length > 0 ? assignedPerIds : undefined,
        temporaryAssignmentIds: tempIds.length > 0 ? tempIds : undefined,
        tempStartDate: input.tempStartDate ?? existing.tempStartDate,
        tempEndDate: input.tempEndDate ?? existing.tempEndDate,
        tempShiftId: input.tempShiftId ?? existing.tempShiftId,
        history: [
          ...existing.history,
          {
            id: createId('rfh'),
            time: now,
            actorId: actor.id,
            action: `Status changed to ${input.nextStatus}`,
            status: input.nextStatus,
            note: cleanNote,
          },
        ],
        updatedAt: now,
      };

      const nextRequests = [...latest.reinforcementRequests];
      nextRequests[idx] = updated;

      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'reinforcement_request',
        entityId: updated.id,
        checkPostId: updated.checkPostId,
        action: `reinforcement.${input.nextStatus}`,
        summary: `Reinforcement request ${updated.id} moved ${existing.status} → ${input.nextStatus}${
          input.assignedOfficerIds?.length ? ` (${input.assignedOfficerIds.length} temporary officer(s) assigned; weekly cycles preserved)` : ''
        }.`,
        previousValue: existing.status,
        newValue: updated.status,
        reason: cleanNote,
        source: 'demo_local',
      };

      commitSharedData({
        ...latest,
        officerAssignments: nextAssignments,
        rosterAssignments: nextRosterAssignments,
        reinforcementRequests: nextRequests,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return updated;
    },

    setDuplicateWindowMinutes: (minutes) => {
      const actor = get().currentUser;
      if (actor && actor.role === 'officer') {
        throw new Error('Unauthorized: Supervisors or administrators configure the duplicate window.');
      }
      const clamped = Math.max(5, Math.min(240, Math.round(minutes) || DEFAULT_DUPLICATE_WINDOW_MINUTES));
      const latest = readSharedData();
      commitSharedData({ ...latest, duplicateWindowMinutes: clamped });
    },

    updateAnomalyConfig: (patch) => {
      const actor = get().currentUser;
      if (!actor || actor.role === 'officer') {
        throw new Error('Unauthorized: Supervisors or administrators configure operational insight thresholds.');
      }
      const latest = readSharedData();
      const nextCfg: AnomalyRuleConfig = {
        ...latest.anomalyConfig,
        ...patch,
      };
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: new Date().toISOString(),
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'operational_insight',
        entityId: 'anomaly-config',
        action: 'insight.config_updated',
        summary: `Updated explainable anomaly thresholds (incRate±${nextCfg.incidentRateChangePct}%, vol±${nextCfg.volumeChangePct}%, minBase=${nextCfg.minBaselineInspections}).`,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        anomalyConfig: nextCfg,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
    },

    reviewOperationalInsight: (input) => {
      const actor = get().currentUser;
      if (!actor || (actor.role !== 'supervisor' && actor.role !== 'admin')) {
        throw new Error('Unauthorized: Only supervisors or administrators can review operational insights.');
      }
      if (input.status === 'dismissed' && !input.dismissalReason?.trim()) {
        throw new Error('A mandatory reason is required to dismiss an operational insight.');
      }
      const cleanNote = input.note.trim() || (input.dismissalReason?.trim() ?? `Marked ${input.status}.`);
      const latest = readSharedData();
      const now = new Date().toISOString();
      const existing = latest.insightReviews[input.dedupKey];
      const followUpNotes = [
        ...(existing?.followUpNotes ?? []),
        ...(input.followUpNote?.trim() ? [input.followUpNote.trim()] : []),
      ];
      const updated: InsightReviewRecord = {
        dedupKey: input.dedupKey,
        status: input.status,
        reviewedBy: actor.id,
        reviewedAt: now,
        note: cleanNote,
        dismissalReason:
          input.status === 'dismissed'
            ? input.dismissalReason?.trim()
            : existing?.dismissalReason,
        followUpNotes,
        history: [
          ...(existing?.history ?? []),
          {
            id: createId('inh'),
            time: now,
            actorId: actor.id,
            status: input.status,
            note: cleanNote,
            reason: input.dismissalReason?.trim() || undefined,
          },
        ],
      };
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'operational_insight',
        entityId: input.dedupKey,
        action: `insight.${input.status}`,
        summary: `Operational insight "${input.title}" (${input.scopeLabel}) marked ${input.status}.`,
        previousValue: existing?.status ?? 'open',
        newValue: input.status,
        reason: input.dismissalReason?.trim() || cleanNote,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        insightReviews: {
          ...latest.insightReviews,
          [input.dedupKey]: updated,
        },
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return updated;
    },

    // Phase 18 — Multi-Department Shift, Weekly Rotation & Personnel Management
    upsertPersonnelRecord: (input) => {
      const actor = get().currentUser;
      if (actor?.role !== 'admin') {
        throw new Error('Unauthorized: Only administrators can manage personnel records.');
      }
      const latest = readSharedData();
      const now = new Date().toISOString();
      const isEdit = Boolean(input.id);
      const record: PersonnelRecord = {
        ...input,
        id: input.id ?? createId('per'),
        name: input.name.trim(),
        policeStation: input.policeStation.trim(),
        badgeRef: input.badgeRef?.trim() || undefined,
      };
      if (!record.name || !record.policeStation) {
        throw new Error('Personnel name and assigned police station are required.');
      }
      const existing = isEdit ? latest.personnelRecords.find((p) => p.id === record.id) : undefined;
      const nextPersonnel = existing
        ? latest.personnelRecords.map((p) => (p.id === record.id ? record : p))
        : [record, ...latest.personnelRecords];
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'personnel',
        entityId: record.id,
        action: existing ? 'personnel.updated' : 'personnel.created',
        summary: `${existing ? 'Updated' : 'Added'} ${record.name} (${record.department} / ${record.designation}, ${record.policeStation}, ${record.active ? record.availability : 'inactive'}).`,
        previousValue: existing ? `${existing.designation}:${existing.policeStation}:${existing.availability}` : undefined,
        newValue: `${record.designation}:${record.policeStation}:${record.availability}`,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        personnelRecords: nextPersonnel,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return record;
    },

    updateShiftDefinitions: (shifts) => {
      const actor = get().currentUser;
      if (actor?.role !== 'admin') {
        throw new Error('Unauthorized: Only administrators can configure shift definitions.');
      }
      if (!shifts || shifts.length !== 3) {
        throw new Error('Exactly three daily shifts covering 24 hours are required.');
      }
      const totalHours = shifts.reduce((s, sh) => s + (Number(sh.durationHours) || 0), 0);
      if (Math.abs(totalHours - 24) > 0.01) {
        throw new Error(`Daily shift durations must total 24 hours (got ${totalHours}h).`);
      }
      const latest = readSharedData();
      const now = new Date().toISOString();
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'shift_definition',
        entityId: 'daily-shifts',
        action: 'shifts.updated',
        summary: `Updated shift schedule: ${shifts.map((s) => `${s.name} ${s.startTime} (${s.durationHours}h)`).join(', ')}.`,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        shiftDefinitions: shifts,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
    },

    updateRoleRequirements: (counts) => {
      const actor = get().currentUser;
      if (actor?.role !== 'admin') {
        throw new Error('Unauthorized: Only administrators can configure required staffing positions.');
      }
      const latest = readSharedData();
      const now = new Date().toISOString();
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'shift_definition',
        entityId: 'role-requirements',
        action: 'roles.requirements_updated',
        summary: `Updated default roles per shift: ${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(', ')}.`,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        roleRequirements: { counts },
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
    },

    createWeeklyRoster: ({ checkPostId, weekStartDate, notes }) => {
      const actor = get().currentUser;
      if (!actor || (actor.role !== 'admin' && actor.role !== 'station_roster_manager')) {
        throw new Error('Unauthorized: Only administrators or authorized station roster managers can create rosters.');
      }
      const latest = readSharedData();
      const post = latest.checkPosts.find((cp) => cp.id === checkPostId);
      if (!post) throw new Error('Checkpost not found.');
      if (
        actor.role === 'station_roster_manager' &&
        (!actor.stationScope || !actor.stationScope.includes(post.policeStation))
      ) {
        throw new Error(`Unauthorized: Station "${post.policeStation}" is outside your authorized scope.`);
      }
      const roster: WeeklyRoster = {
        id: createId('rst'),
        weekStartDate,
        weekEndDate: computeWeeklyEndDate(weekStartDate),
        policeStation: post.policeStation,
        checkPostId,
        status: 'draft',
        createdBy: actor.id,
        createdAt: new Date().toISOString(),
        notes: notes?.trim() || undefined,
      };
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: roster.createdAt,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'weekly_roster',
        entityId: roster.id,
        checkPostId,
        action: 'roster.created',
        summary: `Created draft weekly roster ${roster.id} for ${post.name} (${roster.weekStartDate}..${roster.weekEndDate}).`,
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        weeklyRosters: [roster, ...latest.weeklyRosters],
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return roster;
    },

    assignRosterShift: (input) => {
      const actor = get().currentUser;
      if (!actor || (actor.role !== 'admin' && actor.role !== 'station_roster_manager')) {
        throw new Error('Unauthorized: Only administrators or station roster managers can modify roster assignments.');
      }
      const latest = readSharedData();
      const roster = latest.weeklyRosters.find((r) => r.id === input.rosterId);
      if (!roster) throw new Error('Roster not found.');
      const stationScope = actor.role === 'station_roster_manager' ? actor.stationScope ?? [] : null;
      if (stationScope && !stationScope.includes(roster.policeStation)) {
        throw new Error(`Unauthorized: Station "${roster.policeStation}" is outside your authorized scope.`);
      }
      if (roster.status === 'archived' || roster.status === 'completed') {
        throw new Error('Historical completed/archived rosters are immutable.');
      }
      if ((roster.status === 'published' || roster.status === 'active') && !input.modificationReason?.trim()) {
        throw new Error('A mandatory modification reason is required to change a published/active roster.');
      }

      const issues = validateSingleShiftAssignment({
        candidate: {
          checkPostId: roster.checkPostId,
          policeStation: roster.policeStation,
          date: input.date,
          shiftId: input.shiftId,
          roleCode: input.roleCode,
          personnelId: input.personnelId,
        },
        personnel: latest.personnelRecords,
        checkPosts: latest.checkPosts,
        shifts: latest.shiftDefinitions,
        existingAssignments: latest.rosterAssignments,
        excludeAssignmentId: input.replaceAssignmentId,
        authorizedStations: stationScope,
      });
      if (issues.length > 0) {
        throw new Error(issues.map((i) => i.message).join(' '));
      }

      const now = new Date().toISOString();
      const newId = createId('ra');
      const replaced = input.replaceAssignmentId
        ? latest.rosterAssignments.find((a) => a.id === input.replaceAssignmentId)
        : undefined;
      const record: RosterShiftAssignment = {
        id: newId,
        rosterId: roster.id,
        checkPostId: roster.checkPostId,
        policeStation: roster.policeStation,
        date: input.date,
        shiftId: input.shiftId,
        roleCode: input.roleCode,
        personnelId: input.personnelId,
        status: 'assigned',
        assignedBy: actor.id,
        assignedAt: now,
        modificationReason: input.modificationReason?.trim() || undefined,
        previousPersonnelId: replaced?.personnelId,
      };
      const nextAssignments = [
        record,
        ...latest.rosterAssignments.map((a) =>
          replaced && a.id === replaced.id
            ? { ...a, status: 'superseded' as const, supersededById: newId, modificationReason: input.modificationReason?.trim() || a.modificationReason }
            : a
        ),
      ];
      const personName = latest.personnelRecords.find((p) => p.id === input.personnelId)?.name ?? input.personnelId;
      const prevName = replaced
        ? latest.personnelRecords.find((p) => p.id === replaced.personnelId)?.name ?? replaced.personnelId
        : undefined;
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'roster_assignment',
        entityId: newId,
        checkPostId: roster.checkPostId,
        action: replaced ? 'roster_assignment.replaced' : 'roster_assignment.assigned',
        summary: `${replaced ? 'Reassigned' : 'Assigned'} ${input.roleCode} on ${input.date} (${input.shiftId}) → ${personName}.`,
        previousValue: prevName,
        newValue: personName,
        reason: input.modificationReason?.trim(),
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        rosterAssignments: nextAssignments,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return record;
    },

    removeRosterShiftAssignment: ({ assignmentId, reason }) => {
      const actor = get().currentUser;
      if (!actor || (actor.role !== 'admin' && actor.role !== 'station_roster_manager')) {
        throw new Error('Unauthorized.');
      }
      if (!reason.trim()) throw new Error('A mandatory reason is required to unassign a shift entry.');
      const latest = readSharedData();
      const target = latest.rosterAssignments.find((a) => a.id === assignmentId);
      if (!target) return;
      const roster = latest.weeklyRosters.find((r) => r.id === target.rosterId);
      if (roster && (roster.status === 'archived' || roster.status === 'completed')) {
        throw new Error('Historical rosters are immutable.');
      }
      if (
        actor.role === 'station_roster_manager' &&
        (!actor.stationScope || !actor.stationScope.includes(target.policeStation))
      ) {
        throw new Error('Outside authorized station scope.');
      }
      const now = new Date().toISOString();
      const nextAssignments = latest.rosterAssignments.map((a) =>
        a.id === assignmentId
          ? { ...a, status: 'superseded' as const, modificationReason: reason.trim() }
          : a
      );
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'roster_assignment',
        entityId: assignmentId,
        checkPostId: target.checkPostId,
        action: 'roster_assignment.superseded',
        summary: `Superseded ${target.roleCode} assignment (${target.date} ${target.shiftId}) preserving history.`,
        previousValue: target.personnelId,
        reason: reason.trim(),
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        rosterAssignments: nextAssignments,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
    },

    publishWeeklyRoster: ({ rosterId, exceptionReason }) => {
      const actor = get().currentUser;
      if (!actor || (actor.role !== 'admin' && actor.role !== 'station_roster_manager')) {
        throw new Error('Unauthorized: Only administrators or authorized station roster managers can publish rosters.');
      }
      const latest = readSharedData();
      const idx = latest.weeklyRosters.findIndex((r) => r.id === rosterId);
      if (idx === -1) throw new Error('Roster not found.');
      const roster = latest.weeklyRosters[idx];
      const stationScope = actor.role === 'station_roster_manager' ? actor.stationScope ?? [] : null;
      if (stationScope && !stationScope.includes(roster.policeStation)) {
        throw new Error('Outside authorized station scope.');
      }
      const report = validateRosterForPublication({
        roster,
        allAssignments: latest.rosterAssignments,
        personnel: latest.personnelRecords,
        checkPosts: latest.checkPosts,
        shifts: latest.shiftDefinitions,
        districtDefaults: latest.roleRequirements,
        authorizedStations: stationScope,
      });
      if (report.conflicts.length > 0) {
        throw new Error(
          `Cannot publish: ${report.conflicts.length} conflict(s) must be corrected first (${report.conflicts[0].message}).`
        );
      }
      if (report.warnings.length > 0) {
        if (!ENV_CONFIG.allowRosterExceptions) {
          throw new Error(
            `Incomplete roster publication is blocked by policy (${report.unfilledSlotCount} unfilled slot(s) / department gap(s)). Fill all required roles across 3 shifts before publishing.`
          );
        }
        if (actor.role !== 'admin') {
          throw new Error(
            'Unauthorized: Only an administrator may authorize an exception to publish an incomplete roster.'
          );
        }
        if (!exceptionReason?.trim()) {
          throw new Error(
            `Roster has ${report.unfilledSlotCount} unfilled slot(s) / department gap(s). Record an authorized exception reason to publish.`
          );
        }
      }
      const now = new Date().toISOString();
      const todayIso = getLocalTodayIso();
      const nextStatus: WeeklyRoster['status'] =
        roster.weekStartDate <= todayIso && roster.weekEndDate >= todayIso
          ? 'active'
          : 'published';
      const updated: WeeklyRoster = {
        ...roster,
        status: nextStatus,
        publishedBy: actor.id,
        publishedAt: now,
        exceptionReason: exceptionReason?.trim() || undefined,
        exceptionApprovedBy: exceptionReason?.trim() ? actor.id : undefined,
      };
      const nextRosters = [...latest.weeklyRosters];
      nextRosters[idx] = updated;
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'weekly_roster',
        entityId: roster.id,
        checkPostId: roster.checkPostId,
        action: 'roster.published',
        summary: `Published weekly roster ${roster.id} (${roster.weekStartDate}..${roster.weekEndDate}) as ${nextStatus}${exceptionReason?.trim() ? ' with approved exception' : ''}.`,
        previousValue: roster.status,
        newValue: nextStatus,
        reason: exceptionReason?.trim(),
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        weeklyRosters: nextRosters,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return updated;
    },

    prepareNextRotationRoster: (sourceRosterId) => {
      const actor = get().currentUser;
      if (!actor || (actor.role !== 'admin' && actor.role !== 'station_roster_manager')) {
        throw new Error('Unauthorized.');
      }
      const latest = readSharedData();
      const source = latest.weeklyRosters.find((r) => r.id === sourceRosterId);
      if (!source) throw new Error('Source roster not found.');
      const nextStart = computeWeeklyEndDate(source.weekEndDate, 2); // weekEnd + 1 day
      return get().createWeeklyRoster({
        checkPostId: source.checkPostId,
        weekStartDate: nextStart,
        notes: `Next rotation draft prepared from ${source.id} (${source.weekStartDate}..${source.weekEndDate}); original history preserved.`,
      });
    },

    archiveWeeklyRoster: (rosterId, reason) => {
      const actor = get().currentUser;
      if (actor?.role !== 'admin') {
        throw new Error('Unauthorized: Only administrators can archive rosters.');
      }
      const latest = readSharedData();
      const idx = latest.weeklyRosters.findIndex((r) => r.id === rosterId);
      if (idx === -1) return null;
      const roster = latest.weeklyRosters[idx];
      const now = new Date().toISOString();
      const updated: WeeklyRoster = { ...roster, status: 'archived', archivedAt: now };
      const nextRosters = [...latest.weeklyRosters];
      nextRosters[idx] = updated;
      const audit: AuditLogEntry = {
        id: createId('aud'),
        time: now,
        actorId: actor.id,
        actorRole: actor.role,
        entityType: 'weekly_roster',
        entityId: roster.id,
        checkPostId: roster.checkPostId,
        action: 'roster.archived',
        summary: `Archived roster ${roster.id} (${roster.weekStartDate}..${roster.weekEndDate}); history preserved.`,
        previousValue: roster.status,
        newValue: 'archived',
        reason: reason?.trim(),
        source: 'demo_local',
      };
      commitSharedData({
        ...latest,
        weeklyRosters: nextRosters,
        auditLogs: [audit, ...latest.auditLogs].slice(0, 500),
      });
      return updated;
    },

    resetDemoData: () => {
      assertDemoModeOnly('resetDemoData');
      const seed = buildSeedData();
      commitSharedData(seed);
    },
  };
});

// Cross-tab live synchronization for shared records (localStorage storage event)
let crossTabListenerAttached = false;

export function useStoreStateAsBackendSource(): void {
  backendStateReader = () => {
    const state = useAppStore.getState() as unknown as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(buildEmptyBackendData()).map((key) => [key, state[key]])
    ) as unknown as StoredSharedData;
  };
}

export function attachCrossTabSync(): void {
  if (typeof window === 'undefined' || crossTabListenerAttached || isBackendMode()) return;
  crossTabListenerAttached = true;

  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key !== SHARED_STORAGE_KEY && event.key !== null) return;
    if (event.newValue) {
      try {
        const parsed: unknown = JSON.parse(event.newValue);
        const normalized = normalizeSharedData(parsed);
        if (normalized) {
          useAppStore.setState((state) => ({
            ...normalized,
            currentUser: syncCurrentUser(state.currentUser, normalized.users),
          }));
          return;
        }
      } catch (err) {
        console.warn('Failed to parse cross-tab storage update:', err);
      }
    }
    const refreshed = readSharedData();
    useAppStore.setState((state) => ({
      ...refreshed,
      currentUser: syncCurrentUser(state.currentUser, refreshed.users),
    }));
  });
}

attachCrossTabSync();
