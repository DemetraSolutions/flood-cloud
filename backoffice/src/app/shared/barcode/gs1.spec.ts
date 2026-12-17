import { FNC1_VALUE, START, STOP } from './code128';
import { Gs1Element, gs1Code128, gs1LotElements, gtin14Of } from './gs1';

/** Marks FNC1 in decoded text. */
const FNC1_MARK = '|';

/**
 * An independent decoder of Code 128 (ISO/IEC 15417 tables): checks the checksum and the stop,
 * follows the set switches and returns the text, with FNC1 as `|`.
 */
function decode(values: readonly number[]): string {
  const [start, ...rest] = values;
  expect(rest.at(-1)).toBe(STOP);
  const checksum = rest.at(-2) as number;
  const data = rest.slice(0, -2);
  expect(checksum).toBe((start + data.reduce((sum, value, index) => sum + value * (index + 1), 0)) % 103);
  let set: 'A' | 'B' | 'C' = start === START.A ? 'A' : start === START.B ? 'B' : 'C';
  let text = '';
  for (const value of data) {
    if (value === FNC1_VALUE) {
      text += FNC1_MARK;
    } else if (value === 99 && set !== 'C') {
      set = 'C';
    } else if (value === 100 && set !== 'B') {
      set = 'B';
    } else if (value === 101 && set !== 'A') {
      set = 'A';
    } else if (set === 'C') {
      text += String(value).padStart(2, '0');
    } else {
      text += String.fromCharCode(set === 'B' || value < 64 ? value + 32 : value - 64);
    }
  }
  return text;
}

const GTIN = '09501101530003';

function ok(elements: readonly Gs1Element[]) {
  const result = gs1Code128(elements);
  if (!result.ok) {
    throw new Error(`expected a symbol, got ${result.issue}`);
  }
  return result;
}

