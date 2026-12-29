import type { User, UserRole } from '../../src/types';
import { HttpError } from './db';

type Args = unknown[];
type State = Record<string, unknown>;
type Obj = Record<string, unknown>;

const O: UserRole = 'officer';
const M: UserRole = 'station_roster_manager';
const S: UserRole = 'supervisor';
const A: UserRole = 'admin';

interface Command {
  roles: UserRole[];
  /** Replaces client-claimed identity, time and scope with server values; rejects out-of-scope targets. */
  prepare?: (args: Args, user: User, state: State) => Args;
}

const obj = (v: unknown, name = 'input'): Obj => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(422, 'VALIDATION', `${name} must be an object.`);
  return v as Obj;
};
const omit = (v: Obj, ...keys: string[]): Obj => Object.fromEntries(Object.entries(v).filter(([k]) => !keys.includes(k)));

function ownPost(user: User): string {
  if (!user.checkPostId) throw new HttpError(403, 'FORBIDDEN', 'You are not assigned to a check post.');
  return user.checkPostId;
}

/** Officers may only act on records belonging to their own check post. */
function requireOwnRecord(user: User, state: State, key: string, id: unknown): void {
  if (user.role !== O) return;
  const found = (state[key] as Obj[]).find((r) => (r.id ?? r.mediaId) === id);
  if (!found || found.checkPostId !== ownPost(user)) {
    throw new HttpError(403, 'FORBIDDEN', 'That record is outside your check post.');
  }
}

const atOwnPost = (field: string): Command['prepare'] => (args, user) => {
  const input = obj(args[0]);
  return [user.role === O ? { ...input, [field]: ownPost(user) } : input];
};

