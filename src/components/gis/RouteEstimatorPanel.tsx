import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  Navigation,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import { Badge, Button, Input, Select } from '../ui';
import {
  findLocalRouteEstimate,
  resolveRouteEstimate,
} from '../../lib/routingService';
import {
  ROUTE_SOURCE_META,
  isEstimateStale,
} from '../../lib/travelTimeEngine';
import { formatDurationMinutes } from '../../lib/journeyEngine';
import { formatDateTime } from '../command/commandUtils';
import { useAppStore } from '../../store';
import type { CheckpostRouteEstimate } from '../../types';

export interface RouteEstimatorPanelProps {
  isAdmin: boolean;
  onPreviewEstimate: (estimate: CheckpostRouteEstimate | null) => void;
  previewEstimate: CheckpostRouteEstimate | null;
}

export function RouteEstimatorPanel({
  isAdmin,
  onPreviewEstimate,
  previewEstimate,
}: RouteEstimatorPanelProps) {
  const checkPosts = useAppStore((s) => s.checkPosts);
  const routeEstimates = useAppStore((s) => s.routeEstimates);
  const upsertRouteEstimate = useAppStore((s) => s.upsertRouteEstimate);

  const [originId, setOriginId] = useState<string>(checkPosts[0]?.id ?? '');
  const [destId, setDestId] = useState<string>(checkPosts[2]?.id ?? checkPosts[1]?.id ?? '');
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [statusKind, setStatusKind] = useState<'info' | 'warning' | 'success'>('info');

  const [overrideKm, setOverrideKm] = useState('');
  const [overrideMin, setOverrideMin] = useState('');
  const [overrideReason, setOverrideReason] = useState('');

  const localEstimate = useMemo(
    () =>
      originId && destId && originId !== destId
        ? findLocalRouteEstimate(originId, destId, routeEstimates)
        : null,
    [originId, destId, routeEstimates]
  );

  const activeEstimate =
    previewEstimate &&
    previewEstimate.originCheckpostId === originId &&
    previewEstimate.destinationCheckpostId === destId
      ? previewEstimate
      : localEstimate;

  const stale = isEstimateStale(activeEstimate);

  const handleResolve = async (forceRefresh: boolean) => {
    const originPost = checkPosts.find((p) => p.id === originId);
    const destPost = checkPosts.find((p) => p.id === destId);
    if (!originPost || !destPost || originPost.id === destPost.id) {
      setStatusKind('warning');
      setStatusMessage('Select two different checkposts to estimate road distance and duration.');
      return;
    }

    setLoading(true);
    setStatusMessage('');
    try {
      const result = await resolveRouteEstimate({
        originPost,
        destPost,
        estimates: routeEstimates,
        forceRefresh,
      });

      if (result.estimate) {
        if (result.shouldPersistToCache) {
          const saved = upsertRouteEstimate(
            result.estimate,
            localEstimate ? 'REFRESHED' : 'CREATED',
            result.message
          );
          onPreviewEstimate(saved);
        } else {
          onPreviewEstimate(result.estimate);
        }
        setOverrideKm(
          result.estimate.roadDistanceKm !== null
            ? String(result.estimate.roadDistanceKm)
            : ''
        );
        setOverrideMin(String(result.estimate.estimatedDurationMinutes));
      } else {
        onPreviewEstimate(null);
      }

      setStatusKind(
        result.status === 'fresh_live' || result.status === 'cache_hit'
          ? 'success'
          : result.status === 'admin_override'
            ? 'info'
            : 'warning'
      );
      setStatusMessage(result.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveOverride = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !originId || !destId || originId === destId) return;
    const minVal = Number(overrideMin);
    const kmVal = overrideKm.trim() === '' ? null : Number(overrideKm);
    if (!Number.isFinite(minVal) || minVal <= 0) {
      setStatusKind('warning');
      setStatusMessage('Enter a positive estimated driving duration in minutes.');
      return;
    }
    if (kmVal !== null && (!Number.isFinite(kmVal) || kmVal <= 0)) {
      setStatusKind('warning');
      setStatusMessage('Road distance (km) must be a positive number or left blank.');
      return;
    }
    const reason =
      overrideReason.trim() || 'Administrator-configured fallback road estimate.';
    const saved = upsertRouteEstimate(
      {
        id: localEstimate?.id ?? `rte-${originId}-${destId}`,
        originCheckpostId: originId,
        destinationCheckpostId: destId,
        roadDistanceKm: kmVal !== null ? Number(kmVal.toFixed(1)) : null,
        estimatedDurationMinutes: Math.round(minVal),
        source: 'admin_configured',
        calculatedAt: new Date().toISOString(),
        expiresAt: null,
        estimateQuality: 'medium',
        optionalRouteGeometry: localEstimate?.optionalRouteGeometry,
        configuredBy: null,
        overrideReason: reason,
        earlyToleranceMinutes: localEstimate?.earlyToleranceMinutes,
        lateToleranceMinutes: localEstimate?.lateToleranceMinutes,
        vehicleCategoryTolerances: localEstimate?.vehicleCategoryTolerances,
      },
      localEstimate ? 'OVERRIDDEN' : 'CREATED',
      reason
    );
    onPreviewEstimate(saved);
    setOverrideReason('');
    setStatusKind('success');
    setStatusMessage('Saved administrator-configured fallback estimate (audit entry recorded).');
  };

  const postOptions = checkPosts.map((cp) => ({
    value: cp.id,
    label: `${cp.name.split(',')[0].trim()}${cp.taluk ? ` (${cp.taluk})` : ''}`,
  }));

  return (
    <div className="space-y-3 text-xs">
      <div className="grid grid-cols-1 gap-2.5">
        <Select
          label="Origin checkpost"
          value={originId}
          onChange={(e) => {
            setOriginId(e.target.value);
            setStatusMessage('');
          }}
          options={postOptions}
        />
        <Select
          label="Destination checkpost"
          value={destId}
          onChange={(e) => {
            setDestId(e.target.value);
            setStatusMessage('');
          }}
          options={postOptions}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          className="flex-1"
          disabled={loading || !originId || !destId || originId === destId}
          leftIcon={
            loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Navigation className="h-3.5 w-3.5" />
            )
          }
          onClick={() => handleResolve(false)}
        >
          {loading ? 'Routing…' : 'Resolve / Preview'}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={loading || !originId || !destId || originId === destId}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          onClick={() => handleResolve(true)}
          title="Query live OSRM road network (coordinates only, no PII)"
        >
          Refresh
        </Button>
        {previewEstimate && (
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
            onClick={() => onPreviewEstimate(null)}
            title="Clear map preview"
          >
            Hide
          </Button>
        )}
      </div>

      {statusMessage && (
        <div
          role={statusKind === 'warning' ? 'alert' : 'status'}
          className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-[11px] ${
            statusKind === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : statusKind === 'warning'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-navy-100 bg-navy-50 text-navy-900'
          }`}
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{statusMessage}</span>
        </div>
      )}

      {activeEstimate ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <Badge variant={ROUTE_SOURCE_META[activeEstimate.source].variant}>
              {ROUTE_SOURCE_META[activeEstimate.source].label}
            </Badge>
            <Badge variant={stale ? 'amber' : 'cleared'} dot={false}>
              {stale ? 'Stale cache' : activeEstimate.expiresAt ? 'Fresh' : 'Pinned / Static'}
            </Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div>
              <p className="text-[10px] uppercase font-semibold text-slate-500">
                Road distance
              </p>
              <p className="text-sm font-bold text-navy-900 tabular-nums">
                {activeEstimate.roadDistanceKm !== null
                  ? `${activeEstimate.roadDistanceKm.toFixed(1)} km`
                  : '—'}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase font-semibold text-slate-500">
                Est. drive time
              </p>
              <p className="text-sm font-bold text-navy-900 tabular-nums">
                {formatDurationMinutes(activeEstimate.estimatedDurationMinutes)}
              </p>
            </div>
          </div>
          <p className="text-[10px] text-slate-500">
            Calculated: {formatDateTime(activeEstimate.calculatedAt)}
            {activeEstimate.optionalRouteGeometry?.length
              ? ` • ${activeEstimate.optionalRouteGeometry.length} geometry pts`
              : ' • No polyline cached'}
          </p>
          {activeEstimate.overrideReason && (
            <p className="text-[10px] text-slate-600 border-t border-slate-200 pt-1.5">
              Note: {activeEstimate.overrideReason}
            </p>
          )}
        </div>
      ) : (
        <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600">
          No cached estimate exists for this pair. Click <strong>Resolve / Preview</strong> to
          query OSRM using coordinates only (zero PII transmitted). Straight-line distance is
          never substituted for road distance.
        </p>
      )}

      <p className="text-[10px] text-slate-500 leading-relaxed">
        <strong>Privacy &amp; safety:</strong> Only checkpost WGS84 coordinates are sent to
        external routing (OSRM). Registration numbers and driver details are never transmitted.
        Estimates are for checkpoint timing review — never route-avoidance guidance.
      </p>

      {isAdmin && originId && destId && originId !== destId && (
        <form
          onSubmit={handleSaveOverride}
          className="space-y-2 border-t border-slate-200 pt-2.5"
        >
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-700">
            Admin Fallback Override
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Input
              label="Distance (km)"
              type="number"
              step="0.1"
              min="0.1"
              placeholder="e.g. 72.5"
              value={overrideKm}
              onChange={(e) => setOverrideKm(e.target.value)}
            />
            <Input
              label="Duration (min)"
              type="number"
              step="1"
              min="1"
              required
              placeholder="e.g. 95"
              value={overrideMin}
              onChange={(e) => setOverrideMin(e.target.value)}
            />
          </div>
          <Input
            label="Reason"
            placeholder="e.g. Local monsoon speed adjustment"
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            fullWidth
            leftIcon={<Save className="h-3.5 w-3.5" />}
          >
            Save fallback estimate
          </Button>
        </form>
      )}
    </div>
  );
}
