import { reedSolomonRemainder } from './gf256';
import { MASK_COUNT, isMasked, maskPenalty, type ModuleGrid } from './qr-mask';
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

/** Largest text, in UTF-8 bytes, the encoder accepts (version 10, level M). */
export const MAX_QR_BYTES = byteCapacity(MAX_VERSION);

/** Thrown when the text does not fit in the largest supported symbol. */
export class QrTooLongError extends Error {
  /** Size of the text in UTF-8 bytes. */
  readonly bytes: number;
  /** Largest size supported, in UTF-8 bytes. */
  readonly max: number;

  /**
   * @param bytes - Size of the rejected text in UTF-8 bytes.
   */
  constructor(bytes: number) {
    super(`The text takes ${bytes} bytes, the QR code holds at most ${MAX_QR_BYTES}.`);
    this.name = 'QrTooLongError';
    this.bytes = bytes;
    this.max = MAX_QR_BYTES;
  }
}

/** A built QR Code symbol. */
export interface QrSymbol {
  /** Version from 1 to 10. */
  readonly version: number;
  /** Mask number from 0 to 7 the encoder chose. */
  readonly mask: number;
  /** The modules, row first, quiet zone excluded; `true` is dark. */
  readonly modules: ModuleGrid;
}

/**
 * Smallest version that holds a number of bytes.
 *
 * @param bytes - Size of the data in bytes.
 * @returns The version from 1 to 10, or `null` when even version 10 is too small.
 */
export function chooseVersion(bytes: number): number | null {
  for (let version = MIN_VERSION; version <= MAX_VERSION; version++) {
    if (bytes <= byteCapacity(version)) {
      return version;
    }
  }
  return null;
}

/**
 * Data codewords of a byte-mode segment: mode indicator 0100, character count, the bytes,
 * terminator (always four bits: the capacity of every version leaves room for them), padding to a whole codeword and the alternating pad codewords 0xEC and 0x11.
 *
 * @param data - The UTF-8 bytes.
 * @param version - Version from 1 to 10 (it must hold the data).
 * @returns Exactly the data codewords of the version.
 */
export function buildDataCodewords(data: Uint8Array, version: number): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  };
  push(0b0100, 4);
  push(data.length, countBits(version));
  for (const byte of data) {
    push(byte, 8);
  }
  push(0, 4);
  push(0, (8 - (bits.length % 8)) % 8);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    codewords.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  }
  for (let pad = 0xec; codewords.length < dataCodewords(version); pad ^= 0xec ^ 0x11) {
    codewords.push(pad);
  }
  return codewords;
}

/**
 * Splits the data codewords in blocks, adds the Reed-Solomon codewords to each block and
 * interleaves them: first the data codewords column by column, then the error correction ones.
 *
 * @param data - The data codewords of the version.
 * @param version - Version from 1 to 10.
 * @returns The codewords in the order they are placed in the symbol.
 */
export function interleaveBlocks(data: readonly number[], version: number): number[] {
  const layout = BLOCK_LAYOUTS[version - 1];
  const blockCount = layout.shortBlocks + layout.longBlocks;
  const blocks: number[][] = [];
  const eccs: Uint8Array[] = [];
  let offset = 0;
  for (let b = 0; b < blockCount; b++) {
    const length = layout.shortLength + (b < layout.shortBlocks ? 0 : 1);
    const block = data.slice(offset, offset + length);
    offset += length;
    blocks.push(block);
    eccs.push(reedSolomonRemainder(block, layout.eccPerBlock));
  }
  const result: number[] = [];
  for (let i = 0; i <= layout.shortLength; i++) {
    for (const block of blocks) {
      if (i < block.length) {
        result.push(block[i]);
      }
    }
  }
  for (let i = 0; i < layout.eccPerBlock; i++) {
    for (const ecc of eccs) {
      result.push(ecc[i]);
    }
  }
  return result;
}

/** A symbol under construction: modules plus the flags of the function pattern modules. */
class Canvas {
  readonly size: number;
  readonly modules: boolean[][];
  readonly reserved: boolean[][];

  constructor(readonly version: number) {
    this.size = symbolSize(version);
    this.modules = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
    this.reserved = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
    this.drawFunctionPatterns();
  }

  /** Sets a module of a function pattern (the data placement skips it). */
  private setFunction(x: number, y: number, dark: boolean): void {
    this.modules[y][x] = dark;
    this.reserved[y][x] = true;
  }

