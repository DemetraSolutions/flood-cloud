import { reportOf } from '../stats-spec';
import { PAYMENTS_TABS, PAYMENTS_VIEWS, paymentsTabOf } from './payments-views';

const texts = { t: (key: string) => key, code: (_: string, value: string) => value };

describe('paymentsTabOf', () => {
  it('reads a tab of the URL and defaults to the methods', () => {
    expect(paymentsTabOf('terminals')).toBe('terminals');
    expect(paymentsTabOf('weird')).toBe('methods');
    expect(paymentsTabOf(undefined)).toBe('methods');
  });
});

describe('PAYMENTS_VIEWS', () => {
  it('has a view per tab, each one a request of at most 10 queries of at most 2 dimensions', () => {
    expect(Object.keys(PAYMENTS_VIEWS)).toEqual([...PAYMENTS_TABS]);
    for (const view of Object.values(PAYMENTS_VIEWS)) {
      expect(view.queries.length).toBeLessThanOrEqual(10);
      const ids = view.queries.map((query) => query.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(view.queries.every((query) => (query.dimensions?.length ?? 0) <= 2)).toBe(true);
      const sections = reportOf(view, texts).sections;
      expect(sections.every((section) => ids.includes(section.query))).toBe(true);
    }
  });

  it('never counts the documents (invoiceCount) across the payment methods', () => {
    for (const query of PAYMENTS_VIEWS.invoices.queries) {
      expect(
        query.measures.includes('invoiceCount') &&
          query.dimensions?.includes('invoicePaymentMethod'),
      ).toBeFalsy();
    }
  });
});
