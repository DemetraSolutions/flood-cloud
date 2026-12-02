import { reportOf } from '../stats-spec';
import { CUSTOMERS_TABS, CUSTOMERS_VIEWS, customersTabOf } from './customers-views';

const texts = { t: (key: string) => key, code: (_: string, value: string) => value };

describe('customersTabOf', () => {
  it('reads a tab of the URL and defaults to the customers', () => {
    expect(customersTabOf('places')).toBe('places');
    expect(customersTabOf('weird')).toBe('customers');
    expect(customersTabOf(undefined)).toBe('customers');
  });
});

describe('CUSTOMERS_VIEWS', () => {
  it('has a view per tab, each one a request of at most 10 queries of at most 2 dimensions', () => {
    expect(Object.keys(CUSTOMERS_VIEWS)).toEqual([...CUSTOMERS_TABS]);
    for (const view of Object.values(CUSTOMERS_VIEWS)) {
      expect(view.queries.length).toBeLessThanOrEqual(10);
      const ids = view.queries.map((query) => query.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(view.queries.every((query) => (query.dimensions?.length ?? 0) <= 2)).toBe(true);
      const sections = reportOf(view, texts).sections;
      expect(sections.every((section) => ids.includes(section.query))).toBe(true);
    }
  });

  it('counts the distinct customers on their own, never across the rows', () => {
    for (const view of Object.values(CUSTOMERS_VIEWS)) {
      for (const query of view.queries) {
        expect(
          query.measures.includes('customersCount') && (query.dimensions?.length ?? 0) > 0,
        ).toBe(false);
      }
    }
  });
});
