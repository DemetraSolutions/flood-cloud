import { readFileSync } from 'node:fs';
import type { ManualIndex } from '../../features/manual/manual.types';
import { flattenDictionary } from '../i18n/dictionary';
import { SEARCH_ENTRIES } from '../search/search-entries';
import { manualTargetProblem } from './manual-target';
import { helpKeyPrefix, HELPS_WITHOUT_ENTRY, QUICK_HELP, quickHelp, REQUIRES_QUICK_HELP } from './quick-help';

const dictionary = flattenDictionary(
  JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')),
);
const manualIndex = JSON.parse(
  readFileSync(`${process.cwd()}/public/manual/index.json`, 'utf8'),
) as ManualIndex;
const entryIds = new Set(SEARCH_ENTRIES.map((entry) => entry.id));

describe('helpKeyPrefix', () => {
  it('turns an entry id into the upper snake case prefix of its texts', () => {
    expect(helpKeyPrefix('trash')).toBe('HELP.TRASH');
    expect(helpKeyPrefix('points-collections')).toBe('HELP.POINTS_COLLECTIONS');
    expect(helpKeyPrefix('company-tab-eInvoicing')).toBe('HELP.COMPANY_TAB_E_INVOICING');
    expect(helpKeyPrefix('company-tab-mealVoucherIssuers')).toBe(
      'HELP.COMPANY_TAB_MEAL_VOUCHER_ISSUERS',
    );
  });
});

describe('quickHelp', () => {
  it('builds the conventional keys, with the manual target only when given', () => {
    expect(quickHelp('trash', 2)).toEqual({
      titleKey: 'HELP.TRASH.TITLE',
      bodyKeys: ['HELP.TRASH.P1', 'HELP.TRASH.P2'],
    });
    expect(quickHelp('trash', 1, { chapter: 'c', section: 's' }).manual).toEqual({
      chapter: 'c',
      section: 's',
    });
  });
});

describe('quick help (golden rule)', () => {
  it('has a help for every function that requires one', () => {
    expect([...REQUIRES_QUICK_HELP].filter((id) => QUICK_HELP[id] === undefined)).toEqual([]);
  });

  it('only has helps bound to real search entries', () => {
    expect(
      Object.keys(QUICK_HELP).filter((id) => !entryIds.has(id) && !HELPS_WITHOUT_ENTRY.has(id)),
    ).toEqual([]);
    expect([...REQUIRES_QUICK_HELP].filter((id) => !entryIds.has(id))).toEqual([]);
  });

  it('has the texts of every help in the dictionary, none of them empty', () => {
    const missing = Object.values(QUICK_HELP)
      .flatMap((help) => [help.titleKey, ...help.bodyKeys])
      .filter((key) => (dictionary.get(key) ?? '') === '');
    expect(missing).toEqual([]);
  });

  it('has no text in the dictionary that no help uses', () => {
    const used = new Set(
      Object.values(QUICK_HELP).flatMap((help) => [help.titleKey, ...help.bodyKeys]),
    );
    const orphans = [...dictionary.keys()].filter(
      (key) =>
        key.startsWith('HELP.') &&
        !key.startsWith('HELP.TRIGGER') &&
        !key.startsWith('HELP.MANUAL_LINK') &&
        !used.has(key),
    );
    expect(orphans).toEqual([]);
  });

  it('keeps the paragraphs short (at most four, each under 600 characters)', () => {
    for (const help of Object.values(QUICK_HELP)) {
      expect(help.bodyKeys.length).toBeLessThanOrEqual(4);
      for (const key of help.bodyKeys) {
        expect(dictionary.get(key)!.length).toBeLessThan(600);
      }
    }
  });

  it('links only to chapters and sections of the manual that the user who sees the "?" can read', () => {
    const problems = Object.entries(QUICK_HELP).flatMap(([id, help]) => {
      const problem =
        help.manual === undefined ? undefined : manualTargetProblem(id, help.manual, manualIndex);
      return problem === undefined ? [] : [problem];
    });
    expect(problems).toEqual([]);
  });
});
