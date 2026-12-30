/**
 * A4 PDF drawn on canvas, so the browser shapes Kannada correctly; the pages are embedded as images.
 * (Text in this file cannot be selected. "Print" gives selectable text.)
 */
import { hasData, type ReportChart, type ReportModel, type ReportTable } from './model';
import { PALETTE } from './xlsx';

const W = 1240; // A4 at 150 dpi
const H = 1754;
const M = 70;
const NAVY = '#14243D';
const KHAKI = '#A08A4F';
const INK = '#1F2937';
const MUTED = '#5B6472';
const FONT = '"IBM Plex Sans", "Noto Sans Kannada", "Nirmala UI", system-ui, sans-serif';
const MAX_TABLE_ROWS = 600;

export function formatValue(value: string | number | null, kind?: string): string {
  if (value === null || value === '') return '—';
  if (kind === 'money') return `₹\u00a0${Number(value).toLocaleString('en-IN')}`;
  if (kind === 'int') return Number(value).toLocaleString('en-IN');
  if (kind === 'datetime') return new Date(new Date(String(value)).getTime() + 19_800_000).toISOString().slice(0, 16).replace('T', ' ');
  return String(value);
}

class Doc {
  pages: HTMLCanvasElement[] = [];
  g!: CanvasRenderingContext2D;
  y = M;
  constructor() {
    this.newPage();
  }
  newPage() {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    this.g = canvas.getContext('2d')!;
    this.g.fillStyle = '#fff';
    this.g.fillRect(0, 0, W, H);
    this.g.textBaseline = 'top';
    this.pages.push(canvas);
    this.y = M;
  }
  /** Starts a new page when the block would cross the footer. */
  room(height: number): boolean {
    if (this.y + height <= H - M - 30) return false;
    this.newPage();
    return true;
  }
  font(size: number, weight = 400) {
    this.g.font = `${weight} ${size}px ${FONT}`;
  }
  wrap(text: string, width: number, maxLines = 99): string[] {
    const lines: string[] = [];
    let line = '';
    for (const word of String(text).split(/[ \t\r\n]+/)) { // a non-breaking space keeps ₹ with its amount
      let piece = word;
      const next = line ? `${line} ${piece}` : piece;
      if (this.g.measureText(next).width <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      // A single word wider than the column is broken rather than clipped.
      while (this.g.measureText(piece).width > width && piece.length > 1) {
        let n = piece.length - 1;
        while (n > 1 && this.g.measureText(piece.slice(0, n)).width > width) n--;
        lines.push(piece.slice(0, n));
        piece = piece.slice(n);
      }
      line = piece;
    }
    if (line) lines.push(line);
    if (lines.length <= maxLines) return lines;
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].slice(0, -2)}…`;
    return kept;
  }
  text(text: string, size: number, { colour = INK, weight = 400, x = M, width = W - 2 * M, gap = 6 } = {}) {
    this.font(size, weight);
    for (const line of this.wrap(text, width)) {
      this.room(size * 1.4);
      this.font(size, weight);
      this.g.fillStyle = colour;
      this.g.fillText(line, x, this.y);
      this.y += size * 1.4;
    }
    this.y += gap;
  }
  heading(text: string, needed = 80) {
    this.room(needed);
    this.y += 10;
    this.text(text, 26, { colour: NAVY, weight: 700, gap: 2 });
    this.g.fillStyle = KHAKI;
    this.g.fillRect(M, this.y, 90, 4);
    this.y += 18;
  }
}

function drawChart(doc: Doc, chart: ReportChart, x: number, y: number, w: number, h: number) {
  const g = doc.g;
  g.strokeStyle = '#D9DEE6';
  g.lineWidth = 1.5;
  g.strokeRect(x, y, w, h);
  g.fillStyle = NAVY;
  doc.font(19, 700);
  doc.wrap(chart.title, w - 28, 2).forEach((line, i) => g.fillText(line, x + 14, y + 12 + i * 24));
  const top = y + 66;
  const bottom = y + h - 16;
  const colour = (i: number) => `#${PALETTE[i % PALETTE.length]}`;
  const legend = (names: string[], lx: number, ly: number, width: number, step = 26) => {
    doc.font(15);
    names.forEach((name, i) => {
      g.fillStyle = colour(i);
      g.fillRect(lx, ly + i * step + 2, 13, 13);
      g.fillStyle = INK;
      g.fillText(doc.wrap(name, width - 22, 1)[0] ?? '', lx + 20, ly + i * step);
    });
  };

