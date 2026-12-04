import { readdirSync, readFileSync } from 'node:fs';
import { SEARCH_ENTRIES } from '../../core/search/search-entries';
import { SYNONYM_GROUPS } from '../../core/search/synonyms';

/**
 * Topics that the user help never mentions, in any form: the manual sources, the quick helps
 * (`HELP.*`) and the words of the search. The UM mode is reserved and stays undocumented
 * (decision of the user of 2026-12-04); add here any other topic of the same kind.
 */
const FORBIDDEN: readonly RegExp[] = [
  /\bUM\b/,
  /modalit[àa] (?:avanzata|UM)/i,
  /preventiv/i,
  /non fiscal/i,
  /sette clic|7 clic/i,
];

const MANUAL_DIR = `${process.cwd()}/manual`;

function texts(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  return value !== null && typeof value === 'object' ? Object.values(value).flatMap(texts) : [];
}

function offending(where: string, text: string): string[] {
  return FORBIDDEN.filter((pattern) => pattern.test(text)).map((pattern) => `${where}: ${pattern}`);
}

describe('topics the user help never mentions', () => {
  it('are nowhere in the manual', () => {
    expect(
      readdirSync(MANUAL_DIR, { withFileTypes: true, recursive: true }).length,
    ).toBeGreaterThan(1);
    const found = readdirSync(MANUAL_DIR, { withFileTypes: true, recursive: true })
      .filter((file) => file.isFile() && file.name.endsWith('.md'))
      .flatMap((file) =>
        offending(file.name, readFileSync(`${file.parentPath}/${file.name}`, 'utf8')),
      );
    expect(found).toEqual([]);
  });

  it('are nowhere in the quick helps', () => {
    const dictionary = JSON.parse(
      readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8'),
    ) as Record<string, unknown>;
    expect(texts(dictionary['HELP']).flatMap((text) => offending('HELP', text))).toEqual([]);
  });

  it('are nowhere in the words of the search', () => {
    const words = [
      ...SEARCH_ENTRIES.flatMap((entry) => [...entry.keywords, ...(entry.primaryFor ?? [])]),
      ...SYNONYM_GROUPS.flat(),
    ];
    expect(words.flatMap((word) => offending('search', word))).toEqual([]);
  });

  it('are recognised by the check', () => {
    expect(offending('x', 'attiva la modalità UM')).not.toEqual([]);
    expect(offending('x', 'un preventivo')).not.toEqual([]);
    expect(offending('x', 'vendite non fiscali')).not.toEqual([]);
    expect(offending('x', 'cinque clic')).toEqual([]);
  });
});
