import { versionHeader } from './versionTargets';
import type {
  AnomalyRuleConfig,
  AppLanguagePreference,
  AuditLogEntry,
  CheckPost,
  CheckpostRouteEstimate,
  ConsistencyObservation,
  CoordinationMessage,
  CoordMessagePriority,
  CoordMessageType,
  CorrectableInspectionField,
  DuplicateReviewAcknowledgement,
  EvidenceMetadataRecord,
  Incident,
  IncidentCategory,
  IncidentStatus,
  InsightReviewRecord,
  InsightReviewStatus,
  Inspection,
  InspectionCorrection,
  JourneyAlert,
  JourneyAlertStatus,
  JourneyEvent,
  JourneyLeg,
  OcrReviewRecord,
  OfficerAssignment,
  OfficerAssignmentKind,
  OperationalInsight,
  PersonnelRecord,
  ReinforcementRequest,
  ReinforcementRequestStatus,
  ReinforcementUrgency,
  RoleRequirementsConfig,
  RosterShiftAssignment,
  SeizureDisposition,
  SeizureItemRecord,
  ShiftDefinition,
  StaffDepartment,
  StaffRoleCode,
  TravelTimeAnomaly,
  TravelTimeExplanationCategory,
  TravelTimeReviewStatus,
  User,
  UserRole,
  VehicleJourney,
  VehicleType,
  WeeklyRoster,
} from '../types';
import type { ClosureDisposition } from '../components/command/commandUtils';
import type { DistrictGeoAnalyticsResult, GeoEventCategory } from './gisAnalytics';
import { apiClient, generateIdempotencyKey, type ApiClient } from './apiClient';

/**
 * Typed frontend data-provider contract mirroring docs/BACKEND_HANDOVER.md (§4, §7, §8, §9).
 * Components consume consistent interfaces in both DEMO and BACKEND modes.
 *
 * UNRESOLVED CONTRACT NOTES (coordinated with backend developer):
 * 1. `Incident` backend response should return `findingDisposition` and `closureReason`
 *    as first-class fields (§6.1) instead of encoding them in `timeline[].note`.
 * 2. Exact pagination envelope (`{ items, total, page, pageSize }`) should be finalized
 *    across `/api/inspections`, `/api/incidents`, and `/api/journeys`.
 * 3. `POST /api/auth/login` credential fields (`username/badgeNo + password` vs SSO token)
 *    must match the identity provider selected for Phase 5.
 */
export interface BackendCredentials {
  identifier: string;
  password: string;
}

export interface MfaChallengeResponse {
  mfaRequired: true;
  challengeId: string;
  method?: 'totp' | 'webauthn';
  message?: string;
}

export interface MfaVerifyRequest {
  challengeId: string;
  code: string;
}

export type LoginResult = User | MfaChallengeResponse;

export function isMfaChallenge(value: LoginResult): value is MfaChallengeResponse {
  return Boolean(value && typeof value === 'object' && 'mfaRequired' in value && value.mfaRequired === true);
}

/**
 * Removes sensitive browser-persisted operational/draft/session keys on logout
 * or expiry in BACKEND mode, preserving only non-sensitive UI language preference.
 */
export function clearSensitiveBrowserStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.clear();
  } catch {
    // ignore restricted storage contexts
  }
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (k.startsWith('ecpms_') && k !== 'ecpms_lang_v1') {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore restricted storage contexts
  }
}

export interface HydratedWorkspaceSnapshot {
  users: User[];
  checkPosts: CheckPost[];
  inspections: Inspection[];
  incidents: Incident[];
  journeys: VehicleJourney[];
  journeyEvents: JourneyEvent[];
  journeyAlerts: JourneyAlert[];
  journeyLegs: JourneyLeg[];
  travelTimeAnomalies: TravelTimeAnomaly[];
  routeEstimates: CheckpostRouteEstimate[];
  evidenceRecords?: EvidenceMetadataRecord[];
  inspectionCorrections?: InspectionCorrection[];
  seizureItems?: SeizureItemRecord[];
  coordMessages?: CoordinationMessage[];
  auditLogs?: AuditLogEntry[];
  officerAssignments?: OfficerAssignment[];
  reinforcementRequests?: ReinforcementRequest[];
  insightReviews?: Record<string, InsightReviewRecord>;
  journeyGraceMinutes?: number;
  recordVersions?: Record<string, number>;
  duplicateWindowMinutes?: number;
  anomalyConfig?: AnomalyRuleConfig;
  personnelRecords?: PersonnelRecord[];
  shiftDefinitions?: ShiftDefinition[];
  roleRequirements?: RoleRequirementsConfig;
  weeklyRosters?: WeeklyRoster[];
  rosterAssignments?: RosterShiftAssignment[];
}

