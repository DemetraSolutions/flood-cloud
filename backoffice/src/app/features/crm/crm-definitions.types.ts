/**
 * Types of the definitions of the CRM (`/v1/groups/{groupId}/crm/…`, `doc/API.md` "CRM", step
 * ST13c): the tags, the rules inside the automatic ones, the saved segments and the closed
 * catalog of the conditions that rules and segments are written with.
 */

/** The palette of a tag: a key the interface maps to a design token (a color code is never sent). */
export const TAG_COLORS = [
  'blue',
  'green',
  'amber',
  'red',
  'purple',
  'teal',
  'pink',
  'gray',
] as const;

/** A key of the palette. */
export type TagColor = (typeof TAG_COLORS)[number];

/** Longest name of a tag and of a segment, and longest description (the server's limits). */
export const CRM_LIMITS = { tagName: 40, segmentName: 60, description: 200 } as const;

/** How the groups of a filter, or the conditions of a group, are joined. */
export type CrmMatch = 'all' | 'any';

/** The windows a condition may look at. */
export type CrmWindow = '30d' | '90d' | 'window';

/** One condition, in the normal form of the server (the keys that do not apply are absent). */
export interface CrmCondition {
  readonly measure: string;
  readonly operator: string;
  /** A number, a yes or no, or the values of an `in`; absent for a condition on a tag. */
  readonly value?: number | boolean | readonly string[];
  /** The upper end of a `between`. */
  readonly valueTo?: number;
  readonly window?: CrmWindow;
  /** The id of the product of a quantity, or of the tag of a condition on tags. */
  readonly param?: string;
}

/** A group of conditions. */
export interface CrmGroup {
  readonly match: CrmMatch;
  readonly conditions: readonly CrmCondition[];
}

/** The filter of a rule or of a segment: one level of groups, never deeper. */
export interface CrmFilter {
  readonly match: CrmMatch;
  readonly groups: readonly CrmGroup[];
}

/** The two kinds of tag, fixed at creation. */
export type TagKind = 'manual' | 'automatic';

/** The two modes of an automatic tag, fixed at creation. */
export type TagMode = 'dynamic' | 'earned';

/** The rule of an automatic tag. */
export interface TagRule {
  readonly mode: TagMode;
  /** The stores the rule is worked out over; empty means every store of the group. */
  readonly placeIds: readonly string[];
  readonly filter: CrmFilter;
}

/** A tag as the server lists it. */
export interface CrmTag {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly description: string | null;
  readonly kind: TagKind;
  readonly rule: TagRule | null;
  readonly template: string | null;
  readonly usesContactData: boolean;
  /** The rule needs contact data the reader may not read: the tag is listed, never evaluated. */
  readonly unavailable: boolean;
  readonly revision: number;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** A saved segment as the server lists it. */
export interface CrmSegmentDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly filter: CrmFilter;
  readonly usesContactData: boolean;
  readonly usesMargin: boolean;
  /** The filter needs contact data or the margin the reader may not read. */
  readonly unavailable: boolean;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** A measure of the catalog. */
export interface CatalogMeasure {
  readonly id: string;
  readonly kind: 'number' | 'enum' | 'boolean' | 'tag';
  readonly windows: readonly CrmWindow[];
  readonly param: 'productId' | 'tagId' | null;
  readonly min?: number;
  readonly max?: number;
  readonly decimals?: number;
  readonly values?: readonly string[];
  /** A tag rule may use it. */
  readonly ruleAllowed: boolean;
  /** Only a segment may use it. */
  readonly segmentOnly: boolean;
  readonly contact: boolean;
  readonly margin: boolean;
  /** The reader may use it (contact data and margin need their permissions). */
  readonly usable: boolean;
}

/** The closed catalog of the conditions, with what the profiling window of the group allows. */
export interface RuleCatalog {
  readonly profilingMonths: number;
  /** The windows that fit the profiling window of the group. */
  readonly windows: readonly CrmWindow[];
  readonly operators: Readonly<Record<'number' | 'enum' | 'boolean' | 'tag', readonly string[]>>;
  readonly enums: Readonly<Record<string, readonly string[]>>;
  readonly limits: Readonly<Record<string, number>>;
  readonly colors: readonly string[];
  readonly measures: readonly CatalogMeasure[];
}

/** A customer in the sample of a preview. */
export interface PreviewSample {
  readonly id: string;
  readonly name: string | null;
}

/** What a preview answers: how many customers match today and a sample of 20. */
export interface CrmPreview {
  readonly count: number;
  readonly sample: readonly PreviewSample[];
}

/** What a library call did: what was added, and the template codes left out. */
export interface LibraryResult<T> {
  readonly added: readonly T[];
  readonly skipped: readonly string[];
}

/** What the bulk manual tagging answers. */
export interface BulkTagged {
  readonly applied: number;
  readonly notFound: number;
  readonly skipped: number;
}

/** What the manual tagging of one customer answers: the manual tags he holds afterwards. */
export interface CustomerTagged {
  readonly customerId: string;
  readonly tags: readonly string[];
}

/** A tag or a segment with the version (`ETag`) of the next write. */
export interface Versioned<T> {
  readonly item: T;
  readonly etag: string | null;
}
