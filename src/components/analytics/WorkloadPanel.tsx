import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n, type TranslationKey } from '../../i18n';
import { useAppStore } from '../../store';
import { SHIVAMOGGA_TALUKS } from '../../types';
import type { PostWorkload } from '../../lib/workload';
import { istDateTime } from '../../lib/ist';
import { Card } from '../ui/Card';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { VoiceInput, appendSpoken } from '../voice/VoiceInput';
import type { useWorkload } from './useWorkload';

export const INTENSITY_COLOR = ['#e2e8f0', '#d8c89a', '#a08a4f', '#14243d'] as const;
export const intensityLabel = (i: number) => `wl.level${i}` as TranslationKey;

const cellColor = (count: number, max: number) =>
  count ? INTENSITY_COLOR[count / max > 2 / 3 ? 3 : count / max > 1 / 3 ? 2 : 1] : '#f1f5f9';

function RequestForm({ postId }: { postId: string }) {
  const { t } = useI18n();
  const submit = useAppStore((s) => s.submitReinforcementRequest);
  const [count, setCount] = useState('1');
  const [urgency, setUrgency] = useState<'normal' | 'high' | 'urgent'>('normal');
  const [duration, setDuration] = useState('Current shift');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="space-y-2 rounded-lg border border-slate-200 bg-white p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await submit({ checkPostId: postId, additionalOfficersNeeded: Number(count) || 1, urgency, expectedDuration: duration, reason });
          setReason('');
          setStatus({ ok: true, text: t('wl.requestSent') });
        } catch (err) {
          setStatus({ ok: false, text: err instanceof Error ? err.message : String(err) });
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-xs font-semibold text-navy-900">{t('wl.request')}</p>
      <div className="grid grid-cols-2 gap-2">
        <Input label={t('rf.countNeeded')} type="number" min={1} max={20} value={count} onChange={(e) => setCount(e.target.value)} />
        <Select
          label={t('rf.urgency')}
          value={urgency}
          onChange={(e) => setUrgency(e.target.value as typeof urgency)}
          options={[
            { value: 'normal', label: 'Normal' },
            { value: 'high', label: 'High' },
            { value: 'urgent', label: 'Urgent' },
          ]}
        />
      </div>
      <Input label={t('rf.duration')} required value={duration} onChange={(e) => setDuration(e.target.value)} />
      <Input label={t('rf.reason')} required value={reason} onChange={(e) => setReason(e.target.value)} />
      <VoiceInput onInsert={(s) => setReason((v) => appendSpoken(v, s))} />
      <div className="flex items-center justify-between gap-2">
        {status && (
          <p role={status.ok ? 'status' : 'alert'} className={`text-xs font-medium ${status.ok ? 'text-emerald-800' : 'text-red-700'}`}>
            {status.text}
          </p>
        )}
        <Button type="submit" size="sm" className="ml-auto" disabled={busy}>
          {t('wl.request')}
        </Button>
      </div>
    </form>
  );
}

