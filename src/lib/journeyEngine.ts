import type { BadgeVariant } from '../components/ui';
import {
  DEFAULT_OVERDUE_GRACE_MINUTES,
  INSPECTION_ISSUE_TYPES,
  type CheckPost,
  type Incident,
  type Inspection,
  type InspectionIssueType,
  type JourneyAlert,
  type JourneyAlertStatus,
  type JourneyAlertType,
  type JourneyEvent,
  type JourneyEventType,
  type JourneyStatus,
  type VehicleJourney,
} from '../types';

export function normalizePlate(value: string): string {
  return value.toUpperCase().replace(/[\s-]+/g, '');
}

const ISSUE_LABEL_MAP = new Map<InspectionIssueType, string>(
  INSPECTION_ISSUE_TYPES.map((item) => [item.value, item.label])
);

export const JOURNEY_STATUS_META: Record<
  JourneyStatus,
  { label: string; variant: BadgeVariant; description: string }
> = {
  ACTIVE: {
    label: 'Active',
    variant: 'navy',
    description: 'En route to declared next checkpoint or local destination.',
  },
  ARRIVED: {
    label: 'Arrived',
    variant: 'cleared',
    description: 'Observed at expected or intermediate checkpoint.',
  },
  OVERDUE: {
    label: 'Overdue',
    variant: 'amber',
    description:
      'Expected arrival window passed without a recorded arrival. Does not establish actual location.',
  },
  DISCREPANCY: {
    label: 'Discrepancy',
    variant: 'amber',
    description:
      'Observed at a different checkpoint than declared. Observation requiring verification, not proof of wrongdoing.',
  },
  COMPLETED: {
    label: 'Completed',
    variant: 'active',
    description: 'Journey closed cleanly with recorded reason.',
  },
  CANCELLED: {
    label: 'Cancelled',
    variant: 'inactive',
    description: 'Journey cancelled with recorded reason.',
  },
};

export const JOURNEY_EVENT_LABELS: Record<JourneyEventType, string> = {
  JOURNEY_STARTED: 'Journey started',
  CHECKPOINT_ARRIVED: 'Checkpoint arrived',
  ROUTE_DISCREPANCY: 'Route discrepancy observed',
  EARLY_ARRIVAL: 'Early arrival discrepancy',
  LATE_ARRIVAL: 'Late arrival discrepancy',
  JOURNEY_OVERDUE: 'Expected arrival overdue',
  ROUTE_MODIFIED: 'Declared route modified',
  ROUTE_ESTIMATE_UPDATED: 'Route estimate updated',
  DISCREPANCY_ACKNOWLEDGED: 'Discrepancy acknowledged',
  ANOMALY_EXPLAINED: 'Travel time explanation recorded',
  ALERT_REVIEWED: 'Supervisory alert review',
  JOURNEY_COMPLETED: 'Journey completed',
  JOURNEY_CANCELLED: 'Journey cancelled',
};

export const JOURNEY_ALERT_TYPE_LABELS: Record<JourneyAlertType, string> = {
  ROUTE_DISCREPANCY: 'Route discrepancy',
  OVERDUE_ARRIVAL: 'Overdue arrival',
  EARLY_ARRIVAL: 'Early arrival',
  LATE_ARRIVAL: 'Late arrival',
};

export const JOURNEY_ALERT_STATUS_META: Record<
  JourneyAlertStatus,
  { label: string; variant: BadgeVariant }
> = {
  OPEN: { label: 'Open', variant: 'amber' },
  ACKNOWLEDGED: { label: 'Acknowledged', variant: 'navy' },
  RESOLVED: { label: 'Resolved', variant: 'cleared' },
};

export function isActiveJourneyStatus(status: JourneyStatus): boolean {
  return status !== 'COMPLETED' && status !== 'CANCELLED';
}

