/** Step-by-step reconstruction of one journey from the checkpoint records the reader may see. */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Polyline, Marker, Tooltip, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { History, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useI18n, type TranslationKey } from '../../i18n';
import { useAppStore, normalizeVehicleNo } from '../../store';
import { buildReplay } from '../../lib/replay';
import { getEffectiveJourneyStatus, formatDurationMinutes, JOURNEY_STATUS_META } from '../../lib/journeyEngine';
import { ROUTE_SOURCE_META } from '../../lib/travelTimeEngine';
import { istDateTime } from '../../lib/ist';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { JourneyTimeline } from './JourneyTimeline';

const SPEEDS = [0.5, 1, 2, 4];
const STEP_MS = 2000;

function Follow({ points, current }: { points: [number, number][]; current?: [number, number] }) {
  const map = useMap();
  const key = JSON.stringify(points);
  useEffect(() => {
    const id = window.setTimeout(() => {
      map.invalidateSize();
      if (points.length) map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 12 });
    }, 80);
    return () => window.clearTimeout(id);
    // Refit only when the set of checkpoints changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  useEffect(() => {
    if (current && !map.getBounds().contains(current)) map.panTo(current);
  }, [map, current]);
  return null;
}

const marker = (n: number, active: boolean) =>
  L.divIcon({
    className: '',
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div style="width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 12px system-ui;border:3px solid ${active ? '#b59a57' : '#fff'};background:#14243d;color:#fff;box-shadow:0 1px 4px rgba(0,0,0,.4)">${n}</div>`,
  });

function ReplayBody() {
  const { t } = useI18n();
  const journeys = useAppStore((s) => s.journeys);
  const events = useAppStore((s) => s.journeyEvents);
  const legs = useAppStore((s) => s.journeyLegs);
  const checkPosts = useAppStore((s) => s.checkPosts);
  const users = useAppStore((s) => s.users);
  const inspections = useAppStore((s) => s.inspections);
  const incidents = useAppStore((s) => s.incidents);
  const [query, setQuery] = useState('');
  const [journeyId, setJourneyId] = useState('');
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  const posts = useMemo(() => new Map(checkPosts.map((p) => [p.id, p])), [checkPosts]);
  const name = (id: string | null | undefined) => (id ? posts.get(id)?.name ?? id : '—');
  const matches = useMemo(() => {
    const q = normalizeVehicleNo(query);
    return journeys
      .filter((j) => !q || normalizeVehicleNo(j.vehicleNumber).includes(q))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, [journeys, query]);
  const journey = matches.find((j) => j.id === journeyId) ?? matches[0];
  const replay = useMemo(() => (journey ? buildReplay(journey, events, legs) : null), [journey, events, legs]);
  const total = replay?.visits.length ?? 0;
  const at = Math.min(step, Math.max(0, total - 1));

  useEffect(() => {
    setStep(0);
    setPlaying(false);
  }, [journey?.id]);
  useEffect(() => {
    if (!playing) return;
    if (at >= total - 1) {
      setPlaying(false);
      return;
    }
    const id = window.setTimeout(() => setStep(at + 1), STEP_MS / speed);
    return () => window.clearTimeout(id);
  }, [playing, at, total, speed]);

  const point = (id: string): [number, number] | undefined => {
    const p = posts.get(id);
    return p ? [p.lat, p.lng] : undefined;
  };
  const line = (ids: string[]) => ids.map(point).filter((p): p is [number, number] => Boolean(p));

  const visit = replay?.visits[at];
  const inspection = visit ? inspections.find((i) => i.id === visit.inspectionId) : undefined;
  const linked = visit ? incidents.filter((i) => i.inspectionId === visit.inspectionId) : [];
  const explanations = visit ? [...new Set(visit.events.map((e) => e.explanation).filter(Boolean))] : [];
  const observed = replay ? line(replay.visits.slice(0, at + 1).map((v) => v.checkpostId)) : [];
  const expected = replay ? line(replay.expected) : [];
  const allPoints = replay ? line([...replay.expected, ...replay.visits.map((v) => v.checkpostId)]) : [];
  const status = journey ? getEffectiveJourneyStatus(journey) : undefined;

  return (
    <div className="space-y-3" data-testid="journey-replay">
      <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">{t('rp.sub')}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input label={t('rp.search')} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="KA 14 AB 1234" />
        <Select
          label={t('rp.journey')}
          value={journey?.id ?? ''}
          onChange={(e) => setJourneyId(e.target.value)}
          options={matches.map((j) => ({ value: j.id, label: `${j.displayVehicleNumber ?? j.vehicleNumber} · ${istDateTime(j.startedAt)}` }))}
        />
      </div>

      {!journey || !replay ? (
        <p role="status" className="text-sm text-slate-600">{t('rp.none')}</p>
      ) : (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-slate-600">{t('rp.origin')}</dt>
            <dd className="font-semibold">{journey.origin}</dd>
            <dt className="text-slate-600">{t('rp.destination')}</dt>
            <dd className="font-semibold">
              {journey.declaredDestination}
              {status && <span className="ml-2 font-medium text-navy-800">{JOURNEY_STATUS_META[status].label}</span>}
            </dd>
            <dt className="text-slate-600">{t('rp.expected')}</dt>
            <dd>{replay.expected.map(name).join(' → ')}</dd>
            <dt className="text-slate-600">{t('rp.observed')}</dt>
            <dd>{replay.visits.map((v) => name(v.checkpostId)).join(' → ') || '—'}</dd>
          </dl>

          <div className="h-64 overflow-hidden rounded-xl border border-slate-300 sm:h-80">
            <MapContainer center={[13.93, 75.57]} zoom={10} className="h-full w-full">
              <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap contributors" />
              <Follow points={allPoints} current={visit ? point(visit.checkpostId) : undefined} />
              {expected.length > 1 && <Polyline positions={expected} pathOptions={{ color: '#8a6d1d', weight: 3, dashArray: '4 8' }} />}
              {observed.length > 1 && <Polyline positions={observed} pathOptions={{ color: '#14243d', weight: 4 }} />}
              {replay.visits.slice(0, at + 1).map((v, i) => {
                const p = point(v.checkpostId);
                return p ? (
                  <Marker key={`${v.checkpostId}-${i}`} position={p} icon={marker(i + 1, i === at)} zIndexOffset={i === at ? 1000 : i}>
                    <Tooltip>
                      {i + 1}. {name(v.checkpostId)} · {istDateTime(v.observedAt)} IST
                    </Tooltip>
                  </Marker>
                ) : null;
              })}
            </MapContainer>
          </div>
          <p className="flex flex-wrap gap-x-4 text-[11px] text-slate-600">
            <span>{t('rp.legendObserved')}</span>
            <span>{t('rp.legendExpected')}</span>
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" aria-label={t('rp.back')} disabled={at === 0} onClick={() => { setPlaying(false); setStep(at - 1); }}>
              <SkipBack className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={total < 2}
              leftIcon={playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              onClick={() => {
                if (!playing && at >= total - 1) setStep(0);
                setPlaying(!playing);
              }}
            >
              {playing ? t('rp.pause') : t('rp.play')}
            </Button>
            <Button type="button" variant="secondary" size="sm" aria-label={t('rp.next')} disabled={at >= total - 1} onClick={() => { setPlaying(false); setStep(at + 1); }}>
              <SkipForward className="h-4 w-4" />
            </Button>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              {t('rp.speed')}
              <select className="rounded-md border border-slate-300 bg-white px-2 py-1.5" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>{s}×</option>
                ))}
              </select>
            </label>
            <span role="status" className="ml-auto text-xs font-semibold text-navy-900">
              {t('rp.step', { n: total ? at + 1 : 0, total })}
            </span>
          </div>

          {visit && (
            <div data-testid="replay-visit" className="space-y-1.5 rounded-xl border border-slate-300 bg-slate-50 p-3 text-xs">
              <p className="text-sm font-bold text-navy-900">
                {at + 1}. {name(visit.checkpostId)}
              </p>
              <p>
                {istDateTime(visit.observedAt)} IST
                {visit.events.some((e) => e.eventType === 'ROUTE_DISCREPANCY') && (
                  <span className="ml-2 font-semibold text-red-700">{t('rp.discrepancy')}</span>
                )}
              </p>
              <p>
                {t('rp.inspection')}:{' '}
                {inspection ? (
                  <Link className="font-semibold text-navy-800 underline" to={`/history?ref=${encodeURIComponent(inspection.refNo)}`}>
                    {inspection.refNo} · {istDateTime(inspection.createdAt)} IST
                  </Link>
                ) : (
                  t('rp.noInspection')
                )}
              </p>
              {explanations.length > 0 && (
                <p>
                  {t('rp.explanation')}: {explanations.join(' · ')}
                </p>
              )}
              {linked.length > 0 && (
                <p>
                  {t('rp.incidents')}:{' '}
                  {linked.map((i) => (
                    <Link key={i.id} className="mr-2 font-semibold text-navy-800 underline" to={`/incidents/${i.id}`}>
                      {i.id} ({t('rp.evidence', { n: i.evidence.length })})
                    </Link>
                  ))}
                </p>
              )}
            </div>
          )}

          <div>
            <h3 className="text-xs font-bold text-navy-900">{t('rp.legs')}</h3>
            {replay.legs.length === 0 ? (
              <p className="text-xs text-slate-600">{t('rp.noLegs')}</p>
            ) : (
              <ul className="mt-1 space-y-1.5 text-xs">
                {replay.legs.map((leg) => (
                  <li key={leg.id} className="rounded-lg border border-slate-200 p-2">
                    <p className="font-semibold">
                      {name(leg.originCheckpostId)} → {name(leg.actualDestinationCheckpostId ?? leg.expectedDestinationCheckpostId)}
                      <span className={`ml-2 ${leg.arrivalClassification && leg.arrivalClassification !== 'ON_TIME' ? 'text-amber-800' : 'text-slate-600'}`}>
                        {leg.arrivalClassification ? t(`rp.c.${leg.arrivalClassification}` as TranslationKey) : ''}
                      </span>
                    </p>
                    <p className="text-slate-600">
                      {t('rp.estimated')}: {formatDurationMinutes(leg.estimatedDurationMinutes ?? undefined)} ({ROUTE_SOURCE_META[leg.estimateSource]?.label ?? leg.estimateSource}) · {t('rp.recorded')}:{' '}
                      {leg.actualDurationMinutes == null ? '—' : formatDurationMinutes(leg.actualDurationMinutes)}
                    </p>
                    {leg.officerExplanation && (
                      <p>
                        {t('rp.explanation')}: {leg.officerExplanation}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <details className="text-xs">
            <summary className="cursor-pointer font-bold text-navy-900">{t('rp.timeline')}</summary>
            <div className="mt-2">
              <JourneyTimeline events={replay.timeline} checkPosts={checkPosts} users={users} order="asc" />
            </div>
          </details>
        </>
      )}
    </div>
  );
}

/** The button that opens the replay; the map and history screens both use it. */
export function JourneyReplayButton({ className }: { className?: string }) {
  const { t } = useI18n();
  const role = useAppStore((s) => s.currentUser?.role);
  const [open, setOpen] = useState(false);
  // Same readers as the journey records themselves.
  if (role !== 'officer' && role !== 'supervisor' && role !== 'admin') return null;
  return (
    <>
      <Button type="button" variant="secondary" size="sm" className={className} leftIcon={<History className="h-4 w-4" />} onClick={() => setOpen(true)}>
        {t('rp.button')}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('rp.title')} size="xl">
        <ReplayBody />
      </Modal>
    </>
  );
}
