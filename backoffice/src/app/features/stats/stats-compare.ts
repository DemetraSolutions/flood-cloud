import {
  Comparison,
  CompareResult,
  CompareRow,
  delta,
  DeltaCell,
  statsRowOf,
  sumComparisons,
  TREND_GLYPHS,
  WORSE_WHEN_HIGHER,
} from './compare/compare-views';
import {
  CALENDAR_DIMENSIONS,
  CalendarDimension,
  StatsDimension,
  StatsFilterBody,
  StatsMeasure,
  StatsMeta,
  StatsQuery,
  StatsResponse,
  StatsResult,
  StatsRow,
} from './stats.types';
import type { StatsChange } from './stats-delta';
import { StatsReference } from './stats-filters';

/** Most rows the server answers for a query: what a ranking is read with to cut it here. */
export const MAX_ROWS = 1000;

/** The perimeter of side A of a comparison: the filters of B without its days, and the reference the server resolves them from. */
export interface StatsReferenceBody extends Omit<StatsFilterBody, 'period' | 'from' | 'to'> {
  readonly reference: StatsReference;
}

/** The body of `POST …/stats/compare`: A is the reference of B, B the period of the page. */
export interface StatsCompareRequest {
  readonly a: StatsReferenceBody;
  readonly b: StatsFilterBody;
  readonly queries: readonly StatsQuery[];
}

/** What the server says about a side of a comparison. */
export interface StatsCompareMeta extends StatsMeta {
  /** The reference side A was resolved from (side A only). */
  readonly reference?: StatsReference;
  /** The instant the day in progress was cut at, so both sides cover the same elapsed time. */
  readonly cut?: string;
}

/** The `data` of the answer of `POST …/stats/compare`. */
export interface StatsCompareResponse {
  readonly meta: { readonly a: StatsCompareMeta; readonly b: StatsCompareMeta };
  readonly results: Readonly<Record<string, CompareResult>>;
}

/**
 * Whether an answer is the one of a comparison (it has a side A and a side B).
 *
 * @param answer The `data` of a statistics answer.
 */
export function isCompareResponse(
  answer: StatsResponse | StatsCompareResponse,
): answer is StatsCompareResponse {
  return 'a' in answer.meta;
}

/**
 * The body of a comparison: A is the same perimeter as B (hours, stores, filters) with the
 * `reference` in place of the days.
 *
 * @param body The filters of the page, the period of side B.
 * @param reference What side A is.
 * @param queries The questions, as sent (see {@link liftedQueries}).
 */
export function compareRequestOf(
  body: StatsFilterBody,
  reference: StatsReference,
  queries: readonly StatsQuery[],
): StatsCompareRequest {
  return {
    a: {
      reference,
      ...(body.fromTime === undefined ? {} : { fromTime: body.fromTime }),
      ...(body.toTime === undefined ? {} : { toTime: body.toTime }),
      ...(body.places === undefined ? {} : { places: body.places }),
      ...(body.filters === undefined ? {} : { filters: body.filters }),
    },
    b: body,
    queries,
  };
}

/** Whether a query is cut to its first rows (a top ten), which a comparison reads whole to cut here. */
function isCut(query: StatsQuery): query is StatsQuery & { readonly limit: number } {
  return query.limit !== undefined && query.limit < MAX_ROWS;
}

/**
 * The questions of a comparison: a query with a `limit` is read with the most rows the server
 * gives, so the change of each row it keeps is exact (a key in the top of B that is not in the top
 * of A would have no value for A); {@link comparedAnswer} cuts it back to its limit.
 *
 * @param queries The questions of the page.
 */
export function liftedQueries(queries: readonly StatsQuery[]): readonly StatsQuery[] {
  return queries.map((query) => (isCut(query) ? { ...query, limit: MAX_ROWS } : query));
}

