import { HttpError } from '../http/errors.ts';
import { OTHERS } from '../semantic/compile.ts';
import type { CompiledQuery } from '../semantic/compile.ts';
import type { QueryResponse, QueryResult } from '../semantic/execute.ts';
import { createFormatting, generatedText, headerLines, measureKind } from './format.ts';
import type { Formatting } from './format.ts';
import type { ReportCell, ReportChart, ReportChartSeries, ReportColumn, ReportDocument, ReportSection } from './model.ts';
import { ZERO, compare, divide, fromValue, roundHalfAwayFromZero, toNumber } from '../semantic/decimal.ts';
import { FIELD_COLUMNS } from './report.schema.ts';
import type { ChartSpec, ColumnSpec, ExportRequest, SectionSpec } from './report.schema.ts';

type Row = Readonly<Record<string, unknown>>;

/** A row of the result with the cells written for it. */
interface BuiltRow {
  readonly source: Row;
  readonly cells: readonly ReportCell[];
  readonly isOthers: boolean;
}

/** The number of a measure in a row, `null` when it is not a finite number. */
function numberOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** A numeric cell. */
function numericCell(formatting: Formatting, key: string, value: unknown): ReportCell {
  const kind = measureKind(key);
  const number = numberOf(value);
  return { text: number === null ? '' : formatting.number(kind, number), value: number, kind };
}

/** The text of an empty cell of a measure or a ratio. */
const DASH = '–';

/** The value of a ratio: `numerator / denominator` on exact decimals, rounded half away from zero to 2 decimals (x100 for a percent); `null` when the denominator is 0 or a value is missing. */
function ratioOf(values: Row, column: ColumnSpec): number | null {
  const { numerator, denominator } = column.ratio as { numerator: string; denominator: string };
  const top = numberOf(values[numerator]);
  const bottom = numberOf(values[denominator]);
  if (top === null || bottom === null || compare(fromValue(bottom), ZERO) === 0) {
    return null;
  }
  // a percent divides by the hundredth of the denominator (exact in decimals), so nothing is multiplied as a float
  const divisor = column.percent === true ? divide(fromValue(bottom), fromValue(100)) : fromValue(bottom);
  return toNumber(roundHalfAwayFromZero(divide(fromValue(top), divisor), 2));
}

/**
 * The cell of a column of numbers (a measure or a ratio) from the values of a row or of the totals.
 * `emptyWhen`: the cell is empty ("–") when that measure is 0. `partialWhen`: the text gets the suffix "partial" when `base` is below `whole` by more than half a cent.
 */
function numberCell(formatting: Formatting, column: ColumnSpec, values: Row): ReportCell {
  if (column.ratio !== undefined) {
    const value = ratioOf(values, column);
    return { text: value === null ? '' : formatting.number('amount', value), value, kind: 'amount' };
  }
  if (column.emptyWhen !== undefined && values[column.emptyWhen] === 0) {
    return { text: DASH, value: null, kind: measureKind(column.key) };
  }
  const cell = numericCell(formatting, column.key, values[column.key]);
  const { partialWhen } = column;
  const base = partialWhen === undefined ? null : numberOf(values[partialWhen.base]);
  const whole = partialWhen === undefined ? null : numberOf(values[partialWhen.whole]);
  return cell.value !== null && base !== null && whole !== null && base < whole - 0.005 ? { ...cell, text: `${cell.text} (${formatting.dictionary.partial})` } : cell;
}

/** The categories and the series of a chart with one dimension: one category per row, one series per measure. */
function lineData(rows: readonly BuiltRow[], spec: ChartSpec, dimensionAt: number, columnAt: ReadonlyMap<string, number>, labels: ReadonlyMap<string, string>): { categories: string[]; series: ReportChartSeries[] } {
  return {
    categories: rows.map((row) => (row.cells[dimensionAt] as ReportCell).text),
    series: spec.measures.map((measure) => ({
      name: labels.get(measure) as string,
      values: rows.map((row) => (row.cells[columnAt.get(measure) as number] as ReportCell).value),
    })),
  };
}

