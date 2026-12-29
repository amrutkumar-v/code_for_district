import type { BadgeVariant } from '../components/ui';
import {
  DEFAULT_EARLY_TOLERANCE_MIN_MINUTES,
  DEFAULT_EARLY_TOLERANCE_RATIO,
  DEFAULT_LATE_TOLERANCE_MINUTES,
  TRAVEL_TIME_EXPLANATION_CATEGORIES,
  type ArrivalClassification,
  type CheckpostRouteEstimate,
  type JourneyLeg,
  type RouteEstimateSource,
  type TravelTimeReviewStatus,
  type VehicleType,
} from '../types';

export const ARRIVAL_CLASSIFICATION_META: Record<
  ArrivalClassification,
  { label: string; variant: BadgeVariant; description: string }
> = {
  ON_TIME: {
    label: 'On time',
    variant: 'cleared',
    description: 'Arrived within configured early/late tolerance window.',
  },
  EARLY_ARRIVAL: {
    label: 'Early arrival',
    variant: 'amber',
    description:
      'Arrived earlier than the configured tolerance. Observation requiring verification, not proof of speeding.',
  },
  LATE_ARRIVAL: {
    label: 'Late arrival',
    variant: 'amber',
    description:
      'Arrived later than the configured tolerance. Observation requiring verification, not proof of wrongdoing.',
  },
  OVERDUE_NOT_ARRIVED: {
    label: 'Overdue (not arrived)',
    variant: 'amber',
    description:
      'Expected arrival plus late tolerance elapsed with no recorded arrival. Missing record does not establish vehicle location.',
  },
  INSUFFICIENT_DATA: {
    label: 'Insufficient data',
    variant: 'neutral',
    description:
      'Travel time anomaly detection unavailable due to missing estimate, missing timestamp, or uncomparable checkpoint pair.',
  },
};

export const ROUTE_SOURCE_META: Record<
  RouteEstimateSource,
  { label: string; variant: BadgeVariant }
> = {
  osrm: { label: 'OSRM live road', variant: 'active' },
  valhalla: { label: 'Valhalla live road', variant: 'active' },
  authorized_provider: { label: 'Authorized routing API', variant: 'active' },
  cached_road: { label: 'Cached road estimate', variant: 'navy' },
  admin_configured: { label: 'Admin-configured', variant: 'navy' },
  fictional_demo: { label: 'Local fallback estimate', variant: 'amber' },
  manual_duration: { label: 'Manual officer duration', variant: 'neutral' },
  unavailable: { label: 'Estimate unavailable', variant: 'neutral' },
};

export const REVIEW_STATUS_META: Record<
  TravelTimeReviewStatus,
  { label: string; variant: BadgeVariant }
> = {
  OPEN: { label: 'Open', variant: 'amber' },
  EXPLANATION_RECORDED: { label: 'Explanation recorded', variant: 'navy' },
  REFERRED_FOR_REVIEW: { label: 'Referred for review', variant: 'red' },
  ACKNOWLEDGED: { label: 'Supervisor acknowledged', variant: 'navy' },
  RESOLVED: { label: 'Resolved', variant: 'cleared' },
};

export const EXPLANATION_CATEGORY_LABELS = new Map(
  TRAVEL_TIME_EXPLANATION_CATEGORIES.map((c) => [c.value, c.label])
);

const MAX_POSSIBLE_DURATION_MINUTES = 7 * 24 * 60; // 7 days sanity cap

