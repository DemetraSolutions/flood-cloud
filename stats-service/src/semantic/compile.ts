import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { ACCUMULATORS, DISTINCT_ACCUMULATORS, dimensionOf, isDistinct, measureOf } from './catalog.ts';
import type { DimensionContext, DimensionName, DocumentType, MeasureName } from './catalog.ts';
import type { Expr } from './expressions.ts';
import { finite } from './expressions.ts';
import { DOCUMENT_PROJECTION, LOG_PROJECTION, NO_LINE_REFERENCE, WIN_PROJECTION, documentNormalizationStages, logNormalizationStages, normalizationStages, sourceStages, winNormalizationStages } from './normalize.ts';
import type { LineReference } from './normalize.ts';
import type { RequestFilters } from './query.schema.ts';
import type { PlaceCalendar } from './scope.ts';

/** Most rows a query returns before the rest is summed in the `__others__` row. */
export const MAX_LIMIT = 1000;

/** Value of every dimension in the row that sums the rows beyond the limit. */
export const OTHERS = '__others__';

/**
 * A query that is not read from the database: its groups are made from the merged groups of another query of the request, by dropping some fields of the
 * key (and, for `company`, replacing the place by the company of the place), then added up exactly like any other group. The advanced report uses it to
 * get the subtotals (company, grand total, place without the day) from the one query at the finest level, so every level comes from the same exact accumulators.
 */
export interface DerivedFrom {
  /** The id of the query the groups come from (a query that is read from the database). */
  readonly query: string;
  /** The key fields that are dropped (`day`, `place`, ...). */
  readonly drop: readonly string[];
  /** The key gets a `company` field with the company of the `place` field of the source (`null` when the place has none), before the fields are dropped. */
  readonly company?: true | undefined;
}

/** A query of the request, validated. */
export interface CompiledQuery {
  readonly id: string;
  readonly measures: readonly MeasureName[];
  readonly dimensions: readonly DimensionName[];
  /** Most rows (1 to {@link MAX_LIMIT}). */
  readonly limit: number;
  readonly sort?: { readonly measure: MeasureName; readonly direction: 'asc' | 'desc' } | undefined;
  /** Set only by the server (never by the validation of a request): the query is derived from another one instead of read from the database. */
  readonly derivedFrom?: DerivedFrom | undefined;
}

/** What {@link compilePipeline} needs. */
export interface CompileInput {
  /** The places of the perimeter. */
  readonly calendars: readonly PlaceCalendar[];
  /** Modality UM: the non-fiscal sales are included. */
  readonly um: boolean;
  readonly context: DimensionContext;
  readonly queries: readonly CompiledQuery[];
  /** The filters of the request (already validated: ids as text, only the filters that fit the queries). */
  readonly filters?: RequestFilters | undefined;
  /** The costs of the bundles and the fees of the categories of the catalog (none when absent). */
  readonly reference?: LineReference | undefined;
}

/** The places that share the same interval of days, with the id of each in both forms the data may hold (`ObjectId` and text). */
function placeClauses(calendars: readonly PlaceCalendar[]): Array<{ ids: Array<ObjectId | string>; start: Date; end: Date }> {
  const clauses = new Map<string, { ids: Array<ObjectId | string>; start: Date; end: Date }>();
  for (const { id, interval } of calendars) {
    if (interval !== null) {
      const key = `${interval.start.getTime()}|${interval.end.getTime()}`;
      const clause = clauses.get(key) ?? { ids: [], start: interval.start, end: interval.end };
      clause.ids.push(ObjectId.createFromHexString(id), id);
      clauses.set(key, clause);
    }
  }
  return [...clauses.values()];
}

/**
 * The `$match` that starts every pipeline: for each place the half-open interval of its accounting days (places that share the
 * same interval share one clause), the place id in both forms the data may hold (`ObjectId` and text) so the `{ placeId, date }` index is used,
 * and the fiscal filter (the non-fiscal sales only in modality UM).
 *
 * @param calendars The places of the perimeter; those without an interval are left out.
 * @param um Modality UM.
 * @param operators The operators asked for (user ids as hex text): only their sales are read. The id is in both forms the data may hold, like the place.
 * @param customers The customers asked for (ids as hex text): only the sales whose customer copy has one of these ids are read (both forms the data may hold).
 * @returns The match document.
 */
