import { HIDDEN_CHARACTERS, object, string, transform } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/** Shortest search text, in characters, after the trim. */
export const MIN_SEARCH_LENGTH = 2;

/** Longest search text, in characters, after the trim (as every search of the API). */
export const MAX_SEARCH_LENGTH = 64;

/**
 * The query of both routes: the text `q` alone, trimmed and in NFC, from {@link MIN_SEARCH_LENGTH} to {@link MAX_SEARCH_LENGTH} characters, without control, bidirectional or invisible characters (a `422` `format`). Any other parameter,
 * and a repeated `q`, is a `422` too. A problem never carries the text.
 */
export const searchQuery = object({
  q: transform(string({ min: MIN_SEARCH_LENGTH, max: MAX_SEARCH_LENGTH, trim: true }), (value) => (HIDDEN_CHARACTERS.test(value) ? undefined : value), 'format'),
});

/** The validated query of the global search. */
export type SearchQuery = Infer<typeof searchQuery>;