export interface SubmitOcrReviewRequest {
  inspectionId: string;
  review: OcrReviewRecord;
  consistencyObservations?: ConsistencyObservation[];
}

export interface ReviewOperationalInsightRequest {
  dedupKey: string;
  title: string;
  scopeLabel: string;
  status: InsightReviewStatus;
  note: string;
  dismissalReason?: string;
  followUpNote?: string;
}

export interface CreateOfficerAssignmentRequest {
  officerId: string;
  checkPostId: string;
  startDate: string;
  endDate?: string;
  assignmentKind?: OfficerAssignmentKind;
  notes?: string;
  allowEarlyReassignment?: boolean;
  earlyReassignmentReason?: string;
}

export interface CreateReinforcementRequestPayload {
  checkPostId: string;
  additionalOfficersNeeded: number;
  requiredRole?: StaffRoleCode;
  requiredDepartment?: StaffDepartment;
  reason: string;
  urgency: ReinforcementUrgency;
  expectedDuration: string;
  remarks?: string;
}

export interface UpdateReinforcementRequestPayload {
  nextStatus: ReinforcementRequestStatus;
  note: string;
  assignedOfficerIds?: string[];
  assignedPersonnelIds?: string[];
  tempStartDate?: string;
  tempEndDate?: string;
  tempShiftId?: string;
  allowEarlyReassignment?: boolean;
  earlyReassignmentReason?: string;
}

export interface CreateSeizureItemRequest {
  incidentId: string;
  inspectionId: string;
  checkPostId: string;
  itemCategory: IncidentCategory;
  description: string;
  quantity: number;
  unit: string;
  reportedAmountOrValue?: number;
  disposition: Extract<SeizureDisposition, 'reported' | 'referred_for_examination'>;
  evidenceIds: string[];
  custodyLocation?: string;
  receiptRefNo?: string;
  note?: string;
}

export interface UpdateSeizureDispositionRequest {
  disposition: SeizureDisposition;
  note: string;
  location?: string;
  referenceNo?: string;
  subsequentAction?: string;
  finalDisposition?: string;
  closureNotes?: string;
  authorize?: boolean;
  rejectAuthorization?: boolean;
}

export interface CreateCoordMessageRequest {
  type: CoordMessageType;
  priority: CoordMessagePriority;
  targetCheckPostId?: string;
  incidentId?: string;
  subject: string;
  body: string;
  requiresAcknowledgement: boolean;
}

export interface RequestInspectionCorrectionRequest {
  inspectionId: string;
  field: CorrectableInspectionField;
  originalValue: string;
  correctedValue: string;
  reason: string;
}

export interface ConsolidatedReportQuery {
  from?: string;
  to?: string;
  checkPostId?: string;
  policeStation?: string;
  category?: 'all' | IncidentCategory;
  q?: string;
  language?: 'en' | 'kn';
}

export interface SubmitInspectionRequest {
  inspection: Omit<Inspection, 'id' | 'refNo' | 'createdAt'>;
  incident?: Pick<Incident, 'category' | 'description' | 'evidence' | 'status'>;
  journeyAction?: unknown;
  idempotencyKey?: string;
}

export interface SubmitInspectionResponse {
  inspection: Inspection;
  incident: Incident | null;
  journey?: VehicleJourney | null;
  leg?: JourneyLeg | null;
  events?: JourneyEvent[];
  alert?: JourneyAlert | null;
  travelTimeAnomaly?: TravelTimeAnomaly | null;
}

export interface RecordArrivalRequest {
  journeyId: string;
  inspectionId?: string | null;
  checkpostId: string;
  observedAt?: string;
  acknowledgeDiscrepancy?: boolean;
  driverExplanation?: string;
  flagForSupervisoryReview?: boolean;
  explanationCategory?: TravelTimeExplanationCategory;
  explanationNotes?: string;
  referForReview?: boolean;
  vehicleType?: VehicleType;
  idempotencyKey?: string;
}