export function isJourneyOverdue(
  journey: VehicleJourney,
  nowMs: number = Date.now(),
  graceMinutes: number = DEFAULT_OVERDUE_GRACE_MINUTES
): boolean {
  if (!isActiveJourneyStatus(journey.status)) return false;
  if (!journey.expectedNextCheckpostId || !journey.expectedArrivalAt) return false;
  const expectedMs = new Date(journey.expectedArrivalAt).getTime();
  if (Number.isNaN(expectedMs)) return false;
  return nowMs > expectedMs + Math.max(0, graceMinutes) * 60_000;
}

/**
 * Returns the effective status for display. When an ACTIVE journey exceeds
 * expectedArrivalAt + graceMinutes without an arrival, it surfaces as OVERDUE
 * without mutating historical records.
 */
export function getEffectiveJourneyStatus(
  journey: VehicleJourney,
  nowMs: number = Date.now(),
  graceMinutes: number = DEFAULT_OVERDUE_GRACE_MINUTES
): JourneyStatus {
  if (journey.status === 'ACTIVE' && isJourneyOverdue(journey, nowMs, graceMinutes)) {
    return 'OVERDUE';
  }
  return journey.status;
}

export type ArrivalEvaluation =
  | {
      kind: 'none';
      isOverdue: false;
      expectedCheckpostId: null;
      actualCheckpostId: string;
      explanation: string;
    }
  | {
      kind: 'expected_arrival';
      isOverdue: boolean;
      expectedCheckpostId: string;
      actualCheckpostId: string;
      explanation: string;
    }
  | {
      kind: 'discrepancy';
      isOverdue: boolean;
      expectedCheckpostId: string;
      actualCheckpostId: string;
      explanation: string;
    }
  | {
      kind: 'unscheduled_checkpoint';
      isOverdue: false;
      expectedCheckpostId: null;
      actualCheckpostId: string;
      explanation: string;
    };

/**
 * Deterministic, explainable rule engine comparing an observed checkpoint
 * against the active journey's declared next checkpoint.
 */
export function evaluateArrivalOutcome(
  journey: VehicleJourney | null | undefined,
  actualCheckpostId: string,
  observedAtIso: string,
  graceMinutes: number = DEFAULT_OVERDUE_GRACE_MINUTES
): ArrivalEvaluation {
  if (!journey || !isActiveJourneyStatus(journey.status) || !actualCheckpostId) {
    return {
      kind: 'none',
      isOverdue: false,
      expectedCheckpostId: null,
      actualCheckpostId,
      explanation: 'No active journey to correlate.',
    };
  }

  const observedMs = new Date(observedAtIso).getTime();
  const isOverdue = isJourneyOverdue(
    journey,
    Number.isNaN(observedMs) ? Date.now() : observedMs,
    graceMinutes
  );

  if (!journey.expectedNextCheckpostId) {
    return {
      kind: 'unscheduled_checkpoint',
      isOverdue: false,
      expectedCheckpostId: null,
      actualCheckpostId,
      explanation:
        'Active journey had no onward checkpost declared (local destination). Officer may record this visit, update the route, or complete the journey.',
    };
  }

  // Vehicle re-inspected or modified at the same checkpoint it has not departed from yet
  // is NOT a route discrepancy.
  if (journey.lastSeenCheckpostId === actualCheckpostId) {
    return {
      kind: 'unscheduled_checkpoint',
      isOverdue: false,
      expectedCheckpostId: null,
      actualCheckpostId,
      explanation:
        'Vehicle is still at its last recorded checkpost. Continue monitoring or choose Update Journey to modify the declared route (original declaration is preserved).',
    };
  }

  if (journey.expectedNextCheckpostId === actualCheckpostId) {
    return {
      kind: 'expected_arrival',
      isOverdue,
      expectedCheckpostId: journey.expectedNextCheckpostId,
      actualCheckpostId,
      explanation: isOverdue
        ? `Arrived at declared checkpoint (${actualCheckpostId}) after the expected arrival grace period (${graceMinutes} min).`
        : `Arrived at declared next checkpoint (${actualCheckpostId}).`,
    };
  }

  return {
    kind: 'discrepancy',
    isOverdue,
    expectedCheckpostId: journey.expectedNextCheckpostId,
    actualCheckpostId,
    explanation: `Observed at ${actualCheckpostId} instead of declared next checkpoint ${journey.expectedNextCheckpostId}. This is an observation requiring verification, not proof of wrongdoing.`,
  };
}

