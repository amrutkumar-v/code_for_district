import {
  SHIVAMOGGA_TALUKS,
  type CheckPost,
  type Incident,
  type Inspection,
  type JourneyAlert,
  type JourneyEvent,
  type TravelTimeAnomaly,
  type VehicleJourney,
} from '../types';
import { isWithinDateRange } from '../components/command/commandUtils';
import { isActiveJourneyStatus, isJourneyOverdue } from './journeyEngine';

export type GeoEventCategory =
  | 'all'
  | 'inspections'
  | 'incidents'
  | 'route_discrepancies'
  | 'travel_time_anomalies';

export interface GeoAnalyticsFilter {
  fromDate?: string;
  toDate?: string;
  taluk?: string; // 'all' | taluk name
  checkPostId?: string; // 'all' | checkPost.id
  category?: GeoEventCategory;
  graceMinutes?: number;
  nowMs?: number;
}

export interface TalukAggregateStat {
  taluk: string;
  checkPostCount: number;
  activeCheckPostCount: number;
  inspectionsTotal: number;
  inspectionsCleared: number;
  inspectionsDocIssue: number;
  inspectionsSuspected: number;
  incidentsTotal: number;
  incidentsOpen: number;
  expectedArrivals: number;
  recordedArrivals: number;
  overdueJourneys: number;
  routeDiscrepancies: number;
  travelTimeAnomalies: number;
  metricCount: number; // Selected category count for choropleth shading
}

export interface CheckPostAggregateStat {
  checkPostId: string;
  checkPostName: string;
  taluk: string;
  status: CheckPost['status'];
  inspectionsTotal: number;
  inspectionsToday: number;
  incidentsOpen: number;
  expectedArrivals: number;
  recordedArrivals: number;
  overdueJourneys: number;
  unresolvedDiscrepancies: number;
  travelTimeAnomalies: number;
  lastActivityAt: string | null;
}

export interface DistrictGeoAnalyticsResult {
  byTaluk: TalukAggregateStat[];
  byCheckPost: CheckPostAggregateStat[];
  totals: {
    inspectionsTotal: number;
    incidentsTotal: number;
    incidentsOpen: number;
    expectedArrivals: number;
    recordedArrivals: number;
    overdueJourneys: number;
    routeDiscrepancies: number;
    travelTimeAnomalies: number;
  };
  maxTalukMetric: number;
}

function getTalukOfPost(post: CheckPost): string {
  if (post.taluk && post.taluk.trim()) return post.taluk.trim();
  const hay = `${post.name} ${post.policeStation}`.toLowerCase();
  if (hay.includes('bhadravathi') || hay.includes('bhadravati')) return 'Bhadravati';
  if (hay.includes('sagara') || hay.includes('sagar')) return 'Sagar';
  if (hay.includes('shikaripura')) return 'Shikaripura';
  if (hay.includes('soraba') || hay.includes('sorab')) return 'Soraba';
  if (hay.includes('thirthahalli') || hay.includes('tirthahalli')) return 'Thirthahalli';
  if (hay.includes('hosanagara')) return 'Hosanagara';
  return 'Shivamogga';
}

function isSameLocalDay(iso: string, nowMs: number): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date(nowMs);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

/**
 * Pure aggregate district-level geographical analytics.
 * Returns strictly aggregate counts — never driver PII, never criminality scores.
 */
