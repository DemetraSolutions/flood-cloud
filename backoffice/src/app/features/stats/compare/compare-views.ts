import { ChartSeries } from '../../../shared/ui/chart/chart.types';
import { HIDDEN_OPERATORS } from '../stats-format';
import {
  StatsDimension,
  StatsFilterBody,
  StatsMeasure,
  StatsQuery,
  StatsReport,
  StatsRow,
} from '../stats.types';

/** One measure on the two sides: A, B, `B − A` and the change in percent (`null` when A is 0). */
export interface Comparison {
  readonly a: number;
  readonly b: number;
  readonly diff: number;
  readonly pct: number | null;
}

/** A row of the comparison of one query: the values of its dimensions, the measures on both sides and where the key was found. */
export interface CompareRow {
  readonly [field: string]: unknown;
  readonly values: Readonly<Record<string, Comparison>>;
  readonly presence: 'both' | 'a' | 'b';
  readonly others: boolean;
}

/** The comparison of one query. */
export interface CompareResult {
  readonly rows: readonly CompareRow[];
  readonly totals: Readonly<Record<string, Comparison>>;
  readonly truncated: { readonly a: boolean; readonly b: boolean };
}

/** The `data` of the answer of `POST …/stats/compare`. */
export interface CompareAnswer {
  readonly meta: {
    readonly a: { readonly period: { readonly from: string; readonly to: string } };
    readonly b: { readonly period: { readonly from: string; readonly to: string } };
  };
  readonly results: Readonly<Record<string, CompareResult>>;
}

/** The body of the comparison: the perimeter of each side and the queries both are read with. */
export interface CompareBody {
  readonly a: StatsFilterBody;
  readonly b: StatsFilterBody;
  readonly queries: readonly StatsQuery[];
}

/** Rows a ranking reads from the server on each side (the top ten is cut by the page, so a key in one side's top is never missing from the other). */
export const RANK_LIMIT = 1000;

/** The rows of a ranking shown on the page. */
export const TOP = 10;

/** Most rows of a table by company, store or operator. */
export const BREAKDOWN_LIMIT = 200;

/** A ranking: the page cuts its top ten, the file has the same rows. */
export interface RankingSpec {
  readonly id: 'products' | 'categories' | 'departments';
  readonly dimension: StatsDimension;
}

/** The rankings of the page, in order. */
export const RANKINGS: readonly RankingSpec[] = [
  { id: 'products', dimension: 'product' },
  { id: 'categories', dimension: 'category' },
  { id: 'departments', dimension: 'department' },
];

/** A table by company, store or operator. */
export interface BreakdownSpec {
  readonly id: 'companies' | 'places' | 'operators';
  readonly dimension: StatsDimension;
}

/** The breakdowns of the page, in order. */
export const BREAKDOWN_TABLES: readonly BreakdownSpec[] = [
  { id: 'companies', dimension: 'company' },
  { id: 'places', dimension: 'place' },
  { id: 'operators', dimension: 'operator' },
];

/** The measures of the total, in order. */
export const TOTAL_MEASURES: readonly StatsMeasure[] = [
  'revenue',
  'salesCount',
  'averageTicket',
  'covers',
  'refundAmount',
  'discount',
];

/** The questions both sides are read with. */
export const COMPARE_QUERIES: readonly StatsQuery[] = [
  { id: 'total', measures: TOTAL_MEASURES },
  { id: 'byDay', measures: ['revenue'], dimensions: ['day'], limit: 400 },
  ...RANKINGS.map((ranking): StatsQuery => ({
    id: ranking.id,
    measures: ['lineRevenue'],
    dimensions: [ranking.dimension],
    limit: RANK_LIMIT,
    sort: { measure: 'lineRevenue', direction: 'desc' },
  })),
  ...BREAKDOWN_TABLES.map((table): StatsQuery => ({
    id: table.id,
    measures: ['revenue'],
    dimensions: [table.dimension],
    limit: BREAKDOWN_LIMIT,
    sort: { measure: 'revenue', direction: 'desc' },
  })),
];

