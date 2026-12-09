import { visibleChapters, visibleSectionIds } from '../../features/manual/manual-visibility';
import type { ManualIndex } from '../../features/manual/manual.types';
import type { QuickHelpManualTarget } from './quick-help';

/**
 * Checks that the manual target of a quick help is safe to show: the chapter (and the section)
 * exists in the manual index and the user who sees the "?" can read it.
 *
 * The user who sees the "?" can use its entry, and in the worst case only that one. So the check
 * applies the visibility functions of the manual page to a user who can see just this entry: a
 * chapter or section that explains other entries only, or that hangs under a hidden parent, would
 * be hidden from the very user who sees the "?".
 *
 * @param entryId Id of the search entry of the quick help.
 * @param target The manual target of the help.
 * @param index The manual index (`public/manual/index.json`).
 * @returns A description of the problem, or `undefined` when the target is fine.
 */
export function manualTargetProblem(
  entryId: string,
  target: QuickHelpManualTarget,
  index: ManualIndex,
): string | undefined {
  if (!index.chapters.some((chapter) => chapter.id === target.chapter)) {
    return `${entryId}: the manual has no chapter "${target.chapter}"`;
  }
  const visible: ReadonlySet<string> = new Set([entryId]);
  const chapter = visibleChapters(index.chapters, visible).find((c) => c.id === target.chapter);
  if (chapter === undefined) {
    return `${entryId}: the chapter "${target.chapter}" is hidden from a user who only sees this entry`;
  }
  if (target.section === undefined) {
    return undefined;
  }
  if (!chapter.sections.some((section) => section.id === target.section)) {
    return `${entryId}: the chapter "${chapter.id}" has no section "${target.section}"`;
  }
  if (!visibleSectionIds(chapter.sections, visible).has(target.section)) {
    return `${entryId}: the section "${target.section}" is hidden from a user who only sees this entry`;
  }
  return undefined;
}
