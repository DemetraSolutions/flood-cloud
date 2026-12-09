import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { DASH, formatAmount, formatQuantity } from '../documents/documents-format';
import { AnomalyKind, Block, INVOICE_KEYS, InvoiceBucket, InvoiceKey, NumberRange, PlaceReport, VatLine } from './receipts-invoices.types';

/** A cell of the table of a place: the text and, when there is one, a short note under it. */
export interface Cell {
  readonly text: string;
  readonly note: string | null;
}

/** A column of the table. */
export interface Column {
  readonly key: string;
  readonly label: string;
}

/** A group of columns under one heading (the block of the receipts, the VAT, the invoices…). */
export interface ColumnGroup {
  readonly key: string;
  readonly label: string;
  readonly columns: readonly Column[];
}

/** Dictionary suffix of every kind of anomaly (`RECEIPTS_INVOICES.ANOMALY.<suffix>.TITLE` and `.TEXT`). */
export const ANOMALY_SUFFIX: Readonly<Record<AnomalyKind, string>> = {
  duplicate: 'DUPLICATE',
  unreliable: 'UNRELIABLE',
  amountFromDetails: 'AMOUNT_FROM_DETAILS',
  totalsFromDetails: 'TOTALS_FROM_DETAILS',
  noReceipts: 'NO_RECEIPTS',
};

/** The key of a line of VAT: the nature when there is one, else the rate, else the unknown rate. */
export function vatKey(line: Pick<VatLine, 'rate' | 'nature'>): string {
  if (line.nature !== null) {
    return `nature:${line.nature}`;
  }
  return line.rate === null ? 'rate:?' : `rate:${String(line.rate)}`;
}

function rank(line: Pick<VatLine, 'rate' | 'nature'>): number {
  return line.nature !== null ? 1 : line.rate === null ? 2 : 0;
}

/** The order of the VAT columns: the rates from the highest, the natures by name, the unknown rate. */
export function compareVat(a: Pick<VatLine, 'rate' | 'nature'>, b: Pick<VatLine, 'rate' | 'nature'>): number {
  if (rank(a) !== rank(b)) {
    return rank(a) - rank(b);
  }
  if (a.nature !== null && b.nature !== null) {
    return a.nature < b.nature ? -1 : a.nature > b.nature ? 1 : 0;
  }
  return (b.rate ?? 0) - (a.rate ?? 0);
}

/**
 * The VAT columns of a place: every rate or nature that appears in any of its days or in its totals, in order.
 *
 * @param place The place.
 * @returns One line for each column (the amounts are not meaningful).
 */
export function vatColumnsOf(place: PlaceReport): VatLine[] {
  const known = new Map<string, VatLine>();
  for (const block of [...place.days, place.totals]) {
    for (const line of block.rt.vat) {
      known.set(vatKey(line), line);
    }
  }
  return [...known.values()].sort(compareVat);
}

/**
 * The text of a rate or nature: `22%`, `N6`, or the "no rate" label.
 *
 * @param i18n Translation service.
 * @param line The line.
 */
export function vatLabel(i18n: I18nService, line: Pick<VatLine, 'rate' | 'nature'>): string {
  if (line.nature !== null) {
    return line.nature;
  }
  return line.rate === null ? i18n.t('RECEIPTS_INVOICES.NO_RATE') : `${formatQuantity(i18n, line.rate)}%`;
}

/**
 * An amount in cents as currency.
 *
 * @param i18n Translation service.
 * @param cents The amount in cents.
 * @param currency ISO 4217 code.
 * @param blankZero Show the dash instead of a zero (the detail columns).
 */
export function money(i18n: I18nService, cents: number, currency: string, blankZero = false): string {
  return blankZero && cents === 0 ? DASH : formatAmount(i18n, cents / 100, currency);
}

/**
 * A day (`YYYY-MM-DD`) as the weekday and the date, always the same calendar day whatever the time zone of the browser.
 *
 * @param i18n Translation service.
 * @param day The day.
 */
