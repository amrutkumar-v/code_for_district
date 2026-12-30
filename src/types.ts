export type UserRole =
  | 'officer'
  | 'station_roster_manager'
  | 'supervisor'
  | 'admin'
  | 'revenue_officer'
  | 'excise_officer';

export interface User {
  id: string;
  name: string;
  role: UserRole;
  checkPostId?: string;
  /** Authorized police stations for `station_roster_manager` (Phase 18 RBAC). */
  stationScope?: string[];
}

export type CheckPostStatus = 'active' | 'inactive';

export type CheckPostCategory =
  | 'Static Surveillance'
  | 'Highway'
  | 'Inter-District'
  | 'Border'
  | 'Town Entry';

export type CheckPostVerificationStatus =
  | 'verified_official'
  | 'demo_placeholder'
  | 'unverified';

export const SHIVAMOGGA_TALUKS = [
  'Shivamogga',
  'Bhadravati',
  'Sagar',
  'Shikaripura',
  'Soraba',
  'Thirthahalli',
  'Hosanagara',
] as const;

export type ShivamoggaTaluk = (typeof SHIVAMOGGA_TALUKS)[number];

export interface CheckPost {
  id: string;
  name: string;
  lat: number;
  lng: number;
  policeStation: string;
  category: CheckPostCategory;
  status: CheckPostStatus;
  officerIds: string[];
  // Real GIS registry metadata (additive; optional for backwards compatibility)
  taluk?: string;
  roadName?: string;
  verificationStatus?: CheckPostVerificationStatus;
  coordinateSource?: string;
  updatedAt?: string;
  updatedBy?: string;
  // Phase 15 — Dynamic checkpost lifecycle & staffing metadata (additive)
  deploymentType?: CheckPostDeploymentType;
  jurisdiction?: string;
  operationalStartDate?: string; // YYYY-MM-DD
  operationalEndDate?: string;   // YYYY-MM-DD
  requiredPersonnelStrength?: number;
  // Phase 18 — Optional per-checkpost override of required roles per 8-hour shift
  requiredRolesByShift?: Partial<Record<StaffRoleCode, number>>;
}

export type CheckPostDeploymentType = 'permanent' | 'temporary';

export interface Person {
  name: string;
  phone?: string;
  idType?: string;
  idNumber?: string;
}

// Module 3 — Optional Relevant Document Verification (additive, configurable pending
// organizer confirmation). Routine vehicle document checks are NOT the primary
// election inspection activity; collapsed by default on /inspect. Missing or
// expired routine documents NEVER automatically create election violations.
export type DocumentType =
  | 'identity'
  | 'licence'
  | 'rc'
  | 'insurance'
  | 'permit'
  | 'goods_transport'
  | 'other';

/** `'mismatch'` is preserved for backward compatibility with earlier records (displayed as Inconsistent). */
export type DocumentStatus =
  | 'not_checked'
  | 'not_required'
  | 'verified'
  | 'missing'
  | 'expired'
  | 'inconsistent'
  | 'mismatch'
  | 'not_applicable';

export interface DocumentCheck {
  type: DocumentType;
  number: string;
  expiryDate?: string;
  status: DocumentStatus;
  remarks?: string;
  /** Optional policy reason when marked `not_required` (Phase 19). */
  notRequiredReason?: string;
  attachmentIds?: string[];
  /** Recording officer ID (additive; distinguishes officer-recorded check from government verification). */
  verifiedBy?: string;
  /** ISO timestamp when recorded by officer. */
  verifiedAt?: string;
  /** Explicitly separates officer-entered entries from legacy records (never government_verified). */
  source?: 'officer_recorded' | 'legacy_record';
}

export const RELEVANT_DOCUMENT_TYPES: DocumentType[] = [
  'identity',
  'licence',
  'rc',
  'insurance',
  'permit',
  'goods_transport',
  'other',
];

export const DOCUMENT_VERIFICATION_STATUSES: Exclude<DocumentStatus, 'mismatch'>[] = [
  'not_checked',
  'not_required',
  'verified',
  'missing',
  'expired',
  'inconsistent',
  'not_applicable',
];

// Phase 19 — Rapid Inspection Workflow & Progressive Data Entry (additive)
export type InspectionMode = 'quick' | 'detailed' | 'voice';

/** What was said at a Voice Inspection. Audio is never kept. */
export interface VoiceRecord {
  /** Stable per inspection, so that sending it again cannot create a second record. */
  clientRef: string;
  /** Words as recognised; empty when the officer typed instead. */
  transcript: string;
  /** Present when the officer changed the recognised words. */
  correctedTranscript?: string;
  language: string;
  recognition: 'browser_service' | 'on_device' | 'typed';
  recordedSeconds: number;
  /** False when the words did not name a vehicle type; `vehicleType` is then 'Other'. */
  vehicleTypeStated: boolean;
}

