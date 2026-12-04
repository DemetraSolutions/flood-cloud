import type { CustomerData } from '../auth/internal-token.ts';
import { HttpError } from '../http/errors.ts';
import type { ErrorDetail } from '../http/errors.ts';
import { EXPORT_FORMATS, FIELD_COLUMNS, MAX_COLUMNS, MAX_LABEL_CHARS, MAX_SECTIONS, MAX_TITLE_CHARS, MAX_VALUES, MAX_VALUE_CHARS } from '../export/report.schema.ts';
import type { ExportFormat } from '../export/report.schema.ts';
import type { CompiledQuery } from '../semantic/compile.ts';
import { parseQueryRequest } from '../semantic/query.schema.ts';
import type { QueryRequest } from '../semantic/query.schema.ts';

/**
 * The validated body of `POST /internal/v1/compare`: two perimeters (each with its own period, places, hours and filters) and the queries both are read with.
 * Side A may carry `reference` (`previous` or `previousYear`) instead of its period: the server derives it, for each place, from the days of side B.
 * Each side is a full {@link QueryRequest} (the shared `queries` included), so the executor and its limits apply to each side exactly as to a plain query.
 */
export interface CompareRequest {
  /** The first perimeter (the base of the differences). */
  readonly a: QueryRequest;
  /** The second perimeter (compared to the first: `diff = b - a`). */
  readonly b: QueryRequest;
  /** The queries, the same for both sides. */
  readonly queries: readonly CompiledQuery[];
}

/** One column of a section of the comparison export. */
export interface CompareColumnSpec {
  /** A dimension of the query (`day`, `week` and `month` are the position number), `dayA` / `dayB`, `weekA` / `weekB`, `monthA` / `monthB` (the dates, when the query has the dimension), a field copied from the lines (`productCode`, `productName`) or a measure. */
  readonly key: string;
  readonly label: string;
  /** Text to show for the raw values of a dimension. */
  readonly values?: Readonly<Record<string, string>> | undefined;
  /** Text to show for a null value of a dimension. */
  readonly none?: string | undefined;
  /** Text to show for a value that has no name (a raw id is never printed). */
  readonly unnamed?: string | undefined;
}

/** One section of the comparison export: a table of one query, every measure written as the columns A, B, difference and percent. */
export interface CompareSectionSpec {
  readonly query: string;
  readonly title: string;
  readonly columns: readonly CompareColumnSpec[];
  readonly totals: boolean;
}

/** The validated body of `POST /internal/v1/compare/export`. */
export interface CompareExportRequest extends CompareRequest {
  readonly format: ExportFormat;
  readonly report: { readonly title: string; readonly sections: readonly CompareSectionSpec[] };
}

const SIDES = ['a', 'b'] as const;
const REQUEST_KEYS = ['a', 'b', 'queries'];
const EXPORT_KEYS = ['format', 'query', 'report'];
const REPORT_KEYS = ['title', 'sections'];
/** `chart` is accepted for the shape of the generic export and ignored: a comparison table has no chart. */
const SECTION_KEYS = ['query', 'title', 'columns', 'totals', 'chart'];
const COLUMN_KEYS = ['key', 'label', 'values', 'none', 'unnamed'];
/** C0 and C1 control characters, the directional marks and embeddings and the line and paragraph separators. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function unknownKeys(object: Record<string, unknown>, allowed: readonly string[], path: string, issues: ErrorDetail[]): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      issues.push({ field: path === '' ? key.slice(0, 64) : `${path}.${key.slice(0, 64)}`, issue: 'unknown' });
    }
  }
}

/**
 * Validates the two sides and the shared queries. Each side goes through the generic query schema as `{ ...side, queries }`; the problems of the side are
 * reported under `a.` or `b.` (`a.from`, `b.filters.categories`), those of the queries once under `queries.`.
 */
function readSides(body: Readonly<Record<string, unknown>>, allowed: readonly string[], prefix: string, customerData: CustomerData, issues: ErrorDetail[]): CompareRequest | null {
  unknownKeys(body, allowed, prefix, issues);
  const at = (field: string): string => (prefix === '' ? field : `${prefix}.${field}`);
  const parsed: Partial<Record<'a' | 'b', QueryRequest>> = {};
  const seen = new Set(issues.map((issue) => `${issue.field}|${issue.issue}`));
  const report = (detail: ErrorDetail): void => {
    if (!seen.has(`${detail.field}|${detail.issue}`)) {
      seen.add(`${detail.field}|${detail.issue}`);
      issues.push(detail);
    }
  };
  for (const side of SIDES) {
    const raw = body[side];
    if (!isObject(raw)) {
      report({ field: at(side), issue: raw === undefined ? 'required' : 'type' });
      continue;
    }
    if (Object.hasOwn(raw, 'queries')) {
      report({ field: at(`${side}.queries`), issue: 'unknown' });
    }
    try {
      // only side A may refer to the period of B (on B `reference` is an unknown property)
      parsed[side] = parseQueryRequest({ ...raw, queries: body['queries'] }, { reference: side === 'a', customerData });
    } catch (error) {
      // the generic schema only ever refuses with `422` and the problems by field
      for (const detail of (error as HttpError).details as readonly ErrorDetail[]) {
        report({ ...detail, field: at(detail.field === 'queries' || detail.field.startsWith('queries.') ? detail.field : `${side}.${detail.field}`) });
      }
    }
  }
  return parsed.a === undefined || parsed.b === undefined ? null : { a: parsed.a, b: parsed.b, queries: parsed.a.queries };
}

