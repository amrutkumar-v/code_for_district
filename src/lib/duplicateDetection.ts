import type { DuplicateReviewAcknowledgement, Inspection } from '../types';

export const DEFAULT_DUPLICATE_WINDOW_MINUTES = 30;
export const ACCIDENTAL_RESUBMIT_MINUTES = 5;

export interface DuplicateMatchEntry {
  inspection: Inspection;
  elapsedMinutes: number;
  classification: DuplicateReviewAcknowledgement['classification'];
}

export interface DuplicateDetectionResult {
  matches: DuplicateMatchEntry[];
  classification: DuplicateReviewAcknowledgement['classification'] | null;
  windowMinutes: number;
}

function compactPlate(raw: string): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Pure configurable duplicate inspection detector.
 * Distinguishes accidental repeated submission (<= 5 min) from a potential
 * legitimate subsequent inspection (5 min .. windowMinutes) at the same checkpost.
 *
 * Repeated vehicle appearances are NEVER treated as evidence of wrongdoing.
 */
export function detectDuplicateInspections(params: {
  inspections: Inspection[];
  vehicleNo: string;
  checkPostId: string;
  nowMs?: number;
  windowMinutes?: number;
  accidentalMinutes?: number;
}): DuplicateDetectionResult {
  const {
    inspections,
    vehicleNo,
    checkPostId,
    nowMs = Date.now(),
    windowMinutes = DEFAULT_DUPLICATE_WINDOW_MINUTES,
    accidentalMinutes = ACCIDENTAL_RESUBMIT_MINUTES,
  } = params;

  const targetPlate = compactPlate(vehicleNo);
  if (!targetPlate || !checkPostId || windowMinutes <= 0) {
    return { matches: [], classification: null, windowMinutes };
  }

  const windowMs = windowMinutes * 60_000;
  const matches: DuplicateMatchEntry[] = [];

  for (const ins of inspections) {
    if (ins.checkPostId !== checkPostId) continue;
    if (compactPlate(ins.vehicleNo) !== targetPlate) continue;
    const createdMs = new Date(ins.createdAt).getTime();
    if (Number.isNaN(createdMs)) continue;
    const diffMs = nowMs - createdMs;
    if (diffMs < 0 || diffMs > windowMs) continue;
    const elapsedMinutes = Math.max(0, Math.round(diffMs / 60_000));
    matches.push({
      inspection: ins,
      elapsedMinutes,
      classification:
        diffMs <= accidentalMinutes * 60_000
          ? 'accidental_repeat_risk'
          : 'legitimate_subsequent_candidate',
    });
  }

  matches.sort((a, b) => a.elapsedMinutes - b.elapsedMinutes);

  const classification =
    matches.length === 0
      ? null
      : matches.some((m) => m.classification === 'accidental_repeat_risk')
        ? 'accidental_repeat_risk'
        : 'legitimate_subsequent_candidate';

  return { matches, classification, windowMinutes };
}
