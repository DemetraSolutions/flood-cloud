import { BOM, EOL, SEPARATOR, numberField, textField } from '../export/csv.ts';
import { createFormatting, generatedText, headerLines, measureKind } from '../export/format.ts';
import type { Formatting } from '../export/format.ts';
import type { ReportCell, ReportDocument, ReportSection } from '../export/model.ts';
import { STYLE, cellXml, numberStyle, sheetNames, workbookParts, XML_DECLARATION, MAIN_NAMESPACE } from '../export/xlsx/writer.ts';
import { ExportTooLargeError } from '../export/model.ts';
import { ZipStreamWriter } from '../export/xlsx/zip.ts';
import type { SheetCell } from '../export/xlsx/writer.ts';
import { OTHERS_KEY } from './blocks.ts';
import type { AdvancedAnswer, DayBlock, PlaceBlock, ReportItem, ReportRow } from './blocks.ts';
import { labelsOf } from './labels.ts';
import type { ReportLabels } from './labels.ts';
import type { PreparedAdvanced } from './execute.ts';

/** One value of the report in long format: where it is (company, place, day), what it is and its number. */
interface LongRow {
  readonly company: string;
  readonly place: string;
  readonly day: string;
  readonly voce: string;
  readonly measure: string;
  readonly value: number;
  readonly rate: number | null;
}

/** The name of a row of an item, as a file shows it: never a raw id (a name from the database, a name of the closed lists, else "unknown"). */
function rowName(item: ReportItem, row: ReportRow, labels: ReportLabels, formatting: Formatting): string | null {
  if (item.id === 'categories' || item.id === 'products') {
    if (row.key === OTHERS_KEY) {
      return formatting.dictionary.others;
    }
    const product = item.id === 'products' ? [row.code, row.name].filter((part): part is string => typeof part === 'string' && part !== '').join(' - ') : '';
    return row.label ?? (product === '' ? labels.unknown : product);
  }
  if (item.id === 'vat') {
    return `${formatting.number('quantity', Number(row.key))}%`;
  }
  if (SCALAR_ITEMS.has(item.id)) {
    return null;
  }
  const known = labels.values[item.id];
  if (row.key === null) {
    return formatting.dictionary.none;
  }
  return row.label ?? known?.[row.key] ?? (known === undefined || row.hidden === true ? labels.unknown : row.key);
}

/** The items of one row of values. */
const SCALAR_ITEMS: ReadonlySet<string> = new Set(['sales', 'settlement', 'covers', 'tips', 'discounts', 'refunds', 'canceled', 'taxTotals', 'taxReconciliation', 'creditNotes', 'deferredInvoices', 'logs']);

/** The values of the items of a block, one long row for each measure of each row. */
function itemRows(items: readonly ReportItem[], where: Pick<LongRow, 'company' | 'place' | 'day'>, labels: ReportLabels, formatting: Formatting): LongRow[] {
  return items.flatMap((item) =>
    item.rows.flatMap((row) => {
      const name = rowName(item, row, labels, formatting);
      return item.columns.map((measure) => ({
        ...where,
        voce: [item.id === 'categories' ? labels.categories : item.id === 'products' ? labels.products : (labels.items[item.id] as string), name, labels.measures[measure] as string].filter((part) => part !== null).join(' › '),
        measure,
        value: row.values[measure] as number,
        rate: item.id === 'vat' ? Number(row.key) : null,
      }));
    }),
  );
}

/** What a block of a place shows in a file: its items, then its categories and products. */
function placeItems(place: PlaceBlock): ReportItem[] {
  return [...place.block.items, ...(place.categories === undefined ? [] : [place.categories]), ...(place.products === undefined ? [] : [place.products])];
}

const text = (value: string): ReportCell => ({ text: value, value: null, kind: 'text' });

/** A numeric cell. */
function numeric(formatting: Formatting, kind: 'amount' | 'count' | 'quantity', value: number | null): ReportCell {
  return { text: value === null ? '' : formatting.number(kind, value), value, kind };
}

