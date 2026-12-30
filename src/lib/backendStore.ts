/**
 * BACKEND mode: every mutating store action becomes a server command. The server runs the same
 * business rules inside a database transaction, then the client re-reads its authorised workspace.
 * Call sites `await` the action; DEMO mode keeps the synchronous local implementation.
 */
import { useAppStore } from '../store';
import { apiClient, ApiError, generateIdempotencyKey } from './apiClient';
import { backendDataProvider } from './dataProvider';
import { pinnedVersion, useConflictStore } from './conflicts';
import { onSessionChange, queueIfOffline } from './offline';
import { createRealtimeAdapter, type RealtimeAdapterHandle } from './realtimeAdapter';
import { versionTarget } from './versionTargets';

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

export async function refreshWorkspace(): Promise<void> {
  const snapshot = await backendDataProvider.fetchWorkspaceSnapshot();
  // A late response must not repopulate the store after sign-out.
  if (useAppStore.getState().sessionStatus === 'authenticated') {
    useAppStore.getState().hydrateBackendSnapshot(snapshot);
  }
}

const inFlight = new Map<string, Promise<unknown>>();
const lastPerRecord = new Map<string, Promise<unknown>>();

export function runRemoteCommand(name: string, args: unknown[], forceVersion?: number): Promise<unknown> {
  const signature = `${name}:${JSON.stringify(args)}`;
  const pending = inFlight.get(signature);
  if (pending) return pending; // double click: same request, same result
  const target = versionTarget(name, args);
  // Two quick changes to one record go in order, so the second is based on the first.
  const before = (target && lastPerRecord.get(target)) || Promise.resolve();
  const run = before
    .catch(() => undefined)
    .then(() => send(name, args, target, forceVersion))
    .finally(() => inFlight.delete(signature));
  inFlight.set(signature, run);
  if (target) lastPerRecord.set(target, run);
  return run;
}

async function send(name: string, args: unknown[], target: string | null, forceVersion?: number): Promise<unknown> {
  // An open edit form keeps the version it was opened with, even if a live update has arrived since.
  const version = target ? forceVersion ?? pinnedVersion(target) ?? useAppStore.getState().recordVersions?.[target] ?? 0 : undefined;
  // A spoken inspection keeps one key across retries, so a lost reply cannot save it twice.
  const voiceRef = (args[0] as { inspection?: { voice?: { clientRef?: string } } } | undefined)?.inspection?.voice?.clientRef;
  const key = name === 'submitInspection' && voiceRef ? `voice-${voiceRef}` : generateIdempotencyKey(name); // reused if the request has to be queued
  try {
    const res = await apiClient.post<{ result: unknown }>(
      `/api/commands/${name}`,
      { args },
      {
        idempotencyKey: key,
        retryIdempotentMutation: true,
        headers: version === undefined ? undefined : { 'X-Record-Version': String(version) },
      }
    );
    await refreshWorkspace().catch(() =>
      useAppStore.getState().setLastSyncError('Saved, but the latest records could not be reloaded.')
    );
    return res.result;
  } catch (err) {
    await queueIfOffline(name, args, key, version, err);
    if (target && err instanceof ApiError && err.status === 409) {
      await refreshWorkspace().catch(() => undefined);
      const details = err.details as { current?: Record<string, unknown> | null; currentVersion?: number } | undefined;
      if (details?.currentVersion !== undefined) {
        useConflictStore.getState().raise({ command: name, args, current: details.current ?? null, currentVersion: details.currentVersion });
      }
    }
    useAppStore.getState().setLastSyncError(err instanceof Error ? err.message : 'The server rejected the action.');
    throw err;
  }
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

  // A page kept for Back/Forward must not hold a stream open: browsers allow only a few connections per server.
  window.addEventListener('pagehide', () => realtime?.disconnect());
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) {
      realtime?.connect();
      scheduleRefresh();
    }
  });

  useAppStore.subscribe((state, previous) => {
    if (state.sessionStatus === previous.sessionStatus) return;
    void onSessionChange(state.sessionStatus === 'authenticated', refreshWorkspace);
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
