import { FIELD_COLUMNS } from '../export/report.schema.ts';
import { createFormatting, generatedText, headerLines, measureKind } from '../export/format.ts';
import type { Formatting } from '../export/format.ts';
import type { ReportCell, ReportColumn, ReportDocument, ReportHeaderLine, ReportSection } from '../export/model.ts';
import type { CompiledQuery } from '../semantic/compile.ts';
import type { Comparison, CompareRow } from './compare.merge.ts';
import type { CompareResponse } from './compare.execute.ts';
import type { CompareColumnSpec, CompareExportRequest, CompareSectionSpec } from './compare.schema.ts';

/** The suffixes of the four columns every measure becomes: side A, side B, the difference and the percent change. */
const SUFFIXES = ['(A)', '(B)', 'Δ', '%'] as const;
/** The text of an empty percent (A is 0). */
const DASH = '–';

/** The columns that show the date of the position of a row on each side: the day, the Monday of the week (a month stays `YYYY-MM`, the date formatter leaves what is not a day as it is). */
const POSITION_DATES: readonly string[] = ['dayA', 'dayB', 'weekA', 'weekB', 'monthA', 'monthB'];

const EMPTY: ReportCell = { text: '', value: null, kind: 'text' };

/** The four cells of a measure: A, B, `b - a` and the percent change (`–` when A is 0). */
function measureCells(formatting: Formatting, measure: string, comparison: Comparison): ReportCell[] {
  const kind = measureKind(measure);
  const number = (value: number): ReportCell => ({ text: formatting.number(kind, value), value, kind });
  return [number(comparison.a), number(comparison.b), number(comparison.diff), comparison.pct === null ? { text: DASH, value: null, kind: 'amount' } : { text: `${formatting.number('amount', comparison.pct)}%`, value: comparison.pct, kind: 'amount' }];
}

/** The cell of a dimension or field column of a row. */
function textCell(formatting: Formatting, column: CompareColumnSpec, row: CompareRow): ReportCell {
  const text = (value: string): ReportCell => ({ text: value, value: null, kind: 'text' });
  const { key } = column;
  if (key === 'day' || key === 'week' || key === 'month') {
    return text(row.others ? formatting.dictionary.others : String(row[`${key}Index`]));
  }
  if (POSITION_DATES.includes(key)) {
    const day = row[key];
    return text(typeof day === 'string' ? formatting.date(day) : '');
  }
  if (Object.hasOwn(FIELD_COLUMNS, key)) {
    return text(typeof row[key] === 'string' ? row[key] : '');
  }
  return text(formatting.dimension(key, row, column.values, row.others, column.none, column.unnamed));
}

/** Builds one section: a column per dimension, four per measure. */
function buildSection(spec: CompareSectionSpec, query: CompiledQuery, response: CompareResponse, formatting: Formatting): ReportSection {
  const result = response.results[spec.query] as NonNullable<CompareResponse['results'][string]>;
  const isMeasure = (column: CompareColumnSpec): boolean => (query.measures as readonly string[]).includes(column.key);
  const columns: ReportColumn[] = spec.columns.flatMap((column): ReportColumn[] => (isMeasure(column) ? SUFFIXES.map((suffix, position) => ({ label: `${column.label} ${suffix}`, kind: position === 3 ? 'amount' : measureKind(column.key) })) : [{ label: column.label, kind: 'text' }]));
  const cells = (row: CompareRow): ReportCell[] => spec.columns.flatMap((column) => (isMeasure(column) ? measureCells(formatting, column.key, row.values[column.key] as Comparison) : [textCell(formatting, column, row)]));
  const firstText = spec.columns.findIndex((column) => !isMeasure(column));
  return {
    title: spec.title,
    columns,
    rows: result.rows.map(cells),
    totals: spec.totals
      ? spec.columns.flatMap((column, position): ReportCell[] => (isMeasure(column) ? measureCells(formatting, column.key, result.totals[column.key] as Comparison) : [position === firstText ? { text: formatting.dictionary.total, value: null, kind: 'text' } : EMPTY]))
      : null,
    note: result.truncated.a || result.truncated.b ? formatting.dictionary.truncatedNote : null,
    chart: null,
  };
}

/**
 * Builds the report a comparison export renders: the header says what each side read (its lines are prefixed `A` and `B`), then one table per section with
 * the dimensions and, for every measure, the columns A, B, difference and percent change. Every value is formatted in the language of the token.
 *
 * @param request The validated export request.
 * @param response The comparison of the queries.
 * @param lang Two-letter language of the token.
 * @param now Current time in milliseconds.
 * @returns The report, ready for a writer.
 */
export function buildCompareReport(request: CompareExportRequest, response: CompareResponse, lang: string, now: () => number): ReportDocument {
  const formatting = createFormatting(lang);
  const queries = new Map(request.queries.map((query) => [query.id, query]));
  const side = (name: 'A' | 'B', lines: readonly ReportHeaderLine[]): ReportHeaderLine[] => lines.map((line) => ({ label: `${name} · ${line.label}`, value: line.value }));
  return {
    lang,
    title: request.report.title,
    header: [...side('A', headerLines(formatting, request.a, response.meta.a)), ...side('B', headerLines(formatting, request.b, response.meta.b))],
    generated: generatedText(formatting, now(), response.meta.a.timezone),
    pageLabel: formatting.dictionary.page,
    sections: request.report.sections.map((section) => buildSection(section, queries.get(section.query) as CompiledQuery, response, formatting)),
  };
}
