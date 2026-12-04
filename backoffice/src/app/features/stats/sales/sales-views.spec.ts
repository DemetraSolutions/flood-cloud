import { reportOf } from '../stats-spec';
import { SALES_TABS, SALES_VIEWS, salesTabOf } from './sales-views';

const texts = { t: (key: string) => key, code: (_: string, value: string) => value };

describe('salesTabOf', () => {
  it('reads a tab of the URL and defaults to the stores', () => {
    expect(salesTabOf('discounts')).toBe('discounts');
    expect(salesTabOf('weird')).toBe('places');
    expect(salesTabOf(undefined)).toBe('places');
  });
});

describe('SALES_VIEWS', () => {
  it('names the guide of every block, one per block', () => {
    const expected: Record<string, Record<string, string>> = {
      places: {
        places: 'sales.places',
      },
      daily: {
        daily: 'sales.daily',
        calendar: 'sales.calendar',
      },
      types: {
        types: 'sales.types',
        excluded: 'sales.excluded',
        placeType: 'sales.placeType',
      },
      payments: {
        methods: 'payments.methods',
        channels: 'payments.channels',
        placeChannel: 'payments.placeChannel',
      },
      discounts: {
        figures: 'sales.discountFigures',
        forms: 'sales.discountForms',
        byPlace: 'sales.discountsByPlace',
        byOperator: 'sales.discountsByOperator',
      },
    };
    for (const [tab, view] of Object.entries(SALES_VIEWS)) {
      expect(
        Object.fromEntries(view.sections.map((section) => [section.id, section.guide])),
      ).toEqual(expected[tab]);
    }
  });

  it('has a view per tab, each one a single request of at most 10 queries', () => {
    expect(Object.keys(SALES_VIEWS)).toEqual([...SALES_TABS]);
    for (const view of Object.values(SALES_VIEWS)) {
      expect(view.queries.length).toBeLessThanOrEqual(10);
      const ids = view.queries.map((query) => query.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('joins the credit notes by store to the table of the stores', () => {
    const [table] = SALES_VIEWS.places.sections;
    expect(table.kind === 'table' && table.join).toMatchObject({
      query: 'creditNotes',
      dimension: 'place',
    });
    const report = reportOf(SALES_VIEWS.places, texts);
    expect(report.sections.map((section) => section.query)).toEqual(['places', 'creditNotes']);
  });

  it('keeps what is not in the sold apart: documents and sales in their own queries', () => {
    const levels = SALES_VIEWS.types.queries.filter((query) => query.id.startsWith('excluded'));
    expect(levels.map((query) => query.id)).toEqual(['excludedSales', 'excludedDocuments']);
    expect(levels.every((query) => query.dimensions === undefined)).toBe(true);
    const report = reportOf(SALES_VIEWS.types, texts);
    expect(report.sections.map((section) => section.query)).toEqual([
      'types',
      'excludedDocuments',
      'excludedSales',
      'placeType',
    ]);
  });

  it('shows the three forms of discount with their total, and the figures', () => {
    const [figures, forms] = SALES_VIEWS.discounts.sections;
    expect(figures.kind === 'kpi' && figures.measures).toContain('surchargeCount');
    expect(forms.kind === 'summary' && forms.rows.map((row) => row.amount)).toEqual([
      'receiptDiscount',
      'lineDiscount',
      'discountLines',
      'discount',
    ]);
  });
});