describe('gs1Code128', () => {
  it('encodes (01)09501101530003 as the values worked out by hand from the checksum rule', () => {
    // Start C 105, FNC1 102, then the pairs 01 09 50 11 01 53 00 03;
    // checksum = (105 + 102*1 + 1*2 + 9*3 + 50*4 + 11*5 + 1*6 + 53*7 + 0*8 + 3*9) mod 103 = 895 mod 103 = 71.
    const result = ok([{ ai: '01', value: GTIN }]);
    expect(result.values).toEqual([105, 102, 1, 9, 50, 11, 1, 53, 0, 3, 71, 106]);
    expect(result.text).toBe('(01)09501101530003');
  });

  it('starts with start C and FNC1 when the data begins with digits', () => {
    const { values } = ok([{ ai: '17', value: '261231' }]);
    expect(values.slice(0, 2)).toEqual([START.C, FNC1_VALUE]);
  });

  it('writes GTIN, expiry and lot as FNC1 + (01)(17)(10), with no FNC1 after the last element', () => {
    const result = ok([
      { ai: '01', value: GTIN },
      { ai: '17', value: '261231' },
      { ai: '10', value: 'AB-123' },
    ]);
    expect(decode(result.values)).toBe(`${FNC1_MARK}01${GTIN}17261231` + '10AB-123');
    expect(result.text).toBe(`(01)${GTIN}(17)261231(10)AB-123`);
    expect(result.values.filter((value) => value === FNC1_VALUE)).toHaveLength(1);
  });

  it('puts FNC1 after a variable-length element that is not the last, never after a fixed one', () => {
    const variable = ok([
      { ai: '10', value: 'LOT7' },
      { ai: '21', value: '99' },
      { ai: '30', value: '12' },
    ]);
    expect(decode(variable.values)).toBe(`${FNC1_MARK}10LOT7${FNC1_MARK}2199${FNC1_MARK}3012`);
    const fixed = ok([
      { ai: '17', value: '261231' },
      { ai: '10', value: 'A' },
    ]);
    expect(decode(fixed.values)).toBe(`${FNC1_MARK}17261231` + '10A');
  });

  it.each([
    ['an even run of digits', '123456'],
    ['an odd run of digits', '12345'],
    ['a single digit', '7'],
    ['letters then digits', 'AB1234'],
    ['digits then letters', '1234AB'],
    ['digits between letters', 'A1234B'],
    ['lower case', 'lot-a1'],
    ['all the symbols', '!"%&\'()*+,-./:;<=>?_'],
  ])('encodes a lot code with %s and decodes to the same text', (_, lot) => {
    const result = ok([
      { ai: '01', value: GTIN },
      { ai: '17', value: '261231' },
      { ai: '10', value: lot },
    ]);
    expect(decode(result.values)).toBe(`${FNC1_MARK}01${GTIN}17261231` + `10${lot}`);
  });

  it('uses set C for the digits of the identifiers and set B for the letters of the lot', () => {
    const { values } = ok([
      { ai: '01', value: GTIN },
      { ai: '10', value: 'ABC' },
    ]);
    // Start C, FNC1, 8 pairs (01 + 13 digits... 7 pairs), pair 10, switch to B, A B C, checksum, stop.
    expect(values).toContain(100);
    expect(values.filter((value) => value === 100)).toHaveLength(1);
    expect(values.length).toBe(1 + 1 + 8 + 1 + 1 + 3 + 1 + 1);
  });

  it('accepts an SSCC, a second GTIN, the dates and the counts', () => {
    expect(decode(ok([{ ai: '00', value: '106141411234567897' }]).values)).toBe(
      `${FNC1_MARK}00106141411234567897`,
    );
    for (const ai of ['11', '13', '15', '16', '17']) {
      expect(ok([{ ai, value: '260131' }]).text).toBe(`(${ai})260131`);
    }
    expect(ok([{ ai: '02', value: GTIN }]).text).toBe(`(02)${GTIN}`);
    expect(ok([{ ai: '37', value: '12345678' }]).text).toBe('(37)12345678');
  });

  it('accepts DD = 00 and 29 February only in a leap year', () => {
    expect(gs1Code128([{ ai: '17', value: '261200' }]).ok).toBe(true);
    expect(gs1Code128([{ ai: '17', value: '240229' }]).ok).toBe(true);
    expect(gs1Code128([{ ai: '17', value: '250229' }])).toEqual({ ok: false, issue: 'date', ai: '17' });
  });

  it.each<[string, Gs1Element[], string, string | undefined]>([
    ['no element', [], 'empty', undefined],
    ['an unknown identifier', [{ ai: '99', value: '1' }], 'unknownAi', '99'],
    ['a repeated identifier', [{ ai: '10', value: 'A' }, { ai: '10', value: 'B' }], 'duplicateAi', '10'],
    ['a GTIN of 13 digits', [{ ai: '01', value: '9501101530003' }], 'length', '01'],
    ['a date of 5 digits', [{ ai: '17', value: '26123' }], 'length', '17'],
    ['an empty lot', [{ ai: '10', value: '' }], 'length', '10'],
    ['a lot of 21 characters', [{ ai: '10', value: 'A'.repeat(21) }], 'length', '10'],
    ['a count of 9 digits', [{ ai: '30', value: '123456789' }], 'length', '30'],
    ['a space in the lot', [{ ai: '10', value: 'A B' }], 'charset', '10'],
    ['an accent in the lot', [{ ai: '10', value: 'caffè' }], 'charset', '10'],
    ['a letter in a GTIN', [{ ai: '01', value: '0950110153000A' }], 'charset', '01'],
    ['a letter in a count', [{ ai: '37', value: '1A' }], 'charset', '37'],
    ['a wrong check digit in a GTIN', [{ ai: '01', value: '09501101530004' }], 'checkDigit', '01'],
    ['a wrong check digit in an SSCC', [{ ai: '00', value: '106141411234567890' }], 'checkDigit', '00'],
    ['month 13', [{ ai: '17', value: '261301' }], 'date', '17'],
    ['month 00', [{ ai: '17', value: '260001' }], 'date', '17'],
    ['day 32', [{ ai: '17', value: '260132' }], 'date', '17'],
    ['30 February', [{ ai: '17', value: '260230' }], 'date', '17'],
    ['31 April', [{ ai: '15', value: '260431' }], 'date', '15'],
  ])('refuses %s', (_, elements, issue, ai) => {
    expect(gs1Code128(elements)).toEqual(ai === undefined ? { ok: false, issue } : { ok: false, issue, ai });
  });
});

