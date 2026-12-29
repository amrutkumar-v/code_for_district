import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flag,
  MapPin,
  Navigation,
  Route,
} from 'lucide-react';
import { Badge, Button } from '../ui';
import {
  JOURNEY_STATUS_META,
  evaluateArrivalOutcome,
  type VehicleJourneyIntelligence,
} from '../../lib/journeyEngine';
import type { CheckPost } from '../../types';

export type InspectJourneyMode = 'new' | 'continue' | 'update_route' | 'complete';

export interface JourneyLookupPanelProps {
  intelligence: VehicleJourneyIntelligence;
  currentCheckpostId: string;
  checkPosts: CheckPost[];
  graceMinutes: number;
  journeyMode: InspectJourneyMode;
  onModeChange: (mode: InspectJourneyMode) => void;
  discrepancyAcknowledged: boolean;
  onDiscrepancyAcknowledgedChange: (val: boolean) => void;
  driverExplanation: string;
  onDriverExplanationChange: (val: string) => void;
  flagForSupervisoryReview: boolean;
  onFlagForSupervisoryReviewChange: (val: boolean) => void;
  discrepancyError?: string;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not specified';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function JourneyLookupPanel({
  intelligence,
  currentCheckpostId,
  checkPosts,
  graceMinutes,
  journeyMode,
  onModeChange,
  discrepancyAcknowledged,
  onDiscrepancyAcknowledgedChange,
  driverExplanation,
  onDriverExplanationChange,
  flagForSupervisoryReview,
  onFlagForSupervisoryReviewChange,
  discrepancyError,
}: JourneyLookupPanelProps) {
  const cpNameMap = new Map(checkPosts.map((cp) => [cp.id, cp.name]));
  const cpName = (id: string | null | undefined) =>
    id ? cpNameMap.get(id) ?? id : 'None (terminates locally)';

  const { activeJourney, effectiveStatus, unresolvedIncidents, previousInspection } =
    intelligence;

  const arrivalEval = activeJourney
    ? evaluateArrivalOutcome(
        activeJourney,
        currentCheckpostId,
        new Date().toISOString(),
        graceMinutes
      )
    : null;

  if (!activeJourney && unresolvedIncidents.length === 0 && !previousInspection) {
    return null;
  }

  return (
    <div className="space-y-3" aria-live="polite">
      {/* Unresolved Incidents alert (separate from journey status) */}
      {unresolvedIncidents.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 p-3.5 text-xs text-red-950 space-y-1.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-red-900">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              {unresolvedIncidents.length} unresolved incident(s) on this vehicle
            </span>
            <Badge variant="suspected">Needs review</Badge>
          </div>
          <ul className="space-y-1">
            {unresolvedIncidents.slice(0, 3).map((inc) => (
              <li key={inc.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="truncate">
                  <strong>{inc.category.toUpperCase()}</strong> ({inc.status}) — {inc.description}
                </span>
                <Link
                  to={`/incidents/${inc.id}`}
                  className="inline-flex items-center gap-1 font-semibold text-red-900 underline shrink-0"
                >
                  Open
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Active Journey Summary & Discrepancy Panel */}
      {activeJourney && effectiveStatus && (
        <div
          className={[
            'rounded-xl border-2 p-4 space-y-4',
            arrivalEval?.kind === 'discrepancy'
              ? 'border-amber-500 bg-amber-50'
              : arrivalEval?.kind === 'expected_arrival'
                ? 'border-emerald-400 bg-emerald-50/70'
                : intelligence.isOverdue
                  ? 'border-amber-400 bg-amber-50/70'
                  : 'border-navy-200 bg-navy-50/70',
          ].join(' ')}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Navigation className="h-4 w-4 text-navy-800 shrink-0" aria-hidden="true" />
                <h3 className="text-sm font-bold text-navy-900">
                  Active Journey Found:{' '}
                  <span className="font-mono">{activeJourney.id}</span>
                </h3>
                <Badge variant={JOURNEY_STATUS_META[effectiveStatus].variant}>
                  {JOURNEY_STATUS_META[effectiveStatus].label}
                </Badge>
              </div>
              <p className="text-xs text-slate-600">
                Continue this active journey instead of creating a duplicate record.
              </p>
            </div>
            <Badge variant="neutral" dot={false}>
              {intelligence.normalizedVehicleNumber}
            </Badge>
          </div>

          {/* PROMINENT AMBER ROUTE DISCREPANCY NOTIFICATION */}
          {arrivalEval?.kind === 'discrepancy' && (
            <div
              role="alert"
              className="rounded-xl border-2 border-amber-500 bg-white p-4 space-y-3 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-amber-900">
                  <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
                  <p className="text-sm font-bold">
                    Route Discrepancy Detected — Verification Required
                  </p>
                </div>
                <Badge variant="amber">Observation only</Badge>
              </div>

              <p className="text-xs text-amber-950 leading-relaxed">
                This vehicle arrived at a checkpoint different from its declared route.{' '}
                <strong>
                  A route discrepancy is an observation requiring verification, not proof of wrongdoing.
                </strong>
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs bg-amber-50/70 rounded-lg border border-amber-200 p-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Vehicle Registration
                  </p>
                  <p className="font-mono font-bold text-navy-900">
                    {activeJourney.displayVehicleNumber ?? activeJourney.vehicleNumber}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Previous Checkpoint
                  </p>
                  <p className="font-semibold text-slate-900">
                    {cpName(activeJourney.lastSeenCheckpostId)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Previous Inspection Time
                  </p>
                  <p className="font-medium text-slate-800">
                    {formatDateTime(previousInspection?.createdAt ?? activeJourney.lastSeenAt)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Expected Arrival Time
                  </p>
                  <p className="font-medium text-slate-800">
                    {formatDateTime(activeJourney.expectedArrivalAt)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-amber-800">
                    Expected Checkpoint
                  </p>
                  <p className="font-bold text-amber-950">
                    {cpName(arrivalEval.expectedCheckpostId)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-red-700">
                    Actual Checkpoint
                  </p>
                  <p className="font-bold text-red-900">
                    {cpName(arrivalEval.actualCheckpostId)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Declared Destination
                  </p>
                  <p className="font-semibold text-slate-900">
                    {activeJourney.declaredDestination}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Purpose of Travel
                  </p>
                  <p className="font-medium text-slate-800">
                    {activeJourney.purposeOfTravel}
                  </p>
                </div>
              </div>

              {/* Officer acknowledgement & explanation */}
              <div className="space-y-2.5 pt-1">
                <label className="flex items-start gap-2.5 text-xs font-semibold text-slate-900 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={discrepancyAcknowledged}
                    onChange={(e) => onDiscrepancyAcknowledgedChange(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-amber-600 rounded"
                  />
                  <span>
                    I acknowledge this route discrepancy and have verified the vehicle &amp; driver declaration.
                  </span>
                </label>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="discrepancy-explanation"
                    className="text-[11px] font-semibold uppercase tracking-wide text-slate-700"
                  >
                    Driver explanation / verification note{' '}
                    {!flagForSupervisoryReview && <span className="text-red-700">*</span>}
                  </label>
                  <textarea
                    id="discrepancy-explanation"
                    rows={2}
                    value={driverExplanation}
                    onChange={(e) => onDriverExplanationChange(e.target.value)}
                    placeholder="Record why the vehicle took a different checkpoint (e.g. detour, fuel stop, updated delivery)..."
                    className={[
                      'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400',
                      discrepancyError
                        ? 'border-red-600 focus:border-red-700'
                        : 'border-amber-300 focus:border-amber-600',
                    ].join(' ')}
                  />
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={flagForSupervisoryReview}
                    onChange={(e) => onFlagForSupervisoryReviewChange(e.target.checked)}
                    className="h-4 w-4 accent-navy-800 rounded"
                  />
                  <span>Mark for supervisory review in command centre</span>
                </label>

                {discrepancyError && (
                  <p role="alert" className="text-xs font-medium text-red-700">
                    {discrepancyError}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Expected Arrival confirmation */}
          {arrivalEval?.kind === 'expected_arrival' && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-300 bg-white px-3.5 py-2.5 text-xs text-emerald-950">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
              <p>
                <strong>Expected arrival matched:</strong> This vehicle declared{' '}
                <strong>{cpName(currentCheckpostId)}</strong> as its next checkpoint.
                {arrivalEval.isOverdue
                  ? ` Note: arrival is past the ${graceMinutes}-minute grace window.`
                  : ' Arrived within the expected window.'}{' '}
                You may complete the journey or record the next leg below.
              </p>
            </div>
          )}

          {/* Overdue warning when not yet arrived */}
          {intelligence.isOverdue && arrivalEval?.kind !== 'discrepancy' && arrivalEval?.kind !== 'expected_arrival' && (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-white px-3.5 py-2.5 text-xs text-amber-950">
              <Clock className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
              <p>
                <strong>Overdue arrival:</strong> Expected arrival time (
                {formatDateTime(activeJourney.expectedArrivalAt)}) plus {graceMinutes} min grace
                period has passed. Missing checkpoint records do{' '}
                <strong>not</strong> establish the vehicle&apos;s actual location or prove a violation.
              </p>
            </div>
          )}

          {/* Active Journey key details grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="rounded-lg border border-white bg-white/90 p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Origin / Last Seen
              </p>
              <p className="font-semibold text-navy-900 mt-0.5">
                {activeJourney.origin}
              </p>
              <p className="text-[11px] text-slate-600">
                Last: {cpName(activeJourney.lastSeenCheckpostId)}
              </p>
            </div>
            <div className="rounded-lg border border-white bg-white/90 p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Declared Destination
              </p>
              <p className="font-semibold text-navy-900 mt-0.5">
                {activeJourney.declaredDestination}
              </p>
              <p className="text-[11px] text-slate-600">{activeJourney.purposeOfTravel}</p>
            </div>
            <div className="rounded-lg border border-white bg-white/90 p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Expected Next Checkpoint
              </p>
              <p className="font-semibold text-navy-900 mt-0.5">
                {cpName(activeJourney.expectedNextCheckpostId)}
              </p>
              <p className="text-[11px] text-slate-600">
                ETA: {formatDateTime(activeJourney.expectedArrivalAt)}
              </p>
            </div>
            <div className="rounded-lg border border-white bg-white/90 p-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                Previous Findings
              </p>
              {intelligence.previousInspectionIssues.length > 0 ? (
                <p className="font-semibold text-amber-900 mt-0.5">
                  {intelligence.previousInspectionIssues.join(', ')}
                </p>
              ) : (
                <p className="font-medium text-emerald-700 mt-0.5">
                  No flagged findings
                </p>
              )}
              <p className="text-[11px] text-slate-600">
                {previousInspection
                  ? `${previousInspection.refNo} (${formatDateTime(previousInspection.createdAt)})`
                  : 'No prior inspection linked'}
              </p>
            </div>
          </div>

          {/* Action Buttons: Continue / Update Route / Complete */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              className="min-h-[40px]"
              variant={journeyMode === 'continue' ? 'primary' : 'secondary'}
              leftIcon={<Navigation className="h-3.5 w-3.5" />}
              onClick={() => onModeChange('continue')}
            >
              Continue Journey
            </Button>
            <Button
              type="button"
              size="sm"
              className="min-h-[40px]"
              variant={journeyMode === 'update_route' ? 'primary' : 'secondary'}
              leftIcon={<Route className="h-3.5 w-3.5" />}
              onClick={() => onModeChange('update_route')}
            >
              Update Journey
            </Button>
            <Button
              type="button"
              size="sm"
              className="min-h-[40px]"
              variant={journeyMode === 'complete' ? 'success' : 'secondary'}
              leftIcon={<Flag className="h-3.5 w-3.5" />}
              onClick={() => onModeChange('complete')}
            >
              Complete Journey
            </Button>
          </div>

          {/* Chronological checkpoint movement history */}
          {intelligence.checkpointMovements.length > 0 && (
            <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                Checkpoint Movement History ({intelligence.checkpointMovements.length})
              </p>
              <div className="space-y-1 max-h-40 overflow-y-auto pr-1">
                {intelligence.checkpointMovements.map((step) => (
                  <div
                    key={step.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded bg-white/90 border border-slate-200 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                      <MapPin className="h-3 w-3 text-navy-700 shrink-0" aria-hidden="true" />
                      <strong>{step.checkpostName}</strong> — {step.label}
                    </span>
                    <span className="text-slate-500 whitespace-nowrap">
                      {formatDateTime(step.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
