import type { CustomerData } from '../auth/internal-token.ts';
import { PERIODS } from '../semantic/accounting-day.ts';
import { REFERENCES } from '../semantic/reference-period.ts';
import { DIMENSION_NAMES, MEASURE_NAMES } from '../semantic/catalog.ts';
import { MAX_LIMIT } from '../semantic/compile.ts';
import { MAX_PLACES } from '../semantic/scope.ts';
import { MAX_DIMENSIONS, MAX_FILTER_CATEGORIES, MAX_FILTER_CUSTOMERS, MAX_FILTER_USERS, MAX_MEASURES, MAX_QUERIES, QUERY_ID } from '../semantic/query.schema.ts';
import { VIEWS } from '../views/registry.ts';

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
  /** Body of `POST /internal/v1/views`: one schema per view (`oneOf`), from the registry of the views. */
  readonly view: JsonSchema;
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

/** The filters of a query request; the filter `customers` only for a token that reads data of the customers. */
function filtersSchema(customerData: CustomerData): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      categories: idList(MAX_FILTER_CATEGORIES, 'Category ids (line measures only).'),
      operators: idList(MAX_FILTER_USERS, 'Operator user ids.'),
      ...(customerData === 'full' ? { customers: idList(MAX_FILTER_CUSTOMERS, 'Customer ids (sale and line levels).') } : {}),
      sentBy: idList(MAX_FILTER_USERS, 'User ids who sent the lines (line measures only).'),
      freeProduct: { type: 'string', enum: ['only', 'exclude'], description: 'Free-product lines only, or none of them (line measures only).' },
      tgm: { type: 'boolean', const: true, description: 'Tobacco, games and monopoly only.' },
    },
  };
}

/** The `queries` property: the queries of a request, the enums of the measures and dimensions come from the catalog (without the dimension `customer` for a token that never reads data of the customers). */
function queriesSchema(customerData: CustomerData): JsonSchema {
  const dimensions = DIMENSION_NAMES.filter((name) => customerData === 'full' || name !== 'customer');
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
        dimensions: { type: 'array', maxItems: MAX_DIMENSIONS, uniqueItems: true, items: { type: 'string', enum: dimensions } },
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
 * The body of a named view: one schema per view of the registry. A view of one period (or by reference) takes a perimeter without filters (the view fixes them);
 * a view of two sides takes `a` and `b`, each a perimeter with the filters the view allows. The option of the raw results of the backoffice page is not published.
 *
 * @param reference The schema of `reference`.
 * @returns The schema of the body.
 */
function viewSchema(reference: JsonSchema): JsonSchema {
  const perimeter = perimeterProperties();
  return {
    oneOf: VIEWS.map((view): JsonSchema => {
      const base = { view: { type: 'string', const: view.id, description: view.title.en }, params: view.params.jsonSchema };
      if (view.sides === 'two') {
        const filters: JsonSchema = { type: 'object', additionalProperties: false, properties: Object.fromEntries(view.filters.allowed.map((name) => [name, idList(MAX_FILTER_USERS, 'Operator user ids.')])) };
        const side: JsonSchema = { type: 'object', additionalProperties: false, properties: { ...perimeter, filters }, description: 'A perimeter: period (or from/to), hours, places and operators.' };
        return { type: 'object', additionalProperties: false, required: ['view', 'a', 'b'], properties: { ...base, a: { ...side, properties: { ...perimeter, filters, reference } }, b: side } };
      }
      if (view.sides === 'today') {
        // the days, the hours and the references are fixed by the view: the client gives only the places
        return { type: 'object', additionalProperties: false, required: ['view'], properties: { ...base, places: perimeter['places'] as JsonSchema } };
      }
      const asked = view.sides === 'reference' || (view.sides === 'one' && view.reference === 'optional');
      const description = view.sides === 'reference' ? 'The reference period the period is compared with: the period right before (`previous`) or the same one a year earlier (`previousYear`), resolved per place.' : 'Optional: the reference period (the period right before, `previous`, or the same one a year earlier, `previousYear`, resolved per place) the view is also computed for: its result is then `referenceResult`.';
      return {
        type: 'object',
        additionalProperties: false,
        required: view.sides === 'reference' ? ['view', 'reference'] : ['view'],
        properties: { ...base, ...perimeter, ...(asked ? { reference: { ...reference, description } } : {}) },
      };
    }),
  };
}

/**
 * The JSON Schemas of the request bodies (query, comparison, advanced report, named view), built from the catalog so the enums of measures and dimensions never drift.
 * They describe the shape only (names, types, limits); the combination rules between measures, dimensions and filters are in the description of the catalog.
 * The backend mirrors them in its MCP tool schemas.
 *
 * @param customerData What the token may read about the customers: with `aggregate` the dimension `customer` is not in the enums and the filter `customers` is not in the filters, in any body.
 * @returns The schemas, plain data (draft 2020-12 compatible keywords).
 */
export function buildBodySchemas(customerData: CustomerData): BodySchemas {
  const queries = queriesSchema(customerData);
  const perimeter = { ...perimeterProperties(), filters: filtersSchema(customerData) };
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
        filters: { type: 'object', additionalProperties: false, properties: { operators: idList(MAX_FILTER_USERS, 'Operator user ids.'), ...(customerData === 'full' ? { customers: idList(MAX_FILTER_CUSTOMERS, 'Customer ids.') } : {}) } },
        days: { type: 'boolean', default: false, description: 'Blocks of every place and day (at most 62 days).' },
        categories: { type: 'boolean', default: false, description: 'Categories table of every place.' },
        products: { type: 'boolean', default: false, description: 'Products table of every place.' },
        logs: { type: 'boolean', default: false, description: 'Summary of the room logs of every place.' },
      },
    },
    view: viewSchema(reference),
  };
}
