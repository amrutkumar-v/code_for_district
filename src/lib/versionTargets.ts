/**
 * Which stored record each update is based on. Shared by the client (sends the version it showed)
 * and the server (refuses the write when the record has moved on). Keys are `table/id`.
 */
type Input = Record<string, unknown> | undefined;

const byField = (table: string, field: string) => (args: unknown[]) => {
  const id = (args[0] as Input)?.[field];
  return typeof id === 'string' && id ? `${table}/${id}` : null;
};
const byId = (table: string) => (args: unknown[]) => (typeof args[0] === 'string' ? `${table}/${args[0]}` : null);
const fixed = (key: string) => () => key;

const TARGETS: Record<string, (args: unknown[]) => string | null> = {
  updateUser: byId('users'),
  updateIncident: byId('incidents'),
  updateCheckPost: byId('check_posts'),
  extendCheckPostDates: byField('check_posts', 'checkPostId'),
  reviewJourneyAlert: byField('journey_alerts', 'alertId'),
  reviewTravelTimeAnomaly: byField('travel_time_anomalies', 'anomalyId'),
  updateJourneyRoute: byField('journeys', 'journeyId'),
  recordJourneyArrival: byField('journeys', 'journeyId'),
  completeJourney: byField('journeys', 'journeyId'),
  cancelJourney: byField('journeys', 'journeyId'),
  acknowledgeJourneyDiscrepancy: byField('journeys', 'journeyId'),
  acknowledgeCoordMessage: byField('coord_messages', 'messageId'),
  resolveCoordMessage: byField('coord_messages', 'messageId'),
  updateReinforcementRequestStatus: byField('reinforcement_requests', 'requestId'),
  updateSeizureDisposition: byField('seizure_items', 'seizureId'),
  reviewInspectionCorrection: byField('inspection_corrections', 'correctionId'),
  upsertPersonnelRecord: byField('personnel_records', 'id'),
  renewOfficerAssignment: byField('officer_assignments', 'assignmentId'),
  removeRosterShiftAssignment: byField('roster_assignments', 'assignmentId'),
  assignRosterShift: byField('roster_assignments', 'replaceAssignmentId'),
  publishWeeklyRoster: byField('weekly_rosters', 'rosterId'),
  archiveWeeklyRoster: byId('weekly_rosters'),
  updateShiftDefinitions: fixed('shift_definitions/*'),
  updateRoleRequirements: fixed('settings/roleRequirements'),
  setJourneyGraceMinutes: fixed('settings/journeyGraceMinutes'),
  setDuplicateWindowMinutes: fixed('settings/duplicateWindowMinutes'),
  updateAnomalyConfig: fixed('settings/anomalyConfig'),
  reviewOperationalInsight: byField('insight_reviews', 'dedupKey'),
};

export function versionTarget(command: string, args: unknown[]): string | null {
  return Object.hasOwn(TARGETS, command) ? TARGETS[command](args) : null;
}

/** Versions of the records last read, for REST callers that are not the store-driven screens. */
export const knownVersions: { current: Record<string, number> } = { current: {} };

export function versionHeader(command: string, args: unknown[]): Record<string, string> {
  const target = versionTarget(command, args);
  return target ? { 'X-Record-Version': String(knownVersions.current[target] ?? 0) } : {};
}