/** The row of a result as the texts of the statistics read it: its dimensions and their labels. */
export function statsRowOf(row: CompareRow): StatsRow {
  return Object.fromEntries(
    Object.entries(row).filter(
      (entry): entry is [string, string | number | boolean | null] =>
        entry[1] === null ||
        typeof entry[1] === 'string' ||
        typeof entry[1] === 'number' ||
        typeof entry[1] === 'boolean',
    ),
  );
}

/** The key of a row of a ranking (the value of its dimension). */
function keyOf(row: CompareRow, dimension: StatsDimension): string {
  return String(row[dimension] ?? '');
}

/** The two tables of a ranking. */
export interface Ranking {
  /** The ten best of A, with what B did for the same keys. */
  readonly top: readonly CompareRow[];
  /** The ten best of B that are not in the ten best of A. */
  readonly onlyB: readonly CompareRow[];
}

/**
 * The ranking of a comparison: the ten best rows of A (the rows in the order of A that A has) and,
 * apart, the ten best of B that did not make A's ten. The "others" row is not ranked.
 *
 * @param result The comparison of the query, rows by `measure` descending on each side.
 * @param dimension The dimension of the ranking.
 * @param measure The measure the ranking is by.
 */
export function rankingOf(
  result: CompareResult,
  dimension: StatsDimension,
  measure: StatsMeasure,
): Ranking {
  const rows = result.rows.filter((row) => !row.others);
  const top = rows.filter((row) => row.presence !== 'b').slice(0, TOP);
  const inTop = new Set(top.map((row) => keyOf(row, dimension)));
  const value = (row: CompareRow): number => row.values[measure]!.b;
  const bestB = [...rows].sort((x, y) => value(y) - value(x)).slice(0, TOP);
  return { top, onlyB: bestB.filter((row) => !inTop.has(keyOf(row, dimension))) };
}

/** The line chart by day number: one series per side, the days of the shorter period empty. */
export function dayChart(
  result: CompareResult | undefined,
  measure: StatsMeasure,
  names: { readonly a: string; readonly b: string },
): { readonly categories: readonly string[]; readonly series: readonly ChartSeries[] } {
  const days = (result?.rows ?? []).filter((row) => typeof row['dayIndex'] === 'number');
  return {
    categories: days.map((row) => String(row['dayIndex'])),
    series: (['a', 'b'] as const).map((side) => ({
      name: names[side],
      values: days.map((row) =>
        row[side === 'a' ? 'dayA' : 'dayB'] === null ? null : row.values[measure]![side],
      ),
    })),
  };
}

/** The trend of a number: up, down, or none. */
export type Trend = 'up' | 'down' | 'flat';

/** The mark of each trend: a glyph next to the sign, so the direction never depends on colour. */
export const TREND_GLYPHS: Readonly<Record<Trend, string>> = { up: '▲', down: '▼', flat: '●' };

/** Trend of the sign of a difference. */
export function trendOf(value: number | null): Trend {
  return value === null || value === 0 ? 'flat' : value > 0 ? 'up' : 'down';
}

/** Most hidden operators the operator column names (the limit of the texts of a column). */
export const MAX_HIDDEN_VALUES = 100;

/** The description of the report the export builds from the page (sections and columns, in the words of the page). */
export interface ReportTexts {
  readonly t: (key: string) => string;
}

/**
 * The layout of the export: a table for each query of the page, the measures as A, B, difference
 * and percent by the server. The dimensions have the names of the page ("Senza reparto", "Utente
 * eliminato") for the values with none or without a name.
 *
 * @param texts Translates dictionary keys.
 * @param hiddenOperators Ids of the operators hidden from the statistics in the answers (at most {@link MAX_HIDDEN_VALUES}): the file names them "Operatore nascosto" instead of "Utente eliminato".
 */
