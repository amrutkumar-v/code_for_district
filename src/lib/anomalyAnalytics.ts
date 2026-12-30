import type {
  AnomalyRuleConfig,
  CheckPost,
  Incident,
  IncidentCategory,
  Inspection,
  OperationalInsight,
} from '../types';

export const DEFAULT_ANOMALY_CONFIG: AnomalyRuleConfig = {
  minBaselineInspections: 5,
  minCurrentInspections: 5,
  incidentRateChangePct: 50,
  incidentAbsMinDelta: 2,
  volumeChangePct: 40,
  categoryShareDeltaPts: 25,
  minCategoryPeriodIncidents: 4,
  missingDataThresholdPct: 20,
  defaultPeriodDays: 7,
};

export interface AnomalyRuleDocumentation {
  code: OperationalInsight['ruleCode'];
  title: string;
  category: OperationalInsight['category'];
  formula: string;
  defaultThreshold: string;
  safeguard: string;
}

export const ANOMALY_RULE_DOCS: AnomalyRuleDocumentation[] = [
  {
    code: 'incident_rate_change',
    title: 'Reported Incident Rate Change',
    category: 'unusual_activity_for_review',
    formula: 'Compare (reported incidents / inspections × 100) between current and preceding equal period.',
    defaultThreshold: '≥ ±50% relative rate change AND ≥ 2 absolute incident delta (min 5 inspections per period).',
    safeguard: 'Volume-normalized so busy and quiet periods compare fairly. Never implies wrongdoing.',
  },
  {
    code: 'inspection_volume_change',
    title: 'Aggregate Inspection Volume Change',
    category: 'unusual_activity_for_review',
    formula: 'Compare (inspections / active operating days) between current and preceding equal period.',
    defaultThreshold: '≥ ±40% daily-rate change (min 5 inspections in baseline or current period).',
    safeguard: 'Uses active operating days rather than raw totals; does not expose staffing gaps.',
  },
  {
    code: 'category_mix_shift',
    title: 'Reported Category Proportion Shift',
    category: 'unusual_activity_for_review',
    formula: 'Compare each reported incident category share (%) against prior equal period share.',
    defaultThreshold: '≥ 25 percentage-point shift with ≥ 4 incidents in the current period.',
    safeguard: 'Descriptive reporting shift only; never recommends detention, seizure, or searches.',
  },
  {
    code: 'data_completeness_gap',
    title: 'Data Completeness Warning',
    category: 'data_requires_review',
    formula: 'Share of inspections in period missing operational fields (blank driver name, purpose, or goods).',
    defaultThreshold: '≥ 20% of current-period records missing key fields (min 3 records).',
    safeguard: 'Strictly a data-quality review observation, separate from operational activity trends.',
  },
  {
    code: 'reporting_total_mismatch',
    title: 'Reporting Total Reconciliation Check',
    category: 'data_requires_review',
    formula: 'Count inspections marked suspected with zero linked incident records (or orphaned incidents).',
    defaultThreshold: '≥ 1 reconciliation discrepancy inside the selected reporting period.',
    safeguard: 'Flags missing/inconsistent log linkages only; never alters stored records.',
  },
  {
    code: 'unrecorded_period_gap',
    title: 'Unrecorded Days vs Zero Activity',
    category: 'data_requires_review',
    formula: 'Counts calendar days in the selected window with zero logged records anywhere in scope.',
    defaultThreshold: '≥ 2 unrecorded days when prior baseline recorded activity on ≥ 50% of days.',
    safeguard: 'Distinguishes missing reporting from confirmed zero activity; never exposes patrol vulnerability.',
  },
];

export interface AnomalyAnalyticsFilter {
  periodDays?: 7 | 14 | 30;
  fromDate?: string; // YYYY-MM-DD (optional custom override)
  toDate?: string;   // YYYY-MM-DD
  taluk?: string;    // 'all' | taluk name
  checkPostId?: string; // 'all' | checkPost.id
  nowMs?: number;
}

