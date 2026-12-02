import type { QueryMeta } from '../semantic/execute.ts';
import type { QueryRequest } from '../semantic/query.schema.ts';
import type { CellKind, ReportHeaderLine } from './model.ts';

/** The languages the service has texts for; any other language uses {@link FALLBACK_LANGUAGE}. */
export type DictionaryLanguage = 'it' | 'en';

/** The language used for the texts when the language of the request has no dictionary. */
export const FALLBACK_LANGUAGE: DictionaryLanguage = 'en';

/** The texts the service writes by itself in a report. */
export interface Dictionary {
  readonly total: string;
  readonly others: string;
  readonly none: string;
  readonly period: string;
  readonly hours: string;
  readonly places: string;
  readonly allPlaces: (count: number) => string;
  readonly andMore: (count: number) => string;
  readonly timezone: string;
  readonly generated: (date: string) => string;
  readonly page: (page: number, pages: number) => string;
  readonly truncatedNote: string;
  readonly categories: string;
  readonly operators: string;
  readonly sentBy: string;
  readonly customers: string;
  readonly freeProduct: string;
  readonly freeOnly: string;
  readonly freeExcluded: string;
  readonly tgm: string;
  readonly tgmOnly: string;
  readonly deletedUser: string;
  readonly partial: string;
}

const DICTIONARIES: Readonly<Record<DictionaryLanguage, Dictionary>> = {
  it: {
    total: 'Totale',
    others: 'Altri',
    none: '(nessuno)',
    period: 'Periodo',
    hours: 'Orario',
    places: 'Punti vendita',
    allPlaces: (count) => `Tutti (${String(count)})`,
    andMore: (count) => `e altri ${String(count)}`,
    timezone: 'Fuso orario',
    generated: (date) => `Generato il ${date}`,
    page: (page, pages) => `Pagina ${String(page)} di ${String(pages)}`,
    truncatedNote: 'Le righe oltre il limite sono sommate in «Altri».',
    categories: 'Categorie',
    operators: 'Operatori',
    sentBy: 'Inviato da',
    customers: 'Clienti',
    freeProduct: 'Prodotti a prezzo libero',
    freeOnly: 'solo',
    freeExcluded: 'esclusi',
    tgm: 'Filtro',
    tgmOnly: 'solo tabacchi, giochi e monopolio',
    deletedUser: 'Utente eliminato',
    partial: 'parziale',
  },
  en: {
    total: 'Total',
    others: 'Others',
    none: '(none)',
    period: 'Period',
    hours: 'Hours',
    places: 'Places',
    allPlaces: (count) => `All (${String(count)})`,
    andMore: (count) => `and ${String(count)} more`,
    timezone: 'Time zone',
    generated: (date) => `Generated on ${date}`,
    page: (page, pages) => `Page ${String(page)} of ${String(pages)}`,
    truncatedNote: 'The rows beyond the limit are summed in “Others”.',
    categories: 'Categories',
    operators: 'Operators',
    sentBy: 'Sent by',
    customers: 'Customers',
    freeProduct: 'Free-price products',
    freeOnly: 'only',
    freeExcluded: 'excluded',
    tgm: 'Filter',
    tgmOnly: 'tobacco, games and monopoly only',
    deletedUser: 'Deleted user',
    partial: 'partial',
  },
};

/**
 * The dictionary of a language.
 *
 * @param lang Two-letter language of the request.
 * @returns The dictionary of `lang`, or the English one when there is none.
 */
export function dictionaryOf(lang: string): Dictionary {
  return lang === 'it' ? DICTIONARIES.it : DICTIONARIES.en;
}

const COUNT_MEASURES: readonly string[] = ['salesCount', 'tipsCount', 'refundCount', 'canceledCount', 'covers', 'paymentAnomalies', 'discountedSales', 'surchargeCount', 'creditNotesCount', 'deferredInvoicesCount', 'invoiceCount', 'invoicePaymentCount', 'customersCount', 'winsCount', 'logQuantityChanges', 'logPriceChanges', 'logDeletedProductsSentCount', 'logDeletedProductsUnsentCount', 'logDeletedTablesSentCount', 'logDeletedTablesUnsentCount', 'logDeliveryDeletedCount', 'logDeliveryDeletedProductsCount'];

/**
 * How the values of a measure are written: a number of things (`count`), a quantity of products (`quantity`) or an amount of money.
 *
 * @param measure Name of a measure of the catalog.
 * @returns The kind of its cells.
 */
export function measureKind(measure: string): Exclude<CellKind, 'text'> {
  if (COUNT_MEASURES.includes(measure)) {
    return 'count';
  }
  return measure === 'quantity' ? 'quantity' : 'amount';
}

