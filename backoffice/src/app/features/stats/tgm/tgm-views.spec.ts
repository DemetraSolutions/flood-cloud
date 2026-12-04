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
  it('puts the two rankings of the products side by side and every other block on a row', () => {
    const spans = Object.values(TGM_VIEWS).flatMap((view) =>
      view.sections.map((section) => [section.id, section.span ?? 'full']),
    );
    expect(spans).toEqual([
      ['types', 'full'],
      ['tree', 'full'],
      ['topQuantity', 'half'],
      ['topRevenue', 'half'],
      ['products', 'full'],
      ['balance', 'full'],
    ]);
  });

  it('names the guide of every block, one per block', () => {
    const expected: Record<string, Record<string, string>> = {
      categories: { types: 'tgm.types', tree: 'tgm.categories' },
      products: {
        topQuantity: 'tgm.topQuantity',
        topRevenue: 'tgm.topRevenue',
        products: 'tgm.products',
      },
      wins: { balance: 'tgm.balance' },
      trend: {},
    };
    for (const [tab, view] of Object.entries(TGM_VIEWS)) {
      expect(
        Object.fromEntries(view.sections.map((section) => [section.id, section.guide])),
      ).toEqual(expected[tab]);
    }
  });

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

  it('asks the server for the balance of the games and for the trend by grain, and reads plain queries for the other tabs', () => {
    expect(TGM_VIEWS.wins.server).toEqual({ view: 'gamesBalance' });
    expect(TGM_VIEWS.trend.server).toEqual({ view: 'tgmTrend', grain: true });
    expect(TGM_VIEWS.categories.server).toBeUndefined();
    expect(TGM_VIEWS.products.server).toBeUndefined();
  });

  it('reads only the lines of the tobaccos, games and monopoly', () => {
    expect(TGM_FILTERS).toEqual({ tgm: true });
  });
});
