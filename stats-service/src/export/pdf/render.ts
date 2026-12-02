import { renderChartSvg } from '../chart/render-svg.ts';
import {
  ExportTooLargeError,
  MAX_EXPORT_BYTES,
  MAX_PDF_PAGES,
  type ReportCell,
  type ReportColumn,
  type ReportDocument,
  type ReportSection,
} from '../model.ts';
import { PDF_FONT_RESOURCE, type PdfFont, pdfString, textWidth } from './fonts.ts';
import { AlphaStates, svgToPdf } from './svg-to-pdf.ts';
import { pdfNumber } from './svg-values.ts';
import { writePdf } from './writer.ts';

const SHORT_SIDE = 595.28;
const LONG_SIDE = 841.89;
const MARGIN = 36;
/** A section with more columns than this puts the whole document in landscape. */
const MAX_PORTRAIT_COLUMNS = 6;
const CHART_HEIGHT = 220;
const TITLE_SIZE = 16;
const SECTION_SIZE = 12;
const INFO_SIZE = 9;
const NOTE_SIZE = 8;
const FOOTER_SIZE = 8;
const FOOTER_BASELINE = 22;
const TABLE_SIZE = 8.5;
const ROW_HEIGHT = 14;
const HEADER_HEIGHT = 16;
const CELL_PADDING = 4;
/** Narrowest a text column is squeezed to before everything shrinks together. */
const MIN_TEXT_COLUMN = 36;

const INK = '0.1 0.12 0.16';
const MUTED = '0.29 0.32 0.38';
const HEADER_FILL = '0.93 0.94 0.96';

/** Options of {@link renderPdf}, for tests and for callers that want other limits. */
export interface RenderPdfOptions {
  /** The creation date of the file (default: now). */
  readonly now?: Date;
  /** Largest file in bytes (default {@link MAX_EXPORT_BYTES}). */
  readonly maxBytes?: number;
  /** Most pages (default {@link MAX_PDF_PAGES}). */
  readonly maxPages?: number;
}

/** The text cut with an ellipsis so that it fits a width. */
function fit(text: string, font: PdfFont, size: number, max: number): string {
  if (textWidth(text, font, size) <= max) {
    return text;
  }
  const budget = max - textWidth('…', font, size);
  let used = 0;
  let kept = '';
  for (const char of text) {
    const width = textWidth(char, font, size);
    if (used + width > budget) {
      break;
    }
    used += width;
    kept += char;
  }
  return `${kept}…`;
}

/** The pages being laid out, with a cursor that moves down the current one. */
class Pages {
  readonly width: number;
  readonly height: number;
  readonly pages: string[][] = [];
  /** Distance from the top edge of the page to the cursor. */
  y = MARGIN;
  readonly #maxPages: number;

  constructor(width: number, height: number, maxPages: number) {
    this.width = width;
    this.height = height;
    this.#maxPages = maxPages;
  }

  get current(): string[] {
    return this.pages[this.pages.length - 1] as string[];
  }

  get contentWidth(): number {
    return this.width - 2 * MARGIN;
  }

  /** Starts a page; more than the limit is an error before anything else is laid out. */
  newPage(): void {
    if (this.pages.length >= this.#maxPages) {
      throw new ExportTooLargeError();
    }
    this.pages.push([]);
    this.y = MARGIN;
  }

  /** Makes room for a block of the height, on a new page when the current one cannot hold it. Returns whether it started one. */
  ensure(height: number): boolean {
    if (this.y + height > this.height - MARGIN) {
      this.newPage();
      return true;
    }
    return false;
  }

  /** Draws a text with its baseline at `baseline` (from the top edge of the page). */
  text(text: string, x: number, baseline: number, font: PdfFont, size: number, color: string = INK): void {
    this.current.push(
      `BT /${PDF_FONT_RESOURCE[font]} ${pdfNumber(size)} Tf ${color} rg 1 0 0 1 ${pdfNumber(x)} ${pdfNumber(this.height - baseline)} Tm ${pdfString(text)} Tj ET`,
    );
  }

  /** Fills a rectangle whose top left corner is `(x, top)`. */
  fill(x: number, top: number, width: number, height: number, color: string): void {
    this.current.push(`${color} rg ${pdfNumber(x)} ${pdfNumber(this.height - top - height)} ${pdfNumber(width)} ${pdfNumber(height)} re f`);
  }

