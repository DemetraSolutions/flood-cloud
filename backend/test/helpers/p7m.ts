/**
 * Builders of signed files (`.p7m`, CMS / PKCS#7 `SignedData`) for the tests, written by hand: a DER encoder for the few types the structure uses. The signature and the certificate are not real (the reader never looks at them): they are placeholders of the right shape.
 */

/** The length bytes of a definite length. */
export function lengthOf(size: number): Buffer {
  if (size < 0x80) {
    return Buffer.from([size]);
  }
  const bytes: number[] = [];
  for (let rest = size; rest > 0; rest = Math.floor(rest / 256)) {
    bytes.unshift(rest % 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

/** A node with a definite length. */
export const tlv = (tag: number, ...content: Buffer[]): Buffer => {
  const body = Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), lengthOf(body.length), body]);
};

/** A constructed node with an indefinite length (BER), closed by the end-of-contents marker. */
export const indefinite = (tag: number, ...content: Buffer[]): Buffer => Buffer.concat([Buffer.from([tag, 0x80]), ...content, Buffer.from([0, 0])]);

/** An object identifier from its dotted text. */
export function oid(dotted: string): Buffer {
  const arcs = dotted.split('.').map(Number);
  const values = [arcs[0]! * 40 + arcs[1]!, ...arcs.slice(2)];
  const bytes: number[] = [];
  for (const value of values) {
    const chunk: number[] = [value % 128];
    for (let rest = Math.floor(value / 128); rest > 0; rest = Math.floor(rest / 128)) {
      chunk.unshift((rest % 128) | 0x80);
    }
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
}

export const SIGNED_DATA_OID = '1.2.840.113549.1.7.2';
export const DATA_OID = '1.2.840.113549.1.7.1';

/** What shape of the content the file has. */
export interface SignedOptions {
  /** `chunks`: the content as a constructed octet string of this many bytes each (a BER stream); `false`: one primitive octet string. */
  readonly chunks?: number;
  /** Every constructed node with an indefinite length. */
  readonly indefinite?: boolean;
  /** No content (a detached signature). */
  readonly detached?: boolean;
  /** The content type of the outer structure. */
  readonly type?: string;
}

/**
 * A signed file: `ContentInfo { signedData, [0] SignedData { version, digestAlgorithms, encapContentInfo { data, [0] OCTET STRING }, [0] certificates, signerInfos } }`.
 *
 * @param content The signed content (the invoice).
 * @param options The shape of the file.
 */
export function signedFile(content: Buffer, options: SignedOptions = {}): Buffer {
  const node = (tag: number, ...parts: Buffer[]): Buffer => (options.indefinite === true ? indefinite(tag, ...parts) : tlv(tag, ...parts));
  let octets: Buffer;
  if (options.chunks === undefined) {
    octets = tlv(0x04, content);
  } else {
    const pieces: Buffer[] = [];
    for (let at = 0; at < content.length; at += options.chunks) {
      pieces.push(tlv(0x04, content.subarray(at, at + options.chunks)));
    }
    octets = node(0x24, ...pieces);
  }
  const encapsulated = node(0x30, oid(DATA_OID), ...(options.detached === true ? [] : [node(0xa0, octets)]));
  const certificates = node(0xa0, tlv(0x30, tlv(0x04, Buffer.from('certificate placeholder'))));
  const signers = tlv(0x31, tlv(0x30, tlv(0x02, Buffer.from([1])), tlv(0x04, Buffer.from('signature placeholder'))));
  const signed = node(0x30, tlv(0x02, Buffer.from([1])), tlv(0x31, tlv(0x30, oid('2.16.840.1.101.3.4.2.1'))), encapsulated, certificates, signers);
  return node(0x30, oid(options.type ?? SIGNED_DATA_OID), node(0xa0, signed));
}

/** The text of a file in Base64, in lines of 64 characters, with or without the armour of PEM. */
export function pemOf(file: Buffer, armour = true): Buffer {
  const lines = (file.toString('base64').match(/.{1,64}/g) ?? []).join('\n');
  return Buffer.from(armour ? `-----BEGIN PKCS7-----\n${lines}\n-----END PKCS7-----\n` : `${lines}\n`);
}
