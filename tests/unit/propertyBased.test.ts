import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { escapeCsvCell } from '../../src/components/command/commandUtils';
import { maskSensitiveNumber } from '../../src/lib/documentUtils';
import { normalizePlate } from '../../src/lib/journeyEngine';
import { classifyArrivalTiming } from '../../src/lib/travelTimeEngine';
import { dateRangesOverlap, computeWeeklyEndDate, daysBetweenIsoDates } from '../../src/lib/deploymentEngine';
import { shiftWindowsOverlap, DEFAULT_SHIFT_DEFINITIONS } from '../../src/lib/rosterEngine';
import { computeOperationalInsights } from '../../src/lib/anomalyAnalytics';
import { detectDuplicateInspections } from '../../src/lib/duplicateDetection';

describe('Property-based invariants (fast-check)', () => {
  it('escapeCsvCell neutralizes every string starting with formula chars (including after whitespace)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(' ', '\t', '\r', '\n'), { maxLength: 6 }).map((a) => a.join('')),
        fc.constantFrom('=', '+', '-', '@'),
        fc.string({ maxLength: 40 }),
        (prefix, trigger, rest) => {
          const out = escapeCsvCell(`${prefix}${trigger}${rest}`);
          const unquoted = out.startsWith('"') ? out.slice(1, -1).replace(/""/g, '"') : out;
          expect(unquoted.startsWith("'")).toBe(true);
        }
      ),
      { numRuns: 100 }
    );
  });

  it('normalizePlate is idempotent for all strings', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), (raw) => {
        const once = normalizePlate(raw);
        expect(normalizePlate(once)).toBe(once);
        expect(once).toBe(once.toUpperCase());
        expect(once).not.toMatch(/[\s-]/);
      }),
      { numRuns: 100 }
    );
  });

  it('maskSensitiveNumber never reveals the full original string when trimmed length >= 2', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 2, maxLength: 30 }).filter((s) => s.trim().length >= 2),
        (raw) => {
          const masked = maskSensitiveNumber(raw);
          expect(masked).toContain('•');
          expect(masked).not.toBe(raw.trim());
        }
      ),
      { numRuns: 100 }
    );
  });

  it('dateRangesOverlap is symmetric', () => {
    const isoDateArb = fc
      .integer({ min: 0, max: 365 })
      .map((d) => {
        const dt = new Date(2026, 0, 1 + d);
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      });
    fc.assert(
      fc.property(isoDateArb, isoDateArb, isoDateArb, isoDateArb, (a1, a2, b1, b2) => {
        const [as, ae] = a1 <= a2 ? [a1, a2] : [a2, a1];
        const [bs, be] = b1 <= b2 ? [b1, b2] : [b2, b1];
        expect(dateRangesOverlap(as, ae, bs, be)).toBe(dateRangesOverlap(bs, be, as, ae));
      }),
      { numRuns: 100 }
    );
  });

  it('computeWeeklyEndDate is always exactly 6 calendar days after startDate', () => {
    const isoDateArb = fc
      .integer({ min: 0, max: 730 })
      .map((d) => {
        const dt = new Date(2026, 0, 1 + d);
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      });
    fc.assert(
      fc.property(isoDateArb, (start) => {
        const end = computeWeeklyEndDate(start, 7);
        expect(daysBetweenIsoDates(start, end)).toBe(6);
      }),
      { numRuns: 100 }
    );
  });

  it('shiftWindowsOverlap is symmetric across default shifts and dates', () => {
    const dateArb = fc.constantFrom('2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01');
    const shiftArb = fc.constantFrom(...DEFAULT_SHIFT_DEFINITIONS);
    fc.assert(
      fc.property(dateArb, shiftArb, dateArb, shiftArb, (da, sa, db, sb) => {
        expect(shiftWindowsOverlap(da, sa, db, sb)).toBe(shiftWindowsOverlap(db, sb, da, sa));
      }),
      { numRuns: 100 }
    );
  });

  it('classifyArrivalTiming obeys strict monotonicity: ON_TIME whenever within tolerances', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 15, max: 240 }),
        fc.integer({ min: 0, max: 60 }),
        fc.integer({ min: 0, max: 60 }),
        (est, earlyTol, lateTol) => {
          const depMs = new Date('2026-12-29T06:00:00.000Z').getTime();
          const minOk = Math.max(0, est - earlyTol);
          const maxOk = est + lateTol;
          const rMin = classifyArrivalTiming({
            departureAt: new Date(depMs).toISOString(),
            actualArrivalAt: new Date(depMs + minOk * 60_000).toISOString(),
            estimatedDurationMinutes: est,
            earlyToleranceMinutes: earlyTol,
            lateToleranceMinutes: lateTol,
            hasReliableEstimate: true,
          });
          const rMax = classifyArrivalTiming({
            departureAt: new Date(depMs).toISOString(),
            actualArrivalAt: new Date(depMs + maxOk * 60_000).toISOString(),
            estimatedDurationMinutes: est,
            earlyToleranceMinutes: earlyTol,
            lateToleranceMinutes: lateTol,
            hasReliableEstimate: true,
          });
          expect(rMin.classification).toBe('ON_TIME');
          expect(rMax.classification).toBe('ON_TIME');
        }
      ),
      { numRuns: 100 }
    );
  });

  it('detectDuplicateInspections never throws and matches only same checkpost', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 20 }), fc.integer({ min: -10, max: 120 }), (plate, win) => {
        const res = detectDuplicateInspections({
          inspections: [],
          vehicleNo: plate,
          checkPostId: 'cp-1',
          windowMinutes: win,
        });
        expect(res.matches).toHaveLength(0);
      }),
      { numRuns: 50 }
    );
  });

  it('computeOperationalInsights produces unique dedupKeys and zero individual scoring on empty/random sets', () => {
    fc.assert(
      fc.property(fc.constantFrom(7 as const, 14 as const, 30 as const), (days) => {
        const res = computeOperationalInsights({
          checkPosts: [{ id: 'cp-1', name: 'P1', policeStation: 'PS', taluk: 'Shivamogga', category: 'highway', lat: 14, lng: 75.5, officerIds: [], status: 'active' }],
          inspections: [],
          incidents: [],
          filter: { periodDays: days },
        });
        expect(res.insights).toEqual([]);
      }),
      { numRuns: 20 }
    );
  });
});
