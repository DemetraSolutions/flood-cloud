import { csvMeasure, CsvNumber, csvPercent, CsvTable } from './stats-export-csv';
import { CsvTexts } from './stats-export-tables';
import {
  CategoryAttach,
  DailyAnomalies,
  PlacePoint,
  ProductPairs,
  ProductPriceTrend,
  ProductsByPlace,
  StoppedProducts,
  WeekdayProfile,
  YearSeasonality,
} from './stats-views';
import { StatsDimension, StatsMeasure, StatsRow } from './stats.types';

/** A count as a cell. */
function count(value: number): CsvNumber {
  return { kind: 'count', value };
}

/** A ratio that is not a percentage (the lift, the articles per sale) as a cell: up to three decimals. */
function ratio(value: number | null): CsvNumber {
  return { kind: 'quantity', value };
}

/** The code of a product (empty for none). */
function codeOf(key: StatsRow | { readonly productCode: string | null }): string {
  return String(key['productCode'] ?? '');
}

/**
 * The table of the average weekday: a row per weekday with the days counted, the average sold, the
 * average number of sales and the average ticket (empty for a weekday with no sales).
 *
 * @param title The title of the table.
 * @param profile The seven weekdays of the view `salesByDay`.
 * @param texts Translator and formats.
 */
export function weekdayProfileTable(
  title: string,
  profile: readonly WeekdayProfile[],
  texts: CsvTexts,
): CsvTable {
  return {
    title,
    columns: [
      texts.t('STATS.COLUMN.weekday'),
      texts.t('STATS.WEEKDAY_PROFILE.DAYS'),
      texts.t('STATS.WEEKDAY_PROFILE.AVERAGE_REVENUE'),
      texts.t('STATS.WEEKDAY_PROFILE.AVERAGE_SALES'),
      texts.t('STATS.COLUMN.averageTicket'),
    ],
    rows: profile.map((one) => [
      texts.format.code('weekday', String(one.weekday)),
      count(one.days),
      csvMeasure('revenue', one.revenue),
      ratio(one.salesCount),
      csvMeasure('averageTicket', one.averageTicket),
    ]),
  };
}

/**
 * The table of the anomalous days: the day, its weekday, what it sold, what was expected and the
 * distance in percent.
 *
 * @param title The title of the table.
 * @param found The anomalies of the view `salesByDay`.
 * @param texts Translator and formats.
 */
export function anomaliesTable(title: string, found: DailyAnomalies, texts: CsvTexts): CsvTable {
  return {
    title,
    columns: [
      texts.t('STATS.COLUMN.day'),
      texts.t('STATS.COLUMN.weekday'),
      texts.t('STATS.COLUMN.revenue'),
      texts.t('STATS.ANOMALIES.EXPECTED'),
      texts.t('STATS.ANOMALIES.DEVIATION'),
    ],
    rows: found.anomalies.map((one) => [
      texts.format.dimension('day', { day: one.day }),
      texts.format.code('weekday', String(one.weekday)),
      csvMeasure('revenue', one.value),
      csvMeasure('revenue', one.expected),
      csvPercent(one.deviation),
    ]),
  };
}

/**
 * The table of the scatter of the stores: the sales, the average ticket and the sold of each store.
 *
 * @param title The title of the table.
 * @param points The stores of the view `placesProfile`.
 * @param texts Translator and formats.
 */
export function placesScatterTable(
  title: string,
  points: readonly PlacePoint[],
  texts: CsvTexts,
): CsvTable {
  return {
    title,
    columns: [
      texts.t('STATS.COLUMN.place'),
      texts.t('STATS.COLUMN.salesCount'),
      texts.t('STATS.COLUMN.averageTicket'),
      texts.t('STATS.COLUMN.revenue'),
    ],
    rows: points.map((point) => [
      texts.format.dimension('place', point.key),
      count(point.salesCount),
      csvMeasure('averageTicket', point.averageTicket),
      csvMeasure('revenue', point.revenue),
    ]),
  };
}

/**
 * The table of the articles per sale of each store; comparing, also the ones of the reference and
 * the change in percent (empty for a store the reference does not have, or with no sale to divide by).
 *
 * @param title The title of the table.
 * @param points The stores of the view `placesProfile`.
 * @param reference The stores of the reference period, `null` when the page does not compare (or the reference has none).
 * @param comparing The page compares its period with a reference.
 * @param texts Translator and formats.
 */
