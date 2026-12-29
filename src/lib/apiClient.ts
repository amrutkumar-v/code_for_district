import { ENV_CONFIG } from '../config/env';

export interface ApiErrorPayload {
  code?: string;
  message?: string;
  details?: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly isTimeout: boolean;
  readonly isNetworkError: boolean;
  readonly isAborted: boolean;
  /** Parsed HTTP 429 / 503 Retry-After duration in milliseconds, when provided by server. */
  readonly retryAfterMs?: number;

  constructor(options: {
    message: string;
    status?: number;
    code?: string;
    details?: unknown;
    isTimeout?: boolean;
    isNetworkError?: boolean;
    isAborted?: boolean;
    retryAfterMs?: number;
  }) {
    super(sanitizeErrorMessage(options.message));
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.code = options.code ?? (options.status === 401 ? 'UNAUTHORIZED' : options.status === 403 ? 'FORBIDDEN' : 'API_ERROR');
    this.details = options.details;
    this.isTimeout = Boolean(options.isTimeout);
    this.isNetworkError = Boolean(options.isNetworkError);
    this.isAborted = Boolean(options.isAborted);
    this.retryAfterMs = options.retryAfterMs;
  }
}

/** Strips HTML tags, bearer tokens, and excessive detail from user-facing API error strings. */
export function sanitizeErrorMessage(raw: string): string {
  const withoutTags = (raw ?? '').replace(/<[^>]*>/g, ' ');
  const redacted = withoutTags
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [redacted]')
    .replace(/(password|token|secret|cookie)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  return redacted.slice(0, 240) || 'An unexpected server error occurred.';
}

function parseRetryAfterMs(headerVal: string | null): number | undefined {
  if (!headerVal) return undefined;
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(120_000, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, Math.min(120_000, dateMs - Date.now()));
  }
  return undefined;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  idempotencyKey?: string;
  /**
   * Explicit opt-in for retrying a non-GET request.
   * Ignored unless `idempotencyKey` is also provided!
   */
  retryIdempotentMutation?: boolean;
  maxRetries?: number;
}

export type UnauthorizedListener = (error: ApiError) => void;

export interface ApiClient {
  request<T>(path: string, options?: ApiRequestOptions): Promise<T>;
  get<T>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'body'>): Promise<T>;
  post<T>(path: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>): Promise<T>;
  put<T>(path: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>): Promise<T>;
  patch<T>(path: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>): Promise<T>;
  delete<T>(path: string, options?: Omit<ApiRequestOptions, 'method'>): Promise<T>;
  onUnauthorized(listener: UnauthorizedListener): () => void;
  setAccessTokenGetter(getter: (() => string | null) | null): void;
  setCsrfTokenGetter(getter: (() => string | null) | null): void;
}

const TRANSIENT_STATUSES = new Set([502, 503, 504]);
const BASE_RETRY_DELAY_MS = 350;