/**
 * Validates the body of a comparison by allowlist: `a` and `b` (each the body of a statistics query without `queries`) and the `queries` both are read with.
 * Every rule of the generic query schema applies to each side; the perimeters are free (the same, overlapping or different).
 *
 * @param body The parsed JSON body.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with one entry per field (`a.period`, `b.places.0`, `queries.0.measures`, ...).
 */
export function parseCompareRequest(body: Readonly<Record<string, unknown>>, customerData: CustomerData = 'aggregate'): CompareRequest {
  const issues: ErrorDetail[] = [];
  const request = readSides(body, REQUEST_KEYS, '', customerData, issues);
  if (issues.length > 0 || request === null) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  return request;
}

/** Reads a text of 1 to `max` characters without control characters. */
function readText(value: unknown, max: number, path: string, issues: ErrorDetail[]): string {
  if (typeof value !== 'string') {
    issues.push({ field: path, issue: 'type' });
  } else if (value.length < 1 || value.length > max) {
    issues.push({ field: path, issue: 'size' });
  } else if (CONTROL.test(value)) {
    issues.push({ field: path, issue: 'format' });
  }
  return typeof value === 'string' ? value : '';
}

/** Reads the optional text of a column (`none`, `unnamed`). */
function readOptionalText(value: unknown, path: string, issues: ErrorDetail[]): string | undefined {
  return value === undefined ? undefined : readText(value, MAX_VALUE_CHARS, path, issues);
}

/** Reads the `values` of a dimension column: texts for raw values. */
function readValues(value: unknown, path: string, issues: ErrorDetail[]): Record<string, string> | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isObject(value)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const entries = Object.entries(value);
  if (entries.length < 1 || entries.length > MAX_VALUES) {
    issues.push({ field: path, issue: 'size' });
    return undefined;
  }
  // `fromEntries` defines properties: a key such as `__proto__` stays an ordinary entry
  return Object.fromEntries(
    entries.map(([raw, text]) => {
      if (raw.length < 1 || raw.length > MAX_VALUE_CHARS || CONTROL.test(raw)) {
        issues.push({ field: path, issue: 'format' });
      }
      return [raw, readText(text, MAX_VALUE_CHARS, `${path}.${raw}`, issues)];
    }),
  );
}

/** Reads one column of a section. */
function readColumn(value: unknown, path: string, query: CompiledQuery | undefined, keys: Set<string>, issues: ErrorDetail[]): CompareColumnSpec {
  if (!isObject(value)) {
    issues.push({ field: path, issue: 'type' });
    return { key: '', label: '' };
  }
  unknownKeys(value, COLUMN_KEYS, path, issues);
  const key = readText(value['key'], MAX_LABEL_CHARS, `${path}.key`, issues);
  const label = readText(value['label'], MAX_LABEL_CHARS, `${path}.label`, issues);
  if (query !== undefined && key !== '') {
    const dimensions = query.dimensions as readonly string[];
    const known =
      key === 'dayA' || key === 'dayB' || key === 'weekA' || key === 'weekB' || key === 'monthA' || key === 'monthB'
        ? dimensions.includes(key.slice(0, -1))
        : Object.hasOwn(FIELD_COLUMNS, key)
          ? dimensions.includes(FIELD_COLUMNS[key] as string)
          : dimensions.includes(key) || (query.measures as readonly string[]).includes(key);
    if (!known) {
      issues.push({ field: `${path}.key`, issue: 'notInQuery' });
    } else if (keys.has(key)) {
      issues.push({ field: `${path}.key`, issue: 'duplicate' });
    }
    keys.add(key);
  }
  return { key, label, values: readValues(value['values'], `${path}.values`, issues), none: readOptionalText(value['none'], `${path}.none`, issues), unnamed: readOptionalText(value['unnamed'], `${path}.unnamed`, issues) };
}

/** Reads a list of 1 to `max` entries. */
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