export function itemsPerSaleTable(
  title: string,
  points: readonly PlacePoint[],
  reference: readonly PlacePoint[] | null,
  comparing: boolean,
  texts: CsvTexts,
): CsvTable {
  const before = new Map(
    (reference ?? []).map((point) => [String(point.key['place']), point.itemsPerSale]),
  );
  return {
    title,
    columns: [
      texts.t('STATS.COLUMN.place'),
      texts.t('STATS.COLUMN.itemsPerSale'),
      ...(comparing
        ? [texts.t('STATS.ITEMS_PER_SALE.REFERENCE'), texts.t('STATS.ITEMS_PER_SALE.CHANGE')]
        : []),
    ],
    rows: points.map((point) => {
      const value = point.itemsPerSale;
      const row = [texts.format.dimension('place', point.key), ratio(value)];
      if (!comparing) {
        return row;
      }
      const known = before.get(String(point.key['place'])) ?? null;
      const change =
        value === null || known === null || known === 0 ? null : (value - known) / known;
      return [...row, ratio(known), csvPercent(change)];
    }),
  };
}

/**
 * The table of the seasonality: a row per month with the sold, the same month the year before and
 * the change in percent, and the totals line.
 *
 * @param title The title of the table.
 * @param seasonality The result of the view `yearSeasonality`.
 * @param texts Translator and formats.
 */
export function seasonalityTable(
  title: string,
  seasonality: YearSeasonality,
  texts: CsvTexts,
): CsvTable {
  const line = (name: string, value: number, previous: number | null, change: number | null) => [
    name,
    csvMeasure('revenue', value),
    csvMeasure('revenue', previous),
    csvPercent(change),
  ];
  return {
    title,
    columns: [
      texts.t('STATS.COLUMN.month'),
      texts.t('STATS.COLUMN.revenue'),
      texts.t('STATS.SEASONALITY.PREVIOUS'),
      texts.t('STATS.SEASONALITY.CHANGE'),
    ],
    rows: seasonality.months.map((month) => {
      const name = texts.format.dimension('month', { month: month.month });
      return line(
        month.partial ? texts.t('STATS.SEASONALITY.IN_PROGRESS', { month: name }) : name,
        month.value,
        month.previous,
        month.change,
      );
    }),
    totals: line(
      texts.t('STATS.TOTAL'),
      seasonality.totals.value,
      seasonality.totals.previous,
      seasonality.totals.change,
    ),
  };
}

/** The sold of a cell of a matrix and its second figure (the sales, or the quantity). */
export interface MatrixFigures {
  readonly revenue: number;
  readonly other: number;
}

/** What a matrix card draws, with the figures behind its texts. */
export interface MatrixData {
  /** Header of the column of the lines (the name of the dimension). */
  readonly corner: string;
  /** The headers of the columns. */
  readonly columns: readonly string[];
  readonly lines: readonly {
    readonly label: string;
    /** One cell per column, `null` where nothing was sold. */
    readonly cells: readonly (MatrixFigures | null)[];
    readonly total: MatrixFigures;
  }[];
  readonly totals: {
    readonly cells: readonly MatrixFigures[];
    readonly total: MatrixFigures;
  };
}

/**
 * The two tables of a matrix of the sold: the sold of each cell, and the number of sales (or the
 * quantity) of each cell, both with the total of each line and column.
 *
 * @param data The matrix.
 * @param other What the second table counts: `salesCount` or `quantity`.
 * @param texts Translator and formats.
 */
export function matrixTables(
  data: MatrixData,
  other: Extract<StatsMeasure, 'salesCount' | 'quantity'>,
  texts: CsvTexts,
): CsvTable[] {
  const total = texts.t('STATS.TOTAL');
  const table = (measure: StatsMeasure, pick: (figures: MatrixFigures) => number): CsvTable => {
    const cell = (figures: MatrixFigures | null) =>
      csvMeasure(measure, figures === null ? null : pick(figures));
    return {
      title: texts.t(`STATS.COLUMN.${measure}`),
      columns: [data.corner, ...data.columns, total],
      rows: data.lines.map((line) => [line.label, ...line.cells.map(cell), cell(line.total)]),
      totals: [total, ...data.totals.cells.map(cell), cell(data.totals.total)],
    };
  };
  return [table('revenue', (figures) => figures.revenue), table(other, (figures) => figures.other)];
}

/**
 * The two tables of the products by store: the sold of each product in each store with the totals,
 * and the share of each store on the sold of the product.
 *
 * @param result The result of the view `productsByPlace`.
 * @param texts Translator and formats.
 */
