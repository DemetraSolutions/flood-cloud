import { UNALLOCATED_PRODUCT } from '../stats-format';
import { DayRange, daysIn } from '../stats-period';
import { OTHERS, ServerPeriod, StatsDimension, StatsFilterBody } from '../stats.types';

/** A row of an item: the value of its dimension, its name when known and the numbers by measure. */
export interface ReportRow {
  readonly key: string | null;
  readonly label: string | null;
  readonly hidden?: true;
  /** Categories: depth in the path (0 is a root). */
  readonly level?: number;
  /** Products: code and name copied in the sales. */
  readonly code?: string | null;
  readonly name?: string | null;
  readonly values: Readonly<Record<string, number>>;
}

/** A table of a block: the measures it shows and its rows. */
export interface ReportItem {
  readonly id: string;
  readonly columns: readonly string[];
  readonly rows: readonly ReportRow[];
}

/** The fixed list of items of a subject (the grand total, a company, a place, a day of a place). */
export interface ReportBlock {
  readonly items: readonly ReportItem[];
}

/** A place with its block and, when asked for, its categories and products. */
export interface ReportPlace {
  readonly id: string;
  readonly name: string | null;
  readonly companyId: string | null;
  readonly block: ReportBlock;
  readonly categories?: ReportItem;
  readonly products?: ReportItem;
}

/** The `data` of the answer of `POST …/stats/advanced-report`. */
export interface AdvancedAnswer {
  readonly meta: { readonly period: DayRange };
  readonly blocks: {
    readonly grand: ReportBlock;
    readonly companies: readonly {
      readonly id: string | null;
      readonly label: string | null;
      readonly block: ReportBlock;
    }[];
    readonly places: readonly ReportPlace[];
    readonly days?: readonly {
      readonly place: string;
      readonly day: string;
      readonly block: ReportBlock;
    }[];
  };
  readonly logs: {
    readonly included: boolean;
    readonly retentionDays: number;
    readonly beyondRetention: boolean;
  };
  /** The items left out because the filters cannot narrow them. */
  readonly omitted: readonly string[];
}

/** The body of the advanced report: the filters of the section, the filters on what is counted and the four switches. */
export interface AdvancedBody extends StatsFilterBody {
  readonly days: boolean;
  readonly categories: boolean;
  readonly products: boolean;
  readonly logs: boolean;
}

/** Longest period (days) whose day-by-day detail the page shows; a longer one has it in the export only. */
export const MAX_DAYS_ON_PAGE = 62;

/** The switches of the page, in order. */
export const SWITCHES = ['days', 'categories', 'products', 'logs'] as const;

/** A switch of the page. */
export type Switch = (typeof SWITCHES)[number];

/** Most customers one request can name. */
export const MAX_CUSTOMERS = 50;

/** Items of the answer, each with a title (`STATS.ADVANCED.ITEM.<id>`). */
export const ADVANCED_ITEMS = [
  'sales',
  'settlement',
  'covers',
  'tips',
  'discounts',
  'refunds',
  'canceled',
  'taxTotals',
  'taxReconciliation',
  'documentTypes',
  'paymentMethods',
  'paymentTypes',
  'channels',
  'rooms',
  'operatorsTakings',
  'operatorsSent',
  'operatorsTable',
  'operatorsDelivery',
  'devices',
  'tgm',
  'productKinds',
  'vat',
  'creditNotes',
  'deferredInvoices',
  'logs',
  'categories',
  'products',
] as const;