  if (chart.type === 'pie' || chart.type === 'doughnut') {
    const values = chart.series[0].values;
    const total = values.reduce((a, b) => a + b, 0);
    const r = Math.min((bottom - top) / 2, w * 0.24);
    const cx = x + 22 + r;
    const cy = top + (bottom - top) / 2;
    let angle = -Math.PI / 2;
    values.forEach((v, i) => {
      if (!v) return;
      const next = angle + (v / total) * Math.PI * 2;
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, r, angle, next);
      g.closePath();
      g.fillStyle = colour(i);
      g.fill();
      angle = next;
    });
    if (chart.type === 'doughnut') {
      g.beginPath();
      g.arc(cx, cy, r * 0.56, 0, Math.PI * 2);
      g.fillStyle = '#fff';
      g.fill();
      g.fillStyle = NAVY;
      doc.font(24, 700);
      g.textAlign = 'center';
      g.fillText(total.toLocaleString('en-IN'), cx, cy - 13);
      g.textAlign = 'left';
    }
    legend(chart.categories.map((c, i) => `${c}: ${values[i].toLocaleString('en-IN')} (${total ? Math.round((values[i] / total) * 100) : 0}%)`), cx + r + 24, top + 6, x + w - (cx + r + 36));
    return;
  }

  const multi = chart.series.length > 1;
  const plotBottom = bottom - (multi ? 26 : 0);
  const totals = chart.categories.map((_, i) =>
    chart.type === 'stacked' ? chart.series.reduce((s, x) => s + x.values[i], 0) : Math.max(...chart.series.map((s) => s.values[i]))
  );
  const max = Math.max(1, ...totals);
  if (multi) {
    doc.font(14);
    let lx = x + 14;
    chart.series.forEach((s, i) => {
      g.fillStyle = colour(i);
      g.fillRect(lx, bottom - 12, 12, 12);
      g.fillStyle = INK;
      g.fillText(s.name, lx + 18, bottom - 15);
      lx += 40 + g.measureText(s.name).width;
    });
  }

  if (chart.type === 'line') {
    const left = x + 56;
    const right = x + w - 18;
    const base = plotBottom - 26;
    const step = chart.categories.length > 1 ? (right - left) / (chart.categories.length - 1) : 0;
    doc.font(13);
    const tick = Math.ceil(max / 4); // whole numbers, evenly spaced
    for (let v = 0; v <= max; v += tick) {
      const gy = base - ((base - top) * v) / max;
      g.strokeStyle = '#E2E8F0';
      g.beginPath();
      g.moveTo(left, gy);
      g.lineTo(right, gy);
      g.stroke();
      g.fillStyle = MUTED;
      g.fillText(v.toLocaleString('en-IN'), x + 14, gy - 8);
    }
    chart.series.forEach((s, n) => {
      g.strokeStyle = colour(n);
      g.fillStyle = colour(n);
      g.lineWidth = 3;
      g.beginPath();
      const at = (v: number, i: number): [number, number] => [chart.categories.length > 1 ? left + i * step : (left + right) / 2, base - (v / max) * (base - top)];
      s.values.forEach((v, i) => (i ? g.lineTo(...at(v, i)) : g.moveTo(...at(v, i))));
      g.stroke();
      s.values.forEach((v, i) => {
        g.beginPath();
        g.arc(...at(v, i), 4, 0, Math.PI * 2);
        g.fill();
      });
    });
    const every = Math.max(1, Math.ceil(chart.categories.length / 5));
    g.fillStyle = MUTED;
    chart.categories.forEach((c, i) => {
      if (i % every) return;
      const tx = Math.min(left + i * step, x + w - 90);
      g.fillText(c, Math.max(left - 30, tx - 34), base + 8);
    });
    return;
  }

  // Columns, bars and stacks are all drawn as horizontal bars, so long names stay readable.
  const labelW = w * 0.44;
  const slot = Math.min(56, (plotBottom - top) / chart.categories.length);
  const barW = w - labelW - 84;
  chart.categories.forEach((category, i) => {
    const cy = top + i * slot;
    g.fillStyle = INK;
    const size = Math.min(14, Math.max(11, slot * 0.36));
    doc.font(size);
    // Long check post names take a second line instead of being cut off.
    const label = doc.wrap(category, labelW - 16, slot >= 30 ? 2 : 1);
    label.forEach((line, n) => g.fillText(line, x + 14, cy + slot / 2 - (label.length * size * 1.15) / 2 + n * size * 1.15));
    let used = 0;
    const thickness = chart.type === 'stacked' ? slot * 0.62 : (slot * 0.72) / chart.series.length;
    chart.series.forEach((s, n) => {
      const len = (s.values[i] / max) * barW;
      g.fillStyle = colour(n);
      if (chart.type === 'stacked') {
        g.fillRect(x + labelW + used, cy + slot * 0.19, len, thickness);
        used += len;
      } else {
        g.fillRect(x + labelW, cy + slot * 0.14 + n * thickness, len, Math.max(2, thickness - 2));
      }
      if (chart.type !== 'stacked' && thickness >= 11) {
        g.fillStyle = INK;
        g.fillText(s.values[i].toLocaleString('en-IN'), x + labelW + len + 8, cy + slot * 0.14 + n * thickness - 1);
      }
    });
    if (chart.type === 'stacked') {
      g.fillStyle = INK;
      g.fillText(chart.series.map((s) => s.values[i]).join(' + '), x + labelW + used + 8, cy + slot / 2 - 9);
    }
  });
}

