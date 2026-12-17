/**
 * Reader of GS1 element strings (GS1-128, GS1 DataBar, GS1 DataMatrix, GS1 QR) for the scan of a product, a lot or a serial number (D-42, step LT5). Pure: no I/O, the clock is injected.
 *
 * Supported application identifiers (AI): `00` SSCC, `01`/`02` GTIN, `10` lot, `11` production date, `13` packaging date, `15` best before, `16` sell by, `17` expiry, `21` serial number, `30`/`37` count.
 */

/** The group separator (ASCII GS, the character a scanner transmits for FNC1 after a variable-length element). */
export const GS = '\x1d';

/** Longest scanned string the reader accepts; a longer one is not read as GS1. */
export const MAX_GS1_INPUT = 256;

/** The data of a GS1 element string. Dates are ISO dates (`YYYY-MM-DD`). */
export interface Gs1Data {
  /** AI `01` or `02`: the GTIN-14. */
  readonly gtin?: string;
  /** AI `00`: the SSCC (18 digits). */
  readonly sscc?: string;
  /** AI `10`: the lot or batch code. */
  readonly lot?: string;
  /** AI `17`: the expiry date. */
  readonly expiry?: string;
  /** AI `15` (best before) or `16` (sell by). */
  readonly bestBefore?: string;
  /** AI `11`: the production date. */
  readonly productionDate?: string;
  /** AI `13`: the packaging date. */
  readonly packagingDate?: string;
  /** AI `21`: the serial number. */
  readonly serial?: string;
  /** AI `30` or `37`: the count of items. */
  readonly count?: number;
}

/** The codes of a malformed GS1 string. */
export type Gs1ErrorCode = 'gs1Malformed' | 'gs1Unsupported' | 'gs1Duplicate' | 'gs1Length' | 'gs1Charset' | 'gs1CheckDigit' | 'gs1Date';

/** A string that looks like GS1 but cannot be read: the code and, when known, the AI it is about. */
export interface Gs1Failure {
  readonly error: { readonly code: Gs1ErrorCode; readonly ai?: string };
}

/** What {@link parseGs1} gives: the data, a failure, or `null` when the string is not GS1 at all (the caller treats it as a plain barcode). */
export type Gs1Result = Gs1Data | Gs1Failure | null;

/** Whether a result is a failure. */
export const isGs1Failure = (result: Gs1Data | Gs1Failure): result is Gs1Failure => 'error' in result;

/** The 82 characters of the GS1 character set (no space, no `#`, `$`, `@`). */
const CSET_82 = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]+$/;
const DIGITS = /^[0-9]+$/;

type Field = keyof Gs1Data;

interface AiSpec {
  /** The length of a fixed-length element; the maximum length of a variable one. */
  readonly length: number;
  readonly fixed: boolean;
  readonly numeric: boolean;
  readonly field: Field;
  readonly kind: 'text' | 'check' | 'date' | 'count';
}

const spec = (length: number, fixed: boolean, numeric: boolean, field: Field, kind: AiSpec['kind']): AiSpec => ({ length, fixed, numeric, field, kind });

const AIS: Readonly<Record<string, AiSpec>> = Object.freeze({
  '00': spec(18, true, true, 'sscc', 'check'),
  '01': spec(14, true, true, 'gtin', 'check'),
  '02': spec(14, true, true, 'gtin', 'check'),
  '10': spec(20, false, false, 'lot', 'text'),
  '11': spec(6, true, true, 'productionDate', 'date'),
  '13': spec(6, true, true, 'packagingDate', 'date'),
  '15': spec(6, true, true, 'bestBefore', 'date'),
  '16': spec(6, true, true, 'bestBefore', 'date'),
  '17': spec(6, true, true, 'expiry', 'date'),
  '21': spec(20, false, false, 'serial', 'text'),
  '30': spec(8, false, true, 'count', 'count'),
  '37': spec(8, false, true, 'count', 'count'),
});