export function perimeterMatch(calendars: readonly PlaceCalendar[], um: boolean, operators?: readonly string[], customers?: readonly string[]): Document {
  return {
    $match: {
      $or: placeClauses(calendars).map(({ ids, start, end }) => ({ placeId: { $in: ids }, date: { $gte: start, $lt: end } })),
      ...(um ? {} : { sType: { $in: [false, null] } }),
      ...(operators === undefined ? {} : { userId: { $in: operators.flatMap((id) => [ObjectId.createFromHexString(id), id]) } }),
      ...(customers === undefined ? {} : { 'customer._id': { $in: customers.flatMap((id) => [ObjectId.createFromHexString(id), id]) } }),
    },
  };
}

/** The product types of the lines that count as tobacco, games and monopoly whatever their categories (`filters.tgm`). */
export const TGM_PRODUCT_TYPES: readonly string[] = Object.freeze(['tobaccos', 'games', 'monopoly']);

/** The longest code a product filter value carries after `code:`. */
export const PRODUCT_CODE_MAX_LENGTH = 200;

/** What a value of the product filter looks like: the id of a product (hex) or `code:` and the code of a free product. */
const PRODUCT_FILTER_PATTERN = new RegExp(`^(?:[0-9a-f]{24}|code:[^\\u0000]{0,${String(PRODUCT_CODE_MAX_LENGTH)}})$`);

/**
 * Whether a value may be in the product filter that the server sets for a read that depends on another: the way the dimension `product` names a product (an id, or
 * `code:` and its code).
 *
 * @param value A value read from the result of a first read.
 */
export function isProductFilterValue(value: unknown): value is string {
  return typeof value === 'string' && PRODUCT_FILTER_PATTERN.test(value);
}

/** The condition that keeps the lines of some products: by id, or by code for the lines that have no id (the same rule as the dimension `product`). */
function productCondition(products: readonly string[]): Document {
  const codes = products.filter((product) => product.startsWith('code:')).map((product) => product.slice('code:'.length));
  return {
    $or: [
      { '_lines.pid': { $in: products.filter((product) => !product.startsWith('code:')) } },
      { '_lines.pid': null, '_lines.code': { $in: codes.includes('') ? [...codes, null] : codes } },
    ],
  };
}

/**
 * The conditions on the lines of a query (an allowlist, from validated ids): a line counts when ANY category of its path is one asked for, when it was
 * sent by one of the users asked for, when it is (or is not) a free product, and (`tgm`) when ANY category of its path has a TGM kind or its product type is one of {@link TGM_PRODUCT_TYPES}.
 *
 * @param filters The filters of the request.
 * @param tgmCategoryIds The categories of the catalog that have a TGM kind (all kinds together), used by `filters.tgm`.
 * @returns The conditions to add to the narrowing of the lines (empty when there is none).
 */
export function lineFilter(filters: RequestFilters | undefined, tgmCategoryIds: readonly string[] = []): Document {
  return {
    ...(filters?.tgm === undefined ? {} : { $or: [{ '_lines.cats': { $in: [...tgmCategoryIds] } }, { '_lines.ptype': { $in: [...TGM_PRODUCT_TYPES] } }] }),
    ...(filters?.categories === undefined ? {} : { '_lines.cats': { $in: [...filters.categories] } }),
    ...(filters?.sentBy === undefined ? {} : { '_lines.sentBy': { $in: [...filters.sentBy] } }),
    ...(filters?.freeProduct === undefined ? {} : { '_lines.free': filters.freeProduct === 'only' }),
    ...(filters?.products === undefined ? {} : { $and: [productCondition(filters.products)] }),
  };
}

/**
 * The names of the additive accumulators a query needs, in a stable order (the order of the `a_<name>` fields of its groups).
 *
 * @param query A validated query.
 * @returns The names, from the catalog's accumulators.
 */
export function accumulatorsOf(query: CompiledQuery): string[] {
  return [...new Set(query.measures.flatMap((measure) => measureOf(measure).accumulators))];
}

/**
 * The stages of one query, from the normalized sales to its RAW groups: one document per group key, `{ _id, l_<dimension>?, a_<accumulator>... }`,
 * with the additive sums only (no finalize, no sort, no limit, no `__others__` row, no totals). The groups of several slices add up exactly
 * (`merge.ts`), which then finalizes them with the semantics of the catalog.
 */