/** Measures of the answer, each with a name (`STATS.ADVANCED.MEASURE.<name>`). */
export const ADVANCED_MEASURES = [
  'revenue',
  'salesCount',
  'averageTicket',
  'covers',
  'averagePerCover',
  'tips',
  'tipsCount',
  'serviceCharge',
  'receiptDiscount',
  'lineDiscount',
  'discountLines',
  'discount',
  'discountedSales',
  'averageDiscount',
  'surcharge',
  'surchargeCount',
  'unpaid',
  'collected',
  'refundAmount',
  'refundCount',
  'canceledAmount',
  'canceledCount',
  'taxable',
  'tax',
  'cash',
  'electronic',
  'cheque',
  'tickets',
  'fidelityCredit',
  'paymentAmount',
  'quantity',
  'lineRevenue',
  'lineNet',
  'lineTax',
  'commission',
  'taxableDifference',
  'taxDifference',
  'creditNotesAmount',
  'creditNotesCount',
  'deferredInvoicesAmount',
  'deferredInvoicesCount',
  'logQuantityChanges',
  'logPriceChanges',
  'logDeletedProductsSentCount',
  'logDeletedProductsSentAmount',
  'logDeletedProductsUnsentCount',
  'logDeletedProductsUnsentAmount',
  'logDeletedTablesSentCount',
  'logDeletedTablesSentAmount',
  'logDeletedTablesUnsentCount',
  'logDeletedTablesUnsentAmount',
  'logDeletedTablesPrebillingAmount',
  'logDiscountOnTotal',
  'logDeliveryDeletedCount',
  'logDeliveryDeletedAmount',
  'logDeliveryDeletedProductsCount',
  'logDeliveryDeletedProductsAmount',
] as const;

/** The kinds of tobaccos, games and monopoly lines the report names. */
export const TGM_KINDS = ['tobacco', 'games', 'monopoly'] as const;

/** Measures that count things (the others are amounts in the currency of the group). */
export const ADVANCED_COUNT_MEASURES: ReadonlySet<string> = new Set([
  'salesCount',
  'covers',
  'tipsCount',
  'discountLines',
  'discountedSales',
  'surchargeCount',
  'refundCount',
  'canceledCount',
  'quantity',
  'creditNotesCount',
  'deferredInvoicesCount',
  'logQuantityChanges',
  'logPriceChanges',
  'logDeletedProductsSentCount',
  'logDeletedProductsUnsentCount',
  'logDeletedTablesSentCount',
  'logDeletedTablesUnsentCount',
  'logDeliveryDeletedCount',
  'logDeliveryDeletedProductsCount',
]);

/** The dimension of the rows of each item whose first column is the text of a dimension of the other pages. */
const ITEM_DIMENSION: Readonly<Partial<Record<string, StatsDimension>>> = {
  documentTypes: 'documentType',
  paymentMethods: 'paymentChannel',
  paymentTypes: 'paymentType',
  channels: 'orderChannel',
  operatorsTakings: 'operator',
  operatorsSent: 'sentBy',
  operatorsTable: 'operator',
  operatorsDelivery: 'operator',
  devices: 'device',
  productKinds: 'productKind',
  categories: 'category',
};

/** The days of a period a preset can be at most (a custom period is counted). */
const PRESET_DAYS: Readonly<Record<ServerPeriod, number>> = {
  today: 1,
  yesterday: 1,
  thisWeek: 7,
  lastWeek: 7,
  thisMonth: 31,
  previousMonth: 31,
  thisYear: 366,
};

/**
 * The most days the period of the filters can have: those of a custom range, or what a relative
 * period can reach. It decides whether the day-by-day detail fits the page.
 *
 * @param body The filters of the request.
 */
export function periodDays(body: StatsFilterBody): number {
  return body.period === undefined
    ? daysIn({ from: body.from!, to: body.to! })
    : PRESET_DAYS[body.period];
}

/** What the page needs to write the texts of the report. */
export interface ReportTexts {
  /** A text of the dictionary. */
  readonly t: (key: string, params?: Readonly<Record<string, string | number>>) => string;
  /** The text of a dimension value for a row, as the other pages write it. */
  readonly dimension: (
    dimension: StatsDimension,
    row: Record<string, string | number | null>,
  ) => string;
  readonly money: (value: number) => string;
  readonly quantity: (value: number) => string;
}

/** The text of a measure value: counts as quantities, the other measures as amounts. */
export function measureText(measure: string, value: number, texts: ReportTexts): string {
  return ADVANCED_COUNT_MEASURES.has(measure) ? texts.quantity(value) : texts.money(value);
}

/** The name of a measure, or the measure itself when this version does not know it. */
export function measureName(measure: string, texts: ReportTexts): string {
  return (ADVANCED_MEASURES as readonly string[]).includes(measure)
    ? texts.t(`STATS.ADVANCED.MEASURE.${measure}`)
    : measure;
}

/** The title of an item, or its id when this version does not know it. */
export function itemTitle(id: string, texts: ReportTexts): string {
  return (ADVANCED_ITEMS as readonly string[]).includes(id)
    ? texts.t(`STATS.ADVANCED.ITEM.${id}`)
    : id;
}

