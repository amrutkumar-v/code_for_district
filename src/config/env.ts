export type DataMode = 'demo' | 'backend';
export type RealtimeProtocol = 'sse' | 'ws';

export interface FrontendEnvConfig {
  dataMode: DataMode;
  apiBaseUrl: string;
  realtimeUrl: string;
  realtimeProtocol: RealtimeProtocol;
  apiTimeoutMs: number;
}

const DEFAULT_TIMEOUT_MS = 12_000;

function readRawEnv(key: string): string {
  // Support both Vite runtime and Node assertion scripts without crashing
  const meta = import.meta as ImportMeta & { env?: Record<string, string | undefined> };
  const val = meta.env?.[key];
  return typeof val === 'string' ? val.trim() : '';
}

function parseDataMode(raw: string): DataMode {
  return raw.toLowerCase() === 'backend' ? 'backend' : 'demo';
}

function parseRealtimeProtocol(raw: string): RealtimeProtocol {
  return raw.toLowerCase() === 'ws' ? 'ws' : 'sse';
}

function parseTimeoutMs(raw: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1000 || num > 120_000) {
    return DEFAULT_TIMEOUT_MS;
  }
  return Math.round(num);
}

function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, '');
}

export function getEnvConfig(): FrontendEnvConfig {
  const dataMode = parseDataMode(readRawEnv('VITE_DATA_MODE'));
  const apiBaseUrl = normalizeBaseUrl(readRawEnv('VITE_API_BASE_URL'));
  const realtimeUrl = readRawEnv('VITE_REALTIME_URL') || (apiBaseUrl ? `${apiBaseUrl}/api/events/stream` : '/api/events/stream');
  const realtimeProtocol = parseRealtimeProtocol(readRawEnv('VITE_REALTIME_PROTOCOL'));
  const apiTimeoutMs = parseTimeoutMs(readRawEnv('VITE_API_TIMEOUT_MS'));

  return {
    dataMode,
    apiBaseUrl,
    realtimeUrl,
    realtimeProtocol,
    apiTimeoutMs,
  };
}

export const ENV_CONFIG: FrontendEnvConfig = getEnvConfig();

export function isBackendMode(): boolean {
  return ENV_CONFIG.dataMode === 'backend';
}

export function isDemoMode(): boolean {
  return ENV_CONFIG.dataMode === 'demo';
}

/**
 * Guard preventing accidental writes of fictional demo records/resets
 * when running against a real backend deployment.
 */
export function assertDemoModeOnly(operation: string): void {
  if (isBackendMode()) {
    throw new Error(
      `Blocked "${operation}": fictional demonstration actions are disabled in BACKEND mode.`
    );
  }
}
