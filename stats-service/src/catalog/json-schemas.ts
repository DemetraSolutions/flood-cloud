import { PERIODS } from '../semantic/accounting-day.ts';
import { REFERENCES } from '../semantic/reference-period.ts';
import { DIMENSION_NAMES, MEASURE_NAMES } from '../semantic/catalog.ts';
import { MAX_LIMIT } from '../semantic/compile.ts';
import { MAX_PLACES } from '../semantic/scope.ts';
import { MAX_DIMENSIONS, MAX_FILTER_CATEGORIES, MAX_FILTER_CUSTOMERS, MAX_FILTER_USERS, MAX_MEASURES, MAX_QUERIES, QUERY_ID } from '../semantic/query.schema.ts';

/** A JSON Schema fragment (plain data, ready to be serialized). */
export type JsonSchema = Readonly<Record<string, unknown>>;

/** The JSON Schemas of the three request bodies a client composes. */
export interface BodySchemas {
  /** Body of `POST /internal/v1/query`. */
  readonly query: JsonSchema;
  /** Body of `POST /internal/v1/compare`. */
  readonly compare: JsonSchema;
  /** Body of `POST /internal/v1/advanced-report`. */
  readonly advancedReport: JsonSchema;
}

const OBJECT_ID = '^[0-9a-f]{24}$';
const idList = (max: number, description: string): JsonSchema => ({ type: 'array', minItems: 1, maxItems: max, uniqueItems: true, items: { type: 'string', pattern: OBJECT_ID }, description });

/** The properties every perimeter shares: period, hours, places. */
function perimeterProperties(): Record<string, JsonSchema> {
  return {
    from: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'First accounting day (YYYY-MM-DD), inclusive. With `to`; excludes `period`.' },
    to: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Last accounting day (YYYY-MM-DD), inclusive; at most 366 days after `from`.' },
    period: { type: 'string', enum: [...PERIODS], description: 'Relative period resolved per place. Excludes `from` and `to`.' },
    fromTime: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'Local start time (HH:MM) of every day.' },
    toTime: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'Local end time (HH:MM) of every day.' },
    places: idList(MAX_PLACES, 'Place ids, a subset of the accessible ones; absent = all.'),
  };
}

/** The filters of a query request. */
function filtersSchema(): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      categories: idList(MAX_FILTER_CATEGORIES, 'Category ids (line measures only).'),
      operators: idList(MAX_FILTER_USERS, 'Operator user ids.'),
      customers: idList(MAX_FILTER_CUSTOMERS, 'Customer ids (sale and line levels).'),
      sentBy: idList(MAX_FILTER_USERS, 'User ids who sent the lines (line measures only).'),
      freeProduct: { type: 'string', enum: ['only', 'exclude'], description: 'Free-product lines only, or none of them (line measures only).' },
      tgm: { type: 'boolean', const: true, description: 'Tobacco, games and monopoly only.' },
    },
  };
}

/** The `queries` property: the queries of a request, the enums of the measures and dimensions come from the catalog. */
function queriesSchema(): JsonSchema {
  return {
    type: 'array',
    minItems: 1,
    maxItems: MAX_QUERIES,
    description: 'The queries, each with measures of ONE level. Call describe_catalog for the rules.',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'measures'],
      properties: {
        id: { type: 'string', pattern: QUERY_ID.source, description: 'Unique id of the query inside the request.' },
        measures: { type: 'array', minItems: 1, maxItems: MAX_MEASURES, uniqueItems: true, items: { type: 'string', enum: [...MEASURE_NAMES] } },
        dimensions: { type: 'array', maxItems: MAX_DIMENSIONS, uniqueItems: true, items: { type: 'string', enum: [...DIMENSION_NAMES] } },
        limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, default: MAX_LIMIT, description: 'Most rows; the rest is summed in the `__others__` row.' },
        sort: {
          type: 'object',
          additionalProperties: false,
          required: ['measure', 'direction'],
          properties: { measure: { type: 'string', enum: [...MEASURE_NAMES], description: 'One of the measures of the query.' }, direction: { type: 'string', enum: ['asc', 'desc'] } },
        },
      },
    },
  };
}

/**
 * The JSON Schemas of the three request bodies (query, comparison, advanced report), built from the catalog so the enums of measures and dimensions never drift.
 * They describe the shape only (names, types, limits); the combination rules between measures, dimensions and filters are in the description of the catalog.
 * The backend mirrors them in its MCP tool schemas.
 *
 * @returns The schemas, plain data (draft 2020-12 compatible keywords).
 */
export function buildBodySchemas(): BodySchemas {
  const queries = queriesSchema();
  const perimeter = { ...perimeterProperties(), filters: filtersSchema() };
  const side: JsonSchema = { type: 'object', additionalProperties: false, properties: perimeter, description: 'A perimeter: period (or from/to), hours, places and filters.' };
  // side A may refer to the period of side B instead of having its own
  const reference: JsonSchema = { type: 'string', enum: [...REFERENCES], description: 'Side A only, instead of `period`, `from` and `to`: the period right before B (`previous`) or the same one a year earlier (`previousYear`), resolved per place.' };
  const sideA: JsonSchema = { ...side, properties: { ...perimeter, reference } };
  return {
    query: { type: 'object', additionalProperties: false, required: ['queries'], properties: { ...perimeter, queries } },
    compare: { type: 'object', additionalProperties: false, required: ['a', 'b', 'queries'], properties: { a: sideA, b: side, queries } },
    advancedReport: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ...perimeterProperties(),
        filters: { type: 'object', additionalProperties: false, properties: { operators: idList(MAX_FILTER_USERS, 'Operator user ids.'), customers: idList(MAX_FILTER_CUSTOMERS, 'Customer ids.') } },
        days: { type: 'boolean', default: false, description: 'Blocks of every place and day (at most 62 days).' },
        categories: { type: 'boolean', default: false, description: 'Categories table of every place.' },
        products: { type: 'boolean', default: false, description: 'Products table of every place.' },
        logs: { type: 'boolean', default: false, description: 'Summary of the room logs of every place.' },
      },
    },
  };
}
