/**
 * Writes a real .xlsx workbook with Excel tables and native, editable charts. No dependency.
 * Text is stored as text cells, so a value such as "=1+1" is never evaluated as a formula.
 */
export type CellStyle = 'title' | 'subtitle' | 'header' | 'int' | 'money' | 'datetime' | 'date' | 'wrap' | 'label' | 'kpi';
export type Cell = string | number | null | undefined | { v: string | number | null; s: CellStyle };

export interface ChartSpec {
  type: 'pie' | 'doughnut' | 'column' | 'bar' | 'stacked' | 'line';
  title: string;
  /** Where the numbers live: a header row, then one row per category. */
  data: { sheet: string; headerRow: number; rows: number; categoryCol: number; seriesCols: number[] };
  categories: string[];
  series: { name: string; values: number[] }[];
  /** Top-left cell (0-based) and size in cells. */
  at: { col: number; row: number; cols: number; rows: number };
}

export interface SheetSpec {
  name: string;
  rows: Cell[][];
  widths?: number[];
  /** 0-based index of a header row that stays on screen and, with `table`, starts an Excel table. */
  headerRow?: number;
  table?: boolean;
  charts?: ChartSpec[];
}

export const PALETTE = ['14243D', 'A08A4F', '4A6385', 'D8C89A', '7A1F1F', '2F6B4F', '8C8C8C', 'C27B35'];

const esc = (s: string) =>
  s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));

/** Excel's day number for the wall-clock time in India. */
export const excelSerialIst = (iso: string): number => (new Date(iso).getTime() + 330 * 60_000) / 86_400_000 + 25_569;

const STYLE_ID: Record<CellStyle, number> = { title: 1, subtitle: 2, header: 3, int: 4, money: 5, datetime: 6, date: 7, wrap: 8, label: 9, kpi: 10 };
const QUOTED = 11;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="&quot;₹&quot;\\ #,##,##0"/><numFmt numFmtId="166" formatCode="dd-mmm-yyyy hh:mm"/><numFmt numFmtId="167" formatCode="dd-mmm-yyyy"/></numFmts>
<fonts count="6"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="18"/><color rgb="FF14243D"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF55606E"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FF14243D"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FF14243D"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF14243D"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3EEDF"/></patternFill></fill></fills>
<borders count="2"><border/><border><bottom style="medium"><color rgb="FFA08A4F"/></bottom></border></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="12">
<xf/>
<xf fontId="1" applyFont="1"/>
<xf fontId="2" applyFont="1"/>
<xf fontId="3" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" applyNumberFormat="1"/>
<xf numFmtId="165" applyNumberFormat="1"/>
<xf numFmtId="166" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf>
<xf numFmtId="167" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf>
<xf applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf fontId="4" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="5" fillId="3" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left"/></xf>
<xf quotePrefix="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function cellXml(cell: Cell, ref: string): string {
  if (cell === null || cell === undefined) return '';
  const value = typeof cell === 'object' ? cell.v : cell;
  let style = typeof cell === 'object' ? STYLE_ID[cell.s] : 0;
  if (value === null || value === '') return style ? `<c r="${ref}" s="${style}"/>` : '';
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  const text = String(value).slice(0, 32_000);
  if (!style && /^[=+\-@\t\r]/.test(text)) style = QUOTED;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (list: { id: string; type: string; target: string }[]) =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map((r) => `<Relationship Id="${r.id}" Type="${NS_R}/${r.type}" Target="${r.target}"/>`)
    .join('')}</Relationships>`;

const quoteSheet = (name: string) => `'${name.replace(/'/g, "''")}'`;

