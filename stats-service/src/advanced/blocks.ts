import { add, fromValue, subtract, toNumber, ZERO } from '../semantic/decimal.ts';
import type { QueryMeta, QueryResponse, ScopePlace } from '../semantic/execute.ts';
import { BREAKDOWN_ITEMS, DAILY_BASES, DOCUMENT_ITEMS, LOG_MEASURES, PLACE_TABLES, SUMMARY_ITEMS, queryId } from './plan.ts';
import type { ItemSpec, PlanOptions, QueryLevel } from './plan.ts';

/** Most rows of the products table of a place: the rest is summed in one `__others__` row. */
export const MAX_PRODUCT_ROWS = 1000;

/** Days the logs of the rooms are kept (about): a period that starts before is only partly covered. */
export const LOG_RETENTION_DAYS = 30;

/** Key of the row that sums the rows beyond {@link MAX_PRODUCT_ROWS}. */
export const OTHERS_KEY = '__others__';

/** One row of an item: the value of its dimension, its name when one is known and the numbers by measure. */
export interface ReportRow {
  /** The value of the dimension (`null` for a row of values with no dimension or a missing value). */
  readonly key: string | null;
  /** The name of the value (place configuration, users, categories...), `null` when none is known. */
  readonly label: string | null;
  /** The value is a user hidden in the statistics (never named). */
  readonly hidden?: true;
  /** Categories: the depth of the category in its path (0 is a root). */
  readonly level?: number;
  /** Products: the code and the name copied in the sales. */
  readonly code?: string | null;
  readonly name?: string | null;
  readonly values: Readonly<Record<string, number>>;
}

/** One table of a block: the measures it shows and its rows. */
export interface ReportItem {
  readonly id: string;
  readonly columns: readonly string[];
  readonly rows: readonly ReportRow[];
}

/** The fixed list of items of a subject (the grand total, a company, a place, a day of a place). */
export interface ReportBlock {
  readonly items: readonly ReportItem[];
}

/** A place with its block and, when asked for, its categories and products. */
export interface PlaceBlock {
  readonly id: string;
  readonly name: string | null;
  readonly companyId: string | null;
  readonly block: ReportBlock;
  readonly categories?: ReportItem;
  readonly products?: ReportItem;
}

/** The block of one accounting day of a place. */
export interface DayBlock {
  readonly place: string;
  readonly day: string;
  readonly block: ReportBlock;
}

/** The answer of the advanced report (the `data` of the response). */
export interface AdvancedAnswer {
  readonly meta: QueryMeta;
  readonly blocks: {
    readonly grand: ReportBlock;
    readonly companies: ReadonlyArray<{ readonly id: string | null; readonly label: string | null; readonly block: ReportBlock }>;
    readonly places: readonly PlaceBlock[];
    /** One block per place and accounting day that has something to show (only when the days are asked for). */
    readonly days?: readonly DayBlock[];
  };
  readonly logs: { readonly included: boolean; readonly retentionDays: number; readonly beyondRetention: boolean };
  /** The items left out because the filters cannot narrow them (`creditNotes`, `deferredInvoices`: a document has no operator and no customer). */
  readonly omitted: readonly string[];
}

type Row = Readonly<Record<string, unknown>>;

const number = (value: unknown): number => (typeof value === 'number' ? value : 0);
const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

/** The numbers of a row by measure (`0` for every measure of a missing row). */
function valuesOf(row: Row | undefined, measures: readonly string[]): Record<string, number> {
  return Object.fromEntries(measures.map((measure) => [measure, number(row?.[measure])]));
}

/** The item of one row of values (no dimension). */
function scalar(id: string, measures: readonly string[], row: Row | undefined): ReportItem {
  return { id, columns: measures, rows: [{ key: null, label: null, values: valuesOf(row, measures) }] };
}

/** The row of an item that is by a dimension. */
function rowOf(spec: ItemSpec, row: Row): ReportRow {
  const dimension = spec.dimension as string;
  const label = row[`${dimension}Label`];
  const level = row['categoryLevel'];
  return {
    key: text(row[dimension]),
    label: typeof label === 'string' ? label : null,
    ...(row[`${dimension}Hidden`] === true ? { hidden: true as const } : {}),
    ...(spec.dimension === 'category' && typeof level === 'number' ? { level } : {}),
    ...(spec.dimension === 'product' ? { code: text(row['productCode']), name: text(row['productName']) } : {}),
    values: valuesOf(row, spec.measures),
  };
}

/** The order of the rows: the first measure from the largest, then the key (a missing key sorts as the text "null"); the tax rates go from the lowest. */
function order(spec: ItemSpec, rows: ReportRow[]): ReportRow[] {
  const first = spec.measures[0] as string;
  const byKey = (a: ReportRow, b: ReportRow): number => String(a.key).localeCompare(String(b.key));
  if (spec.dimension === 'taxRate') {
    return rows.sort((a, b) => Number(a.key) - Number(b.key));
  }
  return rows.sort((a, b) => (b.values[first] as number) - (a.values[first] as number) || byKey(a, b));
}

