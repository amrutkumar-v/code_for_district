import { describe, expect, it } from 'vitest';
import {
  computeSha256Hex,
  findDuplicateEvidenceInScope,
  formatShortHash,
} from '../../src/lib/evidenceIntegrity';
import {
  canonicalDocumentStatus,
  isMeaningfulDocumentCheck,
  maskSensitiveNumber,
  summarizeDocumentChecksForAudit,
} from '../../src/lib/documentUtils';
import {
  MAX_DOC_FILE_SIZE_BYTES,
  MAX_PHOTO_SIZE_BYTES,
  formatFileSize,
  validateDocumentFile,
  validateVehiclePhoto,
} from '../../src/lib/mediaDb';
import type { EvidenceMetadataRecord, Incident, Inspection } from '../../src/types';

function makeFile(name: string, content: string | Uint8Array, type: string, sizeOverride?: number): File {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  const f = new File([bytes], name, { type });
  if (sizeOverride !== undefined) {
    Object.defineProperty(f, 'size', { value: sizeOverride });
  }
  return f;
}

describe('evidenceIntegrity SHA-256 & scope-safe duplicate detection', () => {
  it('matches known NIST SHA-256 vector for "abc"', async () => {
    const blob = new Blob(['abc'], { type: 'text/plain' });
    const hex = await computeSha256Hex(blob);
    expect(hex).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('matches known SHA-256 vector for empty blob', async () => {
    const hex = await computeSha256Hex(new Blob([]));
    expect(hex).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  });

  it('detects single-byte evidence tampering via completely different hash', async () => {
    const orig = await computeSha256Hex(new Blob(['evidence-photo-bytes-01']));
    const tampered = await computeSha256Hex(new Blob(['evidence-photo-bytes-02']));
    expect(tampered).not.toBe(orig);
  });

  it('hashes Unicode Kannada text deterministically', async () => {
    const h1 = await computeSha256Hex(new Blob(['ಶಿವಮೊಗ್ಗ ತಪಾಸಣೆ']));
    const h2 = await computeSha256Hex(new Blob(['ಶಿವಮೊಗ್ಗ ತಪಾಸಣೆ']));
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
  });

  it('formats short hashes safely', () => {
    expect(formatShortHash(undefined)).toBe('—');
    expect(formatShortHash('abcd', 8)).toBe('abcd');
    const h = 'a'.repeat(64);
    expect(formatShortHash(h, 6)).toBe('aaaaaa…aaaaaa');
  });

  it('detects duplicate evidence strictly inside caller permitted checkpost scope', () => {
    const rec: EvidenceMetadataRecord = {
      mediaId: 'media-pho-1',
      kind: 'vehicle_photo',
      originalFilename: 'front.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 1024,
      sha256: 'ab'.repeat(32),
      hashSource: 'client_local',
      integrityStatus: 'local_unverified',
      uploadedBy: 'u1',
      uploadedAt: '2026-12-29T10:00:00.000Z',
      checkPostId: 'cp-1',
      inspectionId: 'ins-1',
      history: [],
    };
    const ins: Inspection[] = [
      { id: 'ins-1', refNo: 'SHV-2026-0001', vehicleNo: 'KA14AA1111', vehicleType: 'Car', driver: { name: 'A' }, passengers: [], purpose: '', destination: '', cashAmount: null, goods: '', checkPostId: 'cp-1', officerId: 'u1', createdAt: '', result: 'cleared', photoIds: [], evidenceIds: [], remarks: '' },
    ];
    const inc: Incident[] = [];

    expect(
      findDuplicateEvidenceInScope({
        sha256: 'AB'.repeat(32),
        evidenceRecords: [rec],
        inspections: ins,
        incidents: inc,
        scopeCheckPostId: 'cp-1',
      })?.matchRef
    ).toBe('SHV-2026-0001');

    // Cross-post scope must NOT leak match
    expect(
      findDuplicateEvidenceInScope({
        sha256: 'ab'.repeat(32),
        evidenceRecords: [rec],
        inspections: ins,
        incidents: inc,
        scopeCheckPostId: 'cp-2',
      })
    ).toBeNull();

    // Excluding self must return null
    expect(
      findDuplicateEvidenceInScope({
        sha256: 'ab'.repeat(32),
        excludeMediaId: 'media-pho-1',
        evidenceRecords: [rec],
        inspections: ins,
        incidents: inc,
      })
    ).toBeNull();
  });
});

describe('documentUtils privacy masking & audit safety', () => {
  it('masks sensitive ID numbers leaving only trailing characters', () => {
    expect(maskSensitiveNumber('')).toBe('—');
    expect(maskSensitiveNumber(null)).toBe('—');
    expect(maskSensitiveNumber('12')).toBe('•2');
    expect(maskSensitiveNumber('ABCD')).toBe('•••D');
    expect(maskSensitiveNumber('KA1420190012345')).toMatch(/^•+2345$/);
    expect(maskSensitiveNumber('KA1420190012345')).not.toContain('KA14');
  });

  it('normalizes legacy mismatch to inconsistent', () => {
    expect(canonicalDocumentStatus('mismatch')).toBe('inconsistent');
    expect(canonicalDocumentStatus('not_required')).toBe('not_required');
  });

  it('distinguishes empty default document row from meaningful check', () => {
    expect(isMeaningfulDocumentCheck({ type: 'rc', number: '', status: 'not_checked' })).toBe(false);
    expect(isMeaningfulDocumentCheck({ type: 'rc', number: '', status: 'not_required' })).toBe(true);
    expect(isMeaningfulDocumentCheck({ type: 'rc', number: 'RC-99', status: 'not_checked' })).toBe(true);
  });

  it('never leaks raw document numbers inside audit summary strings', () => {
    const summary = summarizeDocumentChecksForAudit([
      { type: 'licence', number: 'DL-SECRET-998877', status: 'verified', attachmentIds: ['media-doc-1'] },
      { type: 'rc', number: 'RC-PRIVATE-1122', status: 'mismatch' },
    ]);
    expect(summary).toContain('licence:verified (1 file(s))');
    expect(summary).toContain('rc:inconsistent');
    expect(summary).not.toContain('SECRET');
    expect(summary).not.toContain('998877');
    expect(summary).not.toContain('PRIVATE');
  });
});

describe('mediaDb upload validation & SVG XSS protection', () => {
  it('formats file sizes cleanly', () => {
    expect(formatFileSize(500)).toBe('500 B');
    expect(formatFileSize(2048)).toBe('2.0 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.00 MB');
  });

  it('accepts valid JPEG, PNG, and PDF documents', () => {
    expect(validateDocumentFile(makeFile('rc.jpg', 'img', 'image/jpeg'))).toBeNull();
    expect(validateDocumentFile(makeFile('dl.png', 'img', 'image/png'))).toBeNull();
    expect(validateDocumentFile(makeFile('permit.pdf', '%PDF-1.4', 'application/pdf'))).toBeNull();
  });

  it('rejects SVG files (image/svg+xml) to prevent stored XSS in blob preview tabs', () => {
    const svg = makeFile('evil.svg', '<svg onload="alert(1)"></svg>', 'image/svg+xml');
    expect(validateDocumentFile(svg)).not.toBeNull();
    expect(validateVehiclePhoto(svg)).not.toBeNull();
  });

  it('rejects executable/HTML uploads', () => {
    expect(validateDocumentFile(makeFile('shell.html', '<script>alert(1)</script>', 'text/html'))).not.toBeNull();
    expect(validateVehiclePhoto(makeFile('run.exe', 'MZ', 'application/octet-stream'))).not.toBeNull();
    expect(validateVehiclePhoto(makeFile('doc.pdf', '%PDF', 'application/pdf'))).not.toBeNull();
  });

  it('rejects zero-byte and oversized files', () => {
    expect(validateDocumentFile(makeFile('empty.pdf', '', 'application/pdf'))).toMatch(/empty/i);
    expect(validateVehiclePhoto(makeFile('empty.jpg', '', 'image/jpeg'))).toMatch(/empty/i);
    expect(validateDocumentFile(makeFile('huge.pdf', 'x', 'application/pdf', MAX_DOC_FILE_SIZE_BYTES + 1))).toMatch(/10 MB/);
    expect(validateVehiclePhoto(makeFile('huge.jpg', 'x', 'image/jpeg', MAX_PHOTO_SIZE_BYTES + 1))).toMatch(/10 MB/);
  });
});