function chartXml(c: ChartSpec): string {
  const { data } = c;
  const range = (col: number) =>
    `${quoteSheet(data.sheet)}!$${colName(col)}$${data.headerRow + 2}:$${colName(col)}$${data.headerRow + 1 + data.rows}`;
  const round = c.type === 'pie' || c.type === 'doughnut';
  const fill = (hex: string) => `<c:spPr><a:solidFill><a:srgbClr val="${hex}"/></a:solidFill></c:spPr>`;
  const strCache = (items: string[]) =>
    `<c:strCache><c:ptCount val="${items.length}"/>${items.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache>`;
  const series = c.series
    .map((s, n) => {
      const colour = PALETTE[n % PALETTE.length];
      const look = round
        ? s.values.map((_, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/>${fill(PALETTE[i % PALETTE.length])}</c:dPt>`).join('')
        : '';
      const own = round
        ? ''
        : c.type === 'line'
          ? `<c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="${colour}"/></a:solidFill></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="5"/></c:marker>`
          : fill(colour) + '<c:invertIfNegative val="0"/>';
      const col = data.seriesCols[n];
      return `<c:ser><c:idx val="${n}"/><c:order val="${n}"/><c:tx><c:strRef><c:f>${quoteSheet(data.sheet)}!$${colName(col)}$${data.headerRow + 1}</c:f>${strCache([s.name])}</c:strRef></c:tx>${own}${look}<c:cat><c:strRef><c:f>${range(data.categoryCol)}</c:f>${strCache(c.categories)}</c:strRef></c:cat><c:val><c:numRef><c:f>${range(col)}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${s.values.length}"/>${s.values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef></c:val>${c.type === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`;
    })
    .join('');
  const labels = `<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`;
  const roundLabels = `<c:dLbls><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></c:spPr><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>`;
  const axes = '<c:axId val="1"/><c:axId val="2"/>';
  const plot =
    c.type === 'pie'
      ? `<c:pieChart><c:varyColors val="1"/>${series}${roundLabels}<c:firstSliceAng val="0"/></c:pieChart>`
      : c.type === 'doughnut'
        ? `<c:doughnutChart><c:varyColors val="1"/>${series}${roundLabels}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>`
        : c.type === 'line'
          ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axes}</c:lineChart>`
          : `<c:barChart><c:barDir val="${c.type === 'bar' ? 'bar' : 'col'}"/><c:grouping val="${c.type === 'stacked' ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${series}${c.type === 'stacked' ? '' : labels}<c:gapWidth val="60"/>${c.type === 'stacked' ? '<c:overlap val="100"/>' : ''}${axes}</c:barChart>`;
  const text = (size: number) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}"/></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
  const axisDefs = round
    ? ''
    : `<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="${c.type === 'bar' ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${c.type === 'bar' ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:tickLblPos val="nextTo"/>${text(800)}<c:crossAx val="2"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="${c.type === 'bar' ? 't' : 'l'}"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="#,##0" sourceLinked="0"/><c:tickLblPos val="nextTo"/>${text(800)}<c:crossAx val="1"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const legend = round || c.series.length > 1 ? `<c:legend><c:legendPos val="${round ? 'r' : 'b'}"/><c:overlay val="0"/>${text(800)}</c:legend>` : '';
  return `${HEAD}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}"><c:roundedCorners val="0"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1100" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1100" b="1"><a:solidFill><a:srgbClr val="14243D"/></a:solidFill></a:rPr><a:t>${esc(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}${axisDefs}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