export function productsByPlaceTables(result: ProductsByPlace, texts: CsvTexts): CsvTable[] {
  const places = result.places.map((place) => texts.format.dimension('place', place.key));
  const head = [texts.t('STATS.COLUMN.productCode'), texts.t('STATS.COLUMN.product')];
  const product = (key: StatsRow) => [codeOf(key), texts.format.dimension('product', key)];
  const total = texts.t('STATS.TOTAL');
  return [
    {
      title: texts.t('STATS.COLUMN.lineRevenue'),
      columns: [...head, ...places, total],
      rows: result.products.map((line) => [
        ...product(line.key),
        ...line.cells.map((cell) => csvMeasure('lineRevenue', cell?.revenue ?? null)),
        csvMeasure('lineRevenue', line.revenue),
      ]),
      totals: [
        total,
        '',
        ...result.places.map((place) => csvMeasure('lineRevenue', place.revenue)),
        csvMeasure(
          'lineRevenue',
          result.products.reduce((sum, line) => sum + line.revenue, 0),
        ),
      ],
    },
    {
      title: texts.t('STATS.PRODUCTS_BY_PLACE.CSV_SHARE'),
      columns: [...head, ...places],
      rows: result.products.map((line) => [
        ...product(line.key),
        ...line.cells.map((cell) => csvPercent(cell?.share ?? null)),
      ]),
    },
  ];
}

/**
 * The two tables of the price trend: the average, first and last price of each product with the
 * change in percent, and its average price in each period.
 *
 * @param result The result of the view `productPriceTrend`.
 * @param texts Translator and formats.
 */
export function priceTrendTables(result: ProductPriceTrend, texts: CsvTexts): CsvTable[] {
  const head = [texts.t('STATS.COLUMN.productCode'), texts.t('STATS.COLUMN.product')];
  const product = (key: StatsRow) => [codeOf(key), texts.format.dimension('product', key)];
  const time = result.grain as StatsDimension;
  return [
    {
      title: texts.t('STATS.PRICE_TREND.AVERAGE'),
      columns: [
        ...head,
        texts.t('STATS.PRICE_TREND.AVERAGE'),
        texts.t('STATS.PRICE_TREND.FIRST'),
        texts.t('STATS.PRICE_TREND.LAST'),
        texts.t('STATS.PRICE_TREND.CHANGE'),
      ],
      rows: result.lines.map((line) => [
        ...product(line.key),
        csvMeasure('lineRevenue', line.averagePrice),
        csvMeasure('lineRevenue', line.first),
        csvMeasure('lineRevenue', line.last),
        csvPercent(line.change),
      ]),
    },
    {
      title: texts.t('STATS.PRICE_TREND.CSV_PRICES'),
      columns: [
        ...head,
        ...result.times.map((one) => texts.format.dimension(time, { [time]: one })),
      ],
      rows: result.lines.map((line) => [
        ...product(line.key),
        ...line.prices.map((price) => csvMeasure('lineRevenue', price)),
      ]),
    },
  ];
}

/**
 * The two tables of the stopped products: the three figures over the table and a row per product
 * with what it sold in the previous period and its last day.
 *
 * @param result The result of the view `stoppedProducts`.
 * @param texts Translator and formats.
 */
export function stoppedProductsTables(result: StoppedProducts, texts: CsvTexts): CsvTable[] {
  return [
    {
      title: texts.t('STATS.CARD.CSV_FIGURES'),
      columns: [texts.t('STATS.SUMMARY.ITEM'), texts.t('STATS.CARD.CSV_VALUE')],
      rows: [
        [texts.t('STATS.STOPPED_PRODUCTS.STOPPED'), count(result.totals.products)],
        [
          texts.t('STATS.STOPPED_PRODUCTS.WAS_SELLING'),
          csvMeasure('lineRevenue', result.totals.previousRevenue),
        ],
        [texts.t('STATS.STOPPED_PRODUCTS.SOLD_PRODUCTS'), count(result.soldProducts)],
      ],
    },
    {
      title: texts.t('STATS.COLUMN.product'),
      columns: [
        texts.t('STATS.COLUMN.productCode'),
        texts.t('STATS.COLUMN.product'),
        texts.t('STATS.STOPPED_PRODUCTS.REVENUE'),
        texts.t('STATS.STOPPED_PRODUCTS.QUANTITY'),
        texts.t('STATS.STOPPED_PRODUCTS.SALES'),
        texts.t('STATS.STOPPED_PRODUCTS.LAST'),
      ],
      rows: result.products.map((line) => [
        codeOf(line.key),
        texts.format.dimension('product', line.key),
        csvMeasure('lineRevenue', line.previousRevenue),
        csvMeasure('quantity', line.previousQuantity),
        count(line.previousSales),
        line.lastSoldDay ?? '',
      ]),
    },
  ];
}

