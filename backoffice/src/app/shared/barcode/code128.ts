import { ElementWidths } from './barcode.types';

/** The three code sets of Code 128. */
export type CodeSet = 'A' | 'B' | 'C';

/**
 * Element widths of the 107 symbol characters of Code 128 (ISO/IEC 15417, table 1), as the
 * digits of bar, space, bar, space, bar, space; the stop character (106) has a final bar.
 * Index = value of the character.
 */
const PATTERNS: readonly string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212',
  '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221',
  '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221',
  '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321',
  '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131',
  '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131',
  '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111',
  '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242',
  '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311',
  '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

/** Value of the character that starts a symbol in each set (`START A`, `START B`, `START C`). */
export const START: Readonly<Record<CodeSet, number>> = { A: 103, B: 104, C: 105 };

/** Value of the character that switches to each set. */
export const SWITCH: Readonly<Record<CodeSet, number>> = { A: 101, B: 100, C: 99 };

/** Value of the stop character. */
export const STOP = 106;

/** Value of the FNC1 character (the same in the three sets). */
export const FNC1_VALUE = 102;

/**
 * The token that stands for FNC1 in the list of characters `code128Tokens` takes (a character
 * code is never negative).
 */
export const FNC1 = -1;

/** Modulus of the checksum. */
const CHECKSUM_MODULUS = 103;

const SETS: readonly CodeSet[] = ['B', 'A', 'C'];

/** Whether a character code is a digit. */
function isDigit(code: number | undefined): boolean {
  return code !== undefined && code >= 0x30 && code <= 0x39;
}

/**
 * The value a character has in set A or B; `null` when the set cannot encode it. Set A has the
 * control characters and the capitals (`0x00..0x5F`), set B the printable characters and DEL
 * (`0x20..0x7F`).
 */
function singleValue(code: number, set: 'A' | 'B'): number | null {
  if (code === FNC1) {
    return FNC1_VALUE;
  }
  if (set === 'A') {
    if (code <= 0x1f) {
      return code + 64;
    }
    return code <= 0x5f ? code - 32 : null;
  }
  return code >= 0x20 && code <= 0x7f ? code - 32 : null;
}

/** A step of the shortest path through the code sets. */
interface Step {
  readonly from: number;
  readonly fromSet: CodeSet;
  /** Values emitted by the step (a switch character, or the value of the characters encoded). */
  readonly value: number;
}

/**
 * The values of the characters of a Code 128 symbol for a text (start character, data and
 * switch characters, checksum and stop), with the fewest characters possible: the set of each
 * part is chosen by dynamic programming, so a run of digits uses set C as soon as that makes the
 * symbol shorter, and a control character moves to set A.
 *
 * @param text The text to encode.
 * @returns The values in order, or `null` when the text is empty or has a character that is not
 * ASCII (every ASCII character has a value in set A or B, so the rest always succeeds).
 * @example
 * code128Values('Hi') // [104, 40, 73, 84, 106]
 * code128Values('123456') // [105, 12, 34, 56, 44, 106]
 */
export function code128Values(text: string): readonly number[] | null {
  return code128Tokens(Array.from(text, (character) => character.codePointAt(0) as number));
}

/**
 * Like {@link code128Values} for a list of character codes in which {@link FNC1} may appear (GS1-128
 * puts it first and after each variable-length element). FNC1 costs one character in any set and
 * does not change the set, but it splits a run of digits: the pair that would cross it is not made.
 *
 * @param codes ASCII character codes and {@link FNC1} tokens.
 * @returns The values in order, or `null` when the list is empty or has a code beyond ASCII.
 * @example
 * code128Tokens([FNC1, 0x30, 0x31]) // [105, 102, 1, 3, 106]
 */
export function code128Tokens(codes: readonly number[]): readonly number[] | null {
  if (codes.length === 0 || codes.some((code) => code > 0x7f)) {
    return null;
  }
  const count = codes.length;
  const cost: Record<CodeSet, number[]> = {
    A: Array(count + 1).fill(Infinity),
    B: Array(count + 1).fill(Infinity),
    C: Array(count + 1).fill(Infinity),
  };
  const step: Record<CodeSet, (Step | null)[]> = {
    A: Array(count + 1).fill(null),
    B: Array(count + 1).fill(null),
    C: Array(count + 1).fill(null),
  };
  for (const set of SETS) {
    cost[set][0] = 1;
  }
  // Encoding a character moves from a cell to one cell only (a set and a position have one
  // source), so no comparison with an earlier cost is needed; only the switches compete.
  const relax = (from: number, fromSet: CodeSet, to: number, toSet: CodeSet, value: number) => {
    cost[toSet][to] = cost[fromSet][from] + 1;
    step[toSet][to] = { from, fromSet, value };
  };
  for (let index = 0; index < count; index++) {
    // A switch is worth it only when there is something left to encode.
    const snapshot = SETS.map((set) => [set, cost[set][index]] as const);
    for (const [fromSet, fromCost] of snapshot) {
      for (const toSet of SETS) {
        if (toSet !== fromSet && fromCost + 1 < cost[toSet][index]) {
          cost[toSet][index] = fromCost + 1;
          step[toSet][index] = { from: index, fromSet, value: SWITCH[toSet] };
        }
      }
    }
    const code = codes[index];
    for (const set of ['B', 'A'] as const) {
      const value = singleValue(code, set);
      if (value !== null) {
        relax(index, set, index + 1, set, value);
      }
    }
    if (code === FNC1) {
      relax(index, 'C', index + 1, 'C', FNC1_VALUE);
    }
    if (isDigit(code) && isDigit(codes[index + 1])) {
      relax(index, 'C', index + 2, 'C', (code - 0x30) * 10 + (codes[index + 1] - 0x30));
    }
  }
  const last = SETS.reduce((best, set) => (cost[set][count] < cost[best][count] ? set : best));
  const values: number[] = [];
  let position = count;
  let set: CodeSet = last;
  for (let current = step[set][position]; current !== null; current = step[set][position]) {
    values.push(current.value);
    position = current.from;
    set = current.fromSet;
  }
  values.reverse();
  return finish(set, values);
}

/**
 * Adds the start character (of the set the path began in), the checksum and the stop character.
 */
function finish(firstSet: CodeSet, data: readonly number[]): readonly number[] {
  const start = START[firstSet];
  const sum = data.reduce((total, value, index) => total + value * (index + 1), start);
  return [start, ...data, sum % CHECKSUM_MODULUS, STOP];
}

/**
 * The widths of the elements of a symbol made of the given values (each value one character of
 * six elements, the stop one of seven).
 *
 * @param values Values of the characters, as `code128Values` returns them.
 */
export function code128Elements(values: readonly number[]): ElementWidths {
  return values.flatMap((value) => Array.from(PATTERNS[value], Number));
}

/**
 * The width of a Code 128 symbol in modules, without the quiet zones.
 *
 * @param values Values of the characters.
 */
export function code128Width(values: readonly number[]): number {
  return code128Elements(values).reduce((total, width) => total + width, 0);
}
