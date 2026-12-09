import { reportOf } from '../stats-spec';
import { SALES_TABS, SALES_VIEWS, salesTabOf, SEASONALITY_TAB } from './sales-views';

const texts = { t: (key: string) => key, code: (_: string, value: string) => value };

describe('salesTabOf', () => {
  it('reads a tab of the URL and defaults to the stores', () => {
    expect(salesTabOf('discounts')).toBe('discounts');
    expect(salesTabOf('seasonality')).toBe('seasonality');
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
      rooms: {
        rooms: 'sales.rooms',
        slots: 'sales.coversBySlot',
        roomSlot: 'sales.roomSlot',
      },
    };
    for (const [tab, view] of Object.entries(SALES_VIEWS)) {
      expect(
        Object.fromEntries(view.sections.map((section) => [section.id, section.guide])),
      ).toEqual(expected[tab]);
    }
  });

  it('has a view per tab, each one a single request of at most 10 queries', () => {
    // The seasonality has a card of its own and a request of its own: it is no view of the page.
    expect(Object.keys(SALES_VIEWS)).toEqual(SALES_TABS.filter((tab) => tab !== SEASONALITY_TAB));
    for (const view of Object.values(SALES_VIEWS)) {
      expect(view.queries.length).toBeLessThanOrEqual(10);
      const ids = view.queries.map((query) => query.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('reads the stores and the days from a view of the server, the days only by day', () => {
    expect(SALES_VIEWS.places.server).toEqual({ view: 'placesProfile', tables: true });
    expect(SALES_VIEWS.daily.server).toEqual({ view: 'salesByDay', tables: true, dailyOnly: true });
    // The types keep their queries: the view of the mix only answers the series, not the tables of the page.
    expect(SALES_VIEWS.types.server).toBeUndefined();
    expect(
      Object.entries(SALES_VIEWS)
        .filter(([, view]) => view.server !== undefined)
        .map(([tab]) => tab),
    ).toEqual(['places', 'daily']);
    // The calendar block draws the result of the view: it has no query of its own.
    const calendar = SALES_VIEWS.daily.sections.find((section) => section.kind === 'dayCalendar')!;
    expect('query' in calendar).toBe(false);
  });

  it('asks the sold and the covers of the rooms with plain queries and no view', () => {
    expect(SALES_VIEWS.rooms.server).toBeUndefined();
    expect(SALES_VIEWS.rooms.queries.map((query) => query.dimensions)).toEqual([
      ['room'],
      ['timeSlot'],
      ['room', 'timeSlot'],
    ]);
    expect(SALES_VIEWS.rooms.queries[0]!.measures).toEqual([
      'salesCount',
      'averageTicket',
      'revenue',
      'covers',
      'revenueWithCovers',
      'averagePerCover',
    ]);
  });

  it('keeps the document types as plain queries: their mix over time has a card of its own', () => {
    expect(SALES_VIEWS.types.sections.some((section) => section.kind === 'shareSeries')).toBe(
      false,
    );
    expect(SALES_VIEWS.types.queries.map((query) => query.id)).not.toContain('typeTime');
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
