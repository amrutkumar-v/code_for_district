import { useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, ExternalLink, Printer, RotateCcw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Badge,
  Button,
  Card,
  Input,
  PageHeader,
  PlateNumber,
  Select,
  StatStrip,
  Table,
  type BadgeVariant,
  type TableColumn,
} from '../components/ui';
import {
  CATEGORY_LABELS,
  downloadCsv,
  formatCompactINR,
  formatCurrency,
  formatDateTime,
  formatKolkataDateTime,
  isWithinKolkataDateRange,
  parseIncidentReviewSummary,
  presetToDateRange,
  shortPostLabel,
  type DateRangePreset,
} from '../components/command/commandUtils';
import { isBackendMode } from '../config/env';
import { useI18n } from '../i18n';
import { ExportButtons, useReportContext } from '../components/export/ExportButtons';
import { useWorkloadData } from '../components/analytics/useWorkload';
import { computeWorkload, inShift } from '../lib/workload';
import { istDate, istHour } from '../lib/ist';
import { normalizeVehicleNo, useAppStore } from '../store';
import {
  INCIDENT_CATEGORIES,
  VEHICLE_TYPES,
  inspectionOutcome,
  violationIssues,
  type CheckPost,
  type Incident,
  type IncidentCategory,
  type Inspection,
  type InspectionResult,
  type SeizureDisposition,
  type SeizureItemRecord,
} from '../types';

type ReportTab =
  | 'consolidated'
  | 'checkposts'
  | 'stations'
  | 'vehicles'
  | 'issues'
  | 'cash'
  | 'seizures'
  | 'rosters'
  | 'audit';

type CategoryFilter = 'all' | IncidentCategory;

interface CheckPostReportRow {
  post: CheckPost;
  total: number;
  cleared: number;
  suspected: number;
  openIncidents: number;
  totalCash: number;
  seizedValue: number;
}

interface StationReportRow {
  policeStation: string;
  postCount: number;
  total: number;
  cleared: number;
  suspected: number;
  openIncidents: number;
  closedIncidents: number;
  confirmedIncidents: number;
  reportedCash: number;
  seizedValue: number;
}

interface VehicleReportRow {
  normalizedNo: string;
  displayNo: string;
  vehicleType: string;
  total: number;
  checkPostCount: number;
  cleared: number;
  suspected: number;
  totalCash: number;
  lastVisit: string;
  issuesSummary: string[];
}

interface IssueReportRow {
  key: string;
  inspection: Inspection;
  incident?: Incident;
  checkPostName: string;
  officerName: string;
  issueLabels: string[];
  findingLabel: string;
  findingVariant: BadgeVariant;
  description: string;
}

interface CashGoodsRow {
  inspection: Inspection;
  checkPostName: string;
  officerName: string;
}

interface TooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  payload?: { fullName?: string };
}

function ReportTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const heading = payload[0]?.payload?.fullName ?? label ?? '';
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 shadow-md text-xs space-y-1">
      <p className="font-semibold text-navy-900">{heading}</p>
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
    </div>
  );
}

const ISSUE_BAR_COLORS: Record<IncidentCategory, string> = {
  cash: '#dc2626',
  liquor: '#b91c1c',
  drugs: '#991b1b',
  weapons: '#7f1d1d',
  other: '#475569',
};

const SEIZURE_BADGE: Record<SeizureDisposition, BadgeVariant> = {
  reported: 'neutral',
  referred_for_examination: 'amber',
  detained: 'amber',
  seized: 'red',
  released: 'cleared',
  transferred: 'navy',
};

function getInspectionIssues(ins: Inspection, linkedIncidents: Incident[]): IncidentCategory[] {
  const set = new Set<IncidentCategory>(violationIssues(ins.issues));
  for (const inc of linkedIncidents) set.add(inc.category);
  return Array.from(set);
}

function usePrinting() {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}

