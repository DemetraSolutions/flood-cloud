/**
 * Search corpus of the built manual: the plain text that the global search looks into.
 *
 * One record per section (every heading of levels 2 to 4) and one per chapter for the text before
 * the first heading, so that a result opens the exact place. The text is the section's own: the
 * inlines flattened, code blocks left out (they are shown verbatim, not prose), and capped, so the
 * file stays small. The output depends on the input only: no dates, no random ids.
 * @module
 */
import type {
  ManualBlock,
  ManualCodeBlock,
  ManualHeading,
  ManualInline,
  ManualSearchCorpus,
  ManualSearchRecord,
} from '../../src/app/features/manual/manual.types.ts';
import type { ParsedChapter } from './validate.ts';

/** Longest text of a record, in UTF-16 code units. */
export const MAX_SEARCH_TEXT = 2000;

/**
 * The plain text of inline content.
 *
 * @param inlines Inline content.
 * @returns The text, with a space for a line break and links, emphasis and code unwrapped.
 */
export function flattenInlines(inlines: readonly ManualInline[]): string {
  return inlines
    .map((inline): string => {
      switch (inline.type) {
        case 'text':
        case 'code':
          return inline.text;
        case 'break':
          return ' ';
        case 'strong':
        case 'em':
        case 'link':
          return flattenInlines(inline.children);
      }
    })
    .join('');
}

/** Whether a block is prose: headings are titles of other records and code is shown verbatim. */
function isProse(
  block: ManualBlock,
): block is Exclude<ManualBlock, ManualHeading | ManualCodeBlock> {
  return block.type !== 'heading' && block.type !== 'code';
}

/**
 * The plain text of blocks, one piece per paragraph, list item, table row and so on. Headings are
 * the titles of other records and fenced code blocks are not prose: both are left out.
 *
 * @param blocks Blocks of a section.
 * @returns The pieces of text, in reading order.
 */
function blocksText(blocks: readonly ManualBlock[]): string[] {
  return blocks.filter(isProse).flatMap((block): string[] => {
    switch (block.type) {
      case 'paragraph':
        return [flattenInlines(block.inlines)];
      case 'list':
        return block.items.flatMap(blocksText);
      case 'table':
        return [block.header, ...block.rows].map((row) => row.map(flattenInlines).join(' '));
      case 'callout':
        return blocksText(block.blocks);
      case 'image':
        return block.caption === undefined ? [block.alt] : [block.alt, block.caption];
    }
  });
}

/**
 * Normalizes the whitespace of a text and caps its length without splitting a surrogate pair.
 *
 * @param pieces Pieces of text.
 * @returns One line of text of at most {@link MAX_SEARCH_TEXT} code units.
 */
export function capText(pieces: readonly string[]): string {
  const text = pieces.join(' ').replace(/\s+/g, ' ').trim();
  if (text.length <= MAX_SEARCH_TEXT) {
    return text;
  }
  const cut = text.slice(0, MAX_SEARCH_TEXT);
  const last = cut.charCodeAt(cut.length - 1);
  // A high surrogate at the end is half of a character: drop it.
  return (last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut).trimEnd();
}

/** The union of the entries of a section and of its chapter, in that order and without repeats. */
function mergeEntries(own: readonly string[], chapter: readonly string[]): string[] {
  return [...new Set([...own, ...chapter])];
}

/**
 * The records of one chapter: its introduction (the blocks before the first heading) and one per
 * section.
 *
 * @param chapter A validated chapter.
 * @returns The records, in reading order.
 */
function chapterRecords({ meta, blocks }: ParsedChapter): ManualSearchRecord[] {
  const base = { chapter: meta.id, chapterTitle: meta.title };
  const records: ManualSearchRecord[] = [];
  let title = meta.title;
  let section: string | undefined;
  let own: readonly string[] = [];
  let pending: ManualBlock[] = [];
  const flush = (): void => {
    records.push({
      ...base,
      ...(section === undefined ? {} : { section }),
      title,
      entries: mergeEntries(own, meta.entries),
      text: capText(blocksText(pending)),
    });
    pending = [];
  };
  for (const block of blocks) {
    if (block.type === 'heading') {
      flush();
      title = flattenInlines(block.inlines);
      section = block.id;
      own = block.entries;
    } else {
      pending.push(block);
    }
  }
  flush();
  return records;
}

/**
 * Builds the search corpus of the manual.
 *
 * @param chapters Validated chapters, already in index order.
 * @returns The corpus to write as `search.json`.
 */
export function buildSearchCorpus(chapters: readonly ParsedChapter[]): ManualSearchCorpus {
  return { records: chapters.flatMap(chapterRecords) };
}