/** One query of a comparison, aligned with the plain answer of side B that {@link comparedAnswer} makes. */
export interface ComparedQuery {
  /** The row of the comparison of each row of the plain answer (same order and length). */
  readonly rows: readonly CompareRow[];
  /** Every row the server answered, also the ones only side A has. */
  readonly all: readonly CompareRow[];
  /** The totals of both sides over every row. */
  readonly totals: Readonly<Record<string, Comparison>>;
  /** Whether each side had rows beyond the limit summed in the "others" row. */
  readonly truncated: { readonly a: boolean; readonly b: boolean };
}

/** The comparison behind a plain answer: what the server said about each side and each query. */
export interface StatsComparison {
  readonly a: StatsCompareMeta;
  readonly b: StatsCompareMeta;
  readonly queries: Readonly<Record<string, ComparedQuery>>;
}

/** An answer of a comparison read as the plain answer of side B, with what is needed to compare. */
export interface ComparedAnswer {
  /** What side B says (its days, its stores). */
  readonly meta: StatsMeta;
  /** The plain answer of side B: the rows, totals and flags every block already knows how to draw. */
  readonly results: Readonly<Record<string, StatsResult>>;
  readonly comparison: StatsComparison;
}

const CALENDAR: ReadonlySet<string> = new Set<string>(CALENDAR_DIMENSIONS);

/** The calendar dimension of a query, if it has one. */
function calendarOf(query: StatsQuery): CalendarDimension | undefined {
  return query.dimensions?.find((dimension): dimension is CalendarDimension =>
    CALENDAR.has(dimension),
  );
}

/** The row of side B of a row of the comparison, as the plain answer would have it. */
function plainRowOf(row: CompareRow, query: StatsQuery): StatsRow {
  const plain: Record<string, string | number | boolean | null> = { ...statsRowOf(row) };
  delete plain['presence'];
  delete plain['others'];
  const calendar = calendarOf(query);
  if (calendar !== undefined) {
    delete plain[`${calendar}Index`];
    delete plain[`${calendar}A`];
    delete plain[`${calendar}B`];
    plain[calendar] = (row[`${calendar}B`] as string | null | undefined) ?? null;
  }
  for (const measure of query.measures) {
    plain[measure] = row.values[measure]?.b ?? null;
  }
  return plain;
}

/** A number of the key of a row of a dimension that is a position in time (hour, weekday). */
function positionOf(row: CompareRow, dimension: StatsDimension): number {
  return Number(row[dimension]);
}

/**
 * The real rows of side B in the order the plain query has them: by its `sort` (on B's values),
 * by time for a series by time, by the first measure descending otherwise. The server answers a
 * comparison in A's order with the rows only B has at the end, so B's order is made here.
 */
function orderedRows(rows: readonly CompareRow[], query: StatsQuery): CompareRow[] {
  const first = query.dimensions?.[0];
  const byMeasure =
    (measure: StatsMeasure, direction: 'asc' | 'desc') => (x: CompareRow, y: CompareRow) =>
      (direction === 'desc' ? -1 : 1) * (x.values[measure]!.b - y.values[measure]!.b);
  const ordered = [...rows];
  if (query.sort !== undefined) {
    return ordered.sort(byMeasure(query.sort.measure, query.sort.direction));
  }
  if (first !== undefined && CALENDAR.has(first)) {
    return ordered.sort((x, y) => Number(x[`${first}Index`]) - Number(y[`${first}Index`]));
  }
  if (first === 'hour' || first === 'weekday') {
    return ordered.sort((x, y) => positionOf(x, first) - positionOf(y, first));
  }
  if (first === 'timeSlot') {
    return ordered;
  }
  return ordered.sort(byMeasure(query.measures[0]!, 'desc'));
}

