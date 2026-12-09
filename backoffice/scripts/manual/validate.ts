/**
 * Cross-chapter validation: unique ids, parents, and internal links.
 *
 * `entry:` links and `entries` lists are deliberately not checked here: the
 * search index is Angular code, so the app specs validate them against
 * `SEARCH_ENTRIES`.
 * @module
 */
import type { ManualBlock, ManualSectionMeta } from '../../src/app/features/manual/manual.types.ts';
import type { LinkRef } from './blocks.ts';
import type { Diagnostics } from './diagnostics.ts';
import type { FrontMatter } from './front-matter.ts';

/** A chapter that was read and parsed without front matter errors. */
export interface ParsedChapter {
  /** File name relative to the manual folder. */
  readonly file: string;
  readonly meta: FrontMatter;
  readonly blocks: readonly ManualBlock[];
  readonly sections: readonly ManualSectionMeta[];
  readonly links: readonly LinkRef[];
}

/**
 * Validates the set of chapters, reporting every problem found.
 *
 * Checks: unique chapter ids; `parent` references an existing chapter that is
 * itself top-level (two levels at most); `manual:` links point to an existing
 * chapter and, when given, an existing section of it.
 *
 * @param chapters All parsed chapters.
 * @param diag Error collector.
 */
export function validateChapters(chapters: readonly ParsedChapter[], diag: Diagnostics): void {
  const byId = new Map<string, ParsedChapter>();
  for (const chapter of chapters) {
    const previous = byId.get(chapter.meta.id);
    if (previous) {
      diag.report(
        chapter.file,
        1,
        `duplicate chapter id "${chapter.meta.id}" (already used by ${previous.file})`,
      );
    } else {
      byId.set(chapter.meta.id, chapter);
    }
  }
  for (const chapter of chapters) {
    const { parent } = chapter.meta;
    if (parent !== undefined) {
      const parentChapter = byId.get(parent);
      if (!parentChapter) {
        diag.report(chapter.file, 1, `parent chapter "${parent}" does not exist`);
      } else if (parentChapter.meta.parent !== undefined) {
        diag.report(
          chapter.file,
          1,
          `parent chapter "${parent}" is itself nested: chapters go two levels deep at most`,
        );
      }
    }
    for (const { line, target } of chapter.links) {
      if (target.kind !== 'chapter') continue;
      const linked = byId.get(target.chapter);
      if (!linked) {
        diag.report(chapter.file, line, `link to a missing chapter "${target.chapter}"`);
      } else if (
        target.section !== undefined &&
        !linked.sections.some((section) => section.id === target.section)
      ) {
        diag.report(
          chapter.file,
          line,
          `link to a missing section "${target.section}" in chapter "${target.chapter}"`,
        );
      }
    }
  }
}
