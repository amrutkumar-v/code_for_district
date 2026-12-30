import { Link } from 'react-router-dom';
import { VoiceInput, appendSpoken } from '../voice/VoiceInput';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flag,
  MapPin,
  Navigation,
  Route,
  Timer,
} from 'lucide-react';
import { Badge, Button } from '../ui';
import {
  JOURNEY_STATUS_META,
  evaluateArrivalOutcome,
  formatDurationMinutes,
  type VehicleJourneyIntelligence,
} from '../../lib/journeyEngine';
import {
  ROUTE_SOURCE_META,
  formatDeviationText,
  type TimingAssessmentResult,
} from '../../lib/travelTimeEngine';
import {
  TRAVEL_TIME_EXPLANATION_CATEGORIES,
  type CheckPost,
  type CheckpostRouteEstimate,
  type JourneyLeg,
  type RouteEstimateSource,
  type TravelTimeExplanationCategory,
} from '../../types';

export type InspectJourneyMode = 'new' | 'continue' | 'update_route' | 'complete';

export interface TravelTimePreview {
  timing: TimingAssessmentResult;
  estimate: CheckpostRouteEstimate | null;
  departureAt: string;
  departureTimeSource: JourneyLeg['departureTimeSource'];
  originCheckpostId: string;
  actualCheckpostId: string;
  actualArrivalAt: string;
  isUnexpectedPair: boolean;
  earlyToleranceMinutes: number;
  lateToleranceMinutes: number;
  effectiveDurationMinutes: number | null;
  estimateSource: RouteEstimateSource;
}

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
  // Travel Time Anomaly Detection (TTAD) props
  travelTimePreview?: TravelTimePreview | null;
  anomalyAcknowledged?: boolean;
  onAnomalyAcknowledgedChange?: (val: boolean) => void;
  anomalyExplanationCategory?: TravelTimeExplanationCategory | '';
  onAnomalyExplanationCategoryChange?: (val: TravelTimeExplanationCategory | '') => void;
  anomalyExplanationNotes?: string;
  onAnomalyExplanationNotesChange?: (val: string) => void;
  anomalyReferForReview?: boolean;
  onAnomalyReferForReviewChange?: (val: boolean) => void;
  anomalyError?: string;
}

