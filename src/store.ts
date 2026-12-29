import { create } from 'zustand';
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
  evaluateArrivalOutcome,
  isActiveJourneyStatus,
  isJourneyOverdue,
} from './lib/journeyEngine';
import {
  DEFAULT_OVERDUE_GRACE_MINUTES,
  INSPECTION_ISSUE_TYPES,
  type CheckPost,
  type Incident,
  type Inspection,
  type InspectionIssueType,
  type JourneyAlert,
  type JourneyAlertStatus,
  type JourneyEvent,
  type JourneyRealtimeEvent,
  type JourneyRealtimeEventType,
  type SharedData,
  type TimelineEntry,
  type User,
  type VehicleJourney,
} from './types';

// ---------------------------------------------------------------------------
// Vehicle history helpers (shared across pages)
// ---------------------------------------------------------------------------
export function normalizeVehicleNo(value: string): string {
  return value.toUpperCase().replace(/[\s-]+/g, '');
}

const ISSUE_LABEL_MAP = new Map<InspectionIssueType, string>(
  INSPECTION_ISSUE_TYPES.map((item) => [item.value, item.label])
);

export interface VehicleHistoryIssue {
  key: InspectionIssueType;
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
  flaggedDocCount: number;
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
      flaggedDocCount: 0,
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
  const issueCounts = new Map<InspectionIssueType, number>();
  let flaggedDocCount = 0;

  const visits: VehicleHistoryVisit[] = matched.map((ins) => {
    uniquePosts.add(ins.checkPostId);
    if (ins.documents.some((d) => d.status !== 'verified')) {
      flaggedDocCount += 1;
    }

    const linkedIncidents = incidentsByInspection.get(ins.id) ?? [];
    const visitIssueKeys = new Set<InspectionIssueType>();

    if (Array.isArray(ins.issues)) {
      for (const issue of ins.issues) {
        visitIssueKeys.add(issue);
      }
    }
    for (const inc of linkedIncidents) {
      visitIssueKeys.add(inc.category);
    }
    if (ins.result === 'document_issue') {
      visitIssueKeys.add('document_issue');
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
    flaggedDocCount,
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
}

function buildSeedData(): StoredSharedData {
  return {
    users: structuredClone(SAMPLE_USERS),
    checkPosts: structuredClone(SAMPLE_CHECK_POSTS),
    inspections: structuredClone(SAMPLE_INSPECTIONS),
    incidents: structuredClone(SAMPLE_INCIDENTS),
    journeys: structuredClone(SAMPLE_JOURNEYS),
    journeyEvents: structuredClone(SAMPLE_JOURNEY_EVENTS),
    journeyAlerts: structuredClone(SAMPLE_JOURNEY_ALERTS),
    journeyGraceMinutes: DEFAULT_OVERDUE_GRACE_MINUTES,
    recentJourneyRealtimeEvents: [],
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

  const checkPosts = candidate.checkPosts as CheckPost[];
  const users =
    candidate.users !== undefined
      ? (candidate.users as User[])
      : reconcileLegacyUsers(checkPosts);

  const journeys =
    candidate.journeys !== undefined
      ? (candidate.journeys as VehicleJourney[])
      : structuredClone(SAMPLE_JOURNEYS);
  const journeyEvents =
    candidate.journeyEvents !== undefined
      ? (candidate.journeyEvents as JourneyEvent[])
      : structuredClone(SAMPLE_JOURNEY_EVENTS);
  const journeyAlerts =
    candidate.journeyAlerts !== undefined
      ? (candidate.journeyAlerts as JourneyAlert[])
      : structuredClone(SAMPLE_JOURNEY_ALERTS);
  const journeyGraceMinutes =
    typeof candidate.journeyGraceMinutes === 'number' &&
    Number.isFinite(candidate.journeyGraceMinutes) &&
    candidate.journeyGraceMinutes >= 0
      ? candidate.journeyGraceMinutes
      : DEFAULT_OVERDUE_GRACE_MINUTES;
  const recentJourneyRealtimeEvents = Array.isArray(candidate.recentJourneyRealtimeEvents)
    ? (candidate.recentJourneyRealtimeEvents as JourneyRealtimeEvent[]).slice(0, 30)
    : [];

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

function writeSharedData(data: StoredSharedData): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SHARED_STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    console.error('Failed to persist shared data to localStorage:', err);
  }
}

function readSharedData(): StoredSharedData {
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

function generateInspectionRefNo(existingCount: number): string {
  const year = new Date().getFullYear();
  const seq = String(existingCount + 1).padStart(4, '0');
  return `SHV-${year}-${seq}`;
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
  updateNextLeg?: boolean;
  nextDestination?: string;
  nextExpectedCheckpostId?: string | null;
  nextExpectedArrivalAt?: string | null;
  nextEstimatedDurationMinutes?: number;
  nextRouteNotes?: string;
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
  events: JourneyEvent[];
  alert: JourneyAlert | null;
}

export interface SubmitInspectionResult {
  inspection: Inspection;
  incident: Incident | null;
  journeyOutcome?: JourneyActionOutcome;
}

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

  // Auth actions (sessionStorage — isolated per browser tab)
  login: (userId: string) => User | null;
  logout: () => void;

  // Shared record actions (localStorage — synced live across browser tabs)
  updateUser: (id: string, patch: UserPatch) => User | null;
  addInspection: (input: NewInspectionInput) => Inspection;
  submitInspection: (input: SubmitInspectionInput) => SubmitInspectionResult;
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

  // Utility
  resetDemoData: () => void;
}

// ---------------------------------------------------------------------------
// Zustand store
// ---------------------------------------------------------------------------
const initialShared = readSharedData();
const initialSessionUser = readSessionUser(initialShared.users);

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
  realtimeEvents: JourneyRealtimeEvent[];
  outcome: JourneyActionOutcome;
} {
  const now = new Date().toISOString();
  const normalized = normalizeVehicleNo(vehicleDisplay);
  let journeys = [...latest.journeys];
  let journeyEvents = [...latest.journeyEvents];
  let journeyAlerts = [...latest.journeyAlerts];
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
        realtimeEvents,
        outcome: {
          status: 'duplicate_active_prevented',
          journey: existingActive,
          events: [],
          alert: null,
        },
      };
    }