const anchorXml = (c: ChartSpec, n: number) =>
  `<xdr:twoCellAnchor><xdr:from><xdr:col>${c.at.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.at.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c.at.col + c.at.cols}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.at.row + c.at.rows}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${n + 1}" name="Chart ${n}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${n}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A stored (uncompressed) ZIP, which is all an OOXML package needs. */
export function zip(files: [string, string][]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const header = (size: number, write: (v: DataView) => void) => {
    const b = new Uint8Array(size);
    write(new DataView(b.buffer));
    return b;
  };
  for (const [name, content] of files) {
    const n = enc.encode(name);
    const data = enc.encode(content);
    const crc = crc32(data);
    const common = (v: DataView, at: number) => {
      v.setUint16(at, 20, true);
      v.setUint16(at + 2, 0x0800, true);
      v.setUint16(at + 8, 0x21, true); // 1980-01-01
      v.setUint32(at + 10, crc, true);
      v.setUint32(at + 14, data.length, true);
      v.setUint32(at + 18, data.length, true);
      v.setUint16(at + 22, n.length, true);
    };
    const local = header(30, (v) => { v.setUint32(0, 0x04034b50, true); common(v, 4); });
    parts.push(local, n, data);
    central.push(
      header(46, (v) => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, offset, true); }),
      n
    );
    offset += 30 + n.length + data.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const end = header(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, files.length, true);
    v.setUint16(10, files.length, true);
    v.setUint32(12, size, true);
    v.setUint32(16, offset, true);
  });
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  let at = 0;
  for (const b of all) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

export function buildXlsx(sheets: SheetSpec[]): Uint8Array {
  const files: [string, string][] = [];
  const types: string[] = [];
  const type = (part: string, kind: string) => types.push(`<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.${kind}+xml"/>`);
  let tableNo = 0;
  let chartNo = 0;
  let drawingNo = 0;
  const printTitles: string[] = [];

  sheets.forEach((sheet, index) => {
    const n = index + 1;
    const sheetRels: { id: string; type: string; target: string }[] = [];
    const rows = sheet.rows
      .map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => cellXml(cell, colName(c) + (r + 1))).join('')}</row>`)
      .join('');
    let drawing = '';
    if (sheet.charts?.length) {
      drawingNo += 1;
      const drawingRels: { id: string; type: string; target: string }[] = [];
      const anchors = sheet.charts.map((chart, i) => {
        chartNo += 1;
        files.push([`xl/charts/chart${chartNo}.xml`, chartXml(chart)]);
        type(`xl/charts/chart${chartNo}.xml`, 'drawingml.chart');
        drawingRels.push({ id: `rId${i + 1}`, type: 'chart', target: `../charts/chart${chartNo}.xml` });
        return anchorXml(chart, i + 1);
      });
      files.push([`xl/drawings/drawing${drawingNo}.xml`, `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}">${anchors.join('')}</xdr:wsDr>`]);
      files.push([`xl/drawings/_rels/drawing${drawingNo}.xml.rels`, rels(drawingRels)]);
      type(`xl/drawings/drawing${drawingNo}.xml`, 'drawing');
      sheetRels.push({ id: 'rId1', type: 'drawing', target: `../drawings/drawing${drawingNo}.xml` });
      drawing = '<drawing r:id="rId1"/>';
    }
    let tableParts = '';
    const head = sheet.headerRow;
    // An Excel table needs a header row and at least one row under it.
    if (sheet.table && head !== undefined && sheet.rows.length > head + 1) {
      tableNo += 1;
      const names = sheet.rows[head].map((c) => String(typeof c === 'object' && c ? c.v : c));
      const ref = `A${head + 1}:${colName(names.length - 1)}${sheet.rows.length}`;
      files.push([`xl/tables/table${tableNo}.xml`, `${HEAD}<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${tableNo}" name="Table${tableNo}" displayName="Table${tableNo}" ref="${ref}"><autoFilter ref="${ref}"/><tableColumns count="${names.length}">${names.map((c, i) => `<tableColumn id="${i + 1}" name="${esc(c)}"/>`).join('')}</tableColumns><tableStyleInfo name="TableStyleLight1" showRowStripes="1"/></table>`]);
      type(`xl/tables/table${tableNo}.xml`, 'spreadsheetml.table');
      sheetRels.push({ id: 'rId2', type: 'table', target: `../tables/table${tableNo}.xml` });
      tableParts = '<tableParts count="1"><tablePart r:id="rId2"/></tableParts>';
    }
    const pane = head !== undefined
      ? `<pane ySplit="${head + 1}" topLeftCell="A${head + 2}" activePane="bottomLeft" state="frozen"/>`
      : '';
    if (head !== undefined) printTitles.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${index}">${esc(quoteSheet(sheet.name))}!$${head + 1}:$${head + 1}</definedName>`);
    const cols = sheet.widths?.length
      ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      : '';
    files.push([`xl/worksheets/sheet${n}.xml`, `${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${NS_R}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0"${index === 0 ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="13.5"/>${cols}<sheetData>${rows}</sheetData><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>${drawing}${tableParts}</worksheet>`]);
    type(`xl/worksheets/sheet${n}.xml`, 'spreadsheetml.worksheet');
    if (sheetRels.length) files.push([`xl/worksheets/_rels/sheet${n}.xml.rels`, rels(sheetRels)]);
  });

  files.push(['xl/workbook.xml', `${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${NS_R}"><bookViews><workbookView/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${printTitles.length ? `<definedNames>${printTitles.join('')}</definedNames>` : ''}</workbook>`]);
  files.push(['xl/_rels/workbook.xml.rels', rels([
    ...sheets.map((_, i) => ({ id: `rId${i + 1}`, type: 'worksheet', target: `worksheets/sheet${i + 1}.xml` })),
    { id: `rId${sheets.length + 1}`, type: 'styles', target: 'styles.xml' },
  ])]);
  files.push(['xl/styles.xml', STYLES]);
  type('xl/workbook.xml', 'spreadsheetml.sheet.main');
  type('xl/styles.xml', 'spreadsheetml.styles');
  files.push(['_rels/.rels', rels([{ id: 'rId1', type: 'officeDocument', target: 'xl/workbook.xml' }])]);
  files.unshift(['[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.join('')}</Types>`]);
  return zip(files);
}