export function computeEarlyToleranceMinutes(
  estimatedDurationMinutes: number | null | undefined,
  options?: {
    overrideMinutes?: number;
    vehicleType?: VehicleType;
    estimate?: CheckpostRouteEstimate | null;
  }
): number {
  const catOverride =
    options?.vehicleType && options.estimate?.vehicleCategoryTolerances
      ? options.estimate.vehicleCategoryTolerances[options.vehicleType]
          ?.earlyToleranceMinutes
      : undefined;
  if (typeof catOverride === 'number' && Number.isFinite(catOverride) && catOverride >= 0) {
    return Math.round(catOverride);
  }
  if (
    typeof options?.overrideMinutes === 'number' &&
    Number.isFinite(options.overrideMinutes) &&
    options.overrideMinutes >= 0
  ) {
    return Math.round(options.overrideMinutes);
  }
  if (
    typeof options?.estimate?.earlyToleranceMinutes === 'number' &&
    Number.isFinite(options.estimate.earlyToleranceMinutes) &&
    options.estimate.earlyToleranceMinutes >= 0
  ) {
    return Math.round(options.estimate.earlyToleranceMinutes);
  }
  const base = estimatedDurationMinutes ?? 0;
  return Math.max(
    DEFAULT_EARLY_TOLERANCE_MIN_MINUTES,
    Math.round(base * DEFAULT_EARLY_TOLERANCE_RATIO)
  );
}

export function computeLateToleranceMinutes(options?: {
  overrideMinutes?: number;
  vehicleType?: VehicleType;
  estimate?: CheckpostRouteEstimate | null;
  globalDefault?: number;
}): number {
  const catOverride =
    options?.vehicleType && options.estimate?.vehicleCategoryTolerances
      ? options.estimate.vehicleCategoryTolerances[options.vehicleType]
          ?.lateToleranceMinutes
      : undefined;
  if (typeof catOverride === 'number' && Number.isFinite(catOverride) && catOverride >= 0) {
    return Math.round(catOverride);
  }
  if (
    typeof options?.overrideMinutes === 'number' &&
    Number.isFinite(options.overrideMinutes) &&
    options.overrideMinutes >= 0
  ) {
    return Math.round(options.overrideMinutes);
  }
  if (
    typeof options?.estimate?.lateToleranceMinutes === 'number' &&
    Number.isFinite(options.estimate.lateToleranceMinutes) &&
    options.estimate.lateToleranceMinutes >= 0
  ) {
    return Math.round(options.estimate.lateToleranceMinutes);
  }
  return options?.globalDefault ?? DEFAULT_LATE_TOLERANCE_MINUTES;
}

export function calculateExpectedArrivalIso(
  departureAtIso: string,
  durationMinutes: number | null | undefined
): string | null {
  if (
    !departureAtIso ||
    typeof durationMinutes !== 'number' ||
    !Number.isFinite(durationMinutes) ||
    durationMinutes <= 0
  ) {
    return null;
  }
  const depMs = new Date(departureAtIso).getTime();
  if (Number.isNaN(depMs)) return null;
  return new Date(depMs + durationMinutes * 60_000).toISOString();
}

export function isEstimateStale(
  estimate: CheckpostRouteEstimate | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!estimate || !estimate.expiresAt) return false;
  const expMs = new Date(estimate.expiresAt).getTime();
  if (Number.isNaN(expMs)) return false;
  return nowMs > expMs;
}

export interface TimingAssessmentInput {
  departureAt: string | null | undefined;
  actualArrivalAt: string | null | undefined;
  estimatedDurationMinutes: number | null | undefined;
  earlyToleranceMinutes: number;
  lateToleranceMinutes: number;
  expectedCheckpostId?: string | null;
  actualCheckpostId?: string | null;
  hasReliableEstimate: boolean;
  isStaleEstimate?: boolean;
  nowMs?: number;
}

export interface TimingAssessmentResult {
  classification: ArrivalClassification;
  isAnomaly: boolean;
  isPending: boolean;
  expectedArrivalAt: string | null;
  actualDurationMinutes: number | null;
  deviationMinutes: number | null;
  reason: string;
}

/**
 * Deterministic, timezone-safe travel time anomaly classifier.
 * Handles midnight crossings, missing timestamps, negative/impossible durations,
 * stale estimates, and refuses to compare unexpected checkpoints against the
 * duration of a different checkpoint pair.
 */
