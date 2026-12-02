import { OBJECT_ID_PATTERN } from '../db/names.ts';

/** The fields the directory can be sorted by. */
export const SORT_FIELDS = ['name', 'lastSale', 'visits', 'revenue', 'daysSinceLastVisit'] as const;
/** A sort field of the directory. */
export type SortField = (typeof SORT_FIELDS)[number];

/** Longest cursor accepted, in characters. */
export const MAX_CURSOR_CHARS = 200;

/** Bytes (UTF-8) of the normalized name kept in the sort key (and so in the cursor), cut at a character: the order is by this prefix, then by id. It keeps every cursor far below {@link MAX_CURSOR_CHARS}. */
export const NAME_KEY_BYTES = 60;

/**
 * The sort key of a name: the first {@link NAME_KEY_BYTES} bytes of its normalized text, never cutting a character.
 *
 * @param normalized The normalized name.
 * @returns The key.
 */
export function nameKey(normalized: string): string {
  let bytes = 0;
  let key = '';
  for (const character of normalized) {
    bytes += Buffer.byteLength(character);
    if (bytes > NAME_KEY_BYTES) {
      break;
    }
    key += character;
  }
  return key;
}

/** The value a row is ordered by: a text for `name` and `lastSale`, a number for the others. */
export type SortValue = string | number;

/** A position in the sorted directory: the value of the last row of the page and its id. */
export interface Position {
  readonly value: SortValue;
  readonly id: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Whether a value has the type its sort field needs. */
function typed(field: SortField, value: unknown): value is SortValue {
  switch (field) {
    case 'name':
      return typeof value === 'string' && Buffer.byteLength(value) <= NAME_KEY_BYTES;
    case 'lastSale':
      return typeof value === 'string' && DAY.test(value);
    case 'revenue':
      return typeof value === 'number' && Number.isFinite(value);
    default:
      return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  }
}

/**
 * Writes the cursor of a position: `base64url(JSON([value, id]))`. It is only ever compared in memory with the sorted rows, never put in a query.
 *
 * @param position The position of the last row of a page.
 * @returns The opaque cursor.
 */
export function encodeCursor(position: Position): string {
  return Buffer.from(JSON.stringify([position.value, position.id]), 'utf8').toString('base64url');
}

/**
 * Reads a cursor, strictly: base64url, at most {@link MAX_CURSOR_CHARS} characters, a two-element array, a value of the type of the sort field and a 24-hex id.
 *
 * @param field The sort field of the request.
 * @param cursor The cursor text.
 * @returns The position, or `null` when the cursor is not one this service wrote for that field.
 */
export function decodeCursor(field: SortField, cursor: string): Position | null {
  if (cursor.length > MAX_CURSOR_CHARS || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    // not JSON: the cursor is simply not valid, the caller answers `422`
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) {
    return null;
  }
  const [value, id] = parsed as [unknown, unknown];
  return typed(field, value) && typeof id === 'string' && OBJECT_ID_PATTERN.test(id) ? { value, id } : null;
}
