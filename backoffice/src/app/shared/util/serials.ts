/** Most serial numbers a product keeps in stock, and the most one request carries (`doc/API.md`, D-42). */
export const MAX_SERIALS = 300;

/** Longest serial number the server takes. */
export const MAX_SERIAL_LENGTH = 64;

/** Control characters (C0, DEL, C1), bidirectional controls, zero-width characters, line and paragraph separators, BOM. */
const FORBIDDEN = /[\u0000-\u001F\u007F-\u009F\u200B-\u200D\u2028\u2029\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/u;

/**
 * A serial number as the server stores it: Unicode NFC and no spaces at the ends. Capitals are kept.
 *
 * @param text What the user typed or a scanner sent.
 * @returns The normalized text (possibly empty).
 */
export function normalizeSerial(text: string): string {
  return text.normalize('NFC').trim();
}

/**
 * Whether a normalized serial number is acceptable: 1 to 64 characters and no control, bidirectional, zero-width or other invisible character (as the server).
 *
 * @param serial A normalized serial number.
 */
export function isValidSerial(serial: string): boolean {
  return serial.length >= 1 && serial.length <= MAX_SERIAL_LENGTH && !FORBIDDEN.test(serial);
}

/**
 * Cuts a pasted block of text into serial numbers, one per line (a scanner or a spreadsheet column).
 *
 * @param text The pasted text.
 * @returns The lines, not normalized, empty ones dropped.
 */
export function splitSerials(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() !== '');
}

/** Why a serial number was left out of the list. */
export type SerialRejection = 'invalid' | 'duplicate' | 'limit';

/** What {@link addSerials} did. */
export interface SerialsAdded {
  /** The list after the addition. */
  readonly serials: readonly string[];
  /** How many numbers were added. */
  readonly added: number;
  /** The reasons of the numbers that were left out, each once, in the order they came up. */
  readonly rejected: readonly SerialRejection[];
}

/**
 * Adds serial numbers to a list: each is normalized, and left out when it is not valid, is already there or the list is full.
 *
 * @param current The list so far.
 * @param texts The numbers to add.
 * @param max The most numbers the list holds.
 */
export function addSerials(current: readonly string[], texts: readonly string[], max: number = MAX_SERIALS): SerialsAdded {
  const serials = [...current];
  const rejected: SerialRejection[] = [];
  let added = 0;
  for (const text of texts) {
    const serial = normalizeSerial(text);
    const reason: SerialRejection | null = !isValidSerial(serial) ? 'invalid' : serials.includes(serial) ? 'duplicate' : serials.length >= max ? 'limit' : null;
    if (reason === null) {
      serials.push(serial);
      added++;
    } else if (!rejected.includes(reason)) {
      rejected.push(reason);
    }
  }
  return { serials, added, rejected };
}