/** The notes of a file: the period that goes beyond the logs and the documents a filter leaves out. */
function notesOf(answer: AdvancedAnswer, labels: ReportLabels): string | null {
  const lines = [...(answer.logs.beyondRetention ? [labels.logsNotice] : []), ...(answer.omitted.length > 0 ? [labels.omittedNotice] : [])];
  return lines.length === 0 ? null : lines.join(' ');
}


/** Where a block is: the texts of the first three columns. */
type Where = Pick<LongRow, 'company' | 'place' | 'day'>;

/** Rows of a worksheet Excel opens (1 048 576), less the one the closing of the file may still add. */
export const MAX_SHEET_ROWS = 1_048_575;

/** Characters of text a writer gathers before it gives them to the sink (the sink gets pieces of about this size). */
const FLUSH_CHARS = 64 * 1024;

/** The text a refusal of a file that is too large says (the route answers `503 STATS_TOO_HEAVY` with it). */
export const TOO_LARGE_MESSAGE = 'The export is too large: choose the CSV format or a shorter period';

/** Widths of the columns of the sheet, in characters (company, place, day, item, value, rate): fixed, because the sheet is written before its rows are known. */
const SHEET_WIDTHS: readonly number[] = [24, 28, 12, 64, 16, 10];

/**
 * Writes the CSV and XLSX files of the advanced report in LONG format (company, place, day, item, value, tax rate) as a stream of pieces: nothing is kept after it is given to the
 * sink, so the size of the file is bounded by the sink (the cap of the file), never by memory. The order is fixed: the lines above the table ({@link LongWriter.start}), the grand
 * total, the companies and the places ({@link LongWriter.addAnswer}), the rows of the days place by place as they are read ({@link LongWriter.addDays}), the note ({@link LongWriter.finish}).
 * For XLSX the one worksheet goes through deflate as it is written (zip entry with a data descriptor), so it is never held either.
 */
export class LongWriter {
  readonly #format: 'csv' | 'xlsx';
  readonly #formatting: Formatting;
  readonly #labels: ReportLabels;
  readonly #query: PreparedAdvanced['query'];
  readonly #now: () => number;
  readonly #sink: (chunk: Buffer) => Promise<void> | void;
  readonly #maxSheetRows: number;
  readonly #zip: ZipStreamWriter;
  /** The text waiting to be given to the sink (CSV) or to the compressor (XLSX). */
  #text: string[] = [];
  #chars = 0;
  #row = 0;
  #push: ((data: Buffer) => Promise<void>) | null = null;
  #end: (() => void) | null = null;
  #entry: Promise<void> = Promise.resolve();

  /**
   * @param format `csv` or `xlsx`.
   * @param lang Two-letter language of the token.
   * @param prepared The prepared report (its query writes the header).
   * @param now Current time in milliseconds.
   * @param sink Receives the bytes of the file in order and is awaited (a slow client slows the writing down); it may throw {@link ExportTooLargeError} when the file is too large.
   * @param maxSheetRows Most rows of the worksheet of an XLSX ({@link MAX_SHEET_ROWS} by default).
   */
  constructor(format: 'csv' | 'xlsx', lang: string, prepared: Pick<PreparedAdvanced, 'query'>, now: () => number, sink: (chunk: Buffer) => Promise<void> | void, maxSheetRows: number = MAX_SHEET_ROWS) {
    this.#format = format;
    this.#formatting = createFormatting(lang);
    this.#labels = labelsOf(lang);
    this.#query = prepared.query;
    this.#now = now;
    this.#sink = sink;
    this.#maxSheetRows = maxSheetRows;
    this.#zip = new ZipStreamWriter(sink);
  }

  /** Gives what is waiting to the sink (CSV) or to the compressor (XLSX). */
  async #flush(): Promise<void> {
    if (this.#chars > 0) {
      const piece = this.#text.join(this.#format === 'csv' ? EOL : '');
      const text = this.#format === 'csv' ? `${piece}${EOL}` : piece;
      this.#text = [];
      this.#chars = 0;
      if (this.#format === 'csv') {
        await this.#sink(Buffer.from(text, 'utf8'));
      } else {
        await (this.#push as (data: Buffer) => Promise<void>)(Buffer.from(text, 'utf8'));
      }
    }
  }

