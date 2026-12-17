import { createHmac, timingSafeEqual } from 'node:crypto';

/** Version byte of a code, the first one of its payload. Another value is not a code of this rule. */
export const TABLE_QR_VERSION = 0x01;

/** Length in bytes of the public identifier of a key (`kid`), chosen at random when the key is made. */
export const TABLE_QR_KID_BYTES = 8;

/** Length in bytes of the secret `K` of a key. */
export const TABLE_QR_KEY_BYTES = 32;

/** Length in bytes of the tag in a code: the HMAC-SHA-256 cut at 128 bits. */
export const TABLE_QR_TAG_BYTES = 16;

/** Length in characters of a code: base64url of `0x01 || kid (8) || tag (16)`, 25 bytes. */
export const TABLE_QR_CODE_LENGTH = 34;

/** The first field of every tag: names the rule, so a tag of another use of the same key can never be taken for one of this. */
const DOMAIN = 'flood-table-qr';

/** The version of the rule, the second field of every tag (the text `1`, like the byte of the code). */
const RULE_VERSION = '1';

/** Most bytes a field of {@link enc} may have: the length is a 16-bit big-endian number. */
const MAX_FIELD_BYTES = 0xffff;

/**
 * Encodes a list of text fields without ambiguity: for every field `u16be(length in bytes of its UTF-8) || UTF-8`, and no separator. Two different lists never give the same bytes, so a field can never slide into the next one.
 *
 * @param fields The fields, each at most 65,535 bytes of UTF-8.
 * @returns The concatenation.
 * @throws {RangeError} When a field is longer than 65,535 bytes.
 * @example
 * enc('ab', 'c'); // 00 02 61 62 00 01 63
 */
export function enc(...fields: readonly string[]): Buffer {
  const parts: Buffer[] = [];
  for (const field of fields) {
    const bytes = Buffer.from(field, 'utf8');
    if (bytes.length > MAX_FIELD_BYTES) {
      throw new RangeError('A field of a table QR tag is too long');
    }
    const length = Buffer.alloc(2);
    length.writeUInt16BE(bytes.length);
    parts.push(length, bytes);
  }
  return Buffer.concat(parts);
}

/** The tag of a message: the first 16 bytes of its HMAC-SHA-256 under the key. */
const tagOf = (key: Buffer, message: Buffer): Buffer => createHmac('sha256', key).update(message).digest().subarray(0, TABLE_QR_TAG_BYTES);

/**
 * The tag of the **fixed** code of a table: `HMAC-SHA256(K, enc("flood-table-qr", "1", "static", kid, tableId, gen))[0..16)`. `gen` is the counter of the table, which only the server moves (to reprint a single table); the tag does not depend on a bill.
 *
 * @param key The secret `K` of the place (32 bytes).
 * @param kid The public identifier of the key (8 bytes).
 * @param tableId The id of the table.
 * @param gen The generation of the table, a whole number from 0.
 * @returns The 16 bytes of the tag.
 */
export function staticTag(key: Buffer, kid: Buffer, tableId: string, gen: number): Buffer {
  return tagOf(key, enc(DOMAIN, RULE_VERSION, 'static', kid.toString('base64url'), tableId, String(gen)));
}

/** The domain of the derivation of the key of the variable codes (the till's key), different from every tag and reference domain. */
const DYNAMIC_KEY_DOMAIN = 'flood-table-qr-dynamic-key';

/**
 * Derives the key of the **variable** codes from the secret of the place: `K_dyn = HMAC-SHA256(K, enc("flood-table-qr-dynamic-key", "1"))`, 32 bytes. It is the only key the server of a point of sale ever gets: it makes variable codes and nothing else (not the fixed codes,
 * not the references of a bill or of its lines, which stay under `K`), and `K` cannot be computed back from it.
 *
 * @param key The secret `K` of the place (32 bytes).
 * @returns `K_dyn`, 32 bytes.
 */
export function dynamicKeyOf(key: Buffer): Buffer {
  return createHmac('sha256', key).update(enc(DYNAMIC_KEY_DOMAIN, RULE_VERSION)).digest();
}