function queryStages(query: CompiledQuery, context: DimensionContext, filters?: RequestFilters): Document[] {
  const definitions = query.dimensions.map((name) => {
    const definition = dimensionOf(name);
    return { name, definition, fields: Object.entries(definition.fields(context)) };
  });
  const level = measureOf(query.measures[0] as MeasureName).level;
  const lineLevel = level === 'line';
  const populations = new Set(query.measures.map((measure) => measureOf(measure).population));
  const expansions = new Set(definitions.map(({ definition }) => definition.expansion));
  const stages: Document[] = [];

  if (level === 'document') {
    // the documents of the request are read once for every query: a query keeps only the types of its own measures (never a row of another type)
    stages.push({ $match: { type: { $in: [...new Set(query.measures.map((measure) => measureOf(measure).documentType as DocumentType))] } } });
    if (expansions.has('invoicePayment')) {
      stages.push({ $unwind: '$_pe' });
    } else if (query.measures.some((measure) => measureOf(measure).perEntry === true)) {
      // the entries only feed the per-entry measures: the index lets `invoiceCount` count each invoice once, and a document with no entry is kept (it counts, it sums 0)
      stages.push({ $unwind: { path: '$_pe', includeArrayIndex: '_pi', preserveNullAndEmptyArrays: true } });
    }
  }
  if (lineLevel) {
    stages.push({ $match: { _normal: true } }, { $unwind: '$_lines' }, { $match: { '_lines.excl': false, ...lineFilter(filters, Object.values(context.categories.tgmIds).flat()) } });
  } else if (level === 'sale') {
    if (!populations.has('canceled')) {
      // the parents of split bills only bring their covers: they pass only when the query counts covers
      const withParents = query.measures.some((measure) => measure === 'covers' || measure === 'averagePerCover');
      stages.push({ $match: withParents ? { _canceled: false } : { _normal: true } });
    } else if (!populations.has('normal')) {
      stages.push({ $match: { _canceled: true } });
    }
  }
  if (expansions.has('paymentChannel')) {
    stages.push(
      {
        $addFields: {
          _pc: {
            $filter: {
              input: [
                { k: 'cash', a: '$_cash' },
                { k: 'electronic', a: '$_electronic' },
                { k: 'cheque', a: '$_cheque' },
                { k: 'tickets', a: '$_tickets' },
                { k: 'unpaid', a: '$_unpaid' },
                { k: 'fidelityCredit', a: '$_credit' },
              ],
              cond: { $ne: ['$$this.a', 0] },
            },
          },
        },
      },
      { $unwind: '$_pc' },
    );
  }
  if (expansions.has('specificPayment')) {
    stages.push(
      {
        $addFields: {
          _sp: {
            $map: {
              input: { $filter: { input: { $cond: [{ $isArray: '$specificPayments' }, '$specificPayments', []] }, cond: { $eq: [{ $type: '$$this' }, 'object'] } } },
              as: 's',
              in: { name: { $ifNull: ['$$s.name', null] }, type: { $ifNull: ['$$s.type', null] }, a: { $cond: [{ $isNumber: '$$s.amount' }, '$$s.amount', 0] } },
            },
          },
        },
      },
      { $unwind: '$_sp' },
    );
  }
  if (expansions.has('category')) {
    stages.push({ $unwind: { path: '$_lines.cats', includeArrayIndex: '_cl', preserveNullAndEmptyArrays: true } });
  }

  const keys: Record<string, Expr> = {};
  const labels: Record<string, Expr> = {};
  for (const { name, definition, fields } of definitions) {
    for (const [key, expression] of fields) {
      keys[key] = { $ifNull: [expression, null] };
    }
    if (definition.label !== undefined) {
      labels[`l_${name}`] = { $first: definition.label(context) };
    }
    // copied fields beside the key: the smallest non-null value, the same whatever the order of the lines or the slices
    for (const [key, expression] of Object.entries(definition.extras?.(context) ?? {})) {
      labels[`x_${key}`] = { $min: expression };
    }
  }
  const accumulators = accumulatorsOf(query);
  stages.push({
    $group: {
      _id: query.dimensions.length === 0 ? null : keys,
      ...labels,
      // A sum of the accumulator, or (a distinct one) the set of its values: the sets of the slices are merged by union, never counted here.
      ...Object.fromEntries(
        accumulators.map((name) => [
          `a_${name}`,
          isDistinct(name) ? { $addToSet: DISTINCT_ACCUMULATORS[name] } : { $sum: { $convert: { input: finite(ACCUMULATORS[name] as Expr), to: 'decimal', onError: 0, onNull: 0 } } },
        ]),
      ),
    },
  });

  return stages;
}