export type CashCheckStatus = 'not_checked' | 'checked_none' | 'cash_found';

export type QuickFindingCode =
  | 'nothing_found'
  | 'commercial_goods'
  | 'cash'
  | 'liquor'
  | 'drugs'
  | 'weapons'
  | 'campaign_materials'
  | 'other';

export const QUICK_FINDING_OPTIONS: {
  code: QuickFindingCode;
  label: string;
  exclusive?: boolean;
}[] = [
  { code: 'nothing_found', label: 'Nothing found', exclusive: true },
  { code: 'commercial_goods', label: 'Commercial goods' },
  { code: 'cash', label: 'Cash' },
  { code: 'liquor', label: 'Liquor' },
  { code: 'drugs', label: 'Drugs' },
  { code: 'weapons', label: 'Weapons' },
  { code: 'campaign_materials', label: 'Campaign materials' },
  { code: 'other', label: 'Other' },
];

export interface OptionalFieldsCompletionStatus {
  driverProvided: boolean;
  journeyProvided: boolean;
  documentsProvided: boolean;
  evidenceProvided: boolean;
}

export type VehicleType =
  | 'Car'
  | 'SUV'
  | 'Two-Wheeler'
  | 'Auto-Rickshaw'
  | 'Goods Carrier'
  | 'Truck'
  | 'Bus'
  | 'Other';

/** `document_issue` is read-only: found on earlier records, never written now. */
export type InspectionResult = 'cleared' | 'document_issue' | 'suspected';

export type InspectionOutcome = Exclude<InspectionResult, 'document_issue'>;

export type InspectionIssueType = 'document_issue' | IncidentCategory;

export interface Inspection {
  id: string;
  refNo: string;
  checkPostId: string;
  officerId: string;
  createdAt: string;
  vehicleNo: string;
  vehicleType: VehicleType;
  make: string;
  driver: Person;
  passengers: Person[];
  purpose: string;
  destination: string;
  /** @deprecated Always `[]` on new records. */
  documents: DocumentCheck[];
  /** Explicit null when `cashCheckStatus === 'not_checked'` (never fabricate 0 for unexamined cash). */
  cashAmount: number | null;
  cashPurpose?: string;
  goods: string;
  photos: string[];
  photoIds?: string[];
  videoId?: string;
  /** PDF evidence attached to the inspection (media file IDs). */
  evidenceIds?: string[];
  issues?: InspectionIssueType[];
  issueDescription?: string;
  /** @deprecated Earlier "all clear despite flagged documents" reason. */
  overrideReason?: string;
  remarks: string;
  /** Optional officer observation regarding relevant transport documentation (NOT routine RC/DL/insurance verification; Module 3 clarification pending). */
  transportDocObservation?: string;
  result: InspectionResult;
  // Phase 16 — Intelligent Inspection Assistant (additive, optional)
  ocrReviews?: OcrReviewRecord[];
  consistencyObservations?: ConsistencyObservation[];
  duplicateReview?: DuplicateReviewAcknowledgement;
  // Phase 19 — Rapid Inspection Workflow & Progressive Data Entry (additive, optional)
  inspectionMode?: InspectionMode;
  voice?: VoiceRecord;
  cashCheckStatus?: CashCheckStatus;
  quickFindings?: QuickFindingCode[];
  quickFindingsNote?: string;
  optionalFieldsStatus?: OptionalFieldsCompletionStatus;
  /** Phase 24: officer notes on the attached photos and video, keyed by media ID. */
  evidenceRemarks?: string;
  evidenceNotes?: Record<string, string>;
}

export type IncidentCategory = 'cash' | 'liquor' | 'drugs' | 'weapons' | 'other';

export type IncidentStatus =
  | 'reported'
  | 'acknowledged'
  | 'investigating'
  | 'closed';

export interface TimelineEntry {
  time: string;
  userId: string;
  action: string;
  note?: string;
}

export interface Incident {
  id: string;
  inspectionId: string;
  checkPostId: string;
  category: IncidentCategory;
  description: string;
  evidence: string[];
  status: IncidentStatus;
  assignedTo?: string;
  createdAt: string;
  timeline: TimelineEntry[];
}

export interface SharedData {
  checkPosts: CheckPost[];
  inspections: Inspection[];
  incidents: Incident[];
}

export const CHECK_POST_CATEGORIES: CheckPostCategory[] = [
  'Static Surveillance',
  'Highway',
  'Inter-District',
  'Border',
  'Town Entry',
];

export const VEHICLE_TYPES: VehicleType[] = [
  'Car',
  'SUV',
  'Two-Wheeler',
  'Auto-Rickshaw',
  'Goods Carrier',
  'Truck',
  'Bus',
  'Other',
];

