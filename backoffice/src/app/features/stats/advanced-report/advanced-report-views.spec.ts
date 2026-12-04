import {
  ADVANCED_COUNT_MEASURES,
  ADVANCED_ITEMS,
  ADVANCED_MEASURES,
  ITEM_GUIDES,
  itemGuide,
  itemSpans,
  itemTable,
  itemTitle,
  measureName,
  measureText,
  periodDays,
  ReportItem,
  ReportRow,
  ReportTexts,
  rowText,
} from './advanced-report-views';

const texts: ReportTexts = {
  t: (key, params) => (params === undefined ? key : `${key}${JSON.stringify(params)}`),
  dimension: (dimension, row) =>
    `${dimension}:${String(row[dimension])}:${String(row[`${dimension}Label`] ?? '')}`,
  money: (value) => `€${value}`,
  quantity: (value) => `#${value}`,
};

const item = (id: string, rows: ReportRow[], columns = ['revenue']): ReportItem => ({
  id,
  columns,
  rows,
});
const row = (key: string | null, extra: Partial<ReportRow> = {}): ReportRow => ({
  key,
  label: null,
  values: { revenue: 10 },
  ...extra,
});

describe('periodDays', () => {
  it('counts the days of a custom range', () => {
    expect(periodDays({ from: '2026-11-01', to: '2026-11-30' })).toBe(30);
  });

  it.each([
    ['today', 1],
    ['thisWeek', 7],
    ['thisMonth', 31],
    ['thisYear', 366],
  ] as const)('takes the most days a %s period can have', (period, days) => {
    expect(periodDays({ period })).toBe(days);
  });
});

describe('measures and items', () => {
  it('writes counts as quantities and the other measures as amounts', () => {
    expect(measureText('salesCount', 3, texts)).toBe('#3');
    expect(measureText('revenue', 3, texts)).toBe('€3');
    expect(
      [...ADVANCED_COUNT_MEASURES].every((m) =>
        (ADVANCED_MEASURES as readonly string[]).includes(m),
      ),
    ).toBe(true);
  });

  it('names the measures and items it knows and shows the others as they are', () => {
    expect(measureName('revenue', texts)).toBe('STATS.ADVANCED.MEASURE.revenue');
    expect(measureName('future', texts)).toBe('future');
    expect(itemTitle('sales', texts)).toBe('STATS.ADVANCED.ITEM.sales');
    expect(itemTitle('future', texts)).toBe('future');
  });

  it('names the guide of every item it knows, and none for the others', () => {
    expect(Object.keys(ITEM_GUIDES).sort()).toEqual([...ADVANCED_ITEMS].sort());
    for (const id of ADVANCED_ITEMS) {
      expect(itemGuide(id)).toMatch(/^advancedReport\.[a-zA-Z]+$/);
    }
    expect(itemGuide('refunds')).toBe('advancedReport.refunds');
    expect(itemGuide('canceled')).toBe('advancedReport.refunds');
    expect(itemGuide('operatorsDelivery')).toBe('advancedReport.operators');
    expect(itemGuide('future')).toBeNull();
  });
});

