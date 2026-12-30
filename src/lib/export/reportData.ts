/**
 * Turns already-filtered records into one report model. Every figure and chart is counted from the
 * rows listed in the same file, so totals agree across Excel and PDF.
 */
import type { CheckPost, Incident, Inspection, JourneyAlert, ReinforcementRequest, SeizureItemRecord, TravelTimeAnomaly } from '../../types';
import type { TranslationKey } from '../../i18n/en';
import type { PostWorkload } from '../workload';
import { istDate } from '../ist';
import { addDaysToIsoDate } from '../deploymentEngine';
import { parseIncidentReviewSummary } from '../../components/command/commandUtils';
import { violationIssues } from '../../types';
import type { ReportModel } from './model';

export interface ReportRecords {
  checkPosts: CheckPost[]; // the posts the filters allow
  inspections: Inspection[];
  incidents: Incident[];
  seizures: SeizureItemRecord[];
  alerts: JourneyAlert[];
  anomalies: TravelTimeAnomaly[];
  requests: ReinforcementRequest[];
  workload: PostWorkload[];
}
export interface ReportContext {
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  categoryLabel: (v: Incident['category']) => string;
  statusLabel: (v: Incident['status']) => string;
  resultLabel: (v: 'cleared' | 'suspected') => string;
  vehicleTypeLabel: (v: Inspection['vehicleType']) => string;
  dispositionLabel: (v: SeizureItemRecord['disposition']) => string;
  officerName: (id: string) => string;
  synthetic: boolean;
}
export interface ReportHead {
  fileBase: string;
  title: string;
  from: string;
  to: string;
  filters: [string, string][];
  summary?: string[];
}

const count = <T>(items: T[], key: (item: T) => string): [string, number][] => {
  const map = new Map<string, number>();
  for (const item of items) map.set(key(item), (map.get(key(item)) ?? 0) + 1);
  return [...map].sort((a, b) => b[1] - a[1]);
};

