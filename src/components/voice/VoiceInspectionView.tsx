/**
 * Voice Inspection: record, stop, choose the outcome. The choice sends the record.
 * The officer's words are the narrative; nothing that was not said is filled in as fact.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Loader2, Mic, Square } from 'lucide-react';
import { useI18n, type TranslationKey } from '../../i18n';
import { useAppStore } from '../../store';
import { QueuedOfflineError } from '../../lib/offline';
import { extractRegistration, extractVehicleType, MAX_TRANSCRIPT, type VoiceLanguage } from '../../lib/voiceExtract';
import { chooseRoute, recognitionClass, ERRORS, type Recognition, type Route } from './VoiceInput';

/** An unsent record. Kept on this device until the server has it. */
interface Pending {
  clientRef: string;
  language: VoiceLanguage;
  transcript: string;
  /** null until the officer changes it. */
  edited: string | null;
  plate: string | null;
  seconds: number;
  route: 'browser_service' | 'on_device' | 'typed';
}
interface Sent {
  refNo: string;
  vehicleNo: string;
  problem: boolean;
  incidentId?: string;
}

const MAX_SECONDS = 180;
const PLATE_RE = /^[A-Z0-9 -]{4,20}$/;
const CONSENT_KEY = 'ecpms_voice_consent';
const storageKey = (userId: string) => `ecpms_voice_pending_v1:${userId}`;
const newRef = () => crypto.randomUUID?.() ?? `voice-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function readPendingVoice(userId: string | undefined): Pending | null {
  if (!userId) return null;
  try {
    return JSON.parse(window.localStorage.getItem(storageKey(userId)) ?? 'null') as Pending | null;
  } catch {
    return null;
  }
}

export function VoiceInspectionView({ onConvert }: { onConvert: (plate: string, narrative: string) => void }) {
  const { t, lang } = useI18n();
  const user = useAppStore((s) => s.currentUser);
  const checkPost = useAppStore((s) => s.checkPosts.find((c) => c.id === s.currentUser?.checkPostId));
  const submitInspection = useAppStore((s) => s.submitInspection);
  const preferred: VoiceLanguage = lang === 'kn' ? 'kn-IN' : 'en-IN';

  const blank = (language: VoiceLanguage): Pending => ({
    clientRef: newRef(), language, transcript: '', edited: null, plate: null, seconds: 0, route: 'typed',
  });
  const [record, setRecord] = useState<Pending>(() => readPendingVoice(user?.id) ?? blank(preferred));
  const [phase, setPhase] = useState<'idle' | 'recording' | 'finishing' | 'sending'>('idle');
  const [route, setRoute] = useState<Route>('checking');
  const [consent, setConsent] = useState(() => window.sessionStorage.getItem(CONSENT_KEY) === 'yes');
  const [error, setError] = useState('');
  const [sent, setSent] = useState<Sent | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const active = useRef<Recognition | null>(null);
  const wanted = useRef(false);
  const busy = useRef(false);
  const transcriptId = useId();
  const plateId = useId();

  const narrative = (record.edited ?? record.transcript).trim();
  const plate = (record.plate ?? extractRegistration(narrative) ?? '').trim().toUpperCase();
  const vehicleType = extractVehicleType(narrative);
  const usable = route === 'local' || (route === 'remote' && consent);
  const hasRecord = Boolean(record.transcript || record.edited !== null || record.plate !== null);
  const compact = hasRecord && phase !== 'recording' && phase !== 'finishing';
  const canSend = phase === 'idle' && Boolean(narrative) && PLATE_RE.test(plate) && Boolean(user?.checkPostId);

  useEffect(() => {
    let current = true;
    setRoute('checking');
    void chooseRoute(record.language).then((r) => current && setRoute(r));
    return () => {
      current = false;
    };
  }, [record.language]);

  useEffect(() => {
    if (!user) return;
    try {
      if (hasRecord) window.localStorage.setItem(storageKey(user.id), JSON.stringify(record));
      else window.localStorage.removeItem(storageKey(user.id));
    } catch {
      /* Storage is full or blocked: the words stay on screen. */
    }
  }, [record, hasRecord, user]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const stop = () => {
    wanted.current = false;
    if (!active.current) return setPhase('idle');
    setPhase('finishing');
    active.current.stop();
  };
  useEffect(() => {
    if (elapsed >= MAX_SECONDS && phase === 'recording') stop();
  });
  useEffect(
    () => () => {
      wanted.current = false;
      active.current?.abort();
    },
    []
  );

  /** One recognition session. Browsers end a session at a pause, so it is restarted until Stop is pressed. */
  const listen = (before: string, language: VoiceLanguage, onDevice: boolean) => {
    const SR = recognitionClass();
    if (!SR) return;
    const rec = new SR();
    rec.lang = language;
    rec.interimResults = true;
    // Android repeats earlier words in continuous mode.
    rec.continuous = !/Android/i.test(navigator.userAgent);
    if (onDevice) rec.processLocally = true;
    let heard = before;
    rec.onresult = (e) => {
      const spoken = Array.from(e.results, (r) => r[0].transcript).join(' ').replace(/\s+/g, ' ').trim();
      heard = `${before} ${spoken}`.trim().slice(0, MAX_TRANSCRIPT);
      setRecord((r) => ({ ...r, transcript: heard }));
    };
    rec.onerror = (e) => {
      if (e.error === 'aborted' || e.error === 'no-speech') return;
      wanted.current = false;
      setError(t(ERRORS[e.error] ?? 'voice.e.failed'));
    };
    rec.onend = () => {
      active.current = null;
      if (wanted.current) return listen(heard, language, onDevice);
      setPhase('idle');
      if (!heard) setError((current) => current || t('voice.e.nospeech'));
    };
    try {
      rec.start();
      active.current = rec;
    } catch {
      wanted.current = false;
      setPhase('idle');
      setError(t('voice.e.failed'));
    }
  };

  const start = () => {
    const onDevice = route === 'local';
    // Recording again replaces what was said before; the reference stays, so a sent record is never doubled.
    setRecord((r) => ({ ...r, transcript: '', edited: null, plate: null, seconds: 0, route: onDevice ? 'on_device' : 'browser_service' }));
    setError('');
    setSent(null);
    setElapsed(0);
    wanted.current = true;
    setPhase('recording');
    listen('', record.language, onDevice);
  };

  useEffect(() => {
    if (phase !== 'recording') setRecord((r) => (elapsed && r.seconds !== elapsed ? { ...r, seconds: elapsed } : r));
  }, [phase, elapsed]);

  const discard = () => {
    setRecord(blank(record.language));
    setElapsed(0);
    setError('');
  };

  const send = async (problem: boolean) => {
    if (busy.current || !canSend || !user?.checkPostId) return;
    busy.current = true;
    setPhase('sending');
    setError('');
    try {
      const corrected = record.edited?.trim();
      const { inspection, incident } = await submitInspection({
        inspection: {
          checkPostId: user.checkPostId,
          officerId: user.id,
          vehicleNo: plate,
          vehicleType: vehicleType ?? 'Other',
          make: 'Not specified',
          driver: { name: '' },
          passengers: [],
          purpose: 'Not specified',
          destination: 'Not specified',
          documents: [],
          cashAmount: null,
          cashCheckStatus: 'not_checked',
          goods: 'Not recorded',
          photos: [],
          remarks: narrative,
          result: problem ? 'suspected' : 'cleared',
          inspectionMode: 'voice',
          optionalFieldsStatus: { driverProvided: false, journeyProvided: false, documentsProvided: false, evidenceProvided: false },
          voice: {
            clientRef: record.clientRef,
            transcript: record.transcript.trim(),
            ...(corrected && corrected !== record.transcript.trim() ? { correctedTranscript: corrected } : {}),
            language: record.language,
            recognition: record.transcript ? record.route : 'typed',
            recordedSeconds: record.seconds,
            vehicleTypeStated: Boolean(vehicleType),
          },
          ...(problem ? { issues: ['other'], issueDescription: narrative } : {}),
        },
        incident: problem
          ? { category: 'other', description: `Problem reported by voice inspection, vehicle ${plate}: ${narrative}`, evidence: [], status: 'reported' }
          : undefined,
      });
      setSent({ refNo: inspection.refNo, vehicleNo: inspection.vehicleNo, problem, incidentId: incident?.id });
      setRecord(blank(record.language));
      setElapsed(0);
    } catch (err) {
      if (err instanceof QueuedOfflineError) {
        setRecord(blank(record.language));
        setError(err.message);
      } else {
        setError(`${t('vi.notSent')} ${err instanceof Error ? err.message : ''}`.trim());
      }
    } finally {
      busy.current = false;
      setPhase('idle');
    }
  };

  if (!user?.checkPostId || user.role !== 'officer') {
    return <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{t('vi.officersOnly')}</p>;
  }

  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
  const recording = phase === 'recording';
  const needs: TranslationKey | '' = !narrative ? 'vi.needWords' : !PLATE_RE.test(plate) ? 'vi.needPlate' : '';

  return (
    <div data-testid="voice-inspection" className="mx-auto w-full max-w-md space-y-4">
      {sent && (
        <div role="status" data-testid="voice-sent" className={`rounded-xl border p-4 text-sm ${sent.problem ? 'border-red-300 bg-red-50 text-red-900' : 'border-emerald-300 bg-emerald-50 text-emerald-900'}`}>
          <p className="font-bold">
            {t(sent.problem ? 'vi.sentProblem' : 'vi.sentClear')} · {sent.refNo}
          </p>
          <p className="font-mono">{sent.vehicleNo}</p>
          {sent.incidentId && (
            <Link className="font-semibold underline" to={`/incidents/${sent.incidentId}`}>
              {t('vi.openIncident')}
            </Link>
          )}
          <p className="mt-1 text-slate-700">{t('vi.ready')}</p>
        </div>
      )}

      <div className={`flex flex-col items-center rounded-2xl border border-slate-200 bg-white px-4 ${compact ? 'gap-2 py-3' : 'gap-3 py-6'}`}>
        <button
          type="button"
          data-testid="voice-record"
          aria-label={t(recording ? 'voice.stop' : 'voice.record')}
          disabled={phase === 'finishing' || phase === 'sending' || (!recording && !usable)}
          onClick={recording ? stop : start}
          className={`flex ${compact ? 'h-16 w-16' : 'h-32 w-32'} shrink-0 cursor-pointer items-center justify-center rounded-full text-white shadow-lg transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${recording ? 'bg-red-600' : 'bg-navy-900'}`}
        >
          {recording ? <Square className="h-12 w-12" aria-hidden="true" /> : phase === 'finishing' ? <Loader2 className="h-12 w-12 animate-spin" aria-hidden="true" /> : <Mic className={compact ? 'h-7 w-7' : 'h-14 w-14'} aria-hidden="true" />}
        </button>
        {recording ? (
          <>
            <div className="flex h-8 items-center gap-1" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                <span key={i} className="w-1.5 animate-pulse rounded-full bg-red-500 motion-reduce:animate-none" style={{ height: `${12 + ((i * 7) % 20)}px`, animationDelay: `${i * 90}ms` }} />
              ))}
            </div>
            <p role="status" className="font-semibold text-red-700">
              {t('voice.recording')} <span className="font-mono tabular-nums">{clock}</span>
            </p>
          </>
        ) : (
          <p className="text-center text-sm font-semibold text-slate-800">{t(phase === 'finishing' ? 'vi.finishing' : compact ? 'vi.again' : 'vi.tap')}</p>
        )}
        <label className="flex items-center gap-2 text-xs text-slate-600">
          {t('voice.language')}
          <select
            className="rounded-md border border-slate-300 bg-white px-2 py-1.5"
            value={record.language}
            disabled={phase !== 'idle'}
            onChange={(e) => setRecord((r) => ({ ...r, language: e.target.value as VoiceLanguage }))}
          >
            <option value="en-IN">English (en-IN)</option>
            <option value="kn-IN">ಕನ್ನಡ (kn-IN)</option>
            <option value="hi-IN">हिन्दी (hi-IN)</option>
          </select>
        </label>
        {!compact && <p className="text-center text-[11px] text-slate-500">{t('vi.sayHint')}</p>}
        {route === 'local' && <p className="text-[11px] text-emerald-800">{t('voice.local')}</p>}
        {route === 'remote' && !consent && (
          <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            <input
              type="checkbox"
              data-testid="voice-consent"
              className="mt-0.5 h-4 w-4"
              checked={consent}
              onChange={(e) => {
                setConsent(e.target.checked);
                window.sessionStorage.setItem(CONSENT_KEY, e.target.checked ? 'yes' : 'no');
              }}
            />
            <span>
              {t('voice.remote')} <strong>{t('voice.consent')}</strong>
            </span>
          </label>
        )}
        {route === 'remote' && consent && <p className="text-center text-[11px] text-amber-800">{t('vi.remoteOn')}</p>}
        {(route === 'blocked' || route === 'unsupported') && (
          <p role="alert" className="text-xs text-amber-900">{t(route === 'blocked' ? 'voice.blocked' : 'voice.unsupported')}</p>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm font-medium text-red-800">
          {error}
        </p>
      )}

      <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
        <label htmlFor={transcriptId} className="block text-xs font-semibold text-slate-800">
          {t('vi.transcript')}
        </label>
        <textarea
          id={transcriptId}
          data-testid="voice-transcript"
          rows={3}
          lang={record.language}
          maxLength={MAX_TRANSCRIPT}
          value={record.edited ?? record.transcript}
          readOnly={phase !== 'idle'}
          placeholder={t('vi.transcriptPlaceholder')}
          onChange={(e) => setRecord((r) => ({ ...r, edited: e.target.value }))}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base"
        />
        <label htmlFor={plateId} className="block text-xs font-semibold text-slate-800">
          {t('vi.plate')}
        </label>
        <input
          id={plateId}
          data-testid="voice-plate"
          value={record.plate ?? plate}
          readOnly={phase !== 'idle'}
          autoCapitalize="characters"
          placeholder="KA 14 AB 1234"
          onChange={(e) => setRecord((r) => ({ ...r, plate: e.target.value.toUpperCase() }))}
          className={`w-full rounded-lg border bg-white px-3 py-2 font-mono text-lg font-bold ${narrative && !PLATE_RE.test(plate) ? 'border-amber-500' : 'border-slate-300'}`}
        />
        {hasRecord && phase === 'idle' && (
          <div className="flex flex-wrap justify-between gap-2 text-xs">
            <button type="button" className="cursor-pointer font-semibold text-slate-600 underline" onClick={discard}>
              {t('voice.discard')}
            </button>
            <button type="button" className="cursor-pointer font-semibold text-navy-900 underline" onClick={() => { onConvert(plate, narrative); discard(); }}>
              {t('vi.toDetailed')}
            </button>
          </div>
        )}
      </div>

      {/* On a phone the two outcomes stay in reach, above the bottom bar. */}
      <div className={`grid grid-cols-2 gap-3 ${compact ? 'sticky bottom-16 z-10 -mx-2 rounded-2xl bg-white p-2 shadow-lg md:static md:mx-0 md:p-0 md:shadow-none' : ''}`}>
        {plate && <p data-testid="voice-sending-plate" className="col-span-2 text-center font-mono text-lg font-extrabold text-slate-900">{plate}</p>}
        <button
          type="button"
          data-testid="voice-clear"
          disabled={!canSend}
          onClick={() => void send(false)}
          className="flex min-h-[88px] cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl bg-emerald-700 px-2 text-base font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Check className="h-7 w-7" aria-hidden="true" />
          {t('vi.allClear')}
        </button>
        <button
          type="button"
          data-testid="voice-problem"
          disabled={!canSend}
          onClick={() => void send(true)}
          className="flex min-h-[88px] cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl bg-red-700 px-2 text-base font-extrabold text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          <AlertTriangle className="h-7 w-7" aria-hidden="true" />
          {t('vi.problem')}
        </button>
      </div>
      <p role="status" className="text-center text-xs text-slate-600">
        {phase === 'sending' ? t('vi.sending') : needs && phase === 'idle' ? t(needs) : t('vi.sendsNow', { post: checkPost?.name ?? user.checkPostId })}
      </p>
    </div>
  );
}
