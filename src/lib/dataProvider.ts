import type {
  CheckPost,
  CheckpostRouteEstimate,
  Incident,
  IncidentStatus,
  Inspection,
  JourneyAlert,
  JourneyAlertStatus,
  JourneyEvent,
  JourneyLeg,
  TravelTimeAnomaly,
  TravelTimeExplanationCategory,
  TravelTimeReviewStatus,
  User,
  UserRole,
  VehicleJourney,
  VehicleType,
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
}

export interface DataProvider {
  readonly mode: 'demo' | 'backend';
  // Auth (§4.1)
  login(credentials: BackendCredentials): Promise<User>;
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
      return client.post<User>('/api/auth/login', credentials);
    },

    async logout() {
      await client.post<void>('/api/auth/logout');
    },

    getCurrentUser(signal) {
      return client.get<User | null>('/api/auth/me', { signal });
    },

    async fetchWorkspaceSnapshot(signal) {
      const [
        usersRes,
        checkPostsRes,
        inspectionsRes,
        incidentsRes,
        alertsRes,
        estimatesRes,
      ] = await Promise.all([
        client.get<User[] | { items: User[] }>('/api/admin/users', { signal }).catch(() => []),
        client.get<CheckPost[] | { items: CheckPost[] }>('/api/checkposts', { signal }),
        client.get<Inspection[] | { items: Inspection[] }>('/api/inspections', { signal }),
        client.get<Incident[] | { items: Incident[] }>('/api/incidents', { signal }),
        client.get<{ alerts?: JourneyAlert[] } | JourneyAlert[]>('/api/journey-alerts', { signal }),
        client.get<CheckpostRouteEstimate[] | { items: CheckpostRouteEstimate[] }>('/api/route-estimates', { signal }),
      ]);

      return {
        users: unwrapList(usersRes),
        checkPosts: unwrapList(checkPostsRes),
        inspections: unwrapList(inspectionsRes),
        incidents: unwrapList(incidentsRes),
        journeys: [], // Hydrated via /api/journeys once pagination envelope is finalized
        journeyEvents: [],
        journeyAlerts: Array.isArray(alertsRes) ? alertsRes : alertsRes?.alerts ?? [],
        journeyLegs: [],
        travelTimeAnomalies: [],
        routeEstimates: unwrapList(estimatesRes),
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
      return client.patch<Incident>(`/api/incidents/${encodeURIComponent(id)}`, patch);
    },

    addIncidentNote(id, note) {
      return client.post<Incident>(`/api/incidents/${encodeURIComponent(id)}/notes`, { note });
    },

    createCheckPost(input) {
      return client.post<CheckPost>('/api/checkposts', input);
    },

    updateCheckPostCoordinates(id, payload) {
      return client.patch<CheckPost>(
        `/api/checkposts/${encodeURIComponent(id)}/coordinates`,
        payload
      );
    },

    updateUser(id, patch) {
      return client.patch<User>(`/api/admin/users/${encodeURIComponent(id)}`, patch);
    },

    recordJourneyArrival(req) {
      const key = req.idempotencyKey ?? generateIdempotencyKey('arr');
      return client.post<SubmitInspectionResponse>(
        `/api/journeys/${encodeURIComponent(req.journeyId)}/arrivals`,
        req,
        { idempotencyKey: key }
      );
    },

    reviewJourneyAlert(alertId, patch) {
      return client.patch<JourneyAlert>(
        `/api/journey-alerts/${encodeURIComponent(alertId)}`,
        patch
      );
    },

    reviewTravelTimeAnomaly(anomalyId, patch) {
      return client.patch<TravelTimeAnomaly>(
        `/api/travel-time-anomalies/${encodeURIComponent(anomalyId)}`,
        patch
      );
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
  };
}

export const backendDataProvider = createBackendDataProvider();