export function computeDistrictGeoAnalytics(params: {
  checkPosts: CheckPost[];
  inspections: Inspection[];
  incidents: Incident[];
  journeys: VehicleJourney[];
  journeyEvents: JourneyEvent[];
  journeyAlerts: JourneyAlert[];
  travelTimeAnomalies: TravelTimeAnomaly[];
  filter?: GeoAnalyticsFilter;
}): DistrictGeoAnalyticsResult {
  const {
    checkPosts,
    inspections,
    incidents,
    journeys,
    journeyEvents,
    journeyAlerts,
    travelTimeAnomalies,
    filter = {},
  } = params;

  const fromDate = filter.fromDate ?? '';
  const toDate = filter.toDate ?? '';
  const talukFilter = filter.taluk ?? 'all';
  const postFilter = filter.checkPostId ?? 'all';
  const category = filter.category ?? 'all';
  const graceMinutes = filter.graceMinutes ?? 30;
  const nowMs = filter.nowMs ?? Date.now();

  const matchesDate = (iso: string) =>
    !fromDate && !toDate ? true : isWithinDateRange(iso, fromDate, toDate);

  const postTalukMap = new Map<string, string>();
  for (const cp of checkPosts) {
    postTalukMap.set(cp.id, getTalukOfPost(cp));
  }

  const scopedPosts = checkPosts.filter((cp) => {
    if (talukFilter !== 'all' && getTalukOfPost(cp) !== talukFilter) return false;
    if (postFilter !== 'all' && cp.id !== postFilter) return false;
    return true;
  });
  const scopedPostIds = new Set(scopedPosts.map((p) => p.id));

  // Initialize all 7 canonical taluks so charts/tables stay structurally complete
  const talukMap = new Map<string, TalukAggregateStat>();
  for (const name of SHIVAMOGGA_TALUKS) {
    if (talukFilter !== 'all' && name !== talukFilter) continue;
    talukMap.set(name, {
      taluk: name,
      checkPostCount: 0,
      activeCheckPostCount: 0,
      inspectionsTotal: 0,
      inspectionsCleared: 0,
      inspectionsDocIssue: 0,
      inspectionsSuspected: 0,
      incidentsTotal: 0,
      incidentsOpen: 0,
      expectedArrivals: 0,
      recordedArrivals: 0,
      overdueJourneys: 0,
      routeDiscrepancies: 0,
      travelTimeAnomalies: 0,
      metricCount: 0,
    });
  }

  const postStatMap = new Map<string, CheckPostAggregateStat>();
  const bumpLastActivity = (postId: string, iso: string) => {
    const stat = postStatMap.get(postId);
    if (!stat || !iso) return;
    if (!stat.lastActivityAt || new Date(iso).getTime() > new Date(stat.lastActivityAt).getTime()) {
      stat.lastActivityAt = iso;
    }
  };

  for (const cp of checkPosts) {
    const tName = getTalukOfPost(cp);
    const tStat = talukMap.get(tName);
    if (tStat && scopedPostIds.has(cp.id)) {
      tStat.checkPostCount += 1;
      if (cp.status === 'active') tStat.activeCheckPostCount += 1;
    }
    postStatMap.set(cp.id, {
      checkPostId: cp.id,
      checkPostName: cp.name,
      taluk: tName,
      status: cp.status,
      inspectionsTotal: 0,
      inspectionsToday: 0,
      incidentsOpen: 0,
      expectedArrivals: 0,
      recordedArrivals: 0,
      overdueJourneys: 0,
      unresolvedDiscrepancies: 0,
      travelTimeAnomalies: 0,
      lastActivityAt: null,
    });
  }

  for (const ins of inspections) {
    const pStat = postStatMap.get(ins.checkPostId);
    if (pStat) {
      if (isSameLocalDay(ins.createdAt, nowMs)) pStat.inspectionsToday += 1;
      bumpLastActivity(ins.checkPostId, ins.createdAt);
    }
    if (!scopedPostIds.has(ins.checkPostId) || !matchesDate(ins.createdAt)) continue;
    if (pStat) pStat.inspectionsTotal += 1;

    const tName = postTalukMap.get(ins.checkPostId);
    const tStat = tName ? talukMap.get(tName) : undefined;
    if (tStat) {
      tStat.inspectionsTotal += 1;
      if (ins.result === 'cleared') tStat.inspectionsCleared += 1;
      else if (ins.result === 'document_issue') tStat.inspectionsDocIssue += 1;
      else if (ins.result === 'suspected') tStat.inspectionsSuspected += 1;
    }
  }

  for (const inc of incidents) {
    const pStat = postStatMap.get(inc.checkPostId);
    if (pStat) {
      bumpLastActivity(inc.checkPostId, inc.createdAt);
    }
    if (!scopedPostIds.has(inc.checkPostId) || !matchesDate(inc.createdAt)) continue;
    if (pStat && inc.status !== 'closed') pStat.incidentsOpen += 1;

    const tName = postTalukMap.get(inc.checkPostId);
    const tStat = tName ? talukMap.get(tName) : undefined;
    if (tStat) {
      tStat.incidentsTotal += 1;
      if (inc.status !== 'closed') tStat.incidentsOpen += 1;
    }
  }

  for (const jrn of journeys) {
    const destId = jrn.expectedNextCheckpostId;
    if (!destId || !isActiveJourneyStatus(jrn.status)) continue;
    if (!scopedPostIds.has(destId) || !matchesDate(jrn.startedAt)) continue;
    const pStat = postStatMap.get(destId);
    const tName = postTalukMap.get(destId);
    const tStat = tName ? talukMap.get(tName) : undefined;
    const overdue = isJourneyOverdue(jrn, nowMs, graceMinutes);
    if (pStat) {
      pStat.expectedArrivals += 1;
      if (overdue) pStat.overdueJourneys += 1;
      bumpLastActivity(destId, jrn.lastSeenAt);
    }
    if (tStat) {
      tStat.expectedArrivals += 1;
      if (overdue) tStat.overdueJourneys += 1;
    }
  }

  for (const ev of journeyEvents) {
    const cpId = ev.actualCheckpostId ?? ev.checkpostId;
    const pStat = postStatMap.get(cpId);
    if (pStat) bumpLastActivity(cpId, ev.observedAt);
    if (!scopedPostIds.has(cpId) || !matchesDate(ev.observedAt)) continue;
    const tName = postTalukMap.get(cpId);
    const tStat = tName ? talukMap.get(tName) : undefined;
    if (ev.eventType === 'CHECKPOINT_ARRIVED' || ev.eventType === 'ROUTE_DISCREPANCY') {
      if (pStat) pStat.recordedArrivals += 1;
      if (tStat) tStat.recordedArrivals += 1;
    }
  }

  for (const alert of journeyAlerts) {
    if (alert.alertType !== 'ROUTE_DISCREPANCY') continue;
    const cpId = alert.actualCheckpostId ?? alert.expectedCheckpostId;
    if (!cpId || !scopedPostIds.has(cpId) || !matchesDate(alert.observedAt)) continue;
    const pStat = postStatMap.get(cpId);
    const tName = postTalukMap.get(cpId);
    const tStat = tName ? talukMap.get(tName) : undefined;
    if (alert.status !== 'RESOLVED' && pStat) {
      pStat.unresolvedDiscrepancies += 1;
    }
    if (tStat) tStat.routeDiscrepancies += 1;
  }

  for (const an of travelTimeAnomalies) {
    const cpId = an.actualCheckpostId;
    if (!scopedPostIds.has(cpId) || !matchesDate(an.actualArrivalAt)) continue;
    const pStat = postStatMap.get(cpId);
    const tName = postTalukMap.get(cpId);
    const tStat = tName ? talukMap.get(tName) : undefined;
    if (an.reviewStatus !== 'RESOLVED' && pStat) {
      pStat.travelTimeAnomalies += 1;
    }
    if (tStat) tStat.travelTimeAnomalies += 1;
  }

  let maxTalukMetric = 0;
  const byTaluk = Array.from(talukMap.values()).map((t) => {
    const metricCount =
      category === 'inspections'
        ? t.inspectionsTotal
        : category === 'incidents'
          ? t.incidentsTotal
          : category === 'route_discrepancies'
            ? t.routeDiscrepancies
            : category === 'travel_time_anomalies'
              ? t.travelTimeAnomalies
              : t.inspectionsTotal + t.incidentsTotal + t.routeDiscrepancies + t.travelTimeAnomalies;
    if (metricCount > maxTalukMetric) maxTalukMetric = metricCount;
    return { ...t, metricCount };
  });

  const totals = byTaluk.reduce(
    (acc, t) => ({
      inspectionsTotal: acc.inspectionsTotal + t.inspectionsTotal,
      incidentsTotal: acc.incidentsTotal + t.incidentsTotal,
      incidentsOpen: acc.incidentsOpen + t.incidentsOpen,
      expectedArrivals: acc.expectedArrivals + t.expectedArrivals,
      recordedArrivals: acc.recordedArrivals + t.recordedArrivals,
      overdueJourneys: acc.overdueJourneys + t.overdueJourneys,
      routeDiscrepancies: acc.routeDiscrepancies + t.routeDiscrepancies,
      travelTimeAnomalies: acc.travelTimeAnomalies + t.travelTimeAnomalies,
    }),
    {
      inspectionsTotal: 0,
      incidentsTotal: 0,
      incidentsOpen: 0,
      expectedArrivals: 0,
      recordedArrivals: 0,
      overdueJourneys: 0,
      routeDiscrepancies: 0,
      travelTimeAnomalies: 0,
    }
  );

  const byCheckPost = scopedPosts
    .map((cp) => postStatMap.get(cp.id)!)
    .filter(Boolean);

  return { byTaluk, byCheckPost, totals, maxTalukMetric };
}
