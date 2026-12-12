import type { Document, Filter, ObjectId, Sort } from 'mongodb';
import { enumOf, optional, string } from '../validation/schema.ts';
import { AppError } from './errors.ts';
import { SORT_KEY, listParamsOf, listPipeline, malformedCursor, MAX_CURSOR_LENGTH, pageOf } from './list.ts';
import type { ListConfig, ListPage, ListParams } from './list.ts';

/**
 * The lists of the large collections the legacy owns (sales, documents, movements, the records of the point of sale) are read in two ways, by the sort asked for:
 * - the **indexed** sort (the date, ascending or descending): a `find` in index order that stops at the limit, with a keyset condition on the date and the id (the index the list already had, read backwards for the ascending order);
 * - **any other** sort: an aggregation that computes the sort key in the database (as the lists of the small collections do, `listPipeline`) and keeps only the page in memory. It reads the whole filtered set again for every page, so the set is bounded: the aggregation stops after
 *   {@link MAX_SORTED_ROWS} + 1 documents and counts them in the same pass, and a set larger than that is refused (`422`, `sort`/`tooMany`: narrow the filters, or sort by date) instead of being sorted on a part of it. It has the time limit of every list (`SERVICE_UNAVAILABLE` when exceeded)
 *   and the repositories run it without spilling to disk; the routes count these sorts against a rate limit of their own per user.
 * The cursor is the one of `list.ts` (it holds the sort), so a cursor of one sort is refused by another.
 *
 * @module
 */

/**
 * Most documents the filters of a list may select when it is sorted by anything but its indexed date: the aggregation of such a sort reads them all for every page, so this bounds the work (and the documents brought into the cache of the database) of each request.
 * A month of the receipts of a large group fits; a year of a whole group may not, and is refused rather than read.
 */
export const MAX_SORTED_ROWS = 50_000;

/** The refusal of a sort that is not the indexed one on a set larger than {@link MAX_SORTED_ROWS}. */
function tooManyToSort(maxRows: number): AppError {
  return new AppError('VALIDATION_ERROR', { message: `The filters select more than ${String(maxRows)} items: narrow them to sort by this field, or sort by date`, details: [{ field: 'sort', issue: 'tooMany' }] });
}

/**
 * The page of a sort that is not the indexed one: one aggregation that takes at most `maxRows + 1` documents of the filter (in the order of the index the filter uses, so the database stops there), counts them and, in the same pass, computes the sort key, applies the cursor and keeps the
 * page (the projection comes before the sort, so the sort only ever holds rows). More than `maxRows` documents is refused: a page sorted on a part of the set would be wrong.
 */
async function readComputed(params: ListParams, config: ListConfig, match: Filter<Document>, projection: Readonly<Record<string, 1 | Document>>, read: OrderedRead, maxRows: number): Promise<Document[]> {
  // `listPipeline` is `[$match, $addFields, ($match of the cursor), $sort, $limit, $project]`: its stages are taken apart and put back in the order of this read.
  const [, addKey, ...rest] = listPipeline(match, params, config, projection);
  const project = rest.pop()!;
  const cut = rest.pop()!;
  const sort = rest.pop()!;
  // What remains in `rest` is the condition of the cursor, when there is one.
  const [found] = await read.aggregate([{ $match: match }, { $limit: maxRows + 1 }, { $facet: { total: [{ $count: 'n' }], page: [addKey!, ...rest, project, sort, cut] } }]);
  const facets = found as { readonly total: readonly { readonly n: number }[]; readonly page: Document[] };
  if ((facets.total[0]?.n ?? 0) > maxRows) {
    throw tooManyToSort(maxRows);
  }
  return facets.page;
}

/** The two reads an ordered list needs, bound by the caller to its repository, scope and projection. */
export interface OrderedRead {
  /** Reads documents in index order: `filter`, `sort` (`{ <field>: ±1, _id: ±1 }`) and `limit`, projected on the fields of the row. */
  find(filter: Filter<Document>, sort: Sort, limit: number): Promise<Document[]>;
  /** Runs an aggregation pipeline with the time limit of the lists. */
  aggregate(pipeline: Document[]): Promise<Document[]>;
}