/**
 * The GS1 check digit of a number without it (GTIN-8/12/13/14, SSCC): weights 3 and 1 from the rightmost digit of the body.
 *
 * @param body The digits without the check digit.
 * @returns The check digit, `0` to `9`.
 */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  for (let index = 0; index < body.length; index += 1) {
    const digit = body.charCodeAt(body.length - 1 - index) - 48;
    sum += index % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Whether a string of digits ends with the right GS1 check digit.
 *
 * @param code The whole number, check digit included.
 */
export function hasValidCheckDigit(code: string): boolean {
  return DIGITS.test(code) && code.length >= 2 && gs1CheckDigit(code.slice(0, -1)) === code.charCodeAt(code.length - 1) - 48;
}

/**
 * The forms of a GTIN-14 to match against the barcodes stored on a product: the GTIN-14 itself and, when it starts with zeros, the GTIN-13 (EAN-13), GTIN-12 (UPC-A) and GTIN-8 (EAN-8) got by dropping them.
 *
 * @param gtin14 A GTIN-14.
 * @returns The candidates, longest first; only the lengths 14, 13, 12 and 8.
 * @example
 * gtinCandidates('00012345678905'); // ['00012345678905', '0012345678905', '012345678905']
 */
export function gtinCandidates(gtin14: string): string[] {
  const zeros = gtin14.length - gtin14.replace(/^0+/, '').length;
  return [gtin14, ...[13, 12, 8].filter((length) => zeros >= gtin14.length - length).map((length) => gtin14.slice(gtin14.length - length))];
}

/** The year of a two-digit year by the GS1 rule: the year in the window from 49 years before to 50 years after the current one. */
function fullYear(yy: number, currentYear: number): number {
  const candidate = Math.floor(currentYear / 100) * 100 + yy;
  if (candidate - currentYear > 50) {
    return candidate - 100;
  }
  return candidate - currentYear < -49 ? candidate + 100 : candidate;
}

const pad = (value: number, width: number): string => String(value).padStart(width, '0');

/** The ISO date of a `YYMMDD`, `null` when it does not exist; `DD=00` is the last day of the month. */
function isoDateOf(value: string, now: Date): string | null {
  const year = fullYear(Number(value.slice(0, 2)), now.getUTCFullYear());
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  if (month < 1 || month > 12) {
    return null;
  }
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > last) {
    return null;
  }
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day === 0 ? last : day, 2)}`;
}

const fail = (code: Gs1ErrorCode, ai?: string): Gs1Failure => ({ error: ai === undefined ? { code } : { code, ai } });

/** Accumulates the elements of one string, checking each. */
function collector(now: Date): { add(ai: string, value: string): Gs1Failure | null; data(): Gs1Data } {
  const found: Partial<Record<Field, string | number>> = {};
  return {
    add(ai, value) {
      const entry = AIS[ai];
      if (entry === undefined) {
        return fail('gs1Unsupported', ai);
      }
      if (entry.field in found) {
        return fail('gs1Duplicate', ai);
      }
      if (value.length === 0 || value.length > entry.length || (entry.fixed && value.length !== entry.length)) {
        return fail('gs1Length', ai);
      }
      if (!(entry.numeric ? DIGITS : CSET_82).test(value)) {
        return fail('gs1Charset', ai);
      }
      if (entry.kind === 'check') {
        if (!hasValidCheckDigit(value)) {
          return fail('gs1CheckDigit', ai);
        }
        found[entry.field] = value;
      } else if (entry.kind === 'date') {
        const date = isoDateOf(value, now);
        if (date === null) {
          return fail('gs1Date', ai);
        }
        found[entry.field] = date;
      } else {
        found[entry.field] = entry.kind === 'count' ? Number(value) : value;
      }
      return null;
    },
    data: () => Object.freeze({ ...found }) as Gs1Data,
  };
}

/** Reads the raw element string: fixed-length elements by their length, variable ones up to the next GS or the end; a GS where an AI is expected is skipped. */
function readRaw(text: string, now: Date): Gs1Data | Gs1Failure {
  const items = collector(now);
  let position = 0;
  while (position < text.length) {
    if (text[position] === GS) {
      position += 1;
      continue;
    }
    const ai = text.slice(position, position + 2);
    if (!/^[0-9]{2}$/.test(ai)) {
      return fail('gs1Malformed');
    }
    const entry = AIS[ai];
    if (entry === undefined) {
      return fail('gs1Unsupported', ai);
    }
    position += 2;
    const end = entry.fixed ? position + entry.length : text.indexOf(GS, position) === -1 ? text.length : text.indexOf(GS, position);
    const failure = items.add(ai, text.slice(position, end));
    if (failure !== null) {
      return failure;
    }
    position = end;
  }
  return items.data();
}

/** Reads the human readable form `(01)05012345678900(17)271231(10)ABC`. */
function readParentheses(text: string, now: Date): Gs1Data | Gs1Failure {
  const items = collector(now);
  const marks = [...text.matchAll(/\((\d{1,4})\)/g)];
  if (marks.length === 0 || marks[0]!.index !== 0) {
    return fail('gs1Malformed');
  }
  for (const [index, mark] of marks.entries()) {
    const start = mark.index + mark[0].length;
    const end = marks[index + 1]?.index ?? text.length;
    const failure = items.add(mark[1]!, text.slice(start, end));
    if (failure !== null) {
      return failure;
    }
  }
  return items.data();
}

const PREFIX = /^\](C1|e0|d2|Q3)/;

/**
 * Reads a scanned string as GS1. Three forms are read: the element string with an AIM symbology identifier (`]C1` GS1-128, `]e0` GS1 DataBar, `]d2` GS1 DataMatrix, `]Q3` GS1 QR), the raw element string (FNC1 as GS after the variable-length elements) and the human readable form with the AIs in parentheses.
 * A string with an identifier, a GS or parentheses that cannot be read is a failure; a raw string with none of them is read as GS1 only when it is a valid element string that carries a GTIN or an SSCC (so an EAN-13 that happens to start with an AI is a plain barcode), else it is `null`.
 *
 * @param input The scanned string.
 * @param now The clock, for the year of the two-digit dates (sliding window of 49 years back and 50 forward).
 * @returns The data, a failure (`gs1Malformed`, `gs1Unsupported` with the AI, `gs1Duplicate`, `gs1Length`, `gs1Charset`, `gs1CheckDigit`, `gs1Date`; an unknown AI of three or four digits is reported with its first two digits in raw form), or `null` for a string that is not GS1.
 * @example
 * parseGs1('(01)05012345678900(17)271231(10)ABC', new Date()); // { gtin: '05012345678900', expiry: '2027-12-31', lot: 'ABC' }
 */
export function parseGs1(input: string, now: Date): Gs1Result {
  if (input.length === 0 || input.length > MAX_GS1_INPUT) {
    return null;
  }
  let text = input;
  let marked = false;
  if (text.startsWith(']')) {
    if (!PREFIX.test(text)) {
      return null;
    }
    text = text.slice(3);
    marked = true;
  }
  if (text.startsWith('(')) {
    return readParentheses(text, now);
  }
  if (text.length === 0) {
    return fail('gs1Malformed');
  }
  marked = marked || text.includes(GS);
  const result = readRaw(text, now);
  if (marked) {
    return result;
  }
  return !isGs1Failure(result) && (result.gtin !== undefined || result.sscc !== undefined) ? result : null;
}