describe('rowText', () => {
  it('shows a hidden user as "Operatore nascosto", whatever its key', () => {
    expect(rowText(item('operatorsTakings', []), row('u1', { hidden: true }), texts)).toBe(
      'STATS.OPERATOR.HIDDEN_ONE',
    );
  });

  it('writes users, devices and payment channels as the other pages do', () => {
    expect(rowText(item('operatorsTable', []), row('u1', { label: 'Rossi' }), texts)).toBe(
      'operator:u1:Rossi',
    );
    expect(rowText(item('operatorsSent', []), row('u1'), texts)).toBe('sentBy:u1:');
    expect(rowText(item('devices', []), row(null), texts)).toBe('device:null:');
    expect(rowText(item('paymentTypes', []), row('x', { label: 'POS' }), texts)).toBe(
      'paymentType:x:POS',
    );
  });

  it('writes the coded values, and "none" for a coded value that is missing', () => {
    expect(rowText(item('documentTypes', []), row('receipt'), texts)).toBe('documentType:receipt:');
    expect(rowText(item('channels', []), row(null), texts)).toBe('STATS.ADVANCED.NONE');
    expect(rowText(item('paymentMethods', []), row('cash'), texts)).toBe('paymentChannel:cash:');
    expect(rowText(item('productKinds', []), row(null), texts)).toBe('STATS.ADVANCED.NONE');
  });

  it('writes the rooms, with a text for no room and for a room that is not configured any more', () => {
    expect(rowText(item('rooms', []), row('r1', { label: 'Sala 1' }), texts)).toBe('Sala 1');
    expect(rowText(item('rooms', []), row('r1'), texts)).toBe('STATS.ADVANCED.ROOM_DELETED');
    expect(rowText(item('rooms', []), row(null), texts)).toBe('STATS.ADVANCED.ROOM_NONE');
  });

  it('writes a tax rate as a percentage', () => {
    expect(rowText(item('vat', []), row('22'), texts)).toBe('#22%');
    expect(rowText(item('vat', []), row(null), texts)).toBe('STATS.ADVANCED.NONE');
  });

  it('writes the kinds of tobaccos, games and monopoly', () => {
    expect(rowText(item('tgm', []), row('games'), texts)).toBe('STATS.ADVANCED.TGM.games');
    expect(rowText(item('tgm', []), row('lotto'), texts)).toBe('lotto');
    expect(rowText(item('tgm', []), row(null), texts)).toBe('STATS.ADVANCED.NONE');
  });

  it('indents a category by its depth, and a category without a level is a root', () => {
    expect(rowText(item('categories', []), row('c1', { label: 'Vini', level: 2 }), texts)).toBe(
      '  category:c1:Vini',
    );
    expect(rowText(item('categories', []), row('c1', { label: 'Vini' }), texts)).toBe(
      'category:c1:Vini',
    );
  });

  it('writes a product by code and name, with its own text for the others and the unallocated rows', () => {
    const products = item('products', []);
    expect(rowText(products, row('p1', { code: '001', name: 'Caffè' }), texts)).toBe('001 - Caffè');
    expect(rowText(products, row('p1', { code: null, name: 'Caffè' }), texts)).toBe('Caffè');
    expect(rowText(products, row('p1'), texts)).toBe('p1');
    expect(rowText(products, row(null), texts)).toBe('STATS.ADVANCED.NONE');
    expect(rowText(products, row('__others__'), texts)).toBe('STATS.OTHERS');
    expect(rowText(products, row('code:000-unallocated'), texts)).toBe(
      'product:code:000-unallocated:',
    );
  });

  it('has no text for the row of an item with no dimension', () => {
    expect(rowText(item('sales', []), row(null), texts)).toBe('STATS.ADVANCED.NONE');
  });
});

describe('itemTable', () => {
  it('writes an item of one row of values as measure and value, a line per measure', () => {
    const table = itemTable(
      item(
        'sales',
        [row(null, { values: { revenue: 5, salesCount: 2 } })],
        ['revenue', 'salesCount', 'tax'],
      ),
      texts,
    );
    expect(table.headers).toEqual(['STATS.ADVANCED.ITEM_COLUMN', 'STATS.ADVANCED.VALUE_COLUMN']);
    expect(table.rows).toEqual([
      ['STATS.ADVANCED.MEASURE.revenue', '€5'],
      ['STATS.ADVANCED.MEASURE.salesCount', '#2'],
      ['STATS.ADVANCED.MEASURE.tax', '€0'],
    ]);
  });

  it('has no lines for an item without a row', () => {
    expect(itemTable(item('sales', [], []), texts).rows).toEqual([]);
    expect(itemTable(item('sales', []), texts).rows).toEqual([
      ['STATS.ADVANCED.MEASURE.revenue', '€0'],
    ]);
  });

  it('writes an item by a dimension as a line per value and a column per measure', () => {
    const table = itemTable(
      item(
        'documentTypes',
        [row('receipt'), row('invoice', { values: {} })],
        ['revenue', 'salesCount'],
      ),
      texts,
    );
    expect(table.headers).toEqual([
      'STATS.ADVANCED.ROW.documentTypes',
      'STATS.ADVANCED.MEASURE.revenue',
      'STATS.ADVANCED.MEASURE.salesCount',
    ]);
    expect(table.rows).toEqual([
      ['documentType:receipt:', '€10', '#0'],
      ['documentType:invoice:', '€0', '#0'],
    ]);
  });
});

describe('itemSpans', () => {
  it('pairs the small items and gives the row to the ones by a dimension', () => {
    const items = ['sales', 'tips', 'channels', 'discounts', 'refunds', 'vat'].map((id) =>
      item(id, []),
    );
    expect(itemSpans(items)).toEqual(['half', 'half', 'full', 'half', 'half', 'full']);
  });

  it('gives the row to a small item without a small neighbour', () => {
    expect(itemSpans([item('sales', []), item('channels', []), item('tips', [])])).toEqual([
      'full',
      'full',
      'full',
    ]);
    expect(itemSpans([])).toEqual([]);
  });
});
