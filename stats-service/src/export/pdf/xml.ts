/** An element of a parsed document. */
export interface XmlElement {
  readonly tag: string;
  /** The attributes, by name (no prototype, so any name is safe). */
  readonly attrs: Readonly<Record<string, string>>;
  /** Child elements and text nodes, in order (a text node is a plain string). */
  readonly children: readonly (XmlElement | string)[];
}

/** The document is not the well-formed, bounded XML this parser accepts. */
export class XmlParseError extends Error {
  constructor(message: string) {
    super(`Malformed XML: ${message}`);
    this.name = 'XmlParseError';
  }
}

/** Largest document the parser reads, in characters. */
export const MAX_XML_LENGTH = 16 * 1024 * 1024;

/** Most elements a document may have. */
export const MAX_XML_ELEMENTS = 500_000;

/** Deepest nesting of elements. */
export const MAX_XML_DEPTH = 64;

const NAME = /[A-Za-z_][A-Za-z0-9_:.-]*/y;
const SPACE = /\s*/y;
const ENTITY = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-z]{2,4});/g;
const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** Decodes the five predefined entities and the numeric references; anything else is an error. */
function decodeEntities(raw: string): string {
  if (!raw.includes('&')) {
    return raw;
  }
  if (raw.replace(ENTITY, '').includes('&')) {
    throw new XmlParseError('a lone ampersand');
  }
  const decoded = raw.replace(ENTITY, (_match, body: string) => {
    if (body.startsWith('#')) {
      const code = body[1] === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code === 0) {
        throw new XmlParseError(`invalid character reference ${body}`);
      }
      return String.fromCodePoint(code);
    }
    const named = NAMED_ENTITIES[body];
    if (named === undefined) {
      throw new XmlParseError(`unknown entity &${body};`);
    }
    return named;
  });
  return decoded;
}

interface Frame {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: (XmlElement | string)[];
}

function matchAt(pattern: RegExp, source: string, position: number): string | null {
  pattern.lastIndex = position;
  const found = pattern.exec(source);
  return found === null ? null : found[0];
}

/**
 * Parses the small, well-formed XML that ECharts writes for an SVG: elements, attributes in quotes, text, comments, CDATA, the XML
 * declaration and the predefined entities. DOCTYPE and entity declarations are refused. The parser reads each character once, and
 * the size, the number of elements and the nesting are bounded, so a hostile or broken input ends with a clear error and never
 * loops or exhausts memory.
 *
 * @param source The document.
 * @returns The root element.
 * @throws XmlParseError When the document is malformed or over a limit.
 */
export function parseXml(source: string): XmlElement {
  if (source.length > MAX_XML_LENGTH) {
    throw new XmlParseError('the document is too large');
  }
  const stack: Frame[] = [];
  const found: { root: XmlElement | null } = { root: null };
  let elements = 0;
  let position = 0;

  const addText = (text: string): void => {
    const top = stack[stack.length - 1];
    if (top !== undefined) {
      top.children.push(text);
    } else if (text.trim() !== '') {
      throw new XmlParseError('text outside the root element');
    }
  };

  const close = (frame: Frame): void => {
    const element: XmlElement = { tag: frame.tag, attrs: frame.attrs, children: frame.children };
    const parent = stack[stack.length - 1];
    if (parent !== undefined) {
      parent.children.push(element);
    } else if (found.root === null) {
      found.root = element;
    } else {
      throw new XmlParseError('more than one root element');
    }
  };

  while (position < source.length) {
    const lt = source.indexOf('<', position);
    if (lt === -1) {
      addText(decodeEntities(source.slice(position)));
      break;
    }
    if (lt > position) {
      addText(decodeEntities(source.slice(position, lt)));
    }
    position = lt;
    if (source.startsWith('<!--', position)) {
      const end = source.indexOf('-->', position + 4);
      if (end === -1) {
        throw new XmlParseError('unterminated comment');
      }
      position = end + 3;
    } else if (source.startsWith('<![CDATA[', position)) {
      const end = source.indexOf(']]>', position + 9);
      if (end === -1) {
        throw new XmlParseError('unterminated CDATA section');
      }
      addText(source.slice(position + 9, end));
      position = end + 3;
    } else if (source.startsWith('<?', position)) {
      const end = source.indexOf('?>', position + 2);
      if (end === -1) {
        throw new XmlParseError('unterminated processing instruction');
      }
      position = end + 2;
    } else if (source.startsWith('<!', position)) {
      throw new XmlParseError('declarations are not supported');
    } else if (source.startsWith('</', position)) {
      const name = matchAt(NAME, source, position + 2);
      const top = stack[stack.length - 1];
      if (name === null || top === undefined || top.tag !== name) {
        throw new XmlParseError('mismatched closing tag');
      }
      const after = position + 2 + name.length;
      const space = (matchAt(SPACE, source, after) as string).length;
      if (source[after + space] !== '>') {
        throw new XmlParseError('malformed closing tag');
      }
      stack.pop();
      close(top);
      position = after + space + 1;
    } else {
      const name = matchAt(NAME, source, position + 1);
      if (name === null) {
        throw new XmlParseError('malformed tag');
      }
      elements += 1;
      if (elements > MAX_XML_ELEMENTS) {
        throw new XmlParseError('too many elements');
      }
      const attrs: Record<string, string> = Object.create(null) as Record<string, string>;
      position += 1 + name.length;
      let selfClosing = false;
      for (;;) {
        position += (matchAt(SPACE, source, position) as string).length;
        const char = source[position];
        if (char === '>') {
          position += 1;
          break;
        }
        if (char === '/' && source[position + 1] === '>') {
          selfClosing = true;
          position += 2;
          break;
        }
        const attrName = matchAt(NAME, source, position);
        if (attrName === null) {
          throw new XmlParseError('malformed attribute');
        }
        position += attrName.length;
        position += (matchAt(SPACE, source, position) as string).length;
        if (source[position] !== '=') {
          throw new XmlParseError(`attribute ${attrName} has no value`);
        }
        position += 1;
        position += (matchAt(SPACE, source, position) as string).length;
        const quote = source[position];
        if (quote !== '"' && quote !== "'") {
          throw new XmlParseError(`attribute ${attrName} is not quoted`);
        }
        const end = source.indexOf(quote, position + 1);
        if (end === -1) {
          throw new XmlParseError(`unterminated value of ${attrName}`);
        }
        if (attrName in attrs) {
          throw new XmlParseError(`repeated attribute ${attrName}`);
        }
        attrs[attrName] = decodeEntities(source.slice(position + 1, end));
        position = end + 1;
      }
      const frame: Frame = { tag: name, attrs, children: [] };
      if (selfClosing) {
        close(frame);
      } else {
        if (stack.length >= MAX_XML_DEPTH) {
          throw new XmlParseError('nesting is too deep');
        }
        stack.push(frame);
      }
    }
  }
  if (stack.length > 0) {
    throw new XmlParseError('unclosed element');
  }
  if (found.root === null) {
    throw new XmlParseError('no root element');
  }
  return found.root;
}