export const INCIDENT_CATEGORIES: { value: IncidentCategory; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'liquor', label: 'Liquor' },
  { value: 'drugs', label: 'Drugs' },
  { value: 'weapons', label: 'Weapons' },
  { value: 'other', label: 'Other' },
];

/** Election outcome of a record. An earlier document-only result is not a violation. */
export function inspectionOutcome(result: InspectionResult): InspectionOutcome {
  return result === 'suspected' ? 'suspected' : 'cleared';
}

/** Issues that are election violations; drops `document_issue` from earlier records. */
export function violationIssues(
  issues: InspectionIssueType[] | undefined
): IncidentCategory[] {
  return (issues ?? []).filter(
    (issue): issue is IncidentCategory => issue !== 'document_issue'
  );
}

export const INCIDENT_STATUSES: { value: IncidentStatus; label: string }[] = [
  { value: 'reported', label: 'Reported' },
  { value: 'acknowledged', label: 'Acknowledged' },
  { value: 'investigating', label: 'Investigating' },
  { value: 'closed', label: 'Closed' },
];

// ---------------------------------------------------------------------------
// Vehicle Journey Monitoring & Intelligence Contracts (additive; P0)
// ---------------------------------------------------------------------------
export type JourneyStatus =
  | 'ACTIVE'
  | 'ARRIVED'
  | 'OVERDUE'
  | 'DISCREPANCY'
  | 'COMPLETED'
  | 'CANCELLED';

export type JourneyEventType =
  | 'JOURNEY_STARTED'
  | 'CHECKPOINT_ARRIVED'
  | 'ROUTE_DISCREPANCY'
  | 'EARLY_ARRIVAL'
  | 'LATE_ARRIVAL'
  | 'JOURNEY_OVERDUE'
  | 'ROUTE_MODIFIED'
  | 'ROUTE_ESTIMATE_UPDATED'
  | 'DISCREPANCY_ACKNOWLEDGED'
  | 'ANOMALY_EXPLAINED'
  | 'ALERT_REVIEWED'
  | 'JOURNEY_COMPLETED'
  | 'JOURNEY_CANCELLED';

export type JourneyAlertType =
  | 'ROUTE_DISCREPANCY'
  | 'OVERDUE_ARRIVAL'
  | 'EARLY_ARRIVAL'
  | 'LATE_ARRIVAL';

export type JourneyAlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';

export type JourneyRealtimeEventType =
  | 'journey.created'
  | 'journey.updated'
  | 'journey.arrived'
  | 'journey.overdue'
  | 'journey.discrepancy'
  | 'journey.estimate.updated'
  | 'journey.early_arrival'
  | 'journey.late_arrival'
  | 'journey.explanation.recorded'
  | 'journey.alert.reviewed'
  | 'journey.completed';

export interface VehicleJourney {
  id: string;
  vehicleNumber: string;
  displayVehicleNumber?: string;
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
  startedAt: string;
  lastSeenAt: string;
  lastSeenCheckpostId: string;
  status: JourneyStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  closureReason: string | null;
}

export interface JourneyEvent {
  id: string;
  journeyId: string;
  inspectionId: string | null;
  checkpostId: string;
  officerId: string;
  observedAt: string;
  eventType: JourneyEventType;
  previousExpectedCheckpostId: string | null;
  actualCheckpostId: string | null;
  previousDestination?: string | null;
  newDestination?: string | null;
  newExpectedCheckpostId?: string | null;
  explanation: string | null;
  createdAt: string;
}

export interface JourneyAlert {
  id: string;
  journeyId: string;
  vehicleNumber: string;
  alertType: JourneyAlertType;
  expectedCheckpostId: string | null;
  actualCheckpostId: string | null;
  expectedArrivalAt: string | null;
  observedAt: string;
  status: JourneyAlertStatus;
  driverExplanation?: string | null;
  flaggedForSupervisoryReview?: boolean;
  reviewedBy: string | null;
  reviewedAt: string | null;
  resolutionNotes: string | null;
  createdAt: string;
}

export interface JourneyRealtimeEvent {
  id: string;
  type: JourneyRealtimeEventType;
  journeyId: string;
  vehicleNumber: string;
  alertId?: string;
  checkpostId?: string;
  occurredAt: string;
  summary: string;
}

export const JOURNEY_STATUSES: JourneyStatus[] = [
  'ACTIVE',
  'ARRIVED',
  'OVERDUE',
  'DISCREPANCY',
  'COMPLETED',
  'CANCELLED',
];

export const DEFAULT_OVERDUE_GRACE_MINUTES = 30;

