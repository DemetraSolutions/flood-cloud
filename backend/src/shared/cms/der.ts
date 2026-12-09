/**
 * A minimal reader of ASN.1 in the Basic Encoding Rules (what the DER and the BER of a CMS / PKCS#7 file are made of), for the one job the platform has with it: finding the content of a signed file. It reads nothing it does not need and is **strict about bounds**: every length is
 * checked against the bytes that remain, the nesting is limited, a tag that does not fit in one byte and a length that does not fit in four are refused, and an indefinite length is accepted only on a constructed node and only when its end-of-contents marker is found inside the
 * bytes. It never allocates from a length it has not checked, and it only throws {@link DerError}.
 *
 * @module
 */

/** Why a structure was refused. */
export type DerErrorCode = 'truncated' | 'length' | 'tag' | 'depth' | 'structure' | 'oid';

/** The only error the reader throws: a code and nothing of the bytes. */
export class DerError extends Error {
  readonly code: DerErrorCode;

  constructor(code: DerErrorCode) {
    super(`The ASN.1 structure was refused: ${code}`);
    this.name = 'DerError';
    this.code = code;
  }
}

/** The deepest nesting of nodes the reader follows: a signed file is about six levels deep, the chunks of a constructed octet string a few more. */
export const MAX_DER_DEPTH = 16;

/** A node of the structure: where it is in the bytes, not a copy of them. */
export interface DerNode {
  /** The class of the tag: 0 universal, 1 application, 2 context-specific, 3 private. */
  readonly tagClass: number;
  /** Whether the node holds other nodes. */
  readonly constructed: boolean;
  /** The number of the tag (below 31). */
  readonly tag: number;
  /** Where the content starts, and where it ends (the end-of-contents marker of an indefinite length is not part of it). */
  readonly contentStart: number;
  readonly contentEnd: number;
  /** Where the next node starts: after the content, and after the end-of-contents marker of an indefinite length. */
  readonly next: number;
}

/**
 * Reads the node that starts at `offset`.
 *
 * @param bytes The bytes.
 * @param offset Where the node starts.
 * @param limit Where the bytes of the parent end (the node must fit before it).
 * @param depth How deep the node is (the root is 0).
 * @returns The node.
 * @throws {DerError} `truncated` when the node does not fit, `length` for a length that is not valid, `tag` for a tag of several bytes, `depth` for too deep a nesting.
 */
export function readNode(bytes: Buffer, offset: number, limit: number, depth: number): DerNode {
  if (depth > MAX_DER_DEPTH) {
    throw new DerError('depth');
  }
  if (offset + 2 > limit) {
    throw new DerError('truncated');
  }
  const first = bytes[offset]!;
  const tag = first & 0x1f;
  if (tag === 0x1f) {
    throw new DerError('tag');
  }
  const constructed = (first & 0x20) !== 0;
  const marker = bytes[offset + 1]!;
  if (marker === 0x80) {
    // Indefinite: only a constructed node, whose children are read up to the end-of-contents marker (two zero bytes).
    if (!constructed) {
      throw new DerError('length');
    }
    const contentStart = offset + 2;
    let position = contentStart;
    for (;;) {
      if (position + 2 > limit) {
        throw new DerError('truncated');
      }
      if (bytes[position] === 0 && bytes[position + 1] === 0) {
        return { tagClass: first >> 6, constructed, tag, contentStart, contentEnd: position, next: position + 2 };
      }
      position = readNode(bytes, position, limit, depth + 1).next;
    }
  }
  let size = marker;
  let headerEnd = offset + 2;
  if (marker > 0x80) {
    const count = marker & 0x7f;
    if (count > 4) {
      throw new DerError('length');
    }
    if (headerEnd + count > limit) {
      throw new DerError('truncated');
    }
    size = 0;
    for (let index = 0; index < count; index += 1) {
      size = size * 256 + bytes[headerEnd + index]!;
    }
    headerEnd += count;
  }
  if (headerEnd + size > limit) {
    throw new DerError('truncated');
  }
  return { tagClass: first >> 6, constructed, tag, contentStart: headerEnd, contentEnd: headerEnd + size, next: headerEnd + size };
}

/**
 * The children of a constructed node. The caller says how many it accepts: a node with more is refused as soon as the one too many is met, so a structure of a few megabytes made of millions of two-byte nodes never becomes millions of objects in memory.
 *
 * @param bytes The bytes.
 * @param node The node.
 * @param depth How deep the node is.
 * @param max The most children the node may have.
 * @returns The children, in order.
 * @throws {DerError} As {@link readNode}, and `structure` for a node that is not constructed or has more than `max` children.
 */
export function childrenOf(bytes: Buffer, node: DerNode, depth: number, max: number): DerNode[] {
  if (!node.constructed) {
    throw new DerError('structure');
  }
  const found: DerNode[] = [];
  let position = node.contentStart;
  while (position < node.contentEnd) {
    if (found.length >= max) {
      throw new DerError('structure');
    }
    const child = readNode(bytes, position, node.contentEnd, depth + 1);
    found.push(child);
    position = child.next;
  }
  return found;
}

/** The longest object identifier the reader decodes, in bytes. */
const MAX_OID_BYTES = 64;

/**
 * The dotted text of an object identifier node.
 *
 * @param bytes The bytes.
 * @param node A node of the universal tag 6.
 * @returns The identifier (`1.2.840.113549.1.7.2`).
 * @throws {DerError} `oid` for a node that is not an identifier, an empty or too long one, one with an arc that does not fit in 49 bits, or one that ends in the middle of an arc.
 */
export function oidOf(bytes: Buffer, node: DerNode): string {
  const size = node.contentEnd - node.contentStart;
  if (node.tagClass !== 0 || node.tag !== 6 || node.constructed || size < 1 || size > MAX_OID_BYTES) {
    throw new DerError('oid');
  }
  const arcs: number[] = [];
  let value = 0;
  let width = 0;
  for (let position = node.contentStart; position < node.contentEnd; position += 1) {
    const byte = bytes[position]!;
    width += 1;
    if (width > 7) {
      throw new DerError('oid');
    }
    value = value * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      arcs.push(value);
      value = 0;
      width = 0;
    }
  }
  if (width !== 0) {
    throw new DerError('oid');
  }
  const first = arcs[0]!;
  const head = first < 40 ? [0, first] : first < 80 ? [1, first - 40] : [2, first - 80];
  return [...head, ...arcs.slice(1)].join('.');
}
