/**
 * Road estimates from an authorised, OSRM-compatible router chosen by the operator.
 * Only check-post coordinates leave the server; without ECP_ROUTING_URL nothing is sent anywhere.
 */
import type { CheckpostRouteEstimate, User } from '../../src/types';
import { rateLimit } from './auth';
import { HttpError, transaction, type Db } from './db';
import { setReadScope } from './state';

const URL_BASE = (process.env.ECP_ROUTING_URL ?? '').replace(/\/+$/, '');
const TOKEN = process.env.ECP_ROUTING_TOKEN ?? '';
const TTL_MS = 7 * 24 * 3600_000;

export async function routeEstimate(db: Db, user: User, originId: unknown, destinationId: unknown): Promise<CheckpostRouteEstimate> {
  if (!['officer', 'supervisor', 'admin'].includes(user.role)) throw new HttpError(403, 'FORBIDDEN', 'Route estimates are restricted.');
  if (typeof originId !== 'string' || typeof destinationId !== 'string' || originId === destinationId) {
    throw new HttpError(422, 'VALIDATION', 'Choose two different check posts.');
  }
  const { posts, saved } = await transaction(db.reader, async (c) => {
    await setReadScope(c, user);
    const posts = await c.query('select id, doc from ecp.check_posts where id = any($1)', [[originId, destinationId]]);
    const saved = await c.query(
      `select doc from ecp.route_estimates where doc->>'originCheckpostId' = $1 and doc->>'destinationCheckpostId' = $2`,
      [originId, destinationId]
    );
    return { posts: posts.rows, saved: saved.rows[0]?.doc as CheckpostRouteEstimate | undefined };
  });
  const from = posts.find((p) => p.id === originId)?.doc;
  const to = posts.find((p) => p.id === destinationId)?.doc;
  if (!from || !to) throw new HttpError(404, 'NOT_FOUND', 'Check post not found.');
  if (saved?.source === 'admin_configured' || (saved?.expiresAt && Date.parse(saved.expiresAt) > Date.now())) return saved;
  if (!URL_BASE) throw new HttpError(503, 'ROUTING_NOT_CONFIGURED', 'No authorised routing provider is configured.');

  rateLimit(`routing:${user.id}`, 20, 60_000);
  const response = await fetch(
    `${URL_BASE}/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=simplified&geometries=geojson`,
    { signal: AbortSignal.timeout(8000), headers: TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {} }
  ).catch(() => null);
  const route = response?.ok ? ((await response.json().catch(() => null)) as never as { routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[] })?.routes?.[0] : undefined;
  if (!route || !Number.isFinite(route.distance) || !Number.isFinite(route.duration)) {
    throw new HttpError(502, 'ROUTING_UNAVAILABLE', 'The routing provider did not return a route.');
  }
  const now = Date.now();
  return {
    id: saved?.id ?? `route-${originId}-${destinationId}`,
    originCheckpostId: originId,
    destinationCheckpostId: destinationId,
    roadDistanceKm: Number((route.distance / 1000).toFixed(1)),
    estimatedDurationMinutes: Math.max(1, Math.round(route.duration / 60)),
    source: 'authorized_provider',
    calculatedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + TTL_MS).toISOString(),
    estimateQuality: 'high',
    optionalRouteGeometry: route.geometry?.coordinates?.map(([lng, lat]) => [lat, lng]),
    configuredBy: null,
    overrideReason: null,
  };
}
