import { httpResource } from '@angular/common/http';
import { computed, inject, Injectable } from '@angular/core';
import { ApiData } from '../../core/api/api.types';
import { formatDate, formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE, Language } from '../../core/i18n/language';
import { StatsFilters } from './stats-filters';
import { DayRange } from './stats-period';
import { OTHERS, StatsDimension, StatsMeasure, StatsRow } from './stats.types';

/** Currency used until the one of the group is known. */
const DEFAULT_CURRENCY = 'EUR';

/**
 * An amount in currency units (the statistics speak in euros, not cents) with `Intl`.
 *
 * @param value The amount.
 * @param currency ISO 4217 code.
 * @param language Language of the output.
 */
export function formatStatsMoney(value: number, currency: string, language: Language): string {
  return formatNumber(value, language, { style: 'currency', currency });
}

/**
 * A quantity with `Intl`: whole numbers stay whole, fractions (weights, shares of a split bill)
 * show up to three digits.
 *
 * @param value The quantity.
 * @param language Language of the output.
 */
export function formatStatsQuantity(value: number, language: Language): string {
  return formatNumber(value, language, { maximumFractionDigits: 3 });
}

/**
 * A ratio as a percentage with `Intl` (`0.125` is "12,5%").
 *
 * @param ratio The ratio, 1 being 100%.
 * @param language Language of the output.
 */
export function formatStatsPercent(ratio: number, language: Language): string {
  return formatNumber(ratio, language, { style: 'percent', maximumFractionDigits: 1 });
}

/** Measures that count things (sales, covers, documents); every other measure is an amount. */
export const COUNT_MEASURES: ReadonlySet<StatsMeasure> = new Set<StatsMeasure>([
  'salesCount',
  'refundCount',
  'canceledCount',
  'covers',
  'paymentAnomalies',
  'quantity',
  'tipsCount',
  'discountedSales',
  'surchargeCount',
  'creditNotesCount',
  'deferredInvoicesCount',
  'invoicePaymentCount',
  'invoiceCount',
  'customersCount',
  'winsCount',
  'logQuantityChanges',
  'logPriceChanges',
  'logDeletedProductsSentCount',
  'logDeletedProductsUnsentCount',
  'logDeletedTablesSentCount',
  'logDeletedTablesUnsentCount',
]);

/**
 * Measures that are not sums (averages and distinct counts): their total is not the sum of the
 * rows, so a row has no share of it.
 */
export const NON_ADDITIVE_MEASURES: ReadonlySet<StatsMeasure> = new Set<StatsMeasure>([
  'averageTicket',
  'averagePerCover',
  'averageCost',
  'simpleCost',
  'averageDiscount',
  'customersCount',
]);

/** Dimensions whose values are codes of the server, with the values it can answer (each has a text in the dictionary). */
export const CODED_DIMENSIONS = {
  documentType: ['receipt', 'invoice', 'charge', 'quote', 'other'],
  paymentChannel: ['cash', 'electronic', 'cheque', 'tickets', 'unpaid', 'fidelityCredit'],
  orderChannel: [
    'counter',
    'table',
    'reservation',
    'delivery',
    'pickup',
    'eatHere',
    'deliveryOther',
  ],
  /** The type written on the delivery of an order (the ones the till writes; any other shows as it is). */
  orderType: ['delivery', 'pickup', 'eatHere'],
  weekday: ['1', '2', '3', '4', '5', '6', '7'],
  /** The payment methods of the electronic invoice (FatturaPA `ModalitaPagamento`). */
  invoicePaymentMethod: Array.from(
    { length: 23 },
    (_, index) => `MP${String(index + 1).padStart(2, '0')}`,
  ),
  /** The invoice types with their own text (the others show their `TDxx` code). */
  invoiceType: ['TD01', 'TD24'],
  /** The kind of a product, from the deepest category of its path that has one. */
  productKind: ['food', 'beverage', 'other'],
  /** The types of a product: the tobaccos, games and monopoly, and the ones a TGM category also holds. */
  productType: ['tobaccos', 'games', 'monopoly', 'product', 'service', 'exempt'],
} as const satisfies Partial<Record<StatsDimension, readonly string[]>>;

