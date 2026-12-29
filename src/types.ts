export type UserRole = 'officer' | 'supervisor' | 'admin';

export interface User {
  id: string;
  name: string;
  role: UserRole;
  checkPostId?: string;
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
}

export interface Person {
  name: string;
  phone?: string;
  idType?: string;
  idNumber?: string;
}

export type DocumentType = 'licence' | 'rc' | 'insurance' | 'other';

export type DocumentStatus = 'verified' | 'missing' | 'expired' | 'mismatch';

export interface DocumentCheck {
  type: DocumentType;
  number: string;
  expiryDate?: string;
  status: DocumentStatus;
  remarks?: string;
  attachmentIds?: string[];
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

export type InspectionResult = 'cleared' | 'document_issue' | 'suspected';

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
  documents: DocumentCheck[];
  cashAmount: number;
  cashPurpose?: string;
  goods: string;
  photos: string[];
  photoIds?: string[];
  videoId?: string;
  issues?: InspectionIssueType[];
  issueDescription?: string;
  overrideReason?: string;
  remarks: string;
  result: InspectionResult;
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

export const DOCUMENT_TYPES: { value: DocumentType; label: string }[] = [
  { value: 'licence', label: 'Driving Licence' },
  { value: 'rc', label: 'RC Book' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'other', label: 'Other Permit' },
];

export const DOCUMENT_STATUSES: DocumentStatus[] = [
  'verified',
  'missing',
  'expired',
  'mismatch',
];

export const INCIDENT_CATEGORIES: { value: IncidentCategory; label: string }[] = [
  { value: 'cash', label: 'Cash' },
  { value: 'liquor', label: 'Liquor' },
  { value: 'drugs', label: 'Drugs' },
  { value: 'weapons', label: 'Weapons' },
  { value: 'other', label: 'Other' },
];

export const INSPECTION_ISSUE_TYPES: {
  value: InspectionIssueType;
  label: string;
}[] = [
  { value: 'document_issue', label: 'Document issue' },
  { value: 'cash', label: 'Cash' },
  { value: 'liquor', label: 'Liquor' },
  { value: 'drugs', label: 'Drugs' },
  { value: 'weapons', label: 'Weapons' },
  { value: 'other', label: 'Other' },
];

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
