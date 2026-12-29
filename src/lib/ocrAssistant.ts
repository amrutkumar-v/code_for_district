import type {
  ConsistencyObservation,
  DocumentCheck,
  OcrConfidenceSource,
  SupportedOcrDocType,
} from '../types';
import { maskSensitiveNumber } from './documentUtils';

export const STANDARD_PLATE_RE = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$/;
export const BH_PLATE_RE = /^\d{2}BH\d{4}[A-Z]{1,2}$/;

/** Official Indian 2-letter RTO state/UT prefixes (prevents misclassifying RC/POL/DL numbers as plates). */
const VALID_INDIAN_STATE_CODES = new Set([
  'AN', 'AP', 'AR', 'AS', 'BR', 'CG', 'CH', 'DD', 'DL', 'DN',
  'GA', 'GJ', 'HP', 'HR', 'JH', 'JK', 'KA', 'KL', 'LA', 'LD',
  'MH', 'ML', 'MN', 'MP', 'MZ', 'NL', 'OD', 'OR', 'PB', 'PY',
  'RJ', 'SK', 'TN', 'TR', 'TS', 'UA', 'UK', 'UP', 'WB',
]);

const DIGIT_FIX_MAP: Record<string, string> = {
  O: '0',
  Q: '0',
  D: '0',
  I: '1',
  L: '1',
  Z: '2',
  S: '5',
  B: '8',
  G: '6',
};

const ALPHA_FIX_MAP: Record<string, string> = {
  '0': 'O',
  '1': 'I',
  '2': 'Z',
  '5': 'S',
  '6': 'G',
  '8': 'B',
};

const MONTH_MAP: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  SEPT: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

export interface OcrTokenConfidence {
  text: string;
  confidence: number;
}

export interface OcrRawEngineData {
  text: string;
  confidence?: number;
  lines?: OcrTokenConfidence[];
  words?: OcrTokenConfidence[];
}

export interface OcrFieldExtraction {
  key: 'vehicleNo' | 'documentNumber' | 'issueDate' | 'expiryDate' | 'holderName' | 'documentCategory';
  label: string;
  rawValue: string;
  value: string;
  confidenceSource: OcrConfidenceSource;
  confidenceScore: number | null;
  status: 'extracted' | 'needs_review' | 'unavailable';
  ambiguous?: boolean;
  reason?: string;
}

export interface OcrExtractionResult {
  docType: SupportedOcrDocType;
  rawText: string;
  engineConfidence: number | null;
  confidenceNote: string;
  fields: OcrFieldExtraction[];
  plateCandidates: string[];
  assetMode: 'local_self_hosted' | 'cdn_fallback';
  scannedAt: string;
  warnings: string[];
}

export function normalizePlateCompact(raw: string): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function fixChars(text: string, mode: 'alpha' | 'digit'): string {
  const map = mode === 'alpha' ? ALPHA_FIX_MAP : DIGIT_FIX_MAP;
  return text
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('');
}

export function tryCoercePlate(token: string): string | null {
  const clean = normalizePlateCompact(token);
  if (clean.length < 6 || clean.length > 12) return null;

  if (STANDARD_PLATE_RE.test(clean) && VALID_INDIAN_STATE_CODES.has(clean.slice(0, 2))) {
    return clean;
  }
  if (BH_PLATE_RE.test(clean)) {
    return clean;
  }

  const match = clean.match(/^([A-Z0-9]{2})([A-Z0-9]{1,2})([A-Z0-9]{0,3})([A-Z0-9]{4})$/);
  if (match) {
    const [, state, rto, series, number] = match;
    const candidate = `${fixChars(state, 'alpha')}${fixChars(rto, 'digit')}${series}${fixChars(
      number,
      'digit'
    )}`;
    if (
      STANDARD_PLATE_RE.test(candidate) &&
      VALID_INDIAN_STATE_CODES.has(candidate.slice(0, 2))
    ) {
      return candidate;
    }
  }

  const bhMatch = clean.match(/^([A-Z0-9]{2})([A-Z0-9]{2})([A-Z0-9]{4})([A-Z0-9]{1,2})$/);
  if (bhMatch) {
    const [, yy, bh, digits, suffix] = bhMatch;
    const candidate = `${fixChars(yy, 'digit')}${fixChars(bh, 'alpha')}${fixChars(
      digits,
      'digit'
    )}${fixChars(suffix, 'alpha')}`;
    if (BH_PLATE_RE.test(candidate)) return candidate;
  }

  return null;
}

