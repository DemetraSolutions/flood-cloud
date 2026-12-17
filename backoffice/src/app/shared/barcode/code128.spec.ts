import {
  code128Elements,
  code128Tokens,
  code128Values,
  code128Width,
  FNC1,
  START,
  STOP,
  SWITCH,
} from './code128';

/** The checksum of a list of values by the definition: start + sum(position * value), mod 103. */
function checksum(start: number, data: readonly number[]): number {
  return (start + data.reduce((sum, value, index) => sum + value * (index + 1), 0)) % 103;
}

/** The expected symbol: start, data, checksum and stop. */
function symbol(start: number, data: readonly number[]): number[] {
  return [start, ...data, checksum(start, data), STOP];
}

describe('code128Values', () => {
  it('encodes an all-digit text of even length in set C', () => {
    expect(code128Values('123456')).toEqual([105, 12, 34, 56, 44, 106]);
    expect(code128Values('00')).toEqual([105, 0, 2, 106]);
    expect(code128Values('42')).toEqual([105, 42, 44, 106]);
  });

  it('encodes text in set B', () => {
    // H = 72 - 32 = 40, i = 105 - 32 = 73; (104 + 40 + 73 * 2) mod 103 = 84.
    expect(code128Values('Hi')).toEqual([104, 40, 73, 84, 106]);
    expect(code128Values(' ~')).toEqual(symbol(104, [0, 94]));
  });

  it('uses the value 95 for DEL in set B', () => {
    expect(code128Values('\x7f')).toEqual(symbol(104, [95]));
  });

  it('starts in set A for a control character and switches to B for lower case', () => {
    // NUL = 64 and A = 33 in set A.
    expect(code128Values('\x00A')).toEqual(symbol(103, [64, 33]));
    expect(code128Values('A\x1f')).toEqual(symbol(103, [33, 95]));
    expect(code128Values('\x01a')).toEqual(symbol(103, [65, SWITCH.B, 65]));
  });

  it('switches from B to C for a long run of digits and back', () => {
    expect(code128Values('AB123456CD')).toEqual(
      symbol(104, [33, 34, SWITCH.C, 12, 34, 56, SWITCH.B, 35, 36]),
    );
  });

  it('keeps short digit runs in set B', () => {
    // Two digits between letters: switching to C and back costs more than it saves.
    expect(code128Values('A12B')).toEqual(symbol(104, [33, 17, 18, 34]));
  });

  it('uses set C for the digits at the end after the letters', () => {
    expect(code128Values('A1234')).toEqual(symbol(104, [33, SWITCH.C, 12, 34]));
  });

  it('encodes the last digit of an odd run in set B', () => {
    expect(code128Values('12345')).toEqual(symbol(105, [12, 34, SWITCH.B, 21]));
  });

  it('switches from A to C and back to A', () => {
    expect(code128Values('\x01123456\x02')).toEqual(
      symbol(103, [65, SWITCH.C, 12, 34, 56, SWITCH.A, 66]),
    );
  });

  it('refuses the empty text and the characters outside ASCII', () => {
    expect(code128Values('')).toBeNull();
    expect(code128Values('caffè')).toBeNull();
    expect(code128Values('日本')).toBeNull();
  });

  it('always ends with a valid checksum and the stop character', () => {
    for (const text of ['Flood Cloud', '665f1c2e9b1d4a0012ab34a1', 'ABC-abc-0123456789', '~}|{']) {
      const values = code128Values(text) as number[];
      expect(values.at(-1)).toBe(STOP);
      const start = values[0];
      expect([START.A, START.B, START.C]).toContain(start);
      expect(values.at(-2)).toBe(checksum(start, values.slice(1, -2)));
    }
  });
});

describe('code128Elements', () => {
  it('makes six elements of eleven modules for each character and thirteen for the stop', () => {
    const values = code128Values('Flood-Cloud 2026') as number[];
    const elements = code128Elements(values);
    expect(elements).toHaveLength((values.length - 1) * 6 + 7);
    for (let index = 0; index < values.length - 1; index++) {
      const part = elements.slice(index * 6, index * 6 + 6);
      expect(part.reduce((sum, width) => sum + width, 0)).toBe(11);
    }
    expect(elements.slice(-7).reduce((sum, width) => sum + width, 0)).toBe(13);
  });

  it('draws the known patterns', () => {
    // START B (104), 'H' (40), 'i' (73), checksum 84, STOP.
    expect(code128Elements([104, 40, 73, 84, 106]).join('')).toBe(
      '211214' + '231113' + '142112' + '124112' + '2331112',
    );
  });

  it('has a different pattern for every character', () => {
    const seen = new Set<string>();
    for (let value = 0; value <= 106; value++) {
      seen.add(code128Elements([value]).join(''));
    }
    expect(seen.size).toBe(107);
  });
});

describe('code128Width', () => {
  it('sums the elements: 11 modules for each character and 13 for the stop', () => {
    expect(code128Width([104, 40, 73, 84, 106])).toBe(11 * 4 + 13);
  });
});

describe('code128Tokens', () => {
  it('puts FNC1 (102) in set C after the start character', () => {
    expect(code128Tokens([FNC1, 0x30, 0x31])).toEqual(symbol(105, [102, 1]));
  });

  it('keeps FNC1 in set B and in set A without a switch', () => {
    expect(code128Tokens([FNC1, 0x41, 0x42])).toEqual(symbol(104, [102, 33, 34]));
    expect(code128Tokens([0x41, FNC1, 0x01])).toEqual(symbol(103, [33, 102, 65]));
  });

  it('does not make a digit pair across FNC1', () => {
    expect(code128Tokens([0x31, FNC1, 0x32])).toEqual(symbol(104, [17, 102, 18]));
  });

  it('refuses an empty list and a code beyond ASCII', () => {
    expect(code128Tokens([])).toBeNull();
    expect(code128Tokens([FNC1, 0x263a])).toBeNull();
  });
});
