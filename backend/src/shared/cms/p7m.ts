import { DerError, childrenOf, oidOf, readNode } from './der.ts';
import type { DerNode } from './der.ts';

/**
 * The content of a signed file (`.p7m`, CMS / PKCS#7 `SignedData`), the way the electronic invoices of Italy are signed (CAdES): the file is a DER or BER structure, sometimes written in Base64 (with or without the armour of PEM), and the invoice is the octet string that is
 * inside it. This module takes that content out and **nothing else**: it does not check the signature, the certificate or the chain, and what it returns must be treated as unsigned data from whoever sent the file.
 *
 * @module
 */

/** Why a signed file was refused. */
export type P7mErrorCode = 'base64' | 'malformed' | 'notSignedData' | 'detached' | 'tooLarge' | 'trailing';

/** The only error {@link readP7m} throws: a code and nothing of the bytes. */
export class P7mError extends Error {
  readonly code: P7mErrorCode;

  constructor(code: P7mErrorCode) {
    super(`The signed file was refused: ${code}`);
    this.name = 'P7mError';
    this.code = code;
  }
}

/** The object identifier of the content type `signedData`. */
const SIGNED_DATA = '1.2.840.113549.1.7.2';

/** The universal tags the structure is made of. */
const SEQUENCE = 16;
const SET = 17;
const INTEGER = 2;
const OCTET_STRING = 4;

/** Whether a node is of a universal tag, constructed or not. */
const isUniversal = (node: DerNode, tag: number, constructed: boolean): boolean => node.tagClass === 0 && node.tag === tag && node.constructed === constructed;

/** Whether a node is the explicit context tag `[0]`. */
const isExplicitZero = (node: DerNode): boolean => node.tagClass === 2 && node.tag === 0 && node.constructed;

/**
 * The most nodes the octet string of the content may be made of (the string and its chunks, at every level). A BER stream is cut in chunks of about a thousand bytes, so the largest content the platform accepts is a few thousand of them; a file of millions of empty chunks is refused
 * before it costs the memory of millions of objects.
 */
export const MAX_CONTENT_CHUNKS = 32_768;

/** The parts of `SignedData`: the version, the digest algorithms, the encapsulated content, the certificates, the revocation lists and the signers. */
const SIGNED_DATA_PARTS = 6;

/** The Base64 alphabet, with the padding. */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Turns a file that is text (Base64, with or without the lines and the armour of PEM) into the bytes it holds.
 *
 * @param bytes The file.
 * @returns The bytes of the structure.
 * @throws {P7mError} `base64` when the text is not valid Base64 (a character outside the alphabet, the wrong length, padding in the middle).
 */
export function decodeBase64File(bytes: Buffer): Buffer {
  const text = bytes
    .toString('latin1')
    .replace(/-----BEGIN [A-Z0-9 ]{1,40}-----/, '')
    .replace(/-----END [A-Z0-9 ]{1,40}-----/, '')
    .replace(/[ \t\r\n]/g, '');
  if (text.length === 0 || text.length % 4 !== 0 || !BASE64.test(text)) {
    throw new P7mError('base64');
  }
  return Buffer.from(text, 'base64');
}

/** What is left of the bounds of the content while its octet string is gathered: bytes and nodes. */
interface Budget {
  room: number;
  nodes: number;
}

/** Gathers the bytes of an octet string, primitive or constructed (the chunks of a BER stream), within the budget: `tooLarge` past the bytes, `malformed` past the nodes (the chunks, counted as they are read, at every level). */
function octetsOf(bytes: Buffer, node: DerNode, depth: number, budget: Budget, into: Buffer[]): void {
  if (!(node.tagClass === 0 && node.tag === OCTET_STRING)) {
    throw new P7mError('malformed');
  }
  if (!node.constructed) {
    const size = node.contentEnd - node.contentStart;
    if (size > budget.room) {
      throw new P7mError('tooLarge');
    }
    into.push(bytes.subarray(node.contentStart, node.contentEnd));
    budget.room -= size;
    return;
  }
  // The reader refuses a nesting deeper than its limit, and a node with more children than the nodes left: the recursion ends, and all the levels together never hold more nodes than the budget.
  const children = childrenOf(bytes, node, depth, budget.nodes);
  budget.nodes -= children.length;
  for (const child of children) {
    octetsOf(bytes, child, depth + 1, budget, into);
  }
}

/**
 * Takes the content out of a signed file. The file is DER or BER (a leading `0x30`) or Base64 text of it; the structure must be a `ContentInfo` of the type `signedData` whose `encapContentInfo` holds the content (a **detached** signature, which has none, is refused).
 * The signature, the certificates and the signer are not read: the answer is the bytes the signer wrapped, and they come from whoever sent the file.
 *
 * @param file The bytes of the file.
 * @param maxBytes The most bytes of content to return (more is `tooLarge`).
 * @returns The content.
 * @throws {P7mError} `base64` for a text that is not Base64, `malformed` for a structure that is not what a signed file is made of (including every bound the reader checks), `notSignedData` for another type of CMS, `detached` for a signature without content, `trailing` for bytes
 * after the structure that are not padding, `tooLarge` for a content above `maxBytes`. A node with more children than its place in the structure allows, and a content made of more than {@link MAX_CONTENT_CHUNKS} nodes, are `malformed`.
 */
export function readP7m(file: Buffer, maxBytes: number): Buffer {
  const der = file[0] === 0x30 ? file : decodeBase64File(file);
  try {
    const root = readNode(der, 0, der.length, 0);
    if (!isUniversal(root, SEQUENCE, true)) {
      throw new P7mError('malformed');
    }
    if (der.subarray(root.next).some((byte) => byte !== 0)) {
      throw new P7mError('trailing');
    }
    const [type, wrapper] = childrenOf(der, root, 0, 2);
    if (type === undefined || oidOf(der, type) !== SIGNED_DATA) {
      throw new P7mError(type === undefined ? 'malformed' : 'notSignedData');
    }
    if (wrapper === undefined || !isExplicitZero(wrapper)) {
      throw new P7mError('malformed');
    }
    const [signed] = childrenOf(der, wrapper, 1, 1);
    if (signed === undefined || !isUniversal(signed, SEQUENCE, true)) {
      throw new P7mError('malformed');
    }
    // SignedData: the version, the digest algorithms, the encapsulated content, then the certificates, the lists and the signers (not read).
    const [version, digests, encapsulated] = childrenOf(der, signed, 2, SIGNED_DATA_PARTS);
    if (version === undefined || digests === undefined || encapsulated === undefined || !isUniversal(version, INTEGER, false) || !isUniversal(digests, SET, true) || !isUniversal(encapsulated, SEQUENCE, true)) {
      throw new P7mError('malformed');
    }
    const [contentType, content] = childrenOf(der, encapsulated, 3, 2);
    if (contentType === undefined) {
      throw new P7mError('malformed');
    }
    oidOf(der, contentType);
    if (content === undefined) {
      throw new P7mError('detached');
    }
    if (!isExplicitZero(content)) {
      throw new P7mError('malformed');
    }
    const [octets] = childrenOf(der, content, 4, 1);
    if (octets === undefined) {
      throw new P7mError('malformed');
    }
    const chunks: Buffer[] = [];
    octetsOf(der, octets, 5, { room: maxBytes, nodes: MAX_CONTENT_CHUNKS }, chunks);
    return Buffer.concat(chunks);
  } catch (error) {
    // Every structural problem is the same answer to the caller: the file is not a signed file the platform reads.
    throw error instanceof DerError ? new P7mError('malformed') : error;
  }
}
