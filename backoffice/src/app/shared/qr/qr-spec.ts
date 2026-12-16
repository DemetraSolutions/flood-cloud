/**
 * Constants and bit-level formulas of the QR Code symbol (ISO/IEC 18004) for the single
 * configuration this encoder supports: byte mode, error correction level M, versions 1 to 10.
 */

/** Smallest version the encoder produces. */
export const MIN_VERSION = 1;
/** Largest version the encoder produces. */
export const MAX_VERSION = 10;

/** Error correction block layout of one version at level M. */
export interface BlockLayout {
  /** Error correction codewords of each block. */
  readonly eccPerBlock: number;
  /** Number of blocks that carry the shorter data length. */
  readonly shortBlocks: number;
  /** Data codewords of a short block. */
  readonly shortLength: number;
  /** Number of blocks that carry one more data codeword than the short ones. */
  readonly longBlocks: number;
}

/** Block layouts at level M, indexed by version minus one. */
export const BLOCK_LAYOUTS: readonly BlockLayout[] = [
  { eccPerBlock: 10, shortBlocks: 1, shortLength: 16, longBlocks: 0 },
  { eccPerBlock: 16, shortBlocks: 1, shortLength: 28, longBlocks: 0 },
  { eccPerBlock: 26, shortBlocks: 1, shortLength: 44, longBlocks: 0 },
  { eccPerBlock: 18, shortBlocks: 2, shortLength: 32, longBlocks: 0 },
  { eccPerBlock: 24, shortBlocks: 2, shortLength: 43, longBlocks: 0 },
  { eccPerBlock: 16, shortBlocks: 4, shortLength: 27, longBlocks: 0 },
  { eccPerBlock: 18, shortBlocks: 4, shortLength: 31, longBlocks: 0 },
  { eccPerBlock: 22, shortBlocks: 2, shortLength: 38, longBlocks: 2 },
  { eccPerBlock: 22, shortBlocks: 3, shortLength: 36, longBlocks: 2 },
  { eccPerBlock: 26, shortBlocks: 4, shortLength: 43, longBlocks: 1 },
];

/** Centres of the alignment patterns along one axis, indexed by version minus one (empty for version 1). */
export const ALIGNMENT_CENTERS: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

/**
 * Side of the symbol in modules, quiet zone excluded.
 *
 * @param version - Version from 1 to 10.
 * @returns `17 + 4 * version`.
 */
export function symbolSize(version: number): number {
  return 17 + 4 * version;
}

/**
 * Total data codewords of a version at level M.
 *
 * @param version - Version from 1 to 10.
 * @returns The data codewords of all the blocks.
 */
export function dataCodewords(version: number): number {
  const layout = BLOCK_LAYOUTS[version - 1];
  return layout.shortBlocks * layout.shortLength + layout.longBlocks * (layout.shortLength + 1);
}

/**
 * Bits of the character count indicator in byte mode.
 *
 * @param version - Version from 1 to 10.
 * @returns 8 up to version 9, 16 from version 10.
 */
export function countBits(version: number): number {
  return version < 10 ? 8 : 16;
}

/**
 * Largest number of bytes a version holds in byte mode at level M.
 *
 * @param version - Version from 1 to 10.
 * @returns The byte capacity (14 for version 1, 213 for version 10).
 */
export function byteCapacity(version: number): number {
  return Math.floor((dataCodewords(version) * 8 - 4 - countBits(version)) / 8);
}

/**
 * Format information bits of level M and a mask: 5 data bits (level indicator 00, mask number)
 * with the 10-bit BCH(15,5) remainder, XORed with the mask pattern 101010000010010.
 *
 * @param mask - Mask number from 0 to 7.
 * @returns The 15 format bits as an integer.
 */
export function formatBits(mask: number): number {
  let remainder = mask;
  for (let i = 0; i < 10; i++) {
    remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  }
  return ((mask << 10) | remainder) ^ 0x5412;
}

/**
 * Version information bits: the 6-bit version with the 12-bit BCH(18,6) remainder (symbols of
 * version 7 and above only).
 *
 * @param version - Version from 7 to 10.
 * @returns The 18 version bits as an integer.
 */
export function versionBits(version: number): number {
  let remainder = version;
  for (let i = 0; i < 12; i++) {
    remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  }
  return (version << 12) | remainder;
}