/** The item of a dimension from the rows of a block; `null` when the item is not shown (no line of tobacco, games or monopoly). */
function breakdown(spec: ItemSpec, rows: readonly Row[]): ReportItem | null {
  let built = rows.map((row) => rowOf(spec, row));
  if (spec.dimension === 'tgmKind') {
    // the lines that are none of the three are no TGM: only the kinds are shown, and the item only when there is one
    built = built.filter((row) => row.key !== null);
    if (built.length === 0) {
      return null;
    }
  }
  return { id: spec.id, columns: spec.measures, rows: order(spec, built) };
}

/** The products of a place: the largest rows, then one row that sums the others. */
function cappedProducts(spec: ItemSpec, rows: readonly Row[]): ReportItem {
  const ordered = order(spec, rows.map((row) => rowOf(spec, row)));
  if (ordered.length <= MAX_PRODUCT_ROWS) {
    return { id: spec.id, columns: spec.measures, rows: ordered };
  }
  const rest = ordered.slice(MAX_PRODUCT_ROWS);
  const values = Object.fromEntries(spec.measures.map((measure) => [measure, toNumber(rest.reduce((sum, row) => add(sum, fromValue(row.values[measure])), ZERO))]));
  return { id: spec.id, columns: spec.measures, rows: [...ordered.slice(0, MAX_PRODUCT_ROWS), { key: OTHERS_KEY, label: null, values }] };
}

/** The rows of a query grouped by the values of some of their fields. */
function groupRows(rows: readonly Row[], fields: readonly string[]): Map<string, Row[]> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = JSON.stringify(fields.map((field) => row[field]));
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [row]);
    } else {
      group.push(row);
    }
  }
  return groups;
}

/** The difference between the taxable amount and the tax of the sales and the ones of their lines, as an item; `null` when there is none. */
function reconciliation(items: readonly ReportItem[], lineTotals: Row | undefined): ReportItem | null {
  const totals = (items.find((item) => item.id === 'taxTotals') as ReportItem).rows[0] as ReportRow;
  const difference = (sale: string, line: string): number => toNumber(subtract(fromValue(totals.values[sale]), fromValue(number(lineTotals?.[line]))));
  const values = { taxableDifference: difference('taxable', 'lineNet'), taxDifference: difference('tax', 'lineTax') };
  return values.taxableDifference === 0 && values.taxDifference === 0 ? null : { id: 'taxReconciliation', columns: ['taxableDifference', 'taxDifference'], rows: [{ key: null, label: null, values }] };
}

/** How a block finds the rows of the query of a base. */
type Select = (base: string) => readonly Row[];

/** The block of a subject from the rows its queries have for it. */
function blockOf(select: Select, options: PlanOptions, daily = false): ReportBlock {
  const summary = select('summary')[0];
  const items: ReportItem[] = SUMMARY_ITEMS.map((item) => scalar(item.id, item.measures, summary));
  for (const spec of BREAKDOWN_ITEMS) {
    const item = breakdown(spec, select(spec.id));
    if (item !== null) {
      items.push(item);
    }
  }
  const difference = reconciliation(items, select('lineTotals')[0]);
  if (difference !== null) {
    items.push(difference);
  }
  if (options.documents) {
    const documents = select('documents')[0];
    items.push(...DOCUMENT_ITEMS.map((item) => scalar(item.id, item.measures, documents)));
  }
  // the logs are summed for the period of a place, never for a day
  if (options.logs && !daily) {
    items.push(scalar('logs', LOG_MEASURES, select('logs')[0]));
  }
  return { items };
}

/** The rows of a query grouped by the values of some of their fields, found by their id in an answer. */
function rowsFinder(response: QueryResponse): { rows: (id: string) => readonly Row[]; grouped: (id: string, fields: readonly string[]) => Map<string, Row[]> } {
  const cache = new Map<string, Map<string, Row[]>>();
  const rows = (id: string): readonly Row[] => response.results[id]?.rows ?? [];
  return {
    rows,
    grouped: (id, fields) => {
      const key = `${id}|${fields.join(',')}`;
      if (!cache.has(key)) {
        cache.set(key, groupRows(rows(id), fields));
      }
      return cache.get(key) as Map<string, Row[]>;
    },
  };
}

/** The categories and the products of a place, as far as the report asks for them. */
export interface PlaceTables {
  readonly categories?: ReportItem;
  readonly products?: ReportItem;
}

/**
 * The categories and products tables of a place from the answer of the queries that read them (`categories:f`, `products:f`): categories in order, products capped at {@link MAX_PRODUCT_ROWS}.
 *
 * @param response An answer that holds the rows of the tables.
 * @param place The id of the place.
 * @param options What the report asks for.
 * @returns The tables the report asks for.
 */
export function tableItems(response: QueryResponse, place: string, options: PlanOptions): PlaceTables {
  return tablesFrom(rowsFinder(response).grouped, place, options);
}