/** Items whose rows are by the value of a dimension (the others are one row of values, shown as measure and value). */
export const ROW_ITEMS: ReadonlySet<string> = new Set([
  'documentTypes',
  'paymentMethods',
  'paymentTypes',
  'channels',
  'rooms',
  'operatorsTakings',
  'operatorsSent',
  'operatorsTable',
  'operatorsDelivery',
  'devices',
  'tgm',
  'productKinds',
  'vat',
  'categories',
  'products',
]);

/** Dimensions whose values are codes: a row without a value has no text of its own. */
const CODED: ReadonlySet<StatsDimension> = new Set([
  'documentType',
  'paymentChannel',
  'orderChannel',
  'productKind',
]);

/** The text of a category row, indented by its depth in the path. */
function categoryText(row: ReportRow, texts: ReportTexts): string {
  const text = texts.dimension('category', { category: row.key, categoryLabel: row.label });
  return `${'\u2003'.repeat(row.level ?? 0)}${text}`;
}

/** The text of a product row: code and name, the "others" row and the one of the unallocated amounts. */
function productText(row: ReportRow, texts: ReportTexts): string {
  if (row.key === OTHERS) {
    return texts.t('STATS.OTHERS');
  }
  if (row.key === UNALLOCATED_PRODUCT) {
    return texts.dimension('product', { product: row.key });
  }
  const text = [row.code, row.name]
    .filter((part) => part !== null && part !== undefined && part !== '')
    .join(' - ');
  return text === '' ? (row.key ?? texts.t('STATS.ADVANCED.NONE')) : text;
}

/**
 * The text the first column of an item shows for a row: names from the database, the coded
 * values translated, the hidden users as "Operatore nascosto", the tax rates as percentages and
 * the values with none in the words of the other pages ("Senza operatore").
 *
 * @param item The item.
 * @param row Its row.
 * @param texts The texts.
 */
export function rowText(item: ReportItem, row: ReportRow, texts: ReportTexts): string {
  const key = row.key;
  if (row.hidden === true) {
    return texts.t('STATS.OPERATOR.HIDDEN_ONE');
  }
  switch (item.id) {
    case 'products':
      return productText(row, texts);
    case 'categories':
      return categoryText(row, texts);
    case 'rooms':
      return key === null
        ? texts.t('STATS.ADVANCED.ROOM_NONE')
        : (row.label ?? texts.t('STATS.ADVANCED.ROOM_DELETED'));
    case 'vat':
      return key === null ? texts.t('STATS.ADVANCED.NONE') : `${texts.quantity(Number(key))}%`;
    case 'tgm':
      return key !== null && (TGM_KINDS as readonly string[]).includes(key)
        ? texts.t(`STATS.ADVANCED.TGM.${key}`)
        : (key ?? texts.t('STATS.ADVANCED.NONE'));
    default: {
      const dimension = ITEM_DIMENSION[item.id];
      if (dimension === undefined || (key === null && CODED.has(dimension))) {
        return texts.t('STATS.ADVANCED.NONE');
      }
      return texts.dimension(dimension, { [dimension]: key, [`${dimension}Label`]: row.label });
    }
  }
}

/** A table of an item, every cell already text. */
export interface ItemTable {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

/**
 * The table of an item: an item of one row of values is "Voce" and "Valore" (one line per
 * measure); an item by a dimension has a line per value and a column per measure.
 *
 * @param item The item.
 * @param texts The texts.
 */
export function itemTable(item: ReportItem, texts: ReportTexts): ItemTable {
  if (!ROW_ITEMS.has(item.id)) {
    const values = item.rows[0]?.values ?? {};
    return {
      headers: [texts.t('STATS.ADVANCED.ITEM_COLUMN'), texts.t('STATS.ADVANCED.VALUE_COLUMN')],
      rows: item.columns.map((measure) => [
        measureName(measure, texts),
        measureText(measure, values[measure] ?? 0, texts),
      ]),
    };
  }
  return {
    headers: [
      texts.t(`STATS.ADVANCED.ROW.${item.id}`),
      ...item.columns.map((measure) => measureName(measure, texts)),
    ],
    rows: item.rows.map((row) => [
      rowText(item, row, texts),
      ...item.columns.map((measure) => measureText(measure, row.values[measure] ?? 0, texts)),
    ]),
  };
}