/**
 * The query parameters of an ordered list besides its own filters: the opaque `cursor` and the `sort` (the names of the config and their `-name` form). Spread it into the `object` of the route.
 *
 * @param config The list description.
 */
export function orderedQueryShape(config: ListConfig) {
  const tokens = Object.keys(config.sorts).flatMap((name) => [name, `-${name}`]);
  return {
    cursor: optional(string({ min: 1, max: MAX_CURSOR_LENGTH, normalize: false })),
    sort: optional(enumOf(tokens)),
  };
}

/**
 * The parameters of an ordered list: the page size (the default of the list when the client sent none), the sort (the default of the config) and the decoded cursor.
 *
 * @param query The validated `limit`, `cursor` and `sort`.
 * @param config The list description.
 * @param defaultLimit Page size when the query has none.
 * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor that was not issued for this sort.
 */
export function orderedParams(query: { readonly limit?: number | undefined; readonly cursor?: string | undefined; readonly sort?: string | undefined }, config: ListConfig, defaultLimit: number): ListParams {
  return listParamsOf({ limit: query.limit ?? defaultLimit, ...(query.cursor === undefined ? {} : { cursor: query.cursor }), ...(query.sort === undefined ? {} : { sort: query.sort }) }, config);
}

/** The id and the date a cursor of the indexed sort holds, or the refusal of a cursor that holds none (this server never issues one without a date for it). */
function keyset(params: ListParams): { readonly date: Date; readonly id: ObjectId } | null {
  if (params.cursor === null) {
    return null;
  }
  if (typeof params.cursor.value !== 'number') {
    throw malformedCursor();
  }
  return { date: new Date(params.cursor.value), id: params.cursor.id };
}

/**
 * Reads one page of a list in the order asked for.
 *
 * @param params The list parameters from {@link orderedParams}.
 * @param config The list description; `config.sorts[indexed]` is the sort the index serves.
 * @param indexed The public name of the indexed sort (without `-`), a `date` sort whose `field` is a stored date.
 * @param match The perimeter and the filters of the request, with no position of a page (the cursor is applied here).
 * @param projection The fields of the row, as the aggregation of the other sorts needs them (the indexed read projects in the closure of `read`).
 * @param read The two reads.
 * @param maxRows Most documents the filters may select for a sort that is not the indexed one ({@link MAX_SORTED_ROWS}; tests lower it).
 * @returns The documents of the page and `{ limit, next }`; each document also carries the sort key under {@link SORT_KEY}.
 * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor of the indexed sort that holds no date, on `sort`/`tooMany` when the filters select more than `maxRows` documents for another sort; `SERVICE_UNAVAILABLE` from the reads when the time limit is exceeded.
 */
export async function readOrdered(
  params: ListParams,
  config: ListConfig,
  indexed: string,
  match: Filter<Document>,
  projection: Readonly<Record<string, 1 | Document>>,
  read: OrderedRead,
  maxRows: number = MAX_SORTED_ROWS,
): Promise<ListPage> {
  const descending = params.sort.startsWith('-');
  const name = descending ? params.sort.slice(1) : params.sort;
  if (name !== indexed) {
    return pageOf(await readComputed(params, config, match, projection, read, maxRows), params);
  }
  const field = config.sorts[indexed]!.field;
  const direction = descending ? -1 : 1;
  const after = keyset(params);
  const operator = descending ? '$lt' : '$gt';
  const conditions: Filter<Document>[] = [match, { [field]: { $type: 'date' } }, ...(after === null ? [] : [{ $or: [{ [field]: { [operator]: after.date } }, { [field]: after.date, _id: { [operator]: after.id } }] }])];
  const found = await read.find({ $and: conditions }, { [field]: direction, _id: direction }, params.limit + 1);
  return pageOf(
    found.map((document) => ({ ...document, [SORT_KEY]: document[field] })),
    params,
  );
}