export interface UpdateIncidentRequest {
  status?: IncidentStatus;
  assignedTo?: string | null;
  closureReason?: string;
  findingDisposition?: ClosureDisposition;
  note?: string;
  /** Optimistic-concurrency token returned by backend for HTTP 409 conflict detection. */
  expectedVersion?: string | number | null;
}

export interface DataProvider {
  readonly mode: 'demo' | 'backend';
  // Auth (§4.1)
  login(credentials: BackendCredentials): Promise<LoginResult>;
  verifyMfa(req: MfaVerifyRequest): Promise<User>;
  logout(): Promise<void>;
  getCurrentUser(signal?: AbortSignal): Promise<User | null>;
  // Hydration (parallel GETs against existing endpoints)
  fetchWorkspaceSnapshot(signal?: AbortSignal): Promise<HydratedWorkspaceSnapshot>;
  // Inspections (§4.2)
  submitInspection(req: SubmitInspectionRequest): Promise<SubmitInspectionResponse>;
  // Incidents (§4.3)
  updateIncident(id: string, patch: UpdateIncidentRequest): Promise<Incident>;
  addIncidentNote(id: string, note: string): Promise<Incident>;
  // Checkposts & Admin (§4.6, §8.3)
  createCheckPost(input: Omit<CheckPost, 'id'>): Promise<CheckPost>;
  updateCheckPostCoordinates(
    id: string,
    payload: Pick<CheckPost, 'lat' | 'lng' | 'taluk' | 'roadName' | 'verificationStatus' | 'coordinateSource'>
  ): Promise<CheckPost>;
  updateUser(id: string, patch: { role?: UserRole; checkPostId?: string | null }): Promise<User>;
  // Journeys & TTAD (§7.2, §9.3)
  recordJourneyArrival(req: RecordArrivalRequest): Promise<SubmitInspectionResponse>;
  reviewJourneyAlert(
    alertId: string,
    patch: { status: Extract<JourneyAlertStatus, 'ACKNOWLEDGED' | 'RESOLVED'>; resolutionNotes: string }
  ): Promise<JourneyAlert>;
  reviewTravelTimeAnomaly(
    anomalyId: string,
    patch: { reviewStatus: Extract<TravelTimeReviewStatus, 'ACKNOWLEDGED' | 'RESOLVED'>; resolutionNotes: string }
  ): Promise<TravelTimeAnomaly>;
  // Routing & Geo Analytics (§8.3, §8.4, §9.3)
  requestRouteEstimate(originCheckpostId: string, destinationCheckpostId: string, signal?: AbortSignal): Promise<CheckpostRouteEstimate>;
  overrideRouteEstimate(
    originId: string,
    destId: string,
    estimate: CheckpostRouteEstimate,
    reason: string
  ): Promise<CheckpostRouteEstimate>;
  fetchGeoAnalytics(
    params: { from?: string; to?: string; taluk?: string; checkPostId?: string; category?: GeoEventCategory },
    signal?: AbortSignal
  ): Promise<DistrictGeoAnalyticsResult>;
  // Phase 9 — Evidence integrity, inspection corrections & append-only audit
  recordEvidenceMetadata(record: Omit<EvidenceMetadataRecord, 'history'>): Promise<EvidenceMetadataRecord>;
  verifyEvidenceHash(mediaId: string, expectedSha256: string): Promise<EvidenceMetadataRecord>;
  requestInspectionCorrection(req: RequestInspectionCorrectionRequest): Promise<InspectionCorrection>;
  reviewInspectionCorrection(
    correctionId: string,
    decision: 'approved' | 'rejected',
    approvalNote: string
  ): Promise<InspectionCorrection>;
  fetchAuditLogs(params?: { entityType?: string; entityId?: string; checkPostId?: string; from?: string; to?: string }): Promise<AuditLogEntry[]>;
  // Phase 11 — Digital seizure & custody records
  fetchSeizureItems(params?: { incidentId?: string; checkPostId?: string; disposition?: SeizureDisposition }): Promise<SeizureItemRecord[]>;
  createSeizureItem(req: CreateSeizureItemRequest): Promise<SeizureItemRecord>;
  updateSeizureDisposition(id: string, req: UpdateSeizureDispositionRequest): Promise<SeizureItemRecord>;
  // Phase 12 — Real-time operational coordination
  fetchCoordinationMessages(params?: { unresolvedOnly?: boolean; checkPostId?: string; incidentId?: string }): Promise<CoordinationMessage[]>;
  sendCoordinationMessage(req: CreateCoordMessageRequest): Promise<CoordinationMessage>;
  acknowledgeCoordinationMessage(id: string, responseNote?: string): Promise<CoordinationMessage>;
  resolveCoordinationMessage(id: string, resolutionNote: string): Promise<CoordinationMessage>;
  // Phase 10 & Phase 8 — Consolidated reports & language preference
  fetchConsolidatedReport(query: ConsolidatedReportQuery, signal?: AbortSignal): Promise<Record<string, unknown>>;
  updateLanguagePreference(pref: AppLanguagePreference): Promise<AppLanguagePreference>;
  // Phase 15 — Dynamic checkposts, weekly officer deployments & reinforcement requests
  extendCheckPostDates(id: string, newEndDate: string, reason: string): Promise<CheckPost>;
  fetchOfficerAssignments(params?: { checkPostId?: string; officerId?: string }): Promise<OfficerAssignment[]>;
  createOfficerAssignment(req: CreateOfficerAssignmentRequest): Promise<OfficerAssignment>;
  renewOfficerAssignment(id: string, newStartDate: string, newEndDate?: string, notes?: string): Promise<OfficerAssignment>;
  fetchReinforcementRequests(params?: { checkPostId?: string; status?: ReinforcementRequestStatus }): Promise<ReinforcementRequest[]>;
  createReinforcementRequest(req: CreateReinforcementRequestPayload): Promise<ReinforcementRequest>;
  updateReinforcementRequest(id: string, req: UpdateReinforcementRequestPayload): Promise<ReinforcementRequest>;
  fetchStaffingSummary(signal?: AbortSignal): Promise<Record<string, unknown>>;
  // Phase 16 & 17 — OCR review metadata, duplicate acknowledgement & explainable operational insights
  submitOcrReview(req: SubmitOcrReviewRequest): Promise<OcrReviewRecord>;
  acknowledgeDuplicateInspection(inspectionId: string, ack: DuplicateReviewAcknowledgement): Promise<DuplicateReviewAcknowledgement>;
  fetchOperationalInsights(params: { periodDays?: 7 | 14 | 30; from?: string; to?: string; taluk?: string; checkPostId?: string }, signal?: AbortSignal): Promise<{ insights: OperationalInsight[]; reviews: Record<string, InsightReviewRecord> }>;
  reviewOperationalInsight(req: ReviewOperationalInsightRequest): Promise<InsightReviewRecord>;
  // Phase 18 — Multi-department personnel, 8-hour shifts & weekly roster management
  fetchPersonnel(params?: { policeStation?: string; department?: StaffDepartment }): Promise<PersonnelRecord[]>;
  upsertPersonnel(record: Omit<PersonnelRecord, 'id'> & { id?: string }): Promise<PersonnelRecord>;
  fetchShiftDefinitions(): Promise<ShiftDefinition[]>;
  updateShiftDefinitions(shifts: ShiftDefinition[]): Promise<ShiftDefinition[]>;
  updateRoleRequirements(config: RoleRequirementsConfig): Promise<RoleRequirementsConfig>;
  fetchWeeklyRosters(params?: { policeStation?: string; checkPostId?: string }): Promise<{ rosters: WeeklyRoster[]; assignments: RosterShiftAssignment[] }>;
  createWeeklyRoster(payload: { checkPostId: string; weekStartDate: string; notes?: string }): Promise<WeeklyRoster>;
  assignRosterShift(payload: Omit<RosterShiftAssignment, 'id' | 'status' | 'assignedBy' | 'assignedAt'> & { replaceAssignmentId?: string }): Promise<RosterShiftAssignment>;
  publishWeeklyRoster(rosterId: string, exceptionReason?: string): Promise<WeeklyRoster>;
}