export function classifyArrivalTiming(
  input: TimingAssessmentInput
): TimingAssessmentResult {
  const {
    departureAt,
    actualArrivalAt,
    estimatedDurationMinutes,
    earlyToleranceMinutes,
    lateToleranceMinutes,
    expectedCheckpostId,
    actualCheckpostId,
    hasReliableEstimate,
    isStaleEstimate = false,
    nowMs = Date.now(),
  } = input;

  if (
    !departureAt ||
    !hasReliableEstimate ||
    typeof estimatedDurationMinutes !== 'number' ||
    !Number.isFinite(estimatedDurationMinutes) ||
    estimatedDurationMinutes <= 0
  ) {
    return {
      classification: 'INSUFFICIENT_DATA',
      isAnomaly: false,
      isPending: false,
      expectedArrivalAt: null,
      actualDurationMinutes: null,
      deviationMinutes: null,
      reason: 'Missing departure timestamp or reliable route duration estimate.',
    };
  }

  const depMs = new Date(departureAt).getTime();
  if (Number.isNaN(depMs)) {
    return {
      classification: 'INSUFFICIENT_DATA',
      isAnomaly: false,
      isPending: false,
      expectedArrivalAt: null,
      actualDurationMinutes: null,
      deviationMinutes: null,
      reason: 'Invalid departure timestamp.',
    };
  }

  const expectedMs = depMs + estimatedDurationMinutes * 60_000;
  const expectedArrivalAt = new Date(expectedMs).toISOString();

  // Do not compare arrival at an unexpected checkpoint against a different pair's duration
  if (
    expectedCheckpostId &&
    actualCheckpostId &&
    expectedCheckpostId !== actualCheckpostId
  ) {
    return {
      classification: 'INSUFFICIENT_DATA',
      isAnomaly: false,
      isPending: false,
      expectedArrivalAt,
      actualDurationMinutes: null,
      deviationMinutes: null,
      reason:
        'Observed checkpoint differs from declared expected checkpoint; evaluate using actual checkpoint pair estimate instead.',
    };
  }

  // Vehicle has not yet arrived
  if (!actualArrivalAt) {
    const overdueCutoffMs = expectedMs + Math.max(0, lateToleranceMinutes) * 60_000;
    if (nowMs > overdueCutoffMs) {
      const overdueMins = Math.round((nowMs - expectedMs) / 60_000);
      return {
        classification: 'OVERDUE_NOT_ARRIVED',
        isAnomaly: false,
        isPending: true,
        expectedArrivalAt,
        actualDurationMinutes: null,
        deviationMinutes: overdueMins,
        reason: `No arrival recorded ${overdueMins} min past expected arrival (late tolerance: ${lateToleranceMinutes} min). Missing record does not establish actual vehicle location.`,
      };
    }
    return {
      classification: 'ON_TIME',
      isAnomaly: false,
      isPending: true,
      expectedArrivalAt,
      actualDurationMinutes: null,
      deviationMinutes: null,
      reason: 'Within expected travel window; awaiting arrival.',
    };
  }

  const actualMs = new Date(actualArrivalAt).getTime();
  if (Number.isNaN(actualMs)) {
    return {
      classification: 'INSUFFICIENT_DATA',
      isAnomaly: false,
      isPending: false,
      expectedArrivalAt,
      actualDurationMinutes: null,
      deviationMinutes: null,
      reason: 'Invalid arrival timestamp.',
    };
  }

  const actualDurationMinutes = Math.round((actualMs - depMs) / 60_000);
  if (actualDurationMinutes < 0 || actualDurationMinutes > MAX_POSSIBLE_DURATION_MINUTES) {
    return {
      classification: 'INSUFFICIENT_DATA',
      isAnomaly: false,
      isPending: false,
      expectedArrivalAt,
      actualDurationMinutes,
      deviationMinutes: null,
      reason:
        actualDurationMinutes < 0
          ? `Recorded arrival precedes departure (${actualDurationMinutes} min). Check device clock or recorded timestamps.`
          : `Duration (${actualDurationMinutes} min) exceeds 7-day threshold; verify timestamps.`,
    };
  }

  const deviationMinutes = Math.round(actualDurationMinutes - estimatedDurationMinutes);
  const staleSuffix = isStaleEstimate
    ? ' (Note: routing estimate was cached past its freshness date.)'
    : '';

  const safeEarlyTol = Number.isFinite(earlyToleranceMinutes) ? Math.max(0, earlyToleranceMinutes) : 0;
  const safeLateTol = Number.isFinite(lateToleranceMinutes) ? Math.max(0, lateToleranceMinutes) : 0;

  if (deviationMinutes < -safeEarlyTol) {
    const earlyBy = Math.abs(deviationMinutes);
    return {
      classification: 'EARLY_ARRIVAL',
      isAnomaly: true,
      isPending: false,
      expectedArrivalAt,
      actualDurationMinutes,
      deviationMinutes,
      reason: `Arrived ${earlyBy} min early (actual ${actualDurationMinutes} min vs expected ${Math.round(
        estimatedDurationMinutes
      )} min; early tolerance: ${safeEarlyTol} min).${staleSuffix}`,
    };
  }

  if (deviationMinutes > safeLateTol) {
    return {
      classification: 'LATE_ARRIVAL',
      isAnomaly: true,
      isPending: false,
      expectedArrivalAt,
      actualDurationMinutes,
      deviationMinutes,
      reason: `Arrived ${deviationMinutes} min late (actual ${actualDurationMinutes} min vs expected ${Math.round(
        estimatedDurationMinutes
      )} min; late tolerance: ${safeLateTol} min).${staleSuffix}`,
    };
  }

  return {
    classification: 'ON_TIME',
    isAnomaly: false,
    isPending: false,
    expectedArrivalAt,
    actualDurationMinutes,
    deviationMinutes,
    reason: `Arrived within tolerance window (-${safeEarlyTol} / +${safeLateTol} min; deviation: ${
      deviationMinutes >= 0 ? '+' : ''
    }${deviationMinutes} min).${staleSuffix}`,
  };
}