export function extractPlateCandidates(rawText: string): string[] {
  const cleanedLines = (rawText ?? '')
    .toUpperCase()
    .split(/\r?\n/)
    .map((line) => line.replace(/[^A-Z0-9\s-]/g, ' ').trim())
    .filter(Boolean);

  const candidates = new Set<string>();
  for (const line of cleanedLines) {
    const full = tryCoercePlate(line);
    if (full) candidates.add(full);

    const words = line.split(/[\s-]+/).filter(Boolean);
    for (let start = 0; start < words.length; start += 1) {
      let joined = '';
      for (let len = 1; len <= 4 && start + len <= words.length; len += 1) {
        joined += words[start + len - 1];
        const cand = tryCoercePlate(joined);
        if (cand) candidates.add(cand);
      }
    }
  }

  const collapsed = normalizePlateCompact(rawText ?? '');
  const embedded = collapsed.match(
    /(?:[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})/g
  );
  if (embedded) {
    for (const m of embedded) candidates.add(m);
  }
  return Array.from(candidates);
}

export function formatReadablePlate(normalized: string): string {
  const compact = normalizePlateCompact(normalized);
  const std = compact.match(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{4})$/);
  if (std) return [std[1], std[2], std[3], std[4]].filter(Boolean).join('-');
  const bh = compact.match(/^(\d{2})(BH)(\d{4})([A-Z]{1,2})$/);
  if (bh) return `${bh[1]}-${bh[2]}-${bh[3]}-${bh[4]}`;
  return compact;
}

export interface ParsedDateResult {
  isoDate: string | null; // YYYY-MM-DD
  valid: boolean;
  ambiguous: boolean;
  reason?: string;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1950 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function toIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Strict date parser supporting DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY,
 * YYYY-MM-DD, and DD MMM YYYY. Rejects impossible calendar dates and flags
 * ambiguous numeric dates (e.g. 04/05/2026 where both day & month <= 12).
 */
export function parseDocumentDate(raw: string | undefined | null): ParsedDateResult {
  const clean = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (!clean) return { isoDate: null, valid: false, ambiguous: false };

  // ISO: YYYY-MM-DD
  const isoMatch = clean.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (!isValidCalendarDate(y, m, d)) {
      return { isoDate: null, valid: false, ambiguous: false, reason: 'Impossible calendar date.' };
    }
    return { isoDate: toIsoDate(y, m, d), valid: true, ambiguous: false };
  }

  // DD MMM YYYY (unambiguous)
  const wordMatch = clean.toUpperCase().match(/^(\d{1,2})[\s/-]+([A-Z]{3,4})[\s/-]+(\d{4})$/);
  if (wordMatch) {
    const d = Number(wordMatch[1]);
    const m = MONTH_MAP[wordMatch[2]];
    const y = Number(wordMatch[3]);
    if (!m || !isValidCalendarDate(y, m, d)) {
      return { isoDate: null, valid: false, ambiguous: false, reason: 'Unrecognized month or invalid day.' };
    }
    return { isoDate: toIsoDate(y, m, d), valid: true, ambiguous: false };
  }

  // DD/MM/YYYY (Indian convention default, flags ambiguous when both <= 12 and unequal)
  const dmyMatch = clean.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmyMatch) {
    const a = Number(dmyMatch[1]);
    const b = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (a > 12 && b >= 1 && b <= 12) {
      if (!isValidCalendarDate(y, b, a)) {
        return { isoDate: null, valid: false, ambiguous: false, reason: 'Invalid calendar date.' };
      }
      return { isoDate: toIsoDate(y, b, a), valid: true, ambiguous: false };
    }
    if (b > 12 && a >= 1 && a <= 12) {
      // Appears MM/DD/YYYY rather than DD/MM/YYYY — flag ambiguous/needs review
      if (!isValidCalendarDate(y, a, b)) {
        return { isoDate: null, valid: false, ambiguous: false, reason: 'Invalid calendar date.' };
      }
      return {
        isoDate: toIsoDate(y, a, b),
        valid: true,
        ambiguous: true,
        reason: 'Month appears before day (MM/DD/YYYY format) — verify against document.',
      };
    }
    if (!isValidCalendarDate(y, b, a)) {
      return {
        isoDate: null,
        valid: false,
        ambiguous: false,
        reason: `Date "${clean}" is not a valid calendar date.`,
      };
    }
    const ambiguous = a !== b && a <= 12 && b <= 12;
    return {
      isoDate: toIsoDate(y, b, a),
      valid: true,
      ambiguous,
      reason: ambiguous
        ? `Numeric date "${clean}" could be interpreted as DD/MM or MM/DD — officer confirmation required.`
        : undefined,
    };
  }

  return {
    isoDate: null,
    valid: false,
    ambiguous: false,
    reason: `Date format "${clean}" could not be parsed reliably.`,
  };
}

