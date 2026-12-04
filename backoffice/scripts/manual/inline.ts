/**
 * Inline parser of the manual Markdown subset.
 *
 * Accepted: `**strong**`, `*em*`, `_em_`, `` `code` ``, links
 * `[text](manual:chapter#section)` and `[text](entry:search-entry-id)`, hard
 * breaks (two trailing spaces or a trailing backslash) and backslash escapes of
 * ASCII punctuation. Everything else that Markdown would interpret is an error
 * (raw HTML, autolinks, external or relative URLs, reference links, footnotes,
 * inline images, bare brackets); a plain `<` followed by a space or digit, a
 * lone `*` or `_` surrounded by spaces, and `&` are ordinary text (entities are
 * not decoded, since the output is rendered as text).
 *
 * `entry:` ids are only checked for shape, not against the search index.
 * @module
 */
import type { ManualInline, ManualLinkTarget } from '../../src/app/features/manual/manual.types.ts';
import { ENTRY_ID, KEBAB } from './front-matter.ts';

/** Receiver of the problems and the links found while parsing. */
export interface InlineSink {
  /** Reports an error at a 0-based offset of the parsed text. */
  error(offset: number, message: string): void;
  /** Records a link found at a 0-based offset of the parsed text. */
  link(target: ManualLinkTarget, offset: number): void;
}

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;
const LINK_ERROR =
  'unsupported link: only manual:<chapter>#<section> and entry:<id> are allowed (no external or relative URLs)';

/**
 * Parses a link destination.
 *
 * @param destination Text between the parentheses of a link.
 * @returns The target, or `undefined` when the destination is not allowed.
 */
export function parseLinkTarget(destination: string): ManualLinkTarget | undefined {
  if (destination.startsWith('manual:')) {
    const [chapter, section, ...rest] = destination.slice('manual:'.length).split('#');
    if (
      chapter !== undefined &&
      KEBAB.test(chapter) &&
      rest.length === 0 &&
      (section === undefined || KEBAB.test(section))
    ) {
      return section === undefined
        ? { kind: 'chapter', chapter }
        : { kind: 'chapter', chapter, section };
    }
    return undefined;
  }
  if (destination.startsWith('entry:')) {
    const entry = destination.slice('entry:'.length);
    return ENTRY_ID.test(entry) ? { kind: 'entry', entry } : undefined;
  }
  return undefined;
}

/**
 * Parses inline Markdown.
 *
 * @param text Paragraph, heading or table cell text; lines are separated by `\n`.
 * @param sink Receiver of errors and links.
 * @returns The inline nodes (adjacent text is merged).
 */
export function parseInlines(text: string, sink: InlineSink): ManualInline[] {
  return parseRange(text, 0, text.length, sink);
}

/**
 * Plain-text content of inline nodes (used for section ids and titles).
 *
 * @param inlines Inline nodes.
 * @returns The text, with breaks as spaces.
 */
export function plainText(inlines: readonly ManualInline[]): string {
  return inlines
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'code':
          return node.text;
        case 'break':
          return ' ';
        default:
          return plainText(node.children);
      }
    })
    .join('');
}

function parseRange(text: string, from: number, to: number, sink: InlineSink): ManualInline[] {
  const nodes: ManualInline[] = [];
  let buffer = '';
  const flush = (): void => {
    if (buffer !== '') nodes.push({ type: 'text', text: buffer });
    buffer = '';
  };
  let i = from;
  while (i < to) {
    const c = text[i] as string;
    if (c === '\n') {
      if (/ {2,}$/.test(buffer)) {
        buffer = buffer.replace(/ +$/, '');
        flush();
        nodes.push({ type: 'break' });
      } else {
        buffer = `${buffer.replace(/ +$/, '')} `;
      }
      i++;
    } else if (c === '\\') {
      const hasNext = i + 1 < to;
      const next = text[i + 1] as string;
      if (hasNext && next === '\n') {
        flush();
        nodes.push({ type: 'break' });
        i += 2;
      } else if (hasNext && PUNCTUATION.test(next)) {
        buffer += next;
        i += 2;
      } else {
        buffer += c;
        i++;
      }
    } else if (c === '`') {
      const run = runLength(text, i, '`');
      const close = findBacktickRun(text, i + run, to, run);
      if (close < 0) {
        buffer += '`'.repeat(run);
        i += run;
      } else {
        flush();
        nodes.push({ type: 'code', text: codeText(text.slice(i + run, close)) });
        i = close + run;
      }
    } else if (c === '*' || c === '_') {
      i = emphasis(text, i, to, sink, nodes, flush, (extra) => (buffer += extra));
    } else if (c === '[' || (c === '!' && text[i + 1] === '[')) {
      if (c === '!') {
        sink.error(i, 'images must be alone on their own line: ![alt](images/file.png)');
        buffer += c;
        i++;
      } else {
        const consumed = link(text, i, to, sink, nodes, flush);
        if (consumed > 0) {
          i += consumed;
        } else {
          buffer += c;
          i++;
        }
      }
    } else if (c === '<' && /[A-Za-z/!?]/.test(text[i + 1] ?? '')) {
      sink.error(i, 'raw HTML and autolinks are not allowed');
      buffer += c;
      i++;
    } else {
      buffer += c;
      i++;
    }
  }
  flush();
  return nodes;
}

