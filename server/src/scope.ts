/**
 * The rows each command reads. Reference tables (users, posts, shifts, settings) are small and always
 * loaded; growing tables are fetched only by id, vehicle, journey, incident or week.
 * A collection that is not listed is loaded empty, so the action can only add to it.
 */
import { normalizeVehicleNo } from '../../src/store';
import type { User } from '../../src/types';
import type { CollectionKey } from './state';

export type Filter = 'all' | { where: string; params: unknown[] };
export type Scope = Partial<Record<CollectionKey, Filter>>;

type Obj = Record<string, unknown>;
const at = (v: unknown, k: string): unknown => (v && typeof v === 'object' ? (v as Obj)[k] : undefined);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const eq = (column: string, value: unknown): Filter => ({ where: `${column} = $1`, params: [text(value)] });

/** `journeys` selects the journey rows; events, alerts, legs and anomalies follow them. */
function journeys(where: string, params: unknown[]): Scope {
  const child: Filter = { where: `journey_id in (select id from ecp.journeys where ${where})`, params };
  return {
    journeys: { where, params },
    journeyEvents: child,
    journeyAlerts: child,
    journeyLegs: child,
    travelTimeAnomalies: child,
    routeEstimates: 'all',
  };
}
const journeyById = (id: unknown) => journeys('id = $1', [text(id)]);
const journeyOf = (table: string, id: unknown) =>
  journeys(`id in (select journey_id from ecp.${table} where id = $1)`, [text(id)]);

const weekOf = (rosterSql: string, params: unknown[]): Scope => ({
  weeklyRosters: { where: `id in (${rosterSql})`, params },
  personnelRecords: 'all',
  rosterAssignments: {
    where: `exists (select 1 from ecp.weekly_rosters w where w.id in (${rosterSql})
      and shift_date >= ((w.doc->>'weekStartDate')::date - 7)::text
      and shift_date < ((w.doc->>'weekStartDate')::date + 14)::text)`,
    params,
  },
});

export function scopeFor(command: string, args: unknown[], user: User): Scope {
  const a = args[0];
  switch (command) {
    case 'submitInspection': {
      const plate = normalizeVehicleNo(text(at(at(a, 'inspection'), 'vehicleNo')));
      const samePlate = `ecp.plate(doc->>'vehicleNo') = $1`;
      return {
        ...journeys(`ecp.plate(doc->>'vehicleNumber') = $1 or id = $2`, [plate, text(at(at(a, 'journeyAction'), 'journeyId'))]),
        inspections: { where: samePlate, params: [plate] },
        incidents: { where: `inspection_id in (select id from ecp.inspections where ${samePlate})`, params: [plate] },
      };
    }
    case 'startJourney':
      return journeys(`ecp.plate(doc->>'vehicleNumber') = $1`, [normalizeVehicleNo(text(at(a, 'vehicleNumber')))]);
    case 'updateJourneyRoute':
    case 'completeJourney':
    case 'cancelJourney':
    case 'acknowledgeJourneyDiscrepancy':
      return journeyById(at(a, 'journeyId'));
    case 'reviewJourneyAlert':
      return journeyOf('journey_alerts', at(a, 'alertId'));
    case 'reviewTravelTimeAnomaly':
      return journeyOf('travel_time_anomalies', at(a, 'anomalyId'));
    case 'detectOverdueJourneys':
      return journeys(`upper(doc->>'status') not in ('COMPLETED','CANCELLED')`, []);
    case 'recordJourneyArrival':
      return journeyById(at(a, 'journeyId'));
    case 'attachOcrReview':
    case 'acknowledgeDuplicateInspection':
      return { inspections: eq('id', at(a, 'inspectionId')) };
    case 'updateIncident':
      return { incidents: eq('id', a) };
    case 'upsertRouteEstimate':
      return { routeEstimates: 'all' };
    case 'registerEvidenceMetadata':
      return {
        evidenceRecords: { where: 'id = any($1)', params: [(Array.isArray(a) ? a : []).map((r) => text(at(r, 'mediaId')))] },
      };
    case 'recordEvidenceCheck':
      return { evidenceRecords: eq('id', at(a, 'mediaId')) };
    case 'requestInspectionCorrection':
    case 'addInspectionAmendment':
      return { inspections: eq('id', at(a, 'inspectionId')), inspectionCorrections: eq('inspection_id', at(a, 'inspectionId')) };
    case 'reviewInspectionCorrection':
      return {
        inspectionCorrections: eq('id', at(a, 'correctionId')),
        inspections: { where: 'id in (select inspection_id from ecp.inspection_corrections where id = $1)', params: [text(at(a, 'correctionId'))] },
      };
    case 'addSeizureItem':
      return { incidents: eq('id', at(a, 'incidentId')), seizureItems: eq('incident_id', at(a, 'incidentId')) };
    case 'updateSeizureDisposition': {
      const incident = 'select incident_id from ecp.seizure_items where id = $1';
      const params = [text(at(a, 'seizureId'))];
      return {
        seizureItems: { where: `incident_id in (${incident})`, params },
        incidents: { where: `id in (${incident})`, params },
      };
    }
    case 'acknowledgeCoordMessage':
    case 'resolveCoordMessage':
      return { coordMessages: eq('id', at(a, 'messageId')) };
    case 'createOfficerAssignment':
    case 'renewOfficerAssignment':
      return { officerAssignments: 'all' };
    case 'submitReinforcementRequest':
      return { reinforcementRequests: eq('check_post_id', user.role === 'officer' ? user.checkPostId : at(a, 'checkPostId')) };
    case 'updateReinforcementRequestStatus':
      return {
        reinforcementRequests: eq('id', at(a, 'requestId')),
        officerAssignments: 'all',
        personnelRecords: 'all',
        rosterAssignments: { where: `shift_date >= (current_date - 30)::text`, params: [] },
      };
    case 'upsertPersonnelRecord':
      return { personnelRecords: 'all' };
    case 'createWeeklyRoster':
      return { weeklyRosters: eq('check_post_id', at(a, 'checkPostId')) };
    case 'prepareNextRotationRoster':
      return {
        weeklyRosters: { where: 'check_post_id in (select check_post_id from ecp.weekly_rosters where id = $1)', params: [text(a)] },
      };
    case 'assignRosterShift':
    case 'publishWeeklyRoster':
      return weekOf('select id from ecp.weekly_rosters where id = $1', [text(at(a, 'rosterId'))]);
    case 'removeRosterShiftAssignment':
      return {
        rosterAssignments: eq('id', at(a, 'assignmentId')),
        weeklyRosters: { where: 'id in (select roster_id from ecp.roster_assignments where id = $1)', params: [text(at(a, 'assignmentId'))] },
      };
    case 'archiveWeeklyRoster':
      return { weeklyRosters: eq('id', a) };
    default:
      return {};
  }
}
