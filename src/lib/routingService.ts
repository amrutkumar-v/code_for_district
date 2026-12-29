import { isBackendMode } from '../config/env';
import { apiClient } from './apiClient';
import type {
  CheckPost,
  CheckpostRouteEstimate,
  RouteEstimateSource,
} from '../types';
import { isEstimateStale } from './travelTimeEngine';

export interface RouteCoordinates {
  lat: number;
  lng: number;
}

export interface RoutingProviderRequest {
  originCheckpostId: string;
  destinationCheckpostId: string;
  origin: RouteCoordinates; // Coordinates ONLY — never send vehicle numbers or PII!
  destination: RouteCoordinates;
}

export interface RoutingProviderAdapter {
  id: Extract<RouteEstimateSource, 'osrm' | 'valhalla' | 'authorized_provider'>;
  label: string;
  fetchEstimate(req: RoutingProviderRequest): Promise<CheckpostRouteEstimate>;
}

const DEFAULT_TIMEOUT_MS = 4500;
const MIN_REQUEST_INTERVAL_MS = 1100; // Respect public OSRM fair-use limits
const ROAD_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

let lastExternalCallMs = 0;
const inflightRequests = new Map<string, Promise<CheckpostRouteEstimate>>();

function pairKey(originId: string, destId: string): string {
  return `${originId}->${destId}`;
}

function makeEstimateId(originId: string, destId: string): string {
  return `rte-${originId}-${destId}`;
}

/**
 * Public OSRM adapter (free/no-key demo server).
 * Transmits strictly origin/destination coordinates — zero PII or vehicle plates.
 */