/**
 * Reads the answer of a comparison as the plain answer of side B plus, row for row, the
 * comparison behind it: every block of the page draws from the plain answer as it does without a
 * comparison, and the blocks that compare read the rows beside it.
 *
 * - The rows only side A has are left out of the plain answer (they are in {@link ComparedQuery.all}).
 * - A calendar dimension (`day`, `week`, `month`) takes B's value; the rows come in the order of B.
 * - A query that was cut to its first rows (see {@link liftedQueries}) is sorted by B and cut back
 *   to its limit, without an "others" row: the change of each row it keeps is exact.
 * - The totals are the ones of B over every row of the server.
 *
 * @param response The `data` of the answer of the comparison.
 * @param queries The questions of the page (with their own `limit`).
 */
export function comparedAnswer(
  response: StatsCompareResponse,
  queries: readonly StatsQuery[],
): ComparedAnswer {
  const results: Record<string, StatsResult> = {};
  const compared: Record<string, ComparedQuery> = {};
  for (const query of queries) {
    const result = response.results[query.id];
    if (result === undefined) {
      continue;
    }
    const sideB = result.rows.filter((row) => row.presence !== 'a');
    const real = orderedRows(
      sideB.filter((row) => !row.others),
      query,
    );
    const others = sideB.filter((row) => row.others);
    const cut = isCut(query);
    const kept = cut ? real.slice(0, query.limit) : [...real, ...others];
    results[query.id] = {
      rows: kept.map((row) => plainRowOf(row, query)),
      totals: Object.fromEntries(
        query.measures.map((measure) => [measure, result.totals[measure]?.b ?? null]),
      ),
      truncated: result.truncated.b || (cut && real.length > query.limit),
    };
    compared[query.id] = {
      rows: kept,
      all: result.rows,
      totals: result.totals,
      truncated: result.truncated,
    };
  }
  return {
    meta: response.meta.b,
    results,
    comparison: { a: response.meta.a, b: response.meta.b, queries: compared },
  };
}

/** The texts of a change that is not a number. */
export interface ChangeTexts {
  /** Writes a percentage (`0.125` is "12,5%"). */
  readonly percent: (ratio: number) => string;
  /** A key that side A has not ("nuovo"). */
  readonly added: string;
  /** A key whose reference value is not known ("n.d."). */
  readonly unknown: string;
}

/** The change of a cell that has nothing to compare. */
const NO_CHANGE: DeltaCell = { text: '–', trend: 'flat', tone: 'none' };

/**
 * The change of a value against its reference, written for a cell: the percentage the server
 * computed (with its sign), "nuovo" for what the reference did not have (the reference is 0, or
 * the key is only in B and the reference rows were all read), "n.d." for a key only in B when the
 * reference rows were cut (so its reference value is not known, and is never made up). A rise of
 * a measure that is for the worse (refunds, discounts) is marked as such.
 *
 * @param comparison The value on both sides, `undefined` when the line has none.
 * @param presence Which sides have the key.
 * @param truncatedA Whether side A had rows beyond the limit.
 * @param measure The measure (decides whether a rise is for the worse).
 * @param texts How to write what is not a number.
 */
export function changeOf(
  comparison: Comparison | undefined,
  presence: CompareRow['presence'] | undefined,
  truncatedA: boolean,
  measure: StatsMeasure,
  texts: ChangeTexts,
): DeltaCell {
  if (comparison === undefined || presence === undefined) {
    return NO_CHANGE;
  }
  if (presence === 'b') {
    return { text: truncatedA ? texts.unknown : texts.added, trend: 'flat', tone: 'none' };
  }
  if (comparison.pct !== null) {
    return delta(
      comparison.pct,
      (magnitude) => texts.percent(magnitude / 100),
      WORSE_WHEN_HIGHER.has(measure),
    );
  }
  return comparison.a === 0 && comparison.b !== 0
    ? { text: texts.added, trend: 'flat', tone: 'none' }
    : NO_CHANGE;
}

