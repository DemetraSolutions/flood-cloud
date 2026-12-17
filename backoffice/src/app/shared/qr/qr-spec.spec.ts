import {
  ALIGNMENT_CENTERS,
  BLOCK_LAYOUTS,
  MAX_VERSION,
  MIN_VERSION,
  byteCapacity,
  countBits,
  dataCodewords,
  formatBits,
  symbolSize,
  versionBits,
} from './qr-spec';

const VERSIONS = Array.from({ length: MAX_VERSION - MIN_VERSION + 1 }, (_, i) => i + MIN_VERSION);

describe('QR specification tables (level M)', () => {
  it('supports versions 1 to 10', () => {
    expect(MIN_VERSION).toBe(1);
    expect(MAX_VERSION).toBe(10);
    expect(BLOCK_LAYOUTS.length).toBe(10);
    expect(ALIGNMENT_CENTERS.length).toBe(10);
  });

  it('gives the side of each version', () => {
    expect(VERSIONS.map(symbolSize)).toEqual([21, 25, 29, 33, 37, 41, 45, 49, 53, 57]);
  });

  it('gives the data codewords of the ISO/IEC 18004 table 7', () => {
    expect(VERSIONS.map(dataCodewords)).toEqual([16, 28, 44, 64, 86, 108, 124, 154, 182, 216]);
  });

  it('adds up to the total codewords of each version', () => {
    const totals = VERSIONS.map((version) => {
      const layout = BLOCK_LAYOUTS[version - 1];
      return dataCodewords(version) + layout.eccPerBlock * (layout.shortBlocks + layout.longBlocks);
    });
    expect(totals).toEqual([26, 44, 70, 100, 134, 172, 196, 242, 292, 346]);
  });

  it('gives the byte capacity of each version', () => {
    expect(VERSIONS.map(byteCapacity)).toEqual([14, 26, 42, 62, 84, 106, 122, 152, 180, 213]);
  });

  it('uses an 8-bit character count up to version 9 and a 16-bit one from version 10', () => {
    expect(countBits(9)).toBe(8);
    expect(countBits(10)).toBe(16);
  });

  it('lists as many alignment centres as the symbol needs', () => {
    expect(ALIGNMENT_CENTERS[0]).toEqual([]);
    for (const version of VERSIONS.slice(1)) {
      const centers = ALIGNMENT_CENTERS[version - 1];
      expect(centers[0]).toBe(6);
      expect(centers[centers.length - 1]).toBe(symbolSize(version) - 7);
    }
  });
});

describe('formatBits', () => {
  it('matches the ISO/IEC 18004 table of the format information for level M, all eight masks', () => {
    expect(
      Array.from({ length: 8 }, (_, mask) => formatBits(mask).toString(2).padStart(15, '0')),
    ).toEqual([
      '101010000010010',
      '101000100100101',
      '101111001111100',
      '101101101001011',
      '100010111111001',
      '100000011001110',
      '100111110010111',
      '100101010100000',
    ]);
  });
});

describe('versionBits', () => {
  it('matches the ISO/IEC 18004 table of the version information', () => {
    expect([7, 8, 9, 10].map(versionBits)).toEqual([0x07c94, 0x085bc, 0x09a99, 0x0a4d3]);
  });
});
