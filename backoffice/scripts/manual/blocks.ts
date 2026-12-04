/**
 * Block parser of the manual Markdown subset.
 *
 * Accepted blocks: ATX headings `##` to `####` (the title `#` comes from the
 * front matter), paragraphs, bulleted (`-`, `*`) and numbered (`1.`) lists with
 * nesting by indentation, fenced code blocks, GFM pipe tables with alignment,
 * callouts (`> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`) and images alone on a line
 * (`![alt](images/file.png "caption")`). Anything else is reported as an error.
 *
 * Only `entries` ids and `entry:` links are left unchecked (the search index is
 * Angular code): they are exported for the app specs to validate.
 * @module
 */
import type {
  ManualAlign,
  ManualBlock,
  ManualCallout,
  ManualInline,
  ManualLinkTarget,
  ManualSectionMeta,
} from '../../src/app/features/manual/manual.types.ts';
import type { Diagnostics } from './diagnostics.ts';
import { ENTRY_ID } from './front-matter.ts';
import { parseInlines, plainText } from './inline.ts';

/** Maximum nesting of lists and callouts. */
export const MAX_NESTING = 6;

/** Image extensions accepted in the manual (no SVG: it can carry scripts). */
export const IMAGE_EXTENSIONS: readonly string[] = ['png', 'jpg', 'jpeg', 'webp'];

/** A link found in the text, to be validated once all chapters are known. */
export interface LinkRef {
  readonly line: number;
  readonly target: ManualLinkTarget;
}

/** Result of {@link parseBody}. */
export interface ParsedBody {
  readonly blocks: ManualBlock[];
  readonly sections: ManualSectionMeta[];
  readonly links: LinkRef[];
}

interface SrcLine {
  readonly text: string;
  /** 1-based line number in the source file. */
  readonly no: number;
}