function findConfidenceForValue(
  value: string,
  engineData?: OcrRawEngineData
): { score: number | null; source: OcrConfidenceSource } {
  const cleanVal = value.trim().toUpperCase();
  if (!cleanVal || !engineData) {
    return { score: null, source: 'unavailable' };
  }

  if (Array.isArray(engineData.words) && engineData.words.length > 0) {
    const compactVal = cleanVal.replace(/[^A-Z0-9]/g, '');
    const matched = engineData.words.filter((w) => {
      const wt = (w.text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      return wt.length >= 2 && (compactVal.includes(wt) || wt.includes(compactVal));
    });
    if (matched.length > 0) {
      const validScores = matched
        .map((w) => w.confidence)
        .filter((c) => typeof c === 'number' && Number.isFinite(c) && c >= 0 && c <= 100);
      if (validScores.length > 0) {
        const avg = Math.round(validScores.reduce((s, c) => s + c, 0) / validScores.length);
        return { score: avg, source: 'word_level' };
      }
    }
  }

  if (Array.isArray(engineData.lines) && engineData.lines.length > 0) {
    const matchedLine = engineData.lines.find((l) =>
      (l.text ?? '').toUpperCase().includes(cleanVal.slice(0, Math.min(8, cleanVal.length)))
    );
    if (
      matchedLine &&
      typeof matchedLine.confidence === 'number' &&
      Number.isFinite(matchedLine.confidence) &&
      matchedLine.confidence >= 0 &&
      matchedLine.confidence <= 100
    ) {
      return { score: Math.round(matchedLine.confidence), source: 'line_level' };
    }
  }

  if (
    typeof engineData.confidence === 'number' &&
    Number.isFinite(engineData.confidence) &&
    engineData.confidence >= 0 &&
    engineData.confidence <= 100
  ) {
    return { score: Math.round(engineData.confidence), source: 'document_level' };
  }

  return { score: null, source: 'unavailable' };
}

function makeField(
  key: OcrFieldExtraction['key'],
  label: string,
  rawValue: string,
  value: string,
  engineData?: OcrRawEngineData,
  opts?: { ambiguous?: boolean; reason?: string; forceNeedsReview?: boolean }
): OcrFieldExtraction {
  if (!value.trim()) {
    return {
      key,
      label,
      rawValue: rawValue.trim(),
      value: '',
      confidenceSource: 'unavailable',
      confidenceScore: null,
      status: 'unavailable',
      reason: opts?.reason ?? 'Not reliably detected — enter manually.',
    };
  }
  const conf = findConfidenceForValue(rawValue || value, engineData);
  const lowConfidence = conf.score !== null && conf.score < 75;
  const needsReview = Boolean(
    opts?.forceNeedsReview || opts?.ambiguous || lowConfidence || conf.source === 'document_level' || conf.source === 'unavailable'
  );
  return {
    key,
    label,
    rawValue: rawValue.trim(),
    value: value.trim(),
    confidenceSource: conf.source,
    confidenceScore: conf.score,
    status: needsReview ? 'needs_review' : 'extracted',
    ambiguous: opts?.ambiguous,
    reason:
      opts?.reason ??
      (lowConfidence
        ? `Low OCR confidence (${conf.score}%) — verify carefully.`
        : conf.source === 'document_level'
          ? 'Document-level OCR engine estimate only (per-field confidence unavailable).'
          : conf.source === 'unavailable'
            ? 'OCR confidence unavailable — verify manually.'
            : undefined),
  };
}

const DOC_CATEGORY_LABELS: Record<SupportedOcrDocType, string> = {
  plate: 'Number Plate',
  rc: 'Registration Certificate (RC)',
  licence: 'Driving Licence',
  insurance: 'Insurance Certificate',
  permit: 'Transportation Permit',
};

function findLabeledDate(
  text: string,
  labelPatterns: RegExp[]
): { raw: string; parsed: ParsedDateResult } | null {
  const dateToken =
    '(\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4}|\\d{1,2}[\\s/-]+(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[\\s/-]+\\d{4})';
  for (const pat of labelPatterns) {
    const combined = new RegExp(`(?:${pat.source})\\s*[:\\-]?\\s*${dateToken}`, 'i');
    const m = text.match(combined);
    if (m?.[1]) {
      return { raw: m[1], parsed: parseDocumentDate(m[1]) };
    }
  }
  return null;
}

function findLabeledValue(text: string, labelPatterns: RegExp[]): string {
  for (const pat of labelPatterns) {
    const m = text.match(pat);
    if (m?.[1]) {
      return m[1].trim().replace(/^[:\-.\s]+|[:\-.\s]+$/g, '');
    }
  }
  return '';
}

/**
 * Pure deterministic document-specific field extractor.
 * Never fabricates missing fields; marks uncertain/ambiguous/document-level
 * estimates explicitly as `needs_review`.
 */
export function parseOcrDocumentFields(
  docType: SupportedOcrDocType,
  rawText: string,
  engineData?: Omit<OcrRawEngineData, 'text'>,
  assetMode: 'local_self_hosted' | 'cdn_fallback' = 'local_self_hosted'
): OcrExtractionResult {
  const text = (rawText ?? '').trim();
  const fullData: OcrRawEngineData = { text, ...engineData };
  const engineConfidence =
    typeof engineData?.confidence === 'number' &&
    Number.isFinite(engineData.confidence) &&
    engineData.confidence >= 0 &&
    engineData.confidence <= 100
      ? Math.round(engineData.confidence)
      : null;

  const warnings: string[] = [];
  if (!text) {
    warnings.push('No readable text detected — enter fields manually or re-scan with clearer lighting.');
  }
  const plateCandidates = extractPlateCandidates(text);
  const fields: OcrFieldExtraction[] = [];

  if (docType === 'plate') {
    const topPlate = plateCandidates[0] ? formatReadablePlate(plateCandidates[0]) : '';
    fields.push(
      makeField('vehicleNo', 'Vehicle Registration Number', topPlate, topPlate, fullData, {
        reason: topPlate
          ? undefined
          : 'No valid Indian plate format detected. Edit manually or re-scan.',
      })
    );
    return {
      docType,
      rawText: text,
      engineConfidence,
      confidenceNote:
        engineConfidence !== null
          ? `OCR engine document-level estimate: ${engineConfidence}% (not government verification).`
          : 'OCR engine confidence unavailable — always confirm plate manually.',
      fields,
      plateCandidates,
      assetMode,
      scannedAt: new Date().toISOString(),
      warnings,
    };
  }

  // Category (deterministic from officer-selected document scan mode)
  fields.push({
    key: 'documentCategory',
    label: 'Document Category',
    rawValue: DOC_CATEGORY_LABELS[docType],
    value: DOC_CATEGORY_LABELS[docType],
    confidenceSource: 'unavailable',
    confidenceScore: null,
    status: 'extracted',
  });

  // Vehicle registration number (applicable for rc, insurance, permit)
  if (docType === 'rc' || docType === 'insurance' || docType === 'permit') {
    const labeledPlateRaw = findLabeledValue(text, [
      /\b(?:REG(?:N|ISTRATION)?\s*(?:NO|NUMBER|#)|VEH(?:ICLE)?\s*(?:NO|NUMBER|#))\s*[:\-]?\s*([A-Z0-9][A-Z0-9\s\-]{5,14})/i,
    ]);
    const labeledPlate = labeledPlateRaw ? tryCoercePlate(labeledPlateRaw) : null;
    const chosenPlate = labeledPlate ?? plateCandidates[0] ?? '';
    const topPlate = chosenPlate ? formatReadablePlate(chosenPlate) : '';
    fields.push(
      makeField('vehicleNo', 'Vehicle Registration Number', topPlate, topPlate, fullData)
    );
  }

  // Document identifier
  let docNumber = '';
  if (docType === 'licence') {
    docNumber = findLabeledValue(text, [
      /\b(?:DL\s*(?:NO|NUMBER|#)|LICEN[CS]E\s*(?:NO|NUMBER))\s*[:\-]?\s*([A-Z]{2}[\s-]?\d{2}[\s-]?\d{4}[\s-]?\d{5,8})/i,
      /\b([A-Z]{2}\d{2}\s*\d{11})\b/i,
      /\b([A-Z]{2}-\d{2}-\d{4}-\d{7})\b/i,
    ]).replace(/\s+/g, '');
  } else if (docType === 'rc') {
    docNumber = findLabeledValue(text, [
      /\bRC\s*(?:NO|NUMBER)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-]{4,22})/i,
      /\bCERT(?:IFICATE)?\s*(?:NO|NUMBER)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-]{4,22})/i,
    ]);
  } else if (docType === 'insurance') {
    docNumber = findLabeledValue(text, [
      /\b(?:POLICY\s*(?:NO|NUMBER|#)|COVER\s*NOTE\s*(?:NO|NUMBER)|CERT(?:IFICATE)?\s*NO)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-]{5,26})/i,
    ]);
  } else if (docType === 'permit') {
    docNumber = findLabeledValue(text, [
      /\b(?:PERMIT\s*(?:NO|NUMBER|#)|AUTH(?:ORIZATION)?\s*NO)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/\-]{4,26})/i,
    ]);
  }
  fields.push(
    makeField('documentNumber', 'Document Number', docNumber, docNumber, fullData, {
      reason: docNumber
        ? undefined
        : 'Document identifier not clearly detected — enter manually if required.',
    })
  );

  // Issue date
  const issueMatch = findLabeledDate(text, [
    /DATE\s+OF\s+ISSUE/,
    /ISSUE\s+DATE/,
    /ISSUED\s+ON/,
    /REG(?:N|ISTRATION)?\s+DATE/,
    /VALID\s+FROM/,
    /PERIOD\s+FROM/,
    /FROM\s+DATE/,
    /DOI/,
  ]);
  if (issueMatch) {
    fields.push(
      makeField(
        'issueDate',
        'Issue / Start Date',
        issueMatch.raw,
        issueMatch.parsed.isoDate ?? issueMatch.raw,
        fullData,
        {
          ambiguous: issueMatch.parsed.ambiguous,
          forceNeedsReview: !issueMatch.parsed.valid || issueMatch.parsed.ambiguous,
          reason: issueMatch.parsed.reason,
        }
      )
    );
  } else {
    fields.push(
      makeField('issueDate', 'Issue / Start Date', '', '', fullData, {
        reason: 'Issue date not detected — optional manual entry.',
      })
    );
  }

  // Expiry date
  const expiryMatch = findLabeledDate(text, [
    /VALID\s+(?:UP\s*TO|UPTO|TILL|TO)/,
    /EXPIR(?:Y|ES|ATION)\s*(?:DATE|ON)?/,
    /FITNESS\s+(?:UP\s*TO|UPTO)/,
    /REG(?:N)?\s+VALID\s+(?:UP\s*TO|UPTO)/,
    /PERIOD\s+TO/,
    /TO\s+DATE/,
    /VALID\s+THRU/,
  ]);
  if (expiryMatch) {
    fields.push(
      makeField(
        'expiryDate',
        'Expiry / Valid Upto Date',
        expiryMatch.raw,
        expiryMatch.parsed.isoDate ?? expiryMatch.raw,
        fullData,
        {
          ambiguous: expiryMatch.parsed.ambiguous,
          forceNeedsReview: !expiryMatch.parsed.valid || expiryMatch.parsed.ambiguous,
          reason: expiryMatch.parsed.reason,
        }
      )
    );
  } else {
    fields.push(
      makeField('expiryDate', 'Expiry / Valid Upto Date', '', '', fullData, {
        reason: 'Expiry date not detected — enter manually if applicable.',
      })
    );
  }

  // Holder name (strictly optional — only where operationally needed)
  const rawName = findLabeledValue(text, [
    /\b(?:OWNER(?:'S)?\s+NAME|NAME\s+OF\s+OWNER|HOLDER\s+NAME|INSURED\s+NAME|DRIVER\s+NAME|NAME)\s*[:\-]\s*([A-Za-z][A-Za-z\s.]{2,40})/i,
  ]);
  const cleanName = rawName.split(/\r?\n/)[0]?.replace(/\s{2,}/g, ' ').trim() ?? '';
  fields.push(
    makeField(
      'holderName',
      'Document Holder Name (optional)',
      cleanName,
      cleanName,
      fullData,
      {
        forceNeedsReview: Boolean(cleanName),
        reason: cleanName
          ? 'Verify name only if operationally required — never auto-applied.'
          : 'Not extracted (optional field).',
      }
    )
  );

  // Check if multiple dates appeared without clear labels on licence
  if (docType === 'licence' && !expiryMatch) {
    const rawDates = text.match(/\b\d{1,2}[-/.]\d{1,2}[-/.]\d{4}\b/g) ?? [];
    if (rawDates.length > 1) {
      warnings.push(
        `Multiple dates found (${rawDates.slice(0, 4).join(', ')}) without clear expiry labels — select manually.`
      );
    }
  }

  if (issueMatch?.parsed.valid && expiryMatch?.parsed.valid && issueMatch.parsed.isoDate && expiryMatch.parsed.isoDate) {
    if (issueMatch.parsed.isoDate > expiryMatch.parsed.isoDate) {
      warnings.push(
        `Extracted issue date (${issueMatch.parsed.isoDate}) is after expiry date (${expiryMatch.parsed.isoDate}). Review carefully.`
      );
    }
  }

  return {
    docType,
    rawText: text,
    engineConfidence,
    confidenceNote:
      engineConfidence !== null
        ? `Document-level OCR engine estimate: ${engineConfidence}%. Per-field values use word/line confidence only where Tesseract reports it.`
        : 'OCR engine did not report a confidence score. All extracted values require manual review.',
    fields,
    plateCandidates,
    assetMode,
    scannedAt: new Date().toISOString(),
    warnings,
  };
}

/**
 * Browser canvas preprocessing to improve OCR legibility locally.
 */
export async function preprocessOcrImage(
  file: File,
  mode: 'plate' | 'document'
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const maxWidth = mode === 'plate' ? 1400 : 1800;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(file);
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        const data = imageData.data;

        const contrast = mode === 'plate' ? 1.45 : 1.25;
        for (let i = 0; i < data.length; i += 4) {
          const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          const adjusted = Math.max(0, Math.min(255, (gray - 128) * contrast + 128));
          data[i] = adjusted;
          data[i + 1] = adjusted;
          data[i + 2] = adjusted;
        }
        ctx.putImageData(imageData, 0, 0);

        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl);
            resolve(blob ?? file);
          },
          'image/png',
          0.95
        );
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode the selected image. Use a clear JPG, PNG, or WebP photo.'));
    };

    img.src = objectUrl;
  });
}

type TesseractWorkerLike = {
  setParameters: (params: Record<string, string>) => Promise<unknown>;
  recognize: (image: Blob | File | string) => Promise<{
    data: {
      text?: string;
      confidence?: number;
      lines?: { text?: string; confidence?: number }[];
      words?: { text?: string; confidence?: number }[];
    };
  }>;
  terminate: () => Promise<unknown>;
};

async function checkSelfHostedAssetsAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return false;
  try {
    const res = await fetch('/ocr/eng.traineddata.gz', { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

export interface RunLocalOcrOptions {
  docType: SupportedOcrDocType;
  onProgress?: (pct: number, stage: string) => void;
  isCancelled?: () => boolean;
}

/**
 * Executes browser-local Tesseract.js OCR strictly in WebAssembly.
 * Prefers self-hosted `/ocr/` assets (worker, WASM.js core, eng.traineddata.gz).
 * Never sends any document image or extracted text to external AI services.
 */
export async function runLocalOcr(
  file: File,
  opts: RunLocalOcrOptions
): Promise<{ extraction: OcrExtractionResult; worker?: never }> {
  const { docType, onProgress, isCancelled } = opts;

  onProgress?.(5, 'Preparing image locally...');
  const processedBlob = await preprocessOcrImage(file, docType === 'plate' ? 'plate' : 'document');
  if (isCancelled?.()) throw new Error('OCR scan cancelled.');

  onProgress?.(12, 'Loading local OCR engine...');
  const tesseract = await import('tesseract.js');
  if (isCancelled?.()) throw new Error('OCR scan cancelled.');

  const localAssetsReady = await checkSelfHostedAssetsAvailable();
  if (!localAssetsReady) {
    throw new Error(
      'Local OCR language assets (/ocr/eng.traineddata.gz) are unavailable. Manual entry remains available and no image left this device.'
    );
  }

  let worker: TesseractWorkerLike | null = null;
  try {
    worker = (await tesseract.createWorker('eng', 1, {
      workerPath: '/ocr/worker.min.js',
      corePath: '/ocr',
      langPath: '/ocr',
      gzip: true,
      logger: (msg: { status?: string; progress?: number }) => {
        if (isCancelled?.()) return;
        const pct =
          typeof msg.progress === 'number'
            ? Math.min(96, Math.max(15, Math.round(msg.progress * 100)))
            : 25;
        const label = msg.status
          ? msg.status.replace(/^\w/, (c) => c.toUpperCase())
          : 'Recognizing text...';
        onProgress?.(pct, label);
      },
    })) as unknown as TesseractWorkerLike;

    if (isCancelled?.()) throw new Error('OCR scan cancelled.');

    if (docType === 'plate') {
      await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789- ',
      });
    }

    const result = await worker.recognize(processedBlob);
    if (isCancelled?.()) throw new Error('OCR scan cancelled.');

    const data = result.data ?? {};
    const lines = Array.isArray(data.lines)
      ? data.lines
          .filter((l) => typeof l?.text === 'string' && typeof l?.confidence === 'number')
          .map((l) => ({ text: l.text!, confidence: l.confidence! }))
      : undefined;
    const words = Array.isArray(data.words)
      ? data.words
          .filter((w) => typeof w?.text === 'string' && typeof w?.confidence === 'number')
          .map((w) => ({ text: w.text!, confidence: w.confidence! }))
      : undefined;

    onProgress?.(100, 'Scan complete — officer review required');
    const extraction = parseOcrDocumentFields(
      docType,
      data.text ?? '',
      {
        confidence: typeof data.confidence === 'number' ? data.confidence : undefined,
        lines,
        words,
      },
      'local_self_hosted'
    );
    return { extraction };
  } finally {
    if (worker) {
      await worker.terminate().catch(() => {});
    }
  }
}

export interface ConsistencyCheckInput {
  docType: SupportedOcrDocType;
  formVehicleNo: string;
  currentDocNumber?: string;
  currentExpiryDate?: string;
  extractedValues: Partial<Record<OcrFieldExtraction['key'], string>>;
  inspectionDateIso: string; // YYYY-MM-DD
  otherDocs?: Pick<DocumentCheck, 'type' | 'number' | 'expiryDate'>[];
}

/**
 * Explainable consistency checker comparing extracted OCR values against
 * manually entered inspection fields and cross-document records.
 * Every warning is strictly a review observation — NEVER a confirmed violation.
 */
export function checkInspectionConsistency(
  input: ConsistencyCheckInput
): ConsistencyObservation[] {
  const warnings: ConsistencyObservation[] = [];
  const { docType, formVehicleNo, currentDocNumber, currentExpiryDate, extractedValues, inspectionDateIso } = input;

  // 1. Vehicle registration mismatch (form vs extracted)
  const formPlate = normalizePlateCompact(formVehicleNo);
  const extPlate = normalizePlateCompact(extractedValues.vehicleNo ?? '');
  if (formPlate && extPlate && formPlate !== extPlate) {
    warnings.push({
      id: `cons-veh-${docType}`,
      code: 'vehicle_mismatch',
      severity: 'warning',
      field: 'vehicleNo',
      comparedLeft: `Form: ${formatReadablePlate(formPlate)}`,
      comparedRight: `OCR (${DOC_CATEGORY_LABELS[docType]}): ${formatReadablePlate(extPlate)}`,
      message: 'Vehicle registration number differs from inspection form.',
      reason:
        'Extracted registration number does not match the manually entered plate. Review observation — not a confirmed violation.',
      status: 'open',
    });
  }

  // 2. Document number mismatch (form vs extracted)
  const formNum = (currentDocNumber ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const extNum = (extractedValues.documentNumber ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (formNum && extNum && formNum !== extNum) {
    warnings.push({
      id: `cons-num-${docType}`,
      code: 'document_number_mismatch',
      severity: 'warning',
      field: 'documentNumber',
      comparedLeft: `Entered: ${maskSensitiveNumber(formNum)}`,
      comparedRight: `OCR: ${maskSensitiveNumber(extNum)}`,
      message: 'Document number differs from previously entered value.',
      reason:
        'OCR reading does not match the manually entered identifier. Check for OCR misread or typo before saving.',
      status: 'open',
    });
  }

  // 3. Issue date vs expiry date & date format validity
  const issueRaw = (extractedValues.issueDate ?? '').trim();
  const expiryRaw = (extractedValues.expiryDate ?? currentExpiryDate ?? '').trim();
  const issueParsed = issueRaw ? parseDocumentDate(issueRaw) : null;
  const expiryParsed = expiryRaw ? parseDocumentDate(expiryRaw) : null;

  if (issueRaw && issueParsed && !issueParsed.valid) {
    warnings.push({
      id: `cons-issuedate-${docType}`,
      code: 'invalid_date_format',
      severity: 'warning',
      field: 'issueDate',
      comparedLeft: `Extracted issue date: "${issueRaw}"`,
      comparedRight: 'Expected valid date (YYYY-MM-DD / DD/MM/YYYY)',
      message: 'Issue date format is invalid or unreadable.',
      reason: issueParsed.reason ?? 'Could not parse a valid calendar date.',
      status: 'open',
    });
  } else if (issueRaw && issueParsed?.ambiguous) {
    warnings.push({
      id: `cons-issueamb-${docType}`,
      code: 'ambiguous_date_format',
      severity: 'info',
      field: 'issueDate',
      comparedLeft: `Extracted issue date: "${issueRaw}"`,
      comparedRight: `Interpreted: ${issueParsed.isoDate}`,
      message: 'Issue date format is ambiguous — confirm day/month order.',
      reason: issueParsed.reason ?? 'Day and month are both <= 12.',
      status: 'open',
    });
  }

  if (expiryRaw && expiryParsed && !expiryParsed.valid) {
    warnings.push({
      id: `cons-expdate-${docType}`,
      code: 'invalid_date_format',
      severity: 'warning',
      field: 'expiryDate',
      comparedLeft: `Extracted expiry date: "${expiryRaw}"`,
      comparedRight: 'Expected valid date (YYYY-MM-DD / DD/MM/YYYY)',
      message: 'Expiry date format is invalid or unreadable.',
      reason: expiryParsed.reason ?? 'Could not parse a valid calendar date.',
      status: 'open',
    });
  } else if (expiryRaw && expiryParsed?.ambiguous) {
    warnings.push({
      id: `cons-expamb-${docType}`,
      code: 'ambiguous_date_format',
      severity: 'info',
      field: 'expiryDate',
      comparedLeft: `Extracted expiry date: "${expiryRaw}"`,
      comparedRight: `Interpreted: ${expiryParsed.isoDate}`,
      message: 'Expiry date format is ambiguous — confirm day/month order.',
      reason: expiryParsed.reason ?? 'Day and month are both <= 12.',
      status: 'open',
    });
  }

  if (expiryParsed?.valid && expiryParsed.isoDate && expiryParsed.isoDate < inspectionDateIso) {
    warnings.push({
      id: `cons-expired-${docType}`,
      code: 'expired_before_inspection',
      severity: 'warning',
      field: 'expiryDate',
      comparedLeft: `Expiry: ${expiryParsed.isoDate}`,
      comparedRight: `Inspection date: ${inspectionDateIso}`,
      message: 'Recorded expiry date precedes the inspection date.',
      reason:
        'Routine document expiry is a review observation only — it does NOT automatically generate an election violation.',
      status: 'open',
    });
  }

  if (
    issueParsed?.valid &&
    issueParsed.isoDate &&
    expiryParsed?.valid &&
    expiryParsed.isoDate &&
    issueParsed.isoDate > expiryParsed.isoDate
  ) {
    warnings.push({
      id: `cons-order-${docType}`,
      code: 'issue_after_expiry',
      severity: 'warning',
      field: 'issueDate',
      comparedLeft: `Issue: ${issueParsed.isoDate}`,
      comparedRight: `Expiry: ${expiryParsed.isoDate}`,
      message: 'Issue date appears after expiry date.',
      reason: 'Likely OCR misread or swapped dates. Verify directly against the document.',
      status: 'open',
    });
  }

  // 4. Cross-document duplicate/conflicting identifiers (e.g. same number accidentally pasted into different doc type)
  if (extNum && Array.isArray(input.otherDocs)) {
    for (const other of input.otherDocs) {
      if (other.type === docType) continue;
      const otherNum = (other.number ?? '').trim().toUpperCase().replace(/\s+/g, '');
      if (otherNum && otherNum === extNum) {
        warnings.push({
          id: `cons-cross-${docType}-${other.type}`,
          code: 'cross_document_mismatch',
          severity: 'warning',
          field: 'documentNumber',
          comparedLeft: `${DOC_CATEGORY_LABELS[docType]}: ${maskSensitiveNumber(extNum)}`,
          comparedRight: `${other.type}: ${maskSensitiveNumber(otherNum)}`,
          message: 'Identical identifier entered across two different document types.',
          reason: 'Verify whether the same document number was accidentally copied to multiple rows.',
          status: 'open',
        });
      }
    }
  }

  // 5. Missing expected field (informational only)
  if (docType !== 'plate' && !extNum && !formNum) {
    warnings.push({
      id: `cons-missnum-${docType}`,
      code: 'missing_expected_field',
      severity: 'info',
      field: 'documentNumber',
      comparedLeft: DOC_CATEGORY_LABELS[docType],
      comparedRight: 'No identifier extracted or entered',
      message: 'Document number is not recorded (optional).',
      reason: 'Enter manually only if operationally necessary for this inspection.',
      status: 'open',
    });
  }

  return warnings;
}