/** The tables of a place from the rows of an answer, found by `grouped` (shared by the places of one answer, so its rows are grouped once). */
function tablesFrom(grouped: (id: string, fields: readonly string[]) => Map<string, Row[]>, place: string, options: PlanOptions): PlaceTables {
  const own = (id: string): readonly Row[] => grouped(queryId(id, 'f'), ['place']).get(JSON.stringify([place])) ?? [];
  const [categories, products] = PLACE_TABLES as [ItemSpec, ItemSpec];
  return {
    ...(options.categories ? { categories: { id: categories.id, columns: categories.measures, rows: order(categories, own(categories.id).map((row) => rowOf(categories, row))) } } : {}),
    ...(options.products ? { products: cappedProducts(products, own(products.id)) } : {}),
  };
}

/**
 * The blocks of the days of the places an answer holds: one per place and accounting day that has something in it, ordered by place (the order of `places`) then day.
 *
 * @param response The answer of the queries of {@link planQueries} read with the days.
 * @param places The ids of the places, in order.
 * @param options What the report asks for.
 * @returns The blocks.
 */
export function buildDays(response: QueryResponse, places: readonly string[], options: PlanOptions): DayBlock[] {
  const { rows, grouped } = rowsFinder(response);
  const seen = new Set<string>();
  for (const base of DAILY_BASES) {
    for (const row of rows(queryId(base, 'f'))) {
      seen.add(JSON.stringify([row['place'], row['day']]));
    }
  }
  const position = new Map(places.map((place, index) => [place, index]));
  return [...seen]
    .map((key) => JSON.parse(key) as [string, string])
    .sort((a, b) => (position.get(a[0]) as number) - (position.get(b[0]) as number) || a[1].localeCompare(b[1]))
    .map(([place, day]) => ({ place, day, block: blockOf((base) => grouped(queryId(base, 'f'), ['place', 'day']).get(JSON.stringify([place, day])) ?? [], options, true) }));
}

/**
 * The answer of the advanced report from the answer of its queries: the fixed list of items for the grand total, every company and every place, plus the categories and
 * products of every place. Every number is the finalized value of a group of exact sums at the level of its block (the subtotals come from the
 * same accumulators as the rows, never from adding rounded values), so the places add up to the company and the companies to the grand total.
 *
 * @param response The answer of the queries of {@link planQueries} (or the final merge of {@link planPasses}).
 * @param places The places of the perimeter with their company.
 * @param options What the report asks for.
 * @param nowMs Current time in milliseconds (the retention of the logs is counted back from it).
 * @param days The blocks of the days ({@link buildDays}), left out of the answer when absent.
 * @param tables The categories and products of each place when they were finalized place by place ({@link tableItems}); read from the response when absent.
 * @returns The answer.
 */
export function buildAnswer(response: QueryResponse, places: readonly ScopePlace[], options: PlanOptions, nowMs: number, days?: readonly DayBlock[], tables?: ReadonlyMap<string, PlaceTables>): AdvancedAnswer {
  const { rows: resultRows, grouped } = rowsFinder(response);
  const withDay = (base: string): boolean => options.days && DAILY_BASES.has(base);
  /** The rows of a query for one subject: the ones whose key fields have the values. */
  const select = (level: (base: string) => QueryLevel, fields: readonly string[], values: readonly unknown[]): Select => (base) => grouped(queryId(base, level(base)), fields).get(JSON.stringify(values)) ?? [];
  const forPlace = (id: string): Select => select((base) => (withDay(base) ? 'p' : 'f'), ['place'], [id]);

  const companyLabels = new Map<string | null, string>();
  for (const row of resultRows(queryId('summary', 'c'))) {
    if (typeof row['companyLabel'] === 'string') {
      companyLabels.set(text(row['company']), row['companyLabel']);
    }
  }
  const placeBlocks: PlaceBlock[] = places.map((place) => ({
    id: place.id,
    name: place.name,
    companyId: place.companyId,
    block: blockOf(forPlace(place.id), options),
    ...(tables === undefined ? tablesFrom(grouped, place.id, options) : (tables.get(place.id) as PlaceTables)),
  }));

  const meta = response.meta;
  const cutoff = new Date(nowMs - LOG_RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10);
  return {
    meta,
    blocks: {
      grand: blockOf((base) => resultRows(queryId(base, 'g')), options),
      companies: [...new Set(places.map((place) => place.companyId))].map((id) => ({ id, label: companyLabels.get(id) ?? null, block: blockOf(select(() => 'c', ['company'], [id]), options) })),
      places: placeBlocks,
      ...(days === undefined ? {} : { days }),
    },
    logs: { included: options.logs, retentionDays: LOG_RETENTION_DAYS, beyondRetention: options.logs && meta.period.from < cutoff },
    omitted: options.documents ? [] : DOCUMENT_ITEMS.map((item) => item.id),
  };
}
