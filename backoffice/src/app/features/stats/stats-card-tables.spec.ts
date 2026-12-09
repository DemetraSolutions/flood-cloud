import {
  categoryAttachResult,
  dailyExtras,
  placePoint,
  placesProfileResult,
  productPairsResult,
  productPriceTrendResult,
  productsByPlaceResult,
  stoppedProductsResult,
  weekdayProfile,
  yearSeasonalityResult,
} from '../../../testing/stats';
import {
  anomaliesTable,
  categoryAttachTables,
  commissionTable,
  itemsPerSaleTable,
  MatrixData,
  matrixTables,
  placesScatterTable,
  priceTrendTables,
  productPairsTable,
  productsByPlaceTables,
  seasonalityTable,
  stoppedProductsTables,
  weekdayProfileTable,
} from './stats-card-tables';
import { CsvTexts } from './stats-export-tables';
import { StatsFormat } from './stats-format';

/** Translator and formats that say what they were asked: keys stay keys, a dimension is `name=value`. */
const texts: CsvTexts = {
  t: (key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`),
  format: {
    code: (dimension: string, value: string) => `code.${dimension}.${value}`,
    dimension: (dimension: string, row: Record<string, unknown>) =>
      `${dimension}=${String(row[dimension] ?? row['productName'] ?? '')}`,
  } as unknown as StatsFormat,
};

const amount = (value: number | null) => ({ kind: 'amount', value });
const count = (value: number | null) => ({ kind: 'count', value });
const quantity = (value: number | null) => ({ kind: 'quantity', value });

describe('the tables of the CSV of the cards', () => {
  it('writes the average weekday with its raw values and empty cells for a closed weekday', () => {
    const table = weekdayProfileTable('T', weekdayProfile().slice(0, 2), texts);
    expect(table.title).toBe('T');
    expect(table.columns).toEqual([
      'STATS.COLUMN.weekday',
      'STATS.WEEKDAY_PROFILE.DAYS',
      'STATS.WEEKDAY_PROFILE.AVERAGE_REVENUE',
      'STATS.WEEKDAY_PROFILE.AVERAGE_SALES',
      'STATS.COLUMN.averageTicket',
    ]);
    expect(table.rows).toEqual([
      ['code.weekday.1', count(4), amount(100), quantity(10), amount(10)],
      ['code.weekday.2', count(0), amount(null), quantity(null), amount(null)],
    ]);
  });

  it('writes the anomalous days with the distance in percent', () => {
    const extras = dailyExtras();
    const table = anomaliesTable(
      'T',
      { threshold: extras.anomalyThreshold, minDays: 4, anomalies: extras.anomalies },
      texts,
    );
    expect(table.columns).toHaveLength(5);
    expect(table.rows).toEqual([
      ['day=2026-11-07', 'code.weekday.6', amount(150), amount(100), amount(50)],
      ['day=2026-11-09', 'code.weekday.1', amount(60), amount(100), amount(-40)],
    ]);
  });

  it('writes the stores of the scatter', () => {
    const table = placesScatterTable('T', placesProfileResult().points, texts);
    expect(table.columns).toEqual([
      'STATS.COLUMN.place',
      'STATS.COLUMN.salesCount',
      'STATS.COLUMN.averageTicket',
      'STATS.COLUMN.revenue',
    ]);
    expect(table.rows).toEqual([
      ['place=665f1c2e9b1d4a0012ab3421', count(10), amount(5), amount(50)],
      ['place=665f1c2e9b1d4a0012ab3422', count(30), amount(8), amount(240)],
    ]);
  });

  describe('the articles per sale', () => {
    const points = placesProfileResult().points;

    it('are one column when the page does not compare', () => {
      const table = itemsPerSaleTable('T', points, null, false, texts);
      expect(table.columns).toEqual(['STATS.COLUMN.place', 'STATS.COLUMN.itemsPerSale']);
      expect(table.rows[0]).toEqual(['place=665f1c2e9b1d4a0012ab3421', quantity(2.5)]);
    });

    it('carry the reference and the change, empty where there is nothing to compare with', () => {
      const reference = [
        placePoint({ itemsPerSale: 2 }),
        placePoint({
          key: { place: 'zero', placeLabel: 'Zero' },
          itemsPerSale: 0,
        }),
        placePoint({ key: { place: 'none', placeLabel: 'None' }, itemsPerSale: null }),
      ];
      const asked = [
        ...points,
        placePoint({ key: { place: 'zero', placeLabel: 'Zero' }, itemsPerSale: 3 }),
        placePoint({ key: { place: 'none', placeLabel: 'None' }, itemsPerSale: 3 }),
        placePoint({ key: { place: 'empty', placeLabel: 'Empty' }, itemsPerSale: null }),
      ];
      const table = itemsPerSaleTable('T', asked, reference, true, texts);
      expect(table.columns).toEqual([
        'STATS.COLUMN.place',
        'STATS.COLUMN.itemsPerSale',
        'STATS.ITEMS_PER_SALE.REFERENCE',
        'STATS.ITEMS_PER_SALE.CHANGE',
      ]);
      expect(table.rows).toEqual([
        ['place=665f1c2e9b1d4a0012ab3421', quantity(2.5), quantity(2), amount(25)],
        // A store the reference does not have.
        ['place=665f1c2e9b1d4a0012ab3422', quantity(2), quantity(null), amount(null)],
        // A reference of 0 or with no sales has nothing to divide by.
        ['place=zero', quantity(3), quantity(0), amount(null)],
        ['place=none', quantity(3), quantity(null), amount(null)],
        ['place=empty', quantity(null), quantity(null), amount(null)],
      ]);
    });

    it('have no reference to read while the reference has no sales', () => {
      const table = itemsPerSaleTable('T', points, null, true, texts);
      expect(table.rows[0]).toEqual([
        'place=665f1c2e9b1d4a0012ab3421',
        quantity(2.5),
        quantity(null),
        amount(null),
      ]);
    });
  });

  it('writes the seasonality with the month in progress marked and the totals', () => {
    const table = seasonalityTable('T', yearSeasonalityResult(), texts);
    expect(table.columns).toEqual([
      'STATS.COLUMN.month',
      'STATS.COLUMN.revenue',
      'STATS.SEASONALITY.PREVIOUS',
      'STATS.SEASONALITY.CHANGE',
    ]);
    expect(table.rows).toHaveLength(12);
    expect(table.rows[0]).toEqual(['month=2025-12', amount(100), amount(null), amount(null)]);
    expect(table.rows[1]).toEqual(['month=2026-01', amount(100), amount(80), amount(25)]);
    expect(table.rows[11]![0]).toBe('STATS.SEASONALITY.IN_PROGRESS {"month":"month=2026-11"}');
    expect(table.totals).toEqual(['STATS.TOTAL', amount(1200), amount(880), amount(36.36)]);
  });

  describe('a matrix', () => {
    const data: MatrixData = {
      corner: 'Corner',
      columns: ['A', 'B'],
      lines: [
        {
          label: 'L1',
          cells: [{ revenue: 10, other: 2 }, null],
          total: { revenue: 10, other: 2 },
        },
      ],
      totals: {
        cells: [
          { revenue: 10, other: 2 },
          { revenue: 0, other: 0 },
        ],
        total: { revenue: 10, other: 2 },
      },
    };

    it('is two tables, the sold and the sales, with the totals of lines and columns', () => {
      const [sold, sales] = matrixTables(data, 'salesCount', texts);
      expect(sold).toEqual({
        title: 'STATS.COLUMN.revenue',
        columns: ['Corner', 'A', 'B', 'STATS.TOTAL'],
        rows: [['L1', amount(10), amount(null), amount(10)]],
        totals: ['STATS.TOTAL', amount(10), amount(0), amount(10)],
      });
      expect(sales).toEqual({
        title: 'STATS.COLUMN.salesCount',
        columns: ['Corner', 'A', 'B', 'STATS.TOTAL'],
        rows: [['L1', count(2), count(null), count(2)]],
        totals: ['STATS.TOTAL', count(2), count(0), count(2)],
      });
    });

    it('counts the quantity when asked to', () => {
      expect(matrixTables(data, 'quantity', texts)[1]!.title).toBe('STATS.COLUMN.quantity');
      expect(matrixTables(data, 'quantity', texts)[1]!.rows[0]![1]).toEqual(quantity(2));
    });
  });

  it('writes the products by store: the sold with the totals, and the shares', () => {
    const [sold, share] = productsByPlaceTables(productsByPlaceResult(), texts);
    expect(sold!.columns).toEqual([
      'STATS.COLUMN.productCode',
      'STATS.COLUMN.product',
      'place=665f1c2e9b1d4a0012ab3421',
      'place=665f1c2e9b1d4a0012ab3422',
      'STATS.TOTAL',
    ]);
    expect(sold!.rows).toEqual([
      ['C1', 'product=p1', amount(60), amount(20), amount(80)],
      ['', 'product=p2', amount(null), amount(30), amount(30)],
    ]);
    expect(sold!.totals).toEqual(['STATS.TOTAL', '', amount(60), amount(50), amount(110)]);
    expect(share!.title).toBe('STATS.PRODUCTS_BY_PLACE.CSV_SHARE');
    expect(share!.rows).toEqual([
      ['C1', 'product=p1', amount(75), amount(25)],
      ['', 'product=p2', amount(null), amount(100)],
    ]);
  });

  it('writes a cell with no share as an empty one', () => {
    const result = productsByPlaceResult();
    const product = result.products[0]!;
    const [, share] = productsByPlaceTables(
      {
        ...result,
        products: [
          { ...product, cells: [{ revenue: 0, quantity: 0, share: null }, product.cells[1]] },
        ],
      },
      texts,
    );
    expect(share!.rows[0]).toEqual(['C1', 'product=p1', amount(null), amount(25)]);
  });

  it('writes the price trend: the prices of each product and its price in each period', () => {
    const [prices, series] = priceTrendTables(productPriceTrendResult(), texts);
    expect(prices!.rows).toEqual([
      ['C1', 'product=p1', amount(1.1), amount(1), amount(1.2), amount(20)],
      ['', 'product=p2', amount(1.5), amount(1.5), amount(1.5), amount(null)],
    ]);
    expect(series!.title).toBe('STATS.PRICE_TREND.CSV_PRICES');
    expect(series!.columns).toEqual([
      'STATS.COLUMN.productCode',
      'STATS.COLUMN.product',
      'day=2026-11-01',
      'day=2026-11-02',
    ]);
    expect(series!.rows).toEqual([
      ['C1', 'product=p1', amount(1), amount(1.2)],
      ['', 'product=p2', amount(null), amount(1.5)],
    ]);
  });

  it('writes the stopped products: the figures and the products, the last day as the server says it', () => {
    const [figures, products] = stoppedProductsTables(stoppedProductsResult(), texts);
    expect(figures!.rows).toEqual([
      ['STATS.STOPPED_PRODUCTS.STOPPED', count(2)],
      ['STATS.STOPPED_PRODUCTS.WAS_SELLING', amount(70)],
      ['STATS.STOPPED_PRODUCTS.SOLD_PRODUCTS', count(5)],
    ]);
    expect(products!.columns).toHaveLength(6);
    expect(products!.rows).toEqual([
      ['C2', 'product=p2', amount(60), quantity(40.5), count(12), '2026-10-28'],
      ['', 'product=p9', amount(10), quantity(2), count(1), ''],
    ]);
  });

  it('writes the categories sold together: the matrix of the shares and the pairs', () => {
    const [matrix, pairs] = categoryAttachTables('T', categoryAttachResult(), texts);
    expect(matrix!.title).toBe('T');
    expect(matrix!.columns).toEqual([
      'STATS.CATEGORY_ATTACH.CORNER',
      'rootCategory=c1',
      'rootCategory=c2',
      'rootCategory=',
      'STATS.CATEGORY_ATTACH.SALES',
      'STATS.CATEGORY_ATTACH.CSV_SHARE',
    ]);
    expect(matrix!.rows[0]).toEqual([
      'rootCategory=c1',
      amount(null),
      amount(50),
      amount(0),
      count(60),
      amount(60),
    ]);
    expect(pairs!.title).toBe('STATS.CATEGORY_ATTACH.PAIRS');
    expect(pairs!.rows).toEqual([
      ['rootCategory=', 'rootCategory=c2', count(10), amount(100), quantity(2)],
      ['rootCategory=c2', 'rootCategory=c1', count(30), amount(60), quantity(1)],
      ['rootCategory=c2', 'rootCategory=', count(10), amount(20), quantity(null)],
    ]);
  });

  it('writes the products sold together with the code of each', () => {
    const table = productPairsTable('T', productPairsResult(), texts);
    expect(table.columns).toHaveLength(9);
    expect(table.rows[0]).toEqual([
      'C1',
      'product=p1',
      '',
      'product=p2',
      count(30),
      amount(15),
      amount(37.5),
      amount(50),
      quantity(1.25),
    ]);
    expect(table.rows[1]![2]).toBe('X9');
  });

  it('writes the commission simulator in euros, with the totals', () => {
    const table = commissionTable(
      'T',
      [
        { name: 'POS 1', turnover: 10_000, commission: 150 },
        { name: 'POS 2', turnover: 5_000, commission: 75 },
      ],
      texts,
    );
    expect(table.columns).toHaveLength(4);
    expect(table.rows).toEqual([
      ['POS 1', amount(100), amount(1.5), amount(98.5)],
      ['POS 2', amount(50), amount(0.75), amount(49.25)],
    ]);
    expect(table.totals).toEqual(['STATS.TOTAL', amount(150), amount(2.25), amount(147.75)]);
  });
});
