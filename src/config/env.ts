export type DataMode = 'demo' | 'backend';
export type RealtimeProtocol = 'sse' | 'ws';

export interface FrontendEnvConfig {
  dataMode: DataMode;
  apiBaseUrl: string;
  realtimeUrl: string;
  realtimeProtocol: RealtimeProtocol;
  apiTimeoutMs: number;
  /** Configurable Module 3 flag: keeps optional Relevant Document Verification panel enabled (collapsed by default) pending organizer confirmation. */
  enableRelevantDocChecks: boolean;
  /** Phase 19 policy toggle: when true, Driver Name is mandatory even in Quick Inspection mode (pending organizer confirmation). */
  requireDriverInQuickMode: boolean;
  /** Phase 19 policy toggle: when true, marking a document "Not required" requires a reason. */
  requireNotRequiredDocReason: boolean;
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

function parseBooleanFlag(raw: string, defaultValue: boolean): boolean {
  if (!raw) return defaultValue;
  const lower = raw.toLowerCase();
  if (lower === 'false' || lower === '0' || lower === 'no' || lower === 'off') {
    return false;
  }
  if (lower === 'true' || lower === '1' || lower === 'yes' || lower === 'on') {
    return true;
  }
  return defaultValue;
}

export function getEnvConfig(): FrontendEnvConfig {
  const dataMode = parseDataMode(readRawEnv('VITE_DATA_MODE'));
  const apiBaseUrl = normalizeBaseUrl(readRawEnv('VITE_API_BASE_URL'));
  const realtimeUrl = readRawEnv('VITE_REALTIME_URL') || (apiBaseUrl ? `${apiBaseUrl}/api/events/stream` : '/api/events/stream');
  const realtimeProtocol = parseRealtimeProtocol(readRawEnv('VITE_REALTIME_PROTOCOL'));
  const apiTimeoutMs = parseTimeoutMs(readRawEnv('VITE_API_TIMEOUT_MS'));
  const enableRelevantDocChecks = parseBooleanFlag(
    readRawEnv('VITE_ENABLE_RELEVANT_DOC_CHECKS'),
    true
  );
  const requireDriverInQuickMode = parseBooleanFlag(
    readRawEnv('VITE_REQUIRE_DRIVER_QUICK_MODE'),
    false
  );
  const requireNotRequiredDocReason = parseBooleanFlag(
    readRawEnv('VITE_REQUIRE_DOC_NOT_REQUIRED_REASON'),
    false
  );

  return {
    dataMode,
    apiBaseUrl,
    realtimeUrl,
    realtimeProtocol,
    apiTimeoutMs,
    enableRelevantDocChecks,
    requireDriverInQuickMode,
    requireNotRequiredDocReason,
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
