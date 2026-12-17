import { reedSolomonRemainder } from './gf256';
import {
  MAX_QR_BYTES,
  QrTooLongError,
  buildDataCodewords,
  chooseVersion,
  encodeQr,
  interleaveBlocks,
  tryEncodeQr,
} from './qr-encoder';
import { formatBits, symbolSize, versionBits } from './qr-spec';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('chooseVersion', () => {
  it('picks the smallest version that holds the bytes', () => {
    expect(chooseVersion(0)).toBe(1);
    expect(chooseVersion(14)).toBe(1);
    expect(chooseVersion(15)).toBe(2);
    expect(chooseVersion(26)).toBe(2);
    expect(chooseVersion(27)).toBe(3);
    expect(chooseVersion(106)).toBe(6);
    expect(chooseVersion(107)).toBe(7);
    expect(chooseVersion(213)).toBe(10);
  });

  it('returns null past the capacity of version 10', () => {
    expect(chooseVersion(214)).toBeNull();
  });
});

describe('buildDataCodewords', () => {
  it('writes mode 0100, the count, the byte, the terminator and the 0xEC 0x11 padding', () => {
    // 0100 00000001 01100001 0000 -> 40 16 10, then pad codewords up to 16.
    expect(buildDataCodewords(bytes('a'), 1)).toEqual([
      0x40, 0x16, 0x10, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11,
      0xec,
    ]);
  });

  it('fills a version exactly with no padding when the text is at capacity', () => {
    const codewords = buildDataCodewords(bytes('x'.repeat(14)), 1);
    expect(codewords.length).toBe(16);
    expect(codewords.slice(0, 3)).toEqual([0x40, 0xe7, 0x87]);
    expect(codewords[15]).toBe(0x80);
  });

  it('writes a 16-bit count from version 10', () => {
    const codewords = buildDataCodewords(bytes('a'), 10);
    // 0100 0000000000000001 01100001 0000 -> 40 00 16 10, then the pad codewords.
    expect(codewords.slice(0, 5)).toEqual([0x40, 0x00, 0x16, 0x10, 0xec]);
    expect(codewords.length).toBe(216);
  });
});

describe('interleaveBlocks', () => {
  const data = (version: number, count: number) =>
    Array.from({ length: count }, (_, i) => (i * 7 + 3) % 256);

  it('keeps one block as it is and appends its ecc (version 1)', () => {
    const block = data(1, 16);
    const result = interleaveBlocks(block, 1);
    expect(result.slice(0, 16)).toEqual(block);
    expect(result.slice(16)).toEqual(Array.from(reedSolomonRemainder(block, 10)));
  });

  it('alternates the data of equal blocks (version 5: two blocks of 43)', () => {
    const block = data(5, 86);
    const result = interleaveBlocks(block, 5);
    expect(result.length).toBe(134);
    expect(result.slice(0, 4)).toEqual([block[0], block[43], block[1], block[44]]);
    const ecc0 = Array.from(reedSolomonRemainder(block.slice(0, 43), 24));
    const ecc1 = Array.from(reedSolomonRemainder(block.slice(43), 24));
    expect(result.slice(86, 90)).toEqual([ecc0[0], ecc1[0], ecc0[1], ecc1[1]]);
  });

  it('puts the extra codewords of the long blocks after the columns of the short ones (version 8)', () => {
    const block = data(8, 154);
    const result = interleaveBlocks(block, 8);
    expect(result.length).toBe(242);
    // Blocks of 38, 38, 39, 39: block 2 starts at 76, block 3 at 115.
    expect(result.slice(152, 154)).toEqual([block[76 + 38], block[115 + 38]]);
    expect(result[154]).toBe(reedSolomonRemainder(block.slice(0, 38), 22)[0]);
    expect(result[157]).toBe(reedSolomonRemainder(block.slice(115), 22)[0]);
  });
});

