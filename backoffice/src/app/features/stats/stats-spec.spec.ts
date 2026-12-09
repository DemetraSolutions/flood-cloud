import { StatsDimension, StatsRow } from './stats.types';
import {
  exportSourceOf,
  isDerivedKey,
  isDimensionKey,
  isFieldKey,
  isShareKey,
  reportOf,
  sectionExportSourceOf,
  UNNAMED_TEXTS,
  ReportTexts,
  StatsViewSpec,
} from './stats-spec';

const texts: ReportTexts = {
  t: (key) => `T(${key})`,
  code: (dimension, value) => `${dimension}:${value}`,
};

const VIEW: StatsViewSpec = {
  title: 'TITLE',
  queries: [
    { id: 'places', measures: ['revenue', 'creditNotesAmount'], dimensions: ['place'] },
    { id: 'notes', measures: ['creditNotesAmount'], dimensions: ['place'] },
    { id: 'types', measures: ['revenue'], dimensions: ['documentType'] },
    { id: 'sold', measures: ['refundAmount'] },
    { id: 'kpi', measures: ['revenue', 'salesCount'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'places',
      title: 'PLACES',
      query: 'places',
      columns: ['place', 'revenue', 'creditNotesAmount'],
      chart: { kind: 'bar-horizontal', measure: 'revenue' },
      join: {
        query: 'notes',
        dimension: 'place',
        measures: ['creditNotesAmount'],
        title: 'NOTES',
      },
    },
    {
      kind: 'table',
      id: 'types',
      title: 'TYPES',
      query: 'types',
      columns: ['documentType', 'revenue'],
    },
    {
      kind: 'summary',
      id: 'summary',
      title: 'SUMMARY',
      counts: false,
      rows: [{ label: 'ROW', query: 'sold', amount: 'refundAmount' }],
      export: [{ query: 'sold', title: 'SOLD', measures: ['refundAmount'] }],
    },
    { kind: 'kpi', id: 'kpi', title: 'KPI', query: 'kpi', measures: ['revenue', 'salesCount'] },
    {
      kind: 'pivot',
      id: 'pivot',
      title: 'PIVOT',
      query: 'pivot',
      rows: 'paymentChannel',
      columns: 'documentType',
      measure: 'paymentAmount',
      rowValues: ['cash'],
      columnValues: ['receipt'],
    },
    {
      kind: 'heatmap',
      id: 'heat',
      title: 'HEAT',
      query: 'heat',
      measures: ['revenue', 'salesCount'],
    },
  ],
};

describe('isDimensionKey', () => {
  it('tells dimensions from measures', () => {
    expect(isDimensionKey('place')).toBe(true);
    expect(isDimensionKey('revenue')).toBe(false);
  });
});

describe('the kinds of column', () => {
  it('tells the fields and the computed columns from the dimensions and the measures', () => {
    expect(isFieldKey('productCode')).toBe(true);
    expect(isFieldKey('product')).toBe(false);
    expect(isShareKey('revenueShare')).toBe(true);
    expect(isShareKey('revenue')).toBe(false);
    expect(isDerivedKey('averagePrice')).toBe(true);
    expect(isDerivedKey('quantity')).toBe(false);
  });
});

describe('reportOf, products, categories and operators', () => {
  const view: StatsViewSpec = {
    title: 'T',
    queries: [
      { id: 'p', measures: ['quantity', 'lineRevenue'], dimensions: ['product'] },
      { id: 'c', measures: ['quantity', 'lineRevenue'], dimensions: ['category'] },
    ],
    sections: [
      {
        kind: 'table',
        id: 'p',
        title: 'P',
        query: 'p',
        columns: ['productCode', 'product', 'quantity', 'averagePrice', 'lineRevenue'],
      },
      { kind: 'categoryTree', id: 'c', title: 'C', query: 'c' },
    ],
  };

  it('names what could not be spread on products in the column of the product, so no raw code shows', () => {
    const [products] = reportOf(view, texts).sections;
    expect(products.columns[1].values).toEqual({
      'code:000-unallocated': 'T(STATS.PRODUCT.UNALLOCATED)',
    });
  });

  it('writes the code as a field and the average as a ratio of the measures of the query', () => {
    const [products] = reportOf(view, texts).sections;
    expect(products.columns.map((column) => column.key)).toEqual([
      'productCode',
      'product',
      'quantity',
      'averagePrice',
      'lineRevenue',
    ]);
    expect(products.columns[0]).toEqual({
      key: 'productCode',
      label: 'T(STATS.COLUMN.productCode)',
    });
    expect(products.columns[3]).toEqual({
      key: 'averagePrice',
      label: 'T(STATS.COLUMN.averagePrice)',
      ratio: { numerator: 'lineRevenue', denominator: 'quantity' },
    });
  });

  it('writes a percentage ratio, and the margin amounts as measures with the options of the cost', () => {
    const [section] = reportOf(
      {
        title: 'T',
        queries: [{ id: 'q', measures: ['lineNet'], dimensions: ['product'] }],
        sections: [
          {
            kind: 'table',
            id: 'q',
            title: 'Q',
            query: 'q',
            columns: [
              'commissionRate',
              'marginAverage',
              'marginAveragePct',
              'marginSimple',
              'marginSimplePct',
              'lineNet',
            ],
          },
        ],
      },
      texts,
    ).sections;
    const [commission, average, averagePct, simple, simplePct, net] = section.columns;
    expect(commission).toMatchObject({
      ratio: { numerator: 'commission', denominator: 'lineNet' },
      percent: true,
    });
    expect(averagePct).toMatchObject({
      ratio: { numerator: 'marginAverage', denominator: 'lineNetWithAverageCost' },
      percent: true,
    });
    expect(average).toMatchObject({
      key: 'marginAverage',
      emptyWhen: 'lineNetWithAverageCost',
      partialWhen: { base: 'lineNetWithAverageCost', whole: 'lineNet' },
    });
    expect(simple).toMatchObject({
      key: 'marginSimple',
      emptyWhen: 'lineNetWithSimpleCost',
      partialWhen: { base: 'lineNetWithSimpleCost', whole: 'lineNet' },
    });
    expect(simplePct).toHaveProperty('ratio');
    expect(net).toEqual({ key: 'lineNet', label: 'T(STATS.COLUMN.lineNet)' });
  });

  it('never puts the options of a measure on a ratio column', () => {
    const keys = [
      'averagePrice',
      'averageTip',
      'commissionRate',
      'marginAveragePct',
      'marginSimplePct',
    ] as const;
    const [section] = reportOf(
      {
        title: 'T',
        queries: [{ id: 'q', measures: ['lineNet'], dimensions: ['product'] }],
        sections: [{ kind: 'table', id: 'q', title: 'Q', query: 'q', columns: [...keys] }],
      },
      texts,
    ).sections;
    expect(section.columns).toHaveLength(keys.length);
    for (const column of section.columns) {
      expect(column).toHaveProperty('ratio');
      expect(column).not.toHaveProperty('partialWhen');
      expect(column).not.toHaveProperty('emptyWhen');
    }
  });

  it('names each hidden operator of the answer in the file, once, so no id shows', () => {
    const hiddenView: StatsViewSpec = {
      title: 'T',
      queries: [{ id: 'q', measures: ['revenue'], dimensions: ['operator', 'place'] }],
      sections: [
        {
          kind: 'table',
          id: 'q',
          title: 'Q',
          query: 'q',
          columns: ['operator', 'place', 'revenue'],
          hidden: 'operator',
        },
        { kind: 'table', id: 'r', title: 'R', query: 'r', columns: ['operator', 'revenue'] },
      ],
    };
    const rows: StatsRow[] = [
      { operator: 'u1', operatorHidden: true, revenue: 1 },
      { operator: 'u1', operatorHidden: true, revenue: 2 },
      { operator: 'u2', revenue: 3 },
    ];
    const results = { q: { rows, totals: {}, truncated: false } };
    const [first, second] = reportOf(hiddenView, texts, results).sections;
    expect(first.columns[0].values).toEqual({ u1: 'T(STATS.OPERATOR.HIDDEN_ONE)' });
    expect(first.columns[0].none).toBe('T(STATS.OPERATOR.NONE)');
    expect(first.columns[1]).not.toHaveProperty('values');
    expect(second.columns[0]).not.toHaveProperty('values');
    const [none] = reportOf(hiddenView, texts, {}).sections;
    expect(none.columns[0]).not.toHaveProperty('values');
    expect(reportOf(hiddenView, texts).sections[0].columns[0]).not.toHaveProperty('values');
  });

  it('writes the tree of the categories as the flat table of its query', () => {
    const [, tree] = reportOf(view, texts).sections;
    expect(tree).toMatchObject({ query: 'c', title: 'T(C)' });
    expect(tree.columns.map((column) => column.key)).toEqual([
      'category',
      'quantity',
      'averagePrice',
      'lineRevenue',
    ]);
    expect(tree.columns[0].none).toBe('T(STATS.CATEGORY.NONE)');
  });

  it('sends the text of a null category, department and operator', () => {
    const [section] = reportOf(
      {
        title: 'T',
        queries: [{ id: 'q', measures: ['quantity'], dimensions: ['department', 'operator'] }],
        sections: [
          {
            kind: 'table',
            id: 'q',
            title: 'Q',
            query: 'q',
            columns: ['department', 'operator', 'sentBy', 'rootCategory', 'quantity'],
          },
        ],
      },
      texts,
    ).sections;
    expect(section.columns.map((column) => column.none)).toEqual([
      'T(STATS.DEPARTMENT.NONE)',
      'T(STATS.OPERATOR.NONE)',
      'T(STATS.OPERATOR.NONE)',
      'T(STATS.CATEGORY.NONE)',
      undefined,
    ]);
  });
});

describe('reportOf', () => {
  const report = reportOf(VIEW, texts);

  it('titles the document and has a section per table, per joined query, per summary query and per set of figures', () => {
    expect(report.title).toBe('T(TITLE)');
    expect(report.sections.map((section) => [section.query, section.title])).toEqual([
      ['places', 'T(PLACES)'],
      ['notes', 'T(NOTES)'],
      ['types', 'T(TYPES)'],
      ['sold', 'T(SOLD)'],
      ['kpi', 'T(KPI)'],
      ['pivot', 'T(PIVOT)'],
      ['heat', 'T(HEAT)'],
    ]);
  });

  it('labels the columns and keeps the joined measures out of the section of their table', () => {
    expect(report.sections[0].columns).toEqual([
      { key: 'place', label: 'T(STATS.COLUMN.place)', unnamed: 'T(STATS.PLACE.UNNAMED)' },
      { key: 'revenue', label: 'T(STATS.COLUMN.revenue)' },
    ]);
    expect(report.sections[1].columns.map((column) => column.key)).toEqual([
      'place',
      'creditNotesAmount',
    ]);
  });

  it('draws the chart of a table in the file, as one measure', () => {
    expect(report.sections[0].chart).toEqual({ kind: 'bar-horizontal', measures: ['revenue'] });
    expect(report.sections[2].chart).toBeUndefined();
  });

  it('gives the texts of the codes to the dimensions that are codes', () => {
    expect(report.sections[2].columns[0]).toEqual({
      key: 'documentType',
      label: 'T(STATS.COLUMN.documentType)',
      values: {
        receipt: 'documentType:receipt',
        invoice: 'documentType:invoice',
        charge: 'documentType:charge',
        quote: 'documentType:quote',
        other: 'documentType:other',
      },
    });
  });

  it('writes a summary and the figures as one row of measures, without totals', () => {
    expect(report.sections[3]).toEqual({
      query: 'sold',
      title: 'T(SOLD)',
      columns: [{ key: 'refundAmount', label: 'T(STATS.COLUMN.refundAmount)' }],
      totals: false,
    });
    expect(report.sections[4].totals).toBe(false);
    expect(report.sections[4].columns.map((column) => column.key)).toEqual([
      'revenue',
      'salesCount',
    ]);
  });
});

describe('reportOf, pivots and heat maps', () => {
  const report = reportOf(VIEW, texts);

  it('writes a pivot as the table of its query, with the texts of its codes', () => {
    const section = report.sections[5];
    expect(section).toMatchObject({ query: 'pivot', title: 'T(PIVOT)' });
    expect(section.columns.map((column) => column.key)).toEqual([
      'paymentChannel',
      'documentType',
      'paymentAmount',
    ]);
    expect(section.columns[0].values).toMatchObject({ cash: 'paymentChannel:cash' });
    expect(section.chart).toBeUndefined();
  });

  it('writes a heat map as the table of weekday, hour and its measures, with no chart', () => {
    const section = report.sections[6];
    expect(section.columns.map((column) => column.key)).toEqual([
      'weekday',
      'hour',
      'revenue',
      'salesCount',
    ]);
    expect(section.columns[0].values).toMatchObject({ '1': 'weekday:1', '7': 'weekday:7' });
    expect(section.chart).toBeUndefined();
  });
});

describe('reportOf, the text of a null value', () => {
  it('sends it for the dimensions whose null has a text on the page, and only for them', () => {
    const view: StatsViewSpec = {
      title: 'T',
      queries: [{ id: 'q', measures: ['revenue'], dimensions: ['place', 'timeSlot'] }],
      sections: [
        {
          kind: 'table',
          id: 'q',
          title: 'Q',
          query: 'q',
          columns: [
            'place',
            'timeSlot',
            'posTerminal',
            'device',
            'invoicePaymentMethod',
            'paymentType',
            'revenue',
          ],
        },
      ],
    };
    const [section] = reportOf(view, texts).sections;
    expect(section.columns.map((column) => column.none)).toEqual([
      undefined,
      'T(STATS.TIME_SLOT.OUTSIDE)',
      'T(STATS.POS_TERMINAL.NONE)',
      'T(STATS.DEVICE.NONE)',
      'T(STATS.INVOICE_METHOD.NONE)',
      'T(STATS.PAYMENT_TYPE.NONE)',
      undefined,
    ]);
    expect(section.columns[4].values).toHaveProperty('MP05', 'invoicePaymentMethod:MP05');
  });
});

describe('exportSourceOf', () => {
  it('sends the body of the page with the queries, and the report', () => {
    const source = exportSourceOf({ period: 'today', places: ['p1'] }, VIEW, texts);
    expect(source.query).toEqual({ period: 'today', places: ['p1'], queries: VIEW.queries });
    expect(source.report).toEqual(reportOf(VIEW, texts));
  });

  it('leaves out the queries of the sparklines: only the page draws them', () => {
    const view: StatsViewSpec = {
      title: 'TITLE',
      queries: [
        { id: 'kpi', measures: ['revenue'] },
        { id: 'trend', measures: ['revenue'], dimensions: ['day'] },
      ],
      sections: [
        { kind: 'kpi', id: 'k', title: 'K', query: 'kpi', spark: 'trend', measures: ['revenue'] },
        { kind: 'kpi', id: 'j', title: 'J', query: 'kpi', measures: ['revenue'] },
      ],
    };
    expect(exportSourceOf({ period: 'today' }, view, texts).query).toEqual({
      period: 'today',
      queries: [view.queries[0]],
    });
  });
});

describe('sectionExportSourceOf', () => {
  const body = { period: 'today' as const, places: ['p1'] };

  it('sends only the queries and the sections of one block, its joined query included, titled as the block', () => {
    const source = sectionExportSourceOf(body, VIEW, 'places', texts)!;
    expect(source.query).toEqual({
      period: 'today',
      places: ['p1'],
      queries: [VIEW.queries[0], VIEW.queries[1]],
    });
    expect(source.report).toEqual({
      title: 'T(PLACES)',
      sections: reportOf(VIEW, texts).sections.slice(0, 2),
    });
    expect(sectionExportSourceOf(body, VIEW, 'summary', texts)!.query).toEqual({
      ...body,
      queries: [VIEW.queries[3]],
    });
  });

  it('has nothing for a block a file cannot say, or that is not in the page', () => {
    const view: StatsViewSpec = {
      ...VIEW,
      sections: [
        ...VIEW.sections,
        { kind: 'treemap', id: 'treemap', title: 'TREEMAP', note: 'NOTE', query: 'types' },
      ],
    };
    expect(sectionExportSourceOf(body, view, 'treemap', texts)).toBeNull();
    expect(sectionExportSourceOf(body, view, 'missing', texts)).toBeNull();
  });
});

describe('reportOf, customers and the tobaccos, games and monopoly', () => {
  const VIEW: StatsViewSpec = {
    title: 'T',
    queries: [
      { id: 'distinct', measures: ['customersCount'] },
      { id: 'customers', measures: ['revenue'], dimensions: ['customer'] },
      { id: 'sold', measures: ['lineRevenue'], dimensions: ['productType'] },
      { id: 'wins', measures: ['winsCount', 'winsAmount'], dimensions: ['winProduct'] },
    ],
    sections: [
      {
        kind: 'customerFigures',
        id: 'figures',
        title: 'FIGURES',
        query: 'customers',
        distinct: 'distinct',
      },
      {
        kind: 'table',
        id: 'top',
        title: 'TOP',
        query: 'customers',
        columns: ['customer', 'revenue'],
        chart: { kind: 'bar-horizontal', measure: 'revenue' },
        ranked: 10,
      },
      {
        kind: 'table',
        id: 'customers',
        title: 'CUSTOMERS',
        query: 'customers',
        columns: ['customer', 'revenue', 'revenueShare'],
      },
      {
        kind: 'winsBalance',
        id: 'balance',
        title: 'BALANCE',
        sold: 'sold',
        soldTypes: 'sold',
        query: 'wins',
      },
    ],
  };

  it('writes the distinct customers, leaves the rankings and the shares out, and the balance as two tables', () => {
    const { sections } = reportOf(VIEW, texts);
    expect(sections.map((section) => [section.query, section.title])).toEqual([
      ['distinct', 'T(FIGURES)'],
      ['customers', 'T(CUSTOMERS)'],
      ['wins', 'T(STATS.SECTION.WINS_BY_GAME)'],
      ['sold', 'T(STATS.SECTION.SOLD_BY_TYPE)'],
    ]);
    expect(sections[0]).toMatchObject({
      columns: [{ key: 'customersCount', label: 'T(STATS.COLUMN.customersCount)' }],
      totals: false,
    });
    expect(sections[1].columns.map((column) => column.key)).toEqual(['customer', 'revenue']);
  });

  it('names the sales with no customer and the unregistered ones, the games without a name, and the types', () => {
    const { sections } = reportOf(VIEW, texts);
    expect(sections[1].columns[0]).toMatchObject({
      none: 'T(STATS.CUSTOMER.NONE)',
      values: { unregistered: 'T(STATS.CUSTOMER.UNREGISTERED)' },
    });
    expect(sections[2].columns.map((column) => column.key)).toEqual([
      'winProduct',
      'winsCount',
      'winsAmount',
    ]);
    expect(sections[2].columns[0]).toMatchObject({ none: 'T(STATS.WIN_PRODUCT.NONE)' });
    expect(sections[3].columns[0]).toEqual({
      key: 'productType',
      label: 'T(STATS.COLUMN.productType)',
      none: 'T(STATS.PRODUCT_TYPE.OTHER)',
      values: {
        tobaccos: 'productType:tobaccos',
        games: 'productType:games',
        monopoly: 'productType:monopoly',
        product: 'productType:product',
        service: 'productType:service',
        exempt: 'productType:exempt',
      },
    });
  });
});

describe('reportOf, the text of a value without a label', () => {
  it('sends one for every dimension whose value is an id, so no id reaches a file', () => {
    const dimensions = Object.keys(UNNAMED_TEXTS) as StatsDimension[];
    const view: StatsViewSpec = {
      title: 'T',
      queries: [{ id: 'q', measures: ['revenue'] }],
      sections: [
        { kind: 'table', id: 'q', title: 'Q', query: 'q', columns: [...dimensions, 'revenue'] },
      ],
    };
    const [section] = reportOf(view, texts).sections;
    expect(Object.fromEntries(section.columns.map((c) => [c.key, c.unnamed]))).toEqual({
      place: 'T(STATS.PLACE.UNNAMED)',
      company: 'T(STATS.COMPANY.UNNAMED)',
      operator: 'T(STATS.OPERATOR.DELETED)',
      sentBy: 'T(STATS.OPERATOR.DELETED)',
      deliveryUser: 'T(STATS.OPERATOR.DELETED)',
      device: 'T(STATS.DEVICE.UNNAMED)',
      posTerminal: 'T(STATS.POS_TERMINAL.UNNAMED_FILE)',
      paymentType: 'T(STATS.PAYMENT_TYPE.DELETED)',
      product: 'T(STATS.PRODUCT.UNNAMED)',
      category: 'T(STATS.CATEGORY.DELETED)',
      rootCategory: 'T(STATS.CATEGORY.DELETED)',
      department: 'T(STATS.DEPARTMENT.UNNAMED)',
      customer: 'T(STATS.CUSTOMER.UNNAMED)',
      winProduct: 'T(STATS.WIN_PRODUCT.DELETED)',
      room: 'T(STATS.ROOM.UNNAMED)',
      revenue: undefined,
    });
  });
});

describe('reportOf, the analyses that only the page draws', () => {
  it('leaves out the treemap, the ABC analysis, the margins, the growth and the attention: a file cannot say them', () => {
    const view: StatsViewSpec = {
      title: 'TITLE',
      queries: [{ id: 'q', measures: ['lineRevenue'], dimensions: ['product'] }],
      sections: [
        { kind: 'treemap', id: 'a', title: 'A', note: 'N', query: 'q' },
        { kind: 'abc', id: 'b', title: 'B', note: 'N', measure: 'revenue' },
        { kind: 'margins', id: 'c', title: 'C', note: 'N' },
        { kind: 'growth', id: 'd', title: 'D', note: 'N' },
        {
          kind: 'attention',
          id: 'e',
          title: 'E',
          note: 'N',
        },
        {
          kind: 'shareSeries',
          id: 'f',
          title: 'F',
          note: 'N',
          time: 'day',
          dimension: 'paymentChannel',
          measure: 'paymentAmount',
        },
        { kind: 'dayCalendar', id: 'g', title: 'G', note: 'N', measure: 'revenue' },
      ],
    };
    expect(reportOf(view, texts).sections).toEqual([]);
  });

  it('writes the average of a terminal as a ratio, and leaves out the rate of a discount, which is a ratio of a sum', () => {
    const view: StatsViewSpec = {
      title: 'TITLE',
      queries: [{ id: 'q', measures: ['electronic', 'salesCount', 'discount', 'revenue'] }],
      sections: [
        {
          kind: 'table',
          id: 'a',
          title: 'A',
          query: 'q',
          columns: [
            'electronic',
            'salesCount',
            'averageElectronic',
            'discount',
            'revenue',
            'discountRate',
          ],
        },
      ],
    };
    const [section] = reportOf(view, texts).sections;
    expect(section!.columns.map((column) => column.key)).toEqual([
      'electronic',
      'salesCount',
      'averageElectronic',
      'discount',
      'revenue',
    ]);
    expect(section!.columns[2]).toMatchObject({
      ratio: { numerator: 'electronic', denominator: 'salesCount' },
    });
  });
});
