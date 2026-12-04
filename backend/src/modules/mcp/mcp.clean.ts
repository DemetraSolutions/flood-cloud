import { HIDDEN_CHARACTERS } from '../../shared/validation/schema.ts';

/** Longest string of the data a tool returns, in UTF-16 units. */
export const MCP_MAX_TEXT = 200;

/** Deepest nesting that is copied: anything below is dropped (the answers of the statistics are shallow). */
const MAX_DEPTH = 32;

/** The invisible and control characters of {@link HIDDEN_CHARACTERS} (C0, C1, line and paragraph separators, bidirectional overrides and isolates, zero-width and word joiners), everywhere in a string. */
const EVERYWHERE = new RegExp(HIDDEN_CHARACTERS.source, 'g');

/**
 * Cleans a text that comes from data typed by people (the name of a place, of a company or of an operator) before a model reads it: the hidden and control characters are removed (a name cannot hide text from a person or smuggle a line break
 * into the prompt) and the text is cut at {@link MCP_MAX_TEXT} characters, without splitting a surrogate pair.
 *
 * @param text The text.
 * @returns The cleaned text.
 */
export function cleanText(text: string): string {
  const cut = text.replace(EVERYWHERE, '').slice(0, MCP_MAX_TEXT);
  // A cut in the middle of a pair leaves its first half: it goes too.
  return (/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut).toWellFormed();
}

/**
 * Copies a JSON value cleaning every string in it ({@link cleanText}), recursively: lists and objects are copied, numbers, booleans and `null` are kept, the keys of the objects are kept as they are (they are names of the layer and ids of the
 * queries, validated by the statistics service) and what is nested deeper than 32 levels, or is not JSON, is dropped.
 *
 * @param value The value.
 * @param depth Current nesting (the caller starts at 0).
 * @returns The clean copy.
 */
export function cleanData(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return cleanText(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => cleanData(item, depth + 1));
  }
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, cleanData(inner, depth + 1)]));
  }
  return null;
}

/** Whether a value is a JSON object. */
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A copy of an object without its `um` member, or the value itself when it is not an object. */
const withoutUm = (value: unknown): unknown => {
  if (!isObject(value)) {
    return value;
  }
  const { um: _um, ...rest } = value;
  return rest;
};

/**
 * The answer of the statistics without what it says about the modality of the token: the `um` of `meta`, and of `meta.a` and `meta.b` for a comparison. A tool never tells the model whether the modality is on (the token of a tool never has it: `um` is always false), so the
 * answer does not mention it either. Nothing else is changed.
 *
 * @param data The `data` of an answer of the statistics service.
 * @returns A copy of the answer without the modality in its `meta`; the answer itself when it has no `meta`.
 */
export function withoutModality(data: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const meta = data['meta'];
  if (!isObject(meta)) {
    return data;
  }
  const cleaned = withoutUm(meta) as Record<string, unknown>;
  for (const side of ['a', 'b']) {
    if (Object.hasOwn(cleaned, side)) {
      cleaned[side] = withoutUm(cleaned[side]);
    }
  }
  return { ...data, meta: cleaned };
}

/** The members of an answer that name a customer or filter by one: the dimension and its label, and the filter. */
const CUSTOMER_FIELDS: ReadonlySet<string> = new Set(['customer', 'customerLabel', 'customers']);

/**
 * A deep copy of a JSON value without any member called `customer`, `customerLabel` or `customers`, at any level: the dimension that names the customer of a sale and its label, and the filter by customers. An MCP client never reads data of the customers, so even if the statistics service
 * answered with one (it must not: its token says `aggregate`), it does not go out. It is the last wall, after the service and the schemas; it is not applied to the answer of a tool whose very result is an aggregate about the customers (that one is built from a closed list of members). Closed in
 * doubt: what is nested deeper than the cleaning reaches is `null`, never the value as it is.
 *
 * @param value The value (the `data` of an answer of the statistics service).
 * @param depth Current nesting (the caller starts at 0).
 * @returns The copy.
 */
export function withoutCustomerFields(value: unknown, depth = 0): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => withoutCustomerFields(item, depth + 1));
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !CUSTOMER_FIELDS.has(key))
      .map(([key, inner]) => [key, withoutCustomerFields(inner, depth + 1)]),
  );
}

/** The id every user hidden from the statistics has in an answer of a tool (the value the statistics service itself gives to the bucket of the hidden operators). */
export const MCP_HIDDEN_USER = '__hidden__';

/** The dimensions that name a user of the group (an operator, a table user, a delivery user, who sent a line): the ones whose rows may carry `<dimension>Hidden`. */
const USER_DIMENSIONS = ['operator', 'tableUser', 'deliveryUser', 'sentBy'] as const;

/**
 * Hides, in one object, the users the statistics hide: for every user dimension with `<dimension>Hidden: true` the id becomes {@link MCP_HIDDEN_USER} and the label and the flag are removed; a row of the advanced report that is hidden (`hidden: true`, with its `key` and `label`) the same.
 * The object is changed in place (it is a copy made by the caller).
 */
function hideUsersIn(object: Record<string, unknown>): void {
  for (const dimension of USER_DIMENSIONS) {
    const flag = `${dimension}Hidden`;
    if (object[flag] === true) {
      if (Object.hasOwn(object, dimension)) {
        object[dimension] = MCP_HIDDEN_USER;
      }
      delete object[`${dimension}Label`];
      delete object[flag];
    }
  }
  if (object['hidden'] === true && Object.hasOwn(object, 'key')) {
    object['key'] = MCP_HIDDEN_USER;
    delete object['label'];
    delete object['hidden'];
  }
}

/**
 * A copy of a JSON value in which every user hidden from the statistics has no id: wherever an object has `<dimension>Hidden: true` for a user dimension (`operator`, `tableUser`, `deliveryUser`, `sentBy`) the id of the dimension becomes `__hidden__` and `<dimension>Label` and the
 * flag are removed. It reaches the rows of a query, the rows and the keys of a comparison, the `result` and the `referenceResult` of a view and, nested in any of them, any other object (and the hidden rows of the advanced report). The copy is deep, so what it was given is not changed.
 * Without it a model could follow a hidden operator, under his pseudonym, over time.
 *
 * @param value The value (the `data` of an answer of the statistics service, in the form `withoutModality` gives back).
 * @param depth Current nesting (the caller starts at 0); what is deeper than the cleaning goes ({@link cleanData} drops it too).
 * @returns The copy.
 */
export function withoutHiddenUsers<T>(value: T, depth = 0): T {
  if (depth >= MAX_DEPTH || typeof value !== 'object' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => withoutHiddenUsers(item, depth + 1)) as T;
  }
  const copy = Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, withoutHiddenUsers(inner, depth + 1)]));
  hideUsersIn(copy);
  return copy as T;
}
