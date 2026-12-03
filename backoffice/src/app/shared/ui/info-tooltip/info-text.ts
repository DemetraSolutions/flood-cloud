/**
 * Reader of the line markup of an informative text (the guides of the statistics).
 *
 * An informative text is a few paragraphs and lists, not a string thrown in a `<p>`. It is kept
 * as ONE string with lines separated by `\n` (a plain text without `\n` is just one paragraph):
 *
 * - blank lines are ignored;
 * - a line starting with `- ` is a list item; consecutive items form one list;
 * - a line entirely wrapped in `**` is a section heading (`**What you see**`);
 * - every other line is a paragraph;
 * - inside a line, `**like this**` marks a bold span.
 *
 * The functions are pure and know nothing about the DOM.
 */

/** A homogeneous run of text inside a line. */
export interface InfoSpan {
  /** Text of the span, without delimiters. */
  readonly text: string;
  /** Whether the span is shown in bold. */
  readonly strong: boolean;
}

/** A section heading: a line entirely in bold. */
export interface InfoHeadingBlock {
  readonly kind: 'heading';
  /** Text of the heading, without delimiters. */
  readonly text: string;
}

/** A paragraph of running text. */
export interface InfoParagraphBlock {
  readonly kind: 'paragraph';
  /** Spans of the paragraph, in reading order. */
  readonly spans: readonly InfoSpan[];
}

/** A bulleted list: consecutive items gathered in one block. */
export interface InfoListBlock {
  readonly kind: 'list';
  /** Items of the list, each one a sequence of spans. */
  readonly items: readonly (readonly InfoSpan[])[];
}

/** A block of the informative text, in the order it is shown. */
export type InfoBlock = InfoHeadingBlock | InfoParagraphBlock | InfoListBlock;

/** Delimiter of bold text. */
const STRONG_DELIMITER = '**';

/** Prefix that introduces a list item. */
const ITEM_PREFIX = '- ';

/**
 * Splits a line into spans, recognising bold text between `**`.
 *
 * An opening delimiter without its closing one is not an error: the tail is kept as plain text,
 * delimiters included, so whoever writes the text sees the mistake instead of missing words.
 *
 * @param line Line to read, already trimmed.
 * @returns The spans in reading order; none for an empty line.
 */
export function parseInfoSpans(line: string): InfoSpan[] {
  const spans: InfoSpan[] = [];
  let cursor = 0;

  while (cursor < line.length) {
    const open = line.indexOf(STRONG_DELIMITER, cursor);
    if (open === -1) {
      break;
    }
    const close = line.indexOf(STRONG_DELIMITER, open + STRONG_DELIMITER.length);
    if (close === -1) {
      break;
    }

    if (open > cursor) {
      spans.push({ text: line.slice(cursor, open), strong: false });
    }
    const strongText = line.slice(open + STRONG_DELIMITER.length, close);
    // `****` marks nothing: it is skipped instead of producing an empty `<strong>`.
    if (strongText.length > 0) {
      spans.push({ text: strongText, strong: true });
    }
    cursor = close + STRONG_DELIMITER.length;
  }

  if (cursor < line.length) {
    spans.push({ text: line.slice(cursor), strong: false });
  }
  return spans;
}

/**
 * Converts an informative text into the blocks to show.
 *
 * @param text Text already in the language of the user, with the line markup.
 * @returns The blocks in reading order; none when there is nothing to show.
 */
export function parseInfoText(text: string): InfoBlock[] {
  const blocks: InfoBlock[] = [];
  // The list being built: it stays open while items follow one another.
  let openList: InfoSpan[][] | null = null;

  const closeList = (): void => {
    if (openList !== null) {
      blocks.push({ kind: 'list', items: openList });
      openList = null;
    }
  };

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0) {
      closeList();
      continue;
    }

    if (line.startsWith(ITEM_PREFIX)) {
      openList ??= [];
      openList.push(parseInfoSpans(line.slice(ITEM_PREFIX.length).trim()));
      continue;
    }

    closeList();

    const spans = parseInfoSpans(line);
    // A line made of one bold span is a heading: a real heading element lets a screen reader
    // jump from one section to the next.
    if (spans.length === 1 && spans[0].strong) {
      blocks.push({ kind: 'heading', text: spans[0].text });
      continue;
    }
    blocks.push({ kind: 'paragraph', spans });
  }

  closeList();
  return blocks;
}
