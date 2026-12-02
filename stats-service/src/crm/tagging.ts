import { OBJECT_ID_PATTERN } from '../db/names.ts';
import { HttpError } from '../http/errors.ts';
import type { ErrorDetail } from '../http/errors.ts';
import { MAX_PLACES } from '../semantic/scope.ts';
import { CATALOG_LIMITS } from './catalog.ts';
import { isPlainObject, parseFilter, rejectUnknownKeys, traitsOf } from './conditions.ts';
import type { ConditionFilter, FilterTraits } from './conditions.ts';

/** The mode of an automatic tag: `dynamic` is worked out at every read and never stored; `earned` is stored the first time a read finds it true and never removed by a rule. */
export type TagMode = 'dynamic' | 'earned';

/** A tag definition the backend sends (validated again here). */
export interface TagDefinition {
  readonly id: string;
  /** Raised by the backend at every change of the definition: the earned candidates carry it back. */
  readonly revision: number;
  readonly kind: 'manual' | 'automatic';
  /** Automatic tags only. */
  readonly mode: TagMode | null;
  /** The places of the rule (sorted, distinct); empty means every place of the group that is not in the trash. Always empty for a manual tag. */
  readonly placeIds: readonly string[];
  /** The rule of an automatic tag. */
  readonly filter: ConditionFilter | null;
  /** What the rule uses, derived here (`null` for a manual tag). */
  readonly traits: FilterTraits | null;
  /** Whether the tag depends on contact data: what the backend said OR what the rule uses. */
  readonly tainted: boolean;
}

/** The definitions of the tags a reader may see. */
export interface Tagging {
  readonly tags: readonly TagDefinition[];
}

/** A tags filter of the directory. */
export interface TagFilter {
  readonly match: 'all' | 'any';
  readonly ids: readonly string[];
}

/** A segment the backend resolved from its id. */
export interface SegmentDefinition {
  /** Echoed in the `stale` list; `null` when the backend did not send it (a segment that is not saved yet). */
  readonly id: string | null;
  readonly filter: ConditionFilter;
  readonly traits: FilterTraits;
  /** What the backend said OR what the filter uses. */
  readonly usesContactData: boolean;
  readonly usesMargin: boolean;
}

/** What a read carries about tags, besides the filters of the directory. */
export interface TaggingRequest {
  readonly tagging?: Tagging | undefined;
  readonly tagFilter?: TagFilter | undefined;
  readonly segment?: SegmentDefinition | undefined;
}

const TAG_KEYS = ['id', 'revision', 'kind', 'mode', 'placeIds', 'filter', 'usesContactData'];

/** The key of a set of places: the same set always gives the same key (`''` is the whole group). */
export function placeSetKey(placeIds: readonly string[]): string {
  return placeIds.join(',');
}

/** Reads a list of place ids of a rule: 0 to 1000 distinct 24-hex ids, sorted. */
function readRulePlaces(raw: unknown, path: string, issues: ErrorDetail[]): string[] {
  if (!Array.isArray(raw) || raw.length > MAX_PLACES) {
    issues.push({ field: path, issue: Array.isArray(raw) ? 'size' : raw === undefined ? 'required' : 'type' });
    return [];
  }
  const list: string[] = [];
  raw.forEach((id: unknown, position) => {
    if (typeof id !== 'string' || !OBJECT_ID_PATTERN.test(id)) {
      issues.push({ field: `${path}.${String(position)}`, issue: 'format' });
    } else if (list.includes(id)) {
      issues.push({ field: `${path}.${String(position)}`, issue: 'duplicate' });
    } else {
      list.push(id);
    }
  });
  return list.sort();
}

/** The id used for the tag of a preview: whatever id the body carries is only checked, never used, so the preview counts what the RULE matches, not what is stored for a saved tag. */
const PREVIEW_ID = '0'.repeat(24);