/**
 * The data of a heat map: the categories are the distinct values of the first dimension in row order, there is one series per distinct
 * value of the second dimension, and a pair that has no row is `null`.
 */
function heatmapData(rows: readonly BuiltRow[], measure: string, query: CompiledQuery, columnAt: ReadonlyMap<string, number>): { categories: string[]; series: ReportChartSeries[] } {
  const [first, second] = query.dimensions as [string, string];
  const x = new Map<string, { label: string; position: number }>();
  const y = new Map<string, { label: string; cells: Map<number, number | null> }>();
  for (const row of rows) {
    const xKey = String(row.source[first]);
    const yKey = String(row.source[second]);
    const column = x.get(xKey) ?? { label: (row.cells[columnAt.get(first) as number] as ReportCell).text, position: x.size };
    x.set(xKey, column);
    const line = y.get(yKey) ?? { label: (row.cells[columnAt.get(second) as number] as ReportCell).text, cells: new Map() };
    y.set(yKey, line);
    line.cells.set(column.position, (row.cells[columnAt.get(measure) as number] as ReportCell).value);
  }
  return {
    categories: [...x.values()].map((entry) => entry.label),
    series: [...y.values()].map((line) => ({ name: line.label, values: [...x.values()].map((entry) => line.cells.get(entry.position) ?? null) })),
  };
}

/** Most slices of a pie: the smallest ones beyond it are summed into one "Others" slice. */
export const MAX_PIE_SLICES = 30;
/** Most categories of a line chart. */
export const MAX_LINE_CATEGORIES = 400;
/** Most categories of a bar chart (vertical or horizontal). */
export const MAX_BAR_CATEGORIES = 200;
/** Most cells of a heat map (categories times series). */
export const MAX_HEATMAP_CELLS = 2000;

/** The slices of a pie, the smallest ones summed into one "Others" slice when there are more than {@link MAX_PIE_SLICES}. */
function capPie(data: { categories: string[]; series: ReportChartSeries[] }, others: string): { categories: string[]; series: ReportChartSeries[] } {
  const [series] = data.series as [ReportChartSeries];
  if (data.categories.length <= MAX_PIE_SLICES) {
    return data;
  }
  const slices = data.categories.map((label, position) => ({ label, value: series.values[position] as number | null }));
  slices.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const kept = slices.slice(0, MAX_PIE_SLICES - 1);
  const rest = slices.slice(MAX_PIE_SLICES - 1).reduce((sum, slice) => sum + (slice.value ?? 0), 0);
  return { categories: [...kept.map((slice) => slice.label), others], series: [{ name: series.name, values: [...kept.map((slice) => slice.value), rest] }] };
}

/** Refuses a chart that has more categories (or cells) than it can legibly draw. */
function assertDrawable(spec: ChartSpec, data: { categories: string[]; series: ReportChartSeries[] }, path: string): void {
  const limits = { line: MAX_LINE_CATEGORIES, bar: MAX_BAR_CATEGORIES, 'bar-horizontal': MAX_BAR_CATEGORIES };
  const tooMany = spec.kind === 'heatmap' ? data.categories.length * data.series.length > MAX_HEATMAP_CELLS : spec.kind !== 'pie' && data.categories.length > limits[spec.kind];
  if (tooMany) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', [{ field: path, issue: 'tooManyCategories' }]);
  }
}

