import { useMemo, useState } from 'react';
import { JourneyReplayButton } from '../components/journey/JourneyReplay';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  ExternalLink,
  Eye,
  History,
  RotateCcw,
  Search,
} from 'lucide-react';
import { InspectionCorrectionPanel } from '../components/audit/InspectionCorrectionPanel';
import {
  DocumentVerificationList,
  MaskedSensitiveValue,
} from '../components/field/DocumentVerificationList';
import { MediaEvidenceList } from '../components/field/MediaEvidenceList';
import { useI18n } from '../i18n';
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  PageHeader,
  Select,
  Table,
  type BadgeVariant,
  type TableColumn, PlateNumber, StatStrip } from '../components/ui';
import {
  getVehicleHistory,
  normalizeVehicleNo,
  useAppStore,
} from '../store';
import {
  inspectionOutcome,
  violationIssues,
  INCIDENT_CATEGORIES,
  VEHICLE_TYPES,
  type CheckPost,
  type Incident,
  type IncidentCategory,
  type Inspection,
  type InspectionResult,
  type InspectionOutcome,
} from '../types';

const INR_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const INCIDENT_CATEGORY_MAP = new Map<IncidentCategory, string>(
  INCIDENT_CATEGORIES.map((c) => [c.value, c.label])
);

function resultMeta(result: InspectionResult): {
  label: string;
  variant: BadgeVariant;
} {
  if (result === 'suspected') {
    return { label: 'Suspected violation', variant: 'suspected' };
  }
  return { label: 'Cleared', variant: 'cleared' };
}

import { formatDateTime } from '../components/command/commandUtils';

function dateDaysAgoInput(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString().slice(0, 10);
}