export interface AnomalyAnalysisResult {
  insights: OperationalInsight[];
  periodStart: string;
  periodEnd: string;
  comparisonStart: string;
  comparisonEnd: string;
  periodDays: number;
  currentInspections: number;
  baselineInspections: number;
  currentIncidents: number;
  baselineIncidents: number;
  activeDaysCurrent: number;
  activeDaysBaseline: number;
  unrecordedDaysCurrent: number;
  insufficientBaselineCount: number;
  dataQualityNote: string;
}

function toDayIso(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDayStartMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).getTime();
}

function parseDayEndMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999).getTime();
}

function addDays(iso: string, delta: number): string {
  const dt = new Date(parseDayStartMs(iso));
  dt.setDate(dt.getDate() + delta);
  return toDayIso(dt);
}

function dayDiffInclusive(startIso: string, endIso: string): number {
  const ms = parseDayStartMs(endIso) - parseDayStartMs(startIso);
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

function countDistinctActiveDays(timestamps: string[]): number {
  const days = new Set<string>();
  for (const iso of timestamps) {
    const dt = new Date(iso);
    if (!Number.isNaN(dt.getTime())) days.add(toDayIso(dt));
  }
  return days.size;
}

function pctDiff(baseline: number, observed: number): number | null {
  if (baseline <= 0) return null;
  return Math.round(((observed - baseline) / baseline) * 100);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function makeDedupKey(
  ruleCode: OperationalInsight['ruleCode'],
  scopeType: OperationalInsight['scopeType'],
  scopeId: string,
  periodStart: string,
  periodEnd: string
): string {
  return `${ruleCode}:${scopeType}:${scopeId}:${periodStart}:${periodEnd}`;
}

function buildReportLink(
  from: string,
  to: string,
  checkPostId?: string,
  category?: IncidentCategory
): string {
  const params = new URLSearchParams();
  params.set('from', from);
  params.set('to', to);
  if (checkPostId && checkPostId !== 'all') params.set('checkPostId', checkPostId);
  if (category) params.set('category', category);
  return `/reports?${params.toString()}`;
}

/**
 * Pure explainable statistical operational anomaly engine.
 * - Strictly aggregate: zero individual officer, driver, passenger, or vehicle scoring.
 * - Volume- and duration-normalized comparisons across equal historical windows.
 * - Separates data-quality / unrecorded-day warnings from operational activity changes.
 * - Never exposes enforcement schedules, staffing gaps, or route-avoidance guidance.
 */
export function computeOperationalInsights(params: {
  checkPosts: CheckPost[];
  inspections: Inspection[];
  incidents: Incident[];
  config?: Partial<AnomalyRuleConfig>;
  filter?: AnomalyAnalyticsFilter;
}): AnomalyAnalysisResult {
  const cfg: AnomalyRuleConfig = {
    ...DEFAULT_ANOMALY_CONFIG,
    ...params.config,
  };
  const filter = params.filter ?? {};
  const nowDt = new Date(filter.nowMs ?? Date.now());
  const defaultEnd = toDayIso(nowDt);
  const periodEnd = filter.toDate?.trim() || defaultEnd;
  const periodDays =
    filter.fromDate?.trim() && filter.toDate?.trim()
      ? dayDiffInclusive(filter.fromDate.trim(), filter.toDate.trim())
      : filter.periodDays ?? cfg.defaultPeriodDays;
  const periodStart = filter.fromDate?.trim() || addDays(periodEnd, -(periodDays - 1));
  const comparisonEnd = addDays(periodStart, -1);
  const comparisonStart = addDays(comparisonEnd, -(periodDays - 1));

  const curStartMs = parseDayStartMs(periodStart);
  const curEndMs = parseDayEndMs(periodEnd);
  const baseStartMs = parseDayStartMs(comparisonStart);
  const baseEndMs = parseDayEndMs(comparisonEnd);

  const talukFilter = filter.taluk && filter.taluk !== 'all' ? filter.taluk : null;
  const postFilter =
    filter.checkPostId && filter.checkPostId !== 'all' ? filter.checkPostId : null;

  const postMap = new Map(params.checkPosts.map((p) => [p.id, p]));
  const scopedPosts = params.checkPosts.filter((p) => {
    if (postFilter && p.id !== postFilter) return false;
    if (talukFilter && (p.taluk ?? '') !== talukFilter) return false;
    return true;
  });
  const scopedPostIds = new Set(scopedPosts.map((p) => p.id));

  const inRange = (iso: string, startMs: number, endMs: number) => {
    const t = new Date(iso).getTime();
    return !Number.isNaN(t) && t >= startMs && t <= endMs;
  };

  const curIns = params.inspections.filter(
    (i) => scopedPostIds.has(i.checkPostId) && inRange(i.createdAt, curStartMs, curEndMs)
  );
  const baseIns = params.inspections.filter(
    (i) => scopedPostIds.has(i.checkPostId) && inRange(i.createdAt, baseStartMs, baseEndMs)
  );
  const curInc = params.incidents.filter(
    (i) => scopedPostIds.has(i.checkPostId) && inRange(i.createdAt, curStartMs, curEndMs)
  );
  const baseInc = params.incidents.filter(
    (i) => scopedPostIds.has(i.checkPostId) && inRange(i.createdAt, baseStartMs, baseEndMs)
  );

  const activeDaysCur = countDistinctActiveDays(curIns.map((i) => i.createdAt));
  const activeDaysBase = countDistinctActiveDays(baseIns.map((i) => i.createdAt));
  const unrecordedDaysCurrent = Math.max(0, periodDays - activeDaysCur);

  const scopeType: OperationalInsight['scopeType'] = postFilter
    ? 'checkpost'
    : talukFilter
      ? 'taluk'
      : 'district';
  const scopeId = postFilter ?? talukFilter ?? 'shivamogga-district';
  const scopeLabel = postFilter
    ? postMap.get(postFilter)?.name ?? postFilter
    : talukFilter
      ? `${talukFilter} Taluk`
      : 'Shivamogga District';

  const insights: OperationalInsight[] = [];
  const seenDedup = new Set<string>();
  let insufficientBaselineCount = 0;

  const pushInsight = (insight: Omit<OperationalInsight, 'id' | 'dedupKey'>) => {
    const dedupKey = makeDedupKey(
      insight.ruleCode,
      insight.scopeType,
      insight.scopeId,
      insight.periodStart,
      insight.periodEnd
    );
    if (seenDedup.has(dedupKey)) return;
    seenDedup.add(dedupKey);
    insights.push({
      ...insight,
      id: `insg-${dedupKey}`,
      dedupKey,
    });
  };

  // Helper to evaluate a scope (district/taluk/checkpost)
  const evaluateScope = (
    sType: OperationalInsight['scopeType'],
    sId: string,
    sLabel: string,
    sCurIns: Inspection[],
    sBaseIns: Inspection[],
    sCurInc: Incident[],
    sBaseInc: Incident[],
    cpFilterId?: string
  ) => {
    const sCurDays = Math.max(1, countDistinctActiveDays(sCurIns.map((i) => i.createdAt)));
    const sBaseDays = Math.max(1, countDistinctActiveDays(sBaseIns.map((i) => i.createdAt)));
    const sCurRawDays = countDistinctActiveDays(sCurIns.map((i) => i.createdAt));
    const sBaseRawDays = countDistinctActiveDays(sBaseIns.map((i) => i.createdAt));

    // Rule 1: Incident Rate Change (volume-normalized per 100 inspections)
    if (
      sBaseIns.length >= cfg.minBaselineInspections &&
      sCurIns.length >= cfg.minCurrentInspections
    ) {
      const baseRate = round1((sBaseInc.length / sBaseIns.length) * 100);
      const curRate = round1((sCurInc.length / sCurIns.length) * 100);
      const absDelta = sCurInc.length - sBaseInc.length;
      const ratePct =
        baseRate > 0 ? Math.round(((curRate - baseRate) / baseRate) * 100) : curRate > 0 ? 100 : 0;

      if (
        Math.abs(absDelta) >= cfg.incidentAbsMinDelta &&
        Math.abs(ratePct) >= cfg.incidentRateChangePct
      ) {
        const direction = curRate > baseRate ? 'increase' : 'decrease';
        pushInsight({
          ruleCode: 'incident_rate_change',
          category: 'unusual_activity_for_review',
          title:
            direction === 'increase'
              ? `Unusual increase in reported incident rate — ${sLabel}`
              : `Notable decrease in reported incident rate — ${sLabel}`,
          scopeType: sType,
          scopeId: sId,
          scopeLabel: sLabel,
          periodStart,
          periodEnd,
          comparisonStart,
          comparisonEnd,
          baselineCount: sBaseInc.length,
          observedCount: sCurInc.length,
          baselineRate: baseRate,
          observedRate: curRate,
          rateUnit: 'per 100 inspections',
          absoluteDiff: absDelta,
          percentDiff: ratePct,
          thresholdUsed: `±${cfg.incidentRateChangePct}% rate & ≥${cfg.incidentAbsMinDelta} incident delta`,
          exactReason: `Reported incidents shifted from ${sBaseInc.length}/${sBaseIns.length} (${baseRate} per 100) in ${comparisonStart}..${comparisonEnd} to ${sCurInc.length}/${sCurIns.length} (${curRate} per 100) in ${periodStart}..${periodEnd}. Aggregate observation requiring human review — not confirmed wrongdoing.`,
          supportingData: {
            baselineInspections: sBaseIns.length,
            currentInspections: sCurIns.length,
            baselineIncidents: sBaseInc.length,
            currentIncidents: sCurInc.length,
            baselineRatePer100: baseRate,
            currentRatePer100: curRate,
          },
          periodSeries: [
            { label: 'Incidents', baseline: sBaseInc.length, current: sCurInc.length },
            { label: 'Rate / 100', baseline: baseRate, current: curRate },
          ],
          suggestedReportLink: buildReportLink(periodStart, periodEnd, cpFilterId),
        });
      }
    } else if (sBaseIns.length < cfg.minBaselineInspections || sCurIns.length < cfg.minCurrentInspections) {
      insufficientBaselineCount += 1;
    }

    // Rule 2: Aggregate Inspection Volume Change (normalized per active operating day)
    // Skip when sCurRawDays === 0 so unrecorded/missing days are handled by Rule 6 instead of falsely flagged as a 100% activity drop.
    if (
      sCurRawDays > 0 &&
      sBaseRawDays > 0 &&
      sBaseIns.length >= cfg.minBaselineInspections
    ) {
        const basePerDay = round1(sBaseIns.length / sBaseDays);
        const curPerDay = round1(sCurIns.length / sCurDays);
        const volPct = pctDiff(basePerDay, curPerDay);
        if (volPct !== null && Math.abs(volPct) >= cfg.volumeChangePct) {
          const dir = curPerDay > basePerDay ? 'increase' : 'decrease';
          pushInsight({
            ruleCode: 'inspection_volume_change',
            category: 'unusual_activity_for_review',
            title:
              dir === 'increase'
                ? `Significant increase in daily inspection volume — ${sLabel}`
                : `Significant decrease in daily inspection volume — ${sLabel}`,
            scopeType: sType,
            scopeId: sId,
            scopeLabel: sLabel,
            periodStart,
            periodEnd,
            comparisonStart,
            comparisonEnd,
            baselineCount: sBaseIns.length,
            observedCount: sCurIns.length,
            baselineRate: basePerDay,
            observedRate: curPerDay,
            rateUnit: 'per active day',
            absoluteDiff: sCurIns.length - sBaseIns.length,
            percentDiff: volPct,
            thresholdUsed: `±${cfg.volumeChangePct}% per active operating day`,
            exactReason: `Daily average shifted from ${basePerDay} (${sBaseIns.length} across ${sBaseRawDays} active day(s)) to ${curPerDay} (${sCurIns.length} across ${sCurRawDays} active day(s)). Compare operating hours and event schedules before drawing conclusions.`,
            supportingData: {
              baselineTotal: sBaseIns.length,
              currentTotal: sCurIns.length,
              baselineActiveDays: sBaseRawDays,
              currentActiveDays: sCurRawDays,
              baselinePerActiveDay: basePerDay,
              currentPerActiveDay: curPerDay,
            },
            periodSeries: [
              { label: 'Total', baseline: sBaseIns.length, current: sCurIns.length },
              { label: 'Per active day', baseline: basePerDay, current: curPerDay },
            ],
            suggestedReportLink: buildReportLink(periodStart, periodEnd, cpFilterId),
          });
        }
    }

    // Rule 3: Incident Category Proportion Shift
    if (
      sCurInc.length >= cfg.minCategoryPeriodIncidents &&
      sBaseInc.length >= cfg.minCategoryPeriodIncidents
    ) {
      const categories: IncidentCategory[] = ['cash', 'liquor', 'drugs', 'weapons', 'other'];
      let topShift: { cat: IncidentCategory; basePct: number; curPct: number; delta: number; baseCount: number; curCount: number } | null = null;
      for (const cat of categories) {
        const bCount = sBaseInc.filter((i) => i.category === cat).length;
        const cCount = sCurInc.filter((i) => i.category === cat).length;
        const bPct = Math.round((bCount / sBaseInc.length) * 100);
        const cPct = Math.round((cCount / sCurInc.length) * 100);
        const delta = cPct - bPct;
        if (Math.abs(delta) >= cfg.categoryShareDeltaPts) {
          if (!topShift || Math.abs(delta) > Math.abs(topShift.delta)) {
            topShift = { cat, basePct: bPct, curPct: cPct, delta, baseCount: bCount, curCount: cCount };
          }
        }
      }
      if (topShift) {
        pushInsight({
          ruleCode: 'category_mix_shift',
          category: 'unusual_activity_for_review',
          title: `Shift in reported "${topShift.cat}" incident share — ${sLabel}`,
          scopeType: sType,
          scopeId: sId,
          scopeLabel: sLabel,
          periodStart,
          periodEnd,
          comparisonStart,
          comparisonEnd,
          baselineCount: topShift.baseCount,
          observedCount: topShift.curCount,
          baselineRate: topShift.basePct,
          observedRate: topShift.curPct,
          rateUnit: '% of reported incidents',
          absoluteDiff: topShift.delta,
          percentDiff: pctDiff(topShift.basePct, topShift.curPct),
          thresholdUsed: `±${cfg.categoryShareDeltaPts} percentage points (min ${cfg.minCategoryPeriodIncidents} incidents/period)`,
          exactReason: `Category "${topShift.cat}" changed from ${topShift.basePct}% (${topShift.baseCount}/${sBaseInc.length}) to ${topShift.curPct}% (${topShift.curCount}/${sCurInc.length}). Operational reporting observation only — no automatic enforcement recommendation.`,
          supportingData: {
            category: topShift.cat,
            baselineSharePct: topShift.basePct,
            currentSharePct: topShift.curPct,
            percentagePointDelta: topShift.delta,
            baselineCategoryCount: topShift.baseCount,
            currentCategoryCount: topShift.curCount,
          },
          periodSeries: [
            { label: `${topShift.cat} share %`, baseline: topShift.basePct, current: topShift.curPct },
            { label: `${topShift.cat} count`, baseline: topShift.baseCount, current: topShift.curCount },
          ],
          suggestedReportLink: buildReportLink(periodStart, periodEnd, cpFilterId, topShift.cat),
        });
      }
    }

    // Rule 4: Data Completeness Warning (Data Quality — separate from activity!)
    // Exempt Phase 19 Quick Inspection records from optional driver/purpose/goods warnings.
    if (sCurIns.length >= 3) {
      const missingCount = sCurIns.filter((ins) => {
        if (Number.isNaN(new Date(ins.createdAt).getTime())) return true;
        if (ins.inspectionMode === 'quick' || ins.inspectionMode === 'voice') return false;
        return (
          !ins.driver?.name?.trim() ||
          !ins.purpose?.trim() ||
          !ins.goods?.trim()
        );
      }).length;
      const missingPct = Math.round((missingCount / sCurIns.length) * 100);
      if (missingCount > 0 && missingPct >= cfg.missingDataThresholdPct) {
        pushInsight({
          ruleCode: 'data_completeness_gap',
          category: 'data_requires_review',
          title: `Data completeness review — ${sLabel}`,
          scopeType: sType,
          scopeId: sId,
          scopeLabel: sLabel,
          periodStart,
          periodEnd,
          comparisonStart,
          comparisonEnd,
          baselineCount: sCurIns.length,
          observedCount: missingCount,
          observedRate: missingPct,
          rateUnit: '% missing key fields',
          absoluteDiff: missingCount,
          percentDiff: missingPct,
          thresholdUsed: `≥ ${cfg.missingDataThresholdPct}% missing fields (min 3 records)`,
          exactReason: `${missingCount} of ${sCurIns.length} inspections (${missingPct}%) are missing driver name, purpose, goods description, or valid timestamp. Data-quality issue only — does not reflect operational risk.`,
          supportingData: {
            inspectionsChecked: sCurIns.length,
            recordsWithMissingFields: missingCount,
            missingPct,
          },
          periodSeries: [
            { label: 'Complete', baseline: sCurIns.length, current: sCurIns.length - missingCount },
            { label: 'Incomplete', baseline: 0, current: missingCount },
          ],
          suggestedReportLink: buildReportLink(periodStart, periodEnd, cpFilterId),
        });
      }
    }

    // Rule 5: Reporting Total Reconciliation Check (suspected vs linked incident)
    const incByInsId = new Set(params.incidents.map((i) => i.inspectionId));
    const allInsIds = new Set(params.inspections.map((i) => i.id));
    const suspectedMissingIncident = sCurIns.filter(
      (ins) => ins.result === 'suspected' && !incByInsId.has(ins.id)
    ).length;
    const orphanedIncidents = sCurInc.filter((inc) => !allInsIds.has(inc.inspectionId)).length;
    const totalMismatch = suspectedMissingIncident + orphanedIncidents;
    if (totalMismatch > 0) {
      pushInsight({
        ruleCode: 'reporting_total_mismatch',
        category: 'data_requires_review',
        title: `Reporting total mismatch — ${sLabel}`,
        scopeType: sType,
        scopeId: sId,
        scopeLabel: sLabel,
        periodStart,
        periodEnd,
        comparisonStart,
        comparisonEnd,
        baselineCount: sCurInc.length,
        observedCount: totalMismatch,
        absoluteDiff: totalMismatch,
        percentDiff: null,
        thresholdUsed: '≥ 1 suspected inspection without linked incident or orphan incident',
        exactReason: `Detected ${suspectedMissingIncident} suspected inspection(s) without a linked incident and ${orphanedIncidents} incident(s) without a matching inspection record. Verify synchronization totals before finalizing consolidated reports.`,
        supportingData: {
          suspectedWithoutIncident: suspectedMissingIncident,
          orphanedIncidents,
        },
        periodSeries: [
          { label: 'Suspected', baseline: sCurInc.length, current: sCurIns.filter((i) => i.result === 'suspected').length },
          { label: 'Mismatches', baseline: 0, current: totalMismatch },
        ],
        suggestedReportLink: buildReportLink(periodStart, periodEnd, cpFilterId),
      });
    }

    // Rule 6: Unrecorded Days vs Zero Activity (Data Quality)
    const unrecorded = Math.max(0, periodDays - sCurRawDays);
    if (sBaseRawDays >= Math.ceil(periodDays * 0.5) && unrecorded >= 2 && sCurRawDays < periodDays) {
      pushInsight({
        ruleCode: 'unrecorded_period_gap',
        category: 'data_requires_review',
        title: `Unrecorded reporting days — ${sLabel}`,
        scopeType: sType,
        scopeId: sId,
        scopeLabel: sLabel,
        periodStart,
        periodEnd,
        comparisonStart,
        comparisonEnd,
        baselineCount: sBaseRawDays,
        observedCount: sCurRawDays,
        absoluteDiff: sCurRawDays - sBaseRawDays,
        percentDiff: pctDiff(sBaseRawDays, sCurRawDays),
        thresholdUsed: '≥ 2 unrecorded days vs baseline ≥ 50% active days',
        exactReason: `Only ${sCurRawDays} of ${periodDays} calendar day(s) have logged inspection records (${unrecorded} day(s) unrecorded vs ${sBaseRawDays} active day(s) in prior period). Unrecorded days are NOT assumed to be confirmed zero activity — check log submission completeness.`,
        supportingData: {
          expectedDays: periodDays,
          baselineActiveDays: sBaseRawDays,
          currentActiveDays: sCurRawDays,
          unrecordedDays: unrecorded,
        },
        periodSeries: [
          { label: 'Recorded days', baseline: sBaseRawDays, current: sCurRawDays },
          { label: 'Unrecorded days', baseline: Math.max(0, periodDays - sBaseRawDays), current: unrecorded },
        ],
        suggestedReportLink: buildReportLink(periodStart, periodEnd, cpFilterId),
      });
    }
  };

  // Evaluate selected top-level scope
  evaluateScope(scopeType, scopeId, scopeLabel, curIns, baseIns, curInc, baseInc, postFilter ?? undefined);

  // When viewing District scope, also evaluate individual checkposts cleanly (without duplicating top-level dedupKeys)
  if (scopeType === 'district' && scopedPosts.length > 1) {
    for (const post of scopedPosts) {
      const pCurIns = curIns.filter((i) => i.checkPostId === post.id);
      const pBaseIns = baseIns.filter((i) => i.checkPostId === post.id);
      const pCurInc = curInc.filter((i) => i.checkPostId === post.id);
      const pBaseInc = baseInc.filter((i) => i.checkPostId === post.id);
      if (pCurIns.length >= cfg.minCurrentInspections || pBaseIns.length >= cfg.minBaselineInspections) {
        evaluateScope('checkpost', post.id, post.name.split(',')[0].trim(), pCurIns, pBaseIns, pCurInc, pBaseInc, post.id);
      }
    }
  }

  const dataQualityNote =
    baseIns.length < cfg.minBaselineInspections
      ? `Historical baseline has ${baseIns.length} inspection(s), below minimum sample (${cfg.minBaselineInspections}). Rate/volume alerts are suppressed to avoid misleading small-sample flags.`
      : `Compared ${periodStart}..${periodEnd} (${curIns.length} inspections across ${activeDaysCur}/${periodDays} active days) against ${comparisonStart}..${comparisonEnd} (${baseIns.length} inspections across ${activeDaysBase}/${periodDays} active days).`;

  return {
    insights,
    periodStart,
    periodEnd,
    comparisonStart,
    comparisonEnd,
    periodDays,
    currentInspections: curIns.length,
    baselineInspections: baseIns.length,
    currentIncidents: curInc.length,
    baselineIncidents: baseInc.length,
    activeDaysCurrent: activeDaysCur,
    activeDaysBaseline: activeDaysBase,
    unrecordedDaysCurrent,
    insufficientBaselineCount,
    dataQualityNote,
  };
}
