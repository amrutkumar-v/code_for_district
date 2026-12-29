import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  ExternalLink,
  Printer,
  RotateCcw,
} from 'lucide-react';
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
  Select,
  Table,
  type TableColumn,
} from '../components/ui';
import {
  CATEGORY_LABELS,
  INCIDENT_STATUS_META,
  INSPECTION_RESULT_META,
  ISSUE_LABELS,
  downloadCsv,
  formatCompactINR,
  formatCurrency,
  formatDateTime,
  isWithinDateRange,
  presetToDateRange,
  shortPostLabel,
  type DateRangePreset,
} from '../components/command/commandUtils';
import { normalizeVehicleNo, useAppStore } from '../store';
import { isBackendMode } from '../config/env';
import {
  INSPECTION_ISSUE_TYPES,
  type CheckPost,
  type Incident,
  type Inspection,
  type InspectionIssueType,
  type InspectionResult,
} from '../types';

type ReportTab = 'checkposts' | 'vehicles' | 'issues' | 'cash';
type CategoryFilter = 'all' | InspectionIssueType;

interface CheckPostReportRow {
  post: CheckPost;
  total: number;
  cleared: number;
  documentIssue: number;
  suspected: number;
  openIncidents: number;
  totalCash: number;
}

interface VehicleReportRow {
  normalizedNo: string;
  displayNo: string;
  vehicleType: string;
  total: number;
  checkPostCount: number;
  cleared: number;
  documentIssue: number;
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

const ISSUE_BAR_COLORS: Record<InspectionIssueType, string> = {
  document_issue: '#d97706',
  cash: '#dc2626',
  liquor: '#b91c1c',
  drugs: '#991b1b',
  weapons: '#7f1d1d',
  other: '#475569',
};

function getInspectionIssues(
  ins: Inspection,
  linkedIncidents: Incident[]
): InspectionIssueType[] {
  const set = new Set<InspectionIssueType>();
  for (const issue of ins.issues ?? []) set.add(issue);
  for (const inc of linkedIncidents) set.add(inc.category);
  if (ins.result === 'document_issue') set.add('document_issue');
  return Array.from(set);
}

export function ReportsPage() {
  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const users = useAppStore((s) => s.users);

  const [activeTab, setActiveTab] = useState<ReportTab>('checkposts');
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('all');
  const [checkPostFilter, setCheckPostFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [cashOnlyPositive, setCashOnlyPositive] = useState(false);

  const checkPostMap = useMemo(() => {
    const map = new Map<string, CheckPost>();
    for (const cp of checkPosts) map.set(cp.id, cp);
    return map;
  }, [checkPosts]);

  const userNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users) map.set(u.id, u.name);
    return map;
  }, [users]);

  const incidentsByInspection = useMemo(() => {
    const map = new Map<string, Incident[]>();
    for (const inc of incidents) {
      const list = map.get(inc.inspectionId) ?? [];
      list.push(inc);
      map.set(inc.inspectionId, list);
    }
    return map;
  }, [incidents]);

  const handlePresetChange = (preset: DateRangePreset) => {
    setDatePreset(preset);
    if (preset === 'custom') return;
    const range = presetToDateRange(preset);
    setFromDate(range.from);
    setToDate(range.to);
  };

  const resetFilters = () => {
    setDatePreset('all');
    setFromDate('');
    setToDate('');
    setCategoryFilter('all');
    setCheckPostFilter('all');
    setSearchQuery('');
    setCashOnlyPositive(false);
  };

  const filteredInspections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return inspections.filter((ins) => {
      if (!isWithinDateRange(ins.createdAt, fromDate, toDate)) return false;
      if (checkPostFilter !== 'all' && ins.checkPostId !== checkPostFilter) {
        return false;
      }
      if (categoryFilter !== 'all') {
        const linked = incidentsByInspection.get(ins.id) ?? [];
        const issues = getInspectionIssues(ins, linked);
        if (!issues.includes(categoryFilter)) return false;
      }
      if (!q) return true;
      const cpName = checkPostMap.get(ins.checkPostId)?.name ?? ins.checkPostId;
      const offName = userNameMap.get(ins.officerId) ?? ins.officerId;
      return `${ins.refNo} ${ins.vehicleNo} ${ins.vehicleType} ${ins.driver.name} ${ins.goods} ${cpName} ${offName} ${ins.remarks}`
        .toLowerCase()
        .includes(q);
    });
  }, [
    inspections,
    fromDate,
    toDate,
    checkPostFilter,
    categoryFilter,
    searchQuery,
    incidentsByInspection,
    checkPostMap,
    userNameMap,
  ]);

  // Summary metrics across filtered inspections
  const summary = useMemo(() => {
    let cleared = 0;
    let documentIssue = 0;
    let suspected = 0;
    let totalCash = 0;
    let suspectedCash = 0;
    let docIssueCash = 0;
    const uniqueVehicles = new Set<string>();

    for (const ins of filteredInspections) {
      const cash = Number(ins.cashAmount) || 0;
      totalCash += cash;
      uniqueVehicles.add(normalizeVehicleNo(ins.vehicleNo));
      if (ins.result === 'document_issue') {
        documentIssue += 1;
        docIssueCash += cash;
      } else if (ins.result === 'suspected') {
        suspected += 1;
        suspectedCash += cash;
      } else {
        cleared += 1;
      }
    }

    const filteredInspectionIds = new Set(filteredInspections.map((i) => i.id));
    const linkedIncidentsCount = incidents.filter((inc) =>
      filteredInspectionIds.has(inc.inspectionId)
    ).length;

    return {
      total: filteredInspections.length,
      cleared,
      documentIssue,
      suspected,
      totalCash,
      docIssueCash,
      suspectedCash,
      uniqueVehicles: uniqueVehicles.size,
      linkedIncidentsCount,
    };
  }, [filteredInspections, incidents]);

  // 1. Checkpost-wise report
  const checkPostRows = useMemo<CheckPostReportRow[]>(() => {
    const relevantPosts =
      checkPostFilter === 'all'
        ? checkPosts
        : checkPosts.filter((cp) => cp.id === checkPostFilter);

    return relevantPosts.map((post) => {
      const postIns = filteredInspections.filter((i) => i.checkPostId === post.id);
      let cleared = 0;
      let documentIssue = 0;
      let suspected = 0;
      let totalCash = 0;
      const insIds = new Set<string>();
      for (const ins of postIns) {
        insIds.add(ins.id);
        totalCash += Number(ins.cashAmount) || 0;
        if (ins.result === 'document_issue') documentIssue += 1;
        else if (ins.result === 'suspected') suspected += 1;
        else cleared += 1;
      }
      const openIncidents = incidents.filter(
        (inc) => insIds.has(inc.inspectionId) && inc.status !== 'closed'
      ).length;
      return {
        post,
        total: postIns.length,
        cleared,
        documentIssue,
        suspected,
        openIncidents,
        totalCash,
      };
    });
  }, [checkPosts, checkPostFilter, filteredInspections, incidents]);

  // 2. Vehicle-wise report (grouped by normalized registration number)
  const vehicleRows = useMemo<VehicleReportRow[]>(() => {
    const grouped = new Map<
      string,
      {
        displayNo: string;
        vehicleType: string;
        checkPosts: Set<string>;
        total: number;
        cleared: number;
        documentIssue: number;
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
        documentIssue: 0,
        suspected: 0,
        totalCash: 0,
        lastVisit: ins.createdAt,
        issues: new Set<string>(),
      };

      current.total += 1;
      current.checkPosts.add(ins.checkPostId);
      current.totalCash += Number(ins.cashAmount) || 0;
      if (ins.result === 'document_issue') current.documentIssue += 1;
      else if (ins.result === 'suspected') current.suspected += 1;
      else current.cleared += 1;

      if (new Date(ins.createdAt).getTime() > new Date(current.lastVisit).getTime()) {
        current.lastVisit = ins.createdAt;
        current.displayNo = ins.vehicleNo.toUpperCase();
        current.vehicleType = ins.vehicleType;
      }

      for (const issue of getInspectionIssues(ins, linked)) {
        current.issues.add(ISSUE_LABELS[issue] ?? issue);
      }

      grouped.set(key, current);
    }

    return Array.from(grouped.entries())
      .map(([normalizedNo, entry]) => ({
        normalizedNo,
        displayNo: entry.displayNo,
        vehicleType: entry.vehicleType,
        total: entry.total,
        checkPostCount: entry.checkPosts.size,
        cleared: entry.cleared,
        documentIssue: entry.documentIssue,
        suspected: entry.suspected,
        totalCash: entry.totalCash,
        lastVisit: entry.lastVisit,
        issuesSummary: Array.from(entry.issues),
      }))
      .sort((a, b) => b.total - a.total || b.suspected - a.suspected);
  }, [filteredInspections, incidentsByInspection]);

  // 3. Document issue & suspected violation report
  const issueRows = useMemo<IssueReportRow[]>(() => {
    return filteredInspections
      .filter((ins) => ins.result === 'document_issue' || ins.result === 'suspected')
      .map((ins) => {
        const linked = incidentsByInspection.get(ins.id) ?? [];
        const issueKeys = getInspectionIssues(ins, linked);
        return {
          key: ins.id,
          inspection: ins,
          incident: linked[0],
          checkPostName: checkPostMap.get(ins.checkPostId)?.name ?? ins.checkPostId,
          officerName: userNameMap.get(ins.officerId) ?? ins.officerId,
          issueLabels: issueKeys.map((k) => ISSUE_LABELS[k] ?? k),
          description:
            ins.issueDescription ??
            linked[0]?.description ??
            ins.remarks ??
            '—',
        };
      })
      .sort(
        (a, b) =>
          new Date(b.inspection.createdAt).getTime() -
          new Date(a.inspection.createdAt).getTime()
      );
  }, [filteredInspections, incidentsByInspection, checkPostMap, userNameMap]);

  // 4. Cash & goods records
  const cashGoodsRows = useMemo<CashGoodsRow[]>(() => {
    return filteredInspections
      .filter((ins) =>
        cashOnlyPositive ? (Number(ins.cashAmount) || 0) > 0 : true
      )
      .map((ins) => ({
        inspection: ins,
        checkPostName: checkPostMap.get(ins.checkPostId)?.name ?? ins.checkPostId,
        officerName: userNameMap.get(ins.officerId) ?? ins.officerId,
      }))
      .sort((a, b) => (Number(b.inspection.cashAmount) || 0) - (Number(a.inspection.cashAmount) || 0));
  }, [filteredInspections, cashOnlyPositive, checkPostMap, userNameMap]);

  // Chart data
  const checkPostChartData = useMemo(
    () =>
      checkPostRows.map((row) => ({
        label: shortPostLabel(row.post),
        fullName: row.post.name,
        Cleared: row.cleared,
        'Document issue': row.documentIssue,
        'Suspected violation': row.suspected,
      })),
    [checkPostRows]
  );

  const issueCategoryChartData = useMemo(() => {
    const counts = new Map<InspectionIssueType, number>();
    for (const item of INSPECTION_ISSUE_TYPES) counts.set(item.value, 0);

    for (const ins of filteredInspections) {
      const linked = incidentsByInspection.get(ins.id) ?? [];
      for (const issue of getInspectionIssues(ins, linked)) {
        counts.set(issue, (counts.get(issue) ?? 0) + 1);
      }
    }

    return INSPECTION_ISSUE_TYPES.map((item) => ({
      key: item.value,
      label: item.label,
      fullName: item.label,
      Count: counts.get(item.value) ?? 0,
    }));
  }, [filteredInspections, incidentsByInspection]);

  // CSV Exporters
  const exportCheckPostsCsv = () => {
    downloadCsv(
      'ecpms-checkpost-report.csv',
      [
        'Check Post',
        'Police Station',
        'Category',
        'Status',
        'Total Inspections',
        'Cleared',
        'Document Issue',
        'Suspected Violation',
        'Open Incidents',
        'Cash Recorded (INR)',
      ],
      checkPostRows.map((r) => [
        r.post.name,
        r.post.policeStation,
        r.post.category,
        r.post.status,
        r.total,
        r.cleared,
        r.documentIssue,
        r.suspected,
        r.openIncidents,
        r.totalCash,
      ])
    );
  };

  const exportVehiclesCsv = () => {
    downloadCsv(
      'ecpms-vehicle-report.csv',
      [
        'Vehicle Number',
        'Normalized Plate',
        'Vehicle Type',
        'Inspections',
        'Check Posts Visited',
        'Cleared',
        'Document Issue',
        'Suspected Violation',
        'Past Issues',
        'Cash Recorded (INR)',
        'Last Visit',
      ],
      vehicleRows.map((r) => [
        r.displayNo,
        r.normalizedNo,
        r.vehicleType,
        r.total,
        r.checkPostCount,
        r.cleared,
        r.documentIssue,
        r.suspected,
        r.issuesSummary.join('; '),
        r.totalCash,
        r.lastVisit,
      ])
    );
  };

  const exportIssuesCsv = () => {
    downloadCsv(
      'ecpms-issues-and-suspected-report.csv',
      [
        'Inspection Ref',
        'Date',
        'Vehicle Number',
        'Check Post',
        'Officer',
        'Result',
        'Selected Issues',
        'Incident ID',
        'Incident Category',
        'Incident Status',
        'Description',
      ],
      issueRows.map((r) => [
        r.inspection.refNo,
        r.inspection.createdAt,
        r.inspection.vehicleNo,
        r.checkPostName,
        r.officerName,
        r.inspection.result,
        r.issueLabels.join('; '),
        r.incident?.id ?? '',
        r.incident ? CATEGORY_LABELS[r.incident.category] : '',
        r.incident?.status ?? '',
        r.description,
      ])
    );
  };

  const exportCashGoodsCsv = () => {
    downloadCsv(
      'ecpms-cash-and-goods-report.csv',
      [
        'Inspection Ref',
        'Date',
        'Vehicle Number',
        'Driver',
        'Check Post',
        'Officer',
        'Result',
        'Cash Amount (INR)',
        'Cash Purpose',
        'Goods Carried',
      ],
      cashGoodsRows.map((r) => [
        r.inspection.refNo,
        r.inspection.createdAt,
        r.inspection.vehicleNo,
        r.inspection.driver.name,
        r.checkPostName,
        r.officerName,
        r.inspection.result,
        r.inspection.cashAmount,
        r.inspection.cashPurpose ?? '',
        r.inspection.goods,
      ])
    );
  };

  const exportActiveTabCsv = () => {
    if (activeTab === 'checkposts') exportCheckPostsCsv();
    else if (activeTab === 'vehicles') exportVehiclesCsv();
    else if (activeTab === 'issues') exportIssuesCsv();
    else exportCashGoodsCsv();
  };

  const resultBadge = (result: InspectionResult) => {
    const meta = INSPECTION_RESULT_META[result];
    return <Badge variant={meta.variant}>{meta.label}</Badge>;
  };

  const checkPostColumns: TableColumn<CheckPostReportRow>[] = [
    {
      key: 'post',
      header: 'Check Post',
      render: (r) => (
        <div>
          <p className="font-semibold text-navy-900">{r.post.name}</p>
          <p className="text-xs text-slate-500">
            {r.post.policeStation} • {r.post.category}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <Badge variant={r.post.status === 'active' ? 'active' : 'inactive'}>
          {r.post.status === 'active' ? 'Active' : 'Inactive'}
        </Badge>
      ),
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: (r) => <span className="font-semibold tabular-nums">{r.total}</span>,
    },
    {
      key: 'cleared',
      header: 'Cleared',
      align: 'right',
      render: (r) => <Badge variant="cleared">{r.cleared}</Badge>,
    },
    {
      key: 'documentIssue',
      header: 'Doc Issue',
      align: 'right',
      render: (r) =>
        r.documentIssue > 0 ? (
          <Badge variant="amber">{r.documentIssue}</Badge>
        ) : (
          <span className="text-xs text-slate-400 tabular-nums">0</span>
        ),
    },
    {
      key: 'suspected',
      header: 'Suspected',
      align: 'right',
      render: (r) =>
        r.suspected > 0 ? (
          <Badge variant="suspected">{r.suspected}</Badge>
        ) : (
          <span className="text-xs text-slate-400 tabular-nums">0</span>
        ),
    },
    {
      key: 'openIncidents',
      header: 'Open Inc.',
      align: 'right',
      render: (r) => <span className="tabular-nums">{r.openIncidents}</span>,
    },
    {
      key: 'cash',
      header: 'Cash Recorded',
      align: 'right',
      render: (r) => (
        <span className="font-medium tabular-nums whitespace-nowrap">
          {formatCurrency(r.totalCash)}
        </span>
      ),
    },
  ];

  const vehicleColumns: TableColumn<VehicleReportRow>[] = [
    {
      key: 'vehicle',
      header: 'Vehicle',
      render: (r) => (
        <div>
          <p className="font-mono font-semibold text-navy-900">{r.displayNo}</p>
          <p className="text-xs text-slate-500">{r.vehicleType}</p>
        </div>
      ),
    },
    {
      key: 'total',
      header: 'Visits',
      align: 'right',
      render: (r) => <span className="font-semibold tabular-nums">{r.total}</span>,
    },
    {
      key: 'posts',
      header: 'Check Posts',
      align: 'right',
      render: (r) => <span className="tabular-nums">{r.checkPostCount}</span>,
    },
    {
      key: 'outcomes',
      header: 'Outcomes (Cleared / Doc / Susp.)',
      render: (r) => (
        <div className="flex flex-wrap gap-1">
          <Badge variant="cleared">{r.cleared} cleared</Badge>
          {r.documentIssue > 0 && <Badge variant="amber">{r.documentIssue} doc</Badge>}
          {r.suspected > 0 && <Badge variant="suspected">{r.suspected} susp.</Badge>}
        </div>
      ),
    },
    {
      key: 'issues',
      header: 'Issues Recorded',
      render: (r) =>
        r.issuesSummary.length > 0 ? (
          <span className="text-xs text-slate-800">{r.issuesSummary.join(', ')}</span>
        ) : (
          <span className="text-xs text-slate-400">None</span>
        ),
    },
    {
      key: 'cash',
      header: 'Cash',
      align: 'right',
      render: (r) => (
        <span className="tabular-nums whitespace-nowrap">
          {formatCurrency(r.totalCash)}
        </span>
      ),
    },
    {
      key: 'lastVisit',
      header: 'Last Visit',
      render: (r) => (
        <span className="text-xs text-slate-600 whitespace-nowrap">
          {formatDateTime(r.lastVisit)}
        </span>
      ),
    },
  ];

  const issueColumns: TableColumn<IssueReportRow>[] = [
    {
      key: 'ref',
      header: 'Ref / Vehicle',
      render: (r) => (
        <div>
          <p className="font-mono font-semibold text-navy-900">
            {r.inspection.vehicleNo}
          </p>
          <p className="text-[11px] font-mono text-slate-500">
            {r.inspection.refNo}
          </p>
        </div>
      ),
    },
    {
      key: 'result',
      header: 'Outcome',
      render: (r) => resultBadge(r.inspection.result),
    },
    {
      key: 'issues',
      header: 'Issues',
      render: (r) => (
        <div className="flex flex-wrap gap-1">
          {r.issueLabels.length > 0 ? (
            r.issueLabels.map((lbl) => (
              <Badge
                key={lbl}
                variant={lbl === 'Document issue' ? 'amber' : 'red'}
                dot={false}
              >
                {lbl}
              </Badge>
            ))
          ) : (
            <span className="text-xs text-slate-400">—</span>
          )}
        </div>
      ),
    },
    {
      key: 'post',
      header: 'Check Post',
      render: (r) => <span className="text-xs text-slate-800">{r.checkPostName}</span>,
    },
    {
      key: 'description',
      header: 'Summary',
      render: (r) => (
        <p className="text-xs text-slate-700 max-w-[240px] line-clamp-2">
          {r.description}
        </p>
      ),
    },
    {
      key: 'incident',
      header: 'Linked Incident',
      render: (r) =>
        r.incident ? (
          <Link
            to={`/incidents/${r.incident.id}`}
            className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700 hover:underline whitespace-nowrap print:no-underline"
          >
            <Badge variant={INCIDENT_STATUS_META[r.incident.status].variant}>
              {INCIDENT_STATUS_META[r.incident.status].label}
            </Badge>
            <ExternalLink className="h-3 w-3 print:hidden" aria-hidden="true" />
          </Link>
        ) : (
          <span className="text-xs text-slate-500">None (doc issue only)</span>
        ),
    },
    {
      key: 'date',
      header: 'Date',
      render: (r) => (
        <span className="text-xs text-slate-600 whitespace-nowrap">
          {formatDateTime(r.inspection.createdAt)}
        </span>
      ),
    },
  ];

  const cashColumns: TableColumn<CashGoodsRow>[] = [
    {
      key: 'ref',
      header: 'Ref / Vehicle',
      className: 'px-3 py-2.5',
      headerClassName: 'px-3',
      render: (r) => (
        <div>
          <p className="font-mono text-xs font-semibold text-navy-900">
            {r.inspection.vehicleNo}
          </p>
          <p className="text-[11px] font-mono text-slate-500">
            {r.inspection.refNo} • {r.inspection.driver.name}
          </p>
        </div>
      ),
    },
    {
      key: 'post',
      header: 'Check Post',
      className: 'px-3 py-2.5',
      headerClassName: 'px-3',
      render: (r) => (
        <div className="max-w-[160px]">
          <p className="text-xs font-medium text-slate-900 truncate">{r.checkPostName}</p>
          <p className="text-[11px] text-slate-500 truncate">{r.officerName}</p>
        </div>
      ),
    },
    {
      key: 'result',
      header: 'Outcome',
      className: 'px-3 py-2.5',
      headerClassName: 'px-3',
      render: (r) => resultBadge(r.inspection.result),
    },
    {
      key: 'cash',
      header: 'Cash',
      align: 'right',
      className: 'px-3 py-2.5',
      headerClassName: 'px-3',
      render: (r) => (
        <span className="text-xs font-semibold text-navy-900 tabular-nums whitespace-nowrap">
          {formatCurrency(r.inspection.cashAmount)}
        </span>
      ),
    },
    {
      key: 'cashPurpose',
      header: 'Purpose / Goods',
      className: 'px-3 py-2.5',
      headerClassName: 'px-3',
      render: (r) => (
        <div className="max-w-[200px] text-xs text-slate-700 space-y-0.5">
          {r.inspection.cashPurpose && (
            <p className="line-clamp-1 font-medium text-slate-800">
              {r.inspection.cashPurpose}
            </p>
          )}
          <p className="line-clamp-1 text-slate-600">
            {r.inspection.goods || '—'}
          </p>
        </div>
      ),
    },
    {
      key: 'date',
      header: 'Date',
      className: 'px-3 py-2.5',
      headerClassName: 'px-3',
      render: (r) => (
        <span className="text-xs text-slate-600 whitespace-nowrap">
          {formatDateTime(r.inspection.createdAt)}
        </span>
      ),
    },
  ];

  const tabs: { id: ReportTab; label: string; count: number }[] = [
    { id: 'checkposts', label: 'Checkpost-wise', count: checkPostRows.length },
    { id: 'vehicles', label: 'Vehicle-wise', count: vehicleRows.length },
    { id: 'issues', label: 'Document & Suspected', count: issueRows.length },
    { id: 'cash', label: 'Cash & Goods', count: cashGoodsRows.length },
  ];

  const hasFilters =
    fromDate !== '' ||
    toDate !== '' ||
    categoryFilter !== 'all' ||
    checkPostFilter !== 'all' ||
    searchQuery.trim() !== '' ||
    cashOnlyPositive;

  return (
    <div className="space-y-6">
      {/* Scoped print styling so PDF exports omit navigation chrome without modifying global CSS */}
      <style>{`
        @media print {
          @page { size: landscape; margin: 12mm; }
          aside, header, .no-print { display: none !important; }
          .lg\\:pl-64 { padding-left: 0 !important; }
          main { padding: 0 !important; }
          body { background: #ffffff !important; }
          .print-avoid-break { break-inside: avoid; page-break-inside: avoid; }
        }
      `}</style>

      <div className="hidden print:block border-b-2 border-navy-900 pb-3 mb-4">
        <h1 className="text-xl font-bold text-navy-900">
          Election Check Post Management System — Shivamogga District Police
        </h1>
        <p className="text-xs text-slate-600 mt-0.5">
          Command Centre Report ({tabs.find((t) => t.id === activeTab)?.label}) • {isBackendMode() ? 'Backend data' : 'Fictional demo data'} • Printed{' '}
          {formatDateTime(new Date().toISOString())}
        </p>
        <p className="text-xs text-slate-600 mt-0.5">
          Date range: {fromDate || 'Any'} to {toDate || 'Any'} • Category:{' '}
          {categoryFilter === 'all' ? 'All' : ISSUE_LABELS[categoryFilter]} • Check post:{' '}
          {checkPostFilter === 'all'
            ? 'All check posts'
            : checkPostMap.get(checkPostFilter)?.name ?? checkPostFilter}
        </p>
      </div>

      <div className="no-print">
        <PageHeader
          title="Reports & Export"
          subtitle="Checkpost-wise, vehicle-wise, document issue, suspected violation, and cash/goods reports with CSV and print-friendly PDF export."
          badge={
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="navy">Monitoring</Badge>
              <Badge variant="amber">Simulated Data</Badge>
            </div>
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Download className="h-4 w-4" />}
                onClick={exportActiveTabCsv}
              >
                Export active CSV
              </Button>
              <Button
                size="sm"
                leftIcon={<Printer className="h-4 w-4" />}
                onClick={() => window.print()}
              >
                Print / Save PDF
              </Button>
            </div>
          }
        />
      </div>

      {/* Filters */}
      <Card
        title="Report Filters"
        subtitle="Applies to summary metrics, charts, active tables, CSV exports, and printed PDF reports"
        className="no-print"
        action={
          hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={resetFilters}
            >
              Reset filters
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Input
              label="Search"
              placeholder="Vehicle, ref, driver, goods…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <Select
              label="Issue / Category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as CategoryFilter)}
              options={[
                { value: 'all', label: 'All records (incl. cleared)' },
                ...INSPECTION_ISSUE_TYPES.map((i) => ({
                  value: i.value,
                  label: i.label,
                })),
              ]}
            />
            <Select
              label="Check Post"
              value={checkPostFilter}
              onChange={(e) => setCheckPostFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All check posts' },
                ...checkPosts.map((cp) => ({ value: cp.id, label: cp.name })),
              ]}
            />
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-800 tracking-wide uppercase">
                Quick Range
              </span>
              <div className="inline-flex w-full rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'today', label: 'Today' },
                    { id: '7d', label: '7d' },
                    { id: '30d', label: '30d' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handlePresetChange(preset.id)}
                    className={[
                      'flex-1 px-2 py-1.5 rounded-md font-medium transition-colors cursor-pointer',
                      datePreset === preset.id
                        ? 'bg-navy-900 text-white'
                        : 'text-slate-600 hover:text-navy-900 hover:bg-slate-100',
                    ].join(' ')}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3 pt-3 border-t border-slate-200">
            <div className="flex flex-wrap items-end gap-3">
              <Input
                label="From Date"
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setDatePreset('custom');
                  setFromDate(e.target.value);
                }}
                wrapperClassName="w-40"
              />
              <Input
                label="To Date"
                type="date"
                value={toDate}
                onChange={(e) => {
                  setDatePreset('custom');
                  setToDate(e.target.value);
                }}
                wrapperClassName="w-40"
              />
              {activeTab === 'cash' && (
                <label className="inline-flex items-center gap-2 pb-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={cashOnlyPositive}
                    onChange={(e) => setCashOnlyPositive(e.target.checked)}
                    className="h-4 w-4 accent-navy-800 rounded"
                  />
                  Only records with cash &gt; ₹0
                </label>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={exportCheckPostsCsv}
                className="text-xs font-semibold text-navy-700 hover:text-navy-900 underline underline-offset-2 cursor-pointer"
              >
                Checkposts CSV
              </button>
              <button
                type="button"
                onClick={exportVehiclesCsv}
                className="text-xs font-semibold text-navy-700 hover:text-navy-900 underline underline-offset-2 cursor-pointer"
              >
                Vehicles CSV
              </button>
              <button
                type="button"
                onClick={exportIssuesCsv}
                className="text-xs font-semibold text-navy-700 hover:text-navy-900 underline underline-offset-2 cursor-pointer"
              >
                Issues CSV
              </button>
              <button
                type="button"
                onClick={exportCashGoodsCsv}
                className="text-xs font-semibold text-navy-700 hover:text-navy-900 underline underline-offset-2 cursor-pointer"
              >
                Cash/Goods CSV
              </button>
            </div>
          </div>
        </div>
      </Card>

      {/* Summary KPI Strip */}
      <section
        aria-label="Report summary metrics"
        className="grid grid-cols-2 lg:grid-cols-5 gap-3 print-avoid-break"
      >
        <Card padding="sm">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Total Inspections
          </p>
          <p className="mt-1 text-2xl font-bold text-navy-900 tabular-nums">
            {summary.total}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {summary.uniqueVehicles} unique vehicles
          </p>
        </Card>
        <Card padding="sm">
          <Badge variant="cleared">Cleared</Badge>
          <p className="mt-1.5 text-2xl font-bold text-emerald-800 tabular-nums">
            {summary.cleared}
          </p>
        </Card>
        <Card padding="sm">
          <Badge variant="amber">Document issue</Badge>
          <p className="mt-1.5 text-2xl font-bold text-amber-800 tabular-nums">
            {summary.documentIssue}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            No incident created
          </p>
        </Card>
        <Card padding="sm">
          <Badge variant="suspected">Suspected violation</Badge>
          <p className="mt-1.5 text-2xl font-bold text-red-800 tabular-nums">
            {summary.suspected}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {summary.linkedIncidentsCount} linked incident(s)
          </p>
        </Card>
        <Card padding="sm" className="col-span-2 lg:col-span-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Cash Recorded
          </p>
          <p className="mt-1 text-2xl font-bold text-navy-900 tabular-nums">
            {formatCompactINR(summary.totalCash)}
          </p>
          <p className="text-[11px] text-red-700 mt-0.5">
            {formatCompactINR(summary.suspectedCash)} suspected
          </p>
        </Card>
      </section>

      {/* Summary Charts */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-5 print-avoid-break">
        <Card
          className="min-w-0"
          title="Outcomes by Check Post"
          subtitle="Cleared (green), Document issue (amber), and Suspected violation (red)"
        >
          {summary.total === 0 ? (
            <p className="py-12 text-center text-sm text-slate-500">
              No inspections match the selected filters.
            </p>
          ) : (
            <div className="h-64 w-full min-w-0 overflow-x-auto">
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
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#334155' }} />
                    <Tooltip content={<ReportTooltip />} />
                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
                    <Bar dataKey="Cleared" stackId="r" fill="#059669" isAnimationActive={false} />
                    <Bar dataKey="Document issue" stackId="r" fill="#d97706" isAnimationActive={false} />
                    <Bar dataKey="Suspected violation" stackId="r" fill="#dc2626" isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </Card>

        <Card
          className="min-w-0"
          title="Issues & Categories Breakdown"
          subtitle="Recorded across document issues, selected inspection issues, and linked incidents"
        >
          {issueCategoryChartData.every((d) => d.Count === 0) ? (
            <p className="py-12 text-center text-sm text-slate-500">
              No document issues or suspected violations match the selected filters.
            </p>
          ) : (
            <div className="h-64 w-full min-w-0 overflow-x-auto">
              <div className="h-full min-w-[300px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={issueCategoryChartData}
                    margin={{ top: 8, right: 12, left: -20, bottom: 12 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 10, fill: '#334155' }}
                      interval={0}
                      angle={-20}
                      textAnchor="end"
                      height={48}
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#334155' }} />
                    <Tooltip content={<ReportTooltip />} />
                    <Bar dataKey="Count" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                      {issueCategoryChartData.map((entry) => (
                        <Cell
                          key={entry.key}
                          fill={ISSUE_BAR_COLORS[entry.key]}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </Card>
      </section>

      {/* Report Tabs */}
      <div
        role="tablist"
        aria-label="Report views"
        className="no-print flex flex-wrap gap-2 border-b border-slate-200 pb-3"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={[
                'inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors cursor-pointer',
                isActive
                  ? 'border-navy-900 bg-navy-900 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
              ].join(' ')}
            >
              <span>{tab.label}</span>
              <span
                className={[
                  'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
                  isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700',
                ].join(' ')}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Active Report Table */}
      {activeTab === 'checkposts' && (
        <Card
          title="Checkpost-wise Inspection Report"
          subtitle="Separated cleared, document issue, and suspected violation counts per check post"
          padding="none"
          action={
            <Button
              variant="secondary"
              size="sm"
              className="no-print"
              leftIcon={<Download className="h-3.5 w-3.5" />}
              onClick={exportCheckPostsCsv}
            >
              CSV
            </Button>
          }
        >
          <Table
            columns={checkPostColumns}
            data={checkPostRows}
            keyExtractor={(r) => r.post.id}
            emptyMessage="No check post rows match your filters."
          />
        </Card>
      )}

      {activeTab === 'vehicles' && (
        <Card
          title="Vehicle-wise Inspection Report"
          subtitle="Grouped by normalized registration number (ignoring spaces, hyphens, and letter case)"
          padding="none"
          action={
            <Button
              variant="secondary"
              size="sm"
              className="no-print"
              leftIcon={<Download className="h-3.5 w-3.5" />}
              onClick={exportVehiclesCsv}
            >
              CSV
            </Button>
          }
        >
          <Table
            columns={vehicleColumns}
            data={vehicleRows}
            keyExtractor={(r) => r.normalizedNo}
            emptyMessage="No vehicle records match your filters."
          />
        </Card>
      )}

      {activeTab === 'issues' && (
        <Card
          title="Document Issue & Suspected Violation Report"
          subtitle="Document-only issues do not create incidents; suspected violations link to authorized-review incidents"
          padding="none"
          action={
            <Button
              variant="secondary"
              size="sm"
              className="no-print"
              leftIcon={<Download className="h-3.5 w-3.5" />}
              onClick={exportIssuesCsv}
            >
              CSV
            </Button>
          }
        >
          <Table
            columns={issueColumns}
            data={issueRows}
            keyExtractor={(r) => r.key}
            emptyMessage="No document issues or suspected violations match your filters."
          />
        </Card>
      )}

      {activeTab === 'cash' && (
        <Card
          title="Cash & Goods Records"
          subtitle={`Total cash in filtered set: ${formatCurrency(summary.totalCash)} (${formatCurrency(summary.docIssueCash)} doc issue • ${formatCurrency(summary.suspectedCash)} suspected)`}
          padding="none"
          action={
            <Button
              variant="secondary"
              size="sm"
              className="no-print"
              leftIcon={<Download className="h-3.5 w-3.5" />}
              onClick={exportCashGoodsCsv}
            >
              CSV
            </Button>
          }
        >
          <Table
            columns={cashColumns}
            data={cashGoodsRows}
            keyExtractor={(r) => r.inspection.id}
            emptyMessage="No cash or goods records match your filters."
          />
        </Card>
      )}

      <p className="text-xs text-slate-500">
        In DEMO mode, all records are fictional. Document issues and suspected violations remain distinct from confirmed legal violations unless confirmed by an authorized officer.
      </p>
    </div>
  );
}
