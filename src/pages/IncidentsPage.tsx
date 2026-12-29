import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  RotateCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
  Table,
  type TableColumn, PlateNumber, StatStrip } from '../components/ui';
import {
  CATEGORY_LABELS,
  INCIDENT_STATUS_META,
  formatDateTime,
  isWithinDateRange,
  parseIncidentReviewSummary,
  presetToDateRange,
  type DateRangePreset,
} from '../components/command/commandUtils';
import { useI18n } from '../i18n';
import { useAppStore } from '../store';
import {
  INCIDENT_CATEGORIES,
  INCIDENT_STATUSES,
  type Incident,
  type IncidentCategory,
  type IncidentStatus,
} from '../types';

type SortKey =
  | 'createdAt'
  | 'status'
  | 'category'
  | 'checkPost'
  | 'vehicle'
  | 'assignee';

type SortDirection = 'asc' | 'desc';

interface IncidentRow {
  incident: Incident;
  checkPostName: string;
  vehicleNo: string;
  refNo: string;
  assigneeName: string;
  seizureCount: number;
  findingBadge: { label: string; variant: 'suspected' | 'red' | 'cleared' };
}

export function IncidentsPage() {
  const navigate = useNavigate();
  const { t, categoryLabel, incidentStatusLabel } = useI18n();

  const incidents = useAppStore((s) => s.incidents);
  const inspections = useAppStore((s) => s.inspections);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const users = useAppStore((s) => s.users);
  const seizureItems = useAppStore((s) => s.seizureItems);

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | IncidentCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | IncidentStatus>('all');
  const [checkPostFilter, setCheckPostFilter] = useState<string>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('createdAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const checkPostMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cp of checkPosts) map.set(cp.id, cp.name);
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

  const statusCounts = useMemo(() => {
    const counts: Record<IncidentStatus, number> = {
      reported: 0,
      acknowledged: 0,
      investigating: 0,
      closed: 0,
    };
    for (const inc of incidents) {
      counts[inc.status] += 1;
    }
    return counts;
  }, [incidents]);

  const handlePresetChange = (preset: DateRangePreset) => {
    setDatePreset(preset);
    if (preset === 'custom') return;
    const range = presetToDateRange(preset);
    setFromDate(range.from);
    setToDate(range.to);
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'createdAt' ? 'desc' : 'asc');
    }
  };

  const rows = useMemo<IncidentRow[]>(() => {
    const q = searchQuery.trim().toLowerCase();

    const mapped: IncidentRow[] = incidents.map((incident) => {
      const linkedIns = inspectionMap.get(incident.inspectionId);
      const summary =
        incident.status === 'closed' ? parseIncidentReviewSummary(incident) : null;
      const disposition = summary?.latestClosure?.disposition;
      const findingBadge: IncidentRow['findingBadge'] =
        disposition === 'confirmed_violation'
          ? { label: t('incidents.finding.confirmed'), variant: 'red' }
          : disposition === 'cleared_on_review'
            ? { label: t('incidents.finding.cleared'), variant: 'cleared' }
            : { label: t('incidents.finding.suspected'), variant: 'suspected' };
      const seizureCount = seizureItems.filter((s) => s.incidentId === incident.id).length;
      return {
        incident,
        checkPostName: checkPostMap.get(incident.checkPostId) ?? incident.checkPostId,
        vehicleNo: linkedIns?.vehicleNo ?? '—',
        refNo: linkedIns?.refNo ?? incident.inspectionId,
        assigneeName: incident.assignedTo
          ? userNameMap.get(incident.assignedTo) ?? incident.assignedTo
          : t('common.unassigned'),
        seizureCount,
        findingBadge,
      };
    });

    const filtered = mapped.filter((row) => {
      const { incident } = row;
      if (categoryFilter !== 'all' && incident.category !== categoryFilter) {
        return false;
      }
      if (statusFilter !== 'all' && incident.status !== statusFilter) {
        return false;
      }
      if (checkPostFilter !== 'all' && incident.checkPostId !== checkPostFilter) {
        return false;
      }
      if (assigneeFilter === 'unassigned' && incident.assignedTo) {
        return false;
      }
      if (
        assigneeFilter !== 'all' &&
        assigneeFilter !== 'unassigned' &&
        incident.assignedTo !== assigneeFilter
      ) {
        return false;
      }
      if (!isWithinDateRange(incident.createdAt, fromDate, toDate)) {
        return false;
      }
      if (!q) return true;

      const haystack = [
        incident.id,
        row.refNo,
        row.vehicleNo,
        row.checkPostName,
        row.assigneeName,
        CATEGORY_LABELS[incident.category],
        INCIDENT_STATUS_META[incident.status].label,
        incident.description,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    const multiplier = sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      switch (sortKey) {
        case 'createdAt':
          return (
            (new Date(a.incident.createdAt).getTime() -
              new Date(b.incident.createdAt).getTime()) *
            multiplier
          );
        case 'status':
          return (
            (INCIDENT_STATUS_META[a.incident.status].order -
              INCIDENT_STATUS_META[b.incident.status].order) *
            multiplier
          );
        case 'category':
          return (
            CATEGORY_LABELS[a.incident.category].localeCompare(
              CATEGORY_LABELS[b.incident.category]
            ) * multiplier
          );
        case 'checkPost':
          return a.checkPostName.localeCompare(b.checkPostName) * multiplier;
        case 'vehicle':
          return a.vehicleNo.localeCompare(b.vehicleNo) * multiplier;
        case 'assignee':
          return a.assigneeName.localeCompare(b.assigneeName) * multiplier;
      }
    });

    return filtered;
  }, [
    incidents,
    inspectionMap,
    checkPostMap,
    userNameMap,
    seizureItems,
    searchQuery,
    categoryFilter,
    statusFilter,
    checkPostFilter,
    assigneeFilter,
    fromDate,
    toDate,
    sortKey,
    sortDir,
    t,
  ]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    categoryFilter !== 'all' ||
    statusFilter !== 'all' ||
    checkPostFilter !== 'all' ||
    assigneeFilter !== 'all' ||
    fromDate !== '' ||
    toDate !== '';

  const resetFilters = () => {
    setSearchQuery('');
    setCategoryFilter('all');
    setStatusFilter('all');
    setCheckPostFilter('all');
    setAssigneeFilter('all');
    setDatePreset('all');
    setFromDate('');
    setToDate('');
  };

  const SortIcon = ({ col }: { col: SortKey }) => {
    if (sortKey !== col) {
      return <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5 text-navy-800" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5 text-navy-800" aria-hidden="true" />
    );
  };

  const columns: TableColumn<IncidentRow>[] = [
    {
      key: 'id',
      header: 'Vehicle / Ref',
      className: '!px-3 !py-2.5',
      headerClassName: '!px-3',
      render: (row) => (
        <div className="min-w-[115px]">
          <PlateNumber value={row.vehicleNo} />
          <p className="mt-1 font-mono text-[11px] text-slate-500">
            {row.incident.id} • {row.refNo}
          </p>
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Finding / Category',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: (row) => (
        <div className="space-y-1">
          <Badge variant={row.findingBadge.variant}>{row.findingBadge.label}</Badge>
          <div className="flex flex-wrap gap-1">
            <Badge variant="navy" dot={false}>
              {categoryLabel(row.incident.category)}
            </Badge>
            {row.seizureCount > 0 && (
              <Badge variant="amber" dot={false}>
                {t('incidents.seizuresCount', { count: row.seizureCount })}
              </Badge>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'description',
      header: 'Summary',
      className: '!px-2.5 !py-2.5 hidden 2xl:table-cell',
      headerClassName: '!px-2.5 hidden 2xl:table-cell',
      render: (row) => (
        <p className="text-xs text-slate-700 max-w-[220px] line-clamp-2">
          {row.incident.description}
        </p>
      ),
    },
    {
      key: 'checkPost',
      header: 'Check Post',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: (row) => (
        <span className="text-xs text-slate-800 font-medium line-clamp-2 max-w-[155px]">
          {row.checkPostName}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: (row) => {
        const meta = INCIDENT_STATUS_META[row.incident.status];
        return <Badge variant={meta.variant}>{incidentStatusLabel(row.incident.status)}</Badge>;
      },
    },
    {
      key: 'assignee',
      header: 'Officer',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: (row) => (
        <span
          className={
            row.incident.assignedTo
              ? 'text-xs font-medium text-slate-800 whitespace-nowrap'
              : 'text-xs text-slate-400 italic whitespace-nowrap'
          }
        >
          {row.assigneeName}
        </span>
      ),
    },
    {
      key: 'createdAt',
      header: 'Reported',
      className: '!px-2.5 !py-2.5',
      headerClassName: '!px-2.5',
      render: (row) => {
        const dt = formatDateTime(row.incident.createdAt);
        const [datePart, timePart] = dt.split(', ');
        return (
          <div className="text-xs text-slate-600 whitespace-nowrap leading-tight">
            <p>{datePart}</p>
            {timePart && <p className="text-[11px] text-slate-400">{timePart}</p>}
          </div>
        );
      },
    },
    {
      key: 'action',
      header: 'Action',
      align: 'right',
      className: '!px-3 !py-2.5',
      headerClassName: '!px-3',
      render: (row) => (
        <Link
          to={`/incidents/${row.incident.id}`}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex items-center gap-1 text-xs font-semibold text-navy-700 hover:text-navy-900 whitespace-nowrap"
        >
          Review
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ),
    },
  ];

  const statusStages: {
    status: IncidentStatus;
    label: string;
    description: string;
    tone: 'red' | 'amber' | 'default';
  }[] = [
    { status: 'reported', label: incidentStatusLabel('reported'), description: t('incidents.stage.reportedDesc'), tone: 'red' },
    { status: 'acknowledged', label: incidentStatusLabel('acknowledged'), description: t('incidents.stage.acknowledgedDesc'), tone: 'amber' },
    { status: 'investigating', label: incidentStatusLabel('investigating'), description: t('incidents.stage.investigatingDesc'), tone: 'amber' },
    { status: 'closed', label: incidentStatusLabel('closed'), description: t('incidents.stage.closedDesc'), tone: 'default' },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('incidents.title')}
        subtitle={t('incidents.subtitle')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/map')}
            >
              {t('incidents.viewOnMap')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/reports')}
            >
              {t('app.nav.reports')}
            </Button>
          </div>
        }
      />

      {/* Review pipeline, in workflow order. Selecting a stage filters the queue. */}
      <StatStrip
        label={t('incidents.title')}
        items={statusStages.map((stage) => ({
          label: stage.label,
          value: statusCounts[stage.status],
          detail: stage.description,
          tone: stage.tone,
          selected: statusFilter === stage.status,
          onSelect: () => setStatusFilter((prev) => (prev === stage.status ? 'all' : stage.status)),
        }))}
      />

      {/* Filters */}
      <Card
        title={t('incidents.filterTitle')}
        subtitle={t('incidents.filterSub')}
        action={
          hasActiveFilters ? (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={resetFilters}
            >
              {t('common.resetFilters')}
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
            <Input
              label={t('common.search')}
              placeholder={t('incidents.searchPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="h-4 w-4" aria-hidden="true" />}
            />
            <Select
              label={t('common.category')}
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as 'all' | IncidentCategory)
              }
              options={[
                { value: 'all', label: t('incidents.allCategories') },
                ...INCIDENT_CATEGORIES.map((c) => ({
                  value: c.value,
                  label: categoryLabel(c.value),
                })),
              ]}
            />
            <Select
              label={t('common.status')}
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | IncidentStatus)
              }
              options={[
                { value: 'all', label: t('incidents.allStatuses') },
                ...INCIDENT_STATUSES.map((st) => ({
                  value: st.value,
                  label: incidentStatusLabel(st.value),
                })),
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
              label={t('common.officer')}
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              options={[
                { value: 'all', label: t('incidents.allOfficers') },
                { value: 'unassigned', label: t('incidents.unassignedOnly') },
                ...users.map((u) => ({
                  value: u.id,
                  label: `${u.name} (${u.role})`,
                })),
              ]}
            />
          </div>

          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pt-3 border-t border-slate-200">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-800">
                  Date Range
                </span>
                <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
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
                        'px-2.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer',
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
              <Input
                label="From"
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setDatePreset('custom');
                  setFromDate(e.target.value);
                }}
                wrapperClassName="w-40"
              />
              <Input
                label="To"
                type="date"
                value={toDate}
                onChange={(e) => {
                  setDatePreset('custom');
                  setToDate(e.target.value);
                }}
                wrapperClassName="w-40"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-slate-600">
                Sort by:
              </span>
              {(
                [
                  { key: 'createdAt', label: 'Date' },
                  { key: 'status', label: 'Status' },
                  { key: 'category', label: 'Category' },
                  { key: 'checkPost', label: 'Check Post' },
                  { key: 'vehicle', label: 'Vehicle' },
                  { key: 'assignee', label: 'Assignee' },
                ] as { key: SortKey; label: string }[]
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => handleSort(option.key)}
                  aria-pressed={sortKey === option.key}
                  className={[
                    'inline-flex items-center gap-1 rounded-md border px-2 py-1 font-medium transition-colors cursor-pointer',
                    sortKey === option.key
                      ? 'border-navy-700 bg-navy-50 text-navy-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                  ].join(' ')}
                >
                  {option.label}
                  <SortIcon col={option.key} />
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {/* Results */}
      <Card
        title={t('incidents.queueTitle', { shown: rows.length, total: incidents.length })}
        subtitle={t('incidents.queueSub')}
        padding="none"
      >
        {rows.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <ShieldAlert className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <p className="mt-2.5 text-sm font-semibold text-navy-900">
              {incidents.length === 0
                ? 'No incidents reported yet'
                : 'No incidents match your filters'}
            </p>
            <p className="mt-1 text-xs text-slate-600 max-w-md mx-auto">
              {incidents.length === 0
                ? 'When field officers report suspected violations on /inspect, they will appear here automatically.'
                : 'Try broadening the date range, clearing the search text, or resetting filters.'}
            </p>
            {hasActiveFilters && (
              <Button
                variant="secondary"
                size="sm"
                className="mt-4"
                onClick={resetFilters}
              >
                Reset filters
              </Button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop & tablet table */}
            <div className="hidden md:block">
              <Table
                columns={columns}
                data={rows}
                keyExtractor={(row) => row.incident.id}
                onRowClick={(row) => navigate(`/incidents/${row.incident.id}`)}
              />
            </div>

            {/* Mobile card layout */}
            <ul className="md:hidden divide-y divide-slate-200">
              {rows.map((row) => {
                const statusMeta = INCIDENT_STATUS_META[row.incident.status];
                return (
                  <li
                    key={row.incident.id}
                    className={`space-y-2.5 border-l-[3px] p-4 ${
                      row.incident.status === 'reported'
                        ? 'border-l-red-600'
                        : row.incident.status === 'closed'
                          ? 'border-l-slate-300'
                          : 'border-l-amber-500'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <PlateNumber value={row.vehicleNo} size="md" />
                        <p className="text-[11px] font-mono text-slate-500">
                          {row.incident.id} • {row.refNo}
                        </p>
                      </div>
                      <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={row.findingBadge.variant}>
                        {row.findingBadge.label}
                      </Badge>
                      <Badge variant="navy" dot={false}>
                        {CATEGORY_LABELS[row.incident.category]}
                      </Badge>
                    </div>
                    <p className="text-xs text-slate-700 line-clamp-2">
                      {row.incident.description}
                    </p>
                    <div className="text-[11px] text-slate-600 space-y-0.5">
                      <p>
                        <strong>Post:</strong> {row.checkPostName}
                      </p>
                      <p>
                        <strong>Assigned:</strong> {row.assigneeName} •{' '}
                        {formatDateTime(row.incident.createdAt)}
                      </p>
                    </div>
                    <div className="pt-1">
                      <Link to={`/incidents/${row.incident.id}`}>
                        <Button
                          variant="secondary"
                          size="sm"
                          fullWidth
                          rightIcon={<ArrowRight className="h-3.5 w-3.5" />}
                        >
                          Review incident
                        </Button>
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>
    </div>
  );
}
