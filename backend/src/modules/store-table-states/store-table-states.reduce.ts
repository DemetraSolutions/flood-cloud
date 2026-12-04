import { BUNDLE_LISTS, CHECKOUT_KEYS, CUSTOMER_CARD_KEYS, CUSTOMER_GROUP_KEYS, CUSTOMER_INVOICE_KEYS, CUSTOMER_KEYS, LINE_KEYS, LINE_LEAF_KEYS, LINE_NESTING_LEVELS, VARIANT_LISTS } from './store-table-states.allowlists.ts';

/** A plain object: what a JSON body and a document read from the database are made of (never an `ObjectId`, a `Date` or a list). */
export type PlainObject = Readonly<Record<string, unknown>>;

/**
 * Whether a value is a plain object.
 *
 * @param value Any value.
 */
export function isPlainObject(value: unknown): value is PlainObject {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Copies the members of an object whose names are in the list (own members only, with their values as they are). */
function pick(source: PlainObject, keys: readonly string[]): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    if (Object.hasOwn(source, key)) {
      picked[key] = source[key];
    }
  }
  return picked;
}

/** Reduces the elements of a list of lines of a level; a value that is not a list, and an element that is not an object, are left as they are (the checks of the shape are the schema's). */
function reduceLines(value: unknown, level: number): unknown {
  return Array.isArray(value) ? value.map((element: unknown) => (isPlainObject(element) ? reduceLine(element, level) : element)) : value;
}

/** Reduces a container of a line (`selectedVariants`, `modularBundleSelected`): only its lists of lines are kept, reduced as the lines of the next level; every other member of the container is dropped. A value that is not an object is left as it is. */
function reduceContainer(value: unknown, lists: readonly string[], level: number): unknown {
  if (!isPlainObject(value)) {
    return value;
  }
  const reduced: Record<string, unknown> = {};
  for (const list of lists) {
    if (Object.hasOwn(value, list)) {
      reduced[list] = reduceLines(value[list], level + 1);
    }
  }
  return reduced;
}

/**
 * Reduces a line of the bill to the state of the line (`LINE_KEYS`): its identity, the price the operator applied, its state and the composition chosen, whose own lines are reduced the same way down to {@link LINE_NESTING_LEVELS} levels (the lines of the last level
 * lose their containers). `sent: null` (a blocked line) stays `null`, and an absent key stays absent.
 *
 * @param line A line of the bill.
 * @param level The level of the line: 1 for a line of `products` or `returnedGoods`.
 * @returns A new object with the kept keys.
 */
export function reduceLine(line: PlainObject, level = 1): Record<string, unknown> {
  if (level >= LINE_NESTING_LEVELS) {
    return pick(line, LINE_LEAF_KEYS);
  }
  const reduced = pick(line, LINE_KEYS);
  if (Object.hasOwn(reduced, 'selectedVariants')) {
    reduced['selectedVariants'] = reduceContainer(reduced['selectedVariants'], VARIANT_LISTS, level);
  }
  if (Object.hasOwn(reduced, 'modularBundleSelected')) {
    reduced['modularBundleSelected'] = reduceContainer(reduced['modularBundleSelected'], BUNDLE_LISTS, level);
  }
  return reduced;
}

/**
 * Reduces the customer of the bill to the fields the point of sale reads (`CUSTOMER_KEYS`), with the loyalty cards reduced to code and points, the group of the customer to its price list and discount and the data of the invoice to its own list.
 *
 * @param customer The customer as the point of sale sends it; a value that is not an object (`null`) is returned as it is.
 */
export function reduceCustomer(customer: unknown): unknown {
  if (!isPlainObject(customer)) {
    return customer;
  }
  const reduced = pick(customer, CUSTOMER_KEYS);
  const cards = reduced['fidelities'];
  if (Array.isArray(cards)) {
    reduced['fidelities'] = cards.map((card: unknown) => (isPlainObject(card) ? pick(card, CUSTOMER_CARD_KEYS) : card));
  }
  if (isPlainObject(reduced['cGroup'])) {
    reduced['cGroup'] = pick(reduced['cGroup'], CUSTOMER_GROUP_KEYS);
  }
  if (isPlainObject(reduced['fattura_elettronica'])) {
    reduced['fattura_elettronica'] = pick(reduced['fattura_elettronica'], CUSTOMER_INVOICE_KEYS);
  }
  return reduced;
}

/** Copies a plain object without one member; a value that is not a plain object is returned as it is. */
function without(value: unknown, member: string): unknown {
  if (!isPlainObject(value)) {
    return value;
  }
  const { [member]: _dropped, ...rest } = value;
  return rest;
}

/** Drops from the blocks that are kept whole the three members the point of sale writes but never reads back from an open bill: `metadata.document` (a whole sale), `transactions[].cardPan` and `payments[].metadata.mac`. Everything else of those blocks stays. */
function dropUnread(reduced: Record<string, unknown>): void {
  if (Object.hasOwn(reduced, 'metadata')) {
    reduced['metadata'] = without(reduced['metadata'], 'document');
  }
  if (Array.isArray(reduced['transactions'])) {
    reduced['transactions'] = reduced['transactions'].map((transaction: unknown) => without(transaction, 'cardPan'));
  }
  if (Array.isArray(reduced['payments'])) {
    reduced['payments'] = reduced['payments'].map((payment: unknown) => (isPlainObject(payment) && Object.hasOwn(payment, 'metadata') ? { ...payment, metadata: without(payment['metadata'], 'mac') } : payment));
  }
}

/**
 * Reduces an open bill to what the cloud keeps (`CHECKOUT_KEYS`): the state keys of the first level with their value as it arrives (`null`, empty blocks and the whole `table` included), the lines of `products` and `returnedGoods` reduced to their state and the
 * customer reduced to the fields the point of sale reads. `device`, `metadata.document`, `transactions[].cardPan`, `payments[].metadata.mac` and every key that is not listed are dropped without an error. The same reduction is applied to what is read back, so a bill of the legacy (with the whole catalog entry in every line) is as light as a new one.
 *
 * @param checkout The bill, as a plain object (a body or a document).
 * @returns A new object with the kept keys.
 */
export function reduceCheckout(checkout: PlainObject): Record<string, unknown> {
  const reduced = pick(checkout, CHECKOUT_KEYS);
  for (const key of ['products', 'returnedGoods']) {
    if (Object.hasOwn(reduced, key)) {
      reduced[key] = reduceLines(reduced[key], 1);
    }
  }
  if (Object.hasOwn(reduced, 'customer')) {
    reduced['customer'] = reduceCustomer(reduced['customer']);
  }
  dropUnread(reduced);
  return reduced;
}