export function formatDeviationText(deviationMinutes: number | null | undefined): string {
  if (deviationMinutes === null || deviationMinutes === undefined || !Number.isFinite(deviationMinutes)) {
    return '—';
  }
  if (deviationMinutes === 0) return 'On schedule (0 min)';
  if (deviationMinutes > 0) return `+${deviationMinutes} min late`;
  return `${Math.abs(deviationMinutes)} min early`;
}

export interface PairDurationStat {
  pairKey: string;
  originCheckpostId: string;
  destinationCheckpostId: string;
  count: number;
  avgMinutes: number;
  minMinutes: number;
  maxMinutes: number;
}

export function computeAverageDurationByPair(
  legs: JourneyLeg[]
): PairDurationStat[] {
  const groups = new Map<
    string,
    {
      originCheckpostId: string;
      destinationCheckpostId: string;
      durations: number[];
    }
  >();

  for (const leg of legs) {
    if (
      !leg.actualDestinationCheckpostId ||
      leg.actualDurationMinutes === null ||
      !Number.isFinite(leg.actualDurationMinutes) ||
      leg.actualDurationMinutes < 0 ||
      leg.actualDurationMinutes > MAX_POSSIBLE_DURATION_MINUTES
    ) {
      continue;
    }
    const key = `${leg.originCheckpostId}->${leg.actualDestinationCheckpostId}`;
    const existing = groups.get(key) ?? {
      originCheckpostId: leg.originCheckpostId,
      destinationCheckpostId: leg.actualDestinationCheckpostId,
      durations: [],
    };
    existing.durations.push(leg.actualDurationMinutes);
    groups.set(key, existing);
  }

  return Array.from(groups.entries())
    .map(([pairKey, g]) => {
      const sum = g.durations.reduce((acc, v) => acc + v, 0);
      return {
        pairKey,
        originCheckpostId: g.originCheckpostId,
        destinationCheckpostId: g.destinationCheckpostId,
        count: g.durations.length,
        avgMinutes: Math.round(sum / g.durations.length),
        minMinutes: Math.round(Math.min(...g.durations)),
        maxMinutes: Math.round(Math.max(...g.durations)),
      };
    })
    .sort((a, b) => b.count - a.count);
}
