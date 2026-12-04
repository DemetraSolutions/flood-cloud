import type { CustomerData } from '../auth/internal-token.ts';
import { HttpError } from '../http/errors.ts';
import type { ErrorDetail } from '../http/errors.ts';
import type { CompiledQuery } from '../semantic/compile.ts';
import { parseQueryRequest } from '../semantic/query.schema.ts';
import type { QueryRequest } from '../semantic/query.schema.ts';
import type { ReportChartKind } from './model.ts';

/** The file formats an export writes. */
export const EXPORT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
/** A file format of an export. */
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** The kinds of chart an export draws. */
export const CHART_KINDS: readonly ReportChartKind[] = ['line', 'bar', 'bar-horizontal', 'pie', 'heatmap'];

/** Longest title of a report or of a section, in characters. */
export const MAX_TITLE_CHARS = 120;
/** Longest header of a column, in characters. */
export const MAX_LABEL_CHARS = 60;
/** Longest key or value of a column's `values`, in characters. */
export const MAX_VALUE_CHARS = 80;
/** Most entries of a column's `values`. */
export const MAX_VALUES = 100;
/** Most sections in a report. */
export const MAX_SECTIONS = 10;
/** Most columns in a section. */
export const MAX_COLUMNS = 20;
/** Most measures of a chart. */
export const MAX_CHART_MEASURES = 6;

/** One column of a section as the client described it. */
export interface ColumnSpec {
  /** A dimension or a measure of the query of the section. */
  readonly key: string;
  readonly label: string;
  /** Text to show for the raw values of a dimension. */
  readonly values?: Readonly<Record<string, string>> | undefined;
  /** Text to show for a null value of a dimension, instead of the generic one of the language. */
  readonly none?: string | undefined;
  /** Text to show for a value that is not null but has no `values` entry and no label (a customer whose name is encrypted, a game gone from the catalog): a file never prints a raw id. */
  readonly unnamed?: string | undefined;
  /** A ratio column: `numerator / denominator` of two measures of the query, per row and for the totals (the key is the id of the column, not a name of the query). */
  readonly ratio?: { readonly numerator: string; readonly denominator: string } | undefined;
  /** Ratio column: the value is multiplied by 100. */
  readonly percent?: boolean | undefined;
  /** Measure column: the cell is empty ("–") when this measure of the query is 0 on the row. */
  readonly emptyWhen?: string | undefined;
  /** Measure column: the text of the cell gets the suffix "partial" when `base` is below `whole` (the number stays). */
  readonly partialWhen?: { readonly base: string; readonly whole: string } | undefined;
}

/** The fields of a row that a column may show besides the dimensions and the measures (an allowlist), with the dimension that returns each one. */
export const FIELD_COLUMNS: Readonly<Record<string, string>> = Object.freeze({ productCode: 'product', productName: 'product' });

/** The id of a ratio column. */
export const RATIO_KEY = /^[a-z][A-Za-z0-9]{0,39}$/;

/** The chart of a section as the client described it. */
export interface ChartSpec {
  readonly kind: ReportChartKind;
  readonly measures: readonly string[];
  readonly stacked: boolean;
}

/** One section as the client described it. */
export interface SectionSpec {
  /** The id of a query of the request. */
  readonly query: string;
  readonly title: string;
  readonly columns: readonly ColumnSpec[];
  readonly totals: boolean;
  readonly chart?: ChartSpec | undefined;
}

/** The closed description of a report. */
export interface ReportSpec {
  readonly title: string;
  readonly sections: readonly SectionSpec[];
}

/** The validated body of `POST /internal/v1/export`. */
export interface ExportRequest {
  readonly format: ExportFormat;
  /** Exactly the body of the statistics query. */
  readonly query: QueryRequest;
  readonly report: ReportSpec;
}

const REQUEST_KEYS = ['format', 'query', 'report'];
const REPORT_KEYS = ['title', 'sections'];
const SECTION_KEYS = ['query', 'title', 'columns', 'totals', 'chart'];
const COLUMN_KEYS = ['key', 'label', 'values', 'none', 'unnamed', 'ratio', 'percent', 'emptyWhen', 'partialWhen'];
const CHART_KEYS = ['kind', 'measures', 'stacked'];
/** C0 and C1 control characters, the directional marks and embeddings (U+200E, U+200F, U+202A-U+202E, U+2066-U+2069) and the line and paragraph separators. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reports the keys of an object that are not allowed. */
function unknownKeys(object: Record<string, unknown>, allowed: readonly string[], path: string, issues: ErrorDetail[]): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      issues.push({ field: `${path}.${key.slice(0, 64)}`, issue: 'unknown' });
    }
  }
}

