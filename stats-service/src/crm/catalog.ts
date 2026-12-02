/**
 * The closed catalog of the conditions of CRM tag rules and segments (step ST13c).
 *
 * This file is DATA ONLY and has no import: the backend holds an identical copy (a cross-package test compares the two). Everything between the two markers below is the shared block; a
 * measure, an operator, a window or an enum value that is not listed here cannot be written in a rule or a segment, and no text of a client is ever used as a field name, an operator or a database predicate.
 */

// BEGIN CATALOG DATA (identical in backend and stats-service)

/** Catalog version: raised when a measure, an operator or a range changes. */
export const CATALOG_VERSION = 1;

/** The windows a condition may look at: the last 30 or 90 accounting days of the place, or the whole profiling window of the group. */
export const CATALOG_WINDOWS = ['30d', '90d', 'window'] as const;
/** A window of a condition. */
export type CatalogWindow = (typeof CATALOG_WINDOWS)[number];

/** Months of profiling window a group needs for each window to fit in it (`90d` does not fit a window of one or two months). */
export const WINDOW_MIN_MONTHS: Readonly<Record<CatalogWindow, number>> = Object.freeze({ '30d': 1, '90d': 3, window: 1 });

/** The statuses of a customer. */
export const CATALOG_STATUSES = ['new', 'returning', 'dormant'] as const;

/** The segments of the RFM map. */
export const CATALOG_RFM_SEGMENTS = ['champions', 'loyal', 'potentialLoyalist', 'newCustomers', 'promising', 'needAttention', 'aboutToSleep', 'atRisk', 'cantLoseThem', 'hibernating', 'lost'] as const;

/** The operators of each kind of measure. */
export const CATALOG_OPERATORS = Object.freeze({
  number: ['gte', 'lte', 'eq', 'between'],
  enum: ['in'],
  boolean: ['is'],
  tag: ['has', 'hasNot'],
} as const);

/** The caps of the definitions and of the requests that carry them. */
export const CATALOG_LIMITS = Object.freeze({
  /** Conditions of one filter, in all its groups. */
  conditions: 20,
  /** Groups of one filter. */
  groups: 5,
  /** Values of an `in` condition. */
  inValues: 20,
  /** Distinct place sets of the rules of a group. */
  ruleScopes: 4,
  /** Tags a request carries. */
  tags: 200,
  /** Automatic tags among them. */
  automaticTags: 50,
  /** Distinct products cited by the conditions of one request. */
  products: 10,
  /** Tag ids of a tags filter. */
  tagFilterIds: 20,
  /** Customer ids of an eligibility request. */
  eligibilityIds: 500,
  /** Customer ids of the earned candidates of one answer. */
  earnedIds: 50_000,
  /** Customers of the sample of a preview. */
  sample: 20,
} as const);

/** What the catalog says of a measure. */
export interface MeasureSpec {
  /** The kind of value, which says the operators. */
  readonly kind: 'number' | 'enum' | 'boolean' | 'tag';
  /** The windows the condition must pick one of; empty when the measure has no window. */
  readonly windows: readonly CatalogWindow[];
  /** What `param` names: a product or a tag; `null` when the measure has none. */
  readonly param: 'productId' | 'tagId' | null;
  /** Range of a number (both ends included). */
  readonly min?: number;
  readonly max?: number;
  /** Decimals of a number (0 for an integer). */
  readonly decimals?: number;
  /** The values an enum accepts. */
  readonly values?: readonly string[];
  /** Whether a tag rule may use it. */
  readonly rule: boolean;
  /** Whether a segment may use it. */
  readonly segment: boolean;
  /** Whether it needs contact data (`contacts:read`). */
  readonly contact: boolean;
  /** Whether it needs the margin (`stats:read`). */
  readonly margin: boolean;
}

const COUNT = { kind: 'number', windows: CATALOG_WINDOWS, param: null, min: 0, max: 1_000_000, decimals: 0, rule: true, segment: true, contact: false, margin: false } as const;
const MONEY = { kind: 'number', windows: CATALOG_WINDOWS, param: null, min: 0, max: 1_000_000_000, decimals: 2, rule: true, segment: true, contact: false, margin: false } as const;
const DAYS = { kind: 'number', windows: [], param: null, min: 0, max: 4000, decimals: 0, rule: true, segment: true, contact: false, margin: false } as const;
const FLAG = { kind: 'boolean', windows: [], param: null, rule: true, segment: true, contact: true, margin: false } as const;

/** The measures a condition may use. */
export const CATALOG_MEASURES = Object.freeze({
  visits: COUNT,
  sales: COUNT,
  revenue: MONEY,
  averageTicket: MONEY,
  daysSinceLastVisit: DAYS,
  daysSinceFirstVisit: DAYS,
  status: { kind: 'enum', windows: [], param: null, values: CATALOG_STATUSES, rule: true, segment: true, contact: false, margin: false },
  rfmSegment: { kind: 'enum', windows: [], param: null, values: CATALOG_RFM_SEGMENTS, rule: false, segment: true, contact: false, margin: false },
  productQuantity: { kind: 'number', windows: CATALOG_WINDOWS, param: 'productId', min: 0, max: 1_000_000_000, decimals: 3, rule: true, segment: true, contact: false, margin: false },
  margin: { kind: 'number', windows: ['window'], param: null, min: -1_000_000_000, max: 1_000_000_000, decimals: 2, rule: false, segment: true, contact: false, margin: true },
  tag: { kind: 'tag', windows: [], param: 'tagId', rule: false, segment: true, contact: false, margin: false },
  hasCard: FLAG,
  hasEmail: FLAG,
  hasPhone: FLAG,
  points: { kind: 'number', windows: [], param: null, min: 0, max: 1_000_000_000, decimals: 0, rule: true, segment: true, contact: true, margin: false },
  birthMonth: { kind: 'number', windows: [], param: null, min: 1, max: 12, decimals: 0, rule: true, segment: true, contact: true, margin: false },
} as const satisfies Record<string, MeasureSpec>);

/** The name of a measure of the catalog. */
export type MeasureName = keyof typeof CATALOG_MEASURES;

// END CATALOG DATA