export function buildReportModel(head: ReportHead, data: ReportRecords, ctx: ReportContext): ReportModel {
  const { t } = ctx;
  const postName = new Map(data.checkPosts.map((p) => [p.id, p.name]));
  const at = (id: string) => postName.get(id) ?? id;
  const issuesOf = (i: Inspection) => violationIssues(i.issues);
  const confirmed = (i: Incident) => i.status === 'closed' && parseIncidentReviewSummary(i).latestClosure?.disposition === 'confirmed_violation';
  const single = (title: string, type: ReportModel['charts'][number]['type'], pairs: [string, number][], seriesName = t('ex.count')) => ({
    type, title, categories: pairs.map((p) => p[0]), series: [{ name: seriesName, values: pairs.map((p) => p[1]) }],
  });

  const known = data.inspections.filter((i) => i.cashCheckStatus !== 'not_checked' && i.cashAmount !== null && i.cashAmount !== undefined);
  const cashByPost = count(known.filter((i) => Number(i.cashAmount) > 0), (i) => i.checkPostId)
    .map(([id]) => [at(id), known.filter((i) => i.checkPostId === id).reduce((s, i) => s + Number(i.cashAmount), 0)] as [string, number]);

  // Daily trend: every day of the range, including days with no inspections.
  const days = data.inspections.map((i) => istDate(i.createdAt)).sort();
  const first = head.from || days[0];
  const last = head.to || days[days.length - 1];
  const trend: [string, number][] = [];
  if (first && last) {
    for (let d = first, n = 0; d <= last && n < 400; d = addDaysToIsoDate(d, 1), n++) trend.push([d, days.filter((x) => x === d).length]);
  }

  // 'None declared' is the quick form's placeholder, not an observation of goods.
  const goods = data.inspections.filter((i) => i.goods?.trim() && i.goods.trim() !== 'None declared');
  const units = new Map<string, { category: string; unit: string; disposition: string; items: number; quantity: number; value: number; unvalued: number }>();
  for (const s of data.seizures) {
    // Quantities are only added within one category, unit and disposition.
    const key = [s.itemCategory, s.unit, s.disposition].join('|');
    const row = units.get(key) ?? { category: ctx.categoryLabel(s.itemCategory), unit: s.unit, disposition: ctx.dispositionLabel(s.disposition), items: 0, quantity: 0, value: 0, unvalued: 0 };
    row.items += 1;
    row.quantity += s.quantity;
    if (s.reportedAmountOrValue === undefined) row.unvalued += 1;
    else row.value += s.reportedAmountOrValue;
    units.set(key, row);
  }
  const valueOf = (match: (s: SeizureItemRecord) => boolean) => data.seizures.filter(match).reduce((s, x) => s + (x.reportedAmountOrValue ?? 0), 0);
  const staffed = data.workload.filter((w) => w.staffing.required > 0 || w.staffing.available > 0);
  const outcome = (i: Inspection): 'cleared' | 'suspected' => (i.result === 'suspected' ? 'suspected' : 'cleared');
  const suspected = data.inspections.filter((i) => outcome(i) === 'suspected').length;

  return {
    fileBase: head.fileBase,
    brand: t('ex.brand'),
    title: head.title,
    period: head.from || head.to ? `${head.from || '…'} – ${head.to || '…'}` : t('ex.allTime'),
    generatedAt: `${new Date(Date.now() + 19_800_000).toISOString().slice(0, 16).replace('T', ' ')} IST`,
    notice: t(ctx.synthetic ? 'ex.noticeSynthetic' : 'ex.noticeLive'),
    filters: head.filters,
    kpis: [
      { label: t('ex.kpiInspections'), value: data.inspections.length },
      { label: ctx.resultLabel('suspected'), value: suspected },
      { label: t('ex.kpiIncidents'), value: data.incidents.length },
      { label: t('ex.kpiConfirmed'), value: data.incidents.filter(confirmed).length },
      { label: t('ex.kpiCash'), value: known.reduce((s, i) => s + Number(i.cashAmount), 0), kind: 'money' },
      { label: t('ex.kpiCashUnknown'), value: data.inspections.length - known.length },
      { label: t('ex.kpiDetained'), value: valueOf((s) => s.disposition === 'detained' || s.disposition === 'referred_for_examination'), kind: 'money' },
      { label: t('ex.kpiSeized'), value: valueOf((s) => s.disposition === 'seized' && s.authorizationStatus === 'authorized'), kind: 'money' },
      { label: t('ex.kpiAlerts'), value: data.alerts.length + data.anomalies.length },
    ],
    summary: head.summary ?? [],
    charts: [
      single(t('ex.chVehicles'), 'pie', count(data.inspections, (i) => ctx.vehicleTypeLabel(i.vehicleType))),
      single(t('ex.chOutcomes'), 'doughnut', count(data.inspections, (i) => ctx.resultLabel(outcome(i)))),
      single(t('ex.chResolution'), 'doughnut', count(data.incidents, (i) => ctx.statusLabel(i.status))),
      single(t('ex.chByPost'), 'bar', count(data.inspections, (i) => at(i.checkPostId))),
      single(t('ex.chByCategory'), 'column', count(data.incidents, (i) => ctx.categoryLabel(i.category))),
      single(t('ex.chTrend'), 'line', trend),
      single(t('ex.chCash'), 'bar', cashByPost, t('ex.rupees')),
      {
        type: 'stacked', title: t('ex.chStaffing'), categories: staffed.map((w) => w.post.name),
        series: [
          { name: t('ex.staffAvailable'), values: staffed.map((w) => Math.min(w.staffing.available, w.staffing.required || w.staffing.available)) },
          { name: t('ex.staffShort'), values: staffed.map((w) => w.staffing.shortage) },
        ],
      },
      single(t('ex.chRequests'), 'bar', count(data.requests, (r) => at(r.checkPostId))),
      single(t('ex.chJourney'), 'column', count([...data.alerts.map((a) => a.alertType as string), ...data.anomalies.map((a) => a.anomalyType as string)], (x) => x.replaceAll('_', ' '))),
    ],
    tables: [
      {
        name: t('ex.recordsSheet'),
        columns: [
          { header: t('ex.ref'), width: 18 }, { header: t('ex.date'), kind: 'datetime' }, { header: t('common.checkPost'), width: 30 },
          { header: t('ex.officer'), width: 20 }, { header: t('ex.vehicle'), width: 16 }, { header: t('ex.vehicleType'), width: 14 },
          { header: t('ex.outcome'), width: 14 }, { header: t('ex.kpiCash'), kind: 'money' }, { header: t('ex.goods'), width: 26 }, { header: t('ex.issues'), width: 20 },
        ],
        rows: [...data.inspections].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map((i) => [
          i.refNo, i.createdAt, at(i.checkPostId), ctx.officerName(i.officerId), i.vehicleNo, ctx.vehicleTypeLabel(i.vehicleType), ctx.resultLabel(outcome(i)),
          i.cashCheckStatus === 'not_checked' ? null : i.cashAmount ?? null, i.goods?.trim() || null, issuesOf(i).map((x) => ctx.categoryLabel(x)).join(', ') || null,
        ]),
      },
      {
        name: t('ex.incidentsSheet'),
        columns: [
          { header: t('ex.ref'), width: 18 }, { header: t('ex.date'), kind: 'datetime' }, { header: t('common.checkPost'), width: 30 },
          { header: t('common.category'), width: 16 }, { header: t('ex.status'), width: 18 }, { header: t('ex.kpiConfirmed'), width: 12 }, { header: t('ex.description'), width: 46 },
        ],
        rows: data.incidents.map((i) => [i.id, i.createdAt, at(i.checkPostId), ctx.categoryLabel(i.category), ctx.statusLabel(i.status), confirmed(i) ? t('ex.yes') : t('ex.no'), i.description]),
      },
      {
        name: t('ex.seizureSheet'),
        columns: [
          { header: t('common.category'), width: 18 }, { header: t('ex.disposition'), width: 24 }, { header: t('ex.items'), kind: 'int' },
          { header: t('ex.quantity'), kind: 'int' }, { header: t('ex.unit'), width: 12 }, { header: t('ex.value'), kind: 'money' }, { header: t('ex.unvalued'), kind: 'int' },
        ],
        rows: [...units.values()].map((u) => [u.category, u.disposition, u.items, u.quantity, u.unit, u.value, u.unvalued]),
      },
      {
        name: t('ex.goodsSheet'),
        columns: [{ header: t('ex.ref'), width: 18 }, { header: t('common.checkPost'), width: 30 }, { header: t('ex.goods'), width: 50 }],
        rows: goods.map((i) => [i.refNo, at(i.checkPostId), i.goods]),
      },
      {
        name: t('ex.staffingSheet'),
        columns: [
          { header: t('common.checkPost'), width: 34 }, { header: t('ex.required'), kind: 'int' }, { header: t('ex.staffAvailable'), kind: 'int' },
          { header: t('ex.staffShort'), kind: 'int' }, { header: t('ex.basis'), width: 16 },
        ],
        rows: staffed.map((w) => [w.post.name, w.staffing.required, w.staffing.available, w.staffing.shortage, t(w.staffing.basis === 'roster' ? 'ex.basisRoster' : 'ex.basisAssignments')]),
      },
    ],
    method: [t('ex.methodCounts'), t('ex.methodCash'), t('ex.methodSeizure'), t('ex.methodStaff'), t('ex.methodTrend')],
    labels: {
      summarySheet: t('ex.summarySheet'), chartSheet: t('ex.chartSheet'), kpi: t('ex.kpi'), value: t('ex.value'), category: t('ex.category'),
      filters: t('ex.filters'), generated: t('ex.generated'), period: t('ex.period'), summary: t('ex.summary'), method: t('ex.method'), empty: t('ex.empty'), page: t('ex.page'),
    },
  };
}
