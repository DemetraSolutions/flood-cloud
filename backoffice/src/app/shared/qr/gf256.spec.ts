import { generatorPolynomial, gfMultiply, reedSolomonRemainder } from './gf256';

describe('gfMultiply', () => {
  it('has 0 absorbing and 1 neutral', () => {
    expect(gfMultiply(0, 77)).toBe(0);
    expect(gfMultiply(77, 0)).toBe(0);
    expect(gfMultiply(1, 77)).toBe(77);
  });

  it('reduces by the field polynomial 0x11D: 0x80 times 2 is 0x1D', () => {
    expect(gfMultiply(0x80, 2)).toBe(0x1d);
    expect(gfMultiply(2, 2)).toBe(4);
  });

  it('is commutative and gives every non-zero element an inverse', () => {
    expect(gfMultiply(53, 199)).toBe(gfMultiply(199, 53));
    for (let a = 1; a < 256; a++) {
      const inverses = Array.from({ length: 255 }, (_, i) => i + 1).filter(
        (b) => gfMultiply(a, b) === 1,
      );
      expect(inverses.length).toBe(1);
    }
  });
});

describe('generatorPolynomial', () => {
  it('matches the published polynomial of degree 7', () => {
    expect(Array.from(generatorPolynomial(7))).toEqual([127, 122, 154, 164, 11, 68, 117]);
  });

  it('matches the published polynomial of degree 10', () => {
    expect(Array.from(generatorPolynomial(10))).toEqual([
      216, 194, 159, 111, 199, 94, 95, 113, 157, 193,
    ]);
  });

  it('is x + 1 for degree 1', () => {
    expect(Array.from(generatorPolynomial(1))).toEqual([1]);
  });
});

describe('reedSolomonRemainder', () => {
  it('reproduces the ISO/IEC 18004 worked example "01234567" (version 1-M)', () => {
    const data = [
      0x10, 0x20, 0x0c, 0x56, 0x61, 0x80, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec,
      0x11,
    ];
    expect(Array.from(reedSolomonRemainder(data, 10))).toEqual([
      0xa5, 0x24, 0xd4, 0xc1, 0xed, 0x36, 0xc7, 0x87, 0x2c, 0x55,
    ]);
  });

  it('reproduces the published "HELLO WORLD" example (version 1-M)', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(Array.from(reedSolomonRemainder(data, 10))).toEqual([
      196, 35, 39, 119, 235, 215, 231, 226, 93, 23,
    ]);
  });

  it('gives zeros for zero data and an empty block', () => {
    expect(Array.from(reedSolomonRemainder([0, 0, 0], 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(reedSolomonRemainder([], 3))).toEqual([0, 0, 0]);
  });

  it('makes the codeword a multiple of the generator: the remainder of data and ecc is zero', () => {
    const data = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    const ecc = Array.from(reedSolomonRemainder(data, 7));
    expect(Array.from(reedSolomonRemainder([...data, ...ecc], 7))).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});
