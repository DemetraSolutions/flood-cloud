import type { CustomerData } from '../auth/internal-token.ts';
import { MAX_PAGE_DAYS, MAX_PAGE_PLACE_DAYS } from '../advanced/execute.ts';
import { PERIODS, PERIOD_MAX_DAYS } from '../semantic/accounting-day.ts';
import type { PeriodName } from '../semantic/accounting-day.ts';
import { DIMENSIONS, DIMENSION_NAMES, MEASURES, MEASURE_NAMES, extraFieldsOf, isDistinct } from '../semantic/catalog.ts';
import type { DimensionContext, DimensionDefinition, DimensionName, Level, MeasureDefinition, MeasureName } from '../semantic/catalog.ts';
import { MAX_LIMIT, OTHERS } from '../semantic/compile.ts';
import { MAX_PLACES } from '../semantic/scope.ts';
import { MAX_DIMENSIONS, MAX_FILTER_CATEGORIES, MAX_FILTER_CUSTOMERS, MAX_FILTER_USERS, MAX_MEASURES, MAX_PERIOD_DAYS, MAX_QUERIES, QUERY_ID } from '../semantic/query.schema.ts';
import { VIEWS } from '../views/registry.ts';
import type { ViewDefinition } from '../views/registry-types.ts';
import { DERIVED_COLUMNS } from './derived.ts';
import type { DerivedColumnDescription } from './derived.ts';
import { buildBodySchemas } from './json-schemas.ts';
import type { BodySchemas, JsonSchema } from './json-schemas.ts';
import { AGGREGATE_RULE_TEXTS, DIMENSION_TEXTS, FILTER_TEXTS, GENERAL_TEXTS, LEVEL_TEXTS, MEASURE_TEXTS, RULE_TEXTS } from './texts.ts';
import type { MeasureKind } from './texts.ts';

/** The language of the descriptions: Italian, or English for every other language of the token. */
export type DescriptionLang = 'it' | 'en';

/** One level of the layer. */
export interface LevelDescription {
  readonly name: Level;
  readonly description: string;
  /** The measures of the level. */
  readonly measures: readonly MeasureName[];
  /** The dimensions a query of this level may use. */
  readonly dimensions: readonly DimensionName[];
}

/** One measure. */
export interface MeasureDescription {
  readonly name: MeasureName;
  readonly level: Level;
  readonly kind: MeasureKind;
  /** `true` when the rows add up to the total (sums); `false` for ratios and distinct counts, whose total is computed on the whole. */
  readonly additive: boolean;
  /** `canceled` measures read only canceled sales and cannot share a query with `normal` ones. */
  readonly population: 'normal' | 'canceled';
  /** The dimension that gives the measure its meaning, when it has one. */
  readonly requiresDimension?: DimensionName;
  /** The type of fiscal document it reads (document level). */
  readonly documentType?: 'credit-note' | 'invoice';
  /** Whether a dimension that multiplies a sale (`paymentChannel`, `specificPayment`, `invoicePaymentMethod`) may be used with it. */
  readonly safeWithExpandingDimensions: boolean;
  readonly description: string;
}

/** One dimension. */
export interface DimensionDescription {
  readonly name: DimensionName;
  /** The level that owns it. */
  readonly level: Level;
  /** The levels of the measures it may be used with. */
  readonly allowedLevels: readonly Level[];
  readonly temporal: boolean;
  /** Whether rows carry a `<name>Label` with a readable name. */
  readonly labelled: boolean;
  /** Whether it multiplies a sale into several rows (limits the measures it goes with). */
  readonly expandsSales: boolean;
  /** The fields a row gets for it (the first is the value). */
  readonly fields: readonly string[];
  /** Only with the measures of this type of document. */
  readonly documentType?: 'credit-note' | 'invoice';
  readonly description: string;
  /** The values of a coded dimension with their meaning. */
  readonly values?: ReadonlyArray<{ readonly value: string | number | null; readonly description: string }>;
}

/** One filter of a request. */
export interface FilterDescription {
  readonly name: 'categories' | 'operators' | 'customers' | 'sentBy' | 'freeProduct' | 'tgm';
  readonly shape: { readonly type: 'ids'; readonly min: 1; readonly max: number; readonly format: 'objectId (24 lowercase hex)' } | { readonly type: 'enum'; readonly values: readonly string[] } | { readonly type: 'boolean'; readonly values: readonly [true] };
  /** The levels of the queries it may be used with. */
  readonly levels: readonly Level[];
  readonly description: string;
}

/** One named view (`POST /internal/v1/views`): what it computes, its sides, its parameters and the guides that explain it. */
export interface ViewDescription {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** `one`: one period; `reference`: the period against its reference (`reference`); `two`: two free sides `a` and `b`; `today`: the day in progress against the same weekday of the weeks before, whose days the server fixes (only `places`). */
  readonly sides: 'one' | 'reference' | 'two' | 'today';
  /** Whether the request may carry a `reference` (the period the view is also computed for, as `referenceResult`): `required` for a view by reference, `optional` for a view of one period that admits it, `none` otherwise. */
  readonly reference: 'none' | 'optional' | 'required';
  /** JSON Schema of `params`. */
  readonly params: JsonSchema;
  /** Ids of the guides (`GET /internal/v1/guides`) that explain it. */
  readonly guides: readonly string[];
}