export function dayText(i18n: I18nService, day: string): string {
  return formatDate(`${day}T00:00:00Z`, i18n.language() ?? DEFAULT_LANGUAGE, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** The dictionary key of the label of a type of invoice. */
export function invoiceTypeKey(key: InvoiceKey): string {
  return `RECEIPTS_INVOICES.TYPE.${key.replace('-', '_').toUpperCase()}`;
}

/**
 * The groups of columns of the table of a place, in the order of {@link cellsOf}.
 *
 * @param i18n Translation service.
 * @param vat The VAT columns of the place.
 */
export function columnGroups(i18n: I18nService, vat: readonly VatLine[]): ColumnGroup[] {
  const col = (key: string): string => i18n.t(`RECEIPTS_INVOICES.COL.${key}`);
  return [
    {
      key: 'rt',
      label: i18n.t('RECEIPTS_INVOICES.GROUP.RT'),
      columns: [
        { key: 'gross', label: col('GROSS') },
        { key: 'canceled', label: col('CANCELED') },
        { key: 'refunded', label: col('REFUNDED') },
        { key: 'net', label: col('NET') },
        { key: 'receipts', label: col('RECEIPTS') },
      ],
    },
    {
      key: 'vat',
      label: i18n.t('RECEIPTS_INVOICES.GROUP.VAT'),
      columns: vat.flatMap((line) => [
        { key: `${vatKey(line)}:taxable`, label: i18n.t('RECEIPTS_INVOICES.COL.TAXABLE', { rate: vatLabel(i18n, line) }) },
        { key: `${vatKey(line)}:tax`, label: i18n.t('RECEIPTS_INVOICES.COL.TAX', { rate: vatLabel(i18n, line) }) },
      ]),
    },
    {
      key: 'other',
      label: i18n.t('RECEIPTS_INVOICES.GROUP.OTHER'),
      columns: [
        { key: 'unallocated', label: col('UNALLOCATED') },
        { key: 'invoicedReceipts', label: col('INVOICED_RECEIPTS') },
      ],
    },
    {
      key: 'invoices',
      label: i18n.t('RECEIPTS_INVOICES.GROUP.INVOICES'),
      columns: [
        ...INVOICE_KEYS.map((key) => ({ key, label: i18n.t(invoiceTypeKey(key)) })),
        { key: 'invoicesTotal', label: col('INVOICES_TOTAL') },
        { key: 'creditNotes', label: col('CREDIT_NOTES') },
      ],
    },
    { key: 'combined', label: i18n.t('RECEIPTS_INVOICES.GROUP.COMBINED'), columns: [{ key: 'combinedTotal', label: col('COMBINED') }] },
  ];
}

/**
 * The cells of a day, of the totals of a place or of the whole report, in the order of {@link columnGroups}.
 *
 * @param i18n Translation service.
 * @param block The figures.
 * @param vat The VAT columns of the table.
 * @param currency ISO 4217 code.
 */
export function cellsOf(i18n: I18nService, block: Block, vat: readonly VatLine[], currency: string): Cell[] {
  const plain = (cents: number, blankZero = false): Cell => ({ text: money(i18n, cents, currency, blankZero), note: null });
  const bucket = (value: InvoiceBucket): Cell => ({
    text: money(i18n, value.totalCents, currency, value.count === 0),
    note: value.count === 0 ? null : i18n.t('RECEIPTS_INVOICES.DOCUMENTS_COUNT', { count: value.count }),
  });
  const rt = block.rt;
  const lines = new Map(rt.vat.map((line) => [vatKey(line), line]));
  return [
    plain(rt.grossCents),
    plain(rt.canceledCents, true),
    plain(rt.refundedCents, true),
    plain(rt.netCents),
    { text: formatQuantity(i18n, rt.receipts), note: rt.canceledReceipts === 0 ? null : i18n.t('RECEIPTS_INVOICES.CANCELED_RECEIPTS', { count: rt.canceledReceipts }) },
    ...vat.flatMap((line) => {
      const found = lines.get(vatKey(line));
      return [plain(found?.taxableCents ?? 0, true), plain(found?.taxCents ?? 0, true)];
    }),
    plain(rt.unallocatedCents, true),
    plain(rt.invoicedReceiptsCents, true),
    ...INVOICE_KEYS.map((key) => bucket(block.invoices.byType[key])),
    plain(block.invoices.totalCents, true),
    bucket(block.invoices.creditNotes),
    plain(block.combinedCents),
  ];
}

/** What the numbers of a sectional say: `ok`, `duplicates` (more documents than numbers) or `gaps` (fewer). */
export type NumberingCheck = 'ok' | 'duplicates' | 'gaps';

/**
 * Compares how many documents a sectional issued with the numbers between its first and its last.
 *
 * @param range The range.
 */
export function numberingCheck(range: NumberRange): NumberingCheck {
  const expected = range.last - range.first + 1;
  return range.count > expected ? 'duplicates' : range.count < expected ? 'gaps' : 'ok';
}