const FENCE = /^```[^`]*$/;
const FENCE_END = /^```\s*$/;
const HEADING = /^(#+)(?:\s+(.*))?$/;
const HEADING_START = /^#+(?:\s|$)/;
const ENTRIES_COMMENT = /^<!--\s*entries:(.*?)-->$/;
const THEMATIC = /^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const SETEXT = /^(?:=+|-+)\s*$/;
const LIST_MARKER = /^([-*]|\d+\.)(\s+)(.*)$/;
const INDENTED = /^ {2,}\S/;
const IMAGE = /^!\[([^\]]*)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)\s*$/;
const REFERENCE_DEFINITION = /^\[[^\]]*\]:/;
const CALLOUT = /^\[!(NOTE|TIP|WARNING)\]\s*$/;
const DELIMITER_CELL = /^:?-+:?$/;

/**
 * Slug of a heading text: lowercase, accents removed, runs of other characters
 * replaced by a single hyphen.
 *
 * @param text Heading text.
 * @returns The slug, `section` when nothing is left.
 */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'section' : slug;
}

/**
 * Parses the body of a chapter (everything after the front matter).
 *
 * @param file File name (for error messages).
 * @param body Body lines.
 * @param firstLine 1-based number of the first body line in the file.
 * @param images Names of the files available in the manual `images/` folder.
 * @param diag Error collector.
 * @returns Blocks, section index and links to validate.
 */
export function parseBody(
  file: string,
  body: readonly string[],
  firstLine: number,
  images: ReadonlySet<string>,
  diag: Diagnostics,
): ParsedBody {
  const sections: ManualSectionMeta[] = [];
  const links: LinkRef[] = [];
  const usedIds = new Set<string>();
  let lastLevel = 1;

  const error = (no: number, message: string): void => diag.report(file, no, message);

  /** Parses inline text made of source lines (`parts[k]` is on line `numbers[k]`). */
  const inlines = (parts: readonly string[], numbers: readonly number[]): ManualInline[] => {
    const text = parts.join('\n');
    const lineAt = (offset: number): number =>
      numbers[text.slice(0, offset).split('\n').length - 1] as number;
    return parseInlines(text, {
      error: (offset, message) => error(lineAt(offset), message),
      link: (target, offset) => links.push({ line: lineAt(offset), target }),
    });
  };

  const uniqueId = (text: string): string => {
    const base = slugify(text);
    let id = base;
    for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
    usedIds.add(id);
    return id;
  };

  const heading = (
    out: ManualBlock[],
    lines: readonly SrcLine[],
    i: number,
    depth: number,
  ): number => {
    const line = lines[i] as SrcLine;
    const match = HEADING.exec(line.text) as RegExpExecArray;
    const level = (match[1] as string).length;
    const text = (match[2] ?? '').trim();
    const comment = lines[i + 1];
    const entriesMatch = comment ? ENTRIES_COMMENT.exec(comment.text.trim()) : null;
    const consumed = entriesMatch ? 2 : 1;
    if (depth > 0) {
      error(line.no, 'headings are only allowed at the top level of the chapter');
    } else if (level === 1) {
      error(line.no, 'a level-1 heading is reserved for the title in the front matter; use ##');
    } else if (level > 4) {
      error(line.no, 'headings go from ## to ####');
    } else if (text === '') {
      error(line.no, 'the heading has no text');
    } else {
      if (level > lastLevel + 1) {
        error(line.no, `heading level jumps from h${lastLevel} to h${level}`);
      }
      lastLevel = level;
      const content = inlines([text], [line.no]);
      const title = plainText(content).replace(/\s+/g, ' ').trim();
      const id = uniqueId(title);
      const entries = entriesMatch
        ? entryIds(entriesMatch[1] as string, (comment as SrcLine).no)
        : [];
      sections.push({ id, title, level: level as 2 | 3 | 4, entries });
      out.push({ type: 'heading', level: level as 2 | 3 | 4, id, inlines: content, entries });
    }
    return i + consumed;
  };

  const entryIds = (raw: string, no: number): string[] => {
    const inner = raw.trim();
    const items = inner === '' ? [] : inner.split(',').map((item) => item.trim());
    const bad = items.find((item) => !ENTRY_ID.test(item));
    if (items.length === 0 || bad !== undefined) {
      error(no, 'entries comment must list search entry ids: <!-- entries: a, b -->');
      return [];
    }
    return items;
  };

  const isListStart = (text: string): boolean => LIST_MARKER.test(text);
  /** True for a numbered list marker (`1.`), false for a bullet. */
  const ordered = (text: string): boolean => !/^[-*]/.test(text);
  const isDelimiterRow = (text: string | undefined): boolean => {
    if (text === undefined || !text.includes('|')) return false;
    return splitRow(text).every((cell) => DELIMITER_CELL.test(cell));
  };
  const startsTable = (lines: readonly SrcLine[], i: number): boolean =>
    (lines[i] as SrcLine).text.includes('|') && isDelimiterRow(lines[i + 1]?.text);
  /** True when the line cannot be a paragraph continuation. */
  const interrupts = (lines: readonly SrcLine[], i: number): boolean => {
    const text = (lines[i] as SrcLine).text;
    return (
      text.startsWith('```') ||
      HEADING_START.test(text) ||
      text.startsWith('>') ||
      text.startsWith('<!--') ||
      text.startsWith('![') ||
      isListStart(text) ||
      THEMATIC.test(text) ||
      startsTable(lines, i)
    );
  };

  const fence = (out: ManualBlock[], lines: readonly SrcLine[], i: number): number => {
    const end = lines.findIndex((line, k) => k > i && FENCE_END.test(line.text));
    if (end < 0) {
      error((lines[i] as SrcLine).no, 'unclosed code fence');
      return lines.length;
    }
    out.push({
      type: 'code',
      text: lines
        .slice(i + 1, end)
        .map((line) => line.text)
        .join('\n'),
    });
    return end + 1;
  };

  const image = (out: ManualBlock[], line: SrcLine): void => {
    const match = IMAGE.exec(line.text.trim());
    if (!match) {
      error(line.no, 'invalid image: expected ![alt](images/file.png "optional caption")');
      return;
    }
    const alt = (match[1] as string).trim();
    const src = match[2] as string;
    const caption = match[3];
    const name = /^images\/([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(src)?.[1];
    if (alt === '') {
      error(line.no, 'an image needs an alt text');
    } else if (name === undefined) {
      error(line.no, 'images must be referenced as images/<file>');
    } else if (!IMAGE_EXTENSIONS.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase())) {
      error(line.no, `image type not allowed (only ${IMAGE_EXTENSIONS.join(', ')}; no SVG)`);
    } else if (!images.has(name)) {
      error(line.no, `image not found: ${src}`);
    } else {
      out.push({ type: 'image', src, alt, ...(caption ? { caption } : {}) });
    }
  };

  const callout = (
    out: ManualBlock[],
    lines: readonly SrcLine[],
    i: number,
    depth: number,
  ): number => {
    let end = i;
    while (end < lines.length && (lines[end] as SrcLine).text.startsWith('>')) end++;
    const inner = lines.slice(i, end).map((line) => ({
      text: line.text.replace(/^> ?/, ''),
      no: line.no,
    }));
    const kind = CALLOUT.exec((inner[0] as SrcLine).text)?.[1];
    if (kind === undefined) {
      error(
        (lines[i] as SrcLine).no,
        'a blockquote must be a callout: start it with > [!NOTE], > [!TIP] or > [!WARNING]',
      );
    } else {
      const blocks = parseBlocks(inner.slice(1), depth + 1);
      if (blocks.length === 0) {
        error((lines[i] as SrcLine).no, 'the callout is empty');
      } else {
        out.push({ type: 'callout', kind: kind.toLowerCase() as ManualCallout['kind'], blocks });
      }
    }
    return end;
  };

  const list = (
    out: ManualBlock[],
    lines: readonly SrcLine[],
    start: number,
    depth: number,
  ): number => {
    const isOrdered = ordered((lines[start] as SrcLine).text);
    const items: ManualBlock[][] = [];
    let i = start;
    for (;;) {
      const match = LIST_MARKER.exec((lines[i] as SrcLine).text) as RegExpExecArray;
      const first: SrcLine = { text: match[3] as string, no: (lines[i] as SrcLine).no };
      const rest: SrcLine[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const current = lines[j] as SrcLine;
        if (current.text.trim() === '') {
          let k = j;
          while (k < lines.length && (lines[k] as SrcLine).text.trim() === '') k++;
          if (k < lines.length && INDENTED.test((lines[k] as SrcLine).text)) {
            rest.push(...lines.slice(j, k).map((line) => ({ text: '', no: line.no })));
            j = k;
          } else {
            break;
          }
        } else if (INDENTED.test(current.text)) {
          rest.push(current);
          j++;
        } else {
          if (!interrupts(lines, j)) {
            error(
              current.no,
              'continuation lines of a list item must be indented by at least two spaces',
            );
          }
          break;
        }
      }
      const indent = Math.min(
        ...rest
          .filter((line) => line.text !== '')
          .map((line) => line.text.length - line.text.trimStart().length),
      );
      const content = [
        first,
        ...rest.map((line) => ({ text: line.text.slice(indent), no: line.no })),
      ];
      items.push(parseBlocks(content, depth + 1));
      let k = j;
      while (k < lines.length && (lines[k] as SrcLine).text.trim() === '') k++;
      const next = lines[k];
      if (next && isListStart(next.text) && ordered(next.text) === isOrdered) {
        i = k;
      } else {
        out.push({ type: 'list', ordered: isOrdered, items });
        return j;
      }
    }
  };

  const table = (out: ManualBlock[], lines: readonly SrcLine[], i: number): number => {
    const headerLine = lines[i] as SrcLine;
    const header = splitRow(headerLine.text);
    const delimiter = splitRow((lines[i + 1] as SrcLine).text);
    let end = i + 2;
    while (
      end < lines.length &&
      (lines[end] as SrcLine).text.trim() !== '' &&
      (lines[end] as SrcLine).text.includes('|')
    ) {
      end++;
    }
    if (header.length !== delimiter.length) {
      error(headerLine.no, 'the table header and its delimiter row have different column counts');
      return end;
    }
    const cells = (row: readonly string[], no: number): ManualInline[][] =>
      row.map((cell) => inlines([cell], [no]));
    const headerCells = cells(header, headerLine.no);
    const rows: ManualInline[][][] = [];
    for (const line of lines.slice(i + 2, end)) {
      const row = splitRow(line.text);
      if (row.length === header.length) {
        rows.push(cells(row, line.no));
      } else {
        error(
          line.no,
          `the row has ${row.length} cells but the table has ${header.length} columns`,
        );
      }
    }
    const align: ManualAlign[] = delimiter.map((cell) =>
      cell.startsWith(':')
        ? cell.endsWith(':')
          ? 'center'
          : 'left'
        : cell.endsWith(':')
          ? 'right'
          : null,
    );
    out.push({ type: 'table', align, header: headerCells, rows });
    return end;
  };

  const paragraph = (out: ManualBlock[], lines: readonly SrcLine[], i: number): number => {
    const parts: string[] = [];
    const numbers: number[] = [];
    let j = i;
    while (j < lines.length) {
      const line = lines[j] as SrcLine;
      if (line.text.trim() === '') break;
      if (j > i) {
        if (SETEXT.test(line.text)) {
          error(line.no, 'setext headings are not supported: use ## headings');
          j++;
          continue;
        }
        if (interrupts(lines, j)) break;
      }
      parts.push(line.text.trimStart());
      numbers.push(line.no);
      j++;
    }
    parts[parts.length - 1] = (parts[parts.length - 1] as string).trimEnd();
    out.push({ type: 'paragraph', inlines: inlines(parts, numbers) });
    return j;
  };

  const parseBlocks = (lines: readonly SrcLine[], depth: number): ManualBlock[] => {
    const blocks: ManualBlock[] = [];
    if (lines.length === 0) return blocks;
    if (depth > MAX_NESTING) {
      error((lines[0] as SrcLine).no, 'lists and callouts are nested too deeply');
      return blocks;
    }
    let i = 0;
    while (i < lines.length) {
      const { text, no } = lines[i] as SrcLine;
      let next: number;
      if (text.trim() === '') {
        i++;
        continue;
      } else if (FENCE.test(text)) {
        next = fence(blocks, lines, i);
      } else if (HEADING_START.test(text)) {
        next = heading(blocks, lines, i, depth);
      } else if (text.startsWith('<!--')) {
        error(
          no,
          ENTRIES_COMMENT.test(text.trim())
            ? 'an entries comment must come right after a heading'
            : 'HTML comments are not allowed (only <!-- entries: a, b --> after a heading)',
        );
        next = i + 1;
      } else if (THEMATIC.test(text)) {
        error(no, 'horizontal rules are not supported');
        next = i + 1;
      } else if (text.startsWith('>')) {
        next = callout(blocks, lines, i, depth);
      } else if (text.startsWith('![')) {
        image(blocks, lines[i] as SrcLine);
        next = i + 1;
      } else if (text.startsWith('[^') && REFERENCE_DEFINITION.test(text)) {
        error(no, 'footnotes are not supported');
        next = i + 1;
      } else if (REFERENCE_DEFINITION.test(text)) {
        error(no, 'reference link definitions are not supported');
        next = i + 1;
      } else if (isListStart(text)) {
        next = list(blocks, lines, i, depth);
      } else if (startsTable(lines, i)) {
        next = table(blocks, lines, i);
      } else if (/^\s/.test(text)) {
        error(no, 'unexpected indentation (indented code is not supported; use a fenced block)');
        next = i + 1;
      } else {
        next = paragraph(blocks, lines, i);
      }
      i = next;
    }
    return blocks;
  };

  const source = body.map((text, k) => ({ text, no: firstLine + k }));
  return { blocks: parseBlocks(source, 0), sections, links };
}

/** Splits a table row into trimmed cells, unescaping `\|`. */
function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '\\' && row[i + 1] === '|') {
      current += '|';
      i++;
    } else if (row[i] === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += row[i];
    }
  }
  cells.push(current.trim());
  return cells;
}
