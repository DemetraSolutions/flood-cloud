import { readdirSync, readFileSync } from 'node:fs';
import { SEARCH_ENTRIES } from '../../core/search/search-entries';
import { SYNONYM_GROUPS } from '../../core/search/synonyms';
import { RELEASES } from '../releases/releases.data';

/**
 * Topics that the user help never mentions, in any form: the manual sources, the quick helps
 * (`HELP.*`), the words of the search, the consent page of the apps (MCP) and the release notes. The UM mode is reserved and stays undocumented
 * (decision of the user of 2026-12-04); add here any other topic of the same kind. The estimates of the
 * sales belong to that mode, so the word is forbidden everywhere except where the estimates of the
 * Documents section (a document type open to every user, decision of the user of 2026-12-04) are
 * described: their manual chapters and their search entries ({@link DOCUMENTS_ONLY}).
 */
/** The word of the estimates, reserved to the UM mode outside the Documents section. */
const ESTIMATE = /preventiv/i;

/** Where the estimates of the Documents section may be named: chapter files and search entry ids. */
const DOCUMENTS_ONLY = { chapter: /^documenti(?:-.+)?\.md$/, entry: /^documents-/ };

const FORBIDDEN: readonly RegExp[] = [
  /\bUM\b/,
  /modalit[àa] (?:avanzata|UM)/i,
  ESTIMATE,
  /\bnon fiscal[ei]\b/i,
  /sette clic|7 clic/i,
];

const MANUAL_DIR = `${process.cwd()}/manual`;

function texts(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  return value !== null && typeof value === 'object' ? Object.values(value).flatMap(texts) : [];
}

function offending(where: string, text: string, documents = false): string[] {
  return FORBIDDEN.filter((pattern) => !(documents && pattern === ESTIMATE) && pattern.test(text)).map((pattern) => `${where}: ${pattern}`);
}

describe('topics the user help never mentions', () => {
  it('are nowhere in the manual', () => {
    expect(
      readdirSync(MANUAL_DIR, { withFileTypes: true, recursive: true }).length,
    ).toBeGreaterThan(1);
    const found = readdirSync(MANUAL_DIR, { withFileTypes: true, recursive: true })
      .filter((file) => file.isFile() && file.name.endsWith('.md'))
      .flatMap((file) =>
        offending(
          file.name,
          readFileSync(`${file.parentPath}/${file.name}`, 'utf8'),
          DOCUMENTS_ONLY.chapter.test(file.name),
        ),
      );
    expect(found).toEqual([]);
  });

  it('are nowhere in the quick helps and in the consent page of the apps', () => {
    const dictionary = JSON.parse(
      readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8'),
    ) as Record<string, unknown>;
    for (const key of ['HELP', 'OAUTH_CONSENT']) {
      expect(texts(dictionary[key]).length).toBeGreaterThan(0);
      expect(texts(dictionary[key]).flatMap((text) => offending(key, text))).toEqual([]);
    }
  });

  it('are nowhere in the release notes', () => {
    expect(texts(RELEASES).flatMap((text) => offending('releases', text))).toEqual([]);
  });

  it('are nowhere in the words of the search', () => {
    const found = [
      ...SEARCH_ENTRIES.flatMap((entry) =>
        [...entry.keywords, ...(entry.primaryFor ?? [])].flatMap((word) =>
          offending(entry.id, word, DOCUMENTS_ONLY.entry.test(entry.id)),
        ),
      ),
      ...SYNONYM_GROUPS.flat().flatMap((word) => offending('synonyms', word)),
    ];
    expect(found).toEqual([]);
  });

  it('are recognised by the check', () => {
    expect(offending('x', 'attiva la modalità UM')).not.toEqual([]);
    expect(offending('x', 'un preventivo')).not.toEqual([]);
    expect(offending('x', 'un preventivo', true)).toEqual([]);
    expect(offending('x', 'un preventivo in modalità UM', true)).not.toEqual([]);
    expect(DOCUMENTS_ONLY.chapter.test('documenti-fatture-passive.md')).toBe(true);
    expect(DOCUMENTS_ONLY.chapter.test('vendite.md')).toBe(false);
    expect(offending('x', 'vendite non fiscali')).not.toEqual([]);
    expect(offending('x', 'cinque clic')).toEqual([]);
    expect(offending('x', 'valori non fiscalmente raggiungibili')).toEqual([]);
  });
});
