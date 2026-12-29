import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BellRing,
  Car,
  CheckCircle2,
  ClipboardCheck,
  FileWarning,
  IndianRupee,
  Map as MapIcon,
  MapPin,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { JourneyMonitoringSection } from '../components/journey/JourneyMonitoringSection';
import {
  Badge,
  Button,
  Card,
  PageHeader,
  Table,
  type BadgeVariant,
  type TableColumn,
} from '../components/ui';
import {
  CATEGORY_LABELS,
  INCIDENT_STATUS_META,
  INSPECTION_RESULT_META,
  formatCompactINR,
  formatCurrency,
  formatRelativeTime,
  shortPostLabel,
} from '../components/command/commandUtils';
import { useAppStore } from '../store';
import type { CheckPost, InspectionResult } from '../types';

interface ActivityItem {
  id: string;
  kind: 'inspection' | 'incident';
  outcome?: InspectionResult;
  timestamp: string;
  title: string;
  detail: string;
  checkPostName: string;
  badgeLabel: string;
  badgeVariant: BadgeVariant;
  subBadgeLabel?: string;
  href?: string;
  isLiveNew: boolean;
}

interface CheckPostSummaryRow {
  post: CheckPost;
  inspectionsCount: number;
  clearedCount: number;
  documentIssueCount: number;
  suspectedCount: number;
  openIncidentsCount: number;
  totalCash: number;
}

interface TooltipPayloadEntry {
  name?: string;
  value?: number;
  color?: string;
  payload?: { fullName?: string; label?: string };
}

interface ChartTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadEntry[];
  label?: string;
}

function DashboardChartTooltip({ active, payload, label }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const heading = payload[0]?.payload?.fullName ?? label ?? '';
  const total = payload.reduce((sum, entry) => sum + (Number(entry.value) || 0), 0);

  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 shadow-md text-xs">
      <p className="font-semibold text-navy-900 mb-1.5">{heading}</p>
      <div className="space-y-1">
        {payload.map((entry) => (
          <div key={entry.name} className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-slate-700">
              <span
                className="h-2.5 w-2.5 rounded-xs shrink-0"
                style={{ backgroundColor: entry.color }}
                aria-hidden="true"
              />
              {entry.name}
            </span>
            <span className="font-semibold text-slate-900">{entry.value ?? 0}</span>
          </div>
        ))}
        <div className="pt-1 mt-1 border-t border-slate-100 flex items-center justify-between gap-4 font-semibold text-navy-900">
          <span>Total</span>
          <span>{total}</span>
        </div>
      </div>
    </div>
  );
}

