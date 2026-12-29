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
import { Badge } from '../ui';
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
        badge: 'navy' as const,
      };
    case 'CHECKPOINT_ARRIVED':
      return {
        icon: MapPin,
        ring: 'bg-emerald-50 border-emerald-200 text-emerald-700',
        badge: 'cleared' as const,
      };
    case 'ROUTE_DISCREPANCY':
    case 'JOURNEY_OVERDUE':
      return {
        icon: AlertTriangle,
        ring: 'bg-amber-50 border-amber-300 text-amber-800',
        badge: 'amber' as const,
      };
    case 'EARLY_ARRIVAL':
    case 'LATE_ARRIVAL':
      return {
        icon: Timer,
        ring: 'bg-amber-50 border-amber-400 text-amber-900',
        badge: 'amber' as const,
      };
    case 'ROUTE_MODIFIED':
      return {
        icon: Route,
        ring: 'bg-navy-50 border-navy-200 text-navy-700',
        badge: 'navy' as const,
      };
    case 'ROUTE_ESTIMATE_UPDATED':
      return {
        icon: Clock,
        ring: 'bg-navy-50 border-navy-200 text-navy-700',
        badge: 'navy' as const,
      };
    case 'DISCREPANCY_ACKNOWLEDGED':
      return {
        icon: ShieldCheck,
        ring: 'bg-amber-50 border-amber-200 text-amber-800',
        badge: 'pending' as const,
      };
    case 'ANOMALY_EXPLAINED':
      return {
        icon: MessageSquareText,
        ring: 'bg-navy-50 border-navy-200 text-navy-800',
        badge: 'navy' as const,
      };
    case 'ALERT_REVIEWED':
      return {
        icon: ShieldCheck,
        ring: 'bg-emerald-50 border-emerald-200 text-emerald-700',
        badge: 'active' as const,
      };
    case 'JOURNEY_COMPLETED':
      return {
        icon: CheckCircle2,
        ring: 'bg-emerald-50 border-emerald-300 text-emerald-800',
        badge: 'active' as const,
      };
    case 'JOURNEY_CANCELLED':
      return {
        icon: XCircle,
        ring: 'bg-slate-100 border-slate-300 text-slate-600',
        badge: 'inactive' as const,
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
    <ol className="relative space-y-4 border-l-2 border-slate-200 pl-5 ml-3">
      {sorted.map((ev) => {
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

        return (
          <li key={ev.id} className="relative space-y-1">
            <span
              className={[
                'absolute -left-[31px] top-0.5 flex h-5 w-5 items-center justify-center rounded-full border',
                meta.ring,
              ].join(' ')}
              aria-hidden="true"
            >
              <Icon className="h-3 w-3" />
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={meta.badge}>{JOURNEY_EVENT_LABELS[ev.eventType]}</Badge>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                <Clock className="h-3 w-3" aria-hidden="true" />
                {formatDateTime(ev.observedAt)}
              </span>
            </div>

            {ev.eventType === 'ROUTE_DISCREPANCY' && (
              <p className="text-xs font-medium text-amber-900">
                Expected: <strong>{prevExpLabel ?? '—'}</strong> → Observed:{' '}
                <strong>{actualLabel ?? cpLabel}</strong>
              </p>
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

            {ev.explanation && (
              <p className="text-xs text-slate-700 leading-relaxed">{ev.explanation}</p>
            )}

            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <Flag className="h-3 w-3" aria-hidden="true" />
                {actualLabel ?? cpLabel}
              </span>
              <span>• {actor}</span>
              {ev.inspectionId && (
                <span className="font-mono">• Ins: {ev.inspectionId}</span>
              )}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