/** Reads one tag definition. A preview has no id and no revision. */
function parseTag(raw: unknown, path: string, issues: ErrorDetail[], preview: boolean): TagDefinition | undefined {
  if (!isPlainObject(raw)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const before = issues.length;
  rejectUnknownKeys(raw, TAG_KEYS, path, issues);
  let id = PREVIEW_ID;
  let revision = 0;
  if (!preview || raw['id'] !== undefined) {
    if (typeof raw['id'] !== 'string' || !OBJECT_ID_PATTERN.test(raw['id'])) {
      issues.push({ field: `${path}.id`, issue: raw['id'] === undefined ? 'required' : 'format' });
    } else if (!preview) {
      id = raw['id'];
    }
  }
  if (!preview || raw['revision'] !== undefined) {
    if (typeof raw['revision'] !== 'number' || !Number.isSafeInteger(raw['revision']) || raw['revision'] < 0 || raw['revision'] > 1_000_000_000) {
      issues.push({ field: `${path}.revision`, issue: raw['revision'] === undefined ? 'required' : 'range' });
    } else if (!preview) {
      revision = raw['revision'];
    }
  }
  const { kind } = raw;
  if (kind !== 'manual' && kind !== 'automatic') {
    issues.push({ field: `${path}.kind`, issue: kind === undefined ? 'required' : 'unknown' });
    return undefined;
  }
  if (preview && kind !== 'automatic') {
    issues.push({ field: `${path}.kind`, issue: 'unknown' });
  }
  if (typeof raw['usesContactData'] !== 'boolean') {
    issues.push({ field: `${path}.usesContactData`, issue: raw['usesContactData'] === undefined ? 'required' : 'type' });
  }
  const declared = raw['usesContactData'] === true;
  if (kind === 'manual') {
    for (const key of ['mode', 'filter']) {
      if (raw[key] !== undefined) {
        issues.push({ field: `${path}.${key}`, issue: 'unknown' });
      }
    }
    if (!Array.isArray(raw['placeIds']) || raw['placeIds'].length > 0) {
      issues.push({ field: `${path}.placeIds`, issue: raw['placeIds'] === undefined ? 'required' : 'unknown' });
    }
    return issues.length > before ? undefined : { id, revision, kind, mode: null, placeIds: [], filter: null, traits: null, tainted: declared };
  }
  const { mode } = raw;
  if (mode !== 'dynamic' && mode !== 'earned') {
    issues.push({ field: `${path}.mode`, issue: mode === undefined ? 'required' : 'unknown' });
  }
  const placeIds = readRulePlaces(raw['placeIds'], `${path}.placeIds`, issues);
  const filter = parseFilter(raw['filter'], 'rule', `${path}.filter`, issues);
  if (issues.length > before || filter === undefined) {
    return undefined;
  }
  const traits = traitsOf(filter);
  return { id, revision, kind, mode: mode as TagMode, placeIds, filter, traits, tainted: declared || traits.usesContactData };
}

/** The distinct products cited by the filters, beyond which a request is refused. */
function checkProducts(filters: ReadonlyArray<FilterTraits>, path: string, issues: ErrorDetail[]): void {
  if (new Set(filters.flatMap((traits) => traits.productIds)).size > CATALOG_LIMITS.products) {
    issues.push({ field: path, issue: 'tooManyProducts' });
  }
}

/**
 * Validates the definitions of the tags of a read: at most 200 tags, 50 automatic ones, 4 distinct place sets among the rules and 10 distinct products cited by the rules; the rules are validated
 * as rules (no margin, no RFM, no tag). The place sets are DERIVED from the tags (there is no separate list a client could make disagree with them).
 *
 * @param raw The `tagging` member of the body.
 * @param path Path of the member, for the issues.
 * @param issues Where the issues go.
 * @returns The definitions, or `undefined` when an issue was found.
 */
export function parseTagging(raw: unknown, path: string, issues: ErrorDetail[]): Tagging | undefined {
  if (!isPlainObject(raw)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const before = issues.length;
  rejectUnknownKeys(raw, ['tags'], path, issues);
  const list = raw['tags'];
  if (!Array.isArray(list) || list.length > CATALOG_LIMITS.tags) {
    issues.push({ field: `${path}.tags`, issue: Array.isArray(list) ? 'size' : list === undefined ? 'required' : 'type' });
    return undefined;
  }
  const tags: TagDefinition[] = [];
  list.forEach((item: unknown, position) => {
    const tag = parseTag(item, `${path}.tags.${String(position)}`, issues, false);
    if (tag === undefined) {
      return;
    }
    if (tags.some((other) => other.id === tag.id)) {
      issues.push({ field: `${path}.tags.${String(position)}.id`, issue: 'duplicate' });
    }
    tags.push(tag);
  });
  const automatic = tags.filter((tag) => tag.kind === 'automatic');
  if (automatic.length > CATALOG_LIMITS.automaticTags) {
    issues.push({ field: `${path}.tags`, issue: 'tooManyAutomatic' });
  }
  if (new Set(automatic.map((tag) => placeSetKey(tag.placeIds))).size > CATALOG_LIMITS.ruleScopes) {
    issues.push({ field: `${path}.tags`, issue: 'tooManyScopes' });
  }
  checkProducts(automatic.map((tag) => tag.traits as FilterTraits), `${path}.tags`, issues);
  return issues.length > before ? undefined : { tags };
}

/**
 * Validates the definition of ONE automatic tag to preview (no id and no revision needed).
 *
 * @param raw The `tag` member of the body.
 * @param path Path of the member, for the issues.
 * @param issues Where the issues go.
 * @returns The definition, or `undefined` when an issue was found.
 */
export function parsePreviewTag(raw: unknown, path: string, issues: ErrorDetail[]): TagDefinition | undefined {
  const before = issues.length;
  const tag = parseTag(raw, path, issues, true);
  if (tag !== undefined && tag.traits !== null) {
    checkProducts([tag.traits], `${path}.filter`, issues);
  }
  return issues.length > before ? undefined : tag;
}

/**
 * Validates the segment a read filters with: the filter as a segment (RFM, margin, tags and contact measures allowed), the flags the backend derived and at most 10 distinct products.
 *
 * @param raw The segment as sent.
 * @param path Path of the member, for the issues.
 * @param issues Where the issues go.
 * @returns The segment, or `undefined` when an issue was found.
 */
export function parseSegment(raw: unknown, path: string, issues: ErrorDetail[]): SegmentDefinition | undefined {
  if (!isPlainObject(raw)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const before = issues.length;
  rejectUnknownKeys(raw, ['id', 'filter', 'usesContactData', 'usesMargin'], path, issues);
  let id: string | null = null;
  if (raw['id'] !== undefined) {
    if (typeof raw['id'] !== 'string' || !OBJECT_ID_PATTERN.test(raw['id'])) {
      issues.push({ field: `${path}.id`, issue: 'format' });
    } else {
      id = raw['id'];
    }
  }
  for (const key of ['usesContactData', 'usesMargin']) {
    if (typeof raw[key] !== 'boolean') {
      issues.push({ field: `${path}.${key}`, issue: raw[key] === undefined ? 'required' : 'type' });
    }
  }
  const filter = parseFilter(raw['filter'], 'segment', `${path}.filter`, issues);
  if (filter === undefined || issues.length > before) {
    return undefined;
  }
  const traits = traitsOf(filter);
  checkProducts([traits], `${path}.filter`, issues);
  return issues.length > before ? undefined : { id, filter, traits, usesContactData: raw['usesContactData'] === true || traits.usesContactData, usesMargin: raw['usesMargin'] === true || traits.usesMargin };
}

/**
 * Validates the `tags` filter of the directory: `all` or `any` of 1 to 20 distinct tag ids.
 *
 * @param raw The member as sent.
 * @param path Path of the member, for the issues.
 * @param issues Where the issues go.
 * @returns The filter, or `undefined` when an issue was found.
 */
export function parseTagFilter(raw: unknown, path: string, issues: ErrorDetail[]): TagFilter | undefined {
  if (!isPlainObject(raw)) {
    issues.push({ field: path, issue: 'type' });
    return undefined;
  }
  const before = issues.length;
  rejectUnknownKeys(raw, ['match', 'ids'], path, issues);
  if (raw['match'] !== 'all' && raw['match'] !== 'any') {
    issues.push({ field: `${path}.match`, issue: raw['match'] === undefined ? 'required' : 'unknown' });
  }
  const ids = raw['ids'];
  const list: string[] = [];
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > CATALOG_LIMITS.tagFilterIds) {
    issues.push({ field: `${path}.ids`, issue: Array.isArray(ids) ? 'size' : ids === undefined ? 'required' : 'type' });
  } else {
    ids.forEach((id: unknown, position) => {
      if (typeof id !== 'string' || !OBJECT_ID_PATTERN.test(id)) {
        issues.push({ field: `${path}.ids.${String(position)}`, issue: 'format' });
      } else if (list.includes(id)) {
        issues.push({ field: `${path}.ids.${String(position)}`, issue: 'duplicate' });
      } else {
        list.push(id);
      }
    });
  }
  return issues.length > before ? undefined : { match: raw['match'] as 'all' | 'any', ids: list };
}

/** The validated body of the eligibility check. */
export interface EligibilityRequest {
  readonly customerIds: readonly string[];
}

/** The validated body of the preview of a tag (and its stream). */
export interface TagPreviewRequest {
  readonly tag: TagDefinition;
}

/** The validated body of the preview of a segment (and its stream). */
export interface SegmentPreviewRequest {
  readonly segment: SegmentDefinition;
  readonly tagging?: Tagging | undefined;
}

/** Throws the `422` of a list of issues. */
function refuse(issues: ErrorDetail[]): never {
  throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', issues);
}

/**
 * Validates the body of the eligibility check: 1 to 500 distinct customer ids (24 lowercase hex characters).
 *
 * @param body The parsed JSON body.
 * @returns The request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details`.
 */
export function parseEligibility(body: Readonly<Record<string, unknown>>): EligibilityRequest {
  const issues: ErrorDetail[] = [];
  rejectUnknownKeys(body, ['customerIds'], '', issues);
  const raw = body['customerIds'];
  const ids: string[] = [];
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > CATALOG_LIMITS.eligibilityIds) {
    issues.push({ field: 'customerIds', issue: Array.isArray(raw) ? 'size' : raw === undefined ? 'required' : 'type' });
  } else {
    const seen = new Set<string>();
    raw.forEach((id: unknown, position) => {
      if (typeof id !== 'string' || !OBJECT_ID_PATTERN.test(id)) {
        issues.push({ field: `customerIds.${String(position)}`, issue: 'format' });
      } else if (seen.has(id)) {
        issues.push({ field: `customerIds.${String(position)}`, issue: 'duplicate' });
      } else {
        seen.add(id);
        ids.push(id);
      }
    });
  }
  return issues.length > 0 ? refuse(issues) : { customerIds: ids };
}

/**
 * Validates the body of the preview of a tag: one automatic tag.
 *
 * @param body The parsed JSON body.
 * @returns The request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details`.
 */
export function parseTagPreview(body: Readonly<Record<string, unknown>>): TagPreviewRequest {
  const issues: ErrorDetail[] = [];
  rejectUnknownKeys(body, ['tag'], '', issues);
  const tag = parsePreviewTag(body['tag'], 'tag', issues);
  return issues.length > 0 || tag === undefined ? refuse(issues) : { tag };
}

/**
 * Validates the body of the preview of a segment: the segment and, when it cites tags, their definitions.
 *
 * @param body The parsed JSON body.
 * @returns The request.
 * @throws {HttpError} `422 VALIDATION_ERROR` with `details`.
 */
export function parseSegmentPreview(body: Readonly<Record<string, unknown>>): SegmentPreviewRequest {
  const issues: ErrorDetail[] = [];
  rejectUnknownKeys(body, ['segment', 'tagging'], '', issues);
  const segment = parseSegment(body['segment'], 'segment', issues);
  const tagging = body['tagging'] === undefined ? undefined : parseTagging(body['tagging'], 'tagging', issues);
  return issues.length > 0 || segment === undefined ? refuse(issues) : { segment, tagging };
}