    const p = action.payload;
    const displayNo = (p.vehicleNumber ?? vehicleDisplay).trim().toUpperCase();
    const journey: VehicleJourney = {
      id: p.id ?? createId('jrn'),
      vehicleNumber: normalizeVehicleNo(displayNo),
      displayVehicleNumber: displayNo,
      origin: p.origin.trim() || checkpostId,
      declaredDestination: p.declaredDestination.trim() || 'Not specified',
      purposeOfTravel: p.purposeOfTravel.trim() || 'Routine travel',
      originCheckpostId: checkpostId,
      expectedNextCheckpostId: p.expectedNextCheckpostId || null,
      expectedArrivalAt: p.expectedNextCheckpostId ? p.expectedArrivalAt || null : null,
      estimatedDurationMinutes: p.estimatedDurationMinutes,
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
        ? `Declared destination: ${journey.declaredDestination}; expected next checkpost: ${journey.expectedNextCheckpostId}.`
        : `Declared destination: ${journey.declaredDestination} (terminates before another checkpost).`,
      createdAt: now,
    };

    journeys = [journey, ...journeys];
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
      realtimeEvents,
      outcome: {
        status: 'created',
        journey,
        events: addedEvents,
        alert: null,
      },
    };
  }

  const idx = journeys.findIndex((j) => j.id === action.journeyId);
  if (idx === -1) {
    return {
      journeys,
      journeyEvents,
      journeyAlerts,
      realtimeEvents,
      outcome: { status: 'not_found', journey: null, events: [], alert: null },
    };
  }

  const existing = journeys[idx];
  const alreadyRecordedForInspection =
    inspectionId !== null &&
    journeyEvents.some(
      (ev) => ev.journeyId === existing.id && ev.inspectionId === inspectionId
    );

  let updatedJourney: VehicleJourney = {
    ...existing,
    lastSeenAt: observedAt,
    lastSeenCheckpostId: checkpostId,
    updatedAt: now,
  };
  let createdAlert: JourneyAlert | null = null;
  let outcomeStatus: JourneyActionOutcome['status'] = 'arrived';

  if (!alreadyRecordedForInspection) {
    const evalResult = evaluateArrivalOutcome(
      existing,
      checkpostId,
      observedAt,
      latest.journeyGraceMinutes
    );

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
    const nextEta = nextExp ? action.nextExpectedArrivalAt ?? null : null;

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
      expectedArrivalAt: nextEta,
      estimatedDurationMinutes:
        action.nextEstimatedDurationMinutes ?? updatedJourney.estimatedDurationMinutes,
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
    realtimeEvents,
    outcome: {
      status: outcomeStatus,
      journey: updatedJourney,
      events: addedEvents,
      alert: createdAlert,
    },
  };
}

