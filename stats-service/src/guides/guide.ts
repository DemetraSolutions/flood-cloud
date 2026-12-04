import type { Bilingual } from '../catalog/texts.ts';
import { GUIDE_ID_MAX_LENGTH, GUIDE_ID_PATTERN, GUIDE_TEXT_MAX_LENGTH } from './paths.ts';

/**
 * The guide of a statistic: what a table or chart of the backoffice shows, how it is computed and how to read it, in both languages.
 *
 * The text is written in the line markup of the information panels of the backoffice: lines separated by `\n` (empty lines are ignored); a line that starts with `- ` is a list item; a line entirely wrapped in
 * `**…**` is a section heading; any other line is a paragraph; `**bold**` may appear inside any line.
 */
export interface Guide {
  /** Unique identifier, see {@link GUIDE_ID_PATTERN}. */
  readonly id: string;
  /** The title of the guide. */
  readonly title: Bilingual;
  /** The text of the guide in the line markup described above, at most {@link GUIDE_TEXT_MAX_LENGTH} characters per language. */
  readonly text: Bilingual;
  /** The identifiers of the guides worth reading next (all of them exist). */
  readonly related: readonly string[];
  /** The text for a token that never reads data of the customers (`customerData: 'aggregate'`), when it differs from `text` (the lines that speak of the filter `customers` are different or absent). */
  readonly aggregate?: { readonly text: Bilingual };
}

/** A guide in one language, as the route answers it. */
export interface LocalizedGuide {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly related: readonly string[];
}

/** The language of the guides: Italian, or English for every other language of the token. */
export type GuideLang = 'it' | 'en';

/**
 * The language of the guides for a language of the token.
 *
 * @param lang The two-letter language of the token.
 * @returns `it` for Italian, `en` for anything else.
 */
export function guideLang(lang: string): GuideLang {
  return lang === 'it' ? 'it' : 'en';
}

/** A change to one line of a text: the line as it is written (`from`) becomes `to`, or disappears when `to` is `null`. */
export interface LineEdit {
  readonly from: Bilingual;
  readonly to: Bilingual | null;
}

/**
 * The text of a guide with some of its lines changed or removed, in both languages: the way a guide gets its text for a token that never reads data of the customers, so the two texts cannot drift.
 *
 * @param text The text to change.
 * @param edits The lines to change, each of which must be in the text (once) in both languages.
 * @returns The new text.
 * @throws {Error} When a line to change is not in the text.
 */
export function editedLines(text: Bilingual, edits: readonly LineEdit[]): Bilingual {
  const edit = (lang: GuideLang): string => {
    const lines = text[lang].split('\n');
    for (const change of edits) {
      const position = lines.indexOf(change.from[lang]);
      if (position < 0) {
        throw new Error(`guide line not found: ${change.from[lang].slice(0, 40)}`);
      }
      if (change.to === null) {
        lines.splice(position, 1);
      } else {
        lines[position] = change.to[lang];
      }
    }
    return lines.join('\n');
  };
  return { it: edit('it'), en: edit('en') };
}

/**
 * Writes a text of a guide from its lines (the lines are joined with `\n`).
 *
 * @param lines The lines of the text.
 * @returns The text.
 */
export function markup(...lines: readonly string[]): string {
  return lines.join('\n');
}

/**
 * Whether a text is well formed in the line markup: every line has an even number of `**` marks (bold is always closed), a list item has content after its dash and a heading has content between its marks.
 *
 * @param text The text of a guide in one language.
 * @returns The problems found, empty when the text is well formed.
 */
export function markupIssues(text: string): string[] {
  const issues: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') {
      continue;
    }
    if ((line.split('**').length - 1) % 2 !== 0) {
      issues.push(`unbalanced bold: ${line.slice(0, 40)}`);
    } else if (line === '-' || line === '****') {
      issues.push(`empty line: ${line}`);
    }
  }
  return issues;
}

/**
 * Checks a list of guides: unique identifiers of the right form, both languages filled and within the length limit, well formed markup, every related guide exists and none relates to itself.
 *
 * @param guides The guides.
 * @returns The problems found, each naming the guide, empty when the list is valid.
 */
export function guideIssues(guides: readonly Guide[]): string[] {
  const issues: string[] = [];
  const ids = new Set(guides.map((guide) => guide.id));
  const seen = new Set<string>();
  for (const guide of guides) {
    if (seen.has(guide.id)) {
      issues.push(`${guide.id}: duplicate id`);
    }
    seen.add(guide.id);
    if (guide.id.length > GUIDE_ID_MAX_LENGTH || !GUIDE_ID_PATTERN.test(guide.id)) {
      issues.push(`${guide.id}: invalid id`);
    }
    for (const lang of ['it', 'en'] as const) {
      if (guide.title[lang].trim() === '' || guide.text[lang].trim() === '') {
        issues.push(`${guide.id}: empty ${lang}`);
      }
      if (guide.text[lang].length > GUIDE_TEXT_MAX_LENGTH) {
        issues.push(`${guide.id}: ${lang} text too long`);
      }
      issues.push(...markupIssues(guide.text[lang]).map((issue) => `${guide.id}: ${lang} ${issue}`));
    }
    for (const id of guide.related) {
      if (!ids.has(id)) {
        issues.push(`${guide.id}: unknown related ${id}`);
      } else if (id === guide.id) {
        issues.push(`${guide.id}: relates to itself`);
      }
    }
  }
  return issues;
}

/**
 * Returns the guides when they are valid and fails otherwise, so a registry with a mistake cannot even load.
 *
 * @param guides The guides.
 * @returns The same guides, frozen.
 * @throws {Error} Listing every problem of {@link guideIssues}.
 */
export function checkedGuides(guides: readonly Guide[]): readonly Guide[] {
  const issues = guideIssues(guides);
  if (issues.length > 0) {
    throw new Error(`invalid guides: ${issues.join('; ')}`);
  }
  return Object.freeze([...guides]);
}

/**
 * The guide as a token that never reads data of the customers sees it: its `aggregate` text when it has one.
 *
 * @param guide The guide.
 * @returns The guide with the text for that token (the same guide when it has none).
 */
export function aggregateGuide(guide: Guide): Guide {
  return guide.aggregate === undefined ? guide : { id: guide.id, title: guide.title, text: guide.aggregate.text, related: guide.related };
}

/**
 * The guides in one language.
 *
 * @param guides The guides.
 * @param lang The language of the token (`it` gives Italian, any other gives English).
 * @returns Every guide with its title and text in that language.
 */
export function localizedGuides(guides: readonly Guide[], lang: string): LocalizedGuide[] {
  const language = guideLang(lang);
  return guides.map((guide) => ({ id: guide.id, title: guide.title[language], text: guide.text[language], related: guide.related }));
}