// ---------------------------------------------------------------------------
// Travel Time Anomaly Detection (TTAD) Contracts (additive; P0)
// ---------------------------------------------------------------------------
export type RouteEstimateSource =
  | 'osrm'
  | 'valhalla'
  | 'authorized_provider'
  | 'admin_configured'
  | 'cached_road'
  | 'fictional_demo'
  | 'manual_duration'
  | 'unavailable';

export type EstimateQuality = 'high' | 'medium' | 'low' | 'fictional' | 'unavailable';

export type ArrivalClassification =
  | 'ON_TIME'
  | 'EARLY_ARRIVAL'
  | 'LATE_ARRIVAL'
  | 'OVERDUE_NOT_ARRIVED'
  | 'INSUFFICIENT_DATA';

export type TravelTimeAnomalyType = 'EARLY_ARRIVAL' | 'LATE_ARRIVAL';

export type TravelTimeReviewStatus =
  | 'OPEN'
  | 'EXPLANATION_RECORDED'
  | 'REFERRED_FOR_REVIEW'
  | 'ACKNOWLEDGED'
  | 'RESOLVED';

export type TravelTimeExplanationCategory =
  | 'traffic_congestion'
  | 'road_closure_diversion'
  | 'vehicle_breakdown'
  | 'intermediate_stop'
  | 'passenger_requirement'
  | 'business_personal_stop'
  | 'alternative_route'
  | 'incorrect_initial_estimate'
  | 'incorrect_departure_time'
  | 'explanation_unavailable'
  | 'other';

export interface VehicleCategoryTolerance {
  earlyToleranceMinutes?: number;
  lateToleranceMinutes?: number;
}

export interface CheckpostRouteEstimate {
  id: string;
  originCheckpostId: string;
  destinationCheckpostId: string;
  roadDistanceKm: number | null;
  estimatedDurationMinutes: number;
  source: RouteEstimateSource;
  calculatedAt: string;
  expiresAt: string | null;
  estimateQuality: EstimateQuality;
  optionalRouteGeometry?: [number, number][]; // [lat, lng] polyline points (estimated road path, NOT GPS track)
  configuredBy: string | null;
  overrideReason: string | null;
  earlyToleranceMinutes?: number;
  lateToleranceMinutes?: number;
  vehicleCategoryTolerances?: Partial<Record<VehicleType, VehicleCategoryTolerance>>;
}

export interface RouteEstimateAuditEntry {
  id: string;
  routeEstimateId: string;
  originCheckpostId: string;
  destinationCheckpostId: string;
  action: 'CREATED' | 'OVERRIDDEN' | 'REFRESHED' | 'TOLERANCES_UPDATED';
  previousDistanceKm: number | null;
  previousDurationMinutes: number | null;
  newDistanceKm: number | null;
  newDurationMinutes: number;
  source: RouteEstimateSource;
  reason: string;
  actorId: string;
  createdAt: string;
}