export const osrmAdapter: RoutingProviderAdapter = {
  id: 'osrm',
  label: 'OSRM Public Road Router',
  async fetchEstimate(req) {
    const waitMs = lastExternalCallMs + MIN_REQUEST_INTERVAL_MS - Date.now();
    if (waitMs > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, waitMs));
    }
    lastExternalCallMs = Date.now();

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);

    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${req.origin.lng},${req.origin.lat};${req.destination.lng},${req.destination.lat}?overview=simplified&geometries=geojson`;
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`OSRM responded with HTTP ${response.status}`);
      }
      const data = (await response.json()) as {
        code?: string;
        routes?: {
          distance?: number;
          duration?: number;
          geometry?: { coordinates?: [number, number][] };
        }[];
      };
      const route = data.routes?.[0];
      if (
        data.code !== 'Ok' ||
        !route ||
        typeof route.distance !== 'number' ||
        typeof route.duration !== 'number'
      ) {
        throw new Error('OSRM returned no drivable route for this checkpoint pair.');
      }

      const now = new Date();
      const geometry: [number, number][] | undefined =
        route.geometry?.coordinates?.map(([lng, lat]) => [lat, lng]);

      return {
        id: makeEstimateId(req.originCheckpostId, req.destinationCheckpostId),
        originCheckpostId: req.originCheckpostId,
        destinationCheckpostId: req.destinationCheckpostId,
        roadDistanceKm: Number((route.distance / 1000).toFixed(1)),
        estimatedDurationMinutes: Math.max(1, Math.round(route.duration / 60)),
        source: 'osrm',
        calculatedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + ROAD_CACHE_TTL_MS).toISOString(),
        estimateQuality: 'high',
        optionalRouteGeometry: geometry,
        configuredBy: null,
        overrideReason: null,
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('OSRM routing request timed out (4.5s).');
      }
      throw err instanceof Error
        ? err
        : new Error('OSRM routing provider is unreachable.');
    } finally {
      window.clearTimeout(timer);
    }
  },
};

/** BACKEND mode: the server asks the authorised router; the browser never calls a public one. */
export const serverAdapter: RoutingProviderAdapter = {
  id: 'authorized_provider',
  label: 'Authorised road router',
  fetchEstimate: (req) =>
    apiClient.post<CheckpostRouteEstimate>('/api/routing/estimate', {
      originCheckpostId: req.originCheckpostId,
      destinationCheckpostId: req.destinationCheckpostId,
    }),
};

/** Adapter placeholder for future self-hosted Valhalla deployment. */
export const valhallaAdapter: RoutingProviderAdapter = {
  id: 'valhalla',
  label: 'Valhalla (Not Configured)',
  async fetchEstimate() {
    throw new Error(
      'Valhalla routing endpoint is not configured.'
    );
  },
};

/** Adapter placeholder for future authorized backend routing proxy. */
export const authorizedProviderAdapter: RoutingProviderAdapter = {
  id: 'authorized_provider',
  label: 'Authorized Backend Routing Proxy (Not Configured)',
  async fetchEstimate() {
    throw new Error(
      'Authorized routing backend proxy is not connected.'
    );
  },
};

export interface ResolveRouteEstimateResult {
  estimate: CheckpostRouteEstimate | null;
  status: 'fresh_live' | 'admin_override' | 'cache_hit' | 'stale_cache' | 'fictional_fallback' | 'unavailable';
  isStale: boolean;
  shouldPersistToCache: boolean;
  message: string;
}

/**
 * Finds the best stored estimate synchronously (no network call).
 * Used on arrival evaluation, dashboard summaries, and rapid lookups.
 */
export function findLocalRouteEstimate(
  originId: string,
  destId: string,
  estimates: CheckpostRouteEstimate[]
): CheckpostRouteEstimate | null {
  return (
    estimates.find(
      (e) =>
        e.originCheckpostId === originId && e.destinationCheckpostId === destId
    ) ?? null
  );
}

/**
 * Resolves a checkpoint-pair road estimate using strict priority:
 * 1. Admin-configured override (unless forceRefresh is requested)
 * 2. Valid non-expired cached road estimate (unless forceRefresh is requested)
 * 3. Live routing provider (OSRM, coordinates only, deduplicated & throttled)
 * 4. Expired cached road estimate (flagged stale)
 * 5. Fictional demo matrix fallback (explicitly labeled)
 * 6. Unavailable (never fabricates straight-line distance as road distance!)
 */
export async function resolveRouteEstimate(options: {
  originPost: CheckPost;
  destPost: CheckPost;
  estimates: CheckpostRouteEstimate[];
  forceRefresh?: boolean;
  skipNetwork?: boolean;
  provider?: RoutingProviderAdapter;
}): Promise<ResolveRouteEstimateResult> {
  const {
    originPost,
    destPost,
    estimates,
    forceRefresh = false,
    skipNetwork = false,
    provider = isBackendMode() ? serverAdapter : osrmAdapter,
  } = options;

  const existing = findLocalRouteEstimate(originPost.id, destPost.id, estimates);
  const nowMs = Date.now();
  const stale = isEstimateStale(existing, nowMs);

  // 1. Respect admin-configured overrides unless admin explicitly forces refresh
  if (!forceRefresh && existing && existing.source === 'admin_configured') {
    return {
      estimate: existing,
      status: 'admin_override',
      isStale: stale,
      shouldPersistToCache: false,
      message: 'Using administrator-configured route estimate.',
    };
  }

  // 2. Use valid non-expired cached road estimate without hitting the network
  if (
    !forceRefresh &&
    existing &&
    (existing.source === 'osrm' ||
      existing.source === 'valhalla' ||
      existing.source === 'authorized_provider' ||
      existing.source === 'cached_road') &&
    !stale
  ) {
    return {
      estimate: existing,
      status: 'cache_hit',
      isStale: false,
      shouldPersistToCache: false,
      message: 'Using cached road routing estimate.',
    };
  }

  // 3. Try live routing provider only when requested/allowed
  if (!skipNetwork) {
    const key = `${provider.id}:${pairKey(originPost.id, destPost.id)}`;
    try {
      let pending = inflightRequests.get(key);
      if (!pending) {
        pending = provider.fetchEstimate({
          originCheckpostId: originPost.id,
          destinationCheckpostId: destPost.id,
          origin: { lat: originPost.lat, lng: originPost.lng },
          destination: { lat: destPost.lat, lng: destPost.lng },
        });
        inflightRequests.set(key, pending);
        pending.finally(() => inflightRequests.delete(key)).catch(() => {});
      }
      const liveEstimate = await pending;
      // Preserve any existing configured tolerances on refresh
      if (existing) {
        if (existing.earlyToleranceMinutes !== undefined) {
          liveEstimate.earlyToleranceMinutes = existing.earlyToleranceMinutes;
        }
        if (existing.lateToleranceMinutes !== undefined) {
          liveEstimate.lateToleranceMinutes = existing.lateToleranceMinutes;
        }
        if (existing.vehicleCategoryTolerances) {
          liveEstimate.vehicleCategoryTolerances = existing.vehicleCategoryTolerances;
        }
      }
      return {
        estimate: liveEstimate,
        status: 'fresh_live',
        isStale: false,
        shouldPersistToCache: true,
        message: `Fetched live road estimate from ${provider.label} (coordinates only; no PII sent).`,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Routing provider unavailable.';
      if (existing) {
        if (existing.source === 'fictional_demo') {
          return {
            estimate: existing,
            status: 'fictional_fallback',
            isStale: false,
            shouldPersistToCache: false,
            message: `${errMsg} Falling back to local matrix estimate (not live road measurement).`,
          };
        }
        return {
          estimate: existing,
          status: 'stale_cache',
          isStale: true,
          shouldPersistToCache: false,
          message: `${errMsg} Using previously cached estimate (marked stale).`,
        };
      }
      return {
        estimate: null,
        status: 'unavailable',
        isStale: false,
        shouldPersistToCache: false,
        message: `${errMsg} No cached or configured estimate exists — enter duration manually or leave blank (TTAD unavailable).`,
      };
    }
  }

  // Network skipped: fall back to any stored local estimate
  if (existing) {
    return {
      estimate: existing,
      status:
        existing.source === 'fictional_demo'
          ? 'fictional_fallback'
          : stale
            ? 'stale_cache'
            : 'cache_hit',
      isStale: stale,
      shouldPersistToCache: false,
      message:
        existing.source === 'fictional_demo'
          ? 'Using local fallback route estimate (offline matrix).'
          : stale
            ? 'Using stale cached estimate.'
            : 'Using local stored estimate.',
    };
  }

  return {
    estimate: null,
    status: 'unavailable',
    isStale: false,
    shouldPersistToCache: false,
    message:
      'No stored route estimate for this checkpoint pair. Enter expected duration manually or leave blank.',
  };
}