export interface CheckpointMovementStep {
  id: string;
  source: 'inspection' | 'journey_event';
  timestamp: string;
  checkpostId: string;
  checkpostName: string;
  label: string;
  detail: string;
  eventType?: JourneyEventType;
  result?: Inspection['result'];
  inspectionRefNo?: string;
}

export interface VehicleJourneyIntelligence {
  normalizedVehicleNumber: string;
  activeJourney: VehicleJourney | null;
  effectiveStatus: JourneyStatus | null;
  previousInspection: Inspection | null;
  previousCheckpostName: string | null;
  previousInspectionIssues: string[];
  unresolvedIncidents: Incident[];
  activeJourneyEvents: JourneyEvent[];
  activeJourneyAlerts: JourneyAlert[];
  pastJourneys: VehicleJourney[];
  checkpointMovements: CheckpointMovementStep[];
  isOverdue: boolean;
}

export function getVehicleJourneyIntelligence(
  vehicleNo: string,
  inspections: Inspection[],
  incidents: Incident[],
  journeys: VehicleJourney[],
  journeyEvents: JourneyEvent[],
  journeyAlerts: JourneyAlert[],
  checkPosts: CheckPost[],
  graceMinutes: number = DEFAULT_OVERDUE_GRACE_MINUTES,
  nowMs: number = Date.now()
): VehicleJourneyIntelligence {
  const normalized = normalizePlate(vehicleNo);
  if (!normalized) {
    return {
      normalizedVehicleNumber: '',
      activeJourney: null,
      effectiveStatus: null,
      previousInspection: null,
      previousCheckpostName: null,
      previousInspectionIssues: [],
      unresolvedIncidents: [],
      activeJourneyEvents: [],
      activeJourneyAlerts: [],
      pastJourneys: [],
      checkpointMovements: [],
      isOverdue: false,
    };
  }

  const cpNameMap = new Map(checkPosts.map((cp) => [cp.id, cp.name]));

  const matchedInspections = inspections
    .filter((ins) => normalizePlate(ins.vehicleNo) === normalized)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const matchedInspectionIds = new Set(matchedInspections.map((i) => i.id));
  const unresolvedIncidents = incidents
    .filter(
      (inc) =>
        matchedInspectionIds.has(inc.inspectionId) && inc.status !== 'closed'
    )
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const previousInspection = matchedInspections[0] ?? null;
  const previousInspectionIssues: string[] = [];
  if (previousInspection) {
    const issueSet = new Set<InspectionIssueType>();
    for (const issue of previousInspection.issues ?? []) issueSet.add(issue);
    if (previousInspection.result === 'document_issue') issueSet.add('document_issue');
    for (const inc of incidents) {
      if (inc.inspectionId === previousInspection.id) issueSet.add(inc.category);
    }
    for (const key of issueSet) {
      previousInspectionIssues.push(ISSUE_LABEL_MAP.get(key) ?? key);
    }
  }

  const matchedJourneys = journeys
    .filter((j) => normalizePlate(j.vehicleNumber) === normalized)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  const activeJourney =
    matchedJourneys.find((j) => isActiveJourneyStatus(j.status)) ?? null;
  const pastJourneys = matchedJourneys.filter((j) => j.id !== activeJourney?.id);

  const activeJourneyEvents = activeJourney
    ? journeyEvents
        .filter((ev) => ev.journeyId === activeJourney.id)
        .sort(
          (a, b) =>
            new Date(a.observedAt).getTime() - new Date(b.observedAt).getTime()
        )
    : [];

  const activeJourneyAlerts = activeJourney
    ? journeyAlerts
        .filter((al) => al.journeyId === activeJourney.id)
        .sort(
          (a, b) =>
            new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime()
        )
    : [];

  // Build unified chronological checkpoint movement history
  const movements: CheckpointMovementStep[] = [];
  for (const ins of matchedInspections) {
    movements.push({
      id: `mov-ins-${ins.id}`,
      source: 'inspection',
      timestamp: ins.createdAt,
      checkpostId: ins.checkPostId,
      checkpostName: cpNameMap.get(ins.checkPostId) ?? ins.checkPostId,
      label: `Inspection ${ins.refNo}`,
      detail: `${ins.vehicleType} • Result: ${
        ins.result === 'document_issue'
          ? 'Document issue'
          : ins.result === 'suspected'
            ? 'Suspected violation'
            : 'Cleared'
      }`,
      result: ins.result,
      inspectionRefNo: ins.refNo,
    });
  }
  for (const ev of activeJourneyEvents) {
    if (
      ev.eventType === 'JOURNEY_STARTED' ||
      ev.eventType === 'CHECKPOINT_ARRIVED' ||
      ev.eventType === 'ROUTE_DISCREPANCY' ||
      ev.eventType === 'ROUTE_MODIFIED' ||
      ev.eventType === 'JOURNEY_COMPLETED'
    ) {
      const cpId = ev.actualCheckpostId ?? ev.checkpostId;
      movements.push({
        id: `mov-ev-${ev.id}`,
        source: 'journey_event',
        timestamp: ev.observedAt,
        checkpostId: cpId,
        checkpostName: cpNameMap.get(cpId) ?? cpId,
        label: JOURNEY_EVENT_LABELS[ev.eventType],
        detail: ev.explanation ?? 'Journey lifecycle update',
        eventType: ev.eventType,
      });
    }
  }
  movements.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
  );

  const overdue = activeJourney
    ? isJourneyOverdue(activeJourney, nowMs, graceMinutes)
    : false;
  const effectiveStatus = activeJourney
    ? getEffectiveJourneyStatus(activeJourney, nowMs, graceMinutes)
    : null;

  return {
    normalizedVehicleNumber: normalized,
    activeJourney,
    effectiveStatus,
    previousInspection,
    previousCheckpostName: previousInspection
      ? cpNameMap.get(previousInspection.checkPostId) ?? previousInspection.checkPostId
      : activeJourney
        ? cpNameMap.get(activeJourney.lastSeenCheckpostId) ??
          activeJourney.lastSeenCheckpostId
        : null,
    previousInspectionIssues,
    unresolvedIncidents,
    activeJourneyEvents,
    activeJourneyAlerts,
    pastJourneys,
    checkpointMovements: movements,
    isOverdue: overdue,
  };
}

