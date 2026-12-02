import { cleanLabel } from '../semantic/reference.ts';

/** Shortest and longest search term, in characters. */
export const MIN_SEARCH_CHARS = 2;
export const MAX_SEARCH_CHARS = 50;

/** C0 and C1 controls, the directional marks and embeddings, the isolates and the line and paragraph separators: never part of a search term. */
const FORBIDDEN = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/**
 * The text a name is compared as: NFKC, lowercase, without diacritics, white space collapsed.
 *
 * @param value A name or a search term.
 * @returns The normalized text.
 * @example
 * normalizeName('  José  Álvarez'); // 'jose alvarez'
 */
export function normalizeName(value: string): string {
  return value.normalize('NFKC').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/gu, ' ').trim();
}

/**
 * Validates a search term: 2 to 50 characters after trimming, no control or bidirectional character.
 *
 * @param value The raw term.
 * @returns The normalized term, or `null` when the term is not acceptable (the caller says only that the field is invalid, never the term).
 */
export function searchTerm(value: string): string | null {
  const trimmed = value.trim();
  const length = [...trimmed].length;
  if (length < MIN_SEARCH_CHARS || length > MAX_SEARCH_CHARS || FORBIDDEN.test(trimmed)) {
    return null;
  }
  const normalized = normalizeName(trimmed);
  return [...normalized].length < MIN_SEARCH_CHARS ? null : normalized;
}

/**
 * The name of a customer as copied in the sale, cleaned for display.
 *
 * @param raw The copied name.
 * @returns The label, or `null` when nothing is left.
 */
export function displayName(raw: string): string | null {
  return cleanLabel(raw);
}
