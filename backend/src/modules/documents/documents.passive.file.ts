import { createHash } from 'node:crypto';
import { AppError } from '../../shared/http/errors.ts';
import { readP7m } from '../../shared/cms/p7m.ts';
import type { P7mError } from '../../shared/cms/p7m.ts';
import { XmlError, parseXmlBytes } from '../../shared/safe-xml/safe-xml.ts';
import { parsePassiveInvoice } from './documents.passive.parse.ts';
import type { ParsedPassiveInvoice } from './documents.passive.parse.ts';
import { PASSIVE_MAX_BYTES } from './documents.passive.schemas.ts';

/**
 * What the platform does with the bytes of a file a supplier's invoice comes in (`doc/Tasks.md` step DOC6): decide what the file is (a plain `.xml` or a signed `.xml.p7m`, never by the name alone), take the XML out of a signed file, and read it. The signature of a signed file is
 * **not verified**: the content is taken out and treated as data from whoever sent the file, and every answer says so (`signature: 'notVerified'`).
 *
 * @module
 */

/** The kind of file: a plain XML or a signed one. */
export type PassiveKind = 'xml' | 'p7m';

/** What a file has been opened as. */
export interface PassiveSource {
  readonly kind: PassiveKind;
  /** `notVerified` for a signed file (the signature, the certificate and the chain are never checked), `none` for a plain XML. */
  readonly signature: 'none' | 'notVerified';
  /** The XML, as bytes (the content of a signed file, or the file itself). */
  readonly xml: Buffer;
}

/** How many layers of signature are taken off (a file signed twice). */
const MAX_LAYERS = 3;

/** The extensions a file may have, and the kind each stands for. */
const EXTENSIONS: ReadonlyArray<readonly [string, PassiveKind]> = [
  ['.xml', 'xml'],
  ['.p7m', 'p7m'],
];

/** The SHA-256 of a file, in hexadecimal. */
export const sha256Of = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** What the first bytes of a file say it is: XML (after the byte order mark and white space, a `<`), a binary structure (`0x30`), Base64 text (letters, digits, `+/=`, the armour of PEM and white space) or nothing the platform reads. */
export function sniff(bytes: Buffer): 'xml' | 'der' | 'base64' | null {
  let at = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (at < bytes.length && (bytes[at] === 0x20 || bytes[at] === 0x09 || bytes[at] === 0x0a || bytes[at] === 0x0d)) {
    at += 1;
  }
  if (bytes[at] === 0x3c) {
    return 'xml';
  }
  if (bytes[0] === 0x30) {
    return 'der';
  }
  return /^[-A-Za-z0-9+/= \t\r\n]+$/.test(bytes.subarray(0, 200).toString('latin1')) && bytes.length > 3 ? 'base64' : null;
}

const refused = (issue: string): AppError => new AppError('VALIDATION_ERROR', { details: [{ field: 'file', issue }] });

/**
 * Opens a file: checks the extension (`.xml`, `.p7m`, so `.xml.p7m` too) against what the content is, and takes the XML out.
 *
 * @param name The name the client gave the file (only the extension is looked at, and never kept).
 * @param bytes The content, at most {@link PASSIVE_MAX_BYTES}.
 * @returns The kind, the signature state and the XML.
 * @throws {AppError} `UNSUPPORTED_MEDIA_TYPE` (`415`) for an extension that is not allowed and for a content that is not what the extension says (or is neither XML nor a signed file); `VALIDATION_ERROR` (`422`, field `file`) with the issue `required` for an empty file, `p7m.<code>` for a
 * signed file that cannot be read (see {@link readP7m}) and `p7m.content` for a signed file whose content is not XML.
 */
export function openPassiveFile(name: string, bytes: Buffer): PassiveSource {
  if (bytes.length === 0) {
    throw refused('required');
  }
  const lower = name.toLowerCase();
  const expected = EXTENSIONS.find(([extension]) => lower.endsWith(extension))?.[1];
  const found = sniff(bytes);
  if (expected === undefined || found === null || (expected === 'xml') !== (found === 'xml')) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }
  if (expected === 'xml') {
    return { kind: 'xml', signature: 'none', xml: bytes };
  }
  let content = bytes;
  for (let layer = 0; layer < MAX_LAYERS && sniff(content) !== 'xml'; layer += 1) {
    try {
      content = readP7m(content, PASSIVE_MAX_BYTES);
    } catch (error) {
      // `readP7m` throws nothing but `P7mError` (its documented contract): the code is the reason, and a layer under the first one is the content of the file, not the file.
      throw refused(layer === 0 ? `p7m.${(error as P7mError).code}` : 'p7m.content');
    }
  }
  if (sniff(content) !== 'xml') {
    throw refused('p7m.content');
  }
  return { kind: 'p7m', signature: 'notVerified', xml: content };
}

/**
 * Reads the invoice of a file that was opened.
 *
 * @param source The opened file.
 * @returns The invoice, with the warnings of the checks of its figures.
 * @throws {AppError} `VALIDATION_ERROR` (`422`): field `file`, issue `xml.<code>` for an XML that is not accepted (`syntax`, `doctype`, `entity`, `encoding`, `depth`, `tooMany`, `tooLarge`: see {@link parseXmlBytes}), or the problems of {@link parsePassiveInvoice} (`file.<field>`).
 */
export function readPassiveInvoice(source: PassiveSource): ParsedPassiveInvoice {
  try {
    return parsePassiveInvoice(parseXmlBytes(source.xml));
  } catch (error) {
    if (error instanceof XmlError) {
      throw refused(`xml.${error.code}`);
    }
    throw error;
  }
}