/**
 * Compiles the queries of a request into ONE aggregation on the sales: the read of the perimeter first (the `$match` leads both reads of
 * {@link sourceStages}: sales, then the parts of split bills with their parent's lines), the normalization,
 * then one `$facet` with a branch per query; each branch only groups and returns the raw additive sums of every group (see `queryStages`): the
 * finalize, the order, the limit, the `__others__` row and the totals are done by `merge.ts` after the slices of the period are added up.
 * Pure: it builds documents from validated values only, never from client documents.
 *
 * @param input Perimeter (one slice of the period), modality, dimension context and validated queries.
 * @returns The pipeline; its single output document has one key per query id, each holding the raw groups `[{ _id, l_*, a_* }]` (`[]` when no sale matched).
 */
export function compilePipeline(input: CompileInput): Document[] {
  const places = input.calendars.map((calendar) => ({ id: calendar.id, timezone: calendar.timezone, startMinutes: calendar.dayStartMinutes }));
  return [
    ...sourceStages((perimeterMatch(input.calendars, input.um, input.filters?.operators, input.filters?.customers) as { $match: Document }).$match),
    ...normalizationStages(places, input.reference ?? NO_LINE_REFERENCE),
    { $facet: Object.fromEntries(input.queries.map((query) => [query.id, queryStages(query, input.context, input.filters)])) },
  ];
}

/**
 * The `$match` that starts the pipeline of the documents: for each place the half-open interval of its accounting days (places that share the
 * same interval share one clause), the place id in both forms the data may hold, and the types of document read, so the `{ type, placeId, date }` index is used.
 *
 * @param calendars The places of the perimeter; those without an interval are left out.
 * @param types The types of document the queries read.
 * @returns The match document.
 */
export function documentPerimeterMatch(calendars: readonly PlaceCalendar[], types: readonly DocumentType[]): Document {
  return { $match: { $or: placeClauses(calendars).map(({ ids, start, end }) => ({ type: { $in: [...types] }, placeId: { $in: ids }, date: { $gte: start, $lt: end } })) } };
}

/** What {@link compileWinPipeline} needs. */
export interface CompileWinInput {
  /** The places of the perimeter. */
  readonly calendars: readonly PlaceCalendar[];
  /** The queries of the win level (their measures are all of that level). */
  readonly queries: readonly CompiledQuery[];
}

/**
 * The `$match` that starts the pipeline of the winnings: for each place the half-open interval of its accounting days (places that share the
 * same interval share one clause) and the place id in both forms the data may hold, so the `{ placeId, date }` index is used.
 *
 * @param calendars The places of the perimeter; those without an interval are left out.
 * @returns The match document.
 */
export function winPerimeterMatch(calendars: readonly PlaceCalendar[]): Document {
  return { $match: { $or: placeClauses(calendars).map(({ ids, start, end }) => ({ placeId: { $in: ids }, date: { $gte: start, $lt: end } })) } };
}

/**
 * Compiles the win queries of a request into ONE aggregation on `pos_gameswin` of the group: the read of the perimeter, the allowlist projection
 * (`placeId`, `productId`, `amount`, `date` and nothing else), the same accounting day of the places as the sales, then one `$facet` with a branch per query,
 * built exactly like the ones of the sales (the same additive accumulators, so totals and the `__others__` row agree with the rows).
 * Pure: it builds documents from validated values only.
 *
 * @param input Perimeter and validated win queries.
 * @returns The pipeline; its single output document has one key per query id, as {@link compilePipeline}.
 */