/**
 * The two tables of the pairs of categories: the matrix of the shares (a row per category with its
 * sales and their share of all the sales) and the table of the strongest pairs.
 *
 * @param title The title of the matrix.
 * @param result The result of the view `categoryAttach`.
 * @param texts Translator and formats.
 */
export function categoryAttachTables(
  title: string,
  result: CategoryAttach,
  texts: CsvTexts,
): CsvTable[] {
  const names = result.categories.map((category) =>
    texts.format.dimension('rootCategory', category.key),
  );
  return [
    {
      title,
      columns: [
        texts.t('STATS.CATEGORY_ATTACH.CORNER'),
        ...names,
        texts.t('STATS.CATEGORY_ATTACH.SALES'),
        texts.t('STATS.CATEGORY_ATTACH.CSV_SHARE'),
      ],
      rows: result.categories.map((category, line) => [
        names[line]!,
        ...result.cells[line]!.map(csvPercent),
        count(category.sales),
        csvPercent(category.share),
      ]),
    },
    {
      title: texts.t('STATS.CATEGORY_ATTACH.PAIRS'),
      columns: [
        texts.t('STATS.CATEGORY_ATTACH.FROM'),
        texts.t('STATS.CATEGORY_ATTACH.TO'),
        texts.t('STATS.CATEGORY_ATTACH.TOGETHER'),
        texts.t('STATS.CATEGORY_ATTACH.ATTACH'),
        texts.t('STATS.CATEGORY_ATTACH.LIFT'),
      ],
      rows: result.pairs.map((pair) => [
        names[pair.a]!,
        names[pair.b]!,
        count(pair.together),
        csvPercent(pair.attach),
        ratio(pair.lift),
      ]),
    },
  ];
}

/**
 * The table of the products sold together: both products with their codes, the sales together, the
 * support, the two confidences and the lift.
 *
 * @param title The title of the table.
 * @param result The result of the view `productPairs`.
 * @param texts Translator and formats.
 */
export function productPairsTable(title: string, result: ProductPairs, texts: CsvTexts): CsvTable {
  const code = texts.t('STATS.COLUMN.productCode');
  return {
    title,
    columns: [
      code,
      texts.t('STATS.PRODUCT_PAIRS.PRODUCT_A'),
      code,
      texts.t('STATS.PRODUCT_PAIRS.PRODUCT_B'),
      texts.t('STATS.PRODUCT_PAIRS.TOGETHER'),
      texts.t('STATS.PRODUCT_PAIRS.SUPPORT'),
      texts.t('STATS.PRODUCT_PAIRS.CONFIDENCE_AB'),
      texts.t('STATS.PRODUCT_PAIRS.CONFIDENCE_BA'),
      texts.t('STATS.PRODUCT_PAIRS.LIFT'),
    ],
    rows: result.pairs.map((pair) => [
      codeOf(pair.a),
      texts.format.dimension('product', pair.a),
      codeOf(pair.b),
      texts.format.dimension('product', pair.b),
      count(pair.together),
      csvPercent(pair.support),
      csvPercent(pair.confidenceAB),
      csvPercent(pair.confidenceBA),
      ratio(pair.lift),
    ]),
  };
}

/** A terminal of the commission simulator, in cents. */
export interface CommissionLine {
  readonly name: string;
  readonly turnover: number;
  readonly commission: number;
}

/**
 * The table of the commission simulator: the electronic turnover of each terminal, the estimated
 * commission and what is left, with the totals (amounts in cents, written in euros).
 *
 * @param title The title of the table.
 * @param lines The terminals, in cents.
 * @param texts Translator and formats.
 */
export function commissionTable(
  title: string,
  lines: readonly CommissionLine[],
  texts: CsvTexts,
): CsvTable {
  const money = (cents: number): CsvNumber => csvMeasure('revenue', cents / 100);
  const sums = lines.reduce(
    (sum, line) => ({
      turnover: sum.turnover + line.turnover,
      commission: sum.commission + line.commission,
    }),
    { turnover: 0, commission: 0 },
  );
  return {
    title,
    columns: [
      texts.t('STATS.COLUMN.posTerminal'),
      texts.t('STATS.COMMISSION.TURNOVER'),
      texts.t('STATS.COMMISSION.COMMISSION'),
      texts.t('STATS.COMMISSION.NET'),
    ],
    rows: lines.map((line) => [
      line.name,
      money(line.turnover),
      money(line.commission),
      money(line.turnover - line.commission),
    ]),
    totals: [
      texts.t('STATS.TOTAL'),
      money(sums.turnover),
      money(sums.commission),
      money(sums.turnover - sums.commission),
    ],
  };
}
