import { code128Tokens, FNC1 } from './code128';
import { eanCheckDigit } from './ean';

/** One element string of a GS1 symbol: an application identifier and its data. */
export interface Gs1Element {
  /** Application identifier (two digits for the ones this module knows). */
  readonly ai: string;
  /** The data of the element, without the identifier. */
  readonly value: string;
}

/** Why a list of elements cannot be a GS1-128 symbol. */
export type Gs1Issue =
  | 'empty'
  | 'unknownAi'
  | 'duplicateAi'
  | 'length'
  | 'charset'
  | 'checkDigit'
  | 'date';

/** The outcome of the encoding of GS1 elements. */
export type Gs1Result =
  | {
      readonly ok: true;
      /** Values of the Code 128 characters (start, FNC1, data, checksum, stop). */
      readonly values: readonly number[];
      /** The human readable line: `(01)09501101530003(17)261231(10)ABC`. */
      readonly text: string;
    }
  | { readonly ok: false; readonly issue: Gs1Issue; readonly ai?: string };

/** The rules of an application identifier. */
interface AiRule {
  /** Exact length of a fixed-length element, `null` for a variable one. */
  readonly fixed: number | null;
  /** Longest data of a variable element (the length of a fixed one). */
  readonly max: number;
  readonly numeric: boolean;
  readonly checkDigit?: true;
  readonly date?: true;
}

const DATE: AiRule = { fixed: 6, max: 6, numeric: true, date: true };

/** The identifiers the backoffice writes (the same ones the backend reads, `doc/Tasks.md` LT5). */
const AI_RULES: Readonly<Record<string, AiRule>> = {
  '00': { fixed: 18, max: 18, numeric: true, checkDigit: true },
  '01': { fixed: 14, max: 14, numeric: true, checkDigit: true },
  '02': { fixed: 14, max: 14, numeric: true, checkDigit: true },
  '10': { fixed: null, max: 20, numeric: false },
  '11': DATE,
  '13': DATE,
  '15': DATE,
  '16': DATE,
  '17': DATE,
  '21': { fixed: null, max: 20, numeric: false },
  '30': { fixed: null, max: 8, numeric: true },
  '37': { fixed: null, max: 8, numeric: true },
};

