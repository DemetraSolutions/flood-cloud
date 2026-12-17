/** Most characters of a name that leaves the server (place, room, table, line). */
export const MAX_NAME_LENGTH = 120;

/**
 * A text that is safe to show: each run of control characters and line or paragraph separators becomes one space; invisible characters (format characters such as zero-width and bidirectional overrides, private use, and the Hangul fillers U+115F, U+1160, U+3164, U+FFA0)
 * are removed; the ends are trimmed and the text is cut at {@link MAX_NAME_LENGTH} characters without splitting a character.
 *
 * @param value Any value; anything that is not a text is the empty text.
 */
export function sanitizeName(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  const clean = value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/[\p{Cf}\p{Co}\u115F\u1160\u3164\uFFA0]/gu, '').trim();
  return Array.from(clean).slice(0, MAX_NAME_LENGTH).join('').trim();
}
