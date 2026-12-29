import { describe, expect, it } from 'vitest';
import {
  checkInspectionConsistency,
  extractPlateCandidates,
  formatReadablePlate,
  normalizePlateCompact,
  parseDocumentDate,
  parseOcrDocumentFields,
  tryCoercePlate,
} from '../../src/lib/ocrAssistant';
import {
  ACCIDENTAL_RESUBMIT_MINUTES,
  detectDuplicateInspections,
} from '../../src/lib/duplicateDetection';
import type { Inspection } from '../../src/types';

describe('ocrAssistant plate & date parsing', () => {
  it('normalizes and formats Indian plates and BH series', () => {
    expect(normalizePlateCompact('ka 14-mc 4821')).toBe('KA14MC4821');
    expect(tryCoercePlate('KA14MC4821')).toBe('KA14MC4821');
    expect(tryCoercePlate('22BH1234AA')).toBe('22BH1234AA');
    expect(tryCoercePlate('KAI4MC482I')).toBe('KA14MC4821'); // I->1 coercion
    expect(tryCoercePlate('001')).toBeNull();
    expect(formatReadablePlate('KA14MC4821')).toBe('KA-14-MC-4821');
  });

  it('extracts plate candidates from noisy multi-line OCR text', () => {
    const raw = 'GOVT OF KARNATAKA\nKA 14 MC 4821\nTRANSPORT';
    expect(extractPlateCandidates(raw)).toContain('KA14MC4821');
  });

  it('parses valid DD/MM/YYYY, ISO, and text-month dates', () => {
    expect(parseDocumentDate('29/12/2026')).toMatchObject({ isoDate: '2026-12-29', ambiguous: false });
    expect(parseDocumentDate('2026-12-29')).toMatchObject({ isoDate: '2026-12-29', ambiguous: false });
    expect(parseDocumentDate('15 Mar 2028')).toMatchObject({ isoDate: '2028-03-15', ambiguous: false });
  });

  it('flags ambiguous MM/DD vs DD/MM dates cleanly without guessing silently', () => {
    const res = parseDocumentDate('04/07/2027');
    expect(res.isoDate).not.toBeNull();
    expect(res.ambiguous).toBe(true);
  });

  it('rejects impossible calendar dates (e.g. 31/02/2026)', () => {
    expect(parseDocumentDate('31/02/2026').isoDate).toBeNull();
    expect(parseDocumentDate('not-a-date').isoDate).toBeNull();
    expect(parseDocumentDate('').isoDate).toBeNull();
  });
});

describe('ocrAssistant.parseOcrDocumentFields', () => {
  it('extracts RC fields without confusing REGN NO with RC NO', () => {
    const res = parseOcrDocumentFields(
      'rc',
      'REGISTRATION CERTIFICATE\nRC No: RC-SHV-2026-991\nREGN NO: KA14MC4821\nOWNER NAME: RAVI DEMO\nREGN DATE: 10/01/2022\nVALID UPTO: 09/01/2037',
      { confidence: 92 },
      'local_self_hosted'
    );
    const byKey = new Map(res.fields.map((f) => [f.key, f]));
    expect(byKey.get('vehicleNo')?.value).toBe('KA-14-MC-4821');
    expect(byKey.get('documentNumber')?.value).toBe('RC-SHV-2026-991');
    expect(byKey.get('issueDate')?.value).toBe('2022-01-10');
    expect(byKey.get('expiryDate')?.value).toBe('2037-01-09');
    expect(res.assetMode).toBe('local_self_hosted');
  });

  it('extracts Driving Licence fields and marks missing fields unavailable (never fabricated)', () => {
    const res = parseOcrDocumentFields(
      'licence',
      'DRIVING LICENCE\nDL No: KA1420190012345\nNAME: SURESH KUMAR',
      { confidence: 88 },
      'local_self_hosted'
    );
    const byKey = new Map(res.fields.map((f) => [f.key, f]));
    expect(byKey.get('documentNumber')?.value).toBe('KA1420190012345');
    expect(byKey.get('expiryDate')?.status).toBe('unavailable');
    expect(byKey.get('expiryDate')?.value).toBe('');
  });

  it('marks low-confidence OCR extraction as needs_review', () => {
    const res = parseOcrDocumentFields(
      'plate',
      'KA14MC4821',
      { confidence: 40 },
      'local_self_hosted'
    );
    expect(res.fields.find((f) => f.key === 'vehicleNo')?.status).toBe('needs_review');
  });

  it('handles completely blank OCR text gracefully', () => {
    const res = parseOcrDocumentFields('insurance', '   ', { confidence: 0 }, 'local_self_hosted');
    expect(res.warnings.length).toBeGreaterThan(0);
    expect(
      res.fields.filter((f) => f.key !== 'documentCategory').every((f) => f.status === 'unavailable')
    ).toBe(true);
  });
});