/**
 * The change of a value against its reference as the page shows it: the text of {@link changeOf}
 * with the mark of its direction ({@link glyphOf}) and its tone.
 *
 * @param comparison The value on both sides, `undefined` when the line has none.
 * @param presence Which sides have the key.
 * @param truncatedA Whether side A had rows beyond the limit.
 * @param measure The measure (decides whether a rise is for the worse).
 * @param texts How to write what is not a number.
 */
export function statsChangeOf(
  comparison: Comparison | undefined,
  presence: CompareRow['presence'] | undefined,
  truncatedA: boolean,
  measure: StatsMeasure,
  texts: ChangeTexts,
): StatsChange {
  const cell = changeOf(comparison, presence, truncatedA, measure, texts);
  return { text: cell.text, glyph: glyphOf(cell), tone: cell.tone };
}

/**
 * The mark that goes before a change: an arrow for a rise or a fall, none for the rest (no
 * change, a dash, "nuovo", "n.d."), so the direction never depends on colour.
 *
 * @param cell The change.
 */
export function glyphOf(cell: DeltaCell): string {
  return cell.trend === 'flat' ? '' : TREND_GLYPHS[cell.trend];
}

/**
 * The comparison of a line made of several rows summed (the hidden operators): A and B added as
 * whole thousandths (so quantities and amounts stay exact), the change recomputed from them.
 *
 * @param rows The rows of the line.
 * @param measures The measures of the query.
 * @returns The row of the comparison of the sum: where the keys are is `both` when A and B each have one of the rows.
 */
export function sumRows(
  rows: readonly CompareRow[],
  measures: readonly StatsMeasure[],
): Pick<CompareRow, 'values' | 'presence'> {
  const hasA = rows.some((row) => row.presence !== 'b');
  const hasB = rows.some((row) => row.presence !== 'a');
  return {
    values: Object.fromEntries(
      measures.map((measure) => [
        measure,
        sumComparisons(
          rows.map((row) => row.values[measure] ?? { a: 0, b: 0, diff: 0, pct: null }),
          SUM_SCALE,
        ),
      ]),
    ),
    presence: hasA ? (hasB ? 'both' : 'a') : 'b',
  };
}

/** Parts of a unit the sums are exact to (thousandths: the quantity of a weighed product). */
const SUM_SCALE = 1000;

/**
 * Side A of one query of a comparison read as a plain answer: the rows A has (the rows only B has
 * are left out), each measure with its value of A, the totals and the cut of A. A calendar
 * dimension takes A's day, week or month. What a block computes from the rows of B (a balance, the
 * figures of the customers, the sums of a tree) is computed the same way from these, so the two
 * sides are compared on equal terms.
 *
 * @param compared The comparison of the query.
 */
export function sideAOf(compared: ComparedQuery): StatsResult {
  const rows = compared.all
    .filter((row) => row.presence !== 'b')
    .map((row): StatsRow => {
      const plain: Record<string, string | number | boolean | null> = { ...statsRowOf(row) };
      delete plain['presence'];
      delete plain['others'];
      for (const calendar of CALENDAR_DIMENSIONS) {
        const day = row[`${calendar}A`];
        if (typeof day === 'string') {
          plain[calendar] = day;
        }
      }
      for (const [measure, value] of Object.entries(row.values)) {
        plain[measure] = value.a;
      }
      return plain;
    });
  return {
    rows,
    totals: Object.fromEntries(
      Object.entries(compared.totals).map(([measure, value]) => [measure, value.a]),
    ),
    truncated: compared.truncated.a,
  };
}

/**
 * The comparison of two values the page computed (a sum of rows, a balance, an average): A and B
 * rounded to whole units of `1 / scale`, `B − A` and the change in percent recomputed from them
 * exactly as the server does (see {@link sumComparisons}).
 *
 * @param a The value of the reference.
 * @param b The value of the period.
 * @param scale How many parts a unit is split into: 100 for amounts (cents), 1000 for quantities.
 */
export function comparisonOf(a: number, b: number, scale = 100): Comparison {
  return sumComparisons([{ a, b, diff: b - a, pct: null }], scale);
}
