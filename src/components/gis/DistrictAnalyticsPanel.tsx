import { useMemo, useState } from 'react';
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
import { BarChart3, RotateCcw, ShieldCheck } from 'lucide-react';
import { Badge, Button, Card, Input, Select } from '../ui';
import {
  presetToDateRange,
  type DateRangePreset,
} from '../command/commandUtils';
import { Link } from 'react-router-dom';
import { computeOperationalInsights } from '../../lib/anomalyAnalytics';
import {
  computeDistrictGeoAnalytics,
  type GeoEventCategory,
} from '../../lib/gisAnalytics';
import { SHIVAMOGGA_TALUKS, type CheckPost } from '../../types';
import { useAppStore } from '../../store';

export interface DistrictAnalyticsPanelProps {
  selectedTaluk: string;
  onSelectTaluk: (taluk: string) => void;
  selectedCheckPostId: string | null;
  onSelectCheckPost: (checkPostId: string | null) => void;
  category: GeoEventCategory;
  onCategoryChange: (cat: GeoEventCategory) => void;
}

const CATEGORY_OPTIONS: { value: GeoEventCategory; label: string }[] = [
  { value: 'all', label: 'All event categories' },
  { value: 'inspections', label: 'Inspections' },
  { value: 'incidents', label: 'Incidents' },
  { value: 'route_discrepancies', label: 'Route discrepancies' },
  { value: 'travel_time_anomalies', label: 'Travel time anomalies' },
];