/** Handles `*`/`**`/`_` at `i`; returns the new position. */
function emphasis(
  text: string,
  i: number,
  to: number,
  sink: InlineSink,
  nodes: ManualInline[],
  flush: () => void,
  addText: (value: string) => void,
): number {
  const c = text[i] as string;
  const strong = c === '*' && text[i + 1] === '*';
  const marker = strong ? '**' : c;
  if (c === '_' && text[i + 1] === '_') {
    sink.error(i, 'use **text** for bold; __ is not supported');
    addText('__');
    return i + 2;
  }
  const next = text[i + marker.length] as string;
  const opens =
    i + marker.length < to && !/\s/.test(next) && (c === '*' || !WORD.test(text[i - 1] ?? ''));
  const close = opens ? findClose(text, i + marker.length, to, marker) : -1;
  if (close < 0) {
    addText(marker);
    return i + marker.length;
  }
  flush();
  const children = parseRange(text, i + marker.length, close, sink);
  nodes.push(strong ? { type: 'strong', children } : { type: 'em', children });
  return close + marker.length;
}

/** Handles `[` at `i`; returns the number of characters consumed, 0 on error. */
function link(
  text: string,
  i: number,
  to: number,
  sink: InlineSink,
  nodes: ManualInline[],
  flush: () => void,
): number {
  if (text[i + 1] === '^') {
    sink.error(i, 'footnotes are not supported');
    return 0;
  }
  const close = findBracket(text, i + 1, to);
  if (close < 0) {
    sink.error(i, 'unmatched "[": escape a literal bracket as \\[');
    return 0;
  }
  if (text[close + 1] !== '(') {
    sink.error(
      i,
      text[close + 1] === '['
        ? 'reference links are not supported'
        : 'bare brackets are not supported: escape literal brackets as \\[ and \\]',
    );
    return 0;
  }
  const end = text.indexOf(')', close + 2);
  if (end < 0 || end >= to) {
    sink.error(i, 'unterminated link: missing ")"');
    return 0;
  }
  const target = parseLinkTarget(text.slice(close + 2, end));
  if (target === undefined) {
    sink.error(i, LINK_ERROR);
    return 0;
  }
  const children = parseRange(text, i + 1, close, sink);
  if (plainText(children).trim() === '') {
    sink.error(i, 'a link needs a text');
    return 0;
  }
  flush();
  nodes.push({ type: 'link', target, children });
  sink.link(target, i);
  return end + 1 - i;
}

function runLength(text: string, from: number, char: string): number {
  let n = 0;
  while (text[from + n] === char) n++;
  return n;
}

/** Index of the next run of exactly `size` backticks in [from, to), or -1. */
function findBacktickRun(text: string, from: number, to: number, size: number): number {
  let i = from;
  while (i < to) {
    if (text[i] === '`') {
      const run = runLength(text, i, '`');
      if (run === size) return i;
      i += run;
    } else {
      i++;
    }
  }
  return -1;
}

function codeText(raw: string): string {
  const value = raw.replace(/\n/g, ' ');
  return value.startsWith(' ') && value.endsWith(' ') && value.trim() !== ''
    ? value.slice(1, -1)
    : value;
}

/** Index of the `]` that closes a link text starting at `from`, or -1. */
function findBracket(text: string, from: number, to: number): number {
  let i = from;
  while (i < to) {
    const c = text[i];
    if (c === '\\') {
      i += 2;
    } else if (c === '`') {
      const run = runLength(text, i, '`');
      const close = findBacktickRun(text, i + run, to, run);
      i = close < 0 ? i + run : close + run;
    } else if (c === ']') {
      return i;
    } else {
      i++;
    }
  }
  return -1;
}

/** Index of the closing delimiter of an emphasis opened before `from`, or -1. */
function findClose(text: string, from: number, to: number, marker: string): number {
  let i = from;
  while (i < to) {
    const c = text[i];
    if (c === '\\') {
      i += 2;
    } else if (c === '`') {
      const run = runLength(text, i, '`');
      const close = findBacktickRun(text, i + run, to, run);
      i = close < 0 ? i + run : close + run;
    } else if (text.startsWith(marker, i)) {
      const before = text[i - 1] as string;
      if (marker === '*' && text[i + 1] === '*') {
        i += 2;
      } else if (
        i > from &&
        !/\s/.test(before) &&
        (marker !== '_' || !WORD.test(text[i + 1] ?? ''))
      ) {
        return i;
      } else {
        i += marker.length;
      }
    } else {
      i++;
    }
  }
  return -1;
}