export function compareReport(
  texts: ReportTexts,
  hiddenOperators: readonly string[] = [],
): StatsReport {
  const t = texts.t;
  const measure = (key: StatsMeasure) => ({ key, label: t(`STATS.COLUMN.${key}`) });
  const table = (
    id: string,
    columns: StatsReport['sections'][number]['columns'],
    totals = true,
  ) => ({
    query: id,
    title: t(`STATS.COMPARE.SECTION.${id}`),
    columns,
    totals,
  });
  return {
    title: t('STATS.COMPARE.TITLE'),
    sections: [
      table('total', TOTAL_MEASURES.map(measure), false),
      table('byDay', [
        { key: 'day', label: t('STATS.COMPARE.DAY_NUMBER') },
        { key: 'dayA', label: t('STATS.COMPARE.DAY_A') },
        { key: 'dayB', label: t('STATS.COMPARE.DAY_B') },
        measure('revenue'),
      ]),
      table('products', [
        { key: 'productCode', label: t('STATS.COLUMN.productCode') },
        {
          key: 'product',
          label: t('STATS.COLUMN.product'),
          unnamed: t('STATS.COMPARE.UNNAMED_PRODUCT'),
        },
        measure('lineRevenue'),
      ]),
      table('categories', [
        {
          key: 'category',
          label: t('STATS.COLUMN.category'),
          none: t('STATS.CATEGORY.NONE'),
          unnamed: t('STATS.CATEGORY.DELETED'),
        },
        measure('lineRevenue'),
      ]),
      table('departments', [
        {
          key: 'department',
          label: t('STATS.COLUMN.department'),
          none: t('STATS.DEPARTMENT.NONE'),
          unnamed: t('STATS.COMPARE.UNNAMED_DEPARTMENT'),
        },
        measure('lineRevenue'),
      ]),
      table('companies', [
        {
          key: 'company',
          label: t('STATS.COMPARE.COMPANY'),
          none: t('STATS.COMPARE.NO_COMPANY'),
          unnamed: t('STATS.ADVANCED.UNKNOWN'),
        },
        measure('revenue'),
      ]),
      table('places', [
        { key: 'place', label: t('STATS.COLUMN.place'), unnamed: t('STATS.ADVANCED.UNKNOWN') },
        measure('revenue'),
      ]),
      table('operators', [
        {
          key: 'operator',
          label: t('STATS.COLUMN.operator'),
          none: t('STATS.OPERATOR.NONE'),
          unnamed: t('STATS.OPERATOR.DELETED'),
          ...(hiddenOperators.length === 0
            ? {}
            : {
                values: Object.fromEntries(
                  [...new Set(hiddenOperators)]
                    .slice(0, MAX_HIDDEN_VALUES)
                    .map((id) => [id, t('STATS.OPERATOR.HIDDEN_ONE')]),
                ),
              }),
        },
        measure('revenue'),
      ]),
    ],
  };
}

/** How a number of a difference is written: a plain text and what the page needs to mark it. */
export interface DeltaCell {
  readonly text: string;
  readonly trend: Trend;
  /** Whether the change is for the better (`good`), the worse (`bad`) or none; a rise of a refund is for the worse. */
  readonly tone: 'good' | 'bad' | 'none';
}

/** A line of a comparison table, every cell already text. */
export interface CompareLine {
  readonly label: string;
  readonly a: string;
  readonly b: string;
  readonly diff: DeltaCell;
  readonly pct: DeltaCell;
}

/** What writes the numbers of a line: the measure's own format and the percentage. */
export interface CompareFormat {
  readonly value: (value: number) => string;
  readonly percent: (ratio: number) => string;
}

/** Measures for which a rise is for the worse. */
export const WORSE_WHEN_HIGHER: ReadonlySet<StatsMeasure> = new Set(['refundAmount', 'discount']);

/**
 * A number of a difference as text with its sign, the trend and whether the change is for the better.
 *
 * @param value The difference, `null` for none.
 * @param text Writes its magnitude.
 * @param worse Whether a rise is for the worse.
 */