export interface JourneyLeg {
  id: string;
  journeyId: string;
  originCheckpostId: string;
  expectedDestinationCheckpostId: string | null;
  actualDestinationCheckpostId: string | null;
  departureAt: string;
  departureTimeSource: 'inspection_completion' | 'recorded_departure' | 'manual';
  estimatedDistanceKm: number | null;
  estimatedDurationMinutes: number | null;
  systemExpectedArrivalAt: string | null;
  driverDeclaredArrivalAt: string | null;
  effectiveExpectedArrivalAt: string | null;
  durationOverrideReason?: string | null;
  actualArrivalAt: string | null;
  actualDurationMinutes: number | null;
  timeDeviationMinutes: number | null;
  earlyToleranceMinutes: number;
  lateToleranceMinutes: number;
  estimateSource: RouteEstimateSource;
  routeEstimateSnapshot: CheckpostRouteEstimate | null;
  arrivalClassification: ArrivalClassification;
  officerExplanation: string | null;
  explanationCategory?: TravelTimeExplanationCategory | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TravelTimeAnomaly {
  id: string;
  journeyId: string;
  journeyLegId: string;
  inspectionId: string | null;
  vehicleNumber: string;
  anomalyType: TravelTimeAnomalyType;
  expectedDurationMinutes: number;
  actualDurationMinutes: number;
  deviationMinutes: number; // negative for early, positive for late
  expectedArrivalAt: string;
  actualArrivalAt: string;
  originCheckpostId: string;
  expectedCheckpostId: string | null;
  actualCheckpostId: string;
  estimateSource: RouteEstimateSource;
  earlyToleranceMinutes: number;
  lateToleranceMinutes: number;
  explanationCategory: TravelTimeExplanationCategory | null;
  explanationNotes: string | null;
  officerId: string;
  reviewStatus: TravelTimeReviewStatus;
  reviewedBy?: string | null;
  resolutionNotes?: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export const DEFAULT_LATE_TOLERANCE_MINUTES = 30;
export const DEFAULT_EARLY_TOLERANCE_MIN_MINUTES = 5;
export const DEFAULT_EARLY_TOLERANCE_RATIO = 0.25;

export const TRAVEL_TIME_EXPLANATION_CATEGORIES: {
  value: TravelTimeExplanationCategory;
  label: string;
}[] = [
  { value: 'traffic_congestion', label: 'Traffic congestion' },
  { value: 'road_closure_diversion', label: 'Road closure or diversion' },
  { value: 'vehicle_breakdown', label: 'Vehicle breakdown' },
  { value: 'intermediate_stop', label: 'Intermediate stop' },
  { value: 'passenger_requirement', label: 'Passenger requirement' },
  { value: 'business_personal_stop', label: 'Business or personal stop' },
  { value: 'alternative_route', label: 'Alternative route' },
  { value: 'incorrect_initial_estimate', label: 'Incorrect initial estimate' },
  { value: 'incorrect_departure_time', label: 'Incorrect recorded departure time' },
  { value: 'explanation_unavailable', label: 'Driver unable to provide an explanation' },
  { value: 'other', label: 'Other' },
];

// ---------------------------------------------------------------------------
// Phase 9 — Evidence Integrity, Inspection Corrections & Append-Only Audit
// ---------------------------------------------------------------------------
export type EvidenceVerificationStatus =
  | 'local_unverified'
  | 'server_verified'
  | 'mismatch'
  | 'unavailable';

export interface EvidenceHistoryEntry {
  id: string;
  time: string;
  actorId: string;
  action:
    | 'uploaded'
    | 'verified_local_match'
    | 'verified_local_mismatch'
    | 'duplicate_flagged'
    | 'accessed_local'
    | 'server_verified';
  note: string;
}

export interface EvidenceMetadataRecord {
  mediaId: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  kind: 'document' | 'vehicle_photo' | 'video';
  sha256: string;
  /** Strictly distinguishes browser-computed hashes from authoritative server validation. */
  hashSource: 'client_local' | 'server_authoritative';
  verificationStatus: EvidenceVerificationStatus;
  uploadedAt: string;
  uploadedBy: string;
  checkPostId: string;
  inspectionId?: string;
  incidentId?: string;
  duplicateOfMediaId?: string;
  duplicateOfRef?: string;
  /** Officer description entered at capture. */
  description?: string;
  lastVerifiedAt?: string;
  lastVerifiedBy?: string;
  history: EvidenceHistoryEntry[];
}

export type CorrectionApprovalStatus = 'pending_review' | 'approved' | 'rejected';

export type CorrectableInspectionField =
  | 'vehicleNo'
  | 'vehicleType'
  | 'make'
  | 'purpose'
  | 'destination'
  | 'cashAmount'
  | 'cashPurpose'
  | 'goods'
  | 'remarks'
  | 'transportDocObservation';

export interface InspectionCorrection {
  id: string;
  inspectionId: string;
  checkPostId: string;
  field: CorrectableInspectionField;
  /** Immutable snapshot of the value before this correction request. */
  originalValue: string;
  correctedValue: string;
  reason: string;
  submittedBy: string;
  submittedAt: string;
  approvalStatus: CorrectionApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
}

export type AuditEntityType =
  | 'evidence'
  | 'inspection'
  | 'inspection_correction'
  | 'incident'
  | 'seizure_item'
  | 'coordination_message'
  | 'check_post'
  | 'user'
  | 'officer_assignment'
  | 'reinforcement_request'
  | 'ocr_review'
  | 'operational_insight'
  | 'personnel'
  | 'shift_definition'
  | 'weekly_roster'
  | 'roster_assignment';

export interface AuditLogEntry {
  id: string;
  time: string;
  actorId: string;
  actorRole: UserRole | 'system';
  entityType: AuditEntityType;
  entityId: string;
  checkPostId?: string;
  action: string;
  summary: string;
  previousValue?: string;
  newValue?: string;
  reason?: string;
  /** Distinguishes browser-local DEMO audit entries from backend append-only audit logs. */
  source: 'demo_local' | 'server_authoritative';
}

// ---------------------------------------------------------------------------
// Phase 11 — Digital Seizure and Custody Management (Configurable Prototype)
// ---------------------------------------------------------------------------
export type SeizureDisposition =
  | 'reported'
  | 'referred_for_examination'
  | 'detained'
  | 'seized'
  | 'released'
  | 'transferred';

export type SeizureAuthorizationStatus =
  | 'pending_authorization'
  | 'authorized'
  | 'rejected';

/** Dispositions requiring explicit supervisor/admin authorization before marked completed. */
export const AUTHORIZATION_REQUIRED_DISPOSITIONS: ReadonlySet<SeizureDisposition> =
  new Set<SeizureDisposition>(['detained', 'seized', 'released', 'transferred']);

export interface SeizureCustodyEvent {
  id: string;
  time: string;
  actorId: string;
  action: string;
  fromDisposition?: SeizureDisposition;
  toDisposition?: SeizureDisposition;
  location?: string;
  referenceNo?: string;
  note: string;
}

export interface SeizureItemRecord {
  id: string;
  incidentId: string;
  inspectionId: string;
  checkPostId: string;
  itemCategory: IncidentCategory;
  description: string;
  quantity: number;
  unit: string;
  reportedAmountOrValue?: number;
  currency: 'INR';
  disposition: SeizureDisposition;
  authorizationStatus: SeizureAuthorizationStatus;
  evidenceIds: string[];
  recordedBy: string;
  recordedAt: string;
  authorizedBy?: string;
  authorizedAt?: string;
  authorizationNote?: string;
  custodyLocation?: string;
  receiptRefNo?: string;
  custodyHistory: SeizureCustodyEvent[];
  subsequentAction?: string;
  finalDisposition?: string;
  closureNotes?: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Phase 12 — Real-Time Operational Coordination
// ---------------------------------------------------------------------------
export type CoordMessageType =
  | 'operational_update'
  | 'assistance_request'
  | 'incident_comm'
  | 'supervisory_instruction';

export type CoordMessagePriority = 'normal' | 'urgent';

export interface CoordAcknowledgement {
  userId: string;
  acknowledgedAt: string;
  responseNote?: string;
}

/** What an officer reports seeing at their post. There is no traffic feed behind it. */
export type CongestionLevel = 'none' | 'moderate' | 'heavy';

export interface CoordinationMessage {
  congestionLevel?: CongestionLevel;
  id: string;
  type: CoordMessageType;
  priority: CoordMessagePriority;
  senderId: string;
  senderRole: UserRole;
  checkPostId?: string;
  targetCheckPostId?: string;
  incidentId?: string;
  subject: string;
  body: string;
  createdAt: string;
  requiresAcknowledgement: boolean;
  acknowledgements: CoordAcknowledgement[];
  resolvedAt?: string;
  resolvedBy?: string;
  resolutionNote?: string;
}

export type CoordinationRealtimeEventType =
  | 'coord.message.created'
  | 'coord.message.acknowledged'
  | 'coord.message.resolved'
  | 'evidence.verified'
  | 'correction.submitted'
  | 'correction.reviewed'
  | 'seizure.recorded'
  | 'seizure.updated'
  | 'assignment.created'
  | 'assignment.reassigned'
  | 'checkpost.extended'
  | 'reinforcement.created'
  | 'reinforcement.updated'
  | 'ocr.reviewed'
  | 'insight.reviewed'
  | 'roster.published'
  | 'roster.updated'
  | 'shift.assigned';

export interface AppLanguagePreference {
  language: 'en' | 'kn';
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Phase 15 — Dynamic Checkpost Management, Weekly Deployments & Reinforcement
// ---------------------------------------------------------------------------
export type OfficerAssignmentKind = 'weekly_cycle' | 'reinforcement_temporary';

export type OfficerAssignmentStatus =
  | 'upcoming'
  | 'current'
  | 'completed'
  | 'early_reassigned';

export interface OfficerAssignment {
  id: string;
  officerId: string;
  checkPostId: string;
  assignmentKind: OfficerAssignmentKind;
  startDate: string; // YYYY-MM-DD (inclusive)
  endDate: string;   // YYYY-MM-DD (inclusive; 7-day cycle = start + 6 days)
  status: OfficerAssignmentStatus;
  createdBy: string;
  createdAt: string;
  /** Set when created from an approved reinforcement request; preserves original weekly cycle. */
  originatingRequestId?: string;
  earlyReassignmentReason?: string;
  earlyReassignedBy?: string;
  earlyReassignedAt?: string;
  replacedByAssignmentId?: string;
  notes?: string;
}

export type ReinforcementUrgency = 'normal' | 'high' | 'urgent';

export type ReinforcementRequestStatus =
  | 'pending'
  | 'acknowledged'
  | 'approved'
  | 'rejected'
  | 'fulfilled'
  | 'closed';

export interface ReinforcementHistoryEntry {
  id: string;
  time: string;
  actorId: string;
  action: string;
  status: ReinforcementRequestStatus;
  note: string;
}

export interface ReinforcementRequest {
  id: string;
  checkPostId: string;
  requestedBy: string;
  requestedAt: string;
  additionalOfficersNeeded: number;
  /** Phase 18 — Optional requested role & department for multi-department reinforcement. */
  requiredRole?: StaffRoleCode;
  requiredDepartment?: StaffDepartment;
  reason: string;
  urgency: ReinforcementUrgency;
  expectedDuration: string;
  remarks?: string;
  status: ReinforcementRequestStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
  assignedOfficerIds?: string[];
  assignedPersonnelIds?: string[];
  temporaryAssignmentIds?: string[];
  tempStartDate?: string;
  tempEndDate?: string;
  tempShiftId?: string;
  history: ReinforcementHistoryEntry[];
  updatedAt: string;
}

export const REINFORCEMENT_STATUSES: ReinforcementRequestStatus[] = [
  'pending',
  'acknowledged',
  'approved',
  'rejected',
  'fulfilled',
  'closed',
];

export const DEFAULT_WEEKLY_CYCLE_DAYS = 7;

// ---------------------------------------------------------------------------
// Phase 16 — Intelligent Inspection Assistant (OCR, Consistency, Duplicates)
// ---------------------------------------------------------------------------
export type SupportedOcrDocType =
  | 'plate'
  | 'rc'
  | 'licence'
  | 'insurance'
  | 'permit';

export type OcrFieldKey =
  | 'vehicleNo'
  | 'documentNumber'
  | 'issueDate'
  | 'expiryDate'
  | 'holderName'
  | 'documentCategory';

export type OcrConfidenceSource =
  | 'word_level'
  | 'line_level'
  | 'document_level'
  | 'unavailable';

export type OcrFieldDecision = 'confirmed' | 'edited' | 'rejected' | 'manual';

export interface OcrFieldReviewEntry {
  field: OcrFieldKey;
  /** Masked for sensitive document numbers when persisted in logs; full value lives on Inspection.documents only. */
  extractedPreview?: string;
  finalPreview?: string;
  confidenceSource: OcrConfidenceSource;
  confidenceScore: number | null;
  decision: OcrFieldDecision;
  remark?: string;
}

export interface OcrReviewRecord {
  id: string;
  docType: SupportedOcrDocType;
  mediaId?: string;
  scannedAt: string;
  reviewedAt: string;
  reviewedBy: string;
  assetMode: 'local_self_hosted' | 'cdn_fallback';
  engineConfidence: number | null;
  confidenceNote: string;
  fields: OcrFieldReviewEntry[];
  /** Explicitly separates officer-confirmed OCR reading from government DB verification. */
  verificationSource: 'officer_confirmed_local_ocr';
}

export type ConsistencyWarningCode =
  | 'vehicle_mismatch'
  | 'document_number_mismatch'
  | 'expired_before_inspection'
  | 'invalid_date_format'
  | 'ambiguous_date_format'
  | 'issue_after_expiry'
  | 'missing_expected_field'
  | 'cross_document_mismatch';

export interface ConsistencyObservation {
  id: string;
  code: ConsistencyWarningCode;
  severity: 'warning' | 'info';
  field: string;
  comparedLeft: string;
  comparedRight: string;
  message: string;
  reason: string;
  status: 'open' | 'corrected' | 'dismissed';
  dismissalRemark?: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface DuplicateReviewAcknowledgement {
  previousInspectionIds: string[];
  previousRefNos: string[];
  windowMinutes: number;
  classification: 'accidental_repeat_risk' | 'legitimate_subsequent_candidate';
  acknowledgedBy: string;
  acknowledgedAt: string;
  remark?: string;
}

// ---------------------------------------------------------------------------
// Phase 17 — Explainable Operational Anomaly Detection (Aggregate Only)
// ---------------------------------------------------------------------------
export type InsightCategory =
  | 'unusual_activity_for_review'
  | 'data_requires_review';

export type InsightRuleCode =
  | 'incident_rate_change'
  | 'inspection_volume_change'
  | 'category_mix_shift'
  | 'data_completeness_gap'
  | 'reporting_total_mismatch'
  | 'unrecorded_period_gap';

export type InsightReviewStatus =
  | 'open'
  | 'reviewed'
  | 'dismissed'
  | 'resolved';

export interface AnomalyRuleConfig {
  minBaselineInspections: number;
  minCurrentInspections: number;
  /** Minimum % change in rate per 100 inspections to surface an incident-rate observation. */
  incidentRateChangePct: number;
  /** Minimum absolute change in incidents to avoid low-volume noise (e.g. 0 → 1). */
  incidentAbsMinDelta: number;
  /** Minimum % change in inspections per active operating day. */
  volumeChangePct: number;
  /** Minimum percentage-point shift in a reported incident category's share. */
  categoryShareDeltaPts: number;
  /** Minimum incident count inside the current period before evaluating category shifts. */
  minCategoryPeriodIncidents: number;
  /** Minimum % of records missing key operational fields to raise a data-quality warning. */
  missingDataThresholdPct: number;
  /** Default comparison period length in days. */
  defaultPeriodDays: 7 | 14 | 30;
}

export interface InsightReviewHistoryEntry {
  id: string;
  time: string;
  actorId: string;
  status: InsightReviewStatus;
  note: string;
  reason?: string;
}

export interface InsightReviewRecord {
  dedupKey: string;
  status: InsightReviewStatus;
  reviewedBy: string;
  reviewedAt: string;
  note: string;
  dismissalReason?: string;
  followUpNotes: string[];
  history: InsightReviewHistoryEntry[];
}

export interface InsightPeriodSeriesPoint {
  label: string;
  baseline: number;
  current: number;
}

export interface OperationalInsight {
  id: string;
  dedupKey: string;
  ruleCode: InsightRuleCode;
  category: InsightCategory;
  title: string;
  scopeType: 'district' | 'taluk' | 'checkpost';
  scopeId: string;
  scopeLabel: string;
  periodStart: string;
  periodEnd: string;
  comparisonStart: string;
  comparisonEnd: string;
  baselineCount: number;
  observedCount: number;
  baselineRate?: number;
  observedRate?: number;
  rateUnit?: string;
  absoluteDiff: number;
  percentDiff: number | null;
  thresholdUsed: string;
  exactReason: string;
  supportingData: Record<string, string | number>;
  periodSeries: InsightPeriodSeriesPoint[];
  suggestedReportLink: string;
}

// ---------------------------------------------------------------------------
// Phase 18 — Multi-Department Shift, Weekly Rotation & Personnel Management
// ---------------------------------------------------------------------------
export type StaffDepartment = 'police' | 'home_guard' | 'revenue' | 'excise';

export type StaffRoleCode =
  | 'asi'
  | 'head_constable'
  | 'constable'
  | 'home_guard'
  | 'revenue_rep'
  | 'excise_rep';

export const STAFF_ROLE_META: Record<
  StaffRoleCode,
  { label: string; shortLabel: string; department: StaffDepartment }
> = {
  asi: { label: 'Assistant Sub-Inspector (ASI)', shortLabel: 'ASI', department: 'police' },
  head_constable: { label: 'Head Constable', shortLabel: 'HC', department: 'police' },
  constable: { label: 'Constable', shortLabel: 'PC', department: 'police' },
  home_guard: { label: 'Home Guard', shortLabel: 'HG', department: 'home_guard' },
  revenue_rep: { label: 'Revenue Dept. Representative', shortLabel: 'Revenue', department: 'revenue' },
  excise_rep: { label: 'Excise Dept. Representative', shortLabel: 'Excise', department: 'excise' },
};

export const ALL_STAFF_ROLES: StaffRoleCode[] = [
  'asi',
  'head_constable',
  'constable',
  'home_guard',
  'revenue_rep',
  'excise_rep',
];

export const ALL_DEPARTMENTS: StaffDepartment[] = [
  'police',
  'home_guard',
  'revenue',
  'excise',
];

export type PersonnelAvailability = 'available' | 'on_leave' | 'unavailable';

export interface PersonnelRecord {
  id: string;
  name: string;
  department: StaffDepartment;
  designation: StaffRoleCode;
  policeStation: string;
  badgeRef?: string;
  active: boolean;
  availability: PersonnelAvailability;
  /** Optional link to login account (`User.id`). Minimal fields only — no unnecessary PII. */
  userId?: string;
}

export interface ShiftDefinition {
  id: string;
  code: 'morning' | 'afternoon' | 'night';
  name: string;
  /** 24-hour HH:MM local time */
  startTime: string;
  durationHours: number;
}

export type RosterStatus = 'draft' | 'published' | 'active' | 'completed' | 'archived';

export interface WeeklyRoster {
  id: string;
  weekStartDate: string; // YYYY-MM-DD (inclusive)
  weekEndDate: string;   // YYYY-MM-DD (inclusive; start + 6 days)
  policeStation: string;
  checkPostId: string;
  status: RosterStatus;
  createdBy: string;
  createdAt: string;
  publishedBy?: string;
  publishedAt?: string;
  archivedAt?: string;
  exceptionReason?: string;
  exceptionApprovedBy?: string;
  notes?: string;
}

export type RosterAssignmentStatus =
  | 'assigned'
  | 'superseded'
  | 'reinforcement_temporary';

export interface RosterShiftAssignment {
  id: string;
  rosterId: string;
  checkPostId: string;
  policeStation: string;
  date: string; // YYYY-MM-DD (shift start calendar date)
  shiftId: string;
  roleCode: StaffRoleCode;
  personnelId: string;
  status: RosterAssignmentStatus;
  originatingRequestId?: string;
  assignedBy: string;
  assignedAt: string;
  modificationReason?: string;
  previousPersonnelId?: string;
  supersededById?: string;
}

export interface RoleRequirementsConfig {
  counts: Record<StaffRoleCode, number>;
}