/**
 * The tag of the **variable** code of an open bill: `HMAC-SHA256(K_dyn, enc("flood-table-qr", "1", "dynamic", kid, tableId, billId))[0..16)`, under the derived key {@link dynamicKeyOf} (never under `K`: the till holds `K_dyn` only). It holds nothing stable of the table
 * (no `gen`, no part of the fixed tag), so a variable code never contains the fixed one; it works for as long as the very same bill stays open. The caller derives `K_dyn` once and passes it here.
 *
 * @param dynamicKey The derived key `K_dyn` of the place (32 bytes), from {@link dynamicKeyOf}.
 * @param kid The public identifier of the key (8 bytes).
 * @param tableId The id of the table.
 * @param billId The canonical id of the bill (`^[A-Za-z0-9_-]{1,64}$`).
 * @returns The 16 bytes of the tag.
 */
export function dynamicTag(dynamicKey: Buffer, kid: Buffer, tableId: string, billId: string): Buffer {
  return tagOf(dynamicKey, enc(DOMAIN, RULE_VERSION, 'dynamic', kid.toString('base64url'), tableId, billId));
}

/**
 * The opaque reference of an open bill for the integrators: `base64url(HMAC-SHA256(K, enc("flood-table-bill", tableId, billId))[0..16))`, 22 characters. It is made with the key of the place, so nobody without it can link a reference to a bill, and the id of the bill (the `timestampId` of the till) never leaves the server. A different domain than the codes,
 * so a reference can never be taken for a tag.
 *
 * @param key The secret `K` of the place (32 bytes).
 * @param tableId The id of the table.
 * @param billId The canonical id of the bill.
 * @returns The reference.
 */
export function billRef(key: Buffer, tableId: string, billId: string): string {
  return tagOf(key, enc('flood-table-bill', tableId, billId)).toString('base64url');
}

/**
 * The opaque id of a line of an open bill: `base64url(HMAC-SHA256(K, enc("flood-table-bill-line", tableId, billId, timestampId))[0..16))`. The `timestampId` of a line never leaves the server; the id is stable while the bill and the line are, and different for another bill.
 *
 * @param key The secret `K` of the place (32 bytes).
 * @param tableId The id of the table.
 * @param billId The canonical id of the bill.
 * @param timestampId The `timestampId` of the line.
 * @returns The id, 22 characters.
 */
export function lineRef(key: Buffer, tableId: string, billId: string, timestampId: string): string {
  return tagOf(key, enc('flood-table-bill-line', tableId, billId, timestampId)).toString('base64url');
}

/**
 * Writes a code: `base64url(0x01 || kid || tag)`, 34 characters.
 *
 * @param kid The public identifier of the key (8 bytes).
 * @param tag The tag (16 bytes).
 * @returns The code.
 */
export function encodeCode(kid: Buffer, tag: Buffer): string {
  return Buffer.concat([Buffer.of(TABLE_QR_VERSION), kid, tag]).toString('base64url');
}

/** What a well formed code holds. */
export interface ParsedCode {
  /** The identifier of the key, 8 bytes. */
  readonly kid: Buffer;
  /** The tag, 16 bytes. */
  readonly tag: Buffer;
}

/**
 * Reads a code, strictly: exactly {@link TABLE_QR_CODE_LENGTH} characters of the base64url alphabet that are the canonical writing of their bytes (a code with padding, whitespace, other characters or non-zero spare bits is not read), and the version byte of this rule.
 *
 * @param code Any value, never trusted.
 * @returns The key identifier and the tag, or `null` for anything that is not a code of this rule.
 */
export function parseCode(code: unknown): ParsedCode | null {
  if (typeof code !== 'string' || code.length !== TABLE_QR_CODE_LENGTH || !/^[A-Za-z0-9_-]+$/.test(code)) {
    return null;
  }
  const bytes = Buffer.from(code, 'base64url');
  if (bytes.toString('base64url') !== code || bytes[0] !== TABLE_QR_VERSION) {
    return null;
  }
  return { kid: bytes.subarray(1, 1 + TABLE_QR_KID_BYTES), tag: bytes.subarray(1 + TABLE_QR_KID_BYTES) };
}

/**
 * Compares two tags in constant time.
 *
 * @param left A tag.
 * @param right Another tag.
 * @returns `true` only when both have the same length and the same bytes.
 */
export function sameTag(left: Buffer, right: Buffer): boolean {
  return left.length === right.length && timingSafeEqual(left, right);
}