export function compileWinPipeline(input: CompileWinInput): Document[] {
  const places = input.calendars.map((calendar) => ({ id: calendar.id, timezone: calendar.timezone, startMinutes: calendar.dayStartMinutes, companyId: calendar.companyId }));
  const context: DimensionContext = { lang: '', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } };
  return [
    winPerimeterMatch(input.calendars),
    { $project: { ...WIN_PROJECTION } },
    ...winNormalizationStages(places),
    { $facet: Object.fromEntries(input.queries.map((query) => [query.id, queryStages(query, context)])) },
  ];
}

/** What {@link compileLogPipeline} needs. */
export interface CompileLogInput {
  /** The places of the perimeter. */
  readonly calendars: readonly PlaceCalendar[];
  /** The queries of the log level (their measures are all of that level). */
  readonly queries: readonly CompiledQuery[];
  /** The operators asked for (user ids as hex text): only the logs of their operations are read. */
  readonly operators?: readonly string[] | undefined;
}

/**
 * The `$match` that starts the pipeline of the logs of the rooms: for each place the half-open interval of its accounting days (places that share the
 * same interval share one clause) and the place id in both forms the data may hold, so the `{ placeId, date }` index is used; the user of the log, when operators are asked for.
 *
 * @param calendars The places of the perimeter; those without an interval are left out.
 * @param operators The operators asked for (user ids as hex text).
 * @returns The match document.
 */
export function logPerimeterMatch(calendars: readonly PlaceCalendar[], operators?: readonly string[]): Document {
  const { $match } = winPerimeterMatch(calendars) as { $match: Document };
  return { $match: operators === undefined ? $match : { ...$match, userId: { $in: operators.flatMap((id) => [ObjectId.createFromHexString(id), id]) } } };
}

/**
 * Compiles the log queries of a request into ONE aggregation on `logs_rooms` of the group: the read of the perimeter, the allowlist projection
 * ({@link LOG_PROJECTION}: the operation, the product, the totals and the table status, plus whether any product of the checkout was sent, computed in that stage), the
 * same accounting day of the places as the sales, then one `$facet` with a branch per query, built exactly like the ones of the sales (the same additive accumulators).
 * Pure: it builds documents from validated values only.
 *
 * @param input Perimeter, operators and validated log queries.
 * @returns The pipeline; its single output document has one key per query id, as {@link compilePipeline}.
 */
export function compileLogPipeline(input: CompileLogInput): Document[] {
  const places = input.calendars.map((calendar) => ({ id: calendar.id, timezone: calendar.timezone, startMinutes: calendar.dayStartMinutes, companyId: calendar.companyId }));
  const context: DimensionContext = { lang: '', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } };
  return [
    logPerimeterMatch(input.calendars, input.operators),
    { $project: { ...LOG_PROJECTION } },
    ...logNormalizationStages(places),
    { $facet: Object.fromEntries(input.queries.map((query) => [query.id, queryStages(query, context)])) },
  ];
}

/** What {@link compileDocumentPipeline} needs. */
export interface CompileDocumentInput {
  /** The places of the perimeter. */
  readonly calendars: readonly PlaceCalendar[];
  /** The queries of the document level (their measures are all of that level). */
  readonly queries: readonly CompiledQuery[];
}

/**
 * Compiles the document queries of a request into ONE aggregation on the documents of the group: the read of the perimeter (only the types of
 * document the queries need), the allowlist projection, the same accounting day of the places as the sales, then one `$facet` with a branch per query,
 * built exactly like the ones of the sales (the same additive accumulators, so totals and the `__others__` row agree with the rows).
 * Pure: it builds documents from validated values only.
 *
 * @param input Perimeter and validated document queries.
 * @returns The pipeline; its single output document has one key per query id, as {@link compilePipeline}.
 */
export function compileDocumentPipeline(input: CompileDocumentInput): Document[] {
  const places = input.calendars.map((calendar) => ({ id: calendar.id, timezone: calendar.timezone, startMinutes: calendar.dayStartMinutes }));
  const types = [...new Set(input.queries.flatMap((query) => query.measures.map((measure) => measureOf(measure).documentType as DocumentType)))];
  const context: DimensionContext = { lang: '', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } };
  return [
    documentPerimeterMatch(input.calendars, types),
    { $project: { ...DOCUMENT_PROJECTION } },
    ...documentNormalizationStages(places),
    { $facet: Object.fromEntries(input.queries.map((query) => [query.id, queryStages(query, context)])) },
  ];
}