/** The dimensions of {@link CODED_DIMENSIONS}. */
export type CodedDimension = keyof typeof CODED_DIMENSIONS;

/** Value of the `product` dimension of the row that holds what could not be spread on products. */
export const UNALLOCATED_PRODUCT = 'code:000-unallocated';

/** Value of the `customer` dimension of the sales that carry a copy of a customer without an id (created at the till). */
export const UNREGISTERED_CUSTOMER = 'unregistered';

/** The row that sums up the operators hidden from the statistics (see `TableSection.hidden`). */
export const HIDDEN_OPERATORS = '__hidden__';

/**
 * A column computed from the measures of its row: `of` over `per` (a ratio the server does not
 * answer), or over `per` plus `plus` (the discount rate is the discount over what was sold before
 * it: the sold plus the discount). A ratio of a sum is only on the page: the file cannot say it.
 */
export interface DerivedColumn {
  readonly of: StatsMeasure;
  readonly per: StatsMeasure;
  readonly plus?: StatsMeasure;
  readonly kind: 'money' | 'percent';
}

/** The computed columns: averages per unit, the effective commission and the margins as percentages. */
export const DERIVED_COLUMNS = {
  averagePrice: { of: 'lineRevenue', per: 'quantity', kind: 'money' },
  averageTip: { of: 'tips', per: 'tipsCount', kind: 'money' },
  commissionRate: { of: 'commission', per: 'lineNet', kind: 'percent' },
  marginAveragePct: { of: 'marginAverage', per: 'lineNetWithAverageCost', kind: 'percent' },
  marginSimplePct: { of: 'marginSimple', per: 'lineNetWithSimpleCost', kind: 'percent' },
  averageElectronic: { of: 'electronic', per: 'salesCount', kind: 'money' },
  unpaidShare: { of: 'unpaid', per: 'revenue', kind: 'percent' },
  anomalyShare: { of: 'paymentAnomalies', per: 'salesCount', kind: 'percent' },
  discountRate: { of: 'discount', per: 'revenue', plus: 'discount', kind: 'percent' },
} as const satisfies Record<string, DerivedColumn>;

/** A computed column of {@link DERIVED_COLUMNS}. */
export type DerivedKey = keyof typeof DERIVED_COLUMNS;

/**
 * How a measure whose cost is known for only some of the lines is written: a dash when none has
 * it (`emptyWhen` is 0), and " (parziale)" when the cost base is below the whole net.
 */
export interface MeasureOptions {
  readonly emptyWhen: StatsMeasure;
  readonly partialWhen: { readonly base: StatsMeasure; readonly whole: StatsMeasure };
}

/** The margins, which need a cost: the file carries the same options. */
export const MEASURE_OPTIONS: Partial<Record<StatsMeasure, MeasureOptions>> = {
  marginAverage: {
    emptyWhen: 'lineNetWithAverageCost',
    partialWhen: { base: 'lineNetWithAverageCost', whole: 'lineNet' },
  },
  marginSimple: {
    emptyWhen: 'lineNetWithSimpleCost',
    partialWhen: { base: 'lineNetWithSimpleCost', whole: 'lineNet' },
  },
};

/** Text of a value that cannot be computed (no quantity, no cost). */
const NOT_AVAILABLE = '–';

/** Tolerance, in currency units, under which a cost base counts as the whole net (rounding of the cents). */
export const COVERAGE_TOLERANCE = 0.005;

/**
 * Numbers and labels of the statistics in the language of the user and the currency of the group
 * (its first one, read once). Provided by the shell of the section, next to {@link StatsFilters}.
 */
