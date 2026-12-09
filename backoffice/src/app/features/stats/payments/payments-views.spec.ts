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
  it('names the guide of every block, one per block', () => {
    const expected: Record<string, Record<string, string>> = {
      methods: {
        methodType: 'payments.methodType',
        methods: 'payments.methods',
        channels: 'payments.channels',
        placeChannel: 'payments.placeChannel',
        specific: 'payments.specific',
        placeSpecific: 'payments.placeSpecific',
        methodTime: 'payments.methodShare',
        typeTime: 'payments.channelShare',
      },
      invoices: {
        methods: 'payments.invoiceMethods',
        types: 'payments.invoiceTypes',
        placeType: 'payments.placeInvoiceType',
        placeMethod: 'payments.placeInvoiceMethod',
        typeMethod: 'payments.typeInvoiceMethod',
      },
      terminals: {
        terminals: 'payments.terminals',
        placeTerminal: 'payments.placeTerminal',
      },
      unpaid: {
        unpaidTime: 'payments.unpaid',
        unpaidPlace: 'payments.unpaid',
        unpaidOperator: 'payments.unpaid',
        anomaliesTime: 'payments.anomalies',
        anomaliesPlace: 'payments.anomalies',
        anomaliesOperator: 'payments.anomalies',
      },
      documents: {
        documentsTime: 'payments.creditNotesDeferred',
        documentsPlace: 'payments.creditNotesDeferred',
      },
    };
    for (const [tab, view] of Object.entries(PAYMENTS_VIEWS)) {
      expect(
        Object.fromEntries(view.sections.map((section) => [section.id, section.guide])),
      ).toEqual(expected[tab]);
    }
  });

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

  it('reads the methods from the view of the mixes at the granularity of the page, with the answers of its queries', () => {
    expect(PAYMENTS_VIEWS.methods.server).toEqual({
      view: 'shareSeries',
      params: { mix: 'payments' },
      grain: true,
      tables: true,
    });
    expect(PAYMENTS_VIEWS.invoices.server).toBeUndefined();
    expect(PAYMENTS_VIEWS.terminals.server).toBeUndefined();
    // The mix blocks draw the result of the view: they have no query to read.
    const mixes = PAYMENTS_VIEWS.methods.sections.filter(
      (section) => section.kind === 'shareSeries',
    );
    expect(mixes.map((section) => section.dimension)).toEqual(['paymentChannel', 'paymentType']);
    expect(mixes.every((section) => !('query' in section))).toBe(true);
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