export function HistoryPage() {
  const { t, resultLabel } = useI18n();
  const currentUser = useAppStore((s) => s.currentUser);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const users = useAppStore((s) => s.users);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);

  const isOfficer = currentUser?.role === 'officer';
  const assignedPostId = currentUser?.checkPostId;

  // The briefing links to a single inspection by its reference number.
  const [searchQuery, setSearchQuery] = useState(() => new URLSearchParams(window.location.search).get('ref') ?? '');
  const [selectedPostId, setSelectedPostId] = useState('all');
  const [selectedVehicleType, setSelectedVehicleType] = useState('all');
  const [selectedResult, setSelectedResult] = useState<'all' | InspectionOutcome>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedInspection, setSelectedInspection] = useState<Inspection | null>(null);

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

  // Role scoping: officers only see inspections for their assigned check post
  const scopedInspections = useMemo(() => {
    const sorted = [...inspections].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    if (isOfficer) {
      if (!assignedPostId) return [];
      return sorted.filter((ins) => ins.checkPostId === assignedPostId);
    }
    return sorted;
  }, [inspections, isOfficer, assignedPostId]);

  const filteredInspections = useMemo(() => {
    const normalizedQuery = normalizeVehicleNo(searchQuery);
    const plainQuery = searchQuery.trim().toLowerCase();

    const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : null;
    const toMs = toDate ? new Date(`${toDate}T23:59:59.999`).getTime() : null;

    return scopedInspections.filter((ins) => {
      if (!isOfficer && selectedPostId !== 'all' && ins.checkPostId !== selectedPostId) {
        return false;
      }
      if (selectedVehicleType !== 'all' && ins.vehicleType !== selectedVehicleType) {
        return false;
      }
      if (selectedResult !== 'all' && inspectionOutcome(ins.result) !== selectedResult) {
        return false;
      }
      const insMs = new Date(ins.createdAt).getTime();
      if (fromMs !== null && insMs < fromMs) return false;
      if (toMs !== null && insMs > toMs) return false;

      if (normalizedQuery || plainQuery) {
        const plateMatch =
          normalizedQuery.length > 0 &&
          normalizeVehicleNo(ins.vehicleNo).includes(normalizedQuery);
        const refMatch = ins.refNo.toLowerCase().includes(plainQuery);
        const driverMatch = ins.driver.name.toLowerCase().includes(plainQuery);
        if (!plateMatch && !refMatch && !driverMatch) return false;
      }
      return true;
    });
  }, [
    scopedInspections,
    isOfficer,
    selectedPostId,
    selectedVehicleType,
    selectedResult,
    fromDate,
    toDate,
    searchQuery,
  ]);

  const summary = useMemo(() => {
    let cleared = 0;
    let suspected = 0;
    let totalCash = 0;
    for (const ins of filteredInspections) {
      totalCash += Number(ins.cashAmount) || 0;
      if (ins.result === 'suspected') suspected += 1;
      else cleared += 1;
    }
    return { total: filteredInspections.length, cleared, suspected, totalCash };
  }, [filteredInspections]);

  const selectedVehicleHistory = useMemo(() => {
    if (!selectedInspection) return null;
    return getVehicleHistory(
      inspections,
      incidents,
      checkPosts,
      selectedInspection.vehicleNo
    );
  }, [selectedInspection, inspections, incidents, checkPosts]);

  const selectedIncidents = selectedInspection
    ? incidentsByInspection.get(selectedInspection.id) ?? []
    : [];

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedPostId('all');
    setSelectedVehicleType('all');
    setSelectedResult('all');
    setFromDate('');
    setToDate('');
  };

  const applyDatePreset = (preset: 'all' | 'today' | '7d' | '30d') => {
    if (preset === 'all') {
      setFromDate('');
      setToDate('');
      return;
    }
    const today = dateDaysAgoInput(0);
    setToDate(today);
    if (preset === 'today') setFromDate(today);
    else if (preset === '7d') setFromDate(dateDaysAgoInput(6));
    else setFromDate(dateDaysAgoInput(29));
  };

  const columns: TableColumn<Inspection>[] = [
    {
      key: 'refNo',
      header: 'Reference & Time',
      render: (ins) => (
        <div className="min-w-[140px]">
          <p className="font-mono text-xs font-semibold text-navy-900">{ins.refNo}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">{formatDateTime(ins.createdAt)}</p>
        </div>
      ),
    },
    {
      key: 'vehicleNo',
      header: 'Vehicle',
      render: (ins) => (
        <div className="min-w-[130px]">
          <PlateNumber value={ins.vehicleNo} />
          <p className="mt-1 text-xs text-slate-600">{ins.vehicleType} • {ins.make}</p>
        </div>
      ),
    },
    {
      key: 'checkPost',
      header: 'Check Post',
      render: (ins) => {
        const cp = checkPostMap.get(ins.checkPostId);
        return (
          <div className="min-w-[170px]">
            <p className="text-xs font-medium text-slate-900">{cp?.name ?? ins.checkPostId}</p>
            <p className="text-[11px] text-slate-500">{userNameMap.get(ins.officerId) ?? ins.officerId}</p>
          </div>
        );
      },
    },
    {
      key: 'driver',
      header: 'Driver',
      render: (ins) => (
        <div>
          <p className="text-xs font-medium text-slate-900">{ins.driver.name}</p>
          {ins.passengers.length > 0 && (
            <p className="text-[11px] text-slate-500">
              +{ins.passengers.length} passenger(s)
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'cashAmount',
      header: 'Cash',
      align: 'right',
      render: (ins) => (
        <span className="font-medium text-slate-900 tabular-nums whitespace-nowrap text-xs">
          {ins.cashCheckStatus === 'not_checked' || ins.cashAmount === null
            ? t('quick.cash.not_checked')
            : INR_FORMATTER.format(Number(ins.cashAmount) || 0)}
        </span>
      ),
    },
    {
      key: 'result',
      header: 'Outcome',
      render: (ins) => {
        const meta = resultMeta(ins.result);
        const linked = incidentsByInspection.get(ins.id) ?? [];
        return (
          <div className="flex flex-col items-start gap-1">
            <Badge variant={meta.variant}>{meta.label}</Badge>
            {linked.length > 0 && (
              <span className="text-[11px] font-mono text-red-700">
                Incident: {linked[0].id}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: 'Details',
      align: 'right',
      render: (ins) => (
        <Button
          variant="secondary"
          size="sm"
          className="min-h-[38px]"
          leftIcon={<Eye className="h-3.5 w-3.5" />}
          onClick={(e) => {
            e.stopPropagation();
            setSelectedInspection(ins);
          }}
        >
          View
        </Button>
      ),
    },
  ];

  const officerAssignedPostName = assignedPostId
    ? checkPostMap.get(assignedPostId)?.name ?? assignedPostId
    : null;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('history.title')}
        subtitle={
          isOfficer
            ? officerAssignedPostName
              ? t('history.subtitleOfficer', { post: officerAssignedPostName })
              : t('history.subtitleOfficerUnassigned')
            : t('history.subtitleAll')
        }
        actions={
          <div className="flex flex-wrap gap-2">
          <JourneyReplayButton className="min-h-[44px] sm:min-h-[38px]" />
          <Link to="/inspect">
            <Button size="sm" className="min-h-[44px] sm:min-h-[38px]">
              {t('history.newInspection')}
            </Button>
          </Link>
          </div>
        }
      />

      {isOfficer && !assignedPostId && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-700 mt-0.5" aria-hidden="true" />
          <div>
            <p className="font-semibold">No check post assigned</p>
            <p className="text-xs text-amber-900 mt-0.5">
              Officer history views are restricted to an assigned check post. Ask an administrator to assign your account on <code className="font-mono">/admin</code> or <code className="font-mono">/checkposts</code>.
            </p>
          </div>
        </div>
      )}

      {/* Outcome figures double as the outcome filter */}
      <StatStrip
        label={t('history.matchingRecords')}
        items={[
          {
            label: t('history.matchingRecords'),
            value: summary.total,
            onSelect: () => setSelectedResult('all'),
            selected: selectedResult === 'all',
          },
          {
            label: resultLabel('cleared'),
            value: summary.cleared,
            tone: 'green',
            onSelect: () => setSelectedResult('cleared'),
            selected: selectedResult === 'cleared',
          },
          {
            label: resultLabel('suspected'),
            value: summary.suspected,
            tone: 'red',
            onSelect: () => setSelectedResult('suspected'),
            selected: selectedResult === 'suspected',
          },
          { label: t('dashboard.stat.cash'), value: INR_FORMATTER.format(summary.totalCash) },
        ]}
      />

      {/* Filters */}
      <Card
        title={t('history.findRecords')}
        subtitle={t('history.searchHint')}
        action={
          <Button
            variant="ghost"
            size="sm"
            className="min-h-[40px]"
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={handleResetFilters}
          >
            {t('common.resetFilters')}
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            <Input
              label="Vehicle No / Ref / Driver"
              placeholder="e.g. ka14mc4821"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              leftIcon={<Search className="h-4 w-4" />}
              className="min-h-[44px]"
            />

            {isOfficer ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-slate-800">
                  Check Post (Locked to Role)
                </span>
                <div className="flex min-h-[44px] items-center rounded-lg border border-slate-200 bg-slate-100 px-3 text-sm text-slate-700">
                  {officerAssignedPostName ?? 'Unassigned'}
                </div>
              </div>
            ) : (
              <Select
                label="Check Post"
                value={selectedPostId}
                onChange={(e) => setSelectedPostId(e.target.value)}
                className="min-h-[44px]"
                options={[
                  { value: 'all', label: 'All check posts' },
                  ...checkPosts.map((cp) => ({ value: cp.id, label: cp.name })),
                ]}
              />
            )}

            <Select
              label="Vehicle Type"
              value={selectedVehicleType}
              onChange={(e) => setSelectedVehicleType(e.target.value)}
              className="min-h-[44px]"
              options={[
                { value: 'all', label: 'All vehicle types' },
                ...VEHICLE_TYPES.map((vt) => ({ value: vt, label: vt })),
              ]}
            />

            <Select
              label="Inspection Outcome"
              value={selectedResult}
              onChange={(e) =>
                setSelectedResult(e.target.value as 'all' | InspectionOutcome)
              }
              className="min-h-[44px]"
              options={[
                { value: 'all', label: 'All outcomes' },
                { value: 'cleared', label: 'Cleared' },
                { value: 'suspected', label: 'Suspected violation' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end">
            <Input
              label="From Date"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="min-h-[44px]"
            />
            <Input
              label="To Date"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="min-h-[44px]"
            />
            <div className="flex flex-wrap gap-2">
              {(
                [
                  { id: 'all', label: 'All time' },
                  { id: 'today', label: 'Today' },
                  { id: '7d', label: 'Last 7d' },
                  { id: '30d', label: 'Last 30d' },
                ] as const
              ).map((preset) => (
                <Button
                  key={preset.id}
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-[44px]"
                  leftIcon={preset.id === 'all' ? undefined : <Calendar className="h-3.5 w-3.5" />}
                  onClick={() => applyDatePreset(preset.id)}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {/* Desktop table + mobile cards */}
      <Card
        title="Records"
        subtitle={`${filteredInspections.length} record(s) found. Select a record for evidence and details.`}
        padding="none"
      >
        <div className="hidden md:block">
          <Table
            columns={columns}
            data={filteredInspections}
            keyExtractor={(ins) => ins.id}
            onRowClick={(ins) => setSelectedInspection(ins)}
            emptyMessage="No inspections match your current filters."
          />
        </div>

        <div className="md:hidden divide-y divide-slate-200">
          {filteredInspections.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-slate-500">
              No inspections match your current filters.
            </p>
          ) : (
            filteredInspections.map((ins) => {
              const meta = resultMeta(ins.result);
              const cp = checkPostMap.get(ins.checkPostId);
              const linked = incidentsByInspection.get(ins.id) ?? [];
              return (
                <button
                  key={ins.id}
                  type="button"
                  onClick={() => setSelectedInspection(ins)}
                  className={`w-full cursor-pointer space-y-2 border-l-[3px] p-4 text-left hover:bg-navy-50/50 ${
                    ins.result === 'suspected' ? 'border-l-red-600' : 'border-l-emerald-600'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <PlateNumber value={ins.vehicleNo} size="md" />
                      <p className="text-xs text-slate-600">
                        {ins.vehicleType} • {ins.make}
                      </p>
                    </div>
                    <Badge variant={meta.variant}>{meta.label}</Badge>
                  </div>
                  <div className="text-xs text-slate-700 space-y-0.5">
                    <p className="truncate font-medium">{cp?.name ?? ins.checkPostId}</p>
                    <p>
                      Driver: {ins.driver.name || 'Not recorded'} • Cash:{' '}
                      {ins.cashCheckStatus === 'not_checked' || ins.cashAmount === null
                        ? t('quick.cash.not_checked')
                        : INR_FORMATTER.format(Number(ins.cashAmount) || 0)}
                    </p>
                    <p className="text-slate-500 font-mono">
                      {ins.refNo} • {formatDateTime(ins.createdAt)}
                    </p>
                  </div>
                  {linked.length > 0 && (
                    <Badge variant="reported" dot={false}>
                      Linked incident: {linked[0].id}
                    </Badge>
                  )}
                </button>
              );
            })
          )}
        </div>
      </Card>

      {/* Detailed inspection modal */}
      <Modal
        open={Boolean(selectedInspection)}
        onClose={() => setSelectedInspection(null)}
        size="xl"
        title={
          selectedInspection
            ? `${selectedInspection.vehicleNo} — ${selectedInspection.refNo}`
            : undefined
        }
        description={
          selectedInspection
            ? `${checkPostMap.get(selectedInspection.checkPostId)?.name ?? selectedInspection.checkPostId} • ${formatDateTime(selectedInspection.createdAt)}`
            : undefined
        }
        footer={
          selectedInspection && (
            <div className="flex flex-wrap items-center justify-between gap-2 w-full">
              <div className="flex flex-wrap items-center gap-2">
                {selectedIncidents.map((inc) => (
                  <Link
                    key={inc.id}
                    to={`/incidents/${inc.id}`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-900 hover:bg-red-100"
                  >
                    Open incident {inc.id}
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                ))}
              </div>
              <Button
                variant="secondary"
                className="min-h-[44px]"
                onClick={() => setSelectedInspection(null)}
              >
                Close
              </Button>
            </div>
          )
        }
      >
        {selectedInspection && (
          <div className="space-y-6">
            {/* Status + prior visits header */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={resultMeta(selectedInspection.result).variant}>
                  {resultMeta(selectedInspection.result).label}
                </Badge>
                <Badge variant="navy" dot={false}>
                  Centrally synced record
                </Badge>
              </div>
              {selectedVehicleHistory && selectedVehicleHistory.totalInspections > 1 && (
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-navy-900">
                  <History className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
                  <span>
                    Inspected {selectedVehicleHistory.totalInspections} times across{' '}
                    {selectedVehicleHistory.checkPostCount} post(s)
                  </span>
                </div>
              )}
            </div>

            {/* Vehicle & trip details */}
            <section className="space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-600">
                Vehicle & Trip Details
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
                {[
                  { label: 'Registration No', value: selectedInspection.vehicleNo, mono: true },
                  { label: 'Vehicle Type', value: selectedInspection.vehicleType },
                  { label: 'Make / Model', value: selectedInspection.make },
                  { label: 'Purpose', value: selectedInspection.purpose },
                  { label: 'Destination', value: selectedInspection.destination },
                  {
                    label: 'Inspecting Officer',
                    value:
                      userNameMap.get(selectedInspection.officerId) ??
                      selectedInspection.officerId,
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2"
                  >
                    <p className="text-[11px] font-semibold text-slate-500">
                      {item.label}
                    </p>
                    <p
                      className={`mt-0.5 text-sm font-medium text-navy-900 ${
                        item.mono ? 'font-mono' : ''
                      }`}
                    >
                      {item.value || '—'}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            {/* Driver & passengers */}
            <section className="space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-600">
                Driver & Passengers
              </h4>
              <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <p className="text-[11px] text-slate-500 font-semibold">
                      Driver Name
                    </p>
                    <p className="font-semibold text-navy-900">
                      {selectedInspection.driver.name}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 font-semibold">
                      Phone
                    </p>
                    <p className="text-slate-800">
                      {selectedInspection.driver.phone || 'Not provided'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-slate-500 font-semibold">
                      ID Proof
                    </p>
                    <p className="text-slate-800">
                      {selectedInspection.driver.idType ? (
                        <>
                          {selectedInspection.driver.idType}
                          {selectedInspection.driver.idNumber && (
                            <>
                              {' ('}
                              <MaskedSensitiveValue
                                value={selectedInspection.driver.idNumber}
                                allowReveal={
                                  !isOfficer ||
                                  assignedPostId === selectedInspection.checkPostId
                                }
                              />
                              {')'}
                            </>
                          )}
                        </>
                      ) : (
                        'Not provided'
                      )}
                    </p>
                  </div>
                </div>

                {selectedInspection.passengers.length > 0 && (
                  <div className="border-t border-slate-200 pt-2.5">
                    <p className="text-[11px] text-slate-500 font-semibold mb-1.5">
                      Passengers ({selectedInspection.passengers.length})
                    </p>
                    <ul className="flex flex-wrap gap-2">
                      {selectedInspection.passengers.map((p, idx) => (
                        <li
                          key={`${p.name}-${idx}`}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800"
                        >
                          {p.name}
                          {p.phone ? ` • ${p.phone}` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="border-t border-slate-200 pt-3">
                  <DocumentVerificationList
                    documents={selectedInspection.documents}
                    checkPostId={selectedInspection.checkPostId}
                  />
                </div>

                {selectedInspection.inspectionMode && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="navy" dot={false}>
                        {selectedInspection.inspectionMode === 'voice'
                          ? t('vi.mode')
                          : selectedInspection.inspectionMode === 'quick'
                            ? t('quick.modeQuick')
                            : t('quick.modeDetailed')}
                      </Badge>
                      {selectedInspection.quickFindings?.map((f) => (
                        <Badge key={f} variant="neutral" dot={false}>
                          {t(`quick.finding.${f}` as const)}
                        </Badge>
                      ))}
                    </div>
                    {selectedInspection.voice && (
                      <div data-testid="history-transcript" className="space-y-1 text-slate-800">
                        <p lang={selectedInspection.voice.language}>“{selectedInspection.voice.correctedTranscript ?? selectedInspection.voice.transcript}”</p>
                        {selectedInspection.voice.recognition === 'typed' && <p className="text-[11px] text-slate-600">{t('vi.typed')}</p>}
                        {selectedInspection.voice.correctedTranscript && selectedInspection.voice.transcript && (
                          <p className="text-[11px] text-slate-600">
                            {t('vi.original')}: {selectedInspection.voice.transcript}
                          </p>
                        )}
                      </div>
                    )}
                    {selectedInspection.quickFindingsNote && (
                      <p className="text-slate-700">{selectedInspection.quickFindingsNote}</p>
                    )}
                    {selectedInspection.optionalFieldsStatus && (
                      <p className="text-[11px] text-slate-600">
                        Optional details — Driver:{' '}
                        {selectedInspection.optionalFieldsStatus.driverProvided ? 'Provided' : 'Not recorded'}, Journey:{' '}
                        {selectedInspection.optionalFieldsStatus.journeyProvided ? 'Provided' : 'Not recorded'}, Docs:{' '}
                        {selectedInspection.optionalFieldsStatus.documentsProvided ? 'Provided' : 'Not checked'}, Evidence:{' '}
                        {selectedInspection.optionalFieldsStatus.evidenceProvided ? 'Attached' : 'None'}
                      </p>
                    )}
                  </div>
                )}

                {/* Phase 16: Local OCR review, consistency observations & duplicate ack history */}
                {(selectedInspection.ocrReviews?.length ||
                  selectedInspection.consistencyObservations?.length ||
                  selectedInspection.duplicateReview) && (
                  <div className="border-t border-slate-200 pt-3 space-y-2.5 text-xs">
                    {selectedInspection.ocrReviews && selectedInspection.ocrReviews.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="font-semibold text-navy-900">
                          Local OCR Assistant Review History ({selectedInspection.ocrReviews.length})
                        </p>
                        {selectedInspection.ocrReviews.map((rev) => (
                          <div
                            key={rev.id}
                            className="rounded border border-slate-200 bg-slate-50 px-3 py-2 space-y-1"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge variant="navy" dot={false}>{rev.docType}</Badge>
                              <Badge variant="neutral" dot={false}>
                                Officer-confirmed local OCR (not govt-verified)
                              </Badge>
                              <span className="text-[10.5px] text-slate-500">
                                {formatDateTime(rev.reviewedAt)} •{' '}
                                {userNameMap.get(rev.reviewedBy) ?? rev.reviewedBy}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-700">
                              {rev.fields
                                .map((f) => `${f.field}:${f.decision}`)
                                .join(', ')}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                    {selectedInspection.consistencyObservations &&
                      selectedInspection.consistencyObservations.length > 0 && (
                        <div className="space-y-1">
                          <p className="font-semibold text-navy-900">
                            Consistency Review Observations ({selectedInspection.consistencyObservations.length})
                          </p>
                          {selectedInspection.consistencyObservations.map((obs) => (
                            <div
                              key={obs.id}
                              className="rounded border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-950"
                            >
                              <p className="font-semibold">{obs.message}</p>
                              <p className="font-mono">{obs.comparedLeft} ↔ {obs.comparedRight}</p>
                              {obs.dismissalRemark && (
                                <p className="italic mt-0.5">Dismissed: {obs.dismissalRemark}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    {selectedInspection.duplicateReview && (
                      <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                        <p className="font-semibold text-navy-900">
                          Duplicate Window Acknowledgement ({selectedInspection.duplicateReview.windowMinutes}m)
                        </p>
                        <p>
                          Refs: {selectedInspection.duplicateReview.previousRefNos.join(', ')} •{' '}
                          {selectedInspection.duplicateReview.classification}
                        </p>
                        {selectedInspection.duplicateReview.remark && (
                          <p className="mt-0.5">Remark: {selectedInspection.duplicateReview.remark}</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {selectedInspection.result === 'document_issue' && (
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                Saved under an earlier inspection scope. No suspected violation was reported, so it is
                counted as cleared. The stored record is unchanged.
              </p>
            )}

            {/* Recorded issues & remarks */}
            {(violationIssues(selectedInspection.issues).length > 0 ||
              (selectedInspection.result === 'suspected' && selectedInspection.issueDescription) ||
              selectedInspection.remarks) && (
              <section className="space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-600">
                  Recorded Issues & Remarks
                </h4>
                <div className="space-y-2.5">
                  {violationIssues(selectedInspection.issues).length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {violationIssues(selectedInspection.issues).map((issue) => (
                        <Badge key={issue} variant="red">
                          {INCIDENT_CATEGORY_MAP.get(issue) ?? issue}
                        </Badge>
                      ))}
                    </div>
                  )}

                  {selectedInspection.result === 'suspected' && selectedInspection.issueDescription && (
                    <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-950">
                      <p className="text-xs font-semibold">
                        Issue Description
                      </p>
                      <p className="mt-1">{selectedInspection.issueDescription}</p>
                    </div>
                  )}

                  {selectedInspection.remarks && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
                      <p className="text-xs font-semibold text-slate-600">
                        Officer Remarks
                      </p>
                      <p className="mt-1">{selectedInspection.remarks}</p>
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Cash & Goods */}
            <section className="space-y-2.5">
              <h4 className="text-xs font-semibold text-slate-600">
                Cash & Goods Declared
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <p className="text-[11px] text-slate-500 font-semibold">
                    Cash Amount
                  </p>
                  <p className="mt-0.5 font-bold text-navy-900">
                    {selectedInspection.cashCheckStatus === 'not_checked' || selectedInspection.cashAmount === null
                      ? t('quick.cash.not_checked')
                      : selectedInspection.cashCheckStatus === 'checked_none'
                        ? `${INR_FORMATTER.format(0)} (${t('quick.cash.checked_none')})`
                        : INR_FORMATTER.format(Number(selectedInspection.cashAmount) || 0)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <p className="text-[11px] text-slate-500 font-semibold">
                    Cash Purpose
                  </p>
                  <p className="mt-0.5 text-slate-800">
                    {selectedInspection.cashPurpose || 'Not specified'}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <p className="text-[11px] text-slate-500 font-semibold">
                    Goods Carried
                  </p>
                  <p className="mt-0.5 text-slate-800">
                    {selectedInspection.goods || 'None declared'}
                  </p>
                </div>
              </div>
              {selectedInspection.transportDocObservation && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs">
                  <p className="font-semibold text-slate-600">
                    {t('inspect.transportDocObs')}
                  </p>
                  <p className="mt-0.5 text-slate-800 whitespace-pre-wrap break-words">
                    {selectedInspection.transportDocObservation}
                  </p>
                </div>
              )}
            </section>

            {/* Phase 9: Inspection Correction History */}
            <InspectionCorrectionPanel inspection={selectedInspection} />

            {/* Vehicle photos & video evidence */}
            {(selectedInspection.photos.length > 0 ||
              (selectedInspection.photoIds?.length ?? 0) > 0 ||
              selectedInspection.videoId ||
              (selectedInspection.evidenceIds?.length ?? 0) > 0 ||
              selectedInspection.documents?.some((d) => d.attachmentIds?.length)) && (
              <section className="space-y-4">
                <MediaEvidenceList
                  title="Vehicle Photos"
                  mediaIds={selectedInspection.photoIds}
                  legacyDataUrls={selectedInspection.photos}
                  kindHint="vehicle_photo"
                />
                {selectedInspection.videoId && (
                  <MediaEvidenceList
                    title="Inspection Video"
                    mediaIds={[selectedInspection.videoId]}
                    kindHint="video"
                  />
                )}
                {(selectedInspection.evidenceRemarks || selectedInspection.evidenceNotes) && (
                  <div className="space-y-1 text-xs text-slate-700">
                    {selectedInspection.evidenceRemarks && <p className="break-words">{selectedInspection.evidenceRemarks}</p>}
                    {Object.values(selectedInspection.evidenceNotes ?? {}).map((note, i) => (
                      <p key={i} className="break-words">• {note}</p>
                    ))}
                  </div>
                )}
                {(selectedInspection.evidenceIds?.length ?? 0) > 0 && (
                  <MediaEvidenceList
                    title="Evidence PDFs"
                    mediaIds={selectedInspection.evidenceIds}
                    kindHint="document"
                  />
                )}
                {selectedInspection.documents?.some((d) => d.attachmentIds?.length) && (
                  <MediaEvidenceList
                    title="Attachments from an earlier record"
                    mediaIds={selectedInspection.documents.flatMap((d) => d.attachmentIds ?? [])}
                    kindHint="document"
                  />
                )}
              </section>
            )}

            {/* Linked Incidents */}
            {selectedIncidents.length > 0 && (
              <section className="space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-600">
                  Linked Suspected Violation Incident(s)
                </h4>
                <div className="space-y-2">
                  {selectedIncidents.map((inc) => (
                    <div
                      key={inc.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3.5"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-red-900">
                            {inc.id}
                          </span>
                          <Badge variant={inc.status}>
                            {inc.status.charAt(0).toUpperCase() + inc.status.slice(1)}
                          </Badge>
                          <Badge variant="navy" dot={false}>
                            {INCIDENT_CATEGORY_MAP.get(inc.category) ?? inc.category}
                          </Badge>
                        </div>
                        <p className="text-xs text-red-900">{inc.description}</p>
                      </div>
                      <Link
                        to={`/incidents/${inc.id}`}
                        className="inline-flex min-h-[44px] sm:min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 shrink-0"
                      >
                        View incident
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