/** The whole answer of `POST /internal/v1/catalog`. */
export interface CatalogDescription {
  readonly lang: DescriptionLang;
  readonly summary: string;
  /** How a query answer is shaped. */
  readonly answer: string;
  readonly levels: readonly LevelDescription[];
  readonly measures: readonly MeasureDescription[];
  readonly dimensions: readonly DimensionDescription[];
  readonly filters: readonly FilterDescription[];
  readonly request: {
    readonly period: { readonly description: string; readonly relativePeriods: ReadonlyArray<{ readonly name: PeriodName; readonly maxDays: number }>; readonly maxDays: number; readonly dayFormat: 'YYYY-MM-DD'; readonly timeFormat: 'HH:MM' };
    readonly places: { readonly description: string; readonly max: number };
    readonly limits: { readonly maxQueries: number; readonly maxMeasuresPerQuery: number; readonly maxDimensionsPerQuery: number; readonly maxRowsPerQuery: number; readonly queryIdPattern: string; readonly advancedReportMaxDays: number; readonly advancedReportMaxPlaceDays: number };
    /** The value of every dimension in the row that sums the rows beyond the limit. */
    readonly othersValue: string;
    /** The combination rules; `code` is the `issue` of the `422 VALIDATION_ERROR` a violation produces. */
    readonly rules: ReadonlyArray<{ readonly code: string; readonly description: string }>;
  };
  /** The three request bodies in short (their JSON Schemas are in `schemas`). */
  readonly bodies: { readonly query: string; readonly compare: string; readonly advancedReport: string };
  /** The named views computed by the server (their body is `schemas.view`). */
  readonly views: readonly ViewDescription[];
  /** The computed columns of the tables (a ratio of two measures of a row): the only definition of them. */
  readonly derivedColumns: readonly DerivedColumnDescription[];
  /** JSON Schemas of the bodies (enums of measures and dimensions from this same catalog). */
  readonly schemas: BodySchemas;
}

/** Only the names are read of the context: the fields of a dimension do not depend on the group. */
const NAMES_CONTEXT: DimensionContext = { lang: '', timeSlots: [], categories: { foodIds: [], beverageIds: [], tgmIds: {} } };

/** Whether a view takes a `reference`: required by a view by reference, optional for a view of one period that admits it, never otherwise. */
function referenceOf(view: ViewDefinition): ViewDescription['reference'] {
  if (view.sides === 'reference') {
    return 'required';
  }
  return view.sides === 'one' ? view.reference : 'none';
}

/**
 * The language of the descriptions for a language of the token.
 *
 * @param lang The two-letter language of the token.
 * @returns `it` for Italian, `en` for anything else.
 */
export function descriptionLang(lang: string): DescriptionLang {
  return lang === 'it' ? 'it' : 'en';
}

/**
 * A measure adds up across rows when it is a sum: neither a ratio (its formula divides) nor a distinct count (a set of customers).
 *
 * @param definition The measure of the catalog.
 * @returns Whether the rows add up to the total.
 */
function isAdditive(definition: MeasureDefinition): boolean {
  return !definition.accumulators.some(isDistinct) && !JSON.stringify(definition.finalize((name) => `$${name}`)).includes('$divide');
}

/**
 * The levels whose measures a dimension may be used with, the same rules the query validation applies.
 *
 * @param definition The dimension of the catalog.
 * @returns The levels.
 */
function allowedLevels(definition: DimensionDefinition): Level[] {
  if (definition.level !== 'sale') {
    return [definition.level];
  }
  // a sale dimension that multiplies the sale does not go with line measures; the others are shared with the lines, and some with the documents, winnings and logs
  const levels: Level[] = definition.expansion === undefined ? ['sale', 'line'] : ['sale'];
  for (const level of ['document', 'win', 'log'] as const) {
    if (definition[level] === true) {
      levels.push(level);
    }
  }
  return levels;
}

const describeMeasure = (name: MeasureName, lang: DescriptionLang): MeasureDescription => {
  const definition: MeasureDefinition = MEASURES[name];
  return {
    name,
    level: definition.level,
    kind: MEASURE_TEXTS[name].kind,
    additive: isAdditive(definition),
    population: definition.population,
    ...(definition.requires === undefined ? {} : { requiresDimension: definition.requires as DimensionName }),
    ...(definition.documentType === undefined ? {} : { documentType: definition.documentType }),
    safeWithExpandingDimensions: definition.expansionSafe === true,
    description: MEASURE_TEXTS[name].text[lang],
  };
};