@Injectable()
export class StatsFormat {
  private readonly i18n = inject(I18nService);
  private readonly filters = inject(StatsFilters);
  private readonly currencies = httpResource<ApiData<{ code: string }[]>>(() => {
    const groupId = this.filters.groupId();
    return groupId === null
      ? undefined
      : `/v1/groups/${encodeURIComponent(groupId)}/lookup/currencies`;
  });

  private readonly language = computed(() => this.i18n.language() ?? DEFAULT_LANGUAGE);
  /** Currency of the group (the first of its list), euros until it is known. */
  readonly currency = computed(() =>
    this.currencies.hasValue()
      ? (this.currencies.value().data[0]?.code ?? DEFAULT_CURRENCY)
      : DEFAULT_CURRENCY,
  );

  /** An amount, in the currency of the group. */
  readonly money = (value: number): string =>
    formatStatsMoney(value, this.currency(), this.language());
  /** A quantity. */
  readonly quantity = (value: number): string => formatStatsQuantity(value, this.language());
  /** A ratio between two shares (the lift of a pair), always with two decimals. */
  readonly ratio = (value: number): string =>
    formatNumber(value, this.language(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  /** A ratio as a percentage. */
  readonly percent = (ratio: number): string => formatStatsPercent(ratio, this.language());
  /** The decimal separator of the language of the user (the one a CSV of the page writes numbers with). */
  readonly decimalSeparator = computed(() =>
    formatNumber(1.5, this.language(), { minimumFractionDigits: 1 }).replace(/\d/g, ''),
  );

  /**
   * The text of a dimension value for a row: the "others" row is translated, the others are shown
   * as they are (a name from the server's `<dimension>Label`, or the value itself).
   *
   * @param value Value of the dimension.
   * @param label Its name, when the server gave one.
   */
  label(value: string, label?: string | null): string {
    return value === OTHERS ? this.i18n.t('STATS.OTHERS') : (label ?? value);
  }

  /**
   * The text of a measure: counts as quantities, every other measure as an amount in the currency
   * of the group.
   *
   * @param measure The measure.
   * @param value Its value.
   */
  measure(measure: StatsMeasure, value: number): string {
    return COUNT_MEASURES.has(measure) ? this.quantity(value) : this.money(value);
  }

  /**
   * The text of a computed column for a row (or the totals): the ratio of its measures, a dash
   * when there is nothing to divide by (no sales, no sold and no discount).
   *
   * @param key The computed column.
   * @param read Reads a measure of the row (0 when it has none).
   */
  derived(key: DerivedKey, read: (measure: StatsMeasure) => number): string {
    const column: DerivedColumn = DERIVED_COLUMNS[key];
    const base = read(column.per) + (column.plus === undefined ? 0 : read(column.plus));
    if (base === 0) {
      return NOT_AVAILABLE;
    }
    const ratio = read(column.of) / base;
    return column.kind === 'money' ? this.money(ratio) : this.percent(ratio);
  }

  /**
   * The text of a measure that has options (a margin): a dash when no line has the cost, the
   * amount, and the mark "parziale" when the cost is known for part of the net.
   *
   * @param measure A measure of {@link MEASURE_OPTIONS}.
   * @param options Its options.
   * @param read Reads a measure of the row (0 when it has none).
   */
  measureWith(
    measure: StatsMeasure,
    options: MeasureOptions,
    read: (measure: StatsMeasure) => number,
  ): string {
    if (read(options.emptyWhen) === 0) {
      return NOT_AVAILABLE;
    }
    const text = this.measure(measure, read(measure));
    const { base, whole } = options.partialWhen;
    return read(base) < read(whole) - COVERAGE_TOLERANCE
      ? `${text} (${this.i18n.t('STATS.PARTIAL')})`
      : text;
  }

  /**
   * The text of a code of the server (a document type, a payment channel): its translation, or
   * the code itself when it is one this version does not know.
   *
   * @param dimension The dimension the code belongs to.
   * @param value The code.
   */
  code(dimension: CodedDimension, value: string): string {
    return (CODED_DIMENSIONS[dimension] as readonly string[]).includes(value)
      ? this.i18n.t(`STATS.CODE.${dimension}.${value}`)
      : value;
  }

  /** First day of a week of a series by week: its Monday, or the first day of the period when that is later. */
  private weekStart(monday: string): string {
    const from = this.filters.resolved()?.from;
    return from !== undefined && from > monday ? from : monday;
  }

  /**
   * A day `YYYY-MM-DD` as day and month ("24/11").
   *
   * @param day The day.
   */
  dayMonth(day: string): string {
    return formatDate(`${day}T00:00:00Z`, this.language(), {
      day: '2-digit',
      month: '2-digit',
      timeZone: 'UTC',
    });
  }

  /**
   * A period of days: one day as weekday, day and month ("mar 24/11"), more days as "dal 01/11 al
   * 30/11", with the years when the period spans two ("dal 01/12/2025 al 30/11/2026").
   *
   * @param range First and last day.
   */
  range(range: DayRange): string {
    return range.from === range.to
      ? this.weekdayDay(range.from)
      : this.i18n.t('STATS.COMPARISON.RANGE', {
          from: this.rangeDay(range.from, range),
          to: this.rangeDay(range.to, range),
        });
  }

  /** An end of a period: day and month, with the year too when the period spans two years (a year long period and the one before it would read the same). */
  private rangeDay(day: string, range: DayRange): string {
    if (range.from.slice(0, 4) === range.to.slice(0, 4)) {
      return this.dayMonth(day);
    }
    return formatDate(`${day}T00:00:00Z`, this.language(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'UTC',
    });
  }

  /** A month `YYYY-MM` as its short name and year ("Nov 2026"). */
  private month(value: string): string {
    const text = formatDate(`${value}-01T00:00:00Z`, this.language(), {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  /**
   * A day `YYYY-MM-DD` as weekday, day and month ("mar 24/11"), for the period a comparison
   * refers to.
   *
   * @param day The day.
   */
  weekdayDay(day: string): string {
    return formatDate(`${day}T00:00:00Z`, this.language(), {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      timeZone: 'UTC',
    });
  }

  /**
   * The time of day of an instant in a time zone ("15:02").
   *
   * @param instant ISO instant.
   * @param timeZone IANA time zone of the store.
   */
  time(instant: string, timeZone: string): string {
    return formatDate(instant, this.language(), { hour: '2-digit', minute: '2-digit', timeZone });
  }

  /** The text of the type of a specific payment: cash and electronic are translated, any other type shows as it is. */
  private specificType(type: string): string {
    return type === 'cash' || type === 'electronic'
      ? this.i18n.t(`STATS.CODE.paymentChannel.${type}`)
      : type;
  }

  /**
   * The text a row shows for one of its dimensions: names and codes translated, hours as `HH:00`,
   * days as dates, and the "others" row as such. A payment channel (`paymentType`) has the name
   * of the current configuration of the store: an id without one is a deleted channel, no id at
   * all means the sale had none.
   *
   * @param dimension The dimension.
   * @param row The row of the answer.
   */
  dimension(dimension: StatsDimension, row: StatsRow): string {
    const value = row[dimension] ?? null;
    const label = row[`${dimension}Label`];
    const name = typeof label === 'string' ? label : undefined;
    if (value === OTHERS) {
      return this.i18n.t('STATS.OTHERS');
    }
    switch (dimension) {
      case 'documentType':
      case 'paymentChannel':
      case 'orderChannel':
      case 'weekday':
      case 'invoiceType':
      case 'productKind':
        return this.code(dimension, String(value));
      case 'category':
      case 'rootCategory':
        // A category that is not in the catalog any more has no name.
        return value === null
          ? this.i18n.t('STATS.CATEGORY.NONE')
          : (name ?? this.i18n.t('STATS.CATEGORY.DELETED'));
      case 'department':
        return value === null ? this.i18n.t('STATS.DEPARTMENT.NONE') : (name ?? String(value));
      case 'product': {
        if (value === UNALLOCATED_PRODUCT) {
          return this.i18n.t('STATS.PRODUCT.UNALLOCATED');
        }
        const productName = row['productName'];
        return typeof productName === 'string' && productName !== ''
          ? productName
          : this.label(String(value ?? ''), name);
      }
      case 'operator':
      case 'sentBy':
        if (value === HIDDEN_OPERATORS) {
          return this.i18n.t('STATS.OPERATOR.HIDDEN');
        }
        if (value === null) {
          return this.i18n.t('STATS.OPERATOR.NONE');
        }
        return name ?? this.i18n.t('STATS.OPERATOR.DELETED');
      case 'deliveryUser':
        if (value === HIDDEN_OPERATORS) {
          return this.i18n.t('STATS.OPERATOR.HIDDEN');
        }
        if (value === null) {
          return this.i18n.t('STATS.DELIVERY_USER.NONE');
        }
        return name ?? this.i18n.t('STATS.OPERATOR.DELETED');
      case 'orderType':
        return value === null
          ? this.i18n.t('STATS.ORDER_TYPE.NONE')
          : this.code(dimension, String(value));
      case 'productType':
        return value === null
          ? this.i18n.t('STATS.PRODUCT_TYPE.OTHER')
          : this.code(dimension, String(value));
      case 'customer':
        if (value === null) {
          return this.i18n.t('STATS.CUSTOMER.NONE');
        }
        if (value === UNREGISTERED_CUSTOMER) {
          return this.i18n.t('STATS.CUSTOMER.UNREGISTERED');
        }
        return name ?? this.i18n.t('STATS.CUSTOMER.UNNAMED');
      case 'winProduct':
        return value === null
          ? this.i18n.t('STATS.WIN_PRODUCT.NONE')
          : (name ?? this.i18n.t('STATS.WIN_PRODUCT.DELETED'));
      case 'invoicePaymentMethod':
        return value === null
          ? this.i18n.t('STATS.INVOICE_METHOD.NONE')
          : this.code(dimension, String(value));
      case 'room':
        return value === null ? this.i18n.t('STATS.ROOM.NONE') : (name ?? String(value));
      case 'timeSlot':
        return value === null ? this.i18n.t('STATS.TIME_SLOT.OUTSIDE') : String(value);
      case 'device':
        return value === null ? this.i18n.t('STATS.DEVICE.NONE') : (name ?? String(value));
      case 'posTerminal':
        return value === null
          ? this.i18n.t('STATS.POS_TERMINAL.NONE')
          : (name ?? this.i18n.t('STATS.POS_TERMINAL.UNNAMED', { id: String(value) }));
      case 'specificPayment': {
        const type = row['specificPaymentType'];
        const text = this.label(String(value ?? ''), name);
        return typeof type === 'string' && type !== ''
          ? `${text} (${this.specificType(type)})`
          : text;
      }
      case 'paymentType':
        return value === null
          ? this.i18n.t('STATS.PAYMENT_TYPE.NONE')
          : (name ?? this.i18n.t('STATS.PAYMENT_TYPE.DELETED'));
      case 'hour':
        return `${String(value).padStart(2, '0')}:00`;
      case 'week':
        return this.i18n.t('STATS.WEEK.FROM', {
          day: this.dayMonth(this.weekStart(String(value))),
        });
      case 'month':
        return this.month(String(value));
      case 'day':
        return formatDate(`${String(value)}T00:00:00Z`, this.language(), {
          dateStyle: 'medium',
          timeZone: 'UTC',
        });
      default:
        return this.label(String(value ?? ''), name);
    }
  }
}
