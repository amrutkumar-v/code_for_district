/**
 * Rebuilds a journey from checkpoint observations. Between two observations nothing is known about
 * where the vehicle went: this is not GPS tracking.
 */
import type { JourneyEvent, JourneyLeg, VehicleJourney } from '../types';

export interface Visit {
  checkpostId: string;
  observedAt: string;
  inspectionId: string | null;
  events: JourneyEvent[];
}

/** Events an officer recorded with the vehicle in front of them. Reviews and overdue notices are not sightings. */
const isObservation = (e: JourneyEvent) =>
  e.eventType === 'JOURNEY_STARTED' || e.eventType === 'CHECKPOINT_ARRIVED' || e.eventType === 'ROUTE_DISCREPANCY' ||
  (Boolean(e.inspectionId) && e.eventType !== 'ALERT_REVIEWED' && e.eventType !== 'ANOMALY_EXPLAINED');

export function buildReplay(journey: VehicleJourney, events: JourneyEvent[], legs: JourneyLeg[]) {
  const timeline = events
    .filter((e) => e.journeyId === journey.id)
    .sort((a, b) => a.observedAt.localeCompare(b.observedAt) || a.createdAt.localeCompare(b.createdAt));
  const visits: Visit[] = [];
  for (const e of timeline.filter(isObservation)) {
    const last = visits[visits.length - 1];
    if (last && last.checkpostId === e.checkpostId && (!e.inspectionId || !last.inspectionId || e.inspectionId === last.inspectionId)) {
      last.inspectionId ??= e.inspectionId;
      last.events.push(e);
    } else {
      visits.push({ checkpostId: e.checkpostId, observedAt: e.observedAt, inspectionId: e.inspectionId, events: [e] });
    }
  }
  const ownLegs = legs.filter((l) => l.journeyId === journey.id).sort((a, b) => a.departureAt.localeCompare(b.departureAt));
  const expected = [journey.originCheckpostId];
  for (const leg of ownLegs) if (leg.expectedDestinationCheckpostId) expected.push(leg.expectedDestinationCheckpostId);
  if (!ownLegs.length && journey.expectedNextCheckpostId) expected.push(journey.expectedNextCheckpostId);
  return { timeline, visits, legs: ownLegs, expected };
}