export const useAppStore = create<AppStoreState>((set, get) => {
  const commitSharedData = (next: StoredSharedData) => {
    writeSharedData(next);
    set({
      ...next,
      currentUser: syncCurrentUser(get().currentUser, next.users),
    });
  };

  return {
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

    login: (userId) => {
      const user = get().users.find((u) => u.id === userId) ?? null;
      if (!user) return null;
      writeSessionUser(user);
      set({ currentUser: user });
      return user;
    },

    logout: () => {
      writeSessionUser(null);
      set({ currentUser: null });
    },

    updateUser: (id, patch) => {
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
        refNo: input.refNo ?? generateInspectionRefNo(latest.inspections.length),
        createdAt: input.createdAt ?? new Date().toISOString(),
      };
      const next: StoredSharedData = {
        ...latest,
        inspections: [record, ...latest.inspections],
      };
      commitSharedData(next);
      return record;
    },

    submitInspection: ({ inspection: input, incident: incidentInput, journeyAction }) => {
      const latest = readSharedData();
      const createdAt = input.createdAt ?? new Date().toISOString();
      const actorId = get().currentUser?.id ?? input.officerId ?? 'system';
      const inspectionRecord: Inspection = {
        ...input,
        id: input.id ?? createId('ins'),
        refNo: input.refNo ?? generateInspectionRefNo(latest.inspections.length),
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
        recentJourneyRealtimeEvents = prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          mutated.realtimeEvents
        );
        journeyOutcome = mutated.outcome;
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
        recentJourneyRealtimeEvents,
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

      const next: StoredSharedData = {
        ...latest,
        incidents: nextIncidents,
      };
      commitSharedData(next);
      return updated;
    },

    addCheckPost: (input) => {
      const latest = readSharedData();
      const id = input.id ?? createId('cp');
      const officerIds = Array.from(new Set(input.officerIds ?? []));
      const record: CheckPost = {
        ...input,
        id,
        officerIds,
      };
      const synced = syncCheckPostAssignment(
        latest.users,
        [...latest.checkPosts, record],
        id,
        officerIds
      );
      const next: StoredSharedData = {
        ...latest,
        users: synced.users,
        checkPosts: synced.checkPosts,
      };
      commitSharedData(next);
      return synced.checkPosts[synced.checkPosts.length - 1];
    },

    updateCheckPost: (id, patch) => {
      const latest = readSharedData();
      const idx = latest.checkPosts.findIndex((cp) => cp.id === id);
      if (idx === -1) return null;

      const existing = latest.checkPosts[idx];
      const updated: CheckPost = {
        ...existing,
        ...patch,
        id,
        officerIds: patch.officerIds ?? existing.officerIds,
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

      const next: StoredSharedData = {
        ...latest,
        users: nextUsers,
        checkPosts: nextCheckPosts,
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
          },
        }
      );
      if (mutated.outcome.status === 'created') {
        commitSharedData({
          ...latest,
          journeys: mutated.journeys,
          journeyEvents: mutated.journeyEvents,
          journeyAlerts: mutated.journeyAlerts,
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
        return { status: 'not_found', journey: null, events: [], alert: null };
      }
      const existing = latest.journeys[idx];
      const now = new Date().toISOString();
      const actorId = get().currentUser?.id ?? 'system';
      const nextDest = input.declaredDestination?.trim() || existing.declaredDestination;
      const nextPurpose = input.purposeOfTravel?.trim() || existing.purposeOfTravel;
      const nextExp = input.expectedNextCheckpostId || null;
      const nextEta = nextExp ? input.expectedArrivalAt || null : null;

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
        expectedArrivalAt: nextEta,
        estimatedDurationMinutes:
          input.estimatedDurationMinutes ?? existing.estimatedDurationMinutes,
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
        journeyEvents: [...latest.journeyEvents, modEvent],
        recentJourneyRealtimeEvents: prependRealtimeEvents(
          latest.recentJourneyRealtimeEvents,
          [rt]
        ),
      });

      return { status: 'updated', journey: updated, events: [modEvent], alert: null };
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

      commitSharedData({
        ...latest,
        journeys: nextJourneys,
        journeyAlerts: nextAlerts,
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

    resetDemoData: () => {
      const seed = buildSeedData();
      commitSharedData(seed);
    },
  };
});

// Cross-tab live synchronization for shared records (localStorage storage event)
let crossTabListenerAttached = false;

export function attachCrossTabSync(): void {
  if (typeof window === 'undefined' || crossTabListenerAttached) return;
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
