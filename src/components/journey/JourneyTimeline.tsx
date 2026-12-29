import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flag,
  MapPin,
  MessageSquareText,
  Navigation,
  Route,
  ShieldCheck,
  Timer,
  XCircle,
} from 'lucide-react';
import { JOURNEY_EVENT_LABELS } from '../../lib/journeyEngine';
import type { CheckPost, JourneyEvent, User } from '../../types';

export interface JourneyTimelineProps {
  events: JourneyEvent[];
  checkPosts: CheckPost[];
  users: User[];
  order?: 'asc' | 'desc';
}

function formatDateTime(iso: string): string {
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

function eventIconAndTone(eventType: JourneyEvent['eventType']) {
  switch (eventType) {
    case 'JOURNEY_STARTED':
      return {
        icon: Navigation,
        ring: 'bg-navy-50 border-navy-200 text-navy-800',
      };
    case 'CHECKPOINT_ARRIVED':
      return {
        icon: MapPin,
        ring: 'bg-emerald-50 border-emerald-200 text-emerald-700',
      };
    case 'ROUTE_DISCREPANCY':
    case 'JOURNEY_OVERDUE':
      return {
        icon: AlertTriangle,
        ring: 'bg-amber-50 border-amber-300 text-amber-800',
      };
    case 'EARLY_ARRIVAL':
    case 'LATE_ARRIVAL':
      return {
        icon: Timer,
        ring: 'bg-amber-50 border-amber-400 text-amber-900',
      };
    case 'ROUTE_MODIFIED':
      return {
        icon: Route,
        ring: 'bg-navy-50 border-navy-200 text-navy-700',
      };
    case 'ROUTE_ESTIMATE_UPDATED':
      return {
        icon: Clock,
        ring: 'bg-navy-50 border-navy-200 text-navy-700',
      };
    case 'DISCREPANCY_ACKNOWLEDGED':
      return {
        icon: ShieldCheck,
        ring: 'bg-amber-50 border-amber-200 text-amber-800',
      };
    case 'ANOMALY_EXPLAINED':
      return {
        icon: MessageSquareText,
        ring: 'bg-navy-50 border-navy-200 text-navy-800',
      };
    case 'ALERT_REVIEWED':
      return {
        icon: ShieldCheck,
        ring: 'bg-emerald-50 border-emerald-200 text-emerald-700',
      };
    case 'JOURNEY_COMPLETED':
      return {
        icon: CheckCircle2,
        ring: 'bg-emerald-50 border-emerald-300 text-emerald-800',
      };
    case 'JOURNEY_CANCELLED':
      return {
        icon: XCircle,
        ring: 'bg-slate-100 border-slate-300 text-slate-600',
      };
  }
}

export function JourneyTimeline({
  events,
  checkPosts,
  users,
  order = 'asc',
}: JourneyTimelineProps) {
  const cpNameMap = new Map(checkPosts.map((cp) => [cp.id, cp.name]));
  const userNameMap = new Map(users.map((u) => [u.id, u.name]));

  const sorted = [...events].sort((a, b) => {
    const diff = new Date(a.observedAt).getTime() - new Date(b.observedAt).getTime();
    return order === 'asc' ? diff : -diff;
  });

  if (sorted.length === 0) {
    return (
      <p className="text-xs text-slate-500 py-4 text-center">
        No journey events recorded yet.
      </p>
    );
  }

  return (
    <ol className="space-y-0">
      {sorted.map((ev, index) => {
        const meta = eventIconAndTone(ev.eventType);
        const Icon = meta.icon;
        const cpLabel = cpNameMap.get(ev.checkpostId) ?? ev.checkpostId;
        const prevExpLabel = ev.previousExpectedCheckpostId
          ? cpNameMap.get(ev.previousExpectedCheckpostId) ?? ev.previousExpectedCheckpostId
          : null;
        const actualLabel = ev.actualCheckpostId
          ? cpNameMap.get(ev.actualCheckpostId) ?? ev.actualCheckpostId
          : null;
        const newExpLabel = ev.newExpectedCheckpostId
          ? cpNameMap.get(ev.newExpectedCheckpostId) ?? ev.newExpectedCheckpostId
          : null;
        const actor =
          ev.officerId === 'system'
            ? 'System rule check'
            : userNameMap.get(ev.officerId) ?? ev.officerId;
        const flagged =
          ev.eventType === 'ROUTE_DISCREPANCY' ||
          ev.eventType === 'JOURNEY_OVERDUE' ||
          ev.eventType === 'EARLY_ARRIVAL' ||
          ev.eventType === 'LATE_ARRIVAL';

        return (
          <li key={ev.id} className="flex gap-3">
            {/* Rail: marker plus connector to the next event */}
            <div className="flex flex-col items-center" aria-hidden="true">
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${meta.ring}`}>
                <Icon className="h-4 w-4" />
              </span>
              {index < sorted.length - 1 && <span className="w-px flex-1 bg-slate-300" />}
            </div>

            <div
              className={[
                'mb-3 min-w-0 flex-1 space-y-1.5',
                flagged ? 'rounded-md border border-amber-300 bg-amber-50 px-3 py-2' : 'pt-1',
              ].join(' ')}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <p className={`text-sm font-semibold ${flagged ? 'text-amber-950' : 'text-navy-900'}`}>
                  {JOURNEY_EVENT_LABELS[ev.eventType]}
                </p>
                <time className="text-xs tabular-nums text-slate-600" dateTime={ev.observedAt}>
                  {formatDateTime(ev.observedAt)}
                </time>
              </div>

              {ev.eventType === 'ROUTE_DISCREPANCY' && (
                <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-amber-300 bg-amber-300 text-xs">
                  <div className="bg-white px-2.5 py-1.5">
                    <dt className="text-slate-500">Expected</dt>
                    <dd className="font-semibold text-navy-900">{prevExpLabel ?? '—'}</dd>
                  </div>
                  <div className="bg-amber-100 px-2.5 py-1.5">
                    <dt className="text-amber-900">Observed</dt>
                    <dd className="font-semibold text-amber-950">{actualLabel ?? cpLabel}</dd>
                  </div>
                </dl>
              )}

              {ev.eventType === 'ROUTE_MODIFIED' && (
                <p className="text-xs font-medium text-navy-900">
                  {ev.previousDestination && ev.newDestination && ev.previousDestination !== ev.newDestination
                    ? `Destination: ${ev.previousDestination} → ${ev.newDestination}. `
                    : ''}
                  {prevExpLabel || newExpLabel
                    ? `Expected CP: ${prevExpLabel ?? 'None'} → ${newExpLabel ?? 'None (local)'}`
                    : ''}
                </p>
              )}

              {ev.explanation && <p className="text-xs leading-relaxed text-slate-700">{ev.explanation}</p>}

              <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Flag className="h-3 w-3" aria-hidden="true" />
                  {actualLabel ?? cpLabel}
                </span>
                <span>{actor}</span>
                {ev.inspectionId && <span className="font-mono">Ins: {ev.inspectionId}</span>}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