  async #line(text: string): Promise<void> {
    this.#text.push(text);
    this.#chars += text.length;
    if (this.#chars >= FLUSH_CHARS) {
      await this.#flush();
    }
  }

  /** A row of the worksheet. */
  async #sheetRow(cells: ReadonlyArray<SheetCell | null>): Promise<void> {
    if (this.#row >= this.#maxSheetRows) {
      // a worksheet holds at most 1 048 576 rows: the file would not open (CSV has no such limit)
      throw new ExportTooLargeError();
    }
    this.#row += 1;
    const number = this.#row;
    await this.#line(`<row r="${String(number)}">${cells.map((cell, column) => cellXml(number, column, cell)).join('')}</row>`);
  }

  /**
   * Writes the lines above the table: the title, the header lines of the report, when it was generated, the table title and the column headers.
   *
   * @param meta The meta of the answer (period, places, filters, time zone).
   */
  async start(meta: AdvancedAnswer['meta']): Promise<void> {
    const { title, header, generated } = { title: this.#labels.title, header: headerLines(this.#formatting, this.#query, meta), generated: generatedText(this.#formatting, this.#now(), meta.timezone) };
    const labels = this.#labels;
    const columns = [labels.company, labels.place, labels.day, labels.item, labels.value, labels.rate];
    if (this.#format === 'csv') {
      await this.#sink(Buffer.from(BOM, 'utf8'));
      await this.#line(textField(title));
      for (const entry of header) {
        await this.#line(`${textField(entry.label)}${SEPARATOR}${textField(entry.value)}`);
      }
      await this.#line(textField(generated));
      await this.#line('');
      await this.#line(textField(labels.title));
      await this.#line(columns.map(textField).join(SEPARATOR));
      return;
    }
    const names = sheetNames([labels.title]);
    for (const entry of workbookParts(names)) {
      await this.#zip.addEntry(entry);
    }
    // the worksheet is one entry that stays open until `finish`: the rows are pushed through deflate as they come
    const ready = new Promise<void>((resolve) => {
      this.#entry = this.#zip.addStreamed('xl/worksheets/sheet1.xml', (push) => {
        this.#push = push;
        resolve();
        return new Promise<void>((done) => {
          this.#end = done;
        });
      });
    });
    await ready;
    const cols = SHEET_WIDTHS.map((width, position) => `<col min="${String(position + 1)}" max="${String(position + 1)}" width="${String(width)}" customWidth="1"/>`).join('');
    await this.#line(`${XML_DECLARATION}<worksheet xmlns="${MAIN_NAMESPACE}"><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>`);
    const bold = (content: string): SheetCell => ({ text: content, style: STYLE.bold });
    const plain = (content: string): SheetCell => ({ text: content, style: STYLE.text });
    await this.#sheetRow([bold(title)]);
    for (const entry of header) {
      await this.#sheetRow([plain(entry.label), plain(entry.value)]);
    }
    await this.#sheetRow([plain(generated)]);
    this.#row += 1;
    await this.#line(`<row r="${String(this.#row)}"/>`);
    await this.#sheetRow(columns.map(bold));
  }

  /** Writes the rows of the items of a block. */
  async #rows(where: Where, items: readonly ReportItem[]): Promise<void> {
    const { decimalSeparator } = this.#formatting;
    const text = (content: string): SheetCell | null => (content === '' ? null : { text: content, style: STYLE.text });
    for (const row of itemRows(items, where, this.#labels, this.#formatting)) {
      const kind = measureKind(row.measure);
      if (this.#format === 'csv') {
        await this.#line([textField(row.company), textField(row.place), textField(row.day), textField(row.voce), numberField(kind, row.value, decimalSeparator), row.rate === null ? '' : numberField('quantity', row.rate, decimalSeparator)].join(SEPARATOR));
      } else {
        await this.#sheetRow([text(row.company), text(row.place), text(row.day), text(row.voce), { value: row.value, style: numberStyle(kind, false) }, row.rate === null ? null : { value: row.rate, style: numberStyle('quantity', false) }]);
      }
    }
  }

  /**
   * Writes the grand total, the companies and the places of the answer.
   *
   * @param answer The answer of the report (its days, when it has any, are not written here).
   */
  async addAnswer(answer: AdvancedAnswer): Promise<void> {
    const { blocks } = answer;
    const total = this.#formatting.dictionary.total;
    const companyNames = new Map(blocks.companies.map((company) => [company.id, company.label ?? this.#labels.unknown]));
    await this.#rows({ company: total, place: '', day: '' }, blocks.grand.items);
    for (const company of blocks.companies) {
      await this.#rows({ company: company.label ?? this.#labels.unknown, place: total, day: '' }, company.block.items);
    }
    for (const place of blocks.places) {
      await this.#rows({ company: companyNames.get(place.companyId) as string, place: place.name ?? this.#labels.unknown, day: '' }, placeItems(place));
    }
  }

  /**
   * Writes the rows of the days of a place.
   *
   * @param company The name of the company of the place.
   * @param place The name of the place.
   * @param blocks The day blocks of the place.
   */
  async addDays(company: string, place: string, blocks: readonly DayBlock[]): Promise<void> {
    for (const { day, block } of blocks) {
      await this.#rows({ company, place, day: this.#formatting.date(day) }, block.items);
    }
  }

  /**
   * Writes the note under the table and closes the file.
   *
   * @param answer The answer of the report (what the period or the filters leave out is the note).
   */
  async finish(answer: AdvancedAnswer): Promise<void> {
    const note = notesOf(answer, this.#labels);
    if (this.#format === 'csv') {
      if (note !== null) {
        await this.#line(textField(note));
      }
      await this.#flush();
      return;
    }
    if (note !== null) {
      await this.#sheetRow([{ text: note, style: STYLE.text }]);
    }
    await this.#line('</sheetData></worksheet>');
    await this.#flush();
    (this.#end as () => void)();
    await this.#entry;
    await this.#zip.finish();
  }

  /** Stops an XLSX that cannot be finished (a failure): closes the open entry so nothing is left waiting. */
  async abort(): Promise<void> {
    this.#end?.();
    await this.#entry.catch(() => undefined);
  }
}

/**
 * The PDF of the advanced report: one section per subject (the grand total, every company, every place with its categories and products; the days are in the CSV and XLSX files only), each a table of item and value.
 *
 * @param prepared The prepared report (its query writes the header).
 * @param answer The answer of the report.
 * @param lang Two-letter language of the token.
 * @param now Current time in milliseconds.
 * @returns The report, ready for the PDF writer.
 */
export function buildAdvancedDocument(prepared: Pick<PreparedAdvanced, 'query'>, answer: AdvancedAnswer, lang: string, now: () => number): ReportDocument {
  const formatting = createFormatting(lang);
  const labels = labelsOf(lang);
  const { blocks } = answer;
  const section = (title: string, items: readonly ReportItem[], first: boolean): ReportSection => {
    const rows = itemRows(items, { company: '', place: '', day: '' }, labels, formatting);
    return {
      title,
      columns: [{ label: labels.item, kind: 'text' }, { label: labels.value, kind: 'amount' }, { label: labels.rate, kind: 'quantity' }],
      rows: rows.map((row) => [text(row.voce), numeric(formatting, measureKind(row.measure), row.value), numeric(formatting, 'quantity', row.rate)]),
      totals: null,
      note: first ? notesOf(answer, labels) : null,
      chart: null,
    };
  };
  return {
    lang,
    title: labels.title,
    header: headerLines(formatting, prepared.query, answer.meta),
    generated: generatedText(formatting, now(), answer.meta.timezone),
    pageLabel: formatting.dictionary.page,
    sections: [
      section(formatting.dictionary.total, blocks.grand.items, true),
      ...blocks.companies.map((company) => section(company.label ?? labels.unknown, company.block.items, false)),
      ...blocks.places.map((place) => section(place.name ?? labels.unknown, placeItems(place), false)),
    ],
  };
}
