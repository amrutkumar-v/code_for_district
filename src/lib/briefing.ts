/** District briefing computed from the records the reader may see. Counts only: nothing is estimated. */
import type {
  CheckPost, Incident, Inspection, JourneyAlert, ReinforcementRequest, SeizureItemRecord,
  TravelTimeAnomaly, VehicleJourney,
} from '../types';
import { istDate } from './ist';
import { addDaysToIsoDate, daysBetweenIsoDates } from './deploymentEngine';
import type { PostWorkload } from './workload';

export interface BriefingInput {
  checkPosts: CheckPost[];
  inspections: Inspection[];
  incidents: Incident[];
  seizureItems: SeizureItemRecord[];
  journeys: VehicleJourney[];
  journeyAlerts: JourneyAlert[];
  travelTimeAnomalies: TravelTimeAnomaly[];
  reinforcementRequests: ReinforcementRequest[];
  /** Current staffing per post, from the workload engine. */
  workload: PostWorkload[];
}

export interface Ref {
  id: string;
  label: string;
  to: string;
}

export interface Briefing {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  activePosts: Ref[];
  inactivePosts: Ref[];
  inspections: Ref[];
  previousInspections: number;
  inspectionsByPost: { post: CheckPost; current: number; previous: number }[];
  incidentsReported: Ref[];
  /** Acknowledged, under investigation or closed by a supervisor. Not a legal finding. */
  incidentsConfirmed: Ref[];
  priorityOpen: Ref[];
  cashObservations: Ref[];
  cashKnownTotal: number;
  cashUnknownCount: number;
  goodsObservations: Ref[];
  seizures: Ref[];
  seizuresByDisposition: Record<string, number>;
  awaitingAuthorization: Ref[];
  discrepancies: Ref[];
  openDiscrepancies: Ref[];
  anomalies: Ref[];
  openAnomalies: Ref[];
  shortages: { post: CheckPost; shortage: number; basis: 'roster' | 'assignments' }[];
  pendingRequests: Ref[];
  actions: { code: BriefingAction; count: number; refs: Ref[] }[];
}

export type BriefingAction =
  | 'priority_incidents'
  | 'unacknowledged_incidents'
  | 'custody_authorization'
  | 'route_alerts'
  | 'time_anomalies'
  | 'staffing'
  | 'reinforcement_requests';

/** Priority rule, stated on the briefing itself: weapons or drugs, or open for more than 24 hours. */
export const isPriorityOpen = (i: Incident, now: Date) =>
  i.status !== 'closed' &&
  (i.category === 'weapons' || i.category === 'drugs' || now.getTime() - new Date(i.createdAt).getTime() > 24 * 3_600_000);

