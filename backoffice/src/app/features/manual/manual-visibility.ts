import {
  ManualBlock,
  ManualChapterMeta,
  ManualInline,
  ManualSectionMeta,
} from './manual.types';

/** A chapter of the index tree with its visible children. */
export interface ManualNode {
  readonly chapter: ManualChapterMeta;
  readonly children: readonly ManualNode[];
}

/**
 * Whether something that explains search entries is visible: it is when it explains none (it is
 * for everyone) or when the user can see at least one of them.
 *
 * @param entries Search entry ids the chapter or section explains.
 * @param visible Ids of the search entries the user may use.
 */
export function explainsVisible(entries: readonly string[], visible: ReadonlySet<string>): boolean {
  return entries.length === 0 || entries.some((id) => visible.has(id));
}

/**
 * The chapters the user may read: a chapter needs one of its entries to be visible (or none
 * declared) and, when it has a parent, the parent must be visible too. Order is kept.
 *
 * @param chapters Chapters of the index.
 * @param visible Ids of the search entries the user may use.
 */
export function visibleChapters(
  chapters: readonly ManualChapterMeta[],
  visible: ReadonlySet<string>,
): ManualChapterMeta[] {
  const own = new Set(
    chapters.filter((chapter) => explainsVisible(chapter.entries, visible)).map((c) => c.id),
  );
  return chapters.filter(
    (chapter) => own.has(chapter.id) && (chapter.parent === undefined || own.has(chapter.parent)),
  );
}

/**
 * Arranges chapters in a tree (top level chapters, each with its children). A chapter whose
 * parent is not in the list is left out.
 *
 * @param chapters Chapters in reading order.
 */
export function chapterTree(chapters: readonly ManualChapterMeta[]): ManualNode[] {
  return chapters
    .filter((chapter) => chapter.parent === undefined)
    .map((chapter) => ({
      chapter,
      children: chapters
        .filter((child) => child.parent === chapter.id)
        .map((child) => ({ chapter: child, children: [] })),
    }));
}

/**
 * The chapters in reading order (each parent followed by its children): the order of the
 * previous and next links.
 *
 * @param tree Tree built by {@link chapterTree}.
 */
export function readingOrder(tree: readonly ManualNode[]): ManualChapterMeta[] {
  return tree.flatMap((node) => [node.chapter, ...readingOrder(node.children)]);
}

/**
 * Ids of the sections of a chapter the user may read. A hidden section hides its sub-sections
 * too (every following heading of a deeper level), so nothing under it is reachable.
 *
 * @param sections Sections of the chapter, in order.
 * @param visible Ids of the search entries the user may use.
 */
export function visibleSectionIds(
  sections: readonly ManualSectionMeta[],
  visible: ReadonlySet<string>,
): Set<string> {
  const ids = new Set<string>();
  let hiddenLevel: number | null = null;
  for (const section of sections) {
    if (hiddenLevel !== null && section.level > hiddenLevel) {
      continue;
    }
    if (explainsVisible(section.entries, visible)) {
      hiddenLevel = null;
      ids.add(section.id);
    } else {
      hiddenLevel = section.level;
    }
  }
  return ids;
}

/**
 * Drops the headings that are not visible and every block under them, up to the next visible
 * heading. A heading unknown to the index is dropped as well (it fails closed).
 *
 * @param blocks Blocks of the chapter.
 * @param sectionIds Ids of the visible sections, from {@link visibleSectionIds}.
 */
export function visibleBlocks(
  blocks: readonly ManualBlock[],
  sectionIds: ReadonlySet<string>,
): ManualBlock[] {
  const result: ManualBlock[] = [];
  let hidden = false;
  for (const block of blocks) {
    if (block.type === 'heading') {
      hidden = !sectionIds.has(block.id);
    }
    if (!hidden) {
      result.push(block);
    }
  }
  return result;
}

/**
 * The plain text of inline content (for accessible names).
 *
 * @param inlines Inline content.
 */
export function inlineText(inlines: readonly ManualInline[]): string {
  return inlines
    .map((inline): string => {
      // No default: the return type makes the compiler reject a new inline type left unhandled.
      switch (inline.type) {
        case 'text':
        case 'code':
          return inline.text;
        case 'break':
          return ' ';
        case 'strong':
        case 'em':
        case 'link':
          return inlineText(inline.children);
      }
    })
    .join('');
}