  /** Strokes a horizontal line at `top`. */
  rule(x1: number, x2: number, top: number, color: string, thickness: number): void {
    const y = pdfNumber(this.height - top);
    this.current.push(`${color} RG ${pdfNumber(thickness)} w ${pdfNumber(x1)} ${y} m ${pdfNumber(x2)} ${y} l S`);
  }
}

/** Shares `room` among columns of the given natural widths so that no column gets more than it needs and the rest is shared evenly. */
function shareRoom(naturals: readonly number[], room: number): number[] {
  const widths = naturals.map(() => 0);
  const order = naturals.map((_width, index) => index).sort((a, b) => (naturals[a] as number) - (naturals[b] as number));
  let remaining = room;
  order.forEach((index, position) => {
    const width = Math.min(naturals[index] as number, remaining / (order.length - position));
    widths[index] = width;
    remaining -= width;
  });
  return widths;
}

/** The widths of the columns: proportional to what they hold, numbers kept whole and text squeezed when the page is narrow. */
function columnWidths(section: ReportSection, available: number): number[] {
  const natural = section.columns.map((column, index) => {
    let widest = textWidth(column.label, 'bold', TABLE_SIZE);
    for (const row of section.rows) {
      widest = Math.max(widest, textWidth((row[index] as ReportCell).text, 'regular', TABLE_SIZE));
    }
    if (section.totals !== null) {
      widest = Math.max(widest, textWidth((section.totals[index] as ReportCell).text, 'bold', TABLE_SIZE));
    }
    return widest + 2 * CELL_PADDING;
  });
  const total = natural.reduce((sum, width) => sum + width, 0);
  if (total <= available) {
    return natural.map((width) => (width * available) / total);
  }
  const textIndexes = section.columns.flatMap((column, index) => (column.kind === 'text' ? [index] : []));
  const numeric = total - textIndexes.reduce((sum, index) => sum + (natural[index] as number), 0);
  const room = available - numeric;
  if (textIndexes.length === 0 || room < MIN_TEXT_COLUMN * textIndexes.length) {
    return natural.map((width) => (width * available) / total);
  }
  const shared = shareRoom(
    textIndexes.map((index) => natural[index] as number),
    room,
  );
  const widths = [...natural];
  textIndexes.forEach((index, position) => {
    widths[index] = shared[position] as number;
  });
  return widths;
}

/** Draws the cells of one row at `top`, aligned by the kind of each column. */
function drawCells(
  pages: Pages,
  columns: readonly ReportColumn[],
  widths: readonly number[],
  cells: readonly string[],
  top: number,
  height: number,
  font: PdfFont,
): void {
  let x = MARGIN;
  columns.forEach((column, index) => {
    const width = widths[index] as number;
    const text = fit(cells[index] as string, font, TABLE_SIZE, width - 2 * CELL_PADDING);
    const left = column.kind === 'text' ? x + CELL_PADDING : x + width - CELL_PADDING - textWidth(text, font, TABLE_SIZE);
    pages.text(text, left, top + height / 2 + TABLE_SIZE * 0.35, font, TABLE_SIZE);
    x += width;
  });
}

function drawHeader(pages: Pages, section: ReportSection, widths: readonly number[]): void {
  pages.fill(MARGIN, pages.y, pages.contentWidth, HEADER_HEIGHT, HEADER_FILL);
  drawCells(pages, section.columns, widths, section.columns.map((column) => column.label), pages.y, HEADER_HEIGHT, 'bold');
  pages.y += HEADER_HEIGHT;
}

function drawRow(pages: Pages, section: ReportSection, widths: readonly number[], cells: readonly ReportCell[], bold: boolean): void {
  drawCells(pages, section.columns, widths, cells.map((cell) => cell.text), pages.y, ROW_HEIGHT, bold ? 'bold' : 'regular');
  pages.y += ROW_HEIGHT;
  pages.rule(MARGIN, MARGIN + pages.contentWidth, pages.y, bold ? '0.35 0.38 0.44' : '0.85 0.87 0.9', bold ? 0.8 : 0.4);
}

