/**
 * Dictation into one text field. The transcript is only a preview until the officer adds it, and the
 * form is still saved by hand. Audio may leave the device only for demonstrations with made-up data.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { useI18n, type TranslationKey } from '../../i18n';
import { ENV_CONFIG } from '../../config/env';
import { Button } from '../ui/Button';

export interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  processLocally?: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionClass = (new () => Recognition) & {
  available?: (o: { langs: string[]; processLocally: boolean }) => Promise<string>;
};
export const recognitionClass = (): RecognitionClass | undefined => {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};

export const ERRORS: Record<string, TranslationKey> = {
  'not-allowed': 'voice.e.denied',
  'service-not-allowed': 'voice.e.denied',
  'audio-capture': 'voice.e.nomic',
  'no-speech': 'voice.e.nospeech',
  network: 'voice.e.network',
  'language-not-supported': 'voice.e.language',
};

/** `local`: on this device. `remote`: the browser's own service. `blocked`: remote, but real data may be in use. */
export type Route = 'checking' | 'local' | 'remote' | 'blocked' | 'unsupported';

export async function chooseRoute(lang: string): Promise<Route> {
  const SR = recognitionClass();
  if (!SR) return 'unsupported';
  const local = await SR.available?.({ langs: [lang], processLocally: true }).catch(() => '');
  if (local === 'available') return 'local';
  if (ENV_CONFIG.dataMode !== 'backend') return 'remote';
  const health = await fetch('/api/health').then((r) => r.json()).catch(() => null);
  return health?.environment === 'sample' ? 'remote' : 'blocked';
}

export function VoiceInput({ onInsert }: { onInsert: (text: string) => void }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [speech, setSpeech] = useState<'kn-IN' | 'en-IN'>(lang === 'kn' ? 'kn-IN' : 'en-IN');
  const [route, setRoute] = useState<Route>('checking');
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState<TranslationKey | ''>('');
  const active = useRef<Recognition | null>(null);
  const previewId = useId();

  useEffect(() => {
    if (!open) return;
    let current = true;
    setRoute('checking');
    void chooseRoute(speech).then((r) => current && setRoute(r));
    return () => {
      current = false;
    };
  }, [open, speech]);
  useEffect(() => () => active.current?.abort(), []);

  const start = () => {
    const SR = recognitionClass();
    if (!SR) return;
    const rec = new SR();
    rec.lang = speech;
    rec.interimResults = true;
    rec.continuous = true;
    if (route === 'local') rec.processLocally = true;
    const before = text ? `${text.trim()} ` : '';
    rec.onresult = (e) => setText(before + Array.from(e.results, (r) => r[0].transcript).join(' ').replace(/\s+/g, ' ').trim());
    rec.onerror = (e) => e.error !== 'aborted' && setError(ERRORS[e.error] ?? 'voice.e.failed');
    rec.onend = () => {
      active.current = null;
      setRecording(false);
    };
    setError('');
    try {
      rec.start();
      active.current = rec;
      setRecording(true);
    } catch {
      setError('voice.e.failed');
    }
  };
  const close = () => {
    active.current?.abort();
    active.current = null;
    setRecording(false);
    setText('');
    setError('');
    setConsent(false);
    setOpen(false);
  };

  if (!open) {
    return (
      <Button type="button" variant="ghost" size="sm" leftIcon={<Mic className="h-3.5 w-3.5" />} onClick={() => setOpen(true)}>
        {t('voice.start')}
      </Button>
    );
  }
  const usable = route === 'local' || (route === 'remote' && consent);
  return (
    <div role="group" aria-label={t('voice.title')} data-testid="voice-panel" className="w-full space-y-2 rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 font-semibold text-slate-800">
          {t('voice.language')}
          <select
            className="rounded-md border border-slate-300 bg-white px-2 py-1.5"
            value={speech}
            disabled={recording}
            onChange={(e) => setSpeech(e.target.value as 'kn-IN' | 'en-IN')}
          >
            <option value="kn-IN">ಕನ್ನಡ (kn-IN)</option>
            <option value="en-IN">English (en-IN)</option>
          </select>
        </label>
        {recording ? (
          <Button type="button" variant="secondary" size="sm" leftIcon={<Square className="h-3.5 w-3.5" />} onClick={() => active.current?.stop()}>
            {t('voice.stop')}
          </Button>
        ) : (
          <Button type="button" size="sm" leftIcon={<Mic className="h-3.5 w-3.5" />} disabled={!usable} onClick={start}>
            {t('voice.record')}
          </Button>
        )}
        {recording && (
          <span role="status" className="flex items-center gap-1.5 font-semibold text-red-700">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" aria-hidden="true" />
            {t('voice.recording')}
          </span>
        )}
      </div>
      {route === 'local' && <p className="text-emerald-800">{t('voice.local')}</p>}
      {route === 'remote' && (
        <label className="flex items-start gap-2 text-amber-900">
          <input type="checkbox" className="mt-0.5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>
            {t('voice.remote')} <strong>{t('voice.consent')}</strong>
          </span>
        </label>
      )}
      {(route === 'blocked' || route === 'unsupported') && <p role="alert" className="text-amber-900">{t(route === 'blocked' ? 'voice.blocked' : 'voice.unsupported')}</p>}
      {error && <p role="alert" className="font-medium text-red-700">{t(error)}</p>}
      <label htmlFor={previewId} className="block font-semibold text-slate-800">
        {t('voice.preview')}
      </label>
      <textarea id={previewId} rows={2} lang={speech} value={text} onChange={(e) => setText(e.target.value)} className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-slate-600">{t('voice.notSubmitted')}</span>
        <span className="flex gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={close}>
            {t('voice.discard')}
          </Button>
          <Button type="button" size="sm" disabled={!text.trim() || recording} onClick={() => { onInsert(text.trim()); close(); }}>
            {t('voice.insert')}
          </Button>
        </span>
      </div>
    </div>
  );
}

/** Adds dictated text after whatever the field already holds. */
export const appendSpoken = (current: string, spoken: string) => (current.trim() ? `${current.trimEnd()} ${spoken}` : spoken);
