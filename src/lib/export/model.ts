/** One description of a report. The workbook and the PDF are both drawn from it, so their numbers agree. */
import { buildXlsx, excelSerialIst, type Cell, type ChartSpec, type SheetSpec } from './xlsx';

export interface ReportChart {
  type: ChartSpec['type'];
  title: string;
  categories: string[];
  series: { name: string; values: number[] }[];
}
export type ColumnKind = 'text' | 'int' | 'money' | 'datetime' | 'date';
export interface ReportTable {
  name: string;
  columns: { header: string; kind?: ColumnKind; width?: number }[];
  /** `datetime` values are ISO strings; an unknown number stays null and is never written as zero. */
  rows: (string | number | null)[][];
}
export interface ReportModel {
  fileBase: string;
  brand: string;
  title: string;
  period: string;
  generatedAt: string;
  notice: string;
  filters: [string, string][];
  kpis: { label: string; value: number; kind?: 'int' | 'money' }[];
  summary: string[];
  charts: ReportChart[];
  tables: ReportTable[];
  method: string[];
  labels: { summarySheet: string; chartSheet: string; kpi: string; value: string; category: string; filters: string; generated: string; period: string; summary: string; method: string; empty: string; page: string };
}

/** Charts with nothing to show are left out rather than drawn empty. */
export const hasData = (c: ReportChart) => c.categories.length > 0 && c.series.some((s) => s.values.some((v) => v > 0));

/** Excel sheet names: at most 31 characters, without []:*?/\ and unique. */
function sheetName(name: string, used: Set<string>): string {
  const clean = name.replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Sheet';
  let out = clean;
  for (let n = 2; used.has(out.toLowerCase()); n++) out = `${clean.slice(0, 28)} ${n}`;
  used.add(out.toLowerCase());
  return out;
}

const cellOf = (value: string | number | null, kind: ColumnKind = 'text'): Cell => {
  if (value === null || value === '') return null;
  if (kind === 'datetime') return { v: excelSerialIst(String(value)), s: 'datetime' };
  if (kind === 'money') return { v: value, s: 'money' };
  if (kind === 'int') return { v: value, s: 'int' };
  return value;
};

export function buildSheets(model: ReportModel): SheetSpec[] {
  const L = model.labels;
  const used = new Set<string>();
  const summaryName = sheetName(L.summarySheet, used);
  const tableNames = model.tables.map((t) => sheetName(t.name, used));
  const chartName = sheetName(L.chartSheet, used);

  const chartRows: Cell[][] = model.method.map((m) => [{ v: m, s: 'subtitle' }]);
  const charts: ChartSpec[] = [];
  const summary: Cell[][] = [
    [{ v: model.brand, s: 'title' }],
    [{ v: model.title, s: 'title' }],
    [{ v: `${L.period}: ${model.period}`, s: 'subtitle' }],
    [{ v: `${L.generated}: ${model.generatedAt}`, s: 'subtitle' }],
    [{ v: model.notice, s: 'subtitle' }],
    [],
    [{ v: L.filters, s: 'label' }, { v: '', s: 'label' }],
    ...model.filters.map(([k, v]) => [k, v] as Cell[]),
    [],
    [{ v: L.kpi, s: 'label' }, { v: L.value, s: 'label' }],
    ...model.kpis.map((k) => [k.label, { v: k.value, s: k.kind === 'money' ? 'money' : 'int' }] as Cell[]),
    [],
    ...(model.summary.length ? [[{ v: L.summary, s: 'label' }, { v: '', s: 'label' }] as Cell[]] : []),
    ...model.summary.map((s) => [s] as Cell[]),
  ];
  // Charts sit in two columns to the right of the figures.
  model.charts.filter(hasData).forEach((chart, i) => {
    chartRows.push([]);
    chartRows.push([{ v: chart.title, s: 'label' }]);
    const headerRow = chartRows.length;
    chartRows.push([{ v: L.category, s: 'header' }, ...chart.series.map((s) => ({ v: s.name, s: 'header' as const }))]);
    chart.categories.forEach((category, r) => chartRows.push([category, ...chart.series.map((s) => ({ v: s.values[r], s: 'int' as const }))]));
    charts.push({
      ...chart,
      data: { sheet: chartName, headerRow, rows: chart.categories.length, categoryCol: 0, seriesCols: chart.series.map((_, n) => n + 1) },
      at: { col: 3 + (i % 2) * 8, row: Math.floor(i / 2) * 17, cols: 8, rows: 16 },
    });
  });

  return [
    { name: summaryName, rows: summary, widths: [46, 24, 3], charts },
    ...model.tables.map((t, i): SheetSpec => ({
      name: tableNames[i],
      headerRow: 0,
      table: true,
      widths: t.columns.map((c) => c.width ?? (c.kind === 'datetime' ? 18 : c.kind ? 14 : 22)),
      rows: [t.columns.map((c) => ({ v: c.header, s: 'header' as const })), ...t.rows.map((row) => row.map((v, c) => cellOf(v, t.columns[c]?.kind)))],
    })),
    { name: chartName, rows: chartRows, widths: [46, 18, 18, 18, 18, 18] },
  ];
}

export const modelToXlsx = (model: ReportModel): Uint8Array => buildXlsx(buildSheets(model));