function Details({ row }: { row: PostWorkload }) {
  const { t } = useI18n();
  const max = Math.max(1, ...Object.values(row.byDay));
  return (
    <div data-testid="workload-details" className="space-y-3 rounded-xl border border-slate-300 bg-slate-50 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-navy-900">{row.post.name}</h3>
        <Link className="font-semibold text-navy-800 underline" to={`/map?post=${row.post.id}`}>
          {t('dashboard.openMap')}
        </Link>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1">
        <dt className="text-slate-600">{t('wl.inspections')}</dt>
        <dd className="font-semibold">{row.total}</dd>
        <dt className="text-slate-600">{t('wl.staff')}</dt>
        <dd className="font-semibold">
          {row.staffing.available} / {row.staffing.required}
          {row.staffing.shortage > 0 && <span className="text-red-700"> · {t('wl.short', { n: row.staffing.shortage })}</span>}
          <span className="block font-normal text-slate-500">
            {t(row.staffing.basis === 'roster' ? 'wl.basisRoster' : 'wl.basisAssignments', { date: '' }).trim()}
          </span>
        </dd>
        <dt className="text-slate-600">{t('wl.congestion')}</dt>
        <dd className="font-semibold">
          {row.congestion ? `${t(`wl.cong.${row.congestion.level}`)} · ${istDateTime(row.congestion.at)} IST` : t('wl.noReport')}
        </dd>
        <dt className="text-slate-600">{t('wl.requests')}</dt>
        <dd className="font-semibold">{row.pendingRequests.length}</dd>
      </dl>
      {Object.keys(row.byDay).length > 0 && (
        <div>
          <p className="mb-1 font-semibold text-slate-700">{t('wl.daily')}</p>
          <ul className="space-y-1">
            {Object.entries(row.byDay)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([day, n]) => (
                <li key={day} className="flex items-center gap-2">
                  <span className="w-20 shrink-0 tabular-nums">{day}</span>
                  <span className="h-3 rounded-sm" style={{ width: `${(n / max) * 60}%`, background: cellColor(n, max) }} aria-hidden="true" />
                  <span className="tabular-nums">{n}</span>
                </li>
              ))}
          </ul>
        </div>
      )}
      <div>
        <p className="mb-1 font-semibold text-slate-700">
          {t('wl.incidents')} ({row.pendingIncidents.length})
        </p>
        <ul className="space-y-0.5">
          {row.pendingIncidents.slice(0, 5).map((i) => (
            <li key={i.id}>
              <Link className="text-navy-800 underline" to={`/incidents/${i.id}`}>
                {i.id} · {i.category} · {i.status}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <RequestForm key={row.post.id} postId={row.post.id} />
    </div>
  );
}

export function WorkloadPanel({
  workload,
  selectedId,
  onSelect,
  compact = false,
}: {
  workload: ReturnType<typeof useWorkload>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Sidebar layout for the map: filters and a list, without the hour grid. */
  compact?: boolean;
}) {
  const { t } = useI18n();
  const { rows, filter, setFilter, data } = workload;
  const stations = [...new Set(data.checkPosts.map((p) => p.policeStation))].sort();
  const maxHour = Math.max(1, ...rows.flatMap((r) => r.byHour));
  const selected = rows.find((r) => r.post.id === selectedId);
  const set = (patch: Partial<typeof filter>) => setFilter((f) => ({ ...f, ...patch }));

  const badges = (row: PostWorkload) => (
    <>
      {row.overloaded && <Badge variant="red">{t('wl.overloaded')}</Badge>}
      {row.staffing.shortage > 0 && <Badge variant="amber">{t('wl.short', { n: row.staffing.shortage })}</Badge>}
      {row.congestion && row.congestion.level !== 'none' && (
        <Badge variant="pending">
          {t('wl.congestion')}: {t(`wl.cong.${row.congestion.level}`)}
        </Badge>
      )}
    </>
  );

  return (
    <Card title={t('wl.title')} subtitle={t('wl.sub')} data-testid="workload-panel">
      <div className="space-y-3">
        <div className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-5'}`}>
          <Input label={t('wl.from')} type="date" value={filter.from} max={filter.to} onChange={(e) => e.target.value && set({ from: e.target.value })} />
          <Input label={t('wl.to')} type="date" value={filter.to} min={filter.from} onChange={(e) => e.target.value && set({ to: e.target.value })} />
          <Select
            label={t('wl.shift')}
            value={filter.shiftId}
            onChange={(e) => set({ shiftId: e.target.value })}
            options={[{ value: 'all', label: t('wl.allShifts') }, ...data.shiftDefinitions.map((s) => ({ value: s.id, label: s.name }))]}
          />
          <Select
            label={t('wl.station')}
            value={filter.station}
            onChange={(e) => set({ station: e.target.value })}
            options={[{ value: 'all', label: t('wl.allStations') }, ...stations.map((s) => ({ value: s, label: s }))]}
          />
          <Select
            label={t('wl.taluk')}
            value={filter.taluk}
            onChange={(e) => set({ taluk: e.target.value })}
            options={[{ value: 'all', label: t('wl.allTaluks') }, ...SHIVAMOGGA_TALUKS.map((s) => ({ value: s, label: s }))]}
          />
        </div>

        <ul className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600" aria-label={t('wl.intensity')}>
          {[0, 1, 2, 3].map((i) => (
            <li key={i} className="flex items-center gap-1">
              <span className="h-3 w-3 rounded-sm border border-slate-300" style={{ background: INTENSITY_COLOR[i] }} aria-hidden="true" />
              {t(intensityLabel(i))}
            </li>
          ))}
        </ul>

        {rows.length === 0 && <p className="text-xs text-slate-600">{t('wl.empty')}</p>}

        {compact ? (
          <ul className="space-y-1.5">
            {rows.map((row) => (
              <li key={row.post.id}>
                <button
                  type="button"
                  onClick={() => onSelect(row.post.id)}
                  aria-pressed={row.post.id === selectedId}
                  className={`w-full cursor-pointer rounded-lg border p-2 text-left text-xs ${row.post.id === selectedId ? 'border-navy-900 bg-navy-50' : 'border-slate-200 bg-white'}`}
                >
                  <span className="flex items-center gap-2">
                    <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: INTENSITY_COLOR[row.intensity] }} aria-hidden="true" />
                    <span className="min-w-0 flex-1 font-semibold text-navy-900">{row.post.name}</span>
                    <span className="tabular-nums">{row.total}</span>
                  </span>
                  <span className="mt-1 flex flex-wrap gap-1">{badges(row)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          rows.length > 0 && (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[760px] border-separate border-spacing-0.5 text-[11px]">
                <caption className="pb-1 text-left text-xs font-semibold text-slate-700">{t('wl.hourly')}</caption>
                <thead>
                  <tr className="text-slate-500">
                    <th scope="col" className="text-left font-semibold">{t('wl.post')}</th>
                    {rows[0].byHour.map((_, h) => (
                      <th key={h} scope="col" className="w-4 font-normal tabular-nums">{h % 3 === 0 ? String(h).padStart(2, '0') : <span className="sr-only">{h}</span>}</th>
                    ))}
                    <th scope="col" className="px-1 text-right font-semibold">{t('wl.inspections')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.post.id}>
                      <th scope="row" className="max-w-[260px] pr-2 text-left font-normal">
                        <button type="button" onClick={() => onSelect(row.post.id)} aria-pressed={row.post.id === selectedId} className="cursor-pointer text-left font-semibold text-navy-900 underline-offset-2 hover:underline">
                          {row.post.name}
                        </button>
                        <span className="flex flex-wrap gap-1">{badges(row)}</span>
                      </th>
                      {row.byHour.map((n, h) => (
                        <td key={h} className="h-6 rounded-sm" style={{ background: cellColor(n, maxHour) }} title={`${String(h).padStart(2, '0')}:00 · ${n}`}>
                          <span className="sr-only">{n}</span>
                        </td>
                      ))}
                      <td className="px-1 text-right font-bold tabular-nums">{row.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
        <p className="text-[11px] text-slate-500">{t('wl.overloadRule')}</p>
        {selected && <Details row={selected} />}
      </div>
    </Card>
  );
}
