import { eanCheckDigit, eanElements, eanLength } from './ean';

/** The bits of a list of element widths (the first element is a bar). */
function bits(elements: readonly number[]): string {
  return elements.map((width, index) => (index % 2 === 0 ? '1' : '0').repeat(width)).join('');
}

describe('eanCheckDigit', () => {
  it('computes the check digit of the known codes', () => {
    expect(eanCheckDigit('400638133393')).toBe(1);
    expect(eanCheckDigit('9638507')).toBe(4);
    expect(eanCheckDigit('590123412345')).toBe(7);
    expect(eanCheckDigit('000000000000')).toBe(0);
  });
});

describe('eanLength', () => {
  it('accepts 13 and 8 digits with a valid check digit', () => {
    expect(eanLength('4006381333931')).toBe(13);
    expect(eanLength('96385074')).toBe(8);
  });

  it('refuses a wrong check digit, another length and anything but digits', () => {
    expect(eanLength('4006381333932')).toBeNull();
    expect(eanLength('96385075')).toBeNull();
    expect(eanLength('400638133393')).toBeNull();
    expect(eanLength('40063813339a1')).toBeNull();
    expect(eanLength('')).toBeNull();
  });
});

describe('eanElements', () => {
  it('draws EAN-13 4006381333931: 95 modules, guards and center', () => {
    const drawn = bits(eanElements('4006381333931'));
    expect(drawn).toHaveLength(95);
    expect(drawn.slice(0, 3)).toBe('101');
    expect(drawn.slice(45, 50)).toBe('01010');
    expect(drawn.slice(92)).toBe('101');
    // First digit 4: the left half uses L G L L G G for 0 0 6 3 8 1.
    const left = ['0001101', '0100111', '0101111', '0111101', '0001001', '0110011'];
    expect(drawn.slice(3, 45)).toBe(left.join(''));
    // The right half uses R codes for 3 3 3 9 3 1.
    const right = ['1000010', '1000010', '1000010', '1110100', '1000010', '1100110'];
    expect(drawn.slice(50, 92)).toBe(right.join(''));
  });

  it('draws EAN-8 96385074: 67 modules', () => {
    const drawn = bits(eanElements('96385074'));
    expect(drawn).toHaveLength(67);
    expect(drawn.slice(0, 3)).toBe('101');
    expect(drawn.slice(31, 36)).toBe('01010');
    expect(drawn.slice(64)).toBe('101');
    const left = ['0001011', '0101111', '0111101', '0110111'];
    expect(drawn.slice(3, 31)).toBe(left.join(''));
    const right = ['1001110', '1110010', '1000100', '1011100'];
    expect(drawn.slice(36, 64)).toBe(right.join(''));
  });

  it('draws the first digit of EAN-13 with all L codes when it is 0', () => {
    const drawn = bits(eanElements('0012345678905'));
    expect(drawn.slice(3, 10)).toBe('0001101');
    expect(drawn.slice(10, 17)).toBe('0011001');
  });
});