  private drawFunctionPatterns(): void {
    const { size, version } = this;
    for (let i = 0; i < size; i++) {
      this.setFunction(6, i, i % 2 === 0);
      this.setFunction(i, 6, i % 2 === 0);
    }
    for (const [cx, cy] of [
      [3, 3],
      [size - 4, 3],
      [3, size - 4],
    ]) {
      this.drawFinder(cx, cy);
    }
    const centers = ALIGNMENT_CENTERS[version - 1];
    const last = centers.length - 1;
    centers.forEach((cy, i) =>
      centers.forEach((cx, j) => {
        const onFinder = (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
        if (!onFinder) {
          this.drawAlignment(cx, cy);
        }
      }),
    );
    this.drawFormat(0);
    this.drawVersion();
  }

  private drawFinder(cx: number, cy: number): void {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < this.size && y >= 0 && y < this.size) {
          this.setFunction(x, y, distance !== 2 && distance !== 4);
        }
      }
    }
  }

  private drawAlignment(cx: number, cy: number): void {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        this.setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }

  /** Writes the two copies of the format information of a mask, and the always-dark module. */
  drawFormat(mask: number): void {
    const bits = formatBits(mask);
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    const { size } = this;
    for (let i = 0; i <= 5; i++) {
      this.setFunction(8, i, bit(i));
    }
    this.setFunction(8, 7, bit(6));
    this.setFunction(8, 8, bit(7));
    this.setFunction(7, 8, bit(8));
    for (let i = 9; i < 15; i++) {
      this.setFunction(14 - i, 8, bit(i));
    }
    for (let i = 0; i < 8; i++) {
      this.setFunction(size - 1 - i, 8, bit(i));
    }
    for (let i = 8; i < 15; i++) {
      this.setFunction(8, size - 15 + i, bit(i));
    }
    this.setFunction(8, size - 8, true);
  }

  /** Writes the two copies of the version information (version 7 and above). */
  private drawVersion(): void {
    if (this.version < 7) {
      return;
    }
    const bits = versionBits(this.version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.setFunction(a, b, dark);
      this.setFunction(b, a, dark);
    }
  }

  /** Places the codeword bits in the zigzag order, skipping the function patterns. */
  placeCodewords(codewords: readonly number[]): void {
    const { size } = this;
    const totalBits = codewords.length * 8;
    let index = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) {
        right = 5;
      }
      const upward = ((right + 1) & 2) === 0;
      for (let step = 0; step < size; step++) {
        const y = upward ? size - 1 - step : step;
        for (const x of [right, right - 1]) {
          if (!this.reserved[y][x] && index < totalBits) {
            this.modules[y][x] = ((codewords[index >>> 3] >>> (7 - (index & 7))) & 1) === 1;
            index++;
          }
        }
      }
    }
  }

  /** Inverts the data modules the mask selects (the function patterns stay as they are). */
  applyMask(mask: number): void {
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (!this.reserved[y][x] && isMasked(mask, y, x)) {
          this.modules[y][x] = !this.modules[y][x];
        }
      }
    }
  }

  snapshot(): boolean[][] {
    return this.modules.map((row) => [...row]);
  }
}

/** Builds the symbol of UTF-8 bytes, or returns `null` when they do not fit. */
function encodeBytes(data: Uint8Array): QrSymbol | null {
  const version = chooseVersion(data.length);
  if (version === null) {
    return null;
  }
  const codewords = interleaveBlocks(buildDataCodewords(data, version), version);
  const canvas = new Canvas(version);
  canvas.placeCodewords(codewords);
  let best: { mask: number; modules: boolean[][]; penalty: number } | null = null;
  for (let mask = 0; mask < MASK_COUNT; mask++) {
    canvas.applyMask(mask);
    canvas.drawFormat(mask);
    const modules = canvas.snapshot();
    const penalty = maskPenalty(modules);
    if (best === null || penalty < best.penalty) {
      best = { mask, modules, penalty };
    }
    canvas.applyMask(mask);
  }
  const { mask, modules } = best as { mask: number; modules: boolean[][] };
  return { version, mask, modules };
}

/**
 * Builds the QR Code of a text: UTF-8 byte mode, error correction level M, the smallest version
 * from 1 to 10 that holds it, Reed-Solomon over GF(256), and the mask (of the eight) with the
 * lowest ISO/IEC 18004 penalty, the lowest number winning a tie.
 *
 * @param text - The text to encode; it is converted to UTF-8.
 * @returns The symbol with its version, mask and modules (quiet zone excluded), or `null` when the
 *   text takes more than {@link MAX_QR_BYTES} bytes in UTF-8 (the caller has to say so).
 *
 * @example
 * const symbol = tryEncodeQr('https://example.com/t/abc');
 * symbol?.modules[0][0]; // true: the top-left finder pattern
 */
export function tryEncodeQr(text: string): QrSymbol | null {
  return encodeBytes(new TextEncoder().encode(text));
}

/**
 * Same as {@link tryEncodeQr}, for callers that treat a text that is too long as an error.
 *
 * @param text - The text to encode; it is converted to UTF-8.
 * @returns The symbol.
 * @throws {QrTooLongError} When the text takes more than {@link MAX_QR_BYTES} bytes in UTF-8.
 */
export function encodeQr(text: string): QrSymbol {
  const data = new TextEncoder().encode(text);
  const symbol = encodeBytes(data);
  if (symbol === null) {
    throw new QrTooLongError(data.length);
  }
  return symbol;
}