export function delta(
  value: number | null,
  text: (magnitude: number) => string,
  worse: boolean,
): DeltaCell {
  const trend = trendOf(value);
  if (value === null) {
    return { text: '–', trend, tone: 'none' };
  }
  const sign = trend === 'up' ? '+' : trend === 'down' ? '−' : '';
  const good = (trend === 'up') !== worse;
  return {
    text: `${sign}${text(Math.abs(value))}`,
    trend,
    tone: trend === 'flat' ? 'none' : good ? 'good' : 'bad',
  };
}

/**
 * A line of a comparison table: A, B, the difference `B − A` (signed) and the change in percent
 * (a dash when A is 0). The direction is in the sign, so it never depends on colour alone.
 *
 * @param label The name of the line.
 * @param comparison The numbers.
 * @param format How to write them.
 * @param worse Whether a rise is for the worse (a refund).
 */
export function compareLine(
  label: string,
  comparison: Comparison,
  format: CompareFormat,
  worse = false,
): CompareLine {
  return {
    label,
    a: format.value(comparison.a),
    b: format.value(comparison.b),
    diff: delta(comparison.diff, format.value, worse),
    pct: delta(comparison.pct, (magnitude) => format.percent(magnitude / 100), worse),
  };
}

/** Amounts are in euros with cents: summed as whole cents, so no float error builds up. */
const CENTS = 100;

/** The percentage is rounded to 2 decimals. */
const PERCENT_SCALE = 100;

/** `numerator / denominator` rounded half away from zero, on whole numbers (the denominator is not 0). */
export function roundedQuotient(numerator: bigint, denominator: bigint): bigint {
  const sign = numerator < 0n !== denominator < 0n ? -1n : 1n;
  const [n, d] = [
    numerator < 0n ? -numerator : numerator,
    denominator < 0n ? -denominator : denominator,
  ];
  return sign * ((2n * n + d) / (2n * d));
}

/**
 * The comparison of the sums of some comparisons: A and B added in whole units of `1 / scale` (so
 * no float error builds up), `B − A` and the percentage recomputed from them.
 *
 * @param parts The comparisons to add.
 * @param scale How many parts a unit is split into: 100 for amounts (cents), 1000 for quantities.
 */
export function sumComparisons(parts: readonly Comparison[], scale = CENTS): Comparison {
  const units = (pick: (part: Comparison) => number) =>
    parts.reduce((sum, part) => sum + BigInt(Math.round(pick(part) * scale)), 0n);
  const [a, b] = [units((part) => part.a), units((part) => part.b)];
  const diff = b - a;
  return {
    a: Number(a) / scale,
    b: Number(b) / scale,
    diff: Number(diff) / scale,
    // (b - a) / a * 100, rounded to 2 decimals: the quotient of whole units scaled by 10,000
    pct: a === 0n ? null : Number(roundedQuotient(diff * 10_000n, a)) / PERCENT_SCALE,
  };
}

/**
 * The rows of a table by operator with the operators hidden from the statistics merged into one
 * row ("Operatori nascosti", where the first of them was), A and B summed and the difference and
 * the percentage recomputed from the sums. The "others" row and the visible operators stay.
 *
 * @param rows The rows of the comparison.
 * @param dimension The operator dimension.
 */
export function mergeHidden(rows: readonly CompareRow[], dimension: StatsDimension): CompareRow[] {
  const hidden = rows.filter((row) => row[`${dimension}Hidden`] === true);
  if (hidden.length === 0) {
    return [...rows];
  }
  const measures = Object.keys(hidden[0]!.values);
  const merged: CompareRow = {
    [dimension]: HIDDEN_OPERATORS,
    values: Object.fromEntries(
      measures.map((measure) => [
        measure,
        sumComparisons(hidden.map((row) => row.values[measure]!)),
      ]),
    ),
    presence: hidden.some((row) => row.presence !== 'b')
      ? hidden.some((row) => row.presence !== 'a')
        ? 'both'
        : 'a'
      : 'b',
    others: false,
  };
  return rows.flatMap((row) => (row === hidden[0] ? [merged] : hidden.includes(row) ? [] : [row]));
}
