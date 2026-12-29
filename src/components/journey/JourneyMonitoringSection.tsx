import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Map as MapIcon,
  Navigation,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Input,
  Select,
  Table,
  type TableColumn,
} from '../ui';
import { JourneyDetailsModal } from './JourneyDetailsModal';
import {
  JOURNEY_ALERT_STATUS_META,
  JOURNEY_ALERT_TYPE_LABELS,
  JOURNEY_STATUS_META,
  getEffectiveJourneyStatus,
  isActiveJourneyStatus,
} from '../../lib/journeyEngine';
import {
  EXPLANATION_CATEGORY_LABELS,
  ROUTE_SOURCE_META,
  formatDeviationText,
} from '../../lib/travelTimeEngine';
import { normalizeVehicleNo, useAppStore } from '../../store';
import {
  JOURNEY_STATUSES,
  type JourneyStatus,
  type VehicleJourney,
} from '../../types';

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Not specified';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function JourneyMonitoringSection() {
  const checkPosts = useAppStore((s) => s.checkPosts);
  const journeys = useAppStore((s) => s.journeys);
  const journeyEvents = useAppStore((s) => s.journeyEvents);
  const journeyAlerts = useAppStore((s) => s.journeyAlerts);
  const travelTimeAnomalies = useAppStore((s) => s.travelTimeAnomalies);
  const graceMinutes = useAppStore((s) => s.journeyGraceMinutes);
  const recentRealtimeEvents = useAppStore((s) => s.recentJourneyRealtimeEvents);
  const setJourneyGraceMinutes = useAppStore((s) => s.setJourneyGraceMinutes);
  const detectOverdueJourneys = useAppStore((s) => s.detectOverdueJourneys);

  const [searchPlate, setSearchPlate] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | JourneyStatus>('all');
  const [checkpointFilter, setCheckpointFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedJourneyId, setSelectedJourneyId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [overdueCheckMsg, setOverdueCheckMsg] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const cpNameMap = useMemo(
    () => new Map(checkPosts.map((cp) => [cp.id, cp.name])),
    [checkPosts]
  );
  const cpShort = (id: string | null | undefined) => {
    if (!id) return 'Local (none)';
    const full = cpNameMap.get(id) ?? id;
    const parts = full.split(',');
    return parts.length > 1 ? parts[parts.length - 1].trim() : full;
  };

  const enrichedJourneys = useMemo(() => {
    return journeys.map((journey) => ({
      journey,
      effectiveStatus: getEffectiveJourneyStatus(journey, nowMs, graceMinutes),
    }));
  }, [journeys, nowMs, graceMinutes]);

  const kpis = useMemo(() => {
    let active = 0;
    let expectedArrivals = 0;
    let completed = 0;
    let overdue = 0;
    let discrepancies = 0;
    for (const item of enrichedJourneys) {
      if (isActiveJourneyStatus(item.effectiveStatus)) active += 1;
      if (
        isActiveJourneyStatus(item.effectiveStatus) &&
        Boolean(item.journey.expectedNextCheckpostId)
      ) {
        expectedArrivals += 1;
      }
      if (item.effectiveStatus === 'COMPLETED') completed += 1;
      if (item.effectiveStatus === 'OVERDUE') overdue += 1;
      if (item.effectiveStatus === 'DISCREPANCY') discrepancies += 1;
    }
    const openAlerts = journeyAlerts.filter((a) => a.status !== 'RESOLVED').length;
    const earlyArrivals = travelTimeAnomalies.filter(
      (a) => a.anomalyType === 'EARLY_ARRIVAL'
    ).length;
    const lateArrivals = travelTimeAnomalies.filter(
      (a) => a.anomalyType === 'LATE_ARRIVAL'
    ).length;
    const unresolvedTtad = travelTimeAnomalies.filter(
      (a) => a.reviewStatus !== 'RESOLVED'
    ).length;
    const recentArrivals = journeyEvents.filter(
      (ev) => ev.eventType === 'CHECKPOINT_ARRIVED' || ev.eventType === 'ROUTE_DISCREPANCY'
    ).length;
    return {
      active,
      expectedArrivals,
      completed,
      overdue,
      discrepancies,
      openAlerts,
      earlyArrivals,
      lateArrivals,
      unresolvedTtad,
      recentArrivals,
    };
  }, [enrichedJourneys, journeyAlerts, journeyEvents, travelTimeAnomalies]);

  const unresolvedAlerts = useMemo(() => {
    return journeyAlerts
      .filter((a) => a.status !== 'RESOLVED')
      .sort(
        (a, b) =>
          new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime()
      );
  }, [journeyAlerts]);

  const filteredJourneys = useMemo(() => {
    const normQuery = normalizeVehicleNo(searchPlate);
    const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
    const toMs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : null;

    return enrichedJourneys
      .filter(({ journey, effectiveStatus }) => {
        if (statusFilter !== 'all' && effectiveStatus !== statusFilter) return false;
        if (
          checkpointFilter !== 'all' &&
          journey.originCheckpostId !== checkpointFilter &&
          journey.lastSeenCheckpostId !== checkpointFilter &&
          journey.expectedNextCheckpostId !== checkpointFilter
        ) {
          return false;
        }
        const ts = new Date(journey.startedAt).getTime();
        if (fromMs !== null && ts < fromMs) return false;
        if (toMs !== null && ts > toMs) return false;
        if (normQuery) {
          const hay = `${normalizeVehicleNo(journey.vehicleNumber)} ${journey.id.toUpperCase()} ${journey.declaredDestination.toUpperCase()}`;
          if (!hay.includes(normQuery)) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          new Date(b.journey.updatedAt).getTime() -
          new Date(a.journey.updatedAt).getTime()
      );
  }, [enrichedJourneys, statusFilter, checkpointFilter, fromDate, toDate, searchPlate]);

  const selectedJourney: VehicleJourney | null = useMemo(() => {
    if (!selectedJourneyId) return null;
    return journeys.find((j) => j.id === selectedJourneyId) ?? null;
  }, [selectedJourneyId, journeys]);

  const recentArrivalsList = useMemo(() => {
    return journeyEvents
      .filter(
        (ev) =>
          ev.eventType === 'CHECKPOINT_ARRIVED' ||
          ev.eventType === 'ROUTE_DISCREPANCY'
      )
      .sort(
        (a, b) =>
          new Date(b.observedAt).getTime() - new Date(a.observedAt).getTime()
      )
      .slice(0, 5);
  }, [journeyEvents]);

  const handleRunOverdueCheck = () => {
    const created = detectOverdueJourneys(graceMinutes);
    setOverdueCheckMsg(
      created.length > 0
        ? `Flagged ${created.length} newly overdue journey(s) using ${graceMinutes}-minute grace period.`
        : `Checked all active journeys (${graceMinutes}-minute grace period) — no new overdue alerts.`
    );
    window.setTimeout(() => setOverdueCheckMsg(''), 5000);
  };

  const columns: TableColumn<(typeof filteredJourneys)[number]>[] = [
    {
      key: 'vehicle',
      header: 'Vehicle / Journey',
      className: '!px-3 !py-2.5',
      headerClassName: '!px-3',
      render: ({ journey }) => (
        <div className="min-w-[125px]">
          <p className="font-mono text-xs font-bold text-navy-900">
            {journey.displayVehicleNumber ?? journey.vehicleNumber}
          </p>
          <p className="font-mono text-[10px] text-slate-500">{journey.id}</p>
        </div>
      ),
    },
    {
      key: 'route',
      header: 'Origin → Destination',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: ({ journey }) => (
        <div className="max-w-[200px] text-xs">
          <p className="font-medium text-slate-900 truncate">
            {cpShort(journey.originCheckpostId)} → {journey.declaredDestination}
          </p>
          <p className="text-[11px] text-slate-500 truncate">
            {journey.purposeOfTravel}
          </p>
        </div>
      ),
    },
    {
      key: 'expected',
      header: 'Expected Next CP',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: ({ journey }) => (
        <div className="text-xs">
          <p className="font-medium text-slate-900">
            {cpShort(journey.expectedNextCheckpostId)}
          </p>
          <p className="text-[11px] text-slate-500 whitespace-nowrap">
            {formatDateTime(journey.expectedArrivalAt)}
          </p>
        </div>
      ),
    },
    {
      key: 'lastSeen',
      header: 'Last Observed',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: ({ journey }) => (
        <div className="text-xs">
          <p className="font-medium text-slate-900">
            {cpShort(journey.lastSeenCheckpostId)}
          </p>
          <p className="text-[11px] text-slate-500 whitespace-nowrap">
            {formatDateTime(journey.lastSeenAt)}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: ({ effectiveStatus }) => (
        <Badge variant={JOURNEY_STATUS_META[effectiveStatus].variant}>
          {JOURNEY_STATUS_META[effectiveStatus].label}
        </Badge>
      ),
    },
    {
      key: 'action',
      header: 'Timeline',
      align: 'right',
      className: '!px-3 !py-2.5',
      headerClassName: '!px-3',
      render: ({ journey }) => (
        <Button
          size="sm"
          variant="secondary"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedJourneyId(journey.id);
          }}
        >
          View
        </Button>
      ),
    },
  ];

  const hasFilters =
    searchPlate.trim() !== '' ||
    statusFilter !== 'all' ||
    checkpointFilter !== 'all' ||
    fromDate !== '' ||
    toDate !== '';

  return (
    <section
      id="journey-monitoring"
      aria-label="Vehicle journey monitoring"
      className="space-y-5 pt-2"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Navigation className="h-5 w-5 text-navy-800" aria-hidden="true" />
            <h2 className="text-lg font-bold text-navy-900 tracking-tight">
              District Vehicle Journey Monitoring
            </h2>
            <Badge variant="amber">P0 • Demo Sync</Badge>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            Cross-checkpost journey correlation, expected arrivals, overdue observations, and route discrepancies.{' '}
            <strong>Browser-local cross-tab demo sync only</strong> (WebSocket/SSE backend pending).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center gap-1.5 text-xs text-slate-700 bg-white border border-slate-300 rounded-lg px-2.5 py-1">
            <Clock className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span>Grace:</span>
            <select
              aria-label="Overdue grace period in minutes"
              value={graceMinutes}
              onChange={(e) => setJourneyGraceMinutes(Number(e.target.value))}
              className="bg-transparent font-semibold text-navy-900 focus:outline-none cursor-pointer"
            >
              <option value={15}>15 min</option>
              <option value={30}>30 min</option>
              <option value={60}>60 min</option>
              <option value={120}>120 min</option>
            </select>
          </div>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={handleRunOverdueCheck}
          >
            Check overdue
          </Button>
          <Link to="/map">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<MapIcon className="h-3.5 w-3.5" />}
            >
              Journey Map
            </Button>
          </Link>
        </div>
      </div>

      {overdueCheckMsg && (
        <div
          role="status"
          className="rounded-lg border border-navy-200 bg-navy-50 px-3.5 py-2 text-xs font-medium text-navy-900"
        >
          {overdueCheckMsg}
        </div>
      )}

      {/* Journey & Travel Time Intelligence KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2.5">
        <Card padding="sm">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Active
          </p>
          <p className="mt-1 text-2xl font-bold text-navy-900 tabular-nums">
            {kpis.active}
          </p>
        </Card>
        <Card padding="sm">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
            Expected Arr.
          </p>
          <p className="mt-1 text-2xl font-bold text-navy-800 tabular-nums">
            {kpis.expectedArrivals}
          </p>
        </Card>
        <Card padding="sm">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800">
            Route Disc.
          </p>
          <p className="mt-1 text-2xl font-bold text-amber-800 tabular-nums">
            {kpis.discrepancies}
          </p>
        </Card>
        <Card padding="sm">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800">
            Overdue
          </p>
          <p className="mt-1 text-2xl font-bold text-amber-800 tabular-nums">
            {kpis.overdue}
          </p>
        </Card>
        <Card padding="sm">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-900">
            Early Arr.
          </p>
          <p className="mt-1 text-2xl font-bold text-amber-800 tabular-nums">
            {kpis.earlyArrivals}
          </p>
        </Card>
        <Card padding="sm">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-900">
            Late Arr.
          </p>
          <p className="mt-1 text-2xl font-bold text-amber-800 tabular-nums">
            {kpis.lateArrivals}
          </p>
        </Card>
        <Card padding="sm">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-900">
            Open TTAD
          </p>
          <p className="mt-1 text-2xl font-bold text-amber-800 tabular-nums">
            {kpis.unresolvedTtad}
          </p>
        </Card>
        <Card padding="sm">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
            Completed
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-800 tabular-nums">
            {kpis.completed}
          </p>
        </Card>
      </div>

      {/* Journey Alerts Requiring Supervisory Review */}
      {unresolvedAlerts.length > 0 ? (
        <Card
          title={`Journey Alerts Requiring Review (${unresolvedAlerts.length})`}
          subtitle="Observations requiring human verification — missing records or route differences do not establish wrongdoing."
          padding="none"
        >
          <ul className="divide-y divide-slate-200">
            {unresolvedAlerts.map((alert) => {
              const j = journeys.find((item) => item.id === alert.journeyId);
              const linkedAnomaly =
                alert.alertType === 'EARLY_ARRIVAL' || alert.alertType === 'LATE_ARRIVAL'
                  ? travelTimeAnomalies.find(
                      (a) =>
                        a.journeyId === alert.journeyId &&
                        a.anomalyType === alert.alertType
                    )
                  : undefined;
              const aMeta = JOURNEY_ALERT_STATUS_META[alert.status];
              return (
                <li
                  key={alert.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <AlertTriangle
                        className="h-4 w-4 shrink-0 text-amber-600"
                        aria-hidden="true"
                      />
                      <span className="font-mono font-bold text-navy-900">
                        {j?.displayVehicleNumber ?? alert.vehicleNumber}
                      </span>
                      <Badge variant="amber">
                        {JOURNEY_ALERT_TYPE_LABELS[alert.alertType]}
                      </Badge>
                      <Badge variant={aMeta.variant}>{aMeta.label}</Badge>
                      {linkedAnomaly && (
                        <>
                          <Badge variant="neutral" dot={false}>
                            {formatDeviationText(linkedAnomaly.deviationMinutes)}
                          </Badge>
                          <Badge
                            variant={ROUTE_SOURCE_META[linkedAnomaly.estimateSource].variant}
                            dot={false}
                          >
                            {ROUTE_SOURCE_META[linkedAnomaly.estimateSource].label}
                          </Badge>
                        </>
                      )}
                    </div>
                    <p className="text-slate-700">
                      Expected: <strong>{cpShort(alert.expectedCheckpostId)}</strong>
                      {alert.actualCheckpostId
                        ? ` • Observed at: ${cpShort(alert.actualCheckpostId)}`
                        : ` • Overdue past ${graceMinutes}m grace (no arrival recorded)`}
                      {linkedAnomaly
                        ? ` • ${linkedAnomaly.actualDurationMinutes}m actual vs ${linkedAnomaly.expectedDurationMinutes}m expected`
                        : ''}
                      {linkedAnomaly?.explanationCategory
                        ? ` • Category: ${EXPLANATION_CATEGORY_LABELS.get(linkedAnomaly.explanationCategory) ?? linkedAnomaly.explanationCategory}`
                        : ''}
                      {alert.driverExplanation
                        ? ` • Note: "${alert.driverExplanation}"`
                        : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setSelectedJourneyId(alert.journeyId)}
                    >
                      Review / Timeline
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
          <span>No unresolved journey alerts pending supervisory review.</span>
        </div>
      )}

      {/* Filters & Journeys Table */}
      <Card
        title={`Tracked Journeys (${filteredJourneys.length} of ${journeys.length})`}
        subtitle="Click any journey to inspect its immutable chronological timeline and review alerts"
        padding="none"
        action={
          hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={() => {
                setSearchPlate('');
                setStatusFilter('all');
                setCheckpointFilter('all');
                setFromDate('');
                setToDate('');
              }}
            >
              Reset
            </Button>
          ) : undefined
        }
      >
        <div className="p-4 border-b border-slate-200 bg-slate-50/60 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <Input
            label="Registration / ID"
            placeholder="e.g. KA-14-JR-2002"
            value={searchPlate}
            onChange={(e) => setSearchPlate(e.target.value)}
            leftIcon={<Search className="h-4 w-4" aria-hidden="true" />}
          />
          <Select
            label="Journey Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | JourneyStatus)}
            options={[
              { value: 'all', label: 'All statuses' },
              ...JOURNEY_STATUSES.map((st) => ({
                value: st,
                label: JOURNEY_STATUS_META[st].label,
              })),
            ]}
          />
          <Select
            label="Checkpoint"
            value={checkpointFilter}
            onChange={(e) => setCheckpointFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All checkpoints' },
              ...checkPosts.map((cp) => ({ value: cp.id, label: cp.name })),
            ]}
          />
          <Input
            label="From"
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
          <Input
            label="To"
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
        </div>

        <div className="hidden md:block">
          <Table
            columns={columns}
            data={filteredJourneys}
            keyExtractor={(r) => r.journey.id}
            onRowClick={(r) => setSelectedJourneyId(r.journey.id)}
            emptyMessage="No journeys match the active filters."
          />
        </div>

        <ul className="md:hidden divide-y divide-slate-200">
          {filteredJourneys.length === 0 ? (
            <li className="px-4 py-8 text-center text-xs text-slate-500">
              No journeys match the active filters.
            </li>
          ) : (
            filteredJourneys.map(({ journey, effectiveStatus }) => (
              <li key={journey.id} className="p-4 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-sm font-bold text-navy-900">
                      {journey.displayVehicleNumber ?? journey.vehicleNumber}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">{journey.id}</p>
                  </div>
                  <Badge variant={JOURNEY_STATUS_META[effectiveStatus].variant}>
                    {JOURNEY_STATUS_META[effectiveStatus].label}
                  </Badge>
                </div>
                <p className="text-slate-800">
                  {cpShort(journey.originCheckpostId)} → <strong>{journey.declaredDestination}</strong>
                </p>
                <p className="text-slate-600">
                  Expected: {cpShort(journey.expectedNextCheckpostId)} • Last:{' '}
                  {cpShort(journey.lastSeenCheckpostId)}
                </p>
                <Button
                  size="sm"
                  variant="secondary"
                  fullWidth
                  onClick={() => setSelectedJourneyId(journey.id)}
                >
                  Open timeline &amp; details
                </Button>
              </li>
            ))
          )}
        </ul>
      </Card>

      {/* Recent Arrivals + Live Cross-Tab Journey Events */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card
          title="Recent Checkpoint Arrivals"
          subtitle="Observed checkpost arrivals & discrepancies (not GPS tracking)"
          padding="none"
        >
          {recentArrivalsList.length === 0 ? (
            <p className="px-4 py-6 text-xs text-slate-500 text-center">
              No checkpoint arrivals recorded yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {recentArrivalsList.map((ev) => {
                const j = journeys.find((item) => item.id === ev.journeyId);
                return (
                  <li
                    key={ev.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-navy-900 truncate">
                        <span className="font-mono">
                          {j?.displayVehicleNumber ?? ev.journeyId}
                        </span>{' '}
                        @ {cpShort(ev.actualCheckpostId ?? ev.checkpostId)}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {formatDateTime(ev.observedAt)}
                      </p>
                    </div>
                    <Badge
                      variant={
                        ev.eventType === 'ROUTE_DISCREPANCY' ? 'amber' : 'cleared'
                      }
                    >
                      {ev.eventType === 'ROUTE_DISCREPANCY'
                        ? 'Discrepancy'
                        : 'Arrived'}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card
          title="Live Journey Event Stream"
          subtitle="Emits journey.* events across tabs in this browser (demo sync)"
          padding="none"
        >
          {recentRealtimeEvents.length === 0 ? (
            <p className="px-4 py-6 text-xs text-slate-500 text-center">
              Submit or update a journey on /inspect or resolve an alert to see live events here.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 max-h-56 overflow-y-auto">
              {recentRealtimeEvents.slice(0, 6).map((rt) => (
                <li
                  key={rt.id}
                  className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <span className="font-mono text-[11px] font-semibold text-navy-800">
                      {rt.type}
                    </span>
                    <p className="text-slate-700 truncate">{rt.summary}</p>
                  </div>
                  <Link
                    to={`/map?journey=${encodeURIComponent(rt.journeyId)}`}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-navy-700 hover:underline shrink-0"
                  >
                    Map
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <JourneyDetailsModal
        journey={selectedJourney}
        onClose={() => setSelectedJourneyId(null)}
      />
    </section>
  );
}
