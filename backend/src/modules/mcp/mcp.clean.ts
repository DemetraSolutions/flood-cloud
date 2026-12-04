import { HIDDEN_CHARACTERS } from '../../shared/validation/schema.ts';

/** Longest string of the data a tool returns, in UTF-16 units. */
export const MCP_MAX_TEXT = 200;

/** Deepest nesting that is copied: anything below is dropped (the answers of the statistics are shallow). */
const MAX_DEPTH = 32;

/** The invisible and control characters of {@link HIDDEN_CHARACTERS} (C0, C1, line and paragraph separators, bidirectional overrides and isolates, zero-width and word joiners), everywhere in a string. */
const EVERYWHERE = new RegExp(HIDDEN_CHARACTERS.source, 'g');

/**
 * Cleans a text that comes from data typed by people (the name of a place, of a company, of a customer or of an operator) before a model reads it: the hidden and control characters are removed (a name cannot hide text from a person or smuggle a line break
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
