import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Printer, RefreshCw } from 'lucide-react';
import { useI18n, type TranslationKey } from '../i18n';
import { useAppStore } from '../store';
import { isBackendMode } from '../config/env';
import { refreshWorkspace } from '../lib/backendStore';
import { computeBriefing, type Ref } from '../lib/briefing';
import { computeWorkload } from '../lib/workload';
import { istDate, istDateTime } from '../lib/ist';
import { addDaysToIsoDate } from '../lib/deploymentEngine';
import { downloadCsv } from '../components/command/commandUtils';
import { ExportButtons, useReportContext } from '../components/export/ExportButtons';
import { useNow, useWorkloadData } from '../components/analytics/useWorkload';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';

type Range = 'daily' | 'weekly' | 'custom';

export function BriefingPage() {
  const { t } = useI18n();
  const data = useWorkloadData();
  const seizureItems = useAppStore((s) => s.seizureItems);
  const journeys = useAppStore((s) => s.journeys);
  const journeyAlerts = useAppStore((s) => s.journeyAlerts);
  const travelTimeAnomalies = useAppStore((s) => s.travelTimeAnomalies);
  const [now, refreshNow] = useNow();
  const today = istDate(now);
  const [range, setRange] = useState<Range>('daily');
  const [day, setDay] = useState(() => istDate(new Date()));
  const [customFrom, setCustomFrom] = useState(() => addDaysToIsoDate(istDate(new Date()), -29));
  const [refreshError, setRefreshError] = useState('');
  const reportContext = useReportContext();

  const from = range === 'daily' ? day : range === 'weekly' ? addDaysToIsoDate(day, -6) : customFrom;
  const to = day;
  const valid = from <= to;

  const briefing = useMemo(() => {
    if (!valid) return null;
    const workload = computeWorkload(data, { from, to, shiftId: 'all', station: 'all', taluk: 'all' }, now);
    return computeBriefing(
      { ...data, seizureItems, journeys, journeyAlerts, travelTimeAnomalies, workload },
      from,
      to,
      now
    );
    // The store replaces an array when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.checkPosts, data.inspections, data.incidents, data.officerAssignments, data.reinforcementRequests, data.weeklyRosters, data.rosterAssignments, data.shiftDefinitions, data.roleRequirements, data.coordMessages, seizureItems, journeys, journeyAlerts, travelTimeAnomalies, from, to, valid, now]);

  const refresh = async () => {
    setRefreshError('');
    try {
      if (isBackendMode()) await refreshWorkspace();
      refreshNow();
    } catch (err) {
      setRefreshError(err instanceof Error ? err.message : String(err));
    }
  };

  const metrics: { key: string; value: number; refs?: Ref[] }[] = briefing
    ? [
        { key: 'activePosts', value: briefing.activePosts.length, refs: briefing.activePosts },
        { key: 'inactivePosts', value: briefing.inactivePosts.length, refs: briefing.inactivePosts },
        { key: 'inspections', value: briefing.inspections.length, refs: briefing.inspections },
        { key: 'previous', value: briefing.previousInspections },
        { key: 'reported', value: briefing.incidentsReported.length, refs: briefing.incidentsReported },
        { key: 'confirmed', value: briefing.incidentsConfirmed.length, refs: briefing.incidentsConfirmed },
        { key: 'priority', value: briefing.priorityOpen.length, refs: briefing.priorityOpen },
        { key: 'cash', value: briefing.cashObservations.length, refs: briefing.cashObservations },
        { key: 'goods', value: briefing.goodsObservations.length, refs: briefing.goodsObservations },
        { key: 'seizures', value: briefing.seizures.length, refs: briefing.seizures },
        { key: 'waiting', value: briefing.awaitingAuthorization.length, refs: briefing.awaitingAuthorization },
        { key: 'discrepancies', value: briefing.discrepancies.length, refs: briefing.discrepancies },
        { key: 'anomalies', value: briefing.anomalies.length, refs: briefing.anomalies },
        {
          key: 'shortages',
          value: briefing.shortages.length,
          refs: briefing.shortages.map((s) => ({ id: s.post.id, label: `${s.post.name} · -${s.shortage}`, to: `/map?post=${s.post.id}` })),
        },
        { key: 'requests', value: briefing.pendingRequests.length, refs: briefing.pendingRequests },
      ]
    : [];
  const label = (key: string) => t(`br.m.${key}` as TranslationKey);

  const sentences = briefing
    ? [
        t('br.s.posts', { active: briefing.activePosts.length, inactive: briefing.inactivePosts.length }),
        t('br.s.inspections', { n: briefing.inspections.length, prev: briefing.previousInspections }),
        t('br.s.incidents', { reported: briefing.incidentsReported.length, confirmed: briefing.incidentsConfirmed.length, priority: briefing.priorityOpen.length }),
        t('br.s.cash', { n: briefing.cashObservations.length, total: briefing.cashKnownTotal.toLocaleString('en-IN'), unknown: briefing.cashUnknownCount }),
        t('br.s.goods', { n: briefing.goodsObservations.length, seizures: briefing.seizures.length, waiting: briefing.awaitingAuthorization.length }),
        t('br.s.journeys', { d: briefing.discrepancies.length, a: briefing.anomalies.length }),
        t('br.s.staff', { n: briefing.shortages.length, r: briefing.pendingRequests.length }),
      ]
    : [];

  const exportCsv = () => {
    if (!briefing) return;
    downloadCsv(
      `briefing-${briefing.from}-to-${briefing.to}.csv`,
      ['Section', 'Item', 'Value', 'Record'],
      [
        ['Period', 'IST', `${briefing.from} to ${briefing.to}`, ''],
        ...sentences.map((s) => ['Summary', s, '', '']),
        ...metrics.map((m) => ['Metric', label(m.key), String(m.value), '']),
        ...briefing.actions.map((a) => ['Follow-up', t(`br.a.${a.code}` as TranslationKey, { n: a.count }), String(a.count), '']),
        ...briefing.inspectionsByPost.map((r) => ['Inspections by check post', r.post.name, String(r.current), `previous ${r.previous}`]),
        ...metrics.flatMap((m) => (m.refs ?? []).map((r) => ['Record', label(m.key), r.label, r.id])),
      ]
    );
  };

  const buildExport = async () => {
    const { buildReportModel } = await import('../lib/export/reportData');
    const period = (iso: string) => istDate(iso) >= from && istDate(iso) <= to;
    return buildReportModel(
      { fileBase: `ecp-briefing-${from}-to-${to}`, title: t('br.title'), from, to, filters: [[t('common.checkPost'), t('common.all')]], summary: sentences },
      {
        checkPosts: data.checkPosts,
        inspections: data.inspections.filter((i) => period(i.createdAt)),
        incidents: data.incidents.filter((i) => period(i.createdAt)),
        seizures: seizureItems.filter((s) => period(s.recordedAt)),
        alerts: journeyAlerts.filter((a) => period(a.observedAt)),
        anomalies: travelTimeAnomalies.filter((a) => period(a.actualArrivalAt)),
        requests: data.reinforcementRequests.filter((r) => period(r.requestedAt)),
        workload: computeWorkload(data, { from, to, shiftId: 'all', station: 'all', taluk: 'all' }, now),
      },
      reportContext
    );
  };

  const links = (refs: Ref[]) => (
    <ul className="mt-1 space-y-0.5">
      {refs.slice(0, 50).map((r) => (
        <li key={r.id}>
          <Link className="text-navy-800 underline underline-offset-2" to={r.to}>
            {r.label}
          </Link>
        </li>
      ))}
      {refs.length > 50 && <li className="text-slate-500">+ {refs.length - 50} (CSV)</li>}
    </ul>
  );

  return (
    <div className="space-y-4" data-testid="briefing">
      <PageHeader
        title={t('br.title')}
        subtitle={t('br.sub')}
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="h-4 w-4" />} onClick={() => void refresh()}>
              {t('br.refresh')}
            </Button>
            <Button variant="secondary" size="sm" leftIcon={<Download className="h-4 w-4" />} onClick={exportCsv} disabled={!briefing}>
              {t('br.csv')}
            </Button>
            <ExportButtons build={buildExport} disabled={!briefing} />
            <Button size="sm" leftIcon={<Printer className="h-4 w-4" />} onClick={() => window.print()} disabled={!briefing}>
              {t('br.print')}
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-semibold">
          {(['daily', 'weekly', 'custom'] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
              className={`cursor-pointer rounded-lg px-4 py-2 ${range === r ? 'bg-navy-900 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
            >
              {t(`br.${r}`)}
            </button>
          ))}
        </div>
        {range === 'custom' && <Input label={t('wl.from')} type="date" value={customFrom} max={day} onChange={(e) => e.target.value && setCustomFrom(e.target.value)} />}
        <Input label={t('wl.to')} type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} />
      </div>

      {refreshError && <p role="alert" className="text-sm font-medium text-red-700">{refreshError}</p>}
      {!briefing && <p role="alert" className="text-sm font-medium text-red-700">{t('br.badRange')}</p>}

      {briefing && (
        <>
          <Card title={t('br.summary')} subtitle={t('br.period', { from: briefing.from, to: briefing.to, pfrom: briefing.previousFrom, pto: briefing.previousTo })}>
            <ul className="space-y-1.5 text-sm text-slate-800">
              {sentences.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] text-slate-500">{t('br.generated', { time: istDateTime(now.toISOString()) })}</p>
          </Card>

          <Card title={t('br.actions')}>
            {briefing.actions.length === 0 ? (
              <p className="text-sm text-slate-600">{t('br.noActions')}</p>
            ) : (
              <ol className="list-decimal space-y-2 pl-5 text-sm">
                {briefing.actions.map((a) => (
                  <li key={a.code}>
                    <details>
                      <summary className="cursor-pointer font-medium text-slate-900">{t(`br.a.${a.code}` as TranslationKey, { n: a.count })}</summary>
                      <div className="text-xs">{links(a.refs)}</div>
                    </details>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={t('br.records')}>
              <ul className="divide-y divide-slate-100 text-sm">
                {metrics.map((m) => (
                  <li key={m.key} className="py-1.5">
                    {m.refs?.length ? (
                      <details>
                        <summary className="flex cursor-pointer justify-between gap-3">
                          <span>{label(m.key)}</span>
                          <span className="font-bold tabular-nums">{m.value}</span>
                        </summary>
                        <div className="text-xs">{links(m.refs)}</div>
                      </details>
                    ) : (
                      <p className="flex justify-between gap-3">
                        <span>{label(m.key)}</span>
                        <span className="font-bold tabular-nums">{m.value}</span>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
            <Card title={t('br.byPost')}>
              <ul className="divide-y divide-slate-100 text-sm">
                {briefing.inspectionsByPost.map((r) => (
                  <li key={r.post.id} className="flex justify-between gap-3 py-1.5">
                    <Link className="underline underline-offset-2" to={`/map?post=${r.post.id}`}>
                      {r.post.name}
                    </Link>
                    <span className="shrink-0 tabular-nums">
                      <strong>{r.current}</strong> / {r.previous}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