export function generateIdempotencyKey(prefix = 'ecp'): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`;
}

function buildUrl(
  baseUrl: string,
  path: string,
  query?: ApiRequestOptions['query']
): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const full = `${baseUrl}${cleanPath}`;
  if (!query) return full;

  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${full}${full.includes('?') ? '&' : '?'}${qs}` : full;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    if (signal) {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new ApiError({ message: 'Request cancelled.', isAborted: true }));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function combineSignals(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; didTimeout: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

export function createApiClient(options?: {
  baseUrl?: string;
  timeoutMs?: number;
  credentials?: RequestCredentials;
  fetchImpl?: typeof fetch;
}): ApiClient {
  const baseUrl = (options?.baseUrl ?? ENV_CONFIG.apiBaseUrl).replace(/\/+$/, '');
  const defaultTimeoutMs = options?.timeoutMs ?? ENV_CONFIG.apiTimeoutMs;
  const credentials = options?.credentials ?? 'include'; // HttpOnly cookie default (§4.1)
  const fetchFn = options?.fetchImpl ?? ((input, init) => fetch(input, init));

  const unauthorizedListeners = new Set<UnauthorizedListener>();
  let tokenGetter: (() => string | null) | null = null;
  let csrfTokenGetter: (() => string | null) | null = null;

  const emitUnauthorized = (err: ApiError) => {
    for (const listener of unauthorizedListeners) {
      listener(err);
    }
  };

  async function request<T>(path: string, reqOpts: ApiRequestOptions = {}): Promise<T> {
    const method = reqOpts.method ?? 'GET';
    const timeoutMs = reqOpts.timeoutMs ?? defaultTimeoutMs;
    const url = buildUrl(baseUrl, path, reqOpts.query);

    // Strictly prevent auto-retrying mutations unless explicitly guaranteed idempotent
    const canRetry =
      method === 'GET' ||
      (Boolean(reqOpts.retryIdempotentMutation) && Boolean(reqOpts.idempotencyKey));
    const maxRetries = canRetry ? (reqOpts.maxRetries ?? 2) : 0;

    let attempt = 0;
    while (true) {
      const headers: Record<string, string> = {
        Accept: 'application/json',
        ...(reqOpts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(reqOpts.idempotencyKey ? { 'Idempotency-Key': reqOpts.idempotencyKey } : {}),
        ...reqOpts.headers,
      };
      const bearer = tokenGetter?.();
      if (bearer && !headers.Authorization) {
        headers.Authorization = `Bearer ${bearer}`;
      }
      if (method !== 'GET' && !headers['X-CSRF-Token']) {
        const csrf = csrfTokenGetter?.();
        if (csrf) headers['X-CSRF-Token'] = csrf;
      }

      const combined = combineSignals(reqOpts.signal, timeoutMs);
      try {
        const response = await fetchFn(url, {
          method,
          headers,
          credentials,
          body: reqOpts.body !== undefined ? JSON.stringify(reqOpts.body) : undefined,
          signal: combined.signal,
        });

        const contentType = response.headers.get('content-type') ?? '';
        const isJson = contentType.includes('application/json');

        if (!response.ok) {
          let payload: ApiErrorPayload | undefined;
          let fallbackText = '';
          if (isJson) {
            payload = (await response.json().catch(() => undefined)) as ApiErrorPayload | undefined;
          } else {
            fallbackText = (await response.text().catch(() => '')).slice(0, 300);
          }

          const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
          const err = new ApiError({
            status: response.status,
            code: payload?.code,
            message:
              payload?.message ||
              fallbackText ||
              `Request failed with HTTP ${response.status}.`,
            details: payload?.details,
            retryAfterMs,
          });

          if (response.status === 401) {
            emitUnauthorized(err);
          }

          if (attempt < maxRetries && TRANSIENT_STATUSES.has(response.status)) {
            attempt += 1;
            const delay = BASE_RETRY_DELAY_MS * 2 ** (attempt - 1) + Math.floor(Math.random() * 120);
            await sleep(delay, reqOpts.signal);
            continue;
          }
          throw err;
        }

        if (response.status === 204) {
          return undefined as T;
        }
        if (isJson) {
          return (await response.json()) as T;
        }
        const textBody = await response.text();
        if (contentType.includes('text/html') || /^\s*<(!doctype|html)/i.test(textBody)) {
          throw new ApiError({
            status: response.status,
            code: 'INVALID_RESPONSE',
            message: 'Backend returned an unexpected HTML response instead of JSON.',
          });
        }
        return textBody as unknown as T;
      } catch (rawErr) {
        if (rawErr instanceof ApiError) {
          throw rawErr;
        }

        const isAbortErr = rawErr instanceof Error && rawErr.name === 'AbortError';
        if (isAbortErr) {
          if (combined.didTimeout()) {
            throw new ApiError({
              message: `Request timed out after ${Math.round(timeoutMs / 1000)}s.`,
              code: 'TIMEOUT',
              isTimeout: true,
            });
          }
          throw new ApiError({
            message: 'Request cancelled.',
            code: 'ABORTED',
            isAborted: true,
          });
        }

        const netErr = new ApiError({
          message:
            rawErr instanceof Error && rawErr.message
              ? `Network error: ${rawErr.message}`
              : 'Unable to reach the backend server.',
          code: 'NETWORK_ERROR',
          isNetworkError: true,
        });

        if (attempt < maxRetries) {
          attempt += 1;
          const delay = BASE_RETRY_DELAY_MS * 2 ** (attempt - 1) + Math.floor(Math.random() * 120);
          await sleep(delay, reqOpts.signal);
          continue;
        }
        throw netErr;
      } finally {
        combined.cleanup();
      }
    }
  }

  return {
    request,
    get: (path, opts) => request(path, { ...opts, method: 'GET' }),
    post: (path, body, opts) => request(path, { ...opts, method: 'POST', body }),
    put: (path, body, opts) => request(path, { ...opts, method: 'PUT', body }),
    patch: (path, body, opts) => request(path, { ...opts, method: 'PATCH', body }),
    delete: (path, opts) => request(path, { ...opts, method: 'DELETE' }),
    onUnauthorized(listener) {
      unauthorizedListeners.add(listener);
      return () => unauthorizedListeners.delete(listener);
    },
    setAccessTokenGetter(getter) {
      tokenGetter = getter;
    },
    setCsrfTokenGetter(getter) {
      csrfTokenGetter = getter;
    },
  };
}

export const apiClient = createApiClient();