function drawSection(pages: Pages, section: ReportSection, alphas: AlphaStates): void {
  const titleHeight = SECTION_SIZE * 1.5;
  pages.ensure(titleHeight + (section.chart === null ? HEADER_HEIGHT + ROW_HEIGHT : CHART_HEIGHT + 8));
  pages.text(fit(section.title, 'bold', SECTION_SIZE, pages.contentWidth), MARGIN, pages.y + SECTION_SIZE, 'bold', SECTION_SIZE);
  pages.y += titleHeight;
  if (section.chart !== null) {
    const svg = renderChartSvg(section.chart, pages.contentWidth, CHART_HEIGHT);
    const { content } = svgToPdf(
      svg,
      { x: MARGIN, y: pages.height - pages.y - CHART_HEIGHT, width: pages.contentWidth, height: CHART_HEIGHT },
      alphas,
    );
    pages.current.push(content);
    pages.y += CHART_HEIGHT + 8;
  }
  const widths = columnWidths(section, pages.contentWidth);
  pages.ensure(HEADER_HEIGHT + ROW_HEIGHT);
  drawHeader(pages, section, widths);
  const body = section.totals === null ? section.rows : [...section.rows, section.totals];
  body.forEach((cells, index) => {
    const isTotals = section.totals !== null && index === section.rows.length;
    if (pages.ensure(ROW_HEIGHT)) {
      drawHeader(pages, section, widths);
    }
    drawRow(pages, section, widths, cells, isTotals);
  });
  if (section.note !== null) {
    pages.ensure(NOTE_SIZE * 1.8);
    pages.y += 3;
    pages.text(fit(section.note, 'regular', NOTE_SIZE, pages.contentWidth), MARGIN, pages.y + NOTE_SIZE, 'regular', NOTE_SIZE, MUTED);
    pages.y += NOTE_SIZE * 1.5;
  }
  pages.y += 16;
}

/**
 * Renders a report as a PDF: A4 (landscape when a section has more than six columns), margins of 36 pt, the title and the lines of
 * the header on the first page, then every section with its title, its chart drawn as vectors (the same ECharts options as the
 * backoffice, see {@link renderChartSvg}) and its table, whose header row repeats on every page; a page label in the footer.
 * Text is Helvetica and Helvetica-Bold in WinAnsiEncoding, so a character outside it appears as `?`.
 *
 * @param doc The report.
 * @param options Creation date and limits (for tests).
 * @returns The bytes of the file.
 * @throws ExportTooLargeError When the document would pass the page or the size limit.
 */
export function renderPdf(doc: ReportDocument, options: RenderPdfOptions = {}): Buffer {
  const landscape = doc.sections.some((section) => section.columns.length > MAX_PORTRAIT_COLUMNS);
  const pages = new Pages(landscape ? LONG_SIDE : SHORT_SIDE, landscape ? SHORT_SIDE : LONG_SIDE, options.maxPages ?? MAX_PDF_PAGES);
  const alphas = new AlphaStates();
  pages.newPage();
  pages.text(fit(doc.title, 'bold', TITLE_SIZE, pages.contentWidth), MARGIN, pages.y + TITLE_SIZE, 'bold', TITLE_SIZE);
  pages.y += TITLE_SIZE * 1.5;
  for (const line of [...doc.header.map((entry) => `${entry.label}: ${entry.value}`), doc.generated]) {
    pages.text(fit(line, 'regular', INFO_SIZE, pages.contentWidth), MARGIN, pages.y + INFO_SIZE, 'regular', INFO_SIZE, MUTED);
    pages.y += INFO_SIZE * 1.4;
  }
  pages.y += 12;
  for (const section of doc.sections) {
    drawSection(pages, section, alphas);
  }
  const total = pages.pages.length;
  pages.pages.forEach((page, index) => {
    const label = doc.pageLabel(index + 1, total);
    const size = FOOTER_SIZE;
    const x = pages.width - MARGIN - textWidth(label, 'regular', size);
    page.push(
      `BT /${PDF_FONT_RESOURCE.regular} ${size} Tf ${MUTED} rg 1 0 0 1 ${pdfNumber(x)} ${pdfNumber(FOOTER_BASELINE)} Tm ${pdfString(label)} Tj ET`,
    );
  });
  const file = writePdf({
    title: doc.title,
    creationDate: options.now ?? new Date(),
    width: pages.width,
    height: pages.height,
    pages: pages.pages.map((page) => ({ content: page.join('\n') })),
    alphaStates: alphas.entries,
  });
  if (file.length > (options.maxBytes ?? MAX_EXPORT_BYTES)) {
    throw new ExportTooLargeError();
  }
  return file;
}
