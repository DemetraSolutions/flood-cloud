/**
 * A small XML reader for documents that come from outside (the electronic invoices a supplier sends), written with no library on purpose and **closed by construction**: it is not an XML parser for every document, it
 * reads the subset an invoice needs and refuses everything else, so the usual attacks have nothing to work on.
 *
 * - **No DTD, no entities of its own.** Any `<!DOCTYPE`, `<!ENTITY` or other `<!` declaration (but the comment and the CDATA section) is refused (`doctype`), so there is no external entity (XXE), no parameter entity, no expansion of entities (billion laughs, quadratic blow-up) and
 *   nothing is ever fetched: the reader never opens a file or a URL. The only references are the five predefined entities and the numeric character references (`&#10;`, `&#xE8;`), and a reference to anything else is `entity`.
 * - **Bounded.** The size of the input, the depth of the elements, their number, the attributes of an element and the length of a name are limited ({@link XML_LIMITS}); the reader is iterative (a deep document never overflows the stack) and scans each character once.
 * - **Encodings.** The bytes are UTF-8 (with or without the byte order mark), or ISO-8859-1 / windows-1252 when the declaration says so (both decoded as windows-1252, as browsers and the WHATWG standard do); any other declared encoding, a UTF-16 or UTF-32 mark, and a UTF-8 text with
 *   an invalid sequence are refused (`encoding`).
 * - **Prefixes of namespaces are ignored**: `p:Name` is read as `Name` (a document that says otherwise in its `xmlns` is not looked at); the end tag must still repeat the prefix of the start tag.
 *
 * It never throws anything but {@link XmlError}, which carries a short code and no text of the input.
 *
 * @module
 */

/** The limits of the reader. */
export interface XmlLimits {
  /** Most bytes of the input. */
  readonly maxBytes: number;
  /** Deepest nesting of elements. */
  readonly maxDepth: number;
  /** Most elements of the document. */
  readonly maxElements: number;
  /** Most attributes of one element. */
  readonly maxAttributes: number;
  /** Longest name of an element or an attribute, prefix included. */
  readonly maxNameLength: number;
  /** Longest value of an attribute. */
  readonly maxAttributeLength: number;
}

/** The limits of the electronic invoices: a FatturaPA is about ten levels deep, and the files the platform accepts are at most 5 MB. */
export const XML_LIMITS: XmlLimits = Object.freeze({ maxBytes: 5 * 1024 * 1024, maxDepth: 32, maxElements: 200_000, maxAttributes: 16, maxNameLength: 100, maxAttributeLength: 1000 });

/** Why a document was refused. */
export type XmlErrorCode = 'tooLarge' | 'encoding' | 'syntax' | 'doctype' | 'entity' | 'depth' | 'tooMany';

/** The only error the reader throws: a code and nothing of the document. */
export class XmlError extends Error {
  readonly code: XmlErrorCode;

  constructor(code: XmlErrorCode) {
    super(`The XML document was refused: ${code}`);
    this.name = 'XmlError';
    this.code = code;
  }
}

/** An element of the document: the local name (the prefix dropped), its attributes by qualified name, its children and its text (the text of its own, with the CDATA sections, entities decoded). */
export interface XmlElement {
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: readonly XmlElement[];
  readonly text: string;
}

/** The characters XML 1.0 does not allow in a document at all (the C0 controls but tab, line feed and carriage return, and the two non-characters). */
const FORBIDDEN_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/;