/** Reads one section. */
function readSection(value: unknown, path: string, queries: ReadonlyMap<string, CompiledQuery>, issues: ErrorDetail[]): CompareSectionSpec {
  if (!isObject(value)) {
    issues.push({ field: path, issue: 'type' });
    return { query: '', title: '', columns: [], totals: false };
  }
  unknownKeys(value, SECTION_KEYS, path, issues);
  const id = typeof value['query'] === 'string' ? value['query'] : '';
  const query = queries.get(id);
  if (query === undefined) {
    issues.push({ field: `${path}.query`, issue: typeof value['query'] === 'string' ? 'notInQuery' : 'type' });
  }
  const title = readText(value['title'], MAX_TITLE_CHARS, `${path}.title`, issues);
  const keys = new Set<string>();
  const columns = readList(value['columns'], MAX_COLUMNS, `${path}.columns`, issues).map((column, position) => readColumn(column, `${path}.columns.${String(position)}`, query, keys, issues));
  // a measure is written as four columns (A, B, difference, percent)
  const measures = query === undefined ? [] : columns.filter((column) => (query.measures as readonly string[]).includes(column.key));
  if (columns.length + 3 * measures.length > MAX_COLUMNS) {
    issues.push({ field: `${path}.columns`, issue: 'size' });
  }
  const totals = value['totals'];
  if (totals !== undefined && typeof totals !== 'boolean') {
    issues.push({ field: `${path}.totals`, issue: 'type' });
  }
  return { query: id, title, columns, totals: totals === true };
}

/** Title of an export that came without a report description. */
const DEFAULT_TITLE = 'Comparison';

/** Most measures of a default section: each is four columns, so with up to four dimension columns (the day takes three) a section stays within {@link MAX_COLUMNS}. */
const DEFAULT_MEASURES_PER_SECTION = 4;

/**
 * The default sections of a query: its dimensions (the day, week and month as number and both dates) and measures, labelled by name, with the totals. A query with more
 * measures than fit in {@link MAX_COLUMNS} columns (each measure is four) is split into several sections with the same rows and the measures in chunks.
 */
function defaultSections(query: CompiledQuery): CompareSectionSpec[] {
  const dimensions = query.dimensions.flatMap((name) => (name === 'day' || name === 'week' || name === 'month' ? [name, `${name}A`, `${name}B`] : [name]));
  const sections: CompareSectionSpec[] = [];
  for (let start = 0; start < query.measures.length; start += DEFAULT_MEASURES_PER_SECTION) {
    const part = Math.floor(start / DEFAULT_MEASURES_PER_SECTION) + 1;
    const parts = Math.ceil(query.measures.length / DEFAULT_MEASURES_PER_SECTION);
    sections.push({ query: query.id, title: parts === 1 ? query.id : `${query.id} (${String(part)}/${String(parts)})`, columns: [...dimensions, ...query.measures.slice(start, start + DEFAULT_MEASURES_PER_SECTION)].map((key) => ({ key, label: key })), totals: true });
  }
  return sections;
}

/**
 * Validates the body of a comparison export: `{ format, query, report? }`, where `query` is exactly the body of the comparison (`a`, `b`, `queries`; its problems are reported under `query.`) and the optional `report` describes the sections.
 * Without a `report` the export has one table per query (default title `Comparison`).
 * A section is one query of the comparison; its columns are dimensions and measures, and every measure is written as four columns (A, B, difference, percent),
 * so a section has at most {@link MAX_COLUMNS} columns once the measures are expanded.
 *
 * @param body The parsed JSON body.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with one entry per field.
 */
export function parseCompareExportRequest(body: Readonly<Record<string, unknown>>, customerData: CustomerData = 'aggregate'): CompareExportRequest {
  const issues: ErrorDetail[] = [];
  unknownKeys(body, EXPORT_KEYS, '', issues);
  const rawQuery = body['query'];
  let request: CompareRequest | null = null;
  if (!isObject(rawQuery)) {
    issues.push({ field: 'query', issue: rawQuery === undefined ? 'required' : 'type' });
  } else {
    request = readSides(rawQuery, REQUEST_KEYS, 'query', customerData, issues);
  }
  const format = body['format'];
  if (typeof format !== 'string' || !(EXPORT_FORMATS as readonly string[]).includes(format)) {
    issues.push({ field: 'format', issue: format === undefined ? 'required' : 'unknown' });
  }
  const raw = body['report'];
  let title = DEFAULT_TITLE;
  let sections: CompareSectionSpec[] = [];
  if (raw === undefined) {
    // no description: one table per query, every dimension and measure by its name
    sections = (request?.queries ?? []).flatMap((query) => defaultSections(query));
  } else if (!isObject(raw)) {
    issues.push({ field: 'report', issue: 'type' });
  } else {
    unknownKeys(raw, REPORT_KEYS, 'report', issues);
    title = readText(raw['title'], MAX_TITLE_CHARS, 'report.title', issues);
    // the sections are checked against the queries: with a side or a query that is wrong there is nothing to check them against
    if (request !== null) {
      const queries = new Map(request.queries.map((query) => [query.id, query]));
      sections = readList(raw['sections'], MAX_SECTIONS, 'report.sections', issues).map((section, position) => readSection(section, `report.sections.${String(position)}`, queries, issues));
    }
  }
  if (issues.length > 0 || request === null) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  return { ...request, format: format as ExportFormat, report: { title, sections } };
}
