import type { Document, ObjectId } from 'mongodb';
import { entityVersion } from '../product-catalog/entity.service.ts';
import { traitsOf } from './crm.conditions.ts';
import type { CrmFilter } from './crm.conditions.ts';

/** The kinds of tag: set by hand on a customer, or computed from a rule. Fixed at creation. */
export type TagKind = 'manual' | 'automatic';

/** The modes of the rule of an automatic tag: `dynamic` is worked out at every read and never stored; `earned` is stored the first time a read finds it true and never removed by a rule. Fixed at creation. */
export type TagMode = 'dynamic' | 'earned';

/** The rule of an automatic tag, as stored and as shown. */
export interface TagRule {
  readonly mode: TagMode;
  /** The places the rule is worked out over (hexadecimal ids, sorted, distinct); empty means every place of the group that is not in the trash. */
  readonly placeIds: readonly string[];
  readonly filter: CrmFilter;
}

/** A tag as the API shows it. */
export interface TagView {
  readonly id: string;
  readonly name: string;
  /** A key of the palette of the interface (never a color code). */
  readonly color: string;
  readonly description: string | null;
  readonly kind: TagKind;
  readonly rule: TagRule | null;
  /** The code of the suggested tag of the library this one was made from, `null` for a tag made by hand. */
  readonly template: string | null;
  /** Whether the rule uses data derived from the contact: the reader sees such a tag only with `contacts:read`. */
  readonly usesContactData: boolean;
  /** `true` when the reader lacks `contacts:read` and the tag depends on contact data: it is listed, never evaluated or shown on a customer. */
  readonly unavailable: boolean;
  /** The revision of the rule of the tag: it goes up only when the rule changes (never for the name, the color or the description), and it is the one the statistics service echoes and the earned writer checks. */
  readonly revision: number;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** A saved segment as the API shows it. */
export interface SegmentView {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly filter: CrmFilter;
  readonly usesContactData: boolean;
  readonly usesMargin: boolean;
  /** `true` when the reader lacks `contacts:read` or `stats:read` for what the filter uses: it cannot be applied by him. */
  readonly unavailable: boolean;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** The fields of a tag the version (ETag) is made of. */
export const TAG_VERSION_FIELDS: readonly string[] = Object.freeze(['name', 'nameLower', 'color', 'description', 'kind', 'rule', 'template', 'revision', 'ruleRevision', 'createdAt', 'updatedAt']);

/** The fields of a segment the version (ETag) is made of. */
export const SEGMENT_VERSION_FIELDS: readonly string[] = Object.freeze(['name', 'nameLower', 'description', 'filter', 'usesContactData', 'usesMargin', 'revision', 'createdAt', 'updatedAt']);

/** The revision of the rule of a stored tag (`ruleRevision`, raised only when the rule changes); a tag stored without it counts as 0, so the first change of its rule is seen as a change. */
export const ruleRevisionOf = (document: Document): number => (typeof document['ruleRevision'] === 'number' ? document['ruleRevision'] : 0);

/** The name of a tag or a segment as compared and made unique: normalized (NFC) and lower-cased. */
export const nameKey = (name: string): string => name.normalize('NFC').toLowerCase();

const isoOf = (value: unknown): string | null => (value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : null);
const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const recordOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** The rule of a stored tag, or `null`. */
function ruleOf(document: Document): TagRule | null {
  const stored = recordOf(document['rule']);
  if (document['kind'] !== 'automatic' || (stored['mode'] !== 'dynamic' && stored['mode'] !== 'earned')) {
    return null;
  }
  return { mode: stored['mode'], placeIds: (Array.isArray(stored['placeIds']) ? (stored['placeIds'] as unknown[]) : []).filter((id): id is string => typeof id === 'string'), filter: stored['filter'] as CrmFilter };
}

/** Whether a stored tag depends on contact data: the flag saved with the rule, or what its filter uses now. */
function taintedOf(document: Document): boolean {
  const rule = ruleOf(document);
  return rule !== null && (recordOf(document['rule'])['usesContactData'] === true || traitsOf(rule.filter).usesContactData);
}

/**
 * A stored tag as the API shows it.
 *
 * @param document The stored document.
 * @param contactData Whether the reader holds `contacts:read` (a tag that depends on contact data is `unavailable` without it).
 */
export function tagViewOf(document: Document, contactData: boolean): TagView {
  const tainted = taintedOf(document);
  return {
    id: (document['_id'] as ObjectId).toHexString(),
    name: String(document['name']),
    color: String(document['color']),
    description: textOrNull(document['description']),
    kind: document['kind'] === 'automatic' ? 'automatic' : 'manual',
    rule: ruleOf(document),
    template: textOrNull(document['template']),
    usesContactData: tainted,
    unavailable: tainted && !contactData,
    revision: ruleRevisionOf(document),
    createdAt: isoOf(document['createdAt']),
    updatedAt: isoOf(document['updatedAt']),
  };
}

/**
 * What a stored segment uses, from its filter, the flags saved with it and the tags it cites: a segment that cites a tag that depends on contact data depends on contact data itself (the statistics service takes the flag as it is sent).
 *
 * @param document The stored segment.
 * @param tainted The ids of the tags of the group that depend on contact data.
 */
export function segmentTraitsOf(document: Document, tainted: ReadonlySet<string> = new Set()): { readonly usesContactData: boolean; readonly usesMargin: boolean; readonly tagIds: readonly string[]; readonly productIds: readonly string[] } {
  const traits = traitsOf(document['filter'] as CrmFilter);
  return { usesContactData: document['usesContactData'] === true || traits.usesContactData || traits.tagIds.some((id) => tainted.has(id)), usesMargin: document['usesMargin'] === true || traits.usesMargin, tagIds: traits.tagIds, productIds: traits.productIds };
}

/**
 * A stored segment as the API shows it.
 *
 * @param document The stored document.
 * @param contactData Whether the reader holds `contacts:read`.
 * @param margin Whether the reader holds `stats:read`.
 * @param tainted The ids of the tags of the group that depend on contact data.
 */
export function segmentViewOf(document: Document, contactData: boolean, margin: boolean, tainted: ReadonlySet<string> = new Set()): SegmentView {
  const traits = segmentTraitsOf(document, tainted);
  return {
    id: (document['_id'] as ObjectId).toHexString(),
    name: String(document['name']),
    description: textOrNull(document['description']),
    filter: document['filter'] as CrmFilter,
    usesContactData: traits.usesContactData,
    usesMargin: traits.usesMargin,
    unavailable: (traits.usesContactData && !contactData) || (traits.usesMargin && !margin),
    createdAt: isoOf(document['createdAt']),
    updatedAt: isoOf(document['updatedAt']),
  };
}

/** The version of a stored tag (the `ETag` of the reads, the `If-Match` of the writes). */
export const tagVersionOf = (document: Document, key: Buffer): string => entityVersion(document, TAG_VERSION_FIELDS, key);

/** The version of a stored segment. */
export const segmentVersionOf = (document: Document, key: Buffer): string => entityVersion(document, SEGMENT_VERSION_FIELDS, key);

/** One tag in the `tagging` member of a body for the statistics service (the contract: `{ id, revision, kind, mode?, placeIds, filter?, usesContactData }`; `revision` is the revision of the rule). */
export interface TaggingItem {
  readonly id: string;
  readonly revision: number;
  readonly kind: TagKind;
  readonly mode?: TagMode;
  readonly placeIds: readonly string[];
  readonly filter?: CrmFilter;
  readonly usesContactData: boolean;
}

/** The `tagging` member of a body for the statistics service. */
export interface Tagging {
  readonly tags: readonly TaggingItem[];
}

/** The ids of the tags that depend on contact data, among stored tags. */
export const taintedIdsOf = (documents: readonly Document[]): Set<string> => new Set(documents.filter(taintedOf).map((document) => (document['_id'] as ObjectId).toHexString()));

/**
 * The definitions of the tags a reader may see, as the statistics service takes them: a manual tag has no rule and no place; an automatic one carries its mode, places, filter and whether it depends on contact data. Tags that depend on contact data are left out when the reader
 * does not hold `contacts:read` (they are never evaluated, and their stored rows are never output).
 *
 * @param documents The stored tags.
 * @param contactData Whether the reader holds `contacts:read`.
 */
export function taggingOf(documents: readonly Document[], contactData: boolean): Tagging {
  const tags: TaggingItem[] = [];
  for (const document of documents) {
    const rule = ruleOf(document);
    const tainted = taintedOf(document);
    if (tainted && !contactData) {
      continue;
    }
    const base = { id: (document['_id'] as ObjectId).toHexString(), revision: ruleRevisionOf(document) };
    tags.push(rule === null ? { ...base, kind: 'manual', placeIds: [], usesContactData: false } : { ...base, kind: 'automatic', mode: rule.mode, placeIds: rule.placeIds, filter: rule.filter, usesContactData: tainted });
  }
  return { tags };
}