describe('encodeQr', () => {
  it('draws the three finder patterns, the timing patterns and the dark module', () => {
    const { modules, version } = encodeQr('flood');
    const size = symbolSize(version);
    expect(modules.length).toBe(size);
    expect(modules.every((row) => row.length === size)).toBe(true);
    const finder = ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######'];
    const at = (top: number, left: number) =>
      finder.map((_, y) =>
        modules[top + y]
          .slice(left, left + 7)
          .map((dark) => (dark ? '#' : '.'))
          .join(''),
      );
    expect(at(0, 0)).toEqual(finder);
    expect(at(0, size - 7)).toEqual(finder);
    expect(at(size - 7, 0)).toEqual(finder);
    for (let i = 8; i < size - 8; i++) {
      expect(modules[6][i]).toBe(i % 2 === 0);
      expect(modules[i][6]).toBe(i % 2 === 0);
    }
    expect(modules[size - 8][8]).toBe(true);
    expect(modules[7].slice(0, 8).some(Boolean)).toBe(false);
  });

  it('writes the format information of the chosen mask in both places', () => {
    const { modules, mask, version } = encodeQr('https://example.com/t/1');
    const size = symbolSize(version);
    const bits = formatBits(mask);
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i < 8; i++) {
      expect(modules[8][size - 1 - i]).toBe(bit(i));
    }
    for (let i = 8; i < 15; i++) {
      expect(modules[size - 15 + i][8]).toBe(bit(i));
    }
    for (let i = 0; i < 6; i++) {
      expect(modules[i][8]).toBe(bit(i));
    }
    expect(modules[7][8]).toBe(bit(6));
    expect(modules[8][8]).toBe(bit(7));
    expect(modules[8][7]).toBe(bit(8));
    for (let i = 9; i < 15; i++) {
      expect(modules[8][14 - i]).toBe(bit(i));
    }
  });

  it('writes the version information of versions 7 and above in both places', () => {
    const { modules, version } = encodeQr('v'.repeat(150));
    expect(version).toBe(8);
    const size = symbolSize(version);
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      expect(modules[Math.floor(i / 3)][size - 11 + (i % 3)]).toBe(dark);
      expect(modules[size - 11 + (i % 3)][Math.floor(i / 3)]).toBe(dark);
    }
  });

  it('is deterministic and picks a mask from 0 to 7', () => {
    const first = encodeQr('https://pay.example/t/abc');
    const second = encodeQr('https://pay.example/t/abc');
    expect(second).toEqual(first);
    expect(first.mask).toBeGreaterThanOrEqual(0);
    expect(first.mask).toBeLessThanOrEqual(7);
  });

  it('gives different symbols to different texts', () => {
    expect(encodeQr('table-1').modules).not.toEqual(encodeQr('table-2').modules);
  });

  it('encodes the empty text', () => {
    const { version, modules } = encodeQr('');
    expect(version).toBe(1);
    expect(modules.length).toBe(21);
  });

  it('measures the text in UTF-8 bytes, not in characters', () => {
    // 71 euro signs take 213 bytes (the capacity of version 10), 72 take 216.
    expect(encodeQr('€'.repeat(71)).version).toBe(10);
    expect(() => encodeQr('€'.repeat(72))).toThrow(QrTooLongError);
    expect(encodeQr('é'.repeat(7)).version).toBe(1);
    expect(encodeQr('é'.repeat(8)).version).toBe(2);
  });

  it('chooses the version from the capacity: 14 bytes fit version 1, 213 fit version 10', () => {
    expect(encodeQr('a'.repeat(14)).version).toBe(1);
    expect(encodeQr('a'.repeat(15)).version).toBe(2);
    expect(encodeQr('a'.repeat(MAX_QR_BYTES)).version).toBe(10);
  });

  it('throws a typed error that names the size and the limit when the text is too long', () => {
    const text = 'a'.repeat(MAX_QR_BYTES + 1);
    expect(() => encodeQr(text)).toThrow(QrTooLongError);
    try {
      encodeQr(text);
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as QrTooLongError).name).toBe('QrTooLongError');
      expect((error as QrTooLongError).bytes).toBe(214);
      expect((error as QrTooLongError).max).toBe(213);
      expect((error as QrTooLongError).message).toBe(
        'The text takes 214 bytes, the QR code holds at most 213.',
      );
    }
  });
});

describe('tryEncodeQr', () => {
  it('returns the symbol, or null when the text does not fit', () => {
    expect(tryEncodeQr('abc')).toEqual(encodeQr('abc'));
    expect(tryEncodeQr('a'.repeat(MAX_QR_BYTES + 1))).toBeNull();
  });
});