/**
 * Unwrap helper tolerating either bare arrays or `{ items: [...] }` envelopes
 * until the backend pagination wrapper contract is locked down.
 */
function unwrapList<T>(value: T[] | { items?: T[] } | null | undefined): T[] {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.items)) return value.items;
  return [];
}

/**
 * Production backend adapter strictly calling endpoints defined in BACKEND_HANDOVER.md.
 * Never falls back silently to fictional demo records on failure.
 */
export function createBackendDataProvider(client: ApiClient = apiClient): DataProvider {
  return {
    mode: 'backend',

    login(credentials) {
      return client.post<LoginResult>('/api/auth/login', credentials);
    },

    verifyMfa(req) {
      return client.post<User>('/api/auth/mfa/verify', req);
    },

    async logout() {
      await client.post<void>('/api/auth/logout');
    },

    getCurrentUser(signal) {
      return client.get<User | null>('/api/auth/me', { signal });
    },

    // One row-level-secured read of everything this account may see.
    async fetchWorkspaceSnapshot(signal) {
      const data = await client.get<HydratedWorkspaceSnapshot>('/api/workspace', { signal });
      // Core collections are always arrays, whether sent bare or as { items }.
      return {
        ...data,
        users: unwrapList(data.users),
        checkPosts: unwrapList(data.checkPosts),
        inspections: unwrapList(data.inspections),
        incidents: unwrapList(data.incidents),
        journeys: unwrapList(data.journeys),
        journeyEvents: unwrapList(data.journeyEvents),
        journeyAlerts: unwrapList(data.journeyAlerts),
        journeyLegs: unwrapList(data.journeyLegs),
        travelTimeAnomalies: unwrapList(data.travelTimeAnomalies),
        routeEstimates: unwrapList(data.routeEstimates),
      };
    },

    submitInspection(req) {
      const key = req.idempotencyKey ?? generateIdempotencyKey('ins');
      return client.post<SubmitInspectionResponse>(
        '/api/inspections',
        {
          inspection: req.inspection,
          incident: req.incident,
          journeyAction: req.journeyAction,
        },
        { idempotencyKey: key }
      );
    },

    updateIncident(id, patch) {
      return client.patch<Incident>(`/api/incidents/${encodeURIComponent(id)}`, patch, { headers: versionHeader('updateIncident', [id]) });
    },

    addIncidentNote(id, note) {
      return client.post<Incident>(`/api/incidents/${encodeURIComponent(id)}/notes`, { note }, { headers: versionHeader('updateIncident', [id]) });
    },

    createCheckPost(input) {
      return client.post<CheckPost>('/api/checkposts', input);
    },

    updateCheckPostCoordinates(id, payload) {
      return client.patch<CheckPost>(
        `/api/checkposts/${encodeURIComponent(id)}/coordinates`,
        payload, { headers: versionHeader('updateCheckPost', [id]) });
    },

    updateUser(id, patch) {
      return client.patch<User>(`/api/admin/users/${encodeURIComponent(id)}`, patch, { headers: versionHeader('updateUser', [id]) });
    },

    recordJourneyArrival(req) {
      const key = req.idempotencyKey ?? generateIdempotencyKey('arr');
      return client.post<SubmitInspectionResponse>(
        `/api/journeys/${encodeURIComponent(req.journeyId)}/arrivals`,
        req,
        { idempotencyKey: key, headers: versionHeader('recordJourneyArrival', [req]) });
    },

    reviewJourneyAlert(alertId, patch) {
      return client.patch<JourneyAlert>(
        `/api/journey-alerts/${encodeURIComponent(alertId)}`,
        patch, { headers: versionHeader('reviewJourneyAlert', [{ alertId }]) });
    },

    reviewTravelTimeAnomaly(anomalyId, patch) {
      return client.patch<TravelTimeAnomaly>(
        `/api/travel-time-anomalies/${encodeURIComponent(anomalyId)}`,
        patch, { headers: versionHeader('reviewTravelTimeAnomaly', [{ anomalyId }]) });
    },

    requestRouteEstimate(originCheckpostId, destinationCheckpostId, signal) {
      // Strictly transmits checkpoint IDs — zero PII or vehicle numbers.
      return client.post<CheckpostRouteEstimate>(
        '/api/routing/estimate',
        { originCheckpostId, destinationCheckpostId },
        { signal }
      );
    },

    overrideRouteEstimate(originId, destId, estimate, reason) {
      return client.put<CheckpostRouteEstimate>(
        `/api/route-estimates/${encodeURIComponent(originId)}/${encodeURIComponent(destId)}`,
        { ...estimate, reason }
      );
    },

    fetchGeoAnalytics(params, signal) {
      return client.get<DistrictGeoAnalyticsResult>('/api/analytics/geo', {
        query: params,
        signal,
      });
    },

    recordEvidenceMetadata(record) {
      return client.post<EvidenceMetadataRecord>('/api/evidence/metadata', record);
    },

    verifyEvidenceHash(mediaId, expectedSha256) {
      return client.post<EvidenceMetadataRecord>(
        `/api/media/${encodeURIComponent(mediaId)}/verify`,
        { expectedSha256 }
      );
    },

    requestInspectionCorrection(req) {
      return client.post<InspectionCorrection>(
        `/api/inspections/${encodeURIComponent(req.inspectionId)}/corrections`,
        req,
        { idempotencyKey: generateIdempotencyKey('cor') }
      );
    },

    reviewInspectionCorrection(correctionId, decision, approvalNote) {
      return client.patch<InspectionCorrection>(
        `/api/inspection-corrections/${encodeURIComponent(correctionId)}`,
        { approvalStatus: decision, approvalNote }, { headers: versionHeader('reviewInspectionCorrection', [{ correctionId }]) });
    },

    async fetchAuditLogs(params) {
      const res = await client.get<AuditLogEntry[] | { items: AuditLogEntry[] }>('/api/audit-logs', {
        query: params,
      });
      return unwrapList(res);
    },

    async fetchSeizureItems(params) {
      const res = await client.get<SeizureItemRecord[] | { items: SeizureItemRecord[] }>('/api/seizures', {
        query: params,
      });
      return unwrapList(res);
    },

    createSeizureItem(req) {
      return client.post<SeizureItemRecord>('/api/seizures', req, {
        idempotencyKey: generateIdempotencyKey('sz'),
      });
    },

    updateSeizureDisposition(id, req) {
      return client.patch<SeizureItemRecord>(
        `/api/seizures/${encodeURIComponent(id)}`,
        req, { headers: versionHeader('updateSeizureDisposition', [{ seizureId: id }]) });
    },

    async fetchCoordinationMessages(params) {
      const res = await client.get<CoordinationMessage[] | { items: CoordinationMessage[] }>(
        '/api/coordination/messages',
        { query: params }
      );
      return unwrapList(res);
    },

    sendCoordinationMessage(req) {
      return client.post<CoordinationMessage>('/api/coordination/messages', req, {
        idempotencyKey: generateIdempotencyKey('msg'),
      });
    },

    acknowledgeCoordinationMessage(id, responseNote) {
      return client.post<CoordinationMessage>(
        `/api/coordination/messages/${encodeURIComponent(id)}/acknowledge`,
        { responseNote }, { headers: versionHeader('acknowledgeCoordMessage', [{ messageId: id }]) });
    },

    resolveCoordinationMessage(id, resolutionNote) {
      return client.post<CoordinationMessage>(
        `/api/coordination/messages/${encodeURIComponent(id)}/resolve`,
        { resolutionNote }, { headers: versionHeader('resolveCoordMessage', [{ messageId: id }]) });
    },

    fetchConsolidatedReport(query, signal) {
      return client.get<Record<string, unknown>>('/api/reports/consolidated', {
        query: { ...query },
        signal,
      });
    },

    updateLanguagePreference(pref) {
      return client.put<AppLanguagePreference>('/api/users/me/preferences', pref);
    },

    extendCheckPostDates(id, newEndDate, reason) {
      return client.post<CheckPost>(
        `/api/checkposts/${encodeURIComponent(id)}/extend`,
        { newEndDate, reason }, { headers: versionHeader('extendCheckPostDates', [{ checkPostId: id }]) });
    },

    async fetchOfficerAssignments(params) {
      const res = await client.get<OfficerAssignment[] | { items: OfficerAssignment[] }>(
        '/api/deployments/assignments',
        { query: params }
      );
      return unwrapList(res);
    },

    createOfficerAssignment(req) {
      return client.post<OfficerAssignment>('/api/deployments/assignments', req, {
        idempotencyKey: generateIdempotencyKey('asg'),
      });
    },

    renewOfficerAssignment(id, newStartDate, newEndDate, notes) {
      return client.post<OfficerAssignment>(
        `/api/deployments/assignments/${encodeURIComponent(id)}/renew`,
        { newStartDate, newEndDate, notes },
        { idempotencyKey: generateIdempotencyKey('rnw'), headers: versionHeader('renewOfficerAssignment', [{ assignmentId: id }]) });
    },

    async fetchReinforcementRequests(params) {
      const res = await client.get<ReinforcementRequest[] | { items: ReinforcementRequest[] }>(
        '/api/coordination/reinforcements',
        { query: params }
      );
      return unwrapList(res);
    },

    createReinforcementRequest(req) {
      return client.post<ReinforcementRequest>('/api/coordination/reinforcements', req, {
        idempotencyKey: generateIdempotencyKey('rf'),
      });
    },

    updateReinforcementRequest(id, req) {
      return client.patch<ReinforcementRequest>(
        `/api/coordination/reinforcements/${encodeURIComponent(id)}`,
        req, { headers: versionHeader('updateReinforcementRequestStatus', [{ requestId: id }]) });
    },

    fetchStaffingSummary(signal) {
      return client.get<Record<string, unknown>>('/api/deployments/summary', { signal });
    },

    submitOcrReview(req) {
      return client.post<OcrReviewRecord>(
        `/api/inspections/${encodeURIComponent(req.inspectionId)}/ocr-reviews`,
        req,
        { idempotencyKey: generateIdempotencyKey('ocr') }
      );
    },

    acknowledgeDuplicateInspection(inspectionId, ack) {
      return client.post<DuplicateReviewAcknowledgement>(
        `/api/inspections/${encodeURIComponent(inspectionId)}/duplicate-acknowledgement`,
        ack
      );
    },

    fetchOperationalInsights(params, signal) {
      return client.get<{ insights: OperationalInsight[]; reviews: Record<string, InsightReviewRecord> }>(
        '/api/analytics/insights',
        { query: { ...params }, signal }
      );
    },

    reviewOperationalInsight(req) {
      return client.post<InsightReviewRecord>(
        `/api/analytics/insights/${encodeURIComponent(req.dedupKey)}/review`,
        req
      );
    },

    async fetchPersonnel(params) {
      const res = await client.get<PersonnelRecord[] | { items: PersonnelRecord[] }>(
        '/api/rosters/personnel',
        { query: params }
      );
      return unwrapList(res);
    },

    upsertPersonnel(record) {
      return record.id
        ? client.patch<PersonnelRecord>(`/api/rosters/personnel/${encodeURIComponent(record.id)}`, record)
        : client.post<PersonnelRecord>('/api/rosters/personnel', record);
    },

    async fetchShiftDefinitions() {
      const res = await client.get<ShiftDefinition[] | { items: ShiftDefinition[] }>('/api/rosters/shifts');
      return unwrapList(res);
    },

    updateShiftDefinitions(shifts) {
      return client.put<ShiftDefinition[]>('/api/rosters/shifts', { shifts });
    },

    updateRoleRequirements(config) {
      return client.put<RoleRequirementsConfig>('/api/rosters/role-requirements', config);
    },

    fetchWeeklyRosters(params) {
      return client.get<{ rosters: WeeklyRoster[]; assignments: RosterShiftAssignment[] }>(
        '/api/rosters/weekly',
        { query: params }
      );
    },

    createWeeklyRoster(payload) {
      return client.post<WeeklyRoster>('/api/rosters/weekly', payload, {
        idempotencyKey: generateIdempotencyKey('rst'),
      });
    },

    assignRosterShift(payload) {
      return client.post<RosterShiftAssignment>(
        `/api/rosters/weekly/${encodeURIComponent(payload.rosterId)}/assignments`,
        payload,
        { idempotencyKey: generateIdempotencyKey('ra'), headers: versionHeader('assignRosterShift', [payload]) });
    },

    publishWeeklyRoster(rosterId, exceptionReason) {
      return client.post<WeeklyRoster>(
        `/api/rosters/weekly/${encodeURIComponent(rosterId)}/publish`,
        { exceptionReason }, { headers: versionHeader('publishWeeklyRoster', [{ rosterId }]) });
    },
  };
}

export const backendDataProvider = createBackendDataProvider();
