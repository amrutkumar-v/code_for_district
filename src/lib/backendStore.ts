/**
 * BACKEND mode: every mutating store action becomes a server command. The server runs the same
 * business rules inside a database transaction, then the client re-reads its authorised workspace.
 * Call sites `await` the action; DEMO mode keeps the synchronous local implementation.
 */
import { useAppStore } from '../store';
import { apiClient, ApiError, generateIdempotencyKey } from './apiClient';
import { backendDataProvider } from './dataProvider';
import { createRealtimeAdapter, type RealtimeAdapterHandle } from './realtimeAdapter';

export const REMOTE_ACTIONS = [
  'updateUser', 'submitInspection', 'updateIncident', 'addCheckPost', 'updateCheckPost', 'startJourney',
  'updateJourneyRoute', 'acknowledgeJourneyDiscrepancy', 'completeJourney', 'cancelJourney', 'reviewJourneyAlert',
  'detectOverdueJourneys', 'setJourneyGraceMinutes', 'upsertRouteEstimate', 'reviewTravelTimeAnomaly',
  'registerEvidenceMetadata', 'recordEvidenceCheck', 'requestInspectionCorrection', 'addInspectionAmendment',
  'reviewInspectionCorrection', 'addSeizureItem', 'updateSeizureDisposition', 'sendCoordMessage',
  'acknowledgeCoordMessage', 'resolveCoordMessage', 'extendCheckPostDates', 'createOfficerAssignment',
  'renewOfficerAssignment', 'submitReinforcementRequest', 'updateReinforcementRequestStatus', 'upsertPersonnelRecord',
  'updateShiftDefinitions', 'updateRoleRequirements', 'createWeeklyRoster', 'assignRosterShift',
  'removeRosterShiftAssignment', 'publishWeeklyRoster', 'prepareNextRotationRoster', 'archiveWeeklyRoster',
  'setDuplicateWindowMinutes', 'updateAnomalyConfig', 'reviewOperationalInsight',
] as const;

const VERSIONED = new Set(['updateIncident', 'updateCheckPost', 'updateUser']);

export async function refreshWorkspace(): Promise<void> {
  const snapshot = await backendDataProvider.fetchWorkspaceSnapshot();
  // A late response must not repopulate the store after sign-out.
  if (useAppStore.getState().sessionStatus === 'authenticated') {
    useAppStore.getState().hydrateBackendSnapshot(snapshot);
  }
}

const inFlight = new Map<string, Promise<unknown>>();

export function runRemoteCommand(name: string, args: unknown[]): Promise<unknown> {
  const signature = `${name}:${JSON.stringify(args)}`;
  const pending = inFlight.get(signature);
  if (pending) return pending; // double click: same request, same result
  // Updates name their record first; the server refuses them (409) if it changed since this copy was read.
  const version =
    VERSIONED.has(name) && typeof args[0] === 'string' ? useAppStore.getState().recordVersions?.[args[0]] : undefined;
  const run = (async () => {
    try {
      const res = await apiClient.post<{ result: unknown }>(
        `/api/commands/${name}`,
        { args },
        {
          idempotencyKey: generateIdempotencyKey(name),
          retryIdempotentMutation: true,
          headers: version ? { 'X-Record-Version': String(version) } : undefined,
        }
      );
      await refreshWorkspace().catch(() =>
        useAppStore.getState().setLastSyncError('Saved, but the latest records could not be reloaded.')
      );
      return res.result;
    } catch (err) {
      // On a conflict, show the newer record so the person can decide again.
      if (err instanceof ApiError && err.status === 409) await refreshWorkspace().catch(() => undefined);
      useAppStore.getState().setLastSyncError(err instanceof Error ? err.message : 'The server rejected the action.');
      throw err;
    } finally {
      inFlight.delete(signature);
    }
  })();
  inFlight.set(signature, run);
  return run;
}

function readCsrfCookie(): string | null {
  return /(?:^|; )ecp_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? null;
}

let realtime: RealtimeAdapterHandle | null = null;
let refreshTimer: number | undefined;
const scheduleRefresh = () => {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => void refreshWorkspace().catch(() => undefined), 150);
};

export function installBackendIntegration(): void {
  apiClient.setCsrfTokenGetter(readCsrfCookie);

  const remote = Object.fromEntries(
    REMOTE_ACTIONS.map((name) => [name, (...args: unknown[]) => runRemoteCommand(name, args)])
  );
  const localLogout = useAppStore.getState().logout;
  useAppStore.setState({
    ...remote,
    logout: () => {
      // Server session first; the CSRF cookie is still needed for this request.
      void backendDataProvider.logout().catch(() => undefined);
      localLogout();
    },
  } as never);

  useAppStore.subscribe((state, previous) => {
    if (state.sessionStatus === previous.sessionStatus) return;
    if (state.sessionStatus === 'authenticated') {
      realtime = createRealtimeAdapter({
        onEvent: scheduleRefresh,
        onDomainEvent: scheduleRefresh,
        onReconnect: scheduleRefresh,
        onStatusChange: (status) => useAppStore.getState().setConnectionStatus(status),
      });
      realtime.connect();
    } else {
      realtime?.disconnect();
      realtime = null;
    }
  });
}
