/**
 * JSON model of the in-app user manual.
 *
 * The manual is written as Markdown files in `backoffice/manual/`, converted at
 * build time by `scripts/manual/` into one JSON tree per chapter plus an index
 * (`public/manual/index.json`, `public/manual/<id>.json`), and drawn by Angular
 * templates: the tree is plain data, never HTML. This module has no Angular
 * imports so that both the build script (run by Node) and the app can use it.
 *
 * Search entry ids found in `entries` and in `entry:` links are NOT validated by
 * the build script (the search index is Angular code): the app specs validate
 * them against the search entries.
 * @module
 */

/** Plain text. */
export interface ManualText {
  readonly type: 'text';
  readonly text: string;
}

/** Strong emphasis (`**x**`). */
export interface ManualStrong {
  readonly type: 'strong';
  readonly children: readonly ManualInline[];
}

/** Emphasis (`*x*` or `_x_`). */
export interface ManualEm {
  readonly type: 'em';
  readonly children: readonly ManualInline[];
}

/** Inline code (`` `x` ``). */
export interface ManualCode {
  readonly type: 'code';
  readonly text: string;
}

/** Hard line break. */
export interface ManualBreak {
  readonly type: 'break';
}

/** Target of an internal link: a chapter (optionally a section) or a search entry. */
export type ManualLinkTarget =
  | { readonly kind: 'chapter'; readonly chapter: string; readonly section?: string }
  | { readonly kind: 'entry'; readonly entry: string };

/** Internal link. Links never point outside the app. */
export interface ManualLink {
  readonly type: 'link';
  readonly target: ManualLinkTarget;
  readonly children: readonly ManualInline[];
}

/** Inline content. */
export type ManualInline =
  ManualText | ManualStrong | ManualEm | ManualCode | ManualLink | ManualBreak;

/** Section heading (levels 2 to 4; level 1 is the chapter title). */
export interface ManualHeading {
  readonly type: 'heading';
  readonly level: 2 | 3 | 4;
  /** Slug of the heading text, unique in the chapter (`-2`, `-3`... on duplicates). */
  readonly id: string;
  readonly inlines: readonly ManualInline[];
  /** Search entry ids the section explains; empty means visible to everyone. */
  readonly entries: readonly string[];
}

/** Paragraph. */
export interface ManualParagraph {
  readonly type: 'paragraph';
  readonly inlines: readonly ManualInline[];
}

/** Bulleted or numbered list; each item is a sequence of blocks (nested lists allowed). */
export interface ManualList {
  readonly type: 'list';
  readonly ordered: boolean;
  readonly items: readonly (readonly ManualBlock[])[];
}

/** Fenced code block, shown verbatim (no highlighting). */
export interface ManualCodeBlock {
  readonly type: 'code';
  readonly text: string;
}

/** Column alignment of a table. */
export type ManualAlign = 'left' | 'center' | 'right' | null;

/** Table; every row has as many cells as the header. */
export interface ManualTable {
  readonly type: 'table';
  readonly align: readonly ManualAlign[];
  readonly header: readonly (readonly ManualInline[])[];
  readonly rows: readonly (readonly (readonly ManualInline[])[])[];
}

/** Callout box. */
export interface ManualCallout {
  readonly type: 'callout';
  readonly kind: 'note' | 'tip' | 'warning';
  readonly blocks: readonly ManualBlock[];
}

/** Local image. */
export interface ManualImage {
  readonly type: 'image';
  /** Path relative to the manual folder served by the app (`images/<file>`). */
  readonly src: string;
  readonly alt: string;
  readonly caption?: string;
}

/** Block content. */
export type ManualBlock =
  | ManualHeading
  | ManualParagraph
  | ManualList
  | ManualCodeBlock
  | ManualTable
  | ManualCallout
  | ManualImage;

/** A section listed in the index (headings of levels 2 to 4). */
export interface ManualSectionMeta {
  readonly id: string;
  readonly title: string;
  readonly level: 2 | 3 | 4;
  readonly entries: readonly string[];
}

/** A chapter as listed in `index.json`. */
export interface ManualChapterMeta {
  readonly id: string;
  readonly title: string;
  readonly order: number;
  /** Id of the parent chapter (at most two levels). */
  readonly parent?: string;
  readonly entries: readonly string[];
  readonly sections: readonly ManualSectionMeta[];
}

/** `public/manual/index.json`: chapters sorted by `order` then `id`. */
export interface ManualIndex {
  readonly chapters: readonly ManualChapterMeta[];
}

/** `public/manual/<id>.json`. */
export interface ManualChapter {
  readonly id: string;
  readonly title: string;
  readonly entries: readonly string[];
  readonly blocks: readonly ManualBlock[];
}

/**
 * A record of the search corpus (`public/manual/search.json`): one per section and one per
 * chapter for the text before its first heading.
 *
 * The search shows a record only if the user can read its chapter and, for a section, the
 * section: that is decided from the chapters of `index.json`, with the visibility functions of the
 * manual page, not from `entries` (which is informative: the section's own plus the chapter's).
 */
export interface ManualSearchRecord {
  /** Id of the chapter. */
  readonly chapter: string;
  /** Id of the section (the heading slug); absent for the introduction of a chapter. */
  readonly section?: string;
  /** Title of the section; for an introduction, the title of the chapter. */
  readonly title: string;
  /** Title of the chapter. */
  readonly chapterTitle: string;
  /** Search entry ids the section explains, then the ones of its chapter, without repeats. */
  readonly entries: readonly string[];
  /** Plain text of the section (code blocks left out), at most 2,000 characters. */
  readonly text: string;
}

/** `public/manual/search.json`: records in reading order (chapters by `order` then `id`). */
export interface ManualSearchCorpus {
  readonly records: readonly ManualSearchRecord[];
}
