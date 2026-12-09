/**
 * Front matter of a chapter: a strict subset of YAML between two `---` lines.
 *
 * Accepted keys: `id`, `title`, `order`, `parent`, `entries`. Anything else is
 * an error. Values are single-line: `id`/`parent` kebab-case, `title` plain or
 * in single or double quotes (no escapes), `order` a non-negative integer, `entries` a flow list
 * `[a, b]` of search entry ids (kebab-case words, camelCase allowed) (`[]` for none).
 *
 * The entry ids are not checked against the search index here (it is Angular
 * code): the app specs do that.
 * @module
 */
import type { Diagnostics } from './diagnostics.ts';

/** Validated front matter. `parent` is absent for top-level chapters. */
export interface FrontMatter {
  readonly id: string;
  readonly title: string;
  readonly order: number;
  readonly parent?: string;
  readonly entries: readonly string[];
}

/** Result of {@link parseFrontMatter}. */
export interface FrontMatterResult {
  /** The metadata, or `undefined` when something was wrong (errors are reported). */
  readonly meta?: FrontMatter;
  /** 0-based index of the first body line; `undefined` if the block is not closed. */
  readonly bodyStart?: number;
}

/** Kebab-case identifier (chapter, section and search entry ids). */
export const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Shape of a search entry id: kebab-case words, which may be camelCase after the first letter
 * (`company-tab-eInvoicing`, `stats-dashboard-thisWeek`), as in `core/search/search-entries.ts`.
 */
export const ENTRY_ID = /^[a-z0-9][a-zA-Z0-9]*(?:-[a-zA-Z0-9]+)*$/;

const KEYS = ['id', 'title', 'order', 'parent', 'entries'] as const;
const KEY_LINE = /^([A-Za-z_][A-Za-z0-9_]*):(?:\s+(.*?))?\s*$/;

/**
 * Parses and validates the front matter at the start of a chapter file.
 *
 * @param file File name (for error messages).
 * @param lines The file lines.
 * @param diag Error collector.
 * @returns The metadata (when valid) and where the body starts.
 */
export function parseFrontMatter(
  file: string,
  lines: readonly string[],
  diag: Diagnostics,
): FrontMatterResult {
  if (lines[0] !== '---') {
    diag.report(file, 1, 'the file must start with a front matter block delimited by --- lines');
    return {};
  }
  const end = lines.indexOf('---', 1);
  if (end < 0) {
    diag.report(file, 1, 'the front matter block is not closed by a --- line');
    return {};
  }
  const values = new Map<string, { value: string; line: number }>();
  let valid = true;
  for (let i = 1; i < end; i++) {
    const text = lines[i] as string;
    if (text.trim() === '') continue;
    const match = KEY_LINE.exec(text);
    if (!match) {
      diag.report(file, i + 1, 'invalid front matter line, expected "key: value"');
      valid = false;
      continue;
    }
    const key = match[1] as string;
    if (!(KEYS as readonly string[]).includes(key)) {
      diag.report(file, i + 1, `unknown front matter key "${key}"`);
      valid = false;
    } else if (values.has(key)) {
      diag.report(file, i + 1, `duplicate front matter key "${key}"`);
      valid = false;
    } else {
      values.set(key, { value: match[2] ?? '', line: i + 1 });
    }
  }
  const fail = (line: number, message: string): undefined => {
    diag.report(file, line, message);
    valid = false;
    return undefined;
  };
  const required = (key: string): { value: string; line: number } | undefined => {
    const entry = values.get(key);
    if (entry === undefined || entry.value === '') {
      fail(entry?.line ?? 1, `missing or empty front matter key "${key}"`);
      return undefined;
    }
    return entry;
  };

  const id = required('id');
  if (id && !KEBAB.test(id.value)) fail(id.line, 'id must be kebab-case (a-z, 0-9, hyphens)');
  const title = required('title');
  const titleText = title ? unquote(title.value) : undefined;
  if (title && titleText === undefined) fail(title.line, 'unterminated quoted title');
  const order = required('order');
  if (order && !/^\d{1,9}$/.test(order.value)) {
    fail(order.line, 'order must be a non-negative integer');
  }
  const parent = values.get('parent');
  if (parent && !KEBAB.test(parent.value)) {
    fail(parent.line, 'parent must be a chapter id in kebab-case');
  }
  const entriesRaw = values.get('entries');
  let entries: string[] | undefined;
  if (!entriesRaw)
    fail(1, 'missing front matter key "entries" (use [] for chapters visible to everyone)');
  else entries = parseList(entriesRaw.value, entriesRaw.line, (line, msg) => fail(line, msg));

  if (!valid || !id || !order || titleText === undefined || !entries) {
    return { bodyStart: end + 1 };
  }
  const meta: FrontMatter = {
    id: id.value,
    title: titleText,
    order: Number(order.value),
    ...(parent ? { parent: parent.value } : {}),
    entries,
  };
  return { meta, bodyStart: end + 1 };
}

function unquote(value: string): string | undefined {
  const quote = value[0];
  if (quote !== '"' && quote !== "'") return value;
  return value.length >= 2 && value.endsWith(quote) ? value.slice(1, -1) : undefined;
}

/**
 * Parses a flow list of search entry ids ({@link ENTRY_ID}): `[a, b]`.
 *
 * @param value Raw value.
 * @param line Line number for errors.
 * @param fail Error callback.
 * @returns The ids, or `undefined` on error.
 */
export function parseList(
  value: string,
  line: number,
  fail: (line: number, message: string) => void,
): string[] | undefined {
  const match = /^\[(.*)\]$/.exec(value);
  if (!match) {
    fail(line, 'entries must be a list such as [a, b] or []');
    return undefined;
  }
  const inner = (match[1] as string).trim();
  if (inner === '') return [];
  const items = inner.split(',').map((item) => item.trim());
  const bad = items.find((item) => !ENTRY_ID.test(item));
  if (bad !== undefined) {
    fail(line, `invalid entry id "${bad}": entry ids are kebab-case words (camelCase allowed)`);
    return undefined;
  }
  return items;
}