/** A name: letters, digits, `_`, `.`, `-` and at most one prefix. */
const NAME = /[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?/y;

/** The white space of XML. */
const WHITESPACE = /^[ \t\r\n]*$/;

/** The declared encoding of a document, when its first bytes are an XML declaration. */
const DECLARED_ENCODING = /^[ \t\r\n]*<\?xml[ \t\r\n][^>]*?\bencoding[ \t\r\n]*=[ \t\r\n]*(["'])([A-Za-z][A-Za-z0-9._-]*)\1/;

/** The five predefined entities. */
const PREDEFINED: Readonly<Record<string, string>> = Object.freeze({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" });

/** A reference: a name of letters (the predefined entities, or an entity the document may not define) or a numeric one. */
const REFERENCE = /^(?:#x([0-9A-Fa-f]{1,6})|#([0-9]{1,7})|([A-Za-z]{1,10}));/;

/** Whether a code point is a character XML allows. */
const isXmlCharacter = (code: number): boolean => code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff);

/**
 * Decodes the bytes of a document to text: removes the UTF-8 byte order mark, reads the encoding the XML declaration names and decodes with it. UTF-8 is the default and is decoded strictly.
 *
 * @param bytes The document.
 * @returns The text.
 * @throws {XmlError} `encoding` for a UTF-16 or UTF-32 mark, for an encoding other than UTF-8, ASCII, ISO-8859-1 and windows-1252, and for bytes that are not valid in the encoding.
 */
export function decodeXmlBytes(bytes: Buffer): string {
  // The marks of UTF-16 and UTF-32, and a text that starts with a NUL byte (UTF-16 without a mark), are not read.
  if ((bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0xff && bytes[1] === 0xfe) || bytes[0] === 0 || bytes[1] === 0) {
    throw new XmlError('encoding');
  }
  const marked = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const body = marked ? bytes.subarray(3) : bytes;
  const declared = DECLARED_ENCODING.exec(body.subarray(0, 256).toString('latin1'))?.[2]?.toLowerCase();
  let label = 'utf-8';
  if (declared !== undefined && !['utf-8', 'utf8', 'us-ascii', 'ascii'].includes(declared)) {
    if (marked || !['iso-8859-1', 'latin1', 'latin-1', 'windows-1252', 'cp1252'].includes(declared)) {
      throw new XmlError('encoding');
    }
    label = 'windows-1252';
  }
  try {
    return new TextDecoder(label, { fatal: true }).decode(body);
  } catch {
    // The decoder says nothing of the bytes; the code is the whole answer.
    throw new XmlError('encoding');
  }
}

/** Decodes the references of a piece of text; a reference that is not one of the five or a numeric one, or a numeric one that is not a character of XML, is refused. */
function decodeReferences(raw: string): string {
  let at = raw.indexOf('&');
  if (at === -1) {
    return raw;
  }
  let out = '';
  let from = 0;
  while (at !== -1) {
    const found = REFERENCE.exec(raw.slice(at + 1, at + 14));
    if (found === null) {
      throw new XmlError('entity');
    }
    let character: string;
    if (found[3] !== undefined) {
      const named = PREDEFINED[found[3]];
      if (named === undefined) {
        throw new XmlError('entity');
      }
      character = named;
    } else {
      const code = found[1] !== undefined ? parseInt(found[1], 16) : parseInt(found[2]!, 10);
      if (!isXmlCharacter(code)) {
        throw new XmlError('entity');
      }
      character = String.fromCodePoint(code);
    }
    out += raw.slice(from, at) + character;
    from = at + 1 + found[0].length;
    at = raw.indexOf('&', from);
  }
  return out + raw.slice(from);
}

/** An element being read. */
interface Open {
  readonly qualifiedName: string;
  readonly element: { name: string; attributes: Map<string, string>; children: XmlElement[]; text: string };
  /** The text pieces read so far (the white space between children is kept apart: it is not text). */
  readonly pieces: string[];
}

/**
 * Reads a document from its text.
 *
 * @param text The document, decoded.
 * @param limits The limits ({@link XML_LIMITS} by default).
 * @returns The root element.
 * @throws {XmlError} `syntax` for a document that is not well formed or has anything the reader does not take (a second root, text outside the root, a start tag with a character that is not allowed), `doctype`, `entity`, `depth`, `tooMany`, `tooLarge`.
 */
export function parseXml(text: string, limits: XmlLimits = XML_LIMITS): XmlElement {
  if (text.length > limits.maxBytes) {
    throw new XmlError('tooLarge');
  }
  if (FORBIDDEN_CHARACTERS.test(text)) {
    throw new XmlError('syntax');
  }
  const length = text.length;
  let position = 0;
  /** Skips the white space and returns where the next character is. */
  const skipSpace = (): void => {
    while (position < length && (text.charCodeAt(position) === 0x20 || text.charCodeAt(position) === 0x9 || text.charCodeAt(position) === 0xa || text.charCodeAt(position) === 0xd)) {
      position += 1;
    }
  };
  /** Skips a comment or a processing instruction (never used by the reader, never followed); `false` when there is none at the position. The XML declaration is only valid at the very start of the document. */
  const skipMisc = (): boolean => {
    if (text.startsWith('<!--', position)) {
      const end = text.indexOf('-->', position + 4);
      if (end === -1) {
        throw new XmlError('syntax');
      }
      position = end + 3;
      return true;
    }
    if (text.startsWith('<?', position)) {
      const end = text.indexOf('?>', position + 2);
      const target = /^<\?([A-Za-z_][A-Za-z0-9_.-]*)/.exec(text.slice(position, position + 64));
      if (end === -1 || target === null || (target[1]!.toLowerCase() === 'xml' && position !== 0)) {
        throw new XmlError('syntax');
      }
      position = end + 2;
      return true;
    }
    return false;
  };
  const readName = (): string => {
    NAME.lastIndex = position;
    const found = NAME.exec(text);
    if (found === null || found[0].length > limits.maxNameLength) {
      throw new XmlError('syntax');
    }
    position += found[0].length;
    return found[0];
  };

  // The prolog: the declaration, comments and processing instructions; a DTD is refused.
  for (;;) {
    if (!(position === 0 && text.startsWith('<?xml'))) {
      skipSpace();
    }
    if (text.startsWith('<!', position) && !text.startsWith('<!--', position)) {
      throw new XmlError('doctype');
    }
    if (!skipMisc()) {
      break;
    }
  }
  if (text.charCodeAt(position) !== 0x3c) {
    throw new XmlError('syntax');
  }

  const stack: Open[] = [];
  const result: { root: XmlElement | null } = { root: null };
  let elements = 0;
  /** Closes the element on top: its text is what is left when the pieces are joined, and an element with children and text that is not white space is mixed content, which an invoice never has. */
  const close = (): void => {
    const open = stack.pop()!;
    const joined = open.pieces.join('');
    if (open.element.children.length > 0 && !WHITESPACE.test(joined)) {
      throw new XmlError('syntax');
    }
    open.element.text = open.element.children.length > 0 ? '' : joined;
    if (stack.length === 0) {
      result.root = open.element;
    }
  };

  while (position < length) {
    const next = text.indexOf('<', position);
    const piece = text.slice(position, next === -1 ? length : next);
    if (piece !== '') {
      if (stack.length === 0) {
        if (!WHITESPACE.test(piece)) {
          throw new XmlError('syntax');
        }
      } else {
        if (piece.includes(']]>')) {
          throw new XmlError('syntax');
        }
        stack[stack.length - 1]!.pieces.push(decodeReferences(piece));
      }
    }
    if (next === -1) {
      break;
    }
    position = next;
    if (text.startsWith('<![CDATA[', position)) {
      const end = text.indexOf(']]>', position + 9);
      if (end === -1 || stack.length === 0) {
        throw new XmlError('syntax');
      }
      stack[stack.length - 1]!.pieces.push(text.slice(position + 9, end));
      position = end + 3;
    } else if (text.startsWith('<!', position) && !text.startsWith('<!--', position)) {
      throw new XmlError('doctype');
    } else if (text.startsWith('<!--', position) || text.startsWith('<?', position)) {
      skipMisc();
    } else if (text.startsWith('</', position)) {
      position += 2;
      const name = readName();
      skipSpace();
      if (text.charCodeAt(position) !== 0x3e || stack.length === 0 || stack[stack.length - 1]!.qualifiedName !== name) {
        throw new XmlError('syntax');
      }
      position += 1;
      close();
    } else {
      if (stack.length === 0 && result.root !== null) {
        // A second root.
        throw new XmlError('syntax');
      }
      position += 1;
      const qualifiedName = readName();
      elements += 1;
      if (elements > limits.maxElements) {
        throw new XmlError('tooMany');
      }
      if (stack.length >= limits.maxDepth) {
        throw new XmlError('depth');
      }
      const attributes = new Map<string, string>();
      for (;;) {
        const before = position;
        skipSpace();
        const code = text.charCodeAt(position);
        if (code === 0x3e || code === 0x2f) {
          break;
        }
        if (position === before || attributes.size >= limits.maxAttributes) {
          throw new XmlError(position === before ? 'syntax' : 'tooMany');
        }
        const attribute = readName();
        skipSpace();
        if (text.charCodeAt(position) !== 0x3d) {
          throw new XmlError('syntax');
        }
        position += 1;
        skipSpace();
        const quote = text.charAt(position);
        if (quote !== '"' && quote !== "'") {
          throw new XmlError('syntax');
        }
        const end = text.indexOf(quote, position + 1);
        const value = end === -1 ? '' : text.slice(position + 1, end);
        if (end === -1 || value.length > limits.maxAttributeLength || value.includes('<') || attributes.has(attribute)) {
          throw new XmlError('syntax');
        }
        attributes.set(attribute, decodeReferences(value));
        position = end + 1;
      }
      const element = { name: qualifiedName.slice(qualifiedName.indexOf(':') + 1), attributes, children: [] as XmlElement[], text: '' };
      const parent = stack[stack.length - 1];
      if (parent !== undefined) {
        parent.element.children.push(element);
      }
      stack.push({ qualifiedName, element, pieces: [] });
      if (text.charCodeAt(position) === 0x2f) {
        if (text.charCodeAt(position + 1) !== 0x3e) {
          throw new XmlError('syntax');
        }
        position += 2;
        close();
      } else {
        position += 1;
      }
    }
  }
  if (stack.length > 0 || result.root === null) {
    throw new XmlError('syntax');
  }
  return result.root;
}

/**
 * Reads a document from its bytes: decodes them ({@link decodeXmlBytes}) and reads the text ({@link parseXml}).
 *
 * @param bytes The document.
 * @param limits The limits ({@link XML_LIMITS} by default).
 * @returns The root element.
 * @throws {XmlError} As the two functions it calls, and `tooLarge` for more bytes than the limit.
 */
export function parseXmlBytes(bytes: Buffer, limits: XmlLimits = XML_LIMITS): XmlElement {
  if (bytes.length > limits.maxBytes) {
    throw new XmlError('tooLarge');
  }
  return parseXml(decodeXmlBytes(bytes), limits);
}