const describeDimension = (name: DimensionName, lang: DescriptionLang): DimensionDescription => {
  const definition: DimensionDefinition = DIMENSIONS[name];
  const { text, values } = DIMENSION_TEXTS[name];
  return {
    name,
    level: definition.level,
    allowedLevels: allowedLevels(definition),
    temporal: definition.temporal === true,
    labelled: definition.label !== undefined || definition.namedBy !== undefined,
    expandsSales: definition.expansion !== undefined,
    fields: [...Object.keys(definition.fields(NAMES_CONTEXT)), ...extraFieldsOf(name)],
    ...(definition.documentType === undefined ? {} : { documentType: definition.documentType }),
    description: text[lang],
    ...(values === undefined ? {} : { values: values.map((entry) => ({ value: entry.value, description: entry.text[lang] })) }),
  };
};

/**
 * Describes the semantic layer: levels, measures, dimensions, filters, the rules of a request and the JSON Schemas of the request bodies. The structure comes from the
 * catalog code itself (levels, additivity, the dimension a measure requires, where a dimension may be used, limits) and the texts from {@link MEASURE_TEXTS},
 * {@link DIMENSION_TEXTS} and the other tables of `texts.ts`; a test checks that every name of the catalog has its text, so nothing is described twice by hand.
 *
 * @param lang The language of the token (`it` gives Italian, any other gives English).
 * @param customerData What the token may read about the customers: with `aggregate` the description has no dimension `customer`, no filter `customers`, and the texts and schemas never mention them.
 * @returns The description, plain data.
 */
export function describeCatalog(lang: string, customerData: CustomerData): CatalogDescription {
  const language = descriptionLang(lang);
  const full = customerData === 'full';
  const measures = MEASURE_NAMES.map((name) => describeMeasure(name, language));
  const dimensions = DIMENSION_NAMES.filter((name) => full || name !== 'customer').map((name) => describeDimension(name, language));
  const levels = (Object.keys(LEVEL_TEXTS) as Level[]).map((name) => ({
    name,
    description: LEVEL_TEXTS[name][language],
    measures: measures.filter((measure) => measure.level === name).map((measure) => measure.name),
    dimensions: dimensions.filter((dimension) => dimension.allowedLevels.includes(name)).map((dimension) => dimension.name),
  }));
  const filter = (name: FilterDescription['name'], shape: FilterDescription['shape'], filterLevels: readonly Level[]): FilterDescription => ({ name, shape, levels: filterLevels, description: FILTER_TEXTS[name][language] });
  const ids = (max: number): FilterDescription['shape'] => ({ type: 'ids', min: 1, max, format: 'objectId (24 lowercase hex)' });
  return {
    lang: language,
    summary: GENERAL_TEXTS.summary[language],
    answer: GENERAL_TEXTS.answer[language],
    levels,
    measures,
    dimensions,
    filters: [
      filter('categories', ids(MAX_FILTER_CATEGORIES), ['line']),
      filter('operators', ids(MAX_FILTER_USERS), ['sale', 'line', 'log']),
      ...(full ? [filter('customers', ids(MAX_FILTER_CUSTOMERS), ['sale', 'line'])] : []),
      filter('sentBy', ids(MAX_FILTER_USERS), ['line']),
      filter('freeProduct', { type: 'enum', values: ['only', 'exclude'] }, ['line']),
      filter('tgm', { type: 'boolean', values: [true] }, ['line', 'win']),
    ],
    request: {
      period: { description: GENERAL_TEXTS.period[language], relativePeriods: PERIODS.map((name) => ({ name, maxDays: PERIOD_MAX_DAYS[name] })), maxDays: MAX_PERIOD_DAYS, dayFormat: 'YYYY-MM-DD', timeFormat: 'HH:MM' },
      places: { description: GENERAL_TEXTS.places[language], max: MAX_PLACES },
      limits: {
        maxQueries: MAX_QUERIES,
        maxMeasuresPerQuery: MAX_MEASURES,
        maxDimensionsPerQuery: MAX_DIMENSIONS,
        maxRowsPerQuery: MAX_LIMIT,
        queryIdPattern: QUERY_ID.source,
        advancedReportMaxDays: MAX_PAGE_DAYS,
        advancedReportMaxPlaceDays: MAX_PAGE_PLACE_DAYS,
      },
      othersValue: OTHERS,
      rules: Object.entries(RULE_TEXTS).map(([code, text]) => ({ code, description: (full ? text : (AGGREGATE_RULE_TEXTS[code] ?? text))[language] })),
    },
    bodies: { query: GENERAL_TEXTS.query[language], compare: GENERAL_TEXTS.compare[language], advancedReport: (full ? GENERAL_TEXTS.advancedReport : GENERAL_TEXTS.advancedReportAggregate)[language] },
    views: VIEWS.map((view) => ({ id: view.id, title: view.title[language], description: view.description[language], sides: view.sides, reference: referenceOf(view), params: view.params.jsonSchema, guides: view.guides })),
    derivedColumns: DERIVED_COLUMNS.map(({ id, of, per, plus, kind }) => ({ id, of, per, ...(plus === undefined ? {} : { plus }), kind })),
    schemas: buildBodySchemas(customerData),
  };
}