export function computeBriefing(data: BriefingInput, from: string, to: string, now = new Date()): Briefing {
  const days = daysBetweenIsoDates(from, to) + 1;
  const previousTo = addDaysToIsoDate(from, -1);
  const previousFrom = addDaysToIsoDate(from, -days);
  const within = (iso: string, a = from, b = to) => {
    const d = istDate(iso);
    return d >= a && d <= b;
  };
  const posts = new Map(data.checkPosts.map((p) => [p.id, p.name]));
  const at = (id: string) => posts.get(id) ?? id;

  const inspectionRef = (i: Inspection): Ref => ({ id: i.id, label: `${i.refNo} · ${i.vehicleNo} · ${at(i.checkPostId)}`, to: `/history?ref=${encodeURIComponent(i.refNo)}` });
  const incidentRef = (i: Incident): Ref => ({ id: i.id, label: `${i.id} · ${i.category} · ${at(i.checkPostId)} · ${i.status}`, to: `/incidents/${i.id}` });
  const journeyRef = (id: string, label: string, key: string): Ref => ({ id: key, label, to: `/map?journey=${id}` });

  const inspections = data.inspections.filter((i) => within(i.createdAt));
  const previous = data.inspections.filter((i) => within(i.createdAt, previousFrom, previousTo));
  const reported = data.incidents.filter((i) => within(i.createdAt));
  const priority = data.incidents.filter((i) => istDate(i.createdAt) <= to && isPriorityOpen(i, now));
  const cash = inspections.filter((i) => i.cashAmount !== null && i.cashAmount !== undefined ? i.cashAmount > 0 : i.quickFindings?.includes('cash'));
  const goods = inspections.filter((i) => Boolean(i.goods?.trim()) || i.quickFindings?.includes('commercial_goods'));
  const seizures = data.seizureItems.filter((s) => within(s.recordedAt));
  const waiting = data.seizureItems.filter((s) => s.authorizationStatus === 'pending_authorization' && s.disposition !== 'reported' && s.disposition !== 'referred_for_examination');
  const alerts = data.journeyAlerts.filter((a) => a.alertType === 'ROUTE_DISCREPANCY' && within(a.observedAt));
  const openAlerts = data.journeyAlerts.filter((a) => a.status !== 'RESOLVED' && istDate(a.observedAt) <= to);
  const anomalies = data.travelTimeAnomalies.filter((a) => within(a.actualArrivalAt));
  const openAnomalies = data.travelTimeAnomalies.filter((a) => a.reviewStatus !== 'RESOLVED' && istDate(a.actualArrivalAt) <= to);
  const pending = data.reinforcementRequests.filter((r) => r.status === 'pending' || r.status === 'acknowledged');
  const shortages = data.workload.filter((w) => w.staffing.shortage > 0).map((w) => ({ post: w.post, shortage: w.staffing.shortage, basis: w.staffing.basis }));

  const alertRef = (a: JourneyAlert) => journeyRef(a.journeyId, `${a.vehicleNumber} · ${a.alertType} · ${a.actualCheckpostId ? at(a.actualCheckpostId) : '—'} · ${a.status}`, a.id);
  const anomalyRef = (a: TravelTimeAnomaly) => journeyRef(a.journeyId, `${a.vehicleNumber} · ${a.anomalyType} ${a.deviationMinutes} min · ${at(a.actualCheckpostId)}`, a.id);
  const requestRef = (r: ReinforcementRequest): Ref => ({ id: r.id, label: `${at(r.checkPostId)} · +${r.additionalOfficersNeeded} · ${r.urgency} · ${r.status}`, to: '/dashboard#coordination' });

  const actions: Briefing['actions'] = [];
  const suggest = (code: BriefingAction, refs: Ref[]) => {
    if (refs.length) actions.push({ code, count: refs.length, refs });
  };
  suggest('priority_incidents', priority.map(incidentRef));
  suggest('unacknowledged_incidents', data.incidents.filter((i) => i.status === 'reported' && istDate(i.createdAt) <= to).map(incidentRef));
  suggest('custody_authorization', waiting.map((s) => ({ id: s.id, label: `${s.itemCategory} · ${s.description} · ${at(s.checkPostId)}`, to: `/incidents/${s.incidentId}` })));
  suggest('route_alerts', openAlerts.map(alertRef));
  suggest('time_anomalies', openAnomalies.map(anomalyRef));
  suggest('staffing', shortages.map((s) => ({ id: s.post.id, label: `${s.post.name} · -${s.shortage}`, to: `/map?post=${s.post.id}` })));
  suggest('reinforcement_requests', pending.map(requestRef));

  const byDisposition: Record<string, number> = {};
  for (const s of seizures) byDisposition[s.disposition] = (byDisposition[s.disposition] ?? 0) + 1;

  return {
    from, to, previousFrom, previousTo,
    activePosts: data.checkPosts.filter((p) => p.status === 'active').map((p) => ({ id: p.id, label: p.name, to: `/map?post=${p.id}` })),
    inactivePosts: data.checkPosts.filter((p) => p.status !== 'active').map((p) => ({ id: p.id, label: p.name, to: `/map?post=${p.id}` })),
    inspections: inspections.map(inspectionRef),
    previousInspections: previous.length,
    inspectionsByPost: data.checkPosts
      .map((post) => ({ post, current: inspections.filter((i) => i.checkPostId === post.id).length, previous: previous.filter((i) => i.checkPostId === post.id).length }))
      .filter((r) => r.current || r.previous)
      .sort((a, b) => b.current - a.current),
    incidentsReported: reported.map(incidentRef),
    incidentsConfirmed: reported.filter((i) => i.status !== 'reported').map(incidentRef),
    priorityOpen: priority.map(incidentRef),
    cashObservations: cash.map(inspectionRef),
    // An amount that was not recorded stays unknown; it is never counted as zero.
    cashKnownTotal: cash.reduce((sum, i) => sum + (i.cashAmount ?? 0), 0),
    cashUnknownCount: cash.filter((i) => i.cashAmount === null || i.cashAmount === undefined).length,
    goodsObservations: goods.map(inspectionRef),
    seizures: seizures.map((s) => ({ id: s.id, label: `${s.itemCategory} · ${s.quantity} ${s.unit} · ${s.disposition} · ${at(s.checkPostId)}`, to: `/incidents/${s.incidentId}` })),
    seizuresByDisposition: byDisposition,
    awaitingAuthorization: waiting.map((s) => ({ id: s.id, label: `${s.itemCategory} · ${s.description}`, to: `/incidents/${s.incidentId}` })),
    discrepancies: alerts.map(alertRef),
    openDiscrepancies: openAlerts.map(alertRef),
    anomalies: anomalies.map(anomalyRef),
    openAnomalies: openAnomalies.map(anomalyRef),
    shortages,
    pendingRequests: pending.map(requestRef),
    actions,
  };
}