/** Builds the chart of a section from its rows. */
function buildChart(spec: ChartSpec, query: CompiledQuery, rows: readonly BuiltRow[], columns: readonly ColumnSpec[], formatting: Formatting, path: string): ReportChart {
  const columnAt = new Map(columns.map((column, position) => [column.key, position]));
  const labels = new Map(columns.map((column) => [column.key, column.label]));
  // The `Others` row is a sum of rows beyond the limit: it is a slice or a bar, but not a point of a line or a cell of a heat map.
  const kept = spec.kind === 'line' || spec.kind === 'heatmap' ? rows.filter((row) => !row.isOthers) : rows;
  const data =
    spec.kind === 'heatmap'
      ? heatmapData(kept, spec.measures[0] as string, query, columnAt)
      : lineData(kept, spec, columnAt.get(query.dimensions[0] as string) as number, columnAt, labels);
  assertDrawable(spec, data, path);
  const capped = spec.kind === 'pie' ? capPie(data, formatting.dictionary.others) : data;
  const kind = measureKind(spec.measures[0] as string);
  return { kind: spec.kind, categories: capped.categories, series: capped.series, stacked: spec.stacked, valueKind: kind, format: (value) => formatting.number(kind, value) };
}

/** Builds one section. */
function buildSection(spec: SectionSpec, position: number, query: CompiledQuery, result: QueryResult, formatting: Formatting): ReportSection {
  const { dictionary } = formatting;
  const isDimension = (key: string): boolean => query.dimensions.includes(key as never);
  const isText = (column: ColumnSpec): boolean => isDimension(column.key) || Object.hasOwn(FIELD_COLUMNS, column.key);
  const columns: ReportColumn[] = spec.columns.map((column) => ({ label: column.label, kind: isText(column) ? 'text' : column.ratio === undefined ? measureKind(column.key) : 'amount' }));
  const firstDimension = query.dimensions[0];
  const rows: BuiltRow[] = result.rows.map((source) => {
    const isOthers = firstDimension !== undefined && source[firstDimension] === OTHERS;
    const cells = spec.columns.map((column): ReportCell => {
      if (isDimension(column.key)) {
        const shown = formatting.dimension(column.key, source, column.values, isOthers, column.none, column.unnamed);
        // the categories are a tree: a child is written two spaces further in for each level
        const level = column.key === 'category' && !isOthers ? numberOf(source['categoryLevel']) : null;
        return { text: level === null || level < 1 ? shown : `${'  '.repeat(level)}${shown}`, value: null, kind: 'text' };
      }
      if (Object.hasOwn(FIELD_COLUMNS, column.key)) {
        const field = source[column.key];
        return { text: typeof field === 'string' ? field : '', value: null, kind: 'text' };
      }
      return numberCell(formatting, column, source);
    });
    return { source, cells, isOthers };
  });
  const firstText = columns.findIndex((column) => column.kind === 'text');
  const totals: readonly ReportCell[] | null = spec.totals
    ? spec.columns.map((column, position): ReportCell => {
        if (columns[position]?.kind === 'text') {
          return { text: position === firstText ? dictionary.total : '', value: null, kind: 'text' };
        }
        return numberCell(formatting, column, result.totals);
      })
    : null;
  return {
    title: spec.title,
    columns,
    rows: rows.map((row) => row.cells),
    totals,
    note: result.truncated ? dictionary.truncatedNote : null,
    chart: spec.chart === undefined ? null : buildChart(spec.chart, query, rows, spec.columns, formatting, `report.sections.${String(position)}.chart`),
  };
}

/**
 * Builds the report an export renders from the validated request and the answer of the query: every value is formatted in the language
 * of the token, the totals row and the chart data are made from the rows, and the header says what was read.
 *
 * @param request The validated export request.
 * @param response The answer of the queries of `request.query`.
 * @param lang Two-letter language of the token.
 * @param now Current time in milliseconds.
 * @returns The report, ready for a writer.
 */
export function buildReport(request: ExportRequest, response: QueryResponse, lang: string, now: () => number): ReportDocument {
  const formatting = createFormatting(lang);
  const queries = new Map(request.query.queries.map((query) => [query.id, query]));
  return {
    lang,
    title: request.report.title,
    header: headerLines(formatting, request.query, response.meta),
    generated: generatedText(formatting, now(), response.meta.timezone),
    pageLabel: formatting.dictionary.page,
    sections: request.report.sections.map((section, position) => buildSection(section, position, queries.get(section.query) as CompiledQuery, response.results[section.query] as QueryResult, formatting)),
  };
}
