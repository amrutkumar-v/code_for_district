import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Map as MapIcon,
  ShieldCheck,
} from 'lucide-react';
import { Badge, Button, Modal } from '../ui';
import { JourneyTimeline } from './JourneyTimeline';
import {
  JOURNEY_ALERT_STATUS_META,
  JOURNEY_ALERT_TYPE_LABELS,
  JOURNEY_STATUS_META,
  formatDurationMinutes,
  getEffectiveJourneyStatus,
} from '../../lib/journeyEngine';
import { useAppStore } from '../../store';
import type { JourneyAlert, VehicleJourney } from '../../types';

export interface JourneyDetailsModalProps {
  journey: VehicleJourney | null;
  onClose: () => void;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not specified';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function JourneyDetailsModal({
  journey,
  onClose,
}: JourneyDetailsModalProps) {
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const users = useAppStore((s) => s.users);
  const journeyEvents = useAppStore((s) => s.journeyEvents);
  const journeyAlerts = useAppStore((s) => s.journeyAlerts);
  const graceMinutes = useAppStore((s) => s.journeyGraceMinutes);
  const reviewJourneyAlert = useAppStore((s) => s.reviewJourneyAlert);

  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [reviewError, setReviewError] = useState<string>('');
  const [feedback, setFeedback] = useState<string>('');

  const canReview =
    currentUser?.role === 'supervisor' || currentUser?.role === 'admin';

  if (!journey) return null;

  const cpNameMap = new Map(checkPosts.map((cp) => [cp.id, cp.name]));
  const cpName = (id: string | null | undefined) =>
    id ? cpNameMap.get(id) ?? id : 'None (local destination)';
  const userNameMap = new Map(users.map((u) => [u.id, u.name]));

  const effectiveStatus = getEffectiveJourneyStatus(journey, Date.now(), graceMinutes);
  const statusMeta = JOURNEY_STATUS_META[effectiveStatus];

  const events = journeyEvents.filter((ev) => ev.journeyId === journey.id);
  const alerts: JourneyAlert[] = journeyAlerts.filter(
    (al) => al.journeyId === journey.id
  );

  const handleReview = (
    alertId: string,
    nextStatus: 'ACKNOWLEDGED' | 'RESOLVED'
  ) => {
    const note = (reviewNotes[alertId] ?? '').trim();
    if (nextStatus === 'RESOLVED' && !note) {
      setReviewError('Enter resolution notes before resolving this alert.');
      return;
    }
    setReviewError('');
    reviewJourneyAlert({
      alertId,
      status: nextStatus,
      resolutionNotes: note || 'Acknowledged by command centre supervisor.',
    });
    setFeedback(`Alert ${alertId} marked ${nextStatus}.`);
    window.setTimeout(() => setFeedback(''), 4000);
  };

  return (
    <Modal
      open={Boolean(journey)}
      onClose={onClose}
      title={`Journey ${journey.id} — ${journey.displayVehicleNumber ?? journey.vehicleNumber}`}
      description={`${journey.origin} → ${journey.declaredDestination}`}
      size="xl"
      footer={
        <>
          <Link
            to={`/map?journey=${encodeURIComponent(journey.id)}`}
            onClick={onClose}
          >
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<MapIcon className="h-4 w-4" />}
            >
              Show on GIS Map
            </Button>
          </Link>
          <Button variant="primary" size="sm" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {feedback && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
            <span>{feedback}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
          <Badge variant="neutral" dot={false}>
            Purpose: {journey.purposeOfTravel}
          </Badge>
          {journey.passengerCount !== undefined && (
            <Badge variant="neutral" dot={false}>
              Passengers: {journey.passengerCount}
            </Badge>
          )}
        </div>

        <p className="text-xs text-slate-600 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          {statusMeta.description} Observed checkpoint sequences reflect only recorded checkpost visits, not continuous GPS tracking.
        </p>

        {/* Key Journey Metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 p-3 space-y-0.5">
            <p className="text-[10px] font-semibold uppercase text-slate-500">Origin Checkpost</p>
            <p className="font-semibold text-navy-900">{cpName(journey.originCheckpostId)}</p>
            <p className="text-slate-600">Started: {formatDateTime(journey.startedAt)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 space-y-0.5">
            <p className="text-[10px] font-semibold uppercase text-slate-500">Last Observed</p>
            <p className="font-semibold text-navy-900">{cpName(journey.lastSeenCheckpostId)}</p>
            <p className="text-slate-600">{formatDateTime(journey.lastSeenAt)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 p-3 space-y-0.5">
            <p className="text-[10px] font-semibold uppercase text-slate-500">Declared Next Checkpost</p>
            <p className="font-semibold text-navy-900">
              {cpName(journey.expectedNextCheckpostId)}
            </p>
            <p className="text-slate-600">
              ETA: {formatDateTime(journey.expectedArrivalAt)}
              {journey.estimatedDurationMinutes
                ? ` (${formatDurationMinutes(journey.estimatedDurationMinutes)})`
                : ''}
            </p>
          </div>
        </div>

        {(journey.routeNotes || journey.officerRemarks || journey.closureReason) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {journey.routeNotes && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="font-semibold text-slate-700">Driver-Provided Route Notes</p>
                <p className="text-slate-700 mt-0.5">{journey.routeNotes}</p>
              </div>
            )}
            {journey.officerRemarks && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="font-semibold text-slate-700">Officer Remarks</p>
                <p className="text-slate-700 mt-0.5">{journey.officerRemarks}</p>
              </div>
            )}
            {journey.closureReason && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 sm:col-span-2">
                <p className="font-semibold text-emerald-900">
                  Closure Reason ({formatDateTime(journey.closedAt)})
                </p>
                <p className="text-emerald-900 mt-0.5">{journey.closureReason}</p>
              </div>
            )}
          </div>
        )}

        {/* Journey Alerts & Supervisory Review */}
        {alerts.length > 0 && (
          <div className="space-y-2.5 pt-2 border-t border-slate-200">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-700">
              <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
              Journey Alerts ({alerts.length})
            </h3>
            {reviewError && (
              <p role="alert" className="text-xs font-medium text-red-700">
                {reviewError}
              </p>
            )}
            <div className="space-y-3">
              {alerts.map((alert) => {
                const aMeta = JOURNEY_ALERT_STATUS_META[alert.status];
                return (
                  <div
                    key={alert.id}
                    className="rounded-xl border border-amber-300 bg-amber-50/60 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="amber">
                          {JOURNEY_ALERT_TYPE_LABELS[alert.alertType]}
                        </Badge>
                        <Badge variant={aMeta.variant}>{aMeta.label}</Badge>
                        {alert.flaggedForSupervisoryReview && (
                          <Badge variant="red" dot={false}>
                            Flagged for review
                          </Badge>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-600">
                        {formatDateTime(alert.observedAt)}
                      </span>
                    </div>

                    <p className="text-slate-800">
                      Expected: <strong>{cpName(alert.expectedCheckpostId)}</strong>
                      {alert.actualCheckpostId
                        ? ` • Actual: ${cpName(alert.actualCheckpostId)}`
                        : ' • No arrival recorded'}
                      {alert.expectedArrivalAt
                        ? ` • ETA: ${formatDateTime(alert.expectedArrivalAt)}`
                        : ''}
                    </p>

                    {alert.driverExplanation && (
                      <p className="rounded bg-white border border-amber-200 px-2.5 py-1.5 text-slate-800">
                        <strong>Driver explanation:</strong> {alert.driverExplanation}
                      </p>
                    )}

                    {alert.status === 'RESOLVED' ? (
                      <div className="rounded bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-emerald-900 inline-flex items-start gap-1.5 w-full">
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          <strong>Resolved by {userNameMap.get(alert.reviewedBy ?? '') ?? alert.reviewedBy ?? 'Supervisor'}</strong>
                          {' '}({formatDateTime(alert.reviewedAt)}): {alert.resolutionNotes}
                        </span>
                      </div>
                    ) : canReview ? (
                      <div className="space-y-2 pt-1">
                        <textarea
                          rows={2}
                          value={reviewNotes[alert.id] ?? ''}
                          onChange={(e) => {
                            setReviewNotes((prev) => ({
                              ...prev,
                              [alert.id]: e.target.value,
                            }));
                            if (reviewError) setReviewError('');
                          }}
                          placeholder="Supervisory verification notes / resolution reason (required to resolve)..."
                          className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400"
                        />
                        <div className="flex flex-wrap gap-2">
                          {alert.status === 'OPEN' && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => handleReview(alert.id, 'ACKNOWLEDGED')}
                            >
                              Acknowledge alert
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="success"
                            onClick={() => handleReview(alert.id, 'RESOLVED')}
                          >
                            Resolve alert
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-600 italic">
                        Supervisor or administrator role required to resolve journey alerts.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Chronological Immutable Event History */}
        <div className="space-y-3 pt-2 border-t border-slate-200">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
            Immutable Journey Event History ({events.length})
          </h3>
          <JourneyTimeline
            events={events}
            checkPosts={checkPosts}
            users={users}
            order="asc"
          />
        </div>
      </div>
    </Modal>
  );
}
