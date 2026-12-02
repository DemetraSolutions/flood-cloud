/**
 * Removes what XML 1.0 forbids (U+0000-U+0008, U+000B, U+000C, U+000E-U+001F, U+FFFE, U+FFFF) and makes lone surrogates U+FFFD.
 *
 * @param text Any text.
 * @returns A text a well-formed XML document may hold.
 */
export function stripInvalid(text: string): string {
  return text.toWellFormed().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;', '\t': '&#9;', '\n': '&#10;', '\r': '&#13;' };

/**
 * Escapes a text for XML (text and attributes), writing tab, line feed and carriage return as numeric references so that no parser
 * normalises them.
 *
 * @param text A text without the characters {@link stripInvalid} removes.
 * @returns The escaped text.
 */
export function escapeXml(text: string): string {
  return text.replace(/[&<>"'\t\n\r]/g, (character) => ESCAPES[character] as string);
}

/**
 * The name of a column from its index.
 *
 * @param index Zero-based index (0 is `A`, 26 is `AA`).
 * @returns The letters.
 */
export function columnLetters(index: number): string {
  let name = '';
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  }
  return name;
}
