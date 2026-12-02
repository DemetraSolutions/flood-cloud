import { reportOf } from '../stats-spec';
import { TGM_FILTERS, TGM_TABS, TGM_VIEWS, tgmTabOf } from './tgm-views';

const texts = { t: (key: string) => key, code: (_: string, value: string) => value };

describe('tgmTabOf', () => {
  it('reads a tab of the URL and defaults to the categories', () => {
    expect(tgmTabOf('wins')).toBe('wins');
    expect(tgmTabOf('weird')).toBe('categories');
    expect(tgmTabOf(undefined)).toBe('categories');
  });
});

describe('TGM_VIEWS', () => {
  it('has a view per tab, each one a request of at most 10 queries of at most 2 dimensions', () => {
    expect(Object.keys(TGM_VIEWS)).toEqual([...TGM_TABS]);
    for (const view of Object.values(TGM_VIEWS)) {
      expect(view.queries.length).toBeLessThanOrEqual(10);
      const ids = view.queries.map((query) => query.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(view.queries.every((query) => (query.dimensions?.length ?? 0) <= 2)).toBe(true);
      const sections = reportOf(view, texts).sections;
      expect(sections.every((section) => ids.includes(section.query))).toBe(true);
    }
  });

  it('reads only the lines of the tobaccos, games and monopoly', () => {
    expect(TGM_FILTERS).toEqual({ tgm: true });
  });
});
