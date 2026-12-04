/**
 * The body of the trends route (step ST23b): the protected aggregates of the customers an AI client may read. A closed allowlist: every key that is not listed, in every object, is a `422`.
 *
 * @module
 */
import { OBJECT_ID_PATTERN } from '../db/names.ts';
import { HttpError } from '../http/errors.ts';
import type { ErrorDetail } from '../http/errors.ts';
import { rejectUnknownKeys } from './conditions.ts';
import { parseSegment, parseTagging } from './tagging.ts';
import type { SegmentDefinition, Tagging } from './tagging.ts';

/** The sections of the trends. */
export const TRENDS_SECTIONS = ['overview', 'cohorts', 'rfm', 'birthdays', 'tags', 'segments'] as const;
/** A section of the trends. */
export type TrendsSection = (typeof TRENDS_SECTIONS)[number];

/** The lengths of period an aggregate may cover, in months: few nested periods, so that differences between answers give little. */
export const TRENDS_MONTHS = [1, 3, 6, 12] as const;
/** A length of period. */
export type TrendsMonths = (typeof TRENDS_MONTHS)[number];

/** Most tags and most segments one answer may count. */
export const MAX_TREND_TAGS = 20;
export const MAX_TREND_SEGMENTS = 10;

/** `YYYY-MM`. */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The validated body of the trends route (and its stream). */
export interface TrendsRequest {
  readonly section: TrendsSection;
  /** The last month of the period, `YYYY-MM`: the service checks that it is the last month that is over. */
  readonly to: string;
  /** Months of the period that end with `to`. */
  readonly months: TrendsMonths;
  /** The perimeter is one place... */
  readonly placeId?: string;
  /** ...or all the places of one company; neither means every place the token reaches. Never a free list of places. */
  readonly companyId?: string;
  /** Section `tags`: the tags to count (1 to 20). Section `segments`: the tags the segments cite. */
  readonly tagging?: Tagging;
  /** Section `segments`: the segments to count (1 to 10), each with its id. */
  readonly segments?: readonly SegmentDefinition[];
}

/** The keys of the body of every section, and the ones that only some sections have. */
const COMMON_KEYS = ['section', 'to', 'months', 'placeId', 'companyId'];
const EXTRA_KEYS: Readonly<Partial<Record<TrendsSection, readonly string[]>>> = { tags: ['tagging'], segments: ['segments', 'tagging'] };

/** Reads an id of a place or a company. */
function readId(raw: unknown, field: string, issues: ErrorDetail[]): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string' || !OBJECT_ID_PATTERN.test(raw)) {
    issues.push({ field, issue: 'format' });
    return undefined;
  }
  return raw;
}

/** Reads the segments: 1 to 10, each with an id, distinct. */
function readSegments(raw: unknown, issues: ErrorDetail[]): SegmentDefinition[] | undefined {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_TREND_SEGMENTS) {
    issues.push({ field: 'segments', issue: Array.isArray(raw) ? 'size' : raw === undefined ? 'required' : 'type' });
    return undefined;
  }
  const list: SegmentDefinition[] = [];
  raw.forEach((item: unknown, position) => {
    const field = `segments.${String(position)}`;
    const segment = parseSegment(item, field, issues);
    if (segment === undefined) {
      return;
    }
    if (segment.id === null) {
      issues.push({ field: `${field}.id`, issue: 'required' });
    } else if (list.some((other) => other.id === segment.id)) {
      issues.push({ field: `${field}.id`, issue: 'duplicate' });
    } else {
      list.push(segment);
    }
  });
  return list;
}

/**
 * Validates the body of the trends route by allowlist: the section, the month the period ends with and its length (1, 3, 6 or 12 months), at most one of a place and a company, and, for the sections that count tags
 * or segments, their definitions. There is no free period, no list of places and no filter: an unknown key is `422 VALIDATION_ERROR` with the path of the key only.
 *
 * @param body The parsed JSON body.
 * @returns The validated request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details`.
 */
export function parseTrends(body: Readonly<Record<string, unknown>>): TrendsRequest {
  const issues: ErrorDetail[] = [];
  const { section } = body;
  const known = (TRENDS_SECTIONS as readonly unknown[]).includes(section) ? (section as TrendsSection) : undefined;
  if (known === undefined) {
    issues.push({ field: 'section', issue: section === undefined ? 'required' : 'unknown' });
  }
  rejectUnknownKeys(body, [...COMMON_KEYS, ...(known === undefined ? [] : (EXTRA_KEYS[known] ?? []))], '', issues);
  const { to, months } = body;
  if (typeof to !== 'string' || !MONTH.test(to)) {
    issues.push({ field: 'to', issue: to === undefined ? 'required' : 'format' });
  }
  if (!(TRENDS_MONTHS as readonly unknown[]).includes(months)) {
    issues.push({ field: 'months', issue: months === undefined ? 'required' : 'range' });
  }
  const placeId = readId(body['placeId'], 'placeId', issues);
  const companyId = readId(body['companyId'], 'companyId', issues);
  if (placeId !== undefined && companyId !== undefined) {
    issues.push({ field: 'companyId', issue: 'conflict' });
  }
  let tagging: Tagging | undefined;
  if (known === 'tags' || (known === 'segments' && body['tagging'] !== undefined)) {
    tagging = parseTagging(body['tagging'], 'tagging', issues);
    if (known === 'tags' && tagging !== undefined && (tagging.tags.length < 1 || tagging.tags.length > MAX_TREND_TAGS)) {
      issues.push({ field: 'tagging.tags', issue: 'size' });
    }
  }
  const segments = known === 'segments' ? readSegments(body['segments'], issues) : undefined;
  if (issues.length > 0) {
    throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
  }
  return {
    section: known as TrendsSection,
    to: to as string,
    months: months as TrendsMonths,
    ...(placeId === undefined ? {} : { placeId }),
    ...(companyId === undefined ? {} : { companyId }),
    ...(tagging === undefined ? {} : { tagging }),
    ...(segments === undefined ? {} : { segments }),
  };
}
