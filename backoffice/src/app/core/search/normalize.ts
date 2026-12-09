/**
 * Text normalization shared by the whole search engine.
 *
 * Both the indexed texts and the user query go through the same functions, so
 * that accents, case and punctuation never prevent a match.
 */

/**
 * Normalizes a text for matching: lowercase, no diacritics, every character
 * that is not a letter or a digit (apostrophes and punctuation included)
 * becomes a single space, then the result is trimmed.
 *
 * @param text Any user or catalog text.
 * @returns The normalized text, words separated by exactly one space.
 * @example
 * normalizeText("Unità dell'utente") // "unita dell utente"
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Splits a text into normalized words.
 *
 * @param text Any user or catalog text.
 * @returns The normalized words, or an empty array when there are none.
 * @example
 * tokenize('Nuovo prodotto!') // ['nuovo', 'prodotto']
 */
export function tokenize(text: string): string[] {
  const normalized = normalizeText(text);
  return normalized === '' ? [] : normalized.split(' ');
}