export function ReportsPage() {
  const { t, categoryLabel, incidentStatusLabel, resultLabel, vehicleTypeLabel, dispositionLabel } =
    useI18n();

  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const users = useAppStore((s) => s.users);
  const seizureItems = useAppStore((s) => s.seizureItems);
  const journeys = useAppStore((s) => s.journeys);
  const journeyAlerts = useAppStore((s) => s.journeyAlerts);
  const travelTimeAnomalies = useAppStore((s) => s.travelTimeAnomalies);
  const weeklyRosters = useAppStore((s) => s.weeklyRosters);
  const rosterAssignments = useAppStore((s) => s.rosterAssignments);
  const currentUser = useAppStore((s) => s.currentUser);
  const auditLogs = useAppStore((s) => s.auditLogs);

  const [searchParams] = useSearchParams();
  const qpFrom = searchParams.get('from') ?? '';
  const qpTo = searchParams.get('to') ?? '';
  const qpPost = searchParams.get('checkPostId') ?? 'all';
  const qpCat = searchParams.get('category') ?? 'all';
  const validCat = (['all', 'cash', 'liquor', 'drugs', 'weapons', 'other'] as string[]).includes(qpCat)
    ? (qpCat as CategoryFilter)
    : 'all';

  const [activeTab, setActiveTab] = useState<ReportTab>('consolidated');
  const [datePreset, setDatePreset] = useState<DateRangePreset>(qpFrom || qpTo ? 'custom' : 'all');
  const [singleDay, setSingleDay] = useState('');
  const [fromDate, setFromDate] = useState(qpFrom);
  const [toDate, setToDate] = useState(qpTo);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>(validCat);
  const [checkPostFilter, setCheckPostFilter] = useState<string>(qpPost);
  const [stationFilter, setStationFilter] = useState<string>('all');
  const [talukFilter, setTalukFilter] = useState<string>('all');
  const [shiftFilter, setShiftFilter] = useState<string>('all');
  const workloadData = useWorkloadData();
  const reportContext = useReportContext();
  const shift = workloadData.shiftDefinitions.find((s) => s.id === shiftFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [cashOnlyPositive, setCashOnlyPositive] = useState(false);
  const [generatedAtIso, setGeneratedAtIso] = useState(() => new Date().toISOString());

  const scopedRosters = useMemo(() => {
    const scope = currentUser?.role === 'station_roster_manager' ? currentUser.stationScope ?? [] : null;
    return weeklyRosters.filter((r) => {
      if (scope && !scope.includes(r.policeStation)) return false;
      if (checkPostFilter !== 'all' && r.checkPostId !== checkPostFilter) return false;
      if (stationFilter !== 'all' && r.policeStation !== stationFilter) return false;
      return true;
    });
  }, [weeklyRosters, currentUser, checkPostFilter, stationFilter]);

  const printing = usePrinting();
  const chartSize = printing
    ? ({ width: 440, height: 240 } as const)
    : ({ width: '100%', height: '100%' } as const);

  const checkPostMap = useMemo(() => new Map(checkPosts.map((cp) => [cp.id, cp])), [checkPosts]);
  const userNameMap = useMemo(() => new Map(users.map((u) => [u.id, u.name])), [users]);
  const policeStations = useMemo(
    () => Array.from(new Set(checkPosts.map((cp) => cp.policeStation))).sort(),
    [checkPosts]
  );

  const incidentsByInspection = useMemo(() => {
    const map = new Map<string, Incident[]>();
    for (const inc of incidents) {
      const list = map.get(inc.inspectionId) ?? [];
      list.push(inc);
      map.set(inc.inspectionId, list);
    }
    return map;
  }, [incidents]);

  const effectiveFrom = singleDay || fromDate;
  const effectiveTo = singleDay || toDate;

  const allowedPostIds = useMemo(() => {
    return new Set(
      checkPosts
        .filter((cp) => {
          if (checkPostFilter !== 'all' && cp.id !== checkPostFilter) return false;
          if (stationFilter !== 'all' && cp.policeStation !== stationFilter) return false;
          if (talukFilter !== 'all' && cp.taluk !== talukFilter) return false;
          return true;
        })
        .map((cp) => cp.id)
    );
  }, [checkPosts, checkPostFilter, stationFilter, talukFilter]);

  const handlePresetChange = (preset: DateRangePreset) => {
    setSingleDay('');
    setDatePreset(preset);
    if (preset === 'custom') return;
    const range = presetToDateRange(preset);
    setFromDate(range.from);
    setToDate(range.to);
  };

  const resetFilters = () => {
    setDatePreset('all');
    setSingleDay('');
    setFromDate('');
    setToDate('');
    setCategoryFilter('all');
    setCheckPostFilter('all');
    setStationFilter('all');
    setTalukFilter('all');
    setShiftFilter('all');
    setSearchQuery('');
    setCashOnlyPositive(false);
    setGeneratedAtIso(new Date().toISOString());
  };

  // Filtered Inspections
  const filteredInspections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return inspections.filter((ins) => {
      if (!isWithinKolkataDateRange(ins.createdAt, effectiveFrom, effectiveTo)) return false;
      if (!allowedPostIds.has(ins.checkPostId)) return false;
      if (!inShift(istHour(ins.createdAt), shift)) return false;
      if (categoryFilter !== 'all') {
        const linked = incidentsByInspection.get(ins.id) ?? [];
        const issues = getInspectionIssues(ins, linked);
        if (!issues.includes(categoryFilter)) return false;
      }
      if (!q) return true;
      const cp = checkPostMap.get(ins.checkPostId);
      const offName = userNameMap.get(ins.officerId) ?? ins.officerId;
      return `${ins.refNo} ${ins.vehicleNo} ${ins.vehicleType} ${ins.driver.name} ${ins.goods} ${cp?.name ?? ins.checkPostId} ${cp?.policeStation ?? ''} ${offName} ${ins.remarks}`
        .toLowerCase()
        .includes(q);
    });
  }, [
    inspections,
    effectiveFrom,
    effectiveTo,
    allowedPostIds,
    categoryFilter,
    searchQuery,
    incidentsByInspection,
    checkPostMap,
    userNameMap,
    shift,
  ]);

  // Filtered Incidents (deduplicated strictly by incident.id)
  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      if (!isWithinKolkataDateRange(inc.createdAt, effectiveFrom, effectiveTo)) return false;
      if (!allowedPostIds.has(inc.checkPostId)) return false;
      if (!inShift(istHour(inc.createdAt), shift)) return false;
      if (categoryFilter !== 'all' && inc.category !== categoryFilter) return false;
      return true;
    });
  }, [incidents, effectiveFrom, effectiveTo, allowedPostIds, categoryFilter, shift]);

  // Filtered Seizure Items (strictly separate from reported inspection cash!)
  const filteredSeizures = useMemo(() => {
    return seizureItems.filter((sz) => {
      if (!isWithinKolkataDateRange(sz.recordedAt, effectiveFrom, effectiveTo)) return false;
      if (!allowedPostIds.has(sz.checkPostId)) return false;
      if (!inShift(istHour(sz.recordedAt), shift)) return false;
      if (categoryFilter !== 'all' && sz.itemCategory !== categoryFilter) return false;
      return true;
    });
  }, [seizureItems, effectiveFrom, effectiveTo, allowedPostIds, categoryFilter, shift]);

  // Filtered Audit Logs (supervisory actions)
  const filteredAuditLogs = useMemo(() => {
    return auditLogs
      .filter((a) => {
        if (!isWithinKolkataDateRange(a.time, effectiveFrom, effectiveTo)) return false;
        if (a.checkPostId && !allowedPostIds.has(a.checkPostId)) return false;
        return true;
      })
      .sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
  }, [auditLogs, effectiveFrom, effectiveTo, allowedPostIds]);

  // Journey discrepancy statistics
  const journeyStats = useMemo(() => {
    const scopedJourneys = journeys.filter((j) => {
      if (!isWithinKolkataDateRange(j.startedAt, effectiveFrom, effectiveTo)) return false;
      return (
        allowedPostIds.has(j.originCheckpostId) ||
        allowedPostIds.has(j.lastSeenCheckpostId)
      );
    });
    const scopedAlerts = journeyAlerts.filter((a) => {
      if (!isWithinKolkataDateRange(a.observedAt, effectiveFrom, effectiveTo)) return false;
      const cp = a.actualCheckpostId ?? a.expectedCheckpostId;
      return !cp || allowedPostIds.has(cp);
    });
    const scopedTtad = travelTimeAnomalies.filter((a) => {
      if (!isWithinKolkataDateRange(a.actualArrivalAt, effectiveFrom, effectiveTo)) return false;
      return allowedPostIds.has(a.actualCheckpostId) || allowedPostIds.has(a.originCheckpostId);
    });
    return {
      totalJourneys: scopedJourneys.length,
      routeDiscrepancies: scopedAlerts.filter((a) => a.alertType === 'ROUTE_DISCREPANCY').length,
      overdueAlerts: scopedAlerts.filter((a) => a.alertType === 'OVERDUE_ARRIVAL').length,
      earlyArrivals: scopedTtad.filter((a) => a.anomalyType === 'EARLY_ARRIVAL').length,
      lateArrivals: scopedTtad.filter((a) => a.anomalyType === 'LATE_ARRIVAL').length,
      openAlerts: scopedAlerts.filter((a) => a.status !== 'RESOLVED').length,
      resolvedAlerts: scopedAlerts.filter((a) => a.status === 'RESOLVED').length,
    };
  }, [journeys, journeyAlerts, travelTimeAnomalies, effectiveFrom, effectiveTo, allowedPostIds]);

  // Core consolidated summary — keeps reported, detained/referred, seized, and confirmed strictly distinct!
  const summary = useMemo(() => {
    let cleared = 0;
    let suspected = 0;
    let reportedCash = 0;
    let suspectedCash = 0;
    let uncheckedCashCount = 0;
    let checkedNoneCashCount = 0;
    const uniqueVehicles = new Set<string>();
    const issueTagMentionsByCat = new Map<IncidentCategory, number>();
    for (const c of INCIDENT_CATEGORIES) issueTagMentionsByCat.set(c.value, 0);

    for (const ins of filteredInspections) {
      if (ins.cashCheckStatus === 'not_checked' || ins.cashAmount === null) {
        uncheckedCashCount += 1;
      } else {
        const cash = Number(ins.cashAmount) || 0;
        if (cash === 0) checkedNoneCashCount += 1;
        reportedCash += cash;
        if (ins.result === 'suspected') suspectedCash += cash;
      }
      uniqueVehicles.add(normalizeVehicleNo(ins.vehicleNo));
      if (ins.result === 'suspected') {
        suspected += 1;
      } else {
        cleared += 1;
      }
      const linked = incidentsByInspection.get(ins.id) ?? [];
      for (const issue of getInspectionIssues(ins, linked)) {
        issueTagMentionsByCat.set(issue, (issueTagMentionsByCat.get(issue) ?? 0) + 1);
      }
    }

    const pendingIncidents = filteredIncidents.filter((i) => i.status !== 'closed').length;
    const closedIncidents = filteredIncidents.filter((i) => i.status === 'closed').length;
    const confirmedViolations = filteredIncidents.filter((i) => {
      if (i.status !== 'closed') return false;
      return parseIncidentReviewSummary(i).latestClosure?.disposition === 'confirmed_violation';
    }).length;
    const clearedOnReview = filteredIncidents.filter((i) => {
      if (i.status !== 'closed') return false;
      return parseIncidentReviewSummary(i).latestClosure?.disposition === 'cleared_on_review';
    }).length;

    let authorizedSeizedValue = 0;
    let authorizedSeizedCount = 0;
    let detainedOrReferredValue = 0;
    let releasedValue = 0;
    for (const sz of filteredSeizures) {
      const val = Number(sz.reportedAmountOrValue) || 0;
      if (sz.disposition === 'seized' && sz.authorizationStatus === 'authorized') {
        authorizedSeizedCount += 1;
        authorizedSeizedValue += val;
      } else if (sz.disposition === 'released' && sz.authorizationStatus === 'authorized') {
        releasedValue += val;
      } else if (sz.disposition === 'detained' || sz.disposition === 'referred_for_examination') {
        detainedOrReferredValue += val;
      }
    }

    const uniqueIncidentIds = new Set(filteredIncidents.map((i) => i.id));
    const totalTagMentions = Array.from(issueTagMentionsByCat.values()).reduce((a, b) => a + b, 0);

    return {
      total: filteredInspections.length,
      cleared,
      suspected,
      reportedCash,
      suspectedCash,
      uncheckedCashCount,
      checkedNoneCashCount,
      uniqueVehicles: uniqueVehicles.size,
      uniqueIncidents: uniqueIncidentIds.size,
      totalTagMentions,
      pendingIncidents,
      closedIncidents,
      confirmedViolations,
      clearedOnReview,
      authorizedSeizedCount,
      authorizedSeizedValue,
      detainedOrReferredValue,
      releasedValue,
      issueTagMentionsByCat,
    };
  }, [filteredInspections, filteredIncidents, filteredSeizures, incidentsByInspection]);

  // Vehicle category summary
  const vehicleCategoryRows = useMemo(() => {
    const map = new Map<string, { total: number; cleared: number; suspected: number; cash: number }>();
    for (const vt of VEHICLE_TYPES) map.set(vt, { total: 0, cleared: 0, suspected: 0, cash: 0 });
    for (const ins of filteredInspections) {
      const cur = map.get(ins.vehicleType) ?? { total: 0, cleared: 0, suspected: 0, cash: 0 };
      cur.total += 1;
      cur.cash += Number(ins.cashAmount) || 0;
      if (ins.result === 'suspected') cur.suspected += 1;
      else cur.cleared += 1;
      map.set(ins.vehicleType, cur);
    }
    return VEHICLE_TYPES.map((vt) => ({ vehicleType: vt, ...(map.get(vt)!) })).filter(
      (r) => r.total > 0
    );
  }, [filteredInspections]);

  // Checkpost-wise rows
  const checkPostRows = useMemo<CheckPostReportRow[]>(() => {
    return checkPosts
      .filter((cp) => allowedPostIds.has(cp.id))
      .map((post) => {
        const postIns = filteredInspections.filter((i) => i.checkPostId === post.id);
        let cleared = 0;
        let suspected = 0;
        let totalCash = 0;
        for (const ins of postIns) {
          totalCash += Number(ins.cashAmount) || 0;
          if (ins.result === 'suspected') suspected += 1;
          else cleared += 1;
        }
        const openIncidents = filteredIncidents.filter(
          (inc) => inc.checkPostId === post.id && inc.status !== 'closed'
        ).length;
        const seizedValue = filteredSeizures
          .filter(
            (s) =>
              s.checkPostId === post.id &&
              s.disposition === 'seized' &&
              s.authorizationStatus === 'authorized'
          )
          .reduce((sum, s) => sum + (Number(s.reportedAmountOrValue) || 0), 0);
        return { post, total: postIns.length, cleared, suspected, openIncidents, totalCash, seizedValue };
      });
  }, [checkPosts, allowedPostIds, filteredInspections, filteredIncidents, filteredSeizures]);

  // Police Station-wise rows
  const stationRows = useMemo<StationReportRow[]>(() => {
    const map = new Map<string, StationReportRow>();
    for (const cp of checkPosts.filter((p) => allowedPostIds.has(p.id))) {
      const existing = map.get(cp.policeStation) ?? {
        policeStation: cp.policeStation,
        postCount: 0,
        total: 0,
        cleared: 0,
        suspected: 0,
        openIncidents: 0,
        closedIncidents: 0,
        confirmedIncidents: 0,
        reportedCash: 0,
        seizedValue: 0,
      };
      existing.postCount += 1;
      for (const ins of filteredInspections.filter((i) => i.checkPostId === cp.id)) {
        existing.total += 1;
        existing.reportedCash += Number(ins.cashAmount) || 0;
        if (ins.result === 'suspected') existing.suspected += 1;
        else existing.cleared += 1;
      }
      for (const inc of filteredIncidents.filter((i) => i.checkPostId === cp.id)) {
        if (inc.status === 'closed') {
          existing.closedIncidents += 1;
          if (parseIncidentReviewSummary(inc).latestClosure?.disposition === 'confirmed_violation') {
            existing.confirmedIncidents += 1;
          }
        } else {
          existing.openIncidents += 1;
        }
      }
      for (const sz of filteredSeizures.filter(
        (s) =>
          s.checkPostId === cp.id &&
          s.disposition === 'seized' &&
          s.authorizationStatus === 'authorized'
      )) {
        existing.seizedValue += Number(sz.reportedAmountOrValue) || 0;
      }
      map.set(cp.policeStation, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [checkPosts, allowedPostIds, filteredInspections, filteredIncidents, filteredSeizures]);

  // Vehicle-wise rows
  const vehicleRows = useMemo<VehicleReportRow[]>(() => {
    const grouped = new Map<
      string,
      {
        displayNo: string;
        vehicleType: string;
        checkPosts: Set<string>;
        total: number;
        cleared: number;
        suspected: number;
        totalCash: number;
        lastVisit: string;
        issues: Set<string>;
      }
    >();

    for (const ins of filteredInspections) {
      const key = normalizeVehicleNo(ins.vehicleNo);
      const linked = incidentsByInspection.get(ins.id) ?? [];
      const current = grouped.get(key) ?? {
        displayNo: ins.vehicleNo.toUpperCase(),
        vehicleType: ins.vehicleType,
        checkPosts: new Set<string>(),
        total: 0,
        cleared: 0,
        suspected: 0,
        totalCash: 0,
        lastVisit: ins.createdAt,
        issues: new Set<string>(),
      };
      current.total += 1;
      current.checkPosts.add(ins.checkPostId);
      current.totalCash += Number(ins.cashAmount) || 0;
      if (ins.result === 'suspected') current.suspected += 1;
      else current.cleared += 1;
      if (new Date(ins.createdAt).getTime() > new Date(current.lastVisit).getTime()) {
        current.lastVisit = ins.createdAt;
        current.displayNo = ins.vehicleNo.toUpperCase();
        current.vehicleType = ins.vehicleType;
      }
      for (const issue of getInspectionIssues(ins, linked)) {
        current.issues.add(categoryLabel(issue));
      }
      grouped.set(key, current);
    }

    return Array.from(grouped.entries())
      .map(([normalizedNo, e]) => ({
        normalizedNo,
        displayNo: e.displayNo,
        vehicleType: e.vehicleType,
        total: e.total,
        checkPostCount: e.checkPosts.size,
        cleared: e.cleared,
        suspected: e.suspected,
        totalCash: e.totalCash,
        lastVisit: e.lastVisit,
        issuesSummary: Array.from(e.issues),
      }))
      .sort((a, b) => b.total - a.total || b.suspected - a.suspected);
  }, [filteredInspections, incidentsByInspection, categoryLabel]);

  // Suspected violations rows (full printable description — no truncation in print!)
  const issueRows = useMemo<IssueReportRow[]>(() => {
    return filteredInspections
      .filter((ins) => ins.result === 'suspected')
      .map((ins) => {
        const linked = incidentsByInspection.get(ins.id) ?? [];
        const inc = linked[0];
        const disp = inc?.status === 'closed' ? parseIncidentReviewSummary(inc).latestClosure?.disposition : undefined;
        const findingLabel =
          disp === 'confirmed_violation'
            ? t('incidents.finding.confirmed')
            : disp === 'cleared_on_review'
              ? t('incidents.finding.cleared')
              : t('incidents.finding.suspected');
        const findingVariant: BadgeVariant =
          disp === 'confirmed_violation' ? 'red' : disp === 'cleared_on_review' ? 'cleared' : 'suspected';
        return {
          key: ins.id,
          inspection: ins,
          incident: inc,
          checkPostName: checkPostMap.get(ins.checkPostId)?.name ?? ins.checkPostId,
          officerName: userNameMap.get(ins.officerId) ?? ins.officerId,
          issueLabels: getInspectionIssues(ins, linked).map((k) => categoryLabel(k)),
          findingLabel,
          findingVariant,
          description: ins.issueDescription ?? inc?.description ?? ins.remarks ?? '—',
        };
      })
      .sort((a, b) => new Date(b.inspection.createdAt).getTime() - new Date(a.inspection.createdAt).getTime());
  }, [filteredInspections, incidentsByInspection, checkPostMap, userNameMap, categoryLabel, t]);

  // Cash & goods rows
  const cashGoodsRows = useMemo<CashGoodsRow[]>(() => {
    return filteredInspections
      .filter((ins) => (cashOnlyPositive ? (Number(ins.cashAmount) || 0) > 0 : true))
      .map((ins) => ({
        inspection: ins,
        checkPostName: checkPostMap.get(ins.checkPostId)?.name ?? ins.checkPostId,
        officerName: userNameMap.get(ins.officerId) ?? ins.officerId,
      }))
      .sort((a, b) => (Number(b.inspection.cashAmount) || 0) - (Number(a.inspection.cashAmount) || 0));
  }, [filteredInspections, cashOnlyPositive, checkPostMap, userNameMap]);

  // Charts
  const checkPostChartData = useMemo(
    () =>
      checkPostRows.map((row) => ({
        label: shortPostLabel(row.post),
        fullName: row.post.name,
        [resultLabel('cleared')]: row.cleared,
        [resultLabel('suspected')]: row.suspected,
      })),
    [checkPostRows, resultLabel]
  );

  const issueCategoryChartData = useMemo(() => {
    // Primary unique incident count per category avoids double counting across multiple inspection tags.
    const counts = new Map<IncidentCategory, number>();
    for (const item of INCIDENT_CATEGORIES) counts.set(item.value, 0);
    for (const inc of filteredIncidents) {
      counts.set(inc.category, (counts.get(inc.category) ?? 0) + 1);
    }
    return INCIDENT_CATEGORIES.map((item) => ({
      key: item.value,
      label: categoryLabel(item.value),
      fullName: categoryLabel(item.value),
      Count: counts.get(item.value) ?? 0,
    }));
  }, [filteredIncidents, categoryLabel]);

  // CSV Exporters (UTF-8 BOM + formula-injection neutralization handled in downloadCsv)
  const exportConsolidatedCsv = () => {
    setGeneratedAtIso(new Date().toISOString());
    downloadCsv(
      'ecpms-consolidated-report.csv',
      ['Section', 'Metric / Category', 'Value', 'Notes'],
      [
        ['Metadata', 'Generated At', formatKolkataDateTime(new Date().toISOString()), isBackendMode() ? 'Backend' : 'Local sample data'],
        ['Metadata', 'Date Range', `${effectiveFrom || 'Any'} to ${effectiveTo || 'Any'}`, ''],
        ['Metadata', 'Police Station', stationFilter, ''],
        ['Metadata', 'Check Post', checkPostFilter, ''],
        ['Metadata', 'Taluk', talukFilter, ''],
        ['Metadata', 'Shift', shift?.name ?? 'all', ''],
        ['Inspections', 'Total Inspections', summary.total, ''],
        ['Inspections', 'Cleared', summary.cleared, ''],
        ['Inspections', 'Suspected Violations', summary.suspected, ''],
        ['Inspections', 'Unique Vehicles', summary.uniqueVehicles, ''],
        ['Incidents', 'Unique Incidents (deduplicated)', summary.uniqueIncidents, 'Avoids double counting multi-tag cases'],
        ['Incidents', 'Pending Incidents', summary.pendingIncidents, ''],
        ['Incidents', 'Closed Incidents', summary.closedIncidents, ''],
        ['Incidents', 'Confirmed Violations', summary.confirmedViolations, 'Authorized review only'],
        ['Incidents', 'Cleared on Review', summary.clearedOnReview, ''],
        ['Cash & Seizures', 'Declared / Reported Cash (INR)', summary.reportedCash, 'Checked inspections only; excludes unchecked cash'],
        ['Cash & Seizures', 'Cash Not Checked (Inspections)', summary.uncheckedCashCount, 'Excluded from INR sum (null, not 0)'],
        ['Cash & Seizures', 'Cash Checked — None Found (Inspections)', summary.checkedNoneCashCount, 'Explicitly verified zero'],
        ['Cash & Seizures', 'Cash in Suspected Cases (INR)', summary.suspectedCash, 'Not necessarily seized'],
        ['Cash & Seizures', 'Detained / Referred Value (INR)', summary.detainedOrReferredValue, 'Pending final decision'],
        ['Cash & Seizures', 'Authorized Seized Value (INR)', summary.authorizedSeizedValue, `${summary.authorizedSeizedCount} authorized item(s)`],
        ['Cash & Seizures', 'Authorized Released Value (INR)', summary.releasedValue, ''],
        ['Journeys', 'Journeys Started', journeyStats.totalJourneys, ''],
        ['Journeys', 'Route Discrepancies', journeyStats.routeDiscrepancies, ''],
        ['Journeys', 'Overdue Alerts', journeyStats.overdueAlerts, ''],
        ['Journeys', 'Early Arrivals (TTAD)', journeyStats.earlyArrivals, ''],
        ['Journeys', 'Late Arrivals (TTAD)', journeyStats.lateArrivals, ''],
        ...stationRows.map((s) => [
          'Police Station',
          s.policeStation,
          s.total,
          `Cleared: ${s.cleared}; Suspected: ${s.suspected}; Reported INR: ${s.reportedCash}; Seized INR: ${s.seizedValue}`,
        ]),
        ...vehicleCategoryRows.map((v) => [
          'Vehicle Category',
          v.vehicleType,
          v.total,
          `Cleared: ${v.cleared}; Suspected: ${v.suspected}; Reported INR: ${v.cash}`,
        ]),
      ]
    );
  };

  const exportCheckPostsCsv = () => {
    downloadCsv(
      'ecpms-checkpost-report.csv',
      ['Check Post', 'Police Station', 'Taluk', 'Category', 'Status', 'Total', 'Cleared', 'Suspected', 'Open Incidents', 'Reported Cash (INR)', 'Authorized Seized Value (INR)'],
      checkPostRows.map((r) => [r.post.name, r.post.policeStation, r.post.taluk ?? '', r.post.category, r.post.status, r.total, r.cleared, r.suspected, r.openIncidents, r.totalCash, r.seizedValue])
    );
  };

  const exportStationsCsv = () => {
    downloadCsv(
      'ecpms-police-station-report.csv',
      ['Police Station', 'Check Posts', 'Total Inspections', 'Cleared', 'Suspected', 'Open Incidents', 'Closed Incidents', 'Confirmed Violations', 'Reported Cash (INR)', 'Authorized Seized Value (INR)'],
      stationRows.map((s) => [s.policeStation, s.postCount, s.total, s.cleared, s.suspected, s.openIncidents, s.closedIncidents, s.confirmedIncidents, s.reportedCash, s.seizedValue])
    );
  };

  const exportVehiclesCsv = () => {
    downloadCsv(
      'ecpms-vehicle-report.csv',
      ['Vehicle Number', 'Normalized Plate', 'Vehicle Type', 'Visits', 'Check Posts', 'Cleared', 'Suspected', 'Issues', 'Reported Cash (INR)', 'Last Visit'],
      vehicleRows.map((r) => [r.displayNo, r.normalizedNo, r.vehicleType, r.total, r.checkPostCount, r.cleared, r.suspected, r.issuesSummary.join('; '), r.totalCash, r.lastVisit])
    );
  };

  const exportIssuesCsv = () => {
    downloadCsv(
      'ecpms-issues-and-suspected-report.csv',
      ['Inspection Ref', 'Date', 'Vehicle', 'Check Post', 'Officer', 'Outcome', 'Issues', 'Incident ID', 'Primary Category', 'Incident Status', 'Finding', 'Description'],
      issueRows.map((r) => [r.inspection.refNo, r.inspection.createdAt, r.inspection.vehicleNo, r.checkPostName, r.officerName, inspectionOutcome(r.inspection.result), r.issueLabels.join('; '), r.incident?.id ?? '', r.incident ? CATEGORY_LABELS[r.incident.category] : '', r.incident?.status ?? '', r.findingLabel, r.description])
    );
  };

  const exportCashGoodsCsv = () => {
    downloadCsv(
      'ecpms-cash-and-goods-report.csv',
      ['Inspection Ref', 'Date', 'Vehicle', 'Driver', 'Check Post', 'Officer', 'Outcome', 'Cash Status', 'Declared Cash (INR)', 'Cash Purpose', 'Goods Carried'],
      cashGoodsRows.map((r) => [r.inspection.refNo, r.inspection.createdAt, r.inspection.vehicleNo, r.inspection.driver.name, r.checkPostName, r.officerName, inspectionOutcome(r.inspection.result), r.inspection.cashCheckStatus ?? (r.inspection.cashAmount === null ? 'not_checked' : r.inspection.cashAmount > 0 ? 'cash_found' : 'checked_none'), r.inspection.cashAmount ?? '', r.inspection.cashPurpose ?? '', r.inspection.goods])
    );
  };

  const exportSeizuresCsv = () => {
    downloadCsv(
      'ecpms-seizures-custody-report.csv',
      ['Seizure ID', 'Incident ID', 'Check Post', 'Category', 'Description', 'Qty', 'Unit', 'Reported Value (INR)', 'Disposition', 'Authorization', 'Recorded By', 'Recorded At', 'Authorized By', 'Location', 'Receipt Ref', 'Final Disposition', 'Closure Notes'],
      filteredSeizures.map((s) => [s.id, s.incidentId, checkPostMap.get(s.checkPostId)?.name ?? s.checkPostId, s.itemCategory, s.description, s.quantity, s.unit, s.reportedAmountOrValue ?? '', s.disposition, s.authorizationStatus, userNameMap.get(s.recordedBy) ?? s.recordedBy, s.recordedAt, s.authorizedBy ? userNameMap.get(s.authorizedBy) ?? s.authorizedBy : '', s.custodyLocation ?? '', s.receiptRefNo ?? '', s.finalDisposition ?? '', s.closureNotes ?? ''])
    );
  };

  const exportAuditCsv = () => {
    downloadCsv(
      'ecpms-supervisory-audit-report.csv',
      ['Audit ID', 'Timestamp', 'Actor', 'Role', 'Entity Type', 'Entity ID', 'Action', 'Summary', 'Previous Value', 'New Value', 'Reason', 'Source'],
      filteredAuditLogs.map((a) => [a.id, a.time, userNameMap.get(a.actorId) ?? a.actorId, a.actorRole, a.entityType, a.entityId, a.action, a.summary, a.previousValue ?? '', a.newValue ?? '', a.reason ?? '', a.source])
    );
  };

  const exportRostersCsv = () => {
    downloadCsv(
      'ecpms-weekly-rosters-report.csv',
      ['Roster ID', 'Week Start', 'Week End', 'Police Station', 'Check Post', 'Status', 'Active Assignments', 'Superseded History', 'Published At', 'Exception Reason'],
      scopedRosters.map((r) => [
        r.id,
        r.weekStartDate,
        r.weekEndDate,
        r.policeStation,
        checkPostMap.get(r.checkPostId)?.name ?? r.checkPostId,
        r.status,
        rosterAssignments.filter((a) => a.rosterId === r.id && a.status !== 'superseded').length,
        rosterAssignments.filter((a) => a.rosterId === r.id && a.status === 'superseded').length,
        r.publishedAt ?? '',
        r.exceptionReason ?? '',
      ])
    );
  };

  // Excel and PDF use the same filtered records as the tables on screen.
  const buildExport = async () => {
    const { buildReportModel } = await import('../lib/export/reportData');
    const searching = searchQuery.trim() !== '';
    const shown = new Set(filteredInspections.map((i) => i.id));
    const inPeriod = (iso: string) => isWithinKolkataDateRange(iso, effectiveFrom, effectiveTo) && inShift(istHour(iso), shift);
    const workload = computeWorkload(
      workloadData,
      { from: effectiveFrom || '2000-01-01', to: effectiveTo || istDate(new Date()), shiftId: shiftFilter, station: stationFilter, taluk: talukFilter },
      new Date()
    ).filter((w) => allowedPostIds.has(w.post.id));
    const all = t('common.all');
    return buildReportModel(
      {
        fileBase: `ecp-report-${effectiveFrom || 'all'}-${effectiveTo || istDate(new Date())}`,
        title: t('ex.reportTitle'),
        from: effectiveFrom,
        to: effectiveTo,
        filters: [
          [t('common.policeStation'), stationFilter === 'all' ? all : stationFilter],
          [t('wl.taluk'), talukFilter === 'all' ? all : talukFilter],
          [t('common.checkPost'), checkPostFilter === 'all' ? all : checkPostMap.get(checkPostFilter)?.name ?? checkPostFilter],
          [t('wl.shift'), shift?.name ?? all],
          [t('common.category'), categoryFilter === 'all' ? all : categoryLabel(categoryFilter)],
          [t('common.search'), searchQuery.trim() || all],
        ],
      },
      {
        checkPosts: checkPosts.filter((cp) => allowedPostIds.has(cp.id)),
        inspections: filteredInspections,
        incidents: searching ? filteredIncidents.filter((i) => shown.has(i.inspectionId)) : filteredIncidents,
        seizures: searching ? filteredSeizures.filter((s) => shown.has(s.inspectionId)) : filteredSeizures,
        alerts: journeyAlerts.filter((a) => {
          const post = a.actualCheckpostId ?? a.expectedCheckpostId;
          return inPeriod(a.observedAt) && (!post || allowedPostIds.has(post));
        }),
        anomalies: travelTimeAnomalies.filter((a) => inPeriod(a.actualArrivalAt) && (allowedPostIds.has(a.actualCheckpostId) || allowedPostIds.has(a.originCheckpostId))),
        requests: workloadData.reinforcementRequests.filter((r) => inPeriod(r.requestedAt) && allowedPostIds.has(r.checkPostId)),
        workload,
      },
      reportContext
    );
  };

  const exportActiveTabCsv = () => {
    if (activeTab === 'consolidated') exportConsolidatedCsv();
    else if (activeTab === 'checkposts') exportCheckPostsCsv();
    else if (activeTab === 'stations') exportStationsCsv();
    else if (activeTab === 'vehicles') exportVehiclesCsv();
    else if (activeTab === 'issues') exportIssuesCsv();
    else if (activeTab === 'cash') exportCashGoodsCsv();
    else if (activeTab === 'seizures') exportSeizuresCsv();
    else if (activeTab === 'rosters') exportRostersCsv();
    else exportAuditCsv();
  };

  const resultBadge = (result: InspectionResult) => {
    const outcome = inspectionOutcome(result);
    return <Badge variant={outcome === 'suspected' ? 'suspected' : 'cleared'}>{resultLabel(outcome)}</Badge>;
  };

  // Columns
  const checkPostColumns: TableColumn<CheckPostReportRow>[] = [
    {
      key: 'post',
      header: t('common.checkPost'),
      render: (r) => (
        <div>
          <p className="font-semibold text-navy-900">{r.post.name}</p>
          <p className="text-xs text-slate-500">{r.post.policeStation} • {r.post.taluk ?? ''}</p>
        </div>
      ),
    },
    { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="font-semibold tabular-nums">{r.total}</span> },
    { key: 'cleared', header: resultLabel('cleared'), align: 'right', render: (r) => <Badge variant="cleared">{r.cleared}</Badge> },
    { key: 'suspected', header: resultLabel('suspected', true), align: 'right', render: (r) => r.suspected > 0 ? <Badge variant="suspected">{r.suspected}</Badge> : <span className="text-xs text-slate-400">0</span> },
    { key: 'openInc', header: 'Open Inc.', align: 'right', render: (r) => <span className="tabular-nums">{r.openIncidents}</span> },
    { key: 'reported', header: t('reports.kpi.reportedCash'), align: 'right', render: (r) => <span className="tabular-nums whitespace-nowrap">{formatCurrency(r.totalCash)}</span> },
    { key: 'seized', header: t('reports.kpi.seizedValue'), align: 'right', render: (r) => <span className="font-semibold text-red-800 tabular-nums whitespace-nowrap">{formatCurrency(r.seizedValue)}</span> },
  ];

  const stationColumns: TableColumn<StationReportRow>[] = [
    { key: 'station', header: t('common.policeStation'), render: (s) => <div><p className="font-semibold text-navy-900">{s.policeStation}</p><p className="text-[11px] text-slate-500">{s.postCount} post(s)</p></div> },
    { key: 'total', header: 'Inspections', align: 'right', render: (s) => <span className="font-semibold tabular-nums">{s.total}</span> },
    { key: 'cleared', header: resultLabel('cleared'), align: 'right', render: (s) => <Badge variant="cleared">{s.cleared}</Badge> },
    { key: 'suspected', header: resultLabel('suspected', true), align: 'right', render: (s) => <Badge variant={s.suspected > 0 ? 'suspected' : 'neutral'}>{s.suspected}</Badge> },
    { key: 'pending', header: t('reports.kpi.pendingIncidents'), align: 'right', render: (s) => <span className="tabular-nums">{s.openIncidents}</span> },
    { key: 'confirmed', header: t('reports.kpi.confirmedViolations'), align: 'right', render: (s) => <span className="font-semibold text-red-800 tabular-nums">{s.confirmedIncidents}</span> },
    { key: 'cash', header: t('reports.kpi.reportedCash'), align: 'right', render: (s) => <span className="tabular-nums whitespace-nowrap">{formatCurrency(s.reportedCash)}</span> },
    { key: 'seized', header: t('reports.kpi.seizedValue'), align: 'right', render: (s) => <span className="font-semibold text-red-800 tabular-nums whitespace-nowrap">{formatCurrency(s.seizedValue)}</span> },
  ];

  const vehicleColumns: TableColumn<VehicleReportRow>[] = [
    { key: 'vehicle', header: 'Vehicle', render: (r) => <div><PlateNumber value={r.displayNo} /><p className="text-xs text-slate-500">{vehicleTypeLabel(r.vehicleType as typeof VEHICLE_TYPES[number])}</p></div> },
    { key: 'total', header: 'Visits', align: 'right', render: (r) => <span className="font-semibold tabular-nums">{r.total}</span> },
    { key: 'posts', header: 'Posts', align: 'right', render: (r) => <span className="tabular-nums">{r.checkPostCount}</span> },
    { key: 'outcomes', header: 'Outcomes', render: (r) => <div className="flex flex-wrap gap-1"><Badge variant="cleared">{r.cleared}</Badge>{r.suspected > 0 && <Badge variant="suspected">{r.suspected}</Badge>}</div> },
    { key: 'issues', header: 'Issues', render: (r) => <span className="text-xs text-slate-800 print-full-text">{r.issuesSummary.join(', ') || '—'}</span> },
    { key: 'cash', header: t('reports.kpi.reportedCash'), align: 'right', render: (r) => <span className="tabular-nums whitespace-nowrap">{formatCurrency(r.totalCash)}</span> },
    { key: 'lastVisit', header: t('common.date'), render: (r) => <span className="text-xs text-slate-600 whitespace-nowrap">{formatDateTime(r.lastVisit)}</span> },
  ];

  const issueColumns: TableColumn<IssueReportRow>[] = [
    { key: 'ref', header: 'Ref / Vehicle', render: (r) => <div><PlateNumber value={r.inspection.vehicleNo} /><p className="text-[11px] font-mono text-slate-500">{r.inspection.refNo}</p></div> },
    { key: 'finding', header: 'Finding', render: (r) => <Badge variant={r.findingVariant}>{r.findingLabel}</Badge> },
    { key: 'issues', header: t('common.category'), render: (r) => <div className="flex flex-wrap gap-1">{r.issueLabels.map((lbl) => <Badge key={lbl} variant="red" dot={false}>{lbl}</Badge>)}</div> },
    { key: 'post', header: t('common.checkPost'), render: (r) => <span className="text-xs text-slate-800">{r.checkPostName}</span> },
    { key: 'description', header: 'Full Description', render: (r) => <p className="text-xs text-slate-800 max-w-[300px] whitespace-normal break-words print-full-text">{r.description}</p> },
    {
      key: 'incident',
      header: 'Incident',
      render: (r) =>
        r.incident ? (
          <Link to={`/incidents/${r.incident.id}`} className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700 hover:underline whitespace-nowrap print:no-underline">
            <Badge variant={r.incident.status === 'closed' ? 'closed' : r.incident.status === 'reported' ? 'reported' : 'amber'}>{incidentStatusLabel(r.incident.status)}</Badge>
            <ExternalLink className="h-3 w-3 print:hidden" aria-hidden="true" />
          </Link>
        ) : <span className="text-xs text-slate-500">—</span>,
    },
    { key: 'date', header: t('common.date'), render: (r) => <span className="text-xs text-slate-600 whitespace-nowrap">{formatDateTime(r.inspection.createdAt)}</span> },
  ];

  const cashColumns: TableColumn<CashGoodsRow>[] = [
    { key: 'ref', header: 'Ref / Vehicle', render: (r) => <div><PlateNumber value={r.inspection.vehicleNo} /><p className="text-[11px] font-mono text-slate-500">{r.inspection.refNo} • {r.inspection.driver.name}</p></div> },
    { key: 'post', header: t('common.checkPost'), render: (r) => <div><p className="text-xs font-medium text-slate-900">{r.checkPostName}</p><p className="text-[11px] text-slate-500">{r.officerName}</p></div> },
    { key: 'result', header: 'Outcome', render: (r) => resultBadge(r.inspection.result) },
    { key: 'cash', header: t('reports.kpi.reportedCash'), align: 'right', render: (r) => <span className="text-xs font-semibold text-navy-900 tabular-nums whitespace-nowrap">{r.inspection.cashCheckStatus === 'not_checked' || r.inspection.cashAmount === null ? t('quick.cash.not_checked') : formatCurrency(r.inspection.cashAmount)}</span> },
    {
      key: 'purpose',
      header: 'Purpose / Goods',
      render: (r) => (
        <div className="max-w-[300px] text-xs text-slate-700 space-y-0.5 whitespace-normal break-words print-full-text">
          {r.inspection.cashPurpose && <p className="font-medium text-slate-900">{r.inspection.cashPurpose}</p>}
          <p>{r.inspection.goods || '—'}</p>
        </div>
      ),
    },
    { key: 'date', header: t('common.date'), render: (r) => <span className="text-xs text-slate-600 whitespace-nowrap">{formatDateTime(r.inspection.createdAt)}</span> },
  ];

  const seizureColumns: TableColumn<SeizureItemRecord>[] = [
    {
      key: 'id',
      header: 'Item / Incident',
      render: (s) => (
        <div>
          <p className="font-mono text-xs font-bold text-navy-900">{s.id}</p>
          <Link to={`/incidents/${s.incidentId}`} className="font-mono text-[11px] text-navy-700 hover:underline print:no-underline">{s.incidentId}</Link>
        </div>
      ),
    },
    { key: 'cat', header: t('common.category'), render: (s) => <Badge variant="navy" dot={false}>{categoryLabel(s.itemCategory)}</Badge> },
    { key: 'desc', header: t('seizure.description'), render: (s) => <p className="text-xs text-slate-800 max-w-[300px] whitespace-normal break-words print-full-text">{s.description}</p> },
    { key: 'qty', header: t('seizure.quantity'), align: 'right', render: (s) => <span className="text-xs font-medium whitespace-nowrap">{s.quantity} {s.unit}</span> },
    { key: 'val', header: t('seizure.amountOrValue'), align: 'right', render: (s) => <span className="text-xs font-semibold tabular-nums whitespace-nowrap">{s.reportedAmountOrValue !== undefined ? formatCurrency(s.reportedAmountOrValue) : '—'}</span> },
    { key: 'disp', header: t('seizure.disposition'), render: (s) => <div className="space-y-1"><Badge variant={SEIZURE_BADGE[s.disposition]}>{dispositionLabel(s.disposition)}</Badge><p className="text-[10.5px] text-slate-500">{s.authorizationStatus}</p></div> },
    { key: 'auth', header: t('seizure.recordedBy'), render: (s) => <div className="text-[11px] text-slate-700"><p>{userNameMap.get(s.recordedBy) ?? s.recordedBy}</p>{s.authorizedBy && <p className="text-emerald-800 font-medium">Auth: {userNameMap.get(s.authorizedBy) ?? s.authorizedBy}</p>}</div> },
  ];

  const tabs: { id: ReportTab; label: string; count: number }[] = [
    { id: 'consolidated', label: t('reports.tab.consolidated'), count: summary.total },
    { id: 'checkposts', label: t('reports.tab.checkposts'), count: checkPostRows.length },
    { id: 'stations', label: t('reports.tab.stations'), count: stationRows.length },
    { id: 'vehicles', label: t('reports.tab.vehicles'), count: vehicleRows.length },
    { id: 'issues', label: t('reports.tab.issues'), count: issueRows.length },
    { id: 'cash', label: t('reports.tab.cash'), count: cashGoodsRows.length },
    { id: 'seizures', label: t('reports.tab.seizures'), count: filteredSeizures.length },
    { id: 'rosters', label: t('reports.tab.rosters'), count: scopedRosters.length },
    { id: 'audit', label: t('reports.tab.audit'), count: filteredAuditLogs.length },
  ];

  const hasFilters =
    singleDay !== '' ||
    fromDate !== '' ||
    toDate !== '' ||
    categoryFilter !== 'all' ||
    checkPostFilter !== 'all' ||
    stationFilter !== 'all' ||
    talukFilter !== 'all' ||
    shiftFilter !== 'all' ||
    searchQuery.trim() !== '' ||
    cashOnlyPositive;

  return (
    <div className="space-y-5 print:space-y-3">
      <style>{`
        @media print {
          @page { size: landscape; margin: 10mm; }
          aside, header, .no-print { display: none !important; }
          .lg\\:pl-60 { padding-left: 0 !important; }
          main { padding: 0 !important; }
          body { background: #ffffff !important; }
          .print-avoid-break, .report-charts > *, tr { break-inside: avoid; page-break-inside: avoid; }
          .overflow-x-auto { overflow: visible !important; }
        }
      `}</style>

      {/* Bilingual Printable Report Header */}
      <div className="hidden print:block border-b-2 border-navy-900 pb-3 mb-3">
        <h1 className="text-lg font-bold text-navy-900">{t('reports.printHeading')}</h1>
        <p className="text-xs text-slate-700 mt-0.5">
          {t('reports.printSub', { tab: tabs.find((tb) => tb.id === activeTab)?.label ?? activeTab })} •{' '}
          {isBackendMode() ? t('reports.dataProvenance.backend') : t('reports.dataProvenance.demo')} •{' '}
          {t('common.generatedAt')}: {formatKolkataDateTime(generatedAtIso)}
        </p>
        <p className="text-xs text-slate-600 mt-0.5">
          {t('reports.printMeta', {
            from: effectiveFrom || t('common.all'),
            to: effectiveTo || t('common.all'),
            station: stationFilter === 'all' ? t('common.all') : stationFilter,
            post: checkPostFilter === 'all' ? t('common.all') : checkPostMap.get(checkPostFilter)?.name ?? checkPostFilter,
            category: categoryFilter === 'all' ? t('common.all') : categoryLabel(categoryFilter),
          })}
        </p>
      </div>

      <div className="no-print">
        <PageHeader
          title={t('reports.title')}
          subtitle={t('reports.subtitle')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" leftIcon={<Download className="h-4 w-4" />} onClick={exportConsolidatedCsv}>
                {t('reports.exportConsolidatedCsv')}
              </Button>
              <Button variant="secondary" size="sm" leftIcon={<Download className="h-4 w-4" />} onClick={exportActiveTabCsv}>
                {t('reports.exportActiveCsv')}
              </Button>
              <ExportButtons build={buildExport} />
              <Button
                size="sm"
                leftIcon={<Printer className="h-4 w-4" />}
                onClick={() => {
                  setGeneratedAtIso(new Date().toISOString());
                  window.setTimeout(() => window.print(), 50);
                }}
              >
                {t('ex.print')}
              </Button>
            </div>
          }
        />
      </div>

      {/* Filters */}
      <Card
        title={t('reports.filtersTitle')}
        className="no-print"
        action={
          hasFilters ? (
            <Button variant="ghost" size="sm" leftIcon={<RotateCcw className="h-3.5 w-3.5" />} onClick={resetFilters}>
              {t('common.resetFilters')}
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <Input
              label={t('common.search')}
              placeholder="KA-14…, SHV…, driver, goods"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <Select
              label={t('common.policeStation')}
              value={stationFilter}
              onChange={(e) => setStationFilter(e.target.value)}
              options={[
                { value: 'all', label: t('reports.allStations') },
                ...policeStations.map((ps) => ({ value: ps, label: ps })),
              ]}
            />
            <Select
              label={t('common.checkPost')}
              value={checkPostFilter}
              onChange={(e) => setCheckPostFilter(e.target.value)}
              options={[
                { value: 'all', label: t('incidents.allPosts') },
                ...checkPosts.map((cp) => ({ value: cp.id, label: cp.name })),
              ]}
            />
            <Select
              label={t('wl.taluk')}
              value={talukFilter}
              onChange={(e) => setTalukFilter(e.target.value)}
              options={[{ value: 'all', label: t('wl.allTaluks') }, ...Array.from(new Set(checkPosts.flatMap((cp) => (cp.taluk ? [cp.taluk] : [])))).sort().map((v) => ({ value: v, label: v }))]}
            />
            <Select
              label={t('wl.shift')}
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              options={[{ value: 'all', label: t('wl.allShifts') }, ...workloadData.shiftDefinitions.map((s) => ({ value: s.id, label: s.name }))]}
            />
            <Select
              label={t('common.category')}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as CategoryFilter)}
              options={[
                { value: 'all', label: t('reports.allRecordsInclCleared') },
                ...INCIDENT_CATEGORIES.map((i) => ({ value: i.value, label: categoryLabel(i.value) })),
              ]}
            />
            <Input
              label={t('reports.reportDate')}
              type="date"
              value={singleDay}
              onChange={(e) => {
                setSingleDay(e.target.value);
                setDatePreset('custom');
              }}
            />
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3 pt-3 border-t border-slate-200">
            <div className="flex flex-wrap items-end gap-3">
              <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
                {([
                  { id: 'all', label: t('common.all') },
                  { id: 'today', label: t('common.today') },
                  { id: '7d', label: t('common.last7d') },
                  { id: '30d', label: t('common.last30d') },
                ] as const).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handlePresetChange(preset.id)}
                    className={`px-2.5 py-1.5 rounded-md font-medium cursor-pointer ${
                      datePreset === preset.id && !singleDay
                        ? 'bg-navy-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <Input
                label={t('common.fromDate')}
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setSingleDay('');
                  setDatePreset('custom');
                  setFromDate(e.target.value);
                }}
                wrapperClassName="w-40"
              />
              <Input
                label={t('common.toDate')}
                type="date"
                value={toDate}
                onChange={(e) => {
                  setSingleDay('');
                  setDatePreset('custom');
                  setToDate(e.target.value);
                }}
                wrapperClassName="w-40"
              />
              {activeTab === 'cash' && (
                <label className="inline-flex items-center gap-2 pb-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cashOnlyPositive}
                    onChange={(e) => setCashOnlyPositive(e.target.checked)}
                    className="h-4 w-4 accent-navy-800"
                  />
                  {t('reports.onlyPositiveCash')}
                </label>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              {t('common.generatedAt')}: {formatKolkataDateTime(generatedAtIso)}
            </p>
          </div>
        </div>
      </Card>

      {/* Distinct KPI strips separating reported vs seized vs confirmed */}
      <StatStrip
        label={t('reports.title')}
        className="print-avoid-break"
        items={[
          { label: t('reports.kpi.inspections'), value: summary.total, detail: `${summary.uniqueVehicles} vehicles (${summary.cleared} / ${summary.suspected})` },
          { label: t('reports.kpi.pendingIncidents'), value: summary.pendingIncidents, tone: summary.pendingIncidents > 0 ? 'amber' : 'green', detail: `${summary.closedIncidents} closed` },
          { label: t('reports.kpi.confirmedViolations'), value: summary.confirmedViolations, tone: summary.confirmedViolations > 0 ? 'red' : 'default', detail: `${summary.clearedOnReview} cleared` },
          { label: t('reports.kpi.reportedCash'), value: formatCompactINR(summary.reportedCash), detail: `${formatCompactINR(summary.suspectedCash)} suspected • ${summary.uncheckedCashCount} not checked` },
          { label: t('reports.kpi.seizedValue'), value: formatCompactINR(summary.authorizedSeizedValue), tone: summary.authorizedSeizedCount > 0 ? 'red' : 'default', detail: `${summary.authorizedSeizedCount} authorized item(s)` },
          { label: t('reports.kpi.journeyDiscrepancies'), value: journeyStats.routeDiscrepancies + journeyStats.overdueAlerts, tone: 'amber', detail: `${journeyStats.earlyArrivals} early / ${journeyStats.lateArrivals} late` },
        ]}
      />

      <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-700 print-avoid-break">
        {t('reports.distinctionNote')}{' '}
        {t('reports.noDoubleCountNote', {
          unique: summary.uniqueIncidents,
          mentions: summary.totalTagMentions,
        })}
      </p>

      {/* Report Tabs */}
      <div role="tablist" aria-label="Report views" className="report-tabs no-print flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-300">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`-mb-px inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-[3px] px-3 text-xs sm:text-sm font-semibold ${
                isActive ? 'border-navy-900 text-navy-900' : 'border-transparent text-slate-600 hover:text-navy-900'
              }`}
            >
              <span>{tab.label}</span>
              <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${isActive ? 'bg-navy-900 text-white' : 'bg-slate-200 text-slate-700'}`}>
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Consolidated Daily / District-Wide Report */}
      {activeTab === 'consolidated' && (
        <div className="space-y-4">
          <section className="report-charts grid grid-cols-1 gap-4 xl:grid-cols-2 print:grid-cols-2">
            <Card title={t('dashboard.charts.byPost')} subtitle={t('dashboard.charts.byPostSub')}>
              {summary.total === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">—</p>
              ) : (
                <div className="h-60 w-full min-w-0">
                  <ResponsiveContainer {...chartSize}>
                    <BarChart data={checkPostChartData} margin={{ top: 8, right: 8, left: -20, bottom: 20 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 10 }} angle={-25} textAnchor="end" height={52} interval={0} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip content={<ReportTooltip />} />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Bar dataKey={resultLabel('cleared')} stackId="r" fill="#059669" isAnimationActive={false} />
                      <Bar dataKey={resultLabel('suspected')} stackId="r" fill="#dc2626" isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
            <Card title={t('reports.section.violationCategories')} subtitle={`Unique incidents: ${summary.uniqueIncidents}`}>
              {issueCategoryChartData.every((d) => d.Count === 0) ? (
                <p className="py-10 text-center text-xs text-slate-500">—</p>
              ) : (
                <div className="h-60 w-full min-w-0">
                  <ResponsiveContainer {...chartSize}>
                    <BarChart data={issueCategoryChartData} margin={{ top: 8, right: 8, left: -20, bottom: 12 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={0} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                      <Tooltip content={<ReportTooltip />} />
                      <Bar dataKey="Count" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                        {issueCategoryChartData.map((entry) => (
                          <Cell key={entry.key} fill={ISSUE_BAR_COLORS[entry.key]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </section>

          <Card title={t('reports.section.stationSummary')} padding="none" className="print-avoid-break">
            <Table columns={stationColumns} data={stationRows} keyExtractor={(s) => s.policeStation} emptyMessage="—" />
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 print-avoid-break">
            <Card title={t('reports.section.vehicleCategories')} padding="none">
              <Table
                columns={[
                  { key: 'vt', header: t('history.vehicleType'), render: (v) => vehicleTypeLabel(v.vehicleType) },
                  { key: 'total', header: 'Total', align: 'right', render: (v) => v.total },
                  { key: 'cleared', header: resultLabel('cleared'), align: 'right', render: (v) => v.cleared },
                  { key: 'susp', header: resultLabel('suspected', true), align: 'right', render: (v) => v.suspected },
                  { key: 'cash', header: t('reports.kpi.reportedCash'), align: 'right', render: (v) => formatCurrency(v.cash) },
                ]}
                data={vehicleCategoryRows}
                keyExtractor={(v) => v.vehicleType}
                emptyMessage="—"
              />
            </Card>

            <Card title={t('reports.section.cashAndSeizures')}>
              <dl className="divide-y divide-slate-200 text-sm">
                <div className="flex justify-between py-2"><dt className="text-slate-600">{t('reports.kpi.reportedCash')}</dt><dd className="font-semibold text-navy-900">{formatCurrency(summary.reportedCash)}</dd></div>
                <div className="flex justify-between py-2"><dt className="text-slate-600">{t('reports.kpi.suspectedCash')}</dt><dd className="font-semibold text-amber-800">{formatCurrency(summary.suspectedCash)}</dd></div>
                <div className="flex justify-between py-2"><dt className="text-slate-600">{dispositionLabel('detained')} / {dispositionLabel('referred_for_examination')}</dt><dd className="font-semibold text-amber-900">{formatCurrency(summary.detainedOrReferredValue)}</dd></div>
                <div className="flex justify-between py-2"><dt className="text-slate-600">{t('reports.kpi.seizedValue')} ({summary.authorizedSeizedCount})</dt><dd className="font-bold text-red-800">{formatCurrency(summary.authorizedSeizedValue)}</dd></div>
                <div className="flex justify-between py-2"><dt className="text-slate-600">{dispositionLabel('released')}</dt><dd className="font-semibold text-emerald-800">{formatCurrency(summary.releasedValue)}</dd></div>
              </dl>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 print-avoid-break">
            <Card title={t('reports.section.journeyStats')}>
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="rounded border border-slate-200 p-2.5"><dt className="text-slate-500">Journeys</dt><dd className="text-lg font-bold text-navy-900">{journeyStats.totalJourneys}</dd></div>
                <div className="rounded border border-slate-200 p-2.5"><dt className="text-slate-500">Route disc.</dt><dd className="text-lg font-bold text-amber-800">{journeyStats.routeDiscrepancies}</dd></div>
                <div className="rounded border border-slate-200 p-2.5"><dt className="text-slate-500">Overdue</dt><dd className="text-lg font-bold text-red-800">{journeyStats.overdueAlerts}</dd></div>
                <div className="rounded border border-slate-200 p-2.5"><dt className="text-slate-500">Early arr.</dt><dd className="text-lg font-bold text-amber-800">{journeyStats.earlyArrivals}</dd></div>
                <div className="rounded border border-slate-200 p-2.5"><dt className="text-slate-500">Late arr.</dt><dd className="text-lg font-bold text-amber-800">{journeyStats.lateArrivals}</dd></div>
                <div className="rounded border border-slate-200 p-2.5"><dt className="text-slate-500">Open / Resolved</dt><dd className="text-lg font-bold text-navy-900">{journeyStats.openAlerts} / {journeyStats.resolvedAlerts}</dd></div>
              </dl>
            </Card>

            <Card title={t('reports.section.supervisoryActions')}>
              {filteredAuditLogs.length === 0 ? (
                <p className="text-xs text-slate-500">{t('audit.empty')}</p>
              ) : (
                <ul className="divide-y divide-slate-200 text-xs max-h-56 overflow-y-auto print:max-h-none">
                  {filteredAuditLogs.slice(0, printing ? 50 : 6).map((a) => (
                    <li key={a.id} className="py-2">
                      <p className="font-semibold text-navy-900 print-full-text">{a.summary}</p>
                      <p className="text-[11px] text-slate-500">{formatDateTime(a.time)} • {userNameMap.get(a.actorId) ?? a.actorId}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'checkposts' && (
        <Card title={t('reports.tab.checkposts')} padding="none" action={<Button variant="secondary" size="sm" className="no-print" onClick={exportCheckPostsCsv}>CSV</Button>}>
          <Table columns={checkPostColumns} data={checkPostRows} keyExtractor={(r) => r.post.id} emptyMessage="—" />
        </Card>
      )}

      {activeTab === 'stations' && (
        <Card title={t('reports.tab.stations')} padding="none" action={<Button variant="secondary" size="sm" className="no-print" onClick={exportStationsCsv}>CSV</Button>}>
          <Table columns={stationColumns} data={stationRows} keyExtractor={(s) => s.policeStation} emptyMessage="—" />
        </Card>
      )}

      {activeTab === 'vehicles' && (
        <Card title={t('reports.tab.vehicles')} padding="none" action={<Button variant="secondary" size="sm" className="no-print" onClick={exportVehiclesCsv}>CSV</Button>}>
          <Table columns={vehicleColumns} data={vehicleRows} keyExtractor={(r) => r.normalizedNo} emptyMessage="—" />
        </Card>
      )}

      {activeTab === 'issues' && (
        <Card title={t('reports.tab.issues')} padding="none" action={<Button variant="secondary" size="sm" className="no-print" onClick={exportIssuesCsv}>CSV</Button>}>
          <Table columns={issueColumns} data={issueRows} keyExtractor={(r) => r.key} emptyMessage="—" />
        </Card>
      )}

      {activeTab === 'cash' && (
        <Card title={t('reports.tab.cash')} subtitle={`${t('reports.kpi.reportedCash')}: ${formatCurrency(summary.reportedCash)} • ${t('reports.kpi.seizedValue')}: ${formatCurrency(summary.authorizedSeizedValue)}`} padding="none" action={<Button variant="secondary" size="sm" className="no-print" onClick={exportCashGoodsCsv}>CSV</Button>}>
          <Table columns={cashColumns} data={cashGoodsRows} keyExtractor={(r) => r.inspection.id} emptyMessage="—" />
        </Card>
      )}

      {activeTab === 'seizures' && (
        <Card title={t('reports.tab.seizures')} subtitle={t('seizure.disclaimer')} padding="none" action={<Button variant="secondary" size="sm" className="no-print" onClick={exportSeizuresCsv}>CSV</Button>}>
          <Table columns={seizureColumns} data={filteredSeizures} keyExtractor={(s) => s.id} emptyMessage={t('seizure.empty')} />
        </Card>
      )}

      {activeTab === 'rosters' && (
        <Card title={t('reports.tab.rosters')} subtitle="Historical and active weekly multi-department shift rosters." padding="none" action={<Button variant="secondary" size="sm" className="no-print" onClick={exportRostersCsv}>CSV</Button>}>
          <Table
            columns={[
              { key: 'week', header: 'Rotation Week', render: (r) => <span className="font-mono text-xs whitespace-nowrap">{r.weekStartDate} → {r.weekEndDate}</span> },
              { key: 'post', header: t('common.checkPost'), render: (r) => <div className="text-xs"><p className="font-semibold text-navy-900">{checkPostMap.get(r.checkPostId)?.name ?? r.checkPostId}</p><p className="text-[11px] text-slate-500">{r.policeStation}</p></div> },
              { key: 'status', header: t('common.status'), render: (r) => <Badge variant={r.status === 'active' ? 'cleared' : r.status === 'draft' ? 'amber' : r.status === 'published' ? 'navy' : 'neutral'}>{t(`roster.status.${r.status}`)}</Badge> },
              { key: 'assigned', header: 'Assigned', align: 'right', render: (r) => <span className="text-xs font-semibold tabular-nums">{rosterAssignments.filter((a) => a.rosterId === r.id && a.status !== 'superseded').length}</span> },
              { key: 'history', header: 'Superseded', align: 'right', render: (r) => <span className="text-xs tabular-nums text-slate-600">{rosterAssignments.filter((a) => a.rosterId === r.id && a.status === 'superseded').length}</span> },
              { key: 'pub', header: 'Published / Note', render: (r) => <div className="text-[11px] text-slate-600 max-w-[260px] print-full-text">{r.publishedAt ? formatDateTime(r.publishedAt) : 'Draft'}{r.exceptionReason ? ` • Exception: ${r.exceptionReason}` : ''}</div> },
            ]}
            data={scopedRosters}
            keyExtractor={(r) => r.id}
            emptyMessage="No weekly rosters found for the selected filters."
          />
        </Card>
      )}

      {activeTab === 'audit' && (
        <Card title={t('audit.title')} subtitle={t('audit.sub')} padding="none" action={<Button variant="secondary" size="sm" className="no-print" onClick={exportAuditCsv}>CSV</Button>}>
          <Table
            columns={[
              { key: 'time', header: t('common.date'), render: (a) => <span className="text-xs whitespace-nowrap">{formatDateTime(a.time)}</span> },
              { key: 'actor', header: t('common.officer'), render: (a) => <span className="text-xs">{userNameMap.get(a.actorId) ?? a.actorId}</span> },
              { key: 'action', header: 'Action', render: (a) => <span className="font-mono text-[11px] font-semibold text-navy-900">{a.action}</span> },
              { key: 'summary', header: 'Summary', render: (a) => <p className="text-xs text-slate-800 whitespace-normal break-words print-full-text">{a.summary}</p> },
              { key: 'reason', header: 'Reason / Note', render: (a) => <p className="text-xs text-slate-600 whitespace-normal break-words print-full-text">{a.reason ?? '—'}</p> },
              { key: 'src', header: 'Source', render: (a) => <Badge variant={a.source === 'server_authoritative' ? 'cleared' : 'neutral'} dot={false}>{a.source === 'server_authoritative' ? 'Server' : 'Local'}</Badge> },
            ]}
            data={filteredAuditLogs}
            keyExtractor={(a) => a.id}
            emptyMessage={t('audit.empty')}
          />
        </Card>
      )}

      <p className="text-xs text-slate-500">
        {t('reports.footerDisclaimer')} ({t('reports.section.sourceRecords', { count: filteredInspections.length })})
      </p>
    </div>
  );
}