/** The `Intl` formatting of a language. */
export interface Formatting {
  readonly lang: string;
  readonly dictionary: Dictionary;
  /** Formats a number as a kind of cell (grouping, fixed fraction digits). */
  readonly number: (kind: Exclude<CellKind, 'text'>, value: number) => string;
  /** The decimal separator of the language. */
  readonly decimalSeparator: string;
  /** A day `YYYY-MM-DD` as a short date of the language; any other text comes back as it is. */
  readonly date: (day: string) => string;
  /**
   * The text of a dimension value in a row.
   *
   * @param dimension Name of the dimension.
   * @param row The row of the result.
   * @param values The texts the client gave to raw values, when any.
   * @param isOthers Whether the row is the `__others__` one.
   * @param none The text the client gave to a null value, when any (else the generic one of the language).
   * @param unnamed The text the client gave to a value that is not null but has no `values` entry and no label (so a raw id is never printed), when any.
   */
  readonly dimension: (dimension: string, row: Readonly<Record<string, unknown>>, values: Readonly<Record<string, string>> | undefined, isOthers: boolean, none?: string, unnamed?: string) => string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Builds the formatting of a language: numbers, dates and the text of the dimension values (`values` of the client, else the name the
 * database gave, else the raw value written by the rules of the dimension).
 *
 * @param lang Two-letter language of the request.
 * @returns The formatting.
 */
export function createFormatting(lang: string): Formatting {
  const dictionary = dictionaryOf(lang);
  const numbers = {
    amount: new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    count: new Intl.NumberFormat(lang, { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
    quantity: new Intl.NumberFormat(lang, { minimumFractionDigits: 0, maximumFractionDigits: 3 }),
  };
  const dates = new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeZone: 'UTC' });
  const weekdays = new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' });
  const date = (day: string): string => (DAY.test(day) ? dates.format(new Date(`${day}T00:00:00Z`)) : day);
  return {
    lang,
    dictionary,
    number: (kind, value) => numbers[kind].format(value),
    decimalSeparator: (numbers.amount.formatToParts(1.1).find((part) => part.type === 'decimal') as Intl.NumberFormatPart).value,
    date,
    dimension(dimension, row, values, isOthers, none, unnamed) {
      if (isOthers) {
        return dictionary.others;
      }
      const raw = row[dimension];
      if (raw === null || raw === undefined) {
        return none ?? dictionary.none;
      }
      const key = String(raw);
      if (values !== undefined && Object.hasOwn(values, key)) {
        return values[key] as string;
      }
      const label = row[`${dimension}Label`];
      if (typeof label === 'string') {
        return label;
      }
      if (unnamed !== undefined) {
        return unnamed;
      }
      if (dimension === 'day') {
        return date(key);
      }
      if (dimension === 'hour') {
        return `${key.padStart(2, '0')}:00`;
      }
      if (dimension === 'weekday') {
        // 2024-01-01 is a Monday: ISO weekday n is the n-th of January 2024.
        return weekdays.format(new Date(Date.UTC(2024, 0, Number(raw))));
      }
      return key;
    },
  };
}

/**
 * The "generated" text of a report.
 *
 * @param formatting The formatting of the report.
 * @param nowMs Current time in milliseconds.
 * @param timeZone Time zone of the report.
 * @returns For example `Generato il 30/11/26, 15:04`.
 */
export function generatedText(formatting: Formatting, nowMs: number, timeZone: string): string {
  const stamp = new Intl.DateTimeFormat(formatting.lang, { dateStyle: 'short', timeStyle: 'short', timeZone }).format(new Date(nowMs));
  return formatting.dictionary.generated(stamp);
}

/** Most place names written in the header before "and N more". */
export const MAX_HEADER_PLACES = 10;

/**
 * The header lines of a report, built from the validated request and the answer of the query, never from text of the client: the
 * period (the accounting days resolved by the query, those of the first place for a relative period), the hours when the request narrowed them, the places read, and the time zone (the modality UM is never mentioned).
 *
 * @param formatting The formatting of the report.
 * @param request The validated query of the export.
 * @param meta The meta of the answer.
 * @returns The lines, in order.
 */
export function headerLines(formatting: Formatting, request: QueryRequest, meta: QueryMeta): ReportHeaderLine[] {
  const { dictionary } = formatting;
  const lines: ReportHeaderLine[] = [{ label: dictionary.period, value: `${formatting.date(meta.period.from)}–${formatting.date(meta.period.to)}` }];
  if (request.fromTime !== undefined || request.toTime !== undefined) {
    lines.push({ label: dictionary.hours, value: `${request.fromTime ?? '…'}–${request.toTime ?? '…'}` });
  }
  const names = meta.places.map((place) => place.name ?? place.id);
  const shown = names.slice(0, MAX_HEADER_PLACES).join(', ');
  const rest = names.length - MAX_HEADER_PLACES;
  lines.push({
    label: dictionary.places,
    value: request.places === undefined ? dictionary.allPlaces(names.length) : rest > 0 ? `${shown}, ${dictionary.andMore(rest)}` : shown,
  });
  lines.push({ label: dictionary.timezone, value: meta.timezone });
  const { filters } = meta;
  if (filters !== undefined) {
    const list = (label: string, values: readonly string[] | undefined): void => {
      if (values !== undefined) {
        const more = values.length - MAX_HEADER_PLACES;
        const shown = values.slice(0, MAX_HEADER_PLACES).join(', ');
        lines.push({ label, value: more > 0 ? `${shown}, ${dictionary.andMore(more)}` : shown });
      }
    };
    const users = (values: ReadonlyArray<string | null> | undefined): string[] | undefined => values?.map((name) => name ?? dictionary.deletedUser);
    list(dictionary.categories, filters.categories);
    list(dictionary.operators, users(filters.operators));
    list(dictionary.sentBy, users(filters.sentBy));
    if (filters.customers !== undefined) {
      // only how many: a customer is never named in a header
      lines.push({ label: dictionary.customers, value: String(filters.customers) });
    }
    if (filters.freeProduct !== undefined) {
      lines.push({ label: dictionary.freeProduct, value: filters.freeProduct === 'only' ? dictionary.freeOnly : dictionary.freeExcluded });
    }
    if (filters.tgm === true) {
      lines.push({ label: dictionary.tgm, value: dictionary.tgmOnly });
    }
  }
  return lines;
}