/** Reads a text of 1 to `max` characters without control characters; reports one issue and returns `null` otherwise. */
function readText(value: unknown, max: number, path: string, issues: ErrorDetail[]): string | null {
  if (typeof value !== 'string') {
    issues.push({ field: path, issue: 'type' });
    return null;
  }
  if (value.length < 1 || value.length > max) {
    issues.push({ field: path, issue: 'size' });
    return null;
  }
  if (CONTROL.test(value)) {
    issues.push({ field: path, issue: 'format' });
    return null;
  }
  return value;
}

/** Reads a list of objects of 1 to `max` entries; reports one issue and returns an empty list otherwise. */
function readList(value: unknown, max: number, path: string, issues: ErrorDetail[]): unknown[] {
  if (!Array.isArray(value)) {
    issues.push({ field: path, issue: 'type' });
    return [];
  }
  if (value.length < 1 || value.length > max) {
    issues.push({ field: path, issue: 'size' });
    return [];
  }
  return value;
}

/** What the queries of the request offer to the sections. */
type QueryIndex = ReadonlyMap<string, CompiledQuery>;

/** Reads the `values` of a dimension column. */
function readValues(value: unknown, path: string, issues: ErrorDetail[]): Record<string, string> | undefined {
  if (!isObject(value)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const entries = Object.entries(value);
  if (entries.length < 1 || entries.length > MAX_VALUES) {
    issues.push({ field: path, issue: 'size' });
    return undefined;
  }
  const shownValues: Array<readonly [string, string]> = [];
  const before = issues.length;
  for (const [raw, text] of entries) {
    if (raw.length < 1 || raw.length > MAX_VALUE_CHARS) {
      issues.push({ field: path, issue: 'size' });
    } else if (CONTROL.test(raw)) {
      issues.push({ field: path, issue: 'format' });
    }
    const shown = readText(text, MAX_VALUE_CHARS, `${path}.${raw}`, issues);
    if (shown !== null) {
      shownValues.push([raw, shown]);
    }
  }
  // `fromEntries` defines properties: a key such as `__proto__` stays an ordinary entry.
  return issues.length > before ? undefined : Object.fromEntries(shownValues);
}

/** Reads the name of a measure of the query. */
function readMeasure(value: unknown, path: string, query: CompiledQuery | undefined, issues: ErrorDetail[]): string | null {
  if (typeof value !== 'string') {
    issues.push({ field: path, issue: 'type' });
    return null;
  }
  if (query !== undefined && !query.measures.includes(value as never)) {
    issues.push({ field: path, issue: 'notInQuery' });
    return null;
  }
  return value;
}

/** Reads an object of two measures of the query. */
function readPair(value: unknown, names: readonly [string, string], path: string, query: CompiledQuery | undefined, issues: ErrorDetail[]): [string, string] | undefined {
  if (!isObject(value)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const before = issues.length;
  unknownKeys(value, names, path, issues);
  const first = readMeasure(value[names[0]], `${path}.${names[0]}`, query, issues);
  const second = readMeasure(value[names[1]], `${path}.${names[1]}`, query, issues);
  return issues.length > before ? undefined : [first as string, second as string];
}

/** Reads and checks one column. */
function readColumn(value: unknown, path: string, query: CompiledQuery | undefined, keys: Set<string>, issues: ErrorDetail[]): ColumnSpec | null {
  if (!isObject(value)) {
    issues.push({ field: path, issue: 'type' });
    return null;
  }
  const before = issues.length;
  unknownKeys(value, COLUMN_KEYS, path, issues);
  const { key } = value;
  const label = readText(value['label'], MAX_LABEL_CHARS, `${path}.label`, issues);
  let isDimension = false;
  let isMeasure = false;
  const isRatio = value['ratio'] !== undefined;
  if (typeof key !== 'string') {
    issues.push({ field: `${path}.key`, issue: 'type' });
  } else if (keys.has(key)) {
    issues.push({ field: `${path}.key`, issue: 'duplicate' });
  } else {
    keys.add(key);
    isDimension = query?.dimensions.includes(key as never) === true;
    isMeasure = query?.measures.includes(key as never) === true;
    if (isRatio) {
      // the id of a ratio column is its own: it must not be a name the row already has
      if (!RATIO_KEY.test(key)) {
        issues.push({ field: `${path}.key`, issue: 'format' });
      } else if (query !== undefined && (isDimension || isMeasure || Object.hasOwn(FIELD_COLUMNS, key))) {
        issues.push({ field: `${path}.key`, issue: 'duplicate' });
      }
    } else if (query !== undefined && !isDimension && !isMeasure && !(Object.hasOwn(FIELD_COLUMNS, key) && query.dimensions.includes(FIELD_COLUMNS[key] as never))) {
      issues.push({ field: `${path}.key`, issue: 'notInQuery' });
    }
  }
  let ratio: ColumnSpec['ratio'];
  if (isRatio) {
    const pair = readPair(value['ratio'], ['numerator', 'denominator'], `${path}.ratio`, query, issues);
    ratio = pair === undefined ? undefined : { numerator: pair[0], denominator: pair[1] };
  }
  let percent: boolean | undefined;
  if (value['percent'] !== undefined) {
    if (typeof value['percent'] !== 'boolean') {
      issues.push({ field: `${path}.percent`, issue: 'type' });
    } else if (!isRatio) {
      issues.push({ field: `${path}.percent`, issue: 'notARatio' });
    } else {
      percent = value['percent'];
    }
  }
  let emptyWhen: string | undefined;
  let partialWhen: ColumnSpec['partialWhen'];
  for (const member of ['emptyWhen', 'partialWhen'] as const) {
    if (value[member] !== undefined && query !== undefined && !isMeasure) {
      issues.push({ field: `${path}.${member}`, issue: 'notAMeasure' });
    } else if (member === 'emptyWhen' && value[member] !== undefined) {
      emptyWhen = readMeasure(value[member], `${path}.emptyWhen`, query, issues) ?? undefined;
    } else if (value[member] !== undefined) {
      const pair = readPair(value[member], ['base', 'whole'], `${path}.partialWhen`, query, issues);
      partialWhen = pair === undefined ? undefined : { base: pair[0], whole: pair[1] };
    }
  }
  let values: Record<string, string> | undefined;
  if (value['values'] !== undefined) {
    if (query !== undefined && !isDimension) {
      issues.push({ field: `${path}.values`, issue: 'notADimension' });
    } else {
      values = readValues(value['values'], `${path}.values`, issues);
    }
  }
  let none: string | undefined;
  if (value['none'] !== undefined) {
    if (query !== undefined && !isDimension) {
      issues.push({ field: `${path}.none`, issue: 'notADimension' });
    } else {
      none = readText(value['none'], MAX_VALUE_CHARS, `${path}.none`, issues) ?? undefined;
    }
  }
  let unnamed: string | undefined;
  if (value['unnamed'] !== undefined) {
    if (query !== undefined && !isDimension) {
      issues.push({ field: `${path}.unnamed`, issue: 'notADimension' });
    } else {
      unnamed = readText(value['unnamed'], MAX_VALUE_CHARS, `${path}.unnamed`, issues) ?? undefined;
    }
  }
  return issues.length > before
    ? null
    : {
        key: key as string,
        label: label as string,
        values,
        ...(none === undefined ? {} : { none }),
        ...(unnamed === undefined ? {} : { unnamed }),
        ...(ratio === undefined ? {} : { ratio }),
        ...(percent === undefined ? {} : { percent }),
        ...(emptyWhen === undefined ? {} : { emptyWhen }),
        ...(partialWhen === undefined ? {} : { partialWhen }),
      };
}

/** Reads and checks the chart of a section. */
function readChart(value: unknown, path: string, query: CompiledQuery | undefined, columns: ReadonlySet<string>, issues: ErrorDetail[]): ChartSpec | undefined {
  if (!isObject(value)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const before = issues.length;
  unknownKeys(value, CHART_KEYS, path, issues);
  const { kind } = value;
  if (typeof kind !== 'string' || !(CHART_KINDS as readonly string[]).includes(kind)) {
    issues.push({ field: `${path}.kind`, issue: 'unknown' });
  } else if (query !== undefined) {
    const needed = kind === 'heatmap' ? 2 : 1;
    if (query.dimensions.length !== needed || !query.dimensions.every((dimension) => columns.has(dimension))) {
      issues.push({ field: `${path}.kind`, issue: 'chartNeedsDimensions' });
    }
  }
  const measures: string[] = [];
  const list = readList(value['measures'], MAX_CHART_MEASURES, `${path}.measures`, issues);
  list.forEach((measure: unknown, position) => {
    const at = `${path}.measures.${String(position)}`;
    if (typeof measure !== 'string') {
      issues.push({ field: at, issue: 'type' });
    } else if (measures.includes(measure)) {
      issues.push({ field: at, issue: 'duplicate' });
    } else {
      measures.push(measure);
      if (query !== undefined && !query.measures.includes(measure as never)) {
        issues.push({ field: at, issue: 'notInQuery' });
      } else if (!columns.has(measure)) {
        issues.push({ field: at, issue: 'notInColumns' });
      }
    }
  });
  if ((kind === 'pie' || kind === 'heatmap') && list.length > 1) {
    issues.push({ field: `${path}.measures`, issue: 'size' });
  }
  const stacked = value['stacked'] ?? false;
  if (typeof stacked !== 'boolean') {
    issues.push({ field: `${path}.stacked`, issue: 'type' });
  }
  return issues.length > before ? undefined : { kind: kind as ReportChartKind, measures, stacked: stacked as boolean };
}

/** Reads and checks one section. */
function readSection(value: unknown, position: number, queries: QueryIndex | null, issues: ErrorDetail[]): SectionSpec | null {
  const path = `report.sections.${String(position)}`;
  if (!isObject(value)) {
    issues.push({ field: path, issue: 'type' });
    return null;
  }
  const before = issues.length;
  unknownKeys(value, SECTION_KEYS, path, issues);
  const title = readText(value['title'], MAX_TITLE_CHARS, `${path}.title`, issues);
  let query: CompiledQuery | undefined;
  const id = value['query'];
  if (typeof id !== 'string') {
    issues.push({ field: `${path}.query`, issue: 'type' });
  } else if (queries !== null) {
    query = queries.get(id);
    if (query === undefined) {
      issues.push({ field: `${path}.query`, issue: 'unknownQuery' });
    }
  }
  // Without a known query (unknown id or an invalid `query` member) the names cannot be checked: the other rules still apply.
  const keys = new Set<string>();
  const columns: ColumnSpec[] = readList(value['columns'], MAX_COLUMNS, `${path}.columns`, issues).flatMap((raw: unknown, index) => {
    const column = readColumn(raw, `${path}.columns.${String(index)}`, query, keys, issues);
    return column === null ? [] : [column];
  });
  const totals = value['totals'] ?? true;
  if (typeof totals !== 'boolean') {
    issues.push({ field: `${path}.totals`, issue: 'type' });
  }
  const chart = value['chart'] === undefined ? undefined : readChart(value['chart'], `${path}.chart`, query, keys, issues);
  return issues.length > before ? null : { query: id as string, title: title as string, columns, totals: totals as boolean, chart };
}

/**
 * Validates the body of an export by allowlist: unknown properties, bad types and sizes, control characters, names that are not in the
 * query and charts the data cannot draw are all refused, with one entry per field. The `query` member is validated by
 * {@link parseQueryRequest} (its fields get the prefix `query.`). Every problem is collected, then one `422` is thrown.
 *
 * @param body The parsed JSON body.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details` (`field`, `issue`) for every problem.
 */
export function parseExportRequest(body: Readonly<Record<string, unknown>>, customerData: CustomerData = 'aggregate'): ExportRequest {
  const issues: ErrorDetail[] = [];
  for (const key of Object.keys(body)) {
    if (!REQUEST_KEYS.includes(key)) {
      issues.push({ field: key, issue: 'unknown' });
    }
  }
  const { format } = body;
  if (typeof format !== 'string' || !(EXPORT_FORMATS as readonly string[]).includes(format)) {
    issues.push({ field: 'format', issue: 'unknown' });
  }

  let query: QueryRequest | null = null;
  if (!isObject(body['query'])) {
    issues.push({ field: 'query', issue: 'type' });
  } else {
    try {
      query = parseQueryRequest(body['query'], { customerData });
    } catch (error) {
      if (!(error instanceof HttpError)) {
        throw error;
      }
      // `parseQueryRequest` always refuses with details.
      issues.push(...(error.details as readonly ErrorDetail[]).map((detail) => ({ field: `query.${detail.field}`, issue: detail.issue })));
    }
  }

  let title: string | null = null;
  const sections: SectionSpec[] = [];
  const report = body['report'];
  if (!isObject(report)) {
    issues.push({ field: 'report', issue: 'type' });
  } else {
    unknownKeys(report, REPORT_KEYS, 'report', issues);
    title = readText(report['title'], MAX_TITLE_CHARS, 'report.title', issues);
    const index: QueryIndex | null = query === null ? null : new Map(query.queries.map((entry) => [entry.id, entry]));
    readList(report['sections'], MAX_SECTIONS, 'report.sections', issues).forEach((raw: unknown, position) => {
      const section = readSection(raw, position, index, issues);
      if (section !== null) {
        sections.push(section);
      }
    });
  }

  if (issues.length > 0) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  return { format: format as ExportFormat, query: query as QueryRequest, report: { title: title as string, sections } };
}
