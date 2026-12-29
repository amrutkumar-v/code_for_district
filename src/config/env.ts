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
  /** Phase 21 device-security gate: keeps sensitive backend offline queueing DISABLED by default. */
  allowOfflineBackendQueue: boolean;
  /** Phase 21 roster policy gate: blocks incomplete weekly roster publication unless explicitly enabled. */
  allowRosterExceptions: boolean;
  /** Phase 21 auth UI toggle: enables MFA challenge interface when backend returns mfaRequired=true. */
  enableMfaUi: boolean;
}

const DEFAULT_TIMEOUT_MS = 12_000;

function trimEnv(val: unknown): string {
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
  // Literal static import.meta.env.VITE_* member accesses are required so Vite/Rolldown
  // statically replaces them in production bundles (do NOT alias import.meta.env!).
  const dataMode = parseDataMode(trimEnv(import.meta.env?.VITE_DATA_MODE));
  const apiBaseUrl = normalizeBaseUrl(trimEnv(import.meta.env?.VITE_API_BASE_URL));
  const realtimeUrl =
    trimEnv(import.meta.env?.VITE_REALTIME_URL) ||
    (apiBaseUrl ? `${apiBaseUrl}/api/events/stream` : '/api/events/stream');
  const realtimeProtocol = parseRealtimeProtocol(trimEnv(import.meta.env?.VITE_REALTIME_PROTOCOL));
  const apiTimeoutMs = parseTimeoutMs(trimEnv(import.meta.env?.VITE_API_TIMEOUT_MS));
  const enableRelevantDocChecks = parseBooleanFlag(
    trimEnv(import.meta.env?.VITE_ENABLE_RELEVANT_DOC_CHECKS),
    true
  );
  const requireDriverInQuickMode = parseBooleanFlag(
    trimEnv(import.meta.env?.VITE_REQUIRE_DRIVER_QUICK_MODE),
    false
  );
  const requireNotRequiredDocReason = parseBooleanFlag(
    trimEnv(import.meta.env?.VITE_REQUIRE_DOC_NOT_REQUIRED_REASON),
    false
  );
  const allowOfflineBackendQueue = parseBooleanFlag(
    trimEnv(import.meta.env?.VITE_ALLOW_OFFLINE_BACKEND_QUEUE),
    false
  );
  const allowRosterExceptions = parseBooleanFlag(
    trimEnv(import.meta.env?.VITE_ALLOW_ROSTER_EXCEPTIONS),
    false
  );
  const enableMfaUi = parseBooleanFlag(
    trimEnv(import.meta.env?.VITE_ENABLE_MFA_UI),
    true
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
    allowOfflineBackendQueue,
    allowRosterExceptions,
    enableMfaUi,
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
