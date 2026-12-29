import { describe, expect, it } from 'vitest';
import { EN_MESSAGES as en } from '../../src/i18n/en';
import { KN_MESSAGES as kn } from '../../src/i18n/kn';
import {
  buildCsvContent,
  escapeCsvCell,
  formatCompactINR,
  isRenderableImageUrl,
  isWithinDateRange,
  parseIncidentReviewSummary,
} from '../../src/components/command/commandUtils';
import type { Incident } from '../../src/types';

describe('i18n EN/KN parity & quality', () => {
  const enKeys = Object.keys(en);
  const knKeys = Object.keys(kn);

  it('has identical translation key sets in English and Kannada', () => {
    expect(enKeys.filter((k) => !(k in kn))).toEqual([]);
    expect(knKeys.filter((k) => !(k in en))).toEqual([]);
  });

  it('contains no empty or whitespace-only values', () => {
    for (const k of enKeys) {
      expect(en[k as keyof typeof en].trim().length, `EN key ${k}`).toBeGreaterThan(0);
      expect(kn[k as keyof typeof kn].trim().length, `KN key ${k}`).toBeGreaterThan(0);
    }
  });

  it('preserves identical {placeholder} tokens between EN and KN', () => {
    const extract = (s: string) => [...s.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]).sort();
    for (const k of enKeys) {
      expect(
        extract(kn[k as keyof typeof kn]),
        `Placeholder mismatch for key "${k}"`
      ).toEqual(extract(en[k as keyof typeof en]));
    }
  });

  it('has doc.status.not_required translated in both EN and KN (Phase 19 regression)', () => {
    expect(en['doc.status.not_required']).toBe('Not required');
    expect(kn['doc.status.not_required']).toBe('ಅಗತ್ಯವಿಲ್ಲ');
  });
});

describe('commandUtils CSV formula-injection protection & UTF-8 Kannada preservation', () => {
  it.each([
    ['=SUM(A1:A2)', "'=SUM(A1:A2)"],
    ['+1+1', "'+1+1"],
    ['-1+1', "'-1+1"],
    ['@cmd', "'@cmd"],
    ['\t=1+1', "'\t=1+1"],
    ['\r=1+1', `"\'\r=1+1"`],
    ['\n=1+1', `"\'\n=1+1"`],
    ['  =HYPERLINK("http://x")', `"'  =HYPERLINK(""http://x"")"`],
  ])('neutralizes formula payload %j', (raw, expected) => {
    expect(escapeCsvCell(raw)).toBe(expected);
  });

  it('preserves plain numeric values including negative numbers without prefixing apostrophe', () => {
    expect(escapeCsvCell(-42)).toBe('-42');
    expect(escapeCsvCell(25000)).toBe('25000');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('preserves Kannada Unicode text, quotes, and commas cleanly in buildCsvContent', () => {
    const csv = buildCsvContent(['Post', 'Remark'], [['ಆಯನೂರು ತಪಾಸಣೆ ಕೇಂದ್ರ', 'Cash "verified", OK']]);
    expect(csv).toContain('ಆಯನೂರು ತಪಾಸಣೆ ಕೇಂದ್ರ');
    expect(csv).toContain('"Cash ""verified"", OK"');
  });
});

describe('commandUtils.isRenderableImageUrl XSS protection', () => {
  it('allows safe PNG/JPEG data URIs, blob URLs, and HTTPS URLs', () => {
    expect(isRenderableImageUrl('data:image/png;base64,AAA')).toBe(true);
    expect(isRenderableImageUrl('data:image/jpeg;base64,AAA')).toBe(true);
    expect(isRenderableImageUrl('blob:http://127.0.0.1:4173/123')).toBe(true);
    expect(isRenderableImageUrl('https://example.gov.in/img.png')).toBe(true);
  });

  it('rejects javascript:, data:text/html, and data:image/svg+xml URLs', () => {
    expect(isRenderableImageUrl('javascript:alert(1)')).toBe(false);
    expect(isRenderableImageUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isRenderableImageUrl('data:image/svg+xml,<svg onload=alert(1)>')).toBe(false);
    expect(isRenderableImageUrl('vbscript:msgbox(1)')).toBe(false);
  });
});

describe('commandUtils formatting, date ranges & incident review summary', () => {
  it('formats compact INR values accurately', () => {
    expect(formatCompactINR(500)).toContain('500');
    expect(formatCompactINR(12500)).toBe('₹12.5k');
    expect(formatCompactINR(873000)).toBe('₹8.73L');
    expect(formatCompactINR(Number.NaN)).toContain('0');
  });

  it('evaluates date ranges inclusively and rejects invalid ISO timestamps', () => {
    expect(isWithinDateRange('2026-12-29T00:00:00', '2026-12-29', '2026-12-29')).toBe(true);
    expect(isWithinDateRange('2026-12-29T23:59:59', '2026-12-29', '2026-12-29')).toBe(true);
    expect(isWithinDateRange('2026-12-28T23:59:59', '2026-12-29', '2026-12-29')).toBe(false);
    expect(isWithinDateRange('invalid', '2026-12-29', '2026-12-29')).toBe(false);
  });

  it('parses confirmed_violation, cleared_on_review, and referred_action dispositions', () => {
    const base: Omit<Incident, 'timeline'> = {
      id: 'inc-1',
      inspectionId: 'ins-1',
      checkPostId: 'cp-1',
      category: 'cash',
      description: 'desc',
      evidence: [],
      status: 'closed',
      createdAt: '2026-12-29T10:00:00.000Z',
    };
    expect(
      parseIncidentReviewSummary({
        ...base,
        timeline: [{ time: '2026-12-29T11:00:00.000Z', userId: 'sup', action: 'Status changed to closed', note: 'Confirmed violation after review' }],
      }).latestClosure?.disposition
    ).toBe('confirmed_violation');
    expect(
      parseIncidentReviewSummary({
        ...base,
        timeline: [{ time: '2026-12-29T11:00:00.000Z', userId: 'sup', action: 'Status changed to closed', note: 'Not confirmed — cleared on supervisory review' }],
      }).latestClosure?.disposition
    ).toBe('cleared_on_review');
    expect(
      parseIncidentReviewSummary({
        ...base,
        timeline: [{ time: '2026-12-29T11:00:00.000Z', userId: 'sup', action: 'Status changed to closed', note: 'Referred for formal action' }],
      }).latestClosure?.disposition
    ).toBe('referred_action');
  });
});