describe('gtin14Of', () => {
  it.each([
    ['4006381333931', '04006381333931'],
    ['96385074', '00000096385074'],
    ['036000291452', '00036000291452'],
    ['09501101530003', '09501101530003'],
    ['19501101530000', '19501101530000'],
  ])('pads the GTIN %s to 14 digits', (value, gtin) => {
    expect(gtin14Of(value)).toBe(gtin);
  });

  it.each(['', '123', '4006381333932', '036000291453', '0950110153000A', '123456789012345'])(
    'is null for %s',
    (value) => {
      expect(gtin14Of(value)).toBeNull();
    },
  );
});

describe('gs1LotElements', () => {
  it('makes (01)(17)(10) with the first barcode that is a GTIN and the expiry as YYMMDD', () => {
    expect(gs1LotElements(['PLU-1', '4006381333931', '96385074'], '2026-12-31', 'L-2026-001')).toEqual({
      ok: true,
      elements: [
        { ai: '01', value: '04006381333931' },
        { ai: '17', value: '261231' },
        { ai: '10', value: 'L-2026-001' },
      ],
    });
  });

  it('leaves out (17) for a lot without expiry', () => {
    expect(gs1LotElements(['4006381333931'], null, 'A')).toEqual({
      ok: true,
      elements: [
        { ai: '01', value: '04006381333931' },
        { ai: '10', value: 'A' },
      ],
    });
  });

  it('refuses a product without a GTIN', () => {
    expect(gs1LotElements([], null, 'A')).toEqual({ ok: false, issue: 'noGtin' });
    expect(gs1LotElements(['ABC', '4006381333932'], null, 'A')).toEqual({ ok: false, issue: 'noGtin' });
  });

  it.each(['2026-13-01', '2026-02-30', '2025-02-29', '2026-12-00', '26-12-31', 'tomorrow', ''])(
    'refuses the expiry %s',
    (expiry) => {
      expect(gs1LotElements(['4006381333931'], expiry, 'A')).toEqual({ ok: false, issue: 'expiry' });
    },
  );

  it('accepts 29 February of a leap year and the last day of the year', () => {
    expect(gs1LotElements(['4006381333931'], '2028-02-29', 'A').ok).toBe(true);
    expect(gs1LotElements(['4006381333931'], '2099-12-31', 'A').ok).toBe(true);
  });

  it('refuses a lot code that is empty or longer than 20 characters', () => {
    expect(gs1LotElements(['4006381333931'], null, '')).toEqual({ ok: false, issue: 'lotLength' });
    expect(gs1LotElements(['4006381333931'], null, 'A'.repeat(21))).toEqual({
      ok: false,
      issue: 'lotLength',
    });
    expect(gs1LotElements(['4006381333931'], null, 'A'.repeat(20)).ok).toBe(true);
  });

  it.each(['L 1', 'lòt', 'L#1', 'L@1', 'L[1]', 'L{1}', 'L~1', 'L\\1', 'L^1', 'L|1', 'L`1', 'L$1'])(
    'refuses the lot code %s: not in the GS1 character set',
    (lot) => {
      expect(gs1LotElements(['4006381333931'], null, lot)).toEqual({ ok: false, issue: 'lotCharset' });
    },
  );
});