export function DistrictAnalyticsPanel({
  selectedTaluk,
  onSelectTaluk,
  selectedCheckPostId,
  onSelectCheckPost,
  category,
  onCategoryChange,
}: DistrictAnalyticsPanelProps) {
  const checkPosts = useAppStore((s) => s.checkPosts);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const journeys = useAppStore((s) => s.journeys);
  const journeyEvents = useAppStore((s) => s.journeyEvents);
  const journeyAlerts = useAppStore((s) => s.journeyAlerts);
  const travelTimeAnomalies = useAppStore((s) => s.travelTimeAnomalies);
  const currentUser = useAppStore((s) => s.currentUser);
  const anomalyConfig = useAppStore((s) => s.anomalyConfig);
  const insightReviews = useAppStore((s) => s.insightReviews);
  const graceMinutes = useAppStore((s) => s.journeyGraceMinutes);

  const openGeoInsightsCount = useMemo(() => {
    if (!currentUser || currentUser.role === 'officer') return 0;
    return computeOperationalInsights({
      checkPosts,
      inspections,
      incidents,
      config: anomalyConfig,
      filter: {
        taluk: selectedTaluk,
        checkPostId: selectedCheckPostId ?? 'all',
      },
    }).insights.filter((i) => (insightReviews[i.dedupKey]?.status ?? 'open') === 'open').length;
  }, [currentUser, checkPosts, inspections, incidents, anomalyConfig, insightReviews, selectedTaluk, selectedCheckPostId]);

  const [datePreset, setDatePreset] = useState<DateRangePreset>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const analytics = useMemo(
    () =>
      computeDistrictGeoAnalytics({
        checkPosts,
        inspections,
        incidents,
        journeys,
        journeyEvents,
        journeyAlerts,
        travelTimeAnomalies,
        filter: {
          fromDate,
          toDate,
          taluk: selectedTaluk,
          checkPostId: selectedCheckPostId ?? 'all',
          category,
          graceMinutes,
        },
      }),
    [
      checkPosts,
      inspections,
      incidents,
      journeys,
      journeyEvents,
      journeyAlerts,
      travelTimeAnomalies,
      fromDate,
      toDate,
      selectedTaluk,
      selectedCheckPostId,
      category,
      graceMinutes,
    ]
  );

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
    onSelectTaluk('all');
    onSelectCheckPost(null);
    onCategoryChange('all');
  };

  const talukChartData = analytics.byTaluk.map((t) => ({
    name: t.taluk,
    Cleared: t.inspectionsCleared,
    Suspected: t.inspectionsSuspected,
  }));

  const arrivalsChartData = analytics.byTaluk.map((t) => ({
    name: t.taluk,
    'Expected arrivals': t.expectedArrivals,
    'Recorded arrivals': t.recordedArrivals,
    Discrepancies: t.routeDiscrepancies + t.travelTimeAnomalies,
  }));

  const postNameMap = new Map<string, CheckPost>(checkPosts.map((c) => [c.id, c]));

  return (
    <Card
      title="District Geographical Analytics (Aggregate)"
      subtitle="Aggregated counts across Shivamogga district's 7 taluks — no personal driver data displayed."
      action={
        <div className="flex flex-wrap items-center gap-2">
          {openGeoInsightsCount > 0 && (
            <Link
              to="/dashboard#operational-insights"
              className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
            >
              {openGeoInsightsCount} operational insight(s) for review →
            </Link>
          )}
          <Badge variant="navy" dot={false}>
            <ShieldCheck className="h-3 w-3 mr-1 inline" aria-hidden="true" />
            Privacy-safe aggregates
          </Badge>
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            onClick={resetFilters}
          >
            Reset
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Privacy / Non-inference notice */}
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
          Aggregate operational summaries are for administrative monitoring and resource
          planning only. Discrepancy and anomaly counts represent observations requiring
          human verification and must <strong>not</strong> be used to infer criminality from
          geographical patterns.
        </p>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
          <Select
            label="Date range"
            value={datePreset}
            onChange={(e) => handlePresetChange(e.target.value as DateRangePreset)}
            options={[
              { value: 'all', label: 'All dates' },
              { value: 'today', label: 'Today' },
              { value: '7d', label: 'Last 7 days' },
              { value: '30d', label: 'Last 30 days' },
              { value: 'custom', label: 'Custom range' },
            ]}
          />
          <Input
            label="From"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setDatePreset('custom');
              setFromDate(e.target.value);
            }}
          />
          <Input
            label="To"
            type="date"
            value={toDate}
            onChange={(e) => {
              setDatePreset('custom');
              setToDate(e.target.value);
            }}
          />
          <Select
            label="Taluk"
            value={selectedTaluk}
            onChange={(e) => onSelectTaluk(e.target.value)}
            options={[
              { value: 'all', label: 'All 7 taluks' },
              ...SHIVAMOGGA_TALUKS.map((t) => ({ value: t, label: t })),
            ]}
          />
          <Select
            label="Checkpost"
            value={selectedCheckPostId ?? 'all'}
            onChange={(e) =>
              onSelectCheckPost(e.target.value === 'all' ? null : e.target.value)
            }
            options={[
              { value: 'all', label: 'All checkposts' },
              ...checkPosts.map((cp) => ({
                value: cp.id,
                label: cp.name.split(',')[0].trim(),
              })),
            ]}
          />
          <Select
            label="Event category"
            value={category}
            onChange={(e) => onCategoryChange(e.target.value as GeoEventCategory)}
            options={CATEGORY_OPTIONS}
          />
        </div>

        {/* Summary KPI strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-center">
          <div className="rounded-lg border border-slate-200 bg-white p-2.5">
            <p className="text-[10px] font-semibold text-slate-500">
              Inspections
            </p>
            <p className="text-xl font-bold text-navy-900 tabular-nums mt-0.5">
              {analytics.totals.inspectionsTotal}
            </p>
          </div>
          <div className="rounded-lg border border-red-200 bg-red-50/70 p-2.5">
            <p className="text-[10px] font-semibold text-red-800">
              Incidents (open)
            </p>
            <p className="text-xl font-bold text-red-800 tabular-nums mt-0.5">
              {analytics.totals.incidentsTotal}
              <span className="text-xs font-medium text-red-700 ml-1">
                ({analytics.totals.incidentsOpen})
              </span>
            </p>
          </div>
          <div className="rounded-lg border border-navy-100 bg-navy-50/70 p-2.5">
            <p className="text-[10px] font-semibold text-navy-800">
              Expected arrivals
            </p>
            <p className="text-xl font-bold text-navy-900 tabular-nums mt-0.5">
              {analytics.totals.expectedArrivals}
            </p>
          </div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-2.5">
            <p className="text-[10px] font-semibold text-emerald-800">
              Recorded arrivals
            </p>
            <p className="text-xl font-bold text-emerald-800 tabular-nums mt-0.5">
              {analytics.totals.recordedArrivals}
            </p>
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5">
            <p className="text-[10px] font-semibold text-amber-900">
              Route discrepancies
            </p>
            <p className="text-xl font-bold text-amber-800 tabular-nums mt-0.5">
              {analytics.totals.routeDiscrepancies}
            </p>
          </div>
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-2.5">
            <p className="text-[10px] font-semibold text-amber-900">
              Travel anomalies
            </p>
            <p className="text-xl font-bold text-amber-800 tabular-nums mt-0.5">
              {analytics.totals.travelTimeAnomalies}
            </p>
          </div>
        </div>

        {/* Side-by-side Recharts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-navy-900 mb-2">
              <BarChart3 className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
              Inspections by Taluk
            </p>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={talukChartData} margin={{ top: 6, right: 8, left: -18, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 10, fill: '#334155' }}
                    angle={-20}
                    textAnchor="end"
                    interval={0}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#334155' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="Cleared" stackId="a" fill="#059669" />
                  <Bar dataKey="Suspected" stackId="a" fill="#dc2626" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-navy-900 mb-2">
              <BarChart3 className="h-3.5 w-3.5 text-navy-700" aria-hidden="true" />
              Expected vs Recorded Arrivals &amp; Discrepancies
            </p>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={arrivalsChartData} margin={{ top: 6, right: 8, left: -18, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 10, fill: '#334155' }}
                    angle={-20}
                    textAnchor="end"
                    interval={0}
                  />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#334155' }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="Expected arrivals" fill="#1e3a6d" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Recorded arrivals" fill="#059669" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Discrepancies" fill="#d97706" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Taluk summary table */}
        <div className="w-full min-w-0 overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left">Taluk</th>
                <th className="px-2.5 py-2 text-right">Posts (Active)</th>
                <th className="px-2.5 py-2 text-right">Inspections</th>
                <th className="px-2.5 py-2 text-right">Incidents (Open)</th>
                <th className="px-2.5 py-2 text-right">Expected Arr.</th>
                <th className="px-2.5 py-2 text-right">Recorded Arr.</th>
                <th className="px-2.5 py-2 text-right">Route Disc.</th>
                <th className="px-3 py-2 text-right">TTAD Anom.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {analytics.byTaluk.map((t) => {
                const isSelected = selectedTaluk === t.taluk;
                return (
                  <tr
                    key={t.taluk}
                    onClick={() =>
                      onSelectTaluk(selectedTaluk === t.taluk ? 'all' : t.taluk)
                    }
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-navy-50 font-semibold' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="px-3 py-2 text-navy-900 font-medium whitespace-nowrap">
                      {t.taluk}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums text-slate-700">
                      {t.checkPostCount} ({t.activeCheckPostCount})
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums text-slate-900">
                      {t.inspectionsTotal}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums text-slate-900">
                      {t.incidentsTotal} ({t.incidentsOpen})
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums text-slate-700">
                      {t.expectedArrivals}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums text-emerald-800">
                      {t.recordedArrivals}
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums text-amber-800">
                      {t.routeDiscrepancies}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-amber-800">
                      {t.travelTimeAnomalies}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Checkpost volume summary */}
        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-600">
            Inspection Volume by Checkpost ({analytics.byCheckPost.length})
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {analytics.byCheckPost.map((stat) => {
              const cp = postNameMap.get(stat.checkPostId);
              const isSelected = selectedCheckPostId === stat.checkPostId;
              return (
                <button
                  key={stat.checkPostId}
                  type="button"
                  onClick={() =>
                    onSelectCheckPost(
                      isSelected ? null : stat.checkPostId
                    )
                  }
                  className={`text-left rounded-lg border p-2.5 text-xs transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-navy-700 bg-navy-50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <span className="font-semibold text-navy-900 line-clamp-1">
                      {stat.checkPostName.split(',')[0].trim()}
                    </span>
                    <Badge variant={cp?.status === 'active' ? 'active' : 'inactive'}>
                      {stat.taluk}
                    </Badge>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-600 tabular-nums">
                    <span>
                      Insp: <strong className="text-slate-900">{stat.inspectionsTotal}</strong>
                    </span>
                    <span>
                      Open inc: <strong className="text-red-700">{stat.incidentsOpen}</strong>
                    </span>
                    <span>
                      Disc: <strong className="text-amber-800">{stat.unresolvedDiscrepancies + stat.travelTimeAnomalies}</strong>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Card>
  );
}