describe('ocrAssistant.checkInspectionConsistency', () => {
  it('flags mismatched vehicle registration numbers as observation (not violation)', () => {
    const obs = checkInspectionConsistency({
      docType: 'rc',
      formVehicleNo: 'KA-14-MC-4821',
      extractedValues: { vehicleNo: 'KA14AB9999' },
      inspectionDateIso: '2026-12-29',
    });
    expect(obs.some((o) => o.code === 'vehicle_mismatch')).toBe(true);
  });

  it('flags expired document date preceding inspection date', () => {
    const obs = checkInspectionConsistency({
      docType: 'insurance',
      formVehicleNo: 'KA-14-MC-4821',
      currentExpiryDate: '2025-01-01',
      extractedValues: { expiryDate: '2025-01-01' },
      inspectionDateIso: '2026-12-29',
    });
    expect(obs.some((o) => o.code === 'expired_before_inspection')).toBe(true);
  });

  it('flags mismatched document numbers and invalid/ambiguous dates', () => {
    const obs = checkInspectionConsistency({
      docType: 'licence',
      formVehicleNo: 'KA-14-MC-4821',
      currentDocNumber: 'DL-1111',
      extractedValues: { documentNumber: 'DL-9999', expiryDate: 'not-a-date' },
      inspectionDateIso: '2026-12-29',
      otherDocs: [{ type: 'rc', number: 'RC-2222' }],
    });
    expect(obs.some((o) => o.code === 'document_number_mismatch')).toBe(true);
    expect(obs.some((o) => o.code === 'invalid_date_format')).toBe(true);
  });
});

describe('duplicateDetection', () => {
  const now = new Date('2026-12-29T12:00:00.000Z').getTime();
  const makeIns = (id: string, minsAgo: number, plate = 'KA-14-MC-4821', postId = 'cp-1'): Inspection => ({
    id,
    refNo: `SHV-${id}`,
    vehicleNo: plate,
    vehicleType: 'Car',
    driver: { name: 'Ravi' },
    passengers: [],
    purpose: '',
    destination: '',
    cashAmount: null,
    goods: '',
    checkPostId: postId,
    officerId: 'u1',
    createdAt: new Date(now - minsAgo * 60_000).toISOString(),
    result: 'cleared',
    photoIds: [],
    evidenceIds: [],
    remarks: '',
  });

  it('classifies <= 5 min at same checkpost as accidental_repeat_risk', () => {
    const res = detectDuplicateInspections({
      inspections: [makeIns('1', ACCIDENTAL_RESUBMIT_MINUTES)],
      vehicleNo: 'ka14 mc4821',
      checkPostId: 'cp-1',
      nowMs: now,
      windowMinutes: 30,
    });
    expect(res.classification).toBe('accidental_repeat_risk');
    expect(res.matches).toHaveLength(1);
  });

  it('classifies 6..windowMinutes as legitimate_subsequent_candidate', () => {
    const res = detectDuplicateInspections({
      inspections: [makeIns('1', 20)],
      vehicleNo: 'KA14MC4821',
      checkPostId: 'cp-1',
      nowMs: now,
      windowMinutes: 30,
    });
    expect(res.classification).toBe('legitimate_subsequent_candidate');
  });

  it('ignores different checkpost, outside window, and future timestamps', () => {
    const res = detectDuplicateInspections({
      inspections: [
        makeIns('1', 2, 'KA-14-MC-4821', 'cp-2'),
        makeIns('2', 45, 'KA-14-MC-4821', 'cp-1'),
        makeIns('3', -10, 'KA-14-MC-4821', 'cp-1'),
      ],
      vehicleNo: 'KA14MC4821',
      checkPostId: 'cp-1',
      nowMs: now,
      windowMinutes: 30,
    });
    expect(res.matches).toHaveLength(0);
    expect(res.classification).toBeNull();
  });

  it('returns empty for blank plate, blank post, or zero window', () => {
    expect(detectDuplicateInspections({ inspections: [makeIns('1', 1)], vehicleNo: '', checkPostId: 'cp-1', nowMs: now }).matches).toHaveLength(0);
    expect(detectDuplicateInspections({ inspections: [makeIns('1', 1)], vehicleNo: 'KA14MC4821', checkPostId: '', nowMs: now }).matches).toHaveLength(0);
    expect(detectDuplicateInspections({ inspections: [makeIns('1', 1)], vehicleNo: 'KA14MC4821', checkPostId: 'cp-1', nowMs: now, windowMinutes: 0 }).matches).toHaveLength(0);
  });
});
