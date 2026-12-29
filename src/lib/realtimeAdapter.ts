import { ENV_CONFIG, type RealtimeProtocol } from '../config/env';
import type { CoordinationRealtimeEventType, JourneyRealtimeEvent } from '../types';

export interface DomainRealtimeEnvelope {
  id: string;
  type: JourneyRealtimeEvent['type'] | CoordinationRealtimeEventType;
  entityId: string;
  occurredAt: string;
  summary: string;
  checkpostId?: string;
  payload?: unknown;
}

export type RealtimeConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline'
  | 'error';

export interface RealtimeAdapterOptions {
  url?: string;
  protocol?: RealtimeProtocol;
  maxBackoffMs?: number;
  maxRetries?: number;
  dedupeCapacity?: number;
  onEvent: (event: JourneyRealtimeEvent) => void;
  /** Optional handler for Phase 9/11/12 scoped coordination, seizure, correction & evidence events. */
  onDomainEvent?: (event: DomainRealtimeEnvelope) => void;
  onStatusChange?: (status: RealtimeConnectionStatus, detail?: string) => void;
  /** Called after reconnecting so frontend can reconcile missed events via REST. */
  onReconnect?: () => void;
}

export interface RealtimeAdapterHandle {
  connect(): void;
  disconnect(): void;
  getStatus(): RealtimeConnectionStatus;
}

/**
 * Bounded SSE/WebSocket real-time adapter for centralized backend events (§7.3, §9.3).
 * Provides exponential backoff with jitter, duplicate event-ID filtering,
 * stale-event rejection per journey, browser offline awareness, and reconnect reconciliation.
 *
 * Strictly used in BACKEND mode. DEMO mode retains browser-local localStorage cross-tab sync.
 */
export function createRealtimeAdapter(
  options: RealtimeAdapterOptions
): RealtimeAdapterHandle {
  const url = options.url ?? ENV_CONFIG.realtimeUrl;
  const protocol = options.protocol ?? ENV_CONFIG.realtimeProtocol;
  const maxBackoffMs = options.maxBackoffMs ?? 30_000;
  const maxRetries = options.maxRetries ?? 10;
  const dedupeCapacity = options.dedupeCapacity ?? 500;

  let status: RealtimeConnectionStatus = 'disconnected';
  let intentionallyClosed = false;
  let hasConnectedOnce = false;
  let retryCount = 0;
  let retryTimer: number | null = null;
  let eventSource: EventSource | null = null;
  let socket: WebSocket | null = null;

  const seenIds = new Set<string>();
  const seenQueue: string[] = [];
  const latestTimestampByJourney = new Map<string, number>();

  const setStatus = (next: RealtimeConnectionStatus, detail?: string) => {
    status = next;
    options.onStatusChange?.(next, detail);
  };

  const clearRetryTimer = () => {
    if (retryTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const closeTransport = () => {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    if (socket) {
      socket.close();
      socket = null;
    }
  };

  const handleIncoming = (rawData: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    const raw = parsed as Partial<JourneyRealtimeEvent & DomainRealtimeEnvelope>;
    if (!raw.id || !raw.type || !raw.occurredAt) return;

    // Duplicate event protection
    if (seenIds.has(raw.id)) return;
    seenIds.add(raw.id);
    seenQueue.push(raw.id);
    if (seenQueue.length > dedupeCapacity) {
      const oldest = seenQueue.shift();
      if (oldest) seenIds.delete(oldest);
    }

    if (raw.journeyId) {
      // Stale event protection per journey
      const ts = new Date(raw.occurredAt).getTime();
      if (!Number.isNaN(ts)) {
        const prevTs = latestTimestampByJourney.get(raw.journeyId) ?? 0;
        if (ts < prevTs) return;
        latestTimestampByJourney.set(raw.journeyId, ts);
      }
      options.onEvent(raw as JourneyRealtimeEvent);
      return;
    }

    if (raw.entityId && options.onDomainEvent) {
      options.onDomainEvent(raw as DomainRealtimeEnvelope);
    }
  };

  const scheduleReconnect = (detail: string) => {
    if (intentionallyClosed || typeof window === 'undefined') return;
    if (!navigator.onLine) {
      setStatus('offline', 'Browser is offline — waiting for connectivity.');
      return;
    }
    if (retryCount >= maxRetries) {
      setStatus('error', `Real-time stream paused after ${maxRetries} retries (${detail}).`);
      return;
    }
    retryCount += 1;
    const exp = Math.min(maxBackoffMs, 1000 * 2 ** (retryCount - 1));
    const delay = exp + Math.floor(Math.random() * 400);
    setStatus('reconnecting', `Retry ${retryCount}/${maxRetries} in ${Math.round(delay / 1000)}s`);
    clearRetryTimer();
    retryTimer = window.setTimeout(openTransport, delay);
  };

  const onOnline = () => {
    if (intentionallyClosed) return;
    retryCount = 0;
    openTransport();
  };

  const onOffline = () => {
    clearRetryTimer();
    closeTransport();
    setStatus('offline', 'Internet connection lost.');
  };

  const openTransport = () => {
    if (intentionallyClosed || typeof window === 'undefined') return;
    closeTransport();
    setStatus(hasConnectedOnce ? 'reconnecting' : 'connecting');

    if (protocol === 'ws' && typeof WebSocket !== 'undefined') {
      const ws = new WebSocket(url);
      socket = ws;
      ws.onopen = () => {
        const reconnected = hasConnectedOnce;
        hasConnectedOnce = true;
        retryCount = 0;
        setStatus('connected');
        if (reconnected) options.onReconnect?.();
      };
      ws.onmessage = (msg) => {
        if (typeof msg.data === 'string') handleIncoming(msg.data);
      };
      ws.onerror = () => {
        ws.close();
      };
      ws.onclose = () => {
        if (socket === ws) {
          socket = null;
          scheduleReconnect('WebSocket closed');
        }
      };
      return;
    }

    if (typeof EventSource !== 'undefined') {
      const es = new EventSource(url, { withCredentials: true });
      eventSource = es;
      es.onopen = () => {
        const reconnected = hasConnectedOnce;
        hasConnectedOnce = true;
        retryCount = 0;
        setStatus('connected');
        if (reconnected) options.onReconnect?.();
      };
      es.onmessage = (msg) => {
        if (typeof msg.data === 'string') handleIncoming(msg.data);
      };
      es.onerror = () => {
        es.close();
        if (eventSource === es) {
          eventSource = null;
          scheduleReconnect('SSE disconnected');
        }
      };
      return;
    }

    setStatus('error', 'Real-time transport unsupported in this environment.');
  };

  return {
    connect() {
      if (typeof window === 'undefined') return;
      intentionallyClosed = false;
      retryCount = 0;
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      openTransport();
    },
    disconnect() {
      intentionallyClosed = true;
      clearRetryTimer();
      closeTransport();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
      }
      setStatus('disconnected');
    },
    getStatus: () => status,
  };
}