import { formatDateTime as formatSharedDateTime } from '../command/commandUtils';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not specified';
  return formatSharedDateTime(iso);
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
  travelTimePreview,
  anomalyAcknowledged = false,
  onAnomalyAcknowledgedChange,
  anomalyExplanationCategory = '',
  onAnomalyExplanationCategoryChange,
  anomalyExplanationNotes = '',
  onAnomalyExplanationNotesChange,
  anomalyReferForReview = false,
  onAnomalyReferForReviewChange,
  anomalyError,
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

  const ttIsAnomaly = Boolean(travelTimePreview?.timing.isAnomaly);
  const ttClass = travelTimePreview?.timing.classification;
  const ttSourceMeta = travelTimePreview
    ? ROUTE_SOURCE_META[travelTimePreview.estimateSource]
    : null;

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
            arrivalEval?.kind === 'discrepancy' || ttIsAnomaly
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
                {arrivalEval?.kind === 'discrepancy' && ttIsAnomaly && (
                  <Badge variant="amber">Route + Travel Time Alerts</Badge>
                )}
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
                  <p className="text-xs font-medium text-slate-500">
                    Vehicle Registration
                  </p>
                  <p className="font-mono font-bold text-navy-900">
                    {activeJourney.displayVehicleNumber ?? activeJourney.vehicleNumber}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Previous Checkpoint
                  </p>
                  <p className="font-semibold text-slate-900">
                    {cpName(activeJourney.lastSeenCheckpostId)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Previous Inspection Time
                  </p>
                  <p className="font-medium text-slate-800">
                    {formatDateTime(previousInspection?.createdAt ?? activeJourney.lastSeenAt)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Expected Arrival Time
                  </p>
                  <p className="font-medium text-slate-800">
                    {formatDateTime(activeJourney.expectedArrivalAt)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-amber-800">
                    Expected Checkpoint
                  </p>
                  <p className="font-bold text-amber-950">
                    {cpName(arrivalEval.expectedCheckpostId)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-red-700">
                    Actual Checkpoint
                  </p>
                  <p className="font-bold text-red-900">
                    {cpName(arrivalEval.actualCheckpostId)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Declared Destination
                  </p>
                  <p className="font-semibold text-slate-900">
                    {activeJourney.declaredDestination}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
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
                    className="text-[11px] font-semibold text-slate-700"
                  >
                    Driver explanation / verification note{' '}
                    {!flagForSupervisoryReview && <span className="text-red-700">*</span>}
                  </label>
                  <div className="space-y-1.5">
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
                    <VoiceInput onInsert={(spoken) => onDriverExplanationChange(appendSpoken(driverExplanation, spoken))} />
                  </div>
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

          {/* PROMINENT AMBER TRAVEL TIME DISCREPANCY NOTIFICATION & MANDATORY ENQUIRY */}
          {travelTimePreview && ttIsAnomaly && (
            <div
              role="alert"
              className="rounded-xl border-2 border-amber-500 bg-white p-4 space-y-3 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-amber-900">
                  <Timer className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
                  <p className="text-sm font-bold">
                    {ttClass === 'EARLY_ARRIVAL'
                      ? 'Early Arrival Discrepancy — Officer Enquiry Required'
                      : 'Late Arrival Discrepancy — Officer Enquiry Required'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="amber">
                    {formatDeviationText(travelTimePreview.timing.deviationMinutes)}
                  </Badge>
                  {ttSourceMeta && (
                    <Badge variant={ttSourceMeta.variant} dot={false}>
                      {ttSourceMeta.label}
                    </Badge>
                  )}
                </div>
              </div>

              <p className="text-xs text-amber-950 leading-relaxed">
                {travelTimePreview.timing.reason}{' '}
                <strong>
                  {ttClass === 'EARLY_ARRIVAL'
                    ? 'An early arrival is an observation requiring verification, not proof of speeding or any violation.'
                    : 'A late arrival is an observation requiring verification, not proof of wrongdoing or any violation.'}
                </strong>
                {travelTimePreview.isUnexpectedPair && (
                  <>
                    {' '}
                    Assessed separately against the actual{' '}
                    <strong>
                      {cpName(travelTimePreview.originCheckpostId)} →{' '}
                      {cpName(travelTimePreview.actualCheckpostId)}
                    </strong>{' '}
                    checkpoint pair.
                  </>
                )}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs bg-amber-50/70 rounded-lg border border-amber-200 p-3">
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Vehicle Registration
                  </p>
                  <p className="font-mono font-bold text-navy-900">
                    {activeJourney.displayVehicleNumber ?? activeJourney.vehicleNumber}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Previous → Current CP
                  </p>
                  <p className="font-semibold text-slate-900 truncate">
                    {cpName(travelTimePreview.originCheckpostId)} →{' '}
                    {cpName(travelTimePreview.actualCheckpostId)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Departure Time
                  </p>
                  <p className="font-medium text-slate-800">
                    {formatDateTime(travelTimePreview.departureAt)}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Source: {travelTimePreview.departureTimeSource.replace(/_/g, ' ')}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Estimated Road Distance
                  </p>
                  <p className="font-semibold text-slate-900">
                    {travelTimePreview.estimate?.roadDistanceKm !== null &&
                    travelTimePreview.estimate?.roadDistanceKm !== undefined
                      ? `${travelTimePreview.estimate.roadDistanceKm} km`
                      : 'Not available'}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Expected Arrival Time
                  </p>
                  <p className="font-medium text-slate-800">
                    {formatDateTime(travelTimePreview.timing.expectedArrivalAt)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Actual Arrival Time
                  </p>
                  <p className="font-medium text-slate-800">
                    {formatDateTime(travelTimePreview.actualArrivalAt)}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-amber-900">
                    Expected vs Actual Duration
                  </p>
                  <p className="font-bold text-amber-950">
                    {formatDurationMinutes(travelTimePreview.effectiveDurationMinutes ?? 0)} expected •{' '}
                    {formatDurationMinutes(travelTimePreview.timing.actualDurationMinutes ?? 0)} actual
                  </p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Applicable Tolerance
                  </p>
                  <p className="font-medium text-slate-800">
                    -{travelTimePreview.earlyToleranceMinutes}m / +{travelTimePreview.lateToleranceMinutes}m
                  </p>
                </div>
              </div>

              {/* Mandatory Officer Enquiry Controls */}
              <div className="space-y-2.5 pt-1">
                <label className="flex items-start gap-2.5 text-xs font-semibold text-slate-900 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={anomalyAcknowledged}
                    onChange={(e) => onAnomalyAcknowledgedChange?.(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-amber-600 rounded"
                  />
                  <span>
                    I acknowledge this travel time discrepancy and have enquired about the reason.
                  </span>
                </label>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="ttad-explanation-category"
                      className="text-[11px] font-semibold text-slate-700"
                    >
                      Explanation Category <span className="text-red-700">*</span>
                    </label>
                    <select
                      id="ttad-explanation-category"
                      value={anomalyExplanationCategory}
                      onChange={(e) =>
                        onAnomalyExplanationCategoryChange?.(
                          e.target.value as TravelTimeExplanationCategory | ''
                        )
                      }
                      className={[
                        'min-h-[42px] w-full rounded-lg border bg-white px-3 py-2 text-xs text-slate-900',
                        anomalyError && !anomalyExplanationCategory
                          ? 'border-red-600'
                          : 'border-amber-300 focus:border-amber-600',
                      ].join(' ')}
                    >
                      <option value="">Select driver explanation category…</option>
                      {TRAVEL_TIME_EXPLANATION_CATEGORIES.map((cat) => (
                        <option key={cat.value} value={cat.value}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-end pb-1">
                    <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={anomalyReferForReview}
                        onChange={(e) => onAnomalyReferForReviewChange?.(e.target.checked)}
                        className="h-4 w-4 accent-navy-800 rounded"
                      />
                      <span>Refer for supervisory review in command centre</span>
                    </label>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="ttad-explanation-notes"
                    className="text-[11px] font-semibold text-slate-700"
                  >
                    Officer Remarks{' '}
                    {anomalyExplanationCategory === 'other' ? (
                      <span className="text-red-700">*</span>
                    ) : (
                      <span className="text-slate-500 font-normal normal-case">
                        (optional — do not invent an explanation if declined)
                      </span>
                    )}
                  </label>
                  <div className="space-y-1.5">
                    <textarea
                      id="ttad-explanation-notes"
                      rows={2}
                      value={anomalyExplanationNotes}
                      onChange={(e) => onAnomalyExplanationNotesChange?.(e.target.value)}
                      placeholder="Record the driver's explanation, or note if the explanation was declined or unavailable..."
                      className={[
                        'w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400',
                        anomalyError
                          ? 'border-red-600 focus:border-red-700'
                          : 'border-amber-300 focus:border-amber-600',
                      ].join(' ')}
                    />
                    <VoiceInput onInsert={(spoken) => onAnomalyExplanationNotesChange?.(appendSpoken(anomalyExplanationNotes, spoken))} />
                  </div>
                </div>

                {anomalyError && (
                  <p role="alert" className="text-xs font-medium text-red-700">
                    {anomalyError}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Expected Arrival confirmation */}
          {arrivalEval?.kind === 'expected_arrival' && !ttIsAnomaly && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-300 bg-white px-3.5 py-2.5 text-xs text-emerald-950">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <p>
                  <strong>Expected arrival matched:</strong> This vehicle declared{' '}
                  <strong>{cpName(currentCheckpostId)}</strong> as its next checkpoint.
                  {travelTimePreview?.timing.classification === 'ON_TIME' &&
                  travelTimePreview.timing.actualDurationMinutes !== null
                    ? ` Actual travel time: ${formatDurationMinutes(
                        travelTimePreview.timing.actualDurationMinutes
                      )} vs ${formatDurationMinutes(
                        travelTimePreview.effectiveDurationMinutes ?? 0
                      )} expected (${formatDeviationText(
                        travelTimePreview.timing.deviationMinutes
                      )}).`
                    : ' You may complete the journey or record the next leg below.'}
                </p>
                {travelTimePreview?.timing.classification === 'INSUFFICIENT_DATA' && (
                  <p className="text-[11px] text-slate-600">
                    Travel time assessment unavailable: {travelTimePreview.timing.reason}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Same-checkpost / local-destination informational banner */}
          {arrivalEval?.kind === 'unscheduled_checkpoint' && (
            <div className="rounded-lg border border-navy-200 bg-white px-3.5 py-2.5 text-xs text-navy-900">
              {arrivalEval.explanation}
            </div>
          )}

          {/* Unexpected checkpoint with missing timing estimate note */}
          {arrivalEval?.kind === 'discrepancy' &&
            travelTimePreview &&
            !ttIsAnomaly &&
            travelTimePreview.timing.classification === 'INSUFFICIENT_DATA' && (
              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                <strong>Travel time note:</strong> Arrival at{' '}
                {cpName(currentCheckpostId)} was not compared against the declared{' '}
                {cpName(activeJourney.expectedNextCheckpostId)} duration. No stored estimate exists for{' '}
                {cpName(travelTimePreview.originCheckpostId)} →{' '}
                {cpName(currentCheckpostId)} (TTAD unavailable).
              </div>
            )}

          {/* Overdue warning when not yet arrived */}
          {intelligence.isOverdue &&
            arrivalEval?.kind !== 'discrepancy' &&
            arrivalEval?.kind !== 'expected_arrival' && (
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
              <p className="text-[10px] font-semibold text-slate-500">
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
              <p className="text-[10px] font-semibold text-slate-500">
                Declared Destination
              </p>
              <p className="font-semibold text-navy-900 mt-0.5">
                {activeJourney.declaredDestination}
              </p>
              <p className="text-[11px] text-slate-600">{activeJourney.purposeOfTravel}</p>
            </div>
            <div className="rounded-lg border border-white bg-white/90 p-2.5">
              <p className="text-[10px] font-semibold text-slate-500">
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
              <p className="text-[10px] font-semibold text-slate-500">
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
              <p className="text-[11px] font-semibold text-slate-600">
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