function drawTable(doc: Doc, table: ReportTable, empty: string) {
  doc.heading(table.name, 180);
  if (!table.rows.length) {
    doc.text(empty, 18, { colour: MUTED });
    return;
  }
  const weights = table.columns.map((c) => c.width ?? (c.kind === 'datetime' ? 18 : c.kind === 'money' ? 17 : c.kind ? 12 : 22));
  const sum = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => ((W - 2 * M) * w) / sum);
  const size = table.columns.length > 8 ? 12 : table.columns.length > 6 ? 14 : 16;
  const row = (values: string[], header: boolean, shade: boolean) => {
    doc.font(size, header ? 700 : 400);
    const cells = values.map((v, i) => doc.wrap(v, widths[i] - 12, 4));
    const height = Math.max(...cells.map((c) => c.length || 1)) * size * 1.35 + 10;
    return { cells, height, draw: () => {
      const g = doc.g;
      doc.font(size, header ? 700 : 400);
      if (header || shade) {
        g.fillStyle = header ? NAVY : '#F6F4EC';
        g.fillRect(M, doc.y, W - 2 * M, height);
      }
      let x = M;
      cells.forEach((lines, i) => {
        g.fillStyle = header ? '#fff' : INK;
        lines.forEach((line, n) => g.fillText(line, x + 6, doc.y + 5 + n * size * 1.35));
        x += widths[i];
      });
      doc.y += height;
    } };
  };
  const headers = () => row(table.columns.map((c) => c.header), true, false).draw();
  const first = row(table.rows[0].map((v, i) => formatValue(v, table.columns[i].kind)), false, false);
  doc.room(first.height + 60);
  headers();
  table.rows.slice(0, MAX_TABLE_ROWS).forEach((values, i) => {
    const next = row(values.map((v, c) => formatValue(v, table.columns[c].kind)), false, i % 2 === 1);
    if (doc.room(next.height)) headers(); // the header repeats on every page
    next.draw();
  });
  if (table.rows.length > MAX_TABLE_ROWS) doc.text(`+ ${table.rows.length - MAX_TABLE_ROWS} (Excel / CSV)`, 15, { colour: MUTED });
  doc.y += 10;
}

