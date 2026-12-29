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

export interface CheckPost {
  id: string;
  name: string;
  lat: number;
  lng: number;
  policeStation: string;
  category: CheckPostCategory;
  status: CheckPostStatus;
  officerIds: string[];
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
  | 'JOURNEY_OVERDUE'
  | 'ROUTE_MODIFIED'
  | 'DISCREPANCY_ACKNOWLEDGED'
  | 'ALERT_REVIEWED'
  | 'JOURNEY_COMPLETED'
  | 'JOURNEY_CANCELLED';

export type JourneyAlertType = 'ROUTE_DISCREPANCY' | 'OVERDUE_ARRIVAL';

export type JourneyAlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';

export type JourneyRealtimeEventType =
  | 'journey.created'
  | 'journey.updated'
  | 'journey.arrived'
  | 'journey.overdue'
  | 'journey.discrepancy'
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