export const COMMANDS: Record<string, Command> = {
  submitInspection: {
    roles: [O],
    prepare: (args, user) => {
      const input = obj(args[0]);
      const post = ownPost(user);
      const inspection = {
        ...omit(obj(input.inspection, 'inspection'), 'id', 'refNo', 'createdAt'),
        officerId: user.id,
        checkPostId: post,
      };
      const incident = input.incident
        ? { ...omit(obj(input.incident, 'incident'), 'id', 'createdAt', 'timeline', 'assignedTo'), status: 'reported' }
        : undefined;
      return [{ inspection, incident, journeyAction: input.journeyAction }];
    },
  },
  updateIncident: {
    roles: [S, A],
    prepare: (args, user) => {
      const [id, patch, entry] = args;
      // Timeline, identifiers and links are never client-writable.
      const p = obj(patch, 'patch');
      const safe: Obj = {};
      if (p.status !== undefined) safe.status = p.status;
      if ('assignedTo' in p) safe.assignedTo = p.assignedTo ?? undefined;
      const e = entry ? obj(entry, 'timeline entry') : undefined;
      return [id, safe, e ? { action: String(e.action ?? ''), note: e.note, userId: user.id } : undefined];
    },
  },
  updateUser: {
    roles: [A],
    prepare: (args, user, state) => {
      const [id, patch] = args;
      const p = obj(patch, 'patch');
      const safe: Obj = {};
      if (p.role !== undefined) safe.role = p.role;
      if ('checkPostId' in p) safe.checkPostId = p.checkPostId || undefined;
      if (Array.isArray(p.stationScope)) safe.stationScope = p.stationScope;
      if (safe.role !== undefined && safe.role !== A) {
        const users = state.users as User[];
        const target = users.find((u) => u.id === id);
        if (id === user.id) throw new HttpError(422, 'VALIDATION', 'You cannot remove your own administrator role.');
        if (target?.role === A && users.filter((u) => u.role === A).length <= 1) {
          throw new HttpError(422, 'VALIDATION', 'At least one administrator must remain.');
        }
      }
      return [id, safe];
    },
  },
  addCheckPost: { roles: [A], prepare: (args) => [omit(obj(args[0]), 'id', 'updatedAt', 'updatedBy')] },
  updateCheckPost: { roles: [A], prepare: (args) => [args[0], omit(obj(args[1], 'patch'), 'id', 'updatedAt', 'updatedBy')] },
  startJourney: {
    roles: [O],
    prepare: (args, user) => [
      { ...omit(obj(args[0]), 'id', 'observedAt'), officerId: user.id, originCheckpostId: ownPost(user) },
    ],
  },
  updateJourneyRoute: { roles: [O, S, A], prepare: atOwnPost('checkpostId') },
  acknowledgeJourneyDiscrepancy: { roles: [O, S, A], prepare: atOwnPost('checkpostId') },
  completeJourney: { roles: [O, S, A], prepare: atOwnPost('checkpostId') },
  cancelJourney: { roles: [O, S, A], prepare: atOwnPost('checkpostId') },
  reviewJourneyAlert: { roles: [S, A] },
  reviewTravelTimeAnomaly: { roles: [S, A] },
  detectOverdueJourneys: { roles: [S, A] },
  setJourneyGraceMinutes: { roles: [S, A] },
  upsertRouteEstimate: {
    roles: [O, S, A],
    prepare: (args, user) => {
      const [estimate, action, reason] = args;
      if (user.role === O && action !== 'CREATED' && action !== 'REFRESHED') {
        throw new HttpError(403, 'FORBIDDEN', 'Only supervisors or administrators may override route estimates.');
      }
      return [{ ...obj(estimate, 'estimate'), configuredBy: user.id }, action, reason];
    },
  },
  registerEvidenceMetadata: {
    roles: [O, S, A],
    // Filled from the server-side media table by the engine: client hashes are not trusted.
  },
  recordEvidenceCheck: {
    roles: [O, S, A],
    prepare: (args, user, state) => {
      const input = obj(args[0]);
      requireOwnRecord(user, state, 'evidenceRecords', input.mediaId);
      return [input];
    },
  },
  requestInspectionCorrection: {
    roles: [O, S, A],
    prepare: (args, user, state) => {
      requireOwnRecord(user, state, 'inspections', obj(args[0]).inspectionId);
      return args;
    },
  },
  addInspectionAmendment: {
    roles: [O, S, A],
    prepare: (args, user, state) => {
      requireOwnRecord(user, state, 'inspections', obj(args[0]).inspectionId);
      return args;
    },
  },
  reviewInspectionCorrection: { roles: [S, A] },
  addSeizureItem: {
    roles: [O, S, A],
    prepare: (args, user, state) => {
      requireOwnRecord(user, state, 'incidents', obj(args[0]).incidentId);
      return args;
    },
  },
  updateSeizureDisposition: { roles: [S, A] },
  sendCoordMessage: { roles: [O, M, S, A] },
  acknowledgeCoordMessage: { roles: [O, M, S, A] },
  resolveCoordMessage: { roles: [O, M, S, A] },
  extendCheckPostDates: { roles: [A, S] },
  createOfficerAssignment: { roles: [A, S] },
  renewOfficerAssignment: { roles: [A, S] },
  submitReinforcementRequest: { roles: [O, S, A], prepare: atOwnPost('checkPostId') },
  updateReinforcementRequestStatus: { roles: [S, A] },
  upsertPersonnelRecord: { roles: [A, M] },
  updateShiftDefinitions: { roles: [A] },
  updateRoleRequirements: { roles: [A] },
  createWeeklyRoster: { roles: [A, M] },
  assignRosterShift: { roles: [A, M] },
  removeRosterShiftAssignment: { roles: [A, M] },
  publishWeeklyRoster: { roles: [A, M] },
  prepareNextRotationRoster: { roles: [A, M] },
  archiveWeeklyRoster: { roles: [A, M] },
  setDuplicateWindowMinutes: { roles: [A] },
  updateAnomalyConfig: { roles: [A] },
  reviewOperationalInsight: { roles: [S, A] },
};