export function renderPages(model: ReportModel, logo?: CanvasImageSource): HTMLCanvasElement[] {
  const doc = new Doc();
  const L = model.labels;
  const g = () => doc.g;
  g().fillStyle = NAVY;
  g().fillRect(0, 0, W, 128);
  g().fillStyle = KHAKI;
  g().fillRect(0, 128, W, 6);
  if (logo) g().drawImage(logo, M, 24, 80, 80);
  g().fillStyle = '#fff';
  doc.font(30, 700);
  g().fillText(model.brand, logo ? M + 100 : M, 34);
  doc.font(19);
  g().fillText(model.title, logo ? M + 100 : M, 76);
  doc.y = 160;
  doc.text(`${L.period}: ${model.period}`, 18, { weight: 700, gap: 2 });
  doc.text(`${L.generated}: ${model.generatedAt}`, 16, { colour: MUTED, gap: 2 });
  doc.text(model.filters.map(([k, v]) => `${k}: ${v}`).join('   |   '), 16, { colour: MUTED, gap: 2 });
  doc.text(model.notice, 16, { colour: '#7A4A00', weight: 700 });

  const columns = 3;
  const cardW = (W - 2 * M - (columns - 1) * 16) / columns;
  for (let i = 0; i < model.kpis.length; i += columns) {
    doc.room(118);
    model.kpis.slice(i, i + columns).forEach((kpi, n) => {
      const x = M + n * (cardW + 16);
      g().fillStyle = '#F6F4EC';
      g().fillRect(x, doc.y, cardW, 100);
      g().fillStyle = KHAKI;
      g().fillRect(x, doc.y, 6, 100);
      g().fillStyle = MUTED;
      doc.font(15);
      doc.wrap(kpi.label, cardW - 36, 2).forEach((line, k) => g().fillText(line, x + 20, doc.y + 10 + k * 20));
      g().fillStyle = NAVY;
      doc.font(30, 700);
      g().fillText(formatValue(kpi.value, kpi.kind ?? 'int'), x + 20, doc.y + 56);
    });
    doc.y += 116;
  }

  if (model.summary.length) {
    doc.heading(L.summary);
    for (const line of model.summary) doc.text(line, 18, { gap: 4 });
  }

  const charts = model.charts.filter(hasData);
  const chartW = (W - 2 * M - 20) / 2;
  for (let i = 0; i < charts.length; i += 2) {
    const pair = charts.slice(i, i + 2);
    const height = Math.max(320, ...pair.map((c) => (c.type === 'pie' || c.type === 'doughnut' || c.type === 'line' ? 320 : Math.min(620, 110 + c.categories.length * 40 * (c.type === 'stacked' ? 1 : c.series.length)))));
    doc.room(height + 20);
    pair.forEach((chart, n) => drawChart(doc, chart, M + n * (chartW + 20), doc.y, chartW, height));
    doc.y += height + 20;
  }

  for (const table of model.tables) drawTable(doc, table, L.empty);
  if (model.method.length) {
    doc.heading(L.method);
    for (const line of model.method) doc.text(line, 15, { colour: MUTED, gap: 2 });
  }

  doc.pages.forEach((page, i) => {
    const c = page.getContext('2d')!;
    c.textBaseline = 'top';
    c.font = `400 14px ${FONT}`;
    c.fillStyle = MUTED;
    c.fillRect(M, H - M, W - 2 * M, 1);
    c.fillText(model.notice.slice(0, 120), M, H - M + 12);
    c.textAlign = 'right';
    c.fillText(`${L.page} ${i + 1} / ${doc.pages.length}`, W - M, H - M + 12);
    c.textAlign = 'left';
  });
  return doc.pages;
}

/** Each page is one full-bleed JPEG on an A4 sheet. */
export function pdfFromJpegs(pages: { jpeg: Uint8Array; width: number; height: number }[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (part: Uint8Array | string) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: () => void) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    body();
    push('\nendobj\n');
  };
  push('%PDF-1.4\n');
  const pageId = (i: number) => 3 + i * 3;
  object(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  object(2, () => push(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`));
  pages.forEach((page, i) => {
    const id = pageId(i);
    object(id, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /I ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`));
    const draw = 'q 595.28 0 0 841.89 0 0 cm /I Do Q';
    object(id + 1, () => push(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
    object(id + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`);
      push(page.jpeg);
      push('\nendstream');
    });
  });
  const count = 3 + pages.length * 3;
  const xref = length;
  push(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export async function modelToPdf(model: ReportModel, logo?: CanvasImageSource): Promise<Uint8Array> {
  await document.fonts.ready;
  const pages = renderPages(model, logo);
  const jpegs = [];
  for (const canvas of pages) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
    if (!blob) throw new Error('This browser could not draw the report page.');
    jpegs.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height });
  }
  return pdfFromJpegs(jpegs);
}