/**
 * Returns the distinct observed checkpost IDs in chronological order for a journey.
 * Used on GIS map to clearly distinguish observed visits from declared next checkpost.
 */
export function getObservedCheckpostSequence(
  journey: VehicleJourney,
  events: JourneyEvent[]
): string[] {
  const sorted = events
    .filter((ev) => ev.journeyId === journey.id)
    .sort(
      (a, b) =>
        new Date(a.observedAt).getTime() - new Date(b.observedAt).getTime()
    );

  const seq: string[] = [];
  const pushUniqueAdjacent = (cpId: string | null) => {
    if (!cpId) return;
    if (seq[seq.length - 1] !== cpId) seq.push(cpId);
  };

  pushUniqueAdjacent(journey.originCheckpostId);
  for (const ev of sorted) {
    if (
      ev.eventType === 'JOURNEY_STARTED' ||
      ev.eventType === 'CHECKPOINT_ARRIVED' ||
      ev.eventType === 'ROUTE_DISCREPANCY'
    ) {
      pushUniqueAdjacent(ev.actualCheckpostId ?? ev.checkpostId);
    }
  }
  pushUniqueAdjacent(journey.lastSeenCheckpostId);
  return seq;
}

export function formatDurationMinutes(minutes: number | undefined): string {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return '—';
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hrs === 0) return `${mins} min`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}
