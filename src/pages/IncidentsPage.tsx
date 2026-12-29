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
  type TableColumn,
} from '../components/ui';
import {
  CATEGORY_LABELS,
  INCIDENT_STATUS_META,
  formatDateTime,
  isWithinDateRange,
  parseIncidentReviewSummary,
  presetToDateRange,
  type DateRangePreset,
} from '../components/command/commandUtils';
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
  findingBadge: { label: string; variant: 'suspected' | 'red' | 'cleared' };
}

export function IncidentsPage() {
  const navigate = useNavigate();

  const incidents = useAppStore((s) => s.incidents);
  const inspections = useAppStore((s) => s.inspections);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const users = useAppStore((s) => s.users);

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
          ? { label: 'Confirmed violation', variant: 'red' }
          : disposition === 'cleared_on_review'
            ? { label: 'Not confirmed', variant: 'cleared' }
            : { label: 'Suspected violation', variant: 'suspected' };
      return {
        incident,
        checkPostName: checkPostMap.get(incident.checkPostId) ?? incident.checkPostId,
        vehicleNo: linkedIns?.vehicleNo ?? '—',
        refNo: linkedIns?.refNo ?? incident.inspectionId,
        assigneeName: incident.assignedTo
          ? userNameMap.get(incident.assignedTo) ?? incident.assignedTo
          : 'Unassigned',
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
    searchQuery,
    categoryFilter,
    statusFilter,
    checkPostFilter,
    assigneeFilter,
    fromDate,
    toDate,
    sortKey,
    sortDir,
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
          <p className="font-mono text-xs font-semibold text-navy-900">
            {row.vehicleNo}
          </p>
          <p className="text-[11px] text-slate-500 font-mono">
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
          <div>
            <Badge variant="navy" dot={false}>
              {CATEGORY_LABELS[row.incident.category]}
            </Badge>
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
        return <Badge variant={meta.variant}>{meta.label}</Badge>;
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

  const summaryCards: {
    status: IncidentStatus;
    label: string;
    description: string;
    accent: string;
    badgeVariant: 'reported' | 'acknowledged' | 'investigating' | 'closed';
  }[] = [
    {
      status: 'reported',
      label: 'Reported',
      description: 'Awaiting acknowledgement',
      accent: 'border-red-200 bg-red-50/50',
      badgeVariant: 'reported',
    },
    {
      status: 'acknowledged',
      label: 'Acknowledged',
      description: 'Seen by command centre',
      accent: 'border-amber-200 bg-amber-50/50',
      badgeVariant: 'acknowledged',
    },
    {
      status: 'investigating',
      label: 'Investigating',
      description: 'Active supervisory review',
      accent: 'border-amber-300 bg-amber-50/70',
      badgeVariant: 'investigating',
    },
    {
      status: 'closed',
      label: 'Closed',
      description: 'Review completed',
      accent: 'border-slate-200 bg-slate-50',
      badgeVariant: 'closed',
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Incident Management"
        subtitle="Track, filter, sort, and review suspected violations escalated from check post inspections."
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="suspected">Suspected violations</Badge>
            <Badge variant="active">Live store sync</Badge>
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/map')}
            >
              View on Map
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/reports')}
            >
              Reports
            </Button>
          </div>
        }
      />

      {/* Clickable Summary Cards */}
      <section
        aria-label="Incident status summary"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
      >
        {summaryCards.map((card) => {
          const isActive = statusFilter === card.status;
          return (
            <button
              key={card.status}
              type="button"
              onClick={() =>
                setStatusFilter((prev) =>
                  prev === card.status ? 'all' : card.status
                )
              }
              aria-pressed={isActive}
              className={[
                'text-left rounded-xl border p-4 transition-all cursor-pointer',
                isActive
                  ? 'ring-2 ring-navy-600 border-navy-600 bg-white shadow-sm'
                  : `${card.accent} hover:shadow-xs`,
              ].join(' ')}
            >
              <div className="flex items-center justify-between gap-2">
                <Badge variant={card.badgeVariant}>{card.label}</Badge>
                {isActive && (
                  <span className="text-[10px] font-semibold text-navy-700 uppercase">
                    Filtered
                  </span>
                )}
              </div>
              <p className="mt-2.5 text-3xl font-bold text-navy-900 tabular-nums">
                {statusCounts[card.status]}
              </p>
              <p className="mt-0.5 text-xs text-slate-600">{card.description}</p>
            </button>
          );
        })}
      </section>

      {/* Filters */}
      <Card
        title="Filter & Sort Incidents"
        subtitle="Only an authorized officer can confirm a violation. Records stay suspected until reviewed."
        action={
          hasActiveFilters ? (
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
            <Input
              label="Search"
              placeholder="ID, vehicle, description…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="h-4 w-4" aria-hidden="true" />}
            />
            <Select
              label="Category"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as 'all' | IncidentCategory)
              }
              options={[
                { value: 'all', label: 'All categories' },
                ...INCIDENT_CATEGORIES.map((c) => ({
                  value: c.value,
                  label: c.label,
                })),
              ]}
            />
            <Select
              label="Status"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | IncidentStatus)
              }
              options={[
                { value: 'all', label: 'All statuses' },
                ...INCIDENT_STATUSES.map((st) => ({
                  value: st.value,
                  label: st.label,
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
            <Select
              label="Assigned Officer"
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All officers' },
                { value: 'unassigned', label: 'Unassigned only' },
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
                <span className="block text-xs font-semibold text-slate-800 tracking-wide uppercase">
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
              <span className="font-semibold uppercase tracking-wide text-slate-600">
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
        title={`Incidents Queue (${rows.length} of ${incidents.length})`}
        subtitle="Click any incident row to view inspection details, evidence gallery, assignment, and timeline."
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
                ? 'When field officers report non-document suspected violations on /inspect, they will appear here automatically.'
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
                  <li key={row.incident.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-sm font-bold text-navy-900">
                          {row.vehicleNo}
                        </p>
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
