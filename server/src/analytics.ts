/** Read-only analytics computed from exactly the rows the caller may see (row-level security). */
import { computeDistrictGeoAnalytics, type GeoEventCategory } from '../../src/lib/gisAnalytics';
import { computeOperationalInsights } from '../../src/lib/anomalyAnalytics';
import { computeStaffingSummary } from '../../src/lib/deploymentEngine';
import type { User, UserRole } from '../../src/types';
import { HttpError, transaction, type Db } from './db';
import { readSnapshot } from './state';

const COMMAND: UserRole[] = ['supervisor', 'admin'];

export async function analytics(db: Db, user: User, path: string, url: URL): Promise<unknown> {
  const roles = path === '/api/deployments/summary' ? [...COMMAND, 'station_roster_manager' as const] : COMMAND;
  if (!roles.includes(user.role)) throw new HttpError(403, 'FORBIDDEN', 'Analytics are restricted.');
  const q = (name: string) => url.searchParams.get(name) || undefined;
  const day = (name: string) => {
    const v = q(name);
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HttpError(422, 'VALIDATION', `${name} must be YYYY-MM-DD.`);
    return v;
  };
  const s = (await transaction(db.reader, (c) => readSnapshot(c, user))) as never as Record<string, never>;

  if (path === '/api/analytics/geo') {
    return computeDistrictGeoAnalytics({
      checkPosts: s.checkPosts, inspections: s.inspections, incidents: s.incidents, journeys: s.journeys,
      journeyEvents: s.journeyEvents, journeyAlerts: s.journeyAlerts, travelTimeAnomalies: s.travelTimeAnomalies,
      filter: {
        fromDate: day('from'), toDate: day('to'), taluk: q('taluk'), checkPostId: q('checkPostId'),
        category: q('category') as GeoEventCategory | undefined,
      },
    });
  }
  if (path === '/api/deployments/summary') {
    return computeStaffingSummary(s.checkPosts, s.officerAssignments, s.reinforcementRequests);
  }
  const period = Number(q('periodDays'));
  return {
    insights: computeOperationalInsights({
      checkPosts: s.checkPosts, inspections: s.inspections, incidents: s.incidents, config: s.anomalyConfig,
      filter: {
        ...([7, 14, 30].includes(period) ? { periodDays: period as 7 | 14 | 30 } : {}),
        fromDate: day('from'), toDate: day('to'), taluk: q('taluk'), checkPostId: q('checkPostId'),
      },
    }).insights,
    reviews: s.insightReviews ?? {},
  };
}
