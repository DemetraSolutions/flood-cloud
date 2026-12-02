import type { CatalogWindow, MeasureName } from './catalog.ts';
import type { Condition, ConditionFilter, ConditionGroup } from './conditions.ts';

/** The totals of a customer in one window. */
export interface WindowTotals {
  readonly visits: number;
  readonly sales: number;
  /** Money, two decimals. */
  readonly revenue: number;
  /** Revenue per sale, two decimals; `null` without a sale. */
  readonly averageTicket: number | null;
}

/** The facts of the contact a condition may look at (never a value of the contact). */
export interface ConditionContact {
  readonly cards: number;
  readonly hasEmail: boolean;
  readonly hasPhone: boolean;
  readonly points: number;
  readonly birthMonth: number | null;
}

/** Everything the conditions may read about one customer. A fact that is absent (`null`) makes its condition false. */
export interface EvalFacts {
  /** The totals by window (only the windows the filter needs). */
  readonly windows: Readonly<Partial<Record<CatalogWindow, WindowTotals>>>;
  /** Quantity bought by product and window (3 decimals); a product that is not there was not bought. */
  readonly products: ReadonlyMap<string, Readonly<Partial<Record<CatalogWindow, number>>>>;
  readonly daysSinceLastVisit: number | null;
  readonly daysSinceFirstVisit: number | null;
  readonly status: string | null;
  readonly rfmSegment: string | null;
  readonly margin: number | null;
  /** `null` when the contact facts are not allowed or not known. */
  readonly contact: ConditionContact | null;
  /** The tags the customer has; `null` when they were not worked out. */
  readonly tags: ReadonlySet<string> | null;
}

type Fact = number | string | boolean | null;

/** What each measure reads: a closed map from the catalog's names, never a path built from text. */
const READERS: Readonly<Record<MeasureName, (facts: EvalFacts, condition: Condition) => Fact>> = {
  visits: (facts, condition) => facts.windows[condition.window as CatalogWindow]?.visits ?? null,
  sales: (facts, condition) => facts.windows[condition.window as CatalogWindow]?.sales ?? null,
  revenue: (facts, condition) => facts.windows[condition.window as CatalogWindow]?.revenue ?? null,
  averageTicket: (facts, condition) => facts.windows[condition.window as CatalogWindow]?.averageTicket ?? null,
  daysSinceLastVisit: (facts) => facts.daysSinceLastVisit,
  daysSinceFirstVisit: (facts) => facts.daysSinceFirstVisit,
  status: (facts) => facts.status,
  rfmSegment: (facts) => facts.rfmSegment,
  productQuantity: (facts, condition) => facts.products.get(condition.param as string)?.[condition.window as CatalogWindow] ?? 0,
  margin: (facts) => facts.margin,
  tag: (facts, condition) => (facts.tags === null ? null : facts.tags.has(condition.param as string)),
  hasCard: (facts) => (facts.contact === null ? null : facts.contact.cards > 0),
  hasEmail: (facts) => facts.contact?.hasEmail ?? null,
  hasPhone: (facts) => facts.contact?.hasPhone ?? null,
  points: (facts) => facts.contact?.points ?? null,
  birthMonth: (facts) => facts.contact?.birthMonth ?? null,
};

/** What each operator does with the fact and the literals of the condition. */
const COMPARATORS: Readonly<Record<string, (actual: number | string | boolean, condition: Condition) => boolean>> = {
  gte: (actual, condition) => (actual as number) >= (condition.value as number),
  lte: (actual, condition) => (actual as number) <= (condition.value as number),
  eq: (actual, condition) => actual === condition.value,
  between: (actual, condition) => (actual as number) >= (condition.value as number) && (actual as number) <= (condition.valueTo as number),
  in: (actual, condition) => (condition.value as readonly string[]).includes(actual as string),
  is: (actual, condition) => actual === condition.value,
  has: (actual) => actual === true,
  hasNot: (actual) => actual === false,
};

/** Whether one condition holds for the facts of a customer. */
function holds(condition: Condition, facts: EvalFacts): boolean {
  const actual = READERS[condition.measure](facts, condition);
  return actual !== null && (COMPARATORS[condition.operator] as (actual: number | string | boolean, condition: Condition) => boolean)(actual, condition);
}

/** Whether a group holds. */
function groupHolds(group: ConditionGroup, facts: EvalFacts): boolean {
  return group.match === 'all' ? group.conditions.every((condition) => holds(condition, facts)) : group.conditions.some((condition) => holds(condition, facts));
}

/**
 * Whether a customer matches a filter. The conditions are interpreted HERE, in memory, from a closed map of readers and comparators; nothing of the filter is ever turned into a database predicate.
 * A fact that is absent makes its condition false (also `hasNot` and `is`), so a customer the facts do not know matches nothing.
 *
 * @param filter A normalized filter.
 * @param facts What is known of the customer.
 * @returns Whether it matches.
 */
export function matchesFilter(filter: ConditionFilter, facts: EvalFacts): boolean {
  return filter.match === 'all' ? filter.groups.every((group) => groupHolds(group, facts)) : filter.groups.some((group) => groupHolds(group, facts));
}