export function DashboardPage() {
  const navigate = useNavigate();

  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const users = useAppStore((s) => s.users);
  const updateIncident = useAppStore((s) => s.updateIncident);

  const [activityFilter, setActivityFilter] = useState<'all' | 'inspection' | 'incident'>('all');
  const [liveToastDismissedIds, setLiveToastDismissedIds] = useState<string[]>([]);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Track records present on initial mount to highlight live cross-tab arrivals
  const initialIncidentIdsRef = useRef<Set<string> | null>(null);
  const initialInspectionIdsRef = useRef<Set<string> | null>(null);
  if (initialIncidentIdsRef.current === null) {
    initialIncidentIdsRef.current = new Set(incidents.map((i) => i.id));
  }
  if (initialInspectionIdsRef.current === null) {
    initialInspectionIdsRef.current = new Set(inspections.map((i) => i.id));
  }

  // Refresh relative timestamps every minute
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const checkPostMap = useMemo(() => {
    const map = new Map<string, CheckPost>();
    for (const cp of checkPosts) map.set(cp.id, cp);
    return map;
  }, [checkPosts]);

  const inspectionMap = useMemo(() => {
    const map = new Map<string, (typeof inspections)[number]>();
    for (const ins of inspections) map.set(ins.id, ins);
    return map;
  }, [inspections]);

  const userNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) map.set(u.id, u.name);
    return map;
  }, [users]);

  // Core KPI metrics
  const kpis = useMemo(() => {
    const activePosts = checkPosts.filter((cp) => cp.status === 'active').length;
    const inactivePosts = checkPosts.length - activePosts;
    let clearedCount = 0;
    let documentIssueCount = 0;
    let suspectedCount = 0;
    let totalCash = 0;
    let documentIssueCash = 0;
    let suspectedCash = 0;

    for (const ins of inspections) {
      const cash = Number(ins.cashAmount) || 0;
      totalCash += cash;
      if (ins.result === 'document_issue') {
        documentIssueCount += 1;
        documentIssueCash += cash;
      } else if (ins.result === 'suspected') {
        suspectedCount += 1;
        suspectedCash += cash;
      } else {
        clearedCount += 1;
      }
    }

    const reportedIncidents = incidents.filter((i) => i.status === 'reported').length;
    const acknowledgedIncidents = incidents.filter((i) => i.status === 'acknowledged').length;
    const investigatingIncidents = incidents.filter((i) => i.status === 'investigating').length;
    const openIncidents = reportedIncidents + acknowledgedIncidents + investigatingIncidents;

    return {
      activePosts,
      inactivePosts,
      totalPosts: checkPosts.length,
      totalInspections: inspections.length,
      clearedCount,
      documentIssueCount,
      suspectedCount,
      openIncidents,
      reportedIncidents,
      acknowledgedIncidents,
      investigatingIncidents,
      closedIncidents: incidents.length - openIncidents,
      totalCash,
      documentIssueCash,
      suspectedCash,
    };
  }, [checkPosts, inspections, incidents]);

  // Unacknowledged (reported) incidents + live newly arrived records
  const newlyArrivedIncidents = useMemo(() => {
    const initialSet = initialIncidentIdsRef.current;
    return incidents
      .filter((inc) => !initialSet?.has(inc.id) && !liveToastDismissedIds.includes(inc.id))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [incidents, liveToastDismissedIds]);

  const newlyArrivedInspections = useMemo(() => {
    const initialSet = initialInspectionIdsRef.current;
    return inspections
      .filter((ins) => !initialSet?.has(ins.id) && !liveToastDismissedIds.includes(ins.id))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [inspections, liveToastDismissedIds]);

  const unacknowledgedIncidents = useMemo(() => {
    return incidents
      .filter((inc) => inc.status === 'reported')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [incidents]);

  // Chart 1: Inspections by check post
  const checkPostChartData = useMemo(() => {
    return checkPosts.map((cp) => {
      const postInspections = inspections.filter((i) => i.checkPostId === cp.id);
      let cleared = 0;
      let documentIssue = 0;
      let suspected = 0;
      for (const ins of postInspections) {
        if (ins.result === 'document_issue') documentIssue += 1;
        else if (ins.result === 'suspected') suspected += 1;
        else cleared += 1;
      }
      return {
        label: shortPostLabel(cp),
        fullName: cp.name,
        Cleared: cleared,
        'Document issue': documentIssue,
        'Suspected violation': suspected,
      };
    });
  }, [checkPosts, inspections]);

  // Chart 2: Inspections by vehicle type
  const vehicleTypeChartData = useMemo(() => {
    const counts = new Map<
      string,
      { cleared: number; documentIssue: number; suspected: number }
    >();
    for (const ins of inspections) {
      const current = counts.get(ins.vehicleType) ?? {
        cleared: 0,
        documentIssue: 0,
        suspected: 0,
      };
      if (ins.result === 'document_issue') current.documentIssue += 1;
      else if (ins.result === 'suspected') current.suspected += 1;
      else current.cleared += 1;
      counts.set(ins.vehicleType, current);
    }
    return Array.from(counts.entries())
      .map(([vehicleType, tally]) => ({
        vehicleType,
        fullName: vehicleType,
        Cleared: tally.cleared,
        'Document issue': tally.documentIssue,
        'Suspected violation': tally.suspected,
        total: tally.cleared + tally.documentIssue + tally.suspected,
      }))
      .sort((a, b) => b.total - a.total);
  }, [inspections]);

  // Check post status summary table rows
  const checkPostRows = useMemo<CheckPostSummaryRow[]>(() => {
    return checkPosts.map((post) => {
      const postInspections = inspections.filter((i) => i.checkPostId === post.id);
      let clearedCount = 0;
      let documentIssueCount = 0;
      let suspectedCount = 0;
      let totalCash = 0;
      for (const ins of postInspections) {
        totalCash += Number(ins.cashAmount) || 0;
        if (ins.result === 'document_issue') documentIssueCount += 1;
        else if (ins.result === 'suspected') suspectedCount += 1;
        else clearedCount += 1;
      }
      const openIncidentsCount = incidents.filter(
        (inc) => inc.checkPostId === post.id && inc.status !== 'closed'
      ).length;
      return {
        post,
        inspectionsCount: postInspections.length,
        clearedCount,
        documentIssueCount,
        suspectedCount,
        openIncidentsCount,
        totalCash,
      };
    });
  }, [checkPosts, inspections, incidents]);

  // Unified live activity feed (inspections + incident events)
  const incidentByInspectionMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const inc of incidents) {
      if (!map.has(inc.inspectionId)) map.set(inc.inspectionId, inc.id);
    }
    return map;
  }, [incidents]);

  const activityItems = useMemo<ActivityItem[]>(() => {
    const items: ActivityItem[] = [];
    const initialIns = initialInspectionIdsRef.current;
    const initialInc = initialIncidentIdsRef.current;

    for (const ins of inspections) {
      const cpName = checkPostMap.get(ins.checkPostId)?.name ?? ins.checkPostId;
      const outcomeMeta = INSPECTION_RESULT_META[ins.result];
      const hasDocFlag = ins.documents.some((d) => d.status !== 'verified');
      const linkedIncidentId = incidentByInspectionMap.get(ins.id);

      items.push({
        id: `act-ins-${ins.id}`,
        kind: 'inspection',
        outcome: ins.result,
        timestamp: ins.createdAt,
        title: `${ins.vehicleNo} (${ins.vehicleType})`,
        detail: `${ins.refNo} • ${userNameMap.get(ins.officerId) ?? ins.officerId}${
          ins.cashAmount > 0 ? ` • ${formatCurrency(ins.cashAmount)}` : ''
        }`,
        checkPostName: cpName,
        badgeLabel: outcomeMeta.label,
        badgeVariant: outcomeMeta.variant,
        subBadgeLabel:
          hasDocFlag && ins.result !== 'document_issue'
            ? 'Simulated doc flag'
            : ins.result === 'document_issue'
              ? 'No incident'
              : undefined,
        href: linkedIncidentId ? `/incidents/${linkedIncidentId}` : undefined,
        isLiveNew: !initialIns?.has(ins.id),
      });
    }

    for (const inc of incidents) {
      const cpName = checkPostMap.get(inc.checkPostId)?.name ?? inc.checkPostId;
      const linkedIns = inspectionMap.get(inc.inspectionId);
      const latestEvent =
        inc.timeline.length > 0
          ? inc.timeline[inc.timeline.length - 1]
          : undefined;
      const statusMeta = INCIDENT_STATUS_META[inc.status];

      items.push({
        id: `act-inc-${inc.id}`,
        kind: 'incident',
        timestamp: latestEvent?.time ?? inc.createdAt,
        title: `${CATEGORY_LABELS[inc.category]} — ${latestEvent?.action ?? 'Incident reported'}`,
        detail: `${linkedIns ? `${linkedIns.vehicleNo} • ` : ''}${
          latestEvent ? `${userNameMap.get(latestEvent.userId) ?? latestEvent.userId}` : ''
        }`,
        checkPostName: cpName,
        badgeLabel: statusMeta.label,
        badgeVariant: statusMeta.variant,
        href: `/incidents/${inc.id}`,
        isLiveNew: !initialInc?.has(inc.id),
      });
    }

    return items
      .filter((item) => (activityFilter === 'all' ? true : item.kind === activityFilter))
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 12);
  }, [
    inspections,
    incidents,
    checkPostMap,
    inspectionMap,
    incidentByInspectionMap,
    userNameMap,
    activityFilter,
  ]);

  const tableColumns: TableColumn<CheckPostSummaryRow>[] = [
    {
      key: 'post',
      header: 'Check Post',
      className: 'px-3 py-2.5',
      headerClassName: 'px-3',
      render: (row) => (
        <div className="min-w-[140px] max-w-[190px]">
          <p className="font-semibold text-xs text-navy-900 leading-snug">{shortPostLabel(row.post)}</p>
          <p className="text-[11px] text-slate-600 truncate">
            {row.post.policeStation}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      className: 'px-2.5 py-2.5',
      headerClassName: 'px-2.5',
      render: (row) => (
        <Badge variant={row.post.status === 'active' ? 'active' : 'inactive'}>
          {row.post.status === 'active' ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'inspections',
      header: 'Total',
      align: 'right',
      className: 'px-2.5 py-2.5',
      headerClassName: 'px-2.5',
      render: (row) => (
        <span className="text-xs font-semibold text-slate-900 tabular-nums">
          {row.inspectionsCount}
        </span>
      ),
    },
    {
      key: 'cleared',
      header: 'Cleared',
      align: 'right',
      className: 'px-2.5 py-2.5',
      headerClassName: 'px-2.5',
      render: (row) => (
        <Badge variant="cleared">{row.clearedCount}</Badge>
      ),
    },
    {
      key: 'documentIssues',
      header: 'Doc',
      align: 'right',
      className: 'px-2.5 py-2.5',
      headerClassName: 'px-2.5',
      render: (row) =>
        row.documentIssueCount > 0 ? (
          <Badge variant="amber">{row.documentIssueCount}</Badge>
        ) : (
          <span className="text-xs text-slate-500 tabular-nums">0</span>
        ),
    },
    {
      key: 'suspected',
      header: 'Susp.',
      align: 'right',
      className: 'px-2.5 py-2.5',
      headerClassName: 'px-2.5',
      render: (row) =>
        row.suspectedCount > 0 ? (
          <Badge variant="suspected">{row.suspectedCount}</Badge>
        ) : (
          <span className="text-xs text-slate-500 tabular-nums">0</span>
        ),
    },
    {
      key: 'openIncidents',
      header: 'Open',
      align: 'right',
      className: 'px-2.5 py-2.5',
      headerClassName: 'px-2.5',
      render: (row) =>
        row.openIncidentsCount > 0 ? (
          <Badge variant="pending">{row.openIncidentsCount}</Badge>
        ) : (
          <span className="text-xs text-slate-500 tabular-nums">0</span>
        ),
    },
    {
      key: 'cash',
      header: 'Cash',
      align: 'right',
      className: 'px-3 py-2.5',
      headerClassName: 'px-3',
      render: (row) => (
        <span className="text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
          {formatCompactINR(row.totalCash)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Command Dashboard"
        subtitle="Shivamogga district check post monitoring, suspected violation alerts, and live inspection trends."
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="navy">Monitoring</Badge>
            <Badge variant="active">Live cross-tab sync</Badge>
          </div>
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<MapIcon className="h-4 w-4" />}
              onClick={() => navigate('/map')}
            >
              Open Map
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<BarChart3 className="h-4 w-4" />}
              onClick={() => navigate('/reports')}
            >
              Reports
            </Button>
            <Button
              size="sm"
              leftIcon={<ShieldAlert className="h-4 w-4" />}
              onClick={() => navigate('/incidents')}
            >
              View Incidents ({kpis.openIncidents})
            </Button>
          </>
        }
      />

      {/* Live newly arrived suspected violation banner (cross-tab sync) */}
      {newlyArrivedIncidents.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border-2 border-red-600 bg-red-50 px-4 py-3.5 shadow-sm"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-600 text-white">
                <BellRing className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-bold text-red-900">
                    {newlyArrivedIncidents.length === 1
                      ? 'New suspected violation received live'
                      : `${newlyArrivedIncidents.length} new suspected violations received live`}
                  </p>
                  <Badge variant="suspected">Live alert</Badge>
                </div>
                <p className="text-xs text-red-800">
                  Latest: <strong>{CATEGORY_LABELS[newlyArrivedIncidents[0].category]}</strong> at{' '}
                  <strong>
                    {checkPostMap.get(newlyArrivedIncidents[0].checkPostId)?.name ??
                      newlyArrivedIncidents[0].checkPostId}
                  </strong>
                  . Only an authorized officer can confirm a violation.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="danger"
                size="sm"
                onClick={() => navigate(`/incidents/${newlyArrivedIncidents[0].id}`)}
              >
                Review now
              </Button>
              <button
                type="button"
                aria-label="Dismiss live alert notification"
                onClick={() =>
                  setLiveToastDismissedIds((prev) => [
                    ...prev,
                    ...newlyArrivedIncidents.map((i) => i.id),
                  ])
                }
                className="rounded-lg p-1.5 text-red-800 hover:bg-red-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live newly arrived inspection banner (cross-tab sync, when no new incident banner is shown) */}
      {newlyArrivedIncidents.length === 0 && newlyArrivedInspections.length > 0 && (
        <div
          role="status"
          className="rounded-xl border border-navy-200 bg-navy-50 px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <ClipboardCheck className="h-4 w-4 shrink-0 text-navy-800 mt-0.5" aria-hidden="true" />
            <p className="text-xs text-navy-900">
              <strong>
                {newlyArrivedInspections.length === 1
                  ? '1 new inspection synced live'
                  : `${newlyArrivedInspections.length} new inspections synced live`}
              </strong>{' '}
              — latest:{' '}
              <span className="font-mono font-semibold">
                {newlyArrivedInspections[0].vehicleNo}
              </span>{' '}
              ({INSPECTION_RESULT_META[newlyArrivedInspections[0].result].label}) at{' '}
              {checkPostMap.get(newlyArrivedInspections[0].checkPostId)?.name ??
                newlyArrivedInspections[0].checkPostId}
              .
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/reports"
              className="text-xs font-semibold text-navy-800 hover:underline whitespace-nowrap"
            >
              View reports
            </Link>
            <button
              type="button"
              aria-label="Dismiss live inspection notification"
              onClick={() =>
                setLiveToastDismissedIds((prev) => [
                  ...prev,
                  ...newlyArrivedInspections.map((i) => i.id),
                ])
              }
              className="rounded p-1 text-navy-700 hover:bg-navy-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Unacknowledged suspected violation alerts queue */}
      {unacknowledgedIncidents.length > 0 ? (
        <section
          aria-label="New-incident alerts"
          className="rounded-xl border border-red-300 bg-white overflow-hidden shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 bg-red-50 border-b border-red-200">
            <div className="flex flex-wrap items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-red-700 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-red-900">
                Pending Alerts — Unacknowledged Suspected Violations
              </h2>
              <Badge variant="reported">{unacknowledgedIncidents.length} reported</Badge>
            </div>
            <p className="text-xs text-red-800">
              Only an authorized officer can confirm a violation.
            </p>
          </div>
          <ul className="divide-y divide-slate-200">
            {unacknowledgedIncidents.slice(0, 4).map((inc) => {
              const cpName = checkPostMap.get(inc.checkPostId)?.name ?? inc.checkPostId;
              const linkedIns = inspectionMap.get(inc.inspectionId);
              const isNew = !initialIncidentIdsRef.current?.has(inc.id);

              return (
                <li
                  key={inc.id}
                  className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="suspected">Suspected violation</Badge>
                      <Badge variant="navy" dot={false}>
                        {CATEGORY_LABELS[inc.category]}
                      </Badge>
                      {isNew && <Badge variant="red">New</Badge>}
                      <span className="text-xs text-slate-500">
                        {formatRelativeTime(inc.createdAt, nowMs)}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-navy-900 line-clamp-2">
                      {inc.description}
                    </p>
                    <p className="text-xs text-slate-600">
                      {cpName}
                      {linkedIns ? ` • Vehicle ${linkedIns.vehicleNo} (${linkedIns.refNo})` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      leftIcon={<CheckCircle2 className="h-3.5 w-3.5" />}
                      onClick={() => updateIncident(inc.id, { status: 'acknowledged' })}
                    >
                      Acknowledge
                    </Button>
                    <Button
                      size="sm"
                      rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                      onClick={() => navigate(`/incidents/${inc.id}`)}
                    >
                      Review
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {unacknowledgedIncidents.length > 4 && (
            <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200 text-right">
              <Link
                to="/incidents"
                className="text-xs font-semibold text-navy-700 hover:text-navy-900"
              >
                View all {unacknowledgedIncidents.length} reported incidents →
              </Link>
            </div>
          )}
        </section>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-900">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            No unacknowledged reported incidents awaiting review.
          </span>
          <Link to="/incidents" className="font-semibold text-emerald-800 hover:underline">
            Open incident queue →
          </Link>
        </div>
      )}

      {/* 4 Primary KPI Cards */}
      <section
        aria-label="Key metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4"
      >
        <Card padding="md">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Active Posts
              </p>
              <p className="text-3xl font-bold text-navy-900 tabular-nums">
                {kpis.activePosts}
                <span className="text-base font-medium text-slate-500">
                  {' '}
                  / {kpis.totalPosts}
                </span>
              </p>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700">
              <MapPin className="h-5 w-5" aria-hidden="true" />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="inline-flex items-center gap-2">
              <Badge variant="active">{kpis.activePosts} active</Badge>
              <span>{kpis.inactivePosts} inactive</span>
            </span>
            <Link to="/map" className="font-semibold text-navy-700 hover:underline">
              Map →
            </Link>
          </div>
        </Card>

        <Card padding="md">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Vehicles Inspected
              </p>
              <p className="text-3xl font-bold text-navy-900 tabular-nums">
                {kpis.totalInspections}
              </p>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-navy-50 border border-navy-100 text-navy-800">
              <Car className="h-5 w-5" aria-hidden="true" />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="flex flex-wrap items-center gap-1.5">
              <Badge variant="cleared">{kpis.clearedCount} cleared</Badge>
              <Badge variant="amber">{kpis.documentIssueCount} doc issue</Badge>
              <Badge variant="suspected">{kpis.suspectedCount} suspected</Badge>
            </span>
            <Link to="/history" className="font-semibold text-navy-700 hover:underline">
              History →
            </Link>
          </div>
        </Card>

        <Card padding="md">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Open Incidents
              </p>
              <p className="text-3xl font-bold text-navy-900 tabular-nums">
                {kpis.openIncidents}
              </p>
            </div>
            <div
              className={[
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border',
                kpis.reportedIncidents > 0
                  ? 'bg-red-50 border-red-200 text-red-700'
                  : kpis.openIncidents > 0
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-700',
              ].join(' ')}
            >
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="flex flex-wrap items-center gap-2">
              {kpis.reportedIncidents > 0 ? (
                <Badge variant="reported">{kpis.reportedIncidents} reported</Badge>
              ) : (
                <Badge variant="cleared">0 reported</Badge>
              )}
              <span>
                {kpis.acknowledgedIncidents + kpis.investigatingIncidents} in progress •{' '}
                {kpis.closedIncidents} closed
              </span>
            </span>
            <Link to="/incidents" className="font-semibold text-navy-700 hover:underline">
              Queue →
            </Link>
          </div>
        </Card>

        <Card padding="md">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Cash Recorded
              </p>
              <p className="text-2xl sm:text-3xl font-bold text-navy-900 tabular-nums truncate">
                {formatCompactINR(kpis.totalCash)}
              </p>
            </div>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
              <IndianRupee className="h-5 w-5" aria-hidden="true" />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-slate-800">
                {formatCurrency(kpis.totalCash)}
              </span>
              {kpis.documentIssueCash > 0 && (
                <span className="text-amber-800 font-medium">
                  • {formatCompactINR(kpis.documentIssueCash)} doc issue
                </span>
              )}
              <span className="text-red-700 font-medium">
                • {formatCompactINR(kpis.suspectedCash)} suspected
              </span>
            </span>
            <Link to="/reports" className="font-semibold text-navy-700 hover:underline">
              Reports →
            </Link>
          </div>
        </Card>
      </section>

      {/* Charts Row */}
      <section aria-label="Inspection charts" className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <Card
          className="min-w-0"
          title="Inspections by Check Post"
          subtitle="Cleared (green), document issues (amber), and suspected violations (red)"
          action={<Badge variant="neutral" dot={false}>{checkPosts.length} posts</Badge>}
        >
          {checkPostChartData.length === 0 ? (
            <p className="py-16 text-center text-sm text-slate-500">
              No check post data available.
            </p>
          ) : (
            <div className="h-72 w-full min-w-0 overflow-x-auto">
              <div className="h-full min-w-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={checkPostChartData}
                    margin={{ top: 8, right: 8, left: -20, bottom: 20 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: '#334155' }}
                      angle={-30}
                      textAnchor="end"
                      height={56}
                      interval={0}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 10, fill: '#334155' }}
                    />
                    <Tooltip content={<DashboardChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                    <Bar
                      dataKey="Cleared"
                      stackId="a"
                      fill="#059669"
                      isAnimationActive={false}
                      radius={[0, 0, 0, 0]}
                    />
                    <Bar
                      dataKey="Document issue"
                      stackId="a"
                      fill="#d97706"
                      isAnimationActive={false}
                      radius={[0, 0, 0, 0]}
                    />
                    <Bar
                      dataKey="Suspected violation"
                      stackId="a"
                      fill="#dc2626"
                      isAnimationActive={false}
                      radius={[0, 0, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </Card>

        <Card
          className="min-w-0"
          title="Inspections by Vehicle Type"
          subtitle="Cleared (green), document issues (amber), and suspected violations (red)"
          action={
            <Badge variant="neutral" dot={false}>
              {vehicleTypeChartData.length} types
            </Badge>
          }
        >
          {vehicleTypeChartData.length === 0 ? (
            <p className="py-16 text-center text-sm text-slate-500">
              No inspection records available.
            </p>
          ) : (
            <div className="h-72 w-full min-w-0 overflow-x-auto">
              <div className="h-full min-w-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={vehicleTypeChartData}
                    layout="vertical"
                    margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tick={{ fontSize: 10, fill: '#334155' }}
                    />
                    <YAxis
                      type="category"
                      dataKey="vehicleType"
                      width={86}
                      tick={{ fontSize: 10, fill: '#334155' }}
                    />
                    <Tooltip content={<DashboardChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                    <Bar
                      dataKey="Cleared"
                      stackId="v"
                      fill="#059669"
                      isAnimationActive={false}
                      radius={[0, 0, 0, 0]}
                    />
                    <Bar
                      dataKey="Document issue"
                      stackId="v"
                      fill="#d97706"
                      isAnimationActive={false}
                      radius={[0, 0, 0, 0]}
                    />
                    <Bar
                      dataKey="Suspected violation"
                      stackId="v"
                      fill="#dc2626"
                      isAnimationActive={false}
                      radius={[0, 0, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </Card>
      </section>

      {/* P0/P1: District-Wide Vehicle Journey Monitoring */}
      <JourneyMonitoringSection />

      {/* Bottom Section: Check Post Overview Table (full-width for clean fit) + Live Activity Feed */}
      <div className="space-y-5">
        <Card
          title="Check Post Summary"
          subtitle="Click a row to inspect on the map; export detailed reports from /reports"
          padding="none"
          action={
            <div className="flex items-center gap-3">
              <Link
                to="/map"
                className="text-xs font-semibold text-navy-700 hover:text-navy-900 whitespace-nowrap"
              >
                Map →
              </Link>
              <Link
                to="/reports"
                className="text-xs font-semibold text-navy-700 hover:text-navy-900 whitespace-nowrap"
              >
                Export reports →
              </Link>
            </div>
          }
        >
          <Table
            columns={tableColumns}
            data={checkPostRows}
            keyExtractor={(row) => row.post.id}
            onRowClick={(row) => navigate(`/map?post=${encodeURIComponent(row.post.id)}`)}
            emptyMessage="No check posts registered."
          />
          <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-600">
            Document verification badges are <strong>Simulated</strong> for this
            prototype. Flagged items remain <strong>Suspected violations</strong>{' '}
            until confirmed by an authorized officer.
          </div>
        </Card>

        <Card
          title="Live Activity Feed"
          subtitle="Recent inspections and incident updates synced across tabs"
          padding="none"
          action={
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'inspection', label: 'Inspections' },
                  { id: 'incident', label: 'Incidents' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivityFilter(tab.id)}
                  className={[
                    'px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer',
                    activityFilter === tab.id
                      ? 'bg-navy-900 text-white'
                      : 'text-slate-600 hover:text-navy-900 hover:bg-slate-100',
                  ].join(' ')}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          }
        >
          {activityItems.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-slate-500">
              No recent activity matches this filter.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 max-h-[460px] overflow-y-auto">
              {activityItems.map((item) => {
                const content = (
                  <div className="flex items-start gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50">
                    <div
                      className={[
                        'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                        item.kind === 'incident' || item.outcome === 'suspected'
                          ? 'bg-red-50 border-red-200 text-red-700'
                          : item.outcome === 'document_issue'
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-navy-50 border-navy-100 text-navy-800',
                      ].join(' ')}
                    >
                      {item.kind === 'incident' || item.outcome === 'suspected' ? (
                        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                      ) : item.outcome === 'document_issue' ? (
                        <FileWarning className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-navy-900 truncate">
                          {item.title}
                        </p>
                        <span className="text-[11px] text-slate-500 whitespace-nowrap">
                          {formatRelativeTime(item.timestamp, nowMs)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 line-clamp-1">
                        {item.detail}
                      </p>
                      <p className="text-[11px] text-slate-500 line-clamp-1">
                        {item.checkPostName}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <Badge variant={item.badgeVariant}>{item.badgeLabel}</Badge>
                        {item.subBadgeLabel && (
                          <Badge variant="amber" dot={false}>
                            {item.subBadgeLabel}
                          </Badge>
                        )}
                        {item.isLiveNew && (
                          <Badge variant="red" dot={false}>
                            Live
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                );

                return (
                  <li key={item.id}>
                    {item.href ? (
                      <Link to={item.href} className="block focus-visible:outline-2 focus-visible:outline-navy-600">
                        {content}
                      </Link>
                    ) : (
                      content
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
              Updates automatically across tabs
            </span>
            <Link to="/history" className="font-semibold text-navy-700 hover:text-navy-900">
              Full history →
            </Link>
          </div>
        </Card>
      </div>
    </div>
  );
}