/** The 82 characters of the GS1 character set (digits, letters and 20 symbols, no space). */
const GS1_CHARSET = /^[!"%&'()*+,\-./0-9:;<=>?A-Z_a-z]+$/;

/** Most characters of a lot code in the GS1 symbol (AI 10). */
export const GS1_LOT_MAX_LENGTH = 20;

/** Days of a month (`month` from 1 to 12), February of a leap year included. */
function daysOf(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Whether `YYMMDD` is a date (`DD` 00 stands for the end of the month, as GS1 allows). */
function isGs1Date(value: string): boolean {
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  // Only February depends on the year, and every multiple of 4 between 2000 and 2099 is a leap year.
  return month >= 1 && month <= 12 && day <= daysOf(2000 + Number(value.slice(0, 2)), month);
}

/** Why an element is not valid, `null` when it is. */
function issueOf(element: Gs1Element, rule: AiRule): Gs1Issue | null {
  const { value } = element;
  if (value.length === 0 || (rule.fixed === null ? value.length > rule.max : value.length !== rule.fixed)) {
    return 'length';
  }
  if (rule.numeric ? !/^\d+$/.test(value) : !GS1_CHARSET.test(value)) {
    return 'charset';
  }
  if (rule.checkDigit === true && Number(value.at(-1)) !== eanCheckDigit(value.slice(0, -1))) {
    return 'checkDigit';
  }
  return rule.date === true && !isGs1Date(value) ? 'date' : null;
}

/**
 * The Code 128 values of a GS1-128 symbol: start character, FNC1, each element (identifier and
 * data), FNC1 after every variable-length element except the last, checksum and stop. The set of
 * each part (A, B or C) is the shortest the encoder finds, so a run of digits is in set C. Each
 * identifier is checked with its rule (length, character set, check digit, date); nothing is
 * encoded when one fails.
 *
 * @param elements The elements in the order they are written (at least one, no identifier twice).
 * @returns The values and the human readable text, or the reason there is no symbol.
 * @example
 * gs1Code128([{ ai: '01', value: '09501101530003' }])
 * // { ok: true, values: [105, 102, 1, 9, 50, 11, 1, 53, 0, 3, 71, 106], text: '(01)09501101530003' }
 */
export function gs1Code128(elements: readonly Gs1Element[]): Gs1Result {
  if (elements.length === 0) {
    return { ok: false, issue: 'empty' };
  }
  const seen = new Set<string>();
  const tokens: number[] = [FNC1];
  for (const [index, element] of elements.entries()) {
    const rule = AI_RULES[element.ai];
    if (rule === undefined) {
      return { ok: false, issue: 'unknownAi', ai: element.ai };
    }
    if (seen.has(element.ai)) {
      return { ok: false, issue: 'duplicateAi', ai: element.ai };
    }
    seen.add(element.ai);
    const issue = issueOf(element, rule);
    if (issue !== null) {
      return { ok: false, issue, ai: element.ai };
    }
    tokens.push(...Array.from(element.ai + element.value, (character) => character.charCodeAt(0)));
    if (rule.fixed === null && index < elements.length - 1) {
      tokens.push(FNC1);
    }
  }
  // Every character was checked against the rules: they are ASCII and the list is not empty.
  return {
    ok: true,
    values: code128Tokens(tokens) as readonly number[],
    text: elements.map((element) => `(${element.ai})${element.value}`).join(''),
  };
}

/**
 * The GTIN-14 of a product barcode: an EAN-8, UPC-A (12), EAN-13 or GTIN-14 with a valid check
 * digit, padded on the left with zeros.
 *
 * @param value The barcode of the product.
 * @returns The 14 digits, `null` when the value is not a GTIN.
 * @example
 * gtin14Of('4006381333931') // '04006381333931'
 */
export function gtin14Of(value: string): string | null {
  if (![8, 12, 13, 14].includes(value.length) || !/^\d+$/.test(value)) {
    return null;
  }
  return Number(value.at(-1)) === eanCheckDigit(value.slice(0, -1)) ? value.padStart(14, '0') : null;
}

/** Why the elements of a lot label cannot be made. */
export type LotElementsIssue = 'noGtin' | 'lotLength' | 'lotCharset' | 'expiry';

/** The elements of a lot label, or the reason they cannot be made. */
export type LotElementsResult =
  | { readonly ok: true; readonly elements: readonly Gs1Element[] }
  | { readonly ok: false; readonly issue: LotElementsIssue };

/**
 * The elements of the GS1-128 label of a lot, in the order `01` (GTIN), `17` (expiry, when the
 * lot has one) and `10` (lot code).
 *
 * @param barcodes The barcodes of the product that are not lot barcodes, in order: the first
 * that is a valid GTIN is used.
 * @param expiry The expiry of the lot (`YYYY-MM-DD`), `null` when it has none.
 * @param lot The code of the lot.
 * @returns The elements, or `noGtin` (no barcode is a GTIN), `expiry` (not a calendar date),
 * `lotLength` (empty or more than 20 characters) or `lotCharset` (a character outside the GS1 set).
 */
export function gs1LotElements(
  barcodes: readonly string[],
  expiry: string | null,
  lot: string,
): LotElementsResult {
  const gtin = barcodes.map(gtin14Of).find((candidate) => candidate !== null);
  if (gtin === undefined) {
    return { ok: false, issue: 'noGtin' };
  }
  const elements: Gs1Element[] = [{ ai: '01', value: gtin }];
  if (expiry !== null) {
    const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expiry);
    const month = Number(date?.[2]);
    const day = Number(date?.[3]);
    if (date === null || month < 1 || month > 12 || day < 1 || day > daysOf(Number(date[1]), month)) {
      return { ok: false, issue: 'expiry' };
    }
    elements.push({ ai: '17', value: date[1].slice(2) + date[2] + date[3] });
  }
  if (lot.length === 0 || lot.length > GS1_LOT_MAX_LENGTH) {
    return { ok: false, issue: 'lotLength' };
  }
  if (!GS1_CHARSET.test(lot)) {
    return { ok: false, issue: 'lotCharset' };
  }
  elements.push({ ai: '10', value: lot });
  return { ok: true, elements };
}
