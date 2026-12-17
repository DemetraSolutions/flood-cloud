import { I18nService } from '../../core/i18n/i18n.service';
import { isValidSerial, MAX_SERIAL_LENGTH, MAX_SERIALS, normalizeSerial } from '../../shared/util/serials';
import { formatDay } from './documents-format';

/** How the stock of a product is tracked (`tracking` of the product): by lot, by lot with an expiry, by serial number, or not at all. */
export type Tracking = 'none' | 'lot' | 'lotExpiry' | 'serial';

/** A lot of a product, as the lot picker lists it. */
export interface LotRef {
  readonly id: string;
  readonly code: string;
  /** `YYYY-MM-DD`, `null` when the lot has no expiry. */
  readonly expiry: string | null;
}

/** What the forms need to know of a tracked product: how it is tracked and, for a product with lots, its lots. */
export interface ProductTracking {
  readonly tracking: Tracking;
  readonly lots: readonly LotRef[];
}

/** Most serial numbers a detail of a document shows on one line of the table before it says how many more there are. */
const SERIALS_SHOWN = 5;

/**
 * Whether a tracking value is one of the four the backend uses.
 *
 * @param value Anything.
 */
export function isTracking(value: unknown): value is Tracking {
  return value === 'none' || value === 'lot' || value === 'lotExpiry' || value === 'serial';
}

/**
 * Whether the goods of a product go to a lot (`lot` and `lotExpiry`).
 *
 * @param tracking The tracking of the product.
 */
export function isLotTracked(tracking: Tracking | undefined): boolean {
  return tracking === 'lot' || tracking === 'lotExpiry';
}

/**
 * The serial numbers of a list as the server stores them: each one Unicode NFC and without spaces at the ends,
 * the empty ones dropped.
 *
 * @param serials What the serial list holds.
 */
export function serialsOf(serials: readonly string[]): string[] {
  return serials.map(normalizeSerial).filter((serial) => serial !== '');
}

/**
 * What is wrong with the serial numbers of a line, with the name of the issue the form messages use
 * (`tooMany`, `maxLength`, `format` for a character that is not allowed, `incorrect` for a repeated
 * number); `undefined` when they can be sent. An empty list is fine: the server asks for them where they are needed.
 *
 * @param serials What the serial list holds.
 */
export function serialsIssue(serials: readonly string[]): string | undefined {
  const list = serialsOf(serials);
  if (list.length > MAX_SERIALS) {
    return 'tooMany';
  }
  if (list.some((serial) => serial.length > MAX_SERIAL_LENGTH)) {
    return 'maxLength';
  }
  if (!list.every(isValidSerial)) {
    return 'format';
  }
  return new Set(list).size === list.length ? undefined : 'incorrect';
}

/**
 * A lot as a short text: the code and, when it has one, the expiry day.
 *
 * @param i18n Translation service.
 * @param lot The lot (`null` for none).
 */
export function lotText(i18n: I18nService, lot: { readonly code: string | null; readonly expiry: string | null } | null): string {
  if (lot === null || lot.code === null || lot.code === '') {
    return '';
  }
  return lot.expiry === null ? lot.code : i18n.t('DOCUMENTS.LOTS.LOT_EXPIRY', { code: lot.code, expiry: formatDay(i18n, lot.expiry) });
}

/**
 * The lot and the serial numbers of a line of a document as one text for a table cell: the lot,
 * then the first serial numbers and how many more there are.
 *
 * @param i18n Translation service.
 * @param line The line.
 * @returns The text, `''` for a line with neither.
 */
export function trackingText(i18n: I18nService, line: { readonly lot: { readonly code: string | null; readonly expiry: string | null } | null; readonly serials: readonly string[] }): string {
  const parts: string[] = [];
  const lot = lotText(i18n, line.lot);
  if (lot !== '') {
    parts.push(i18n.t('DOCUMENTS.LOTS.CELL_LOT', { lot }));
  }
  if (line.serials.length > 0) {
    const shown = line.serials.slice(0, SERIALS_SHOWN).join(', ');
    parts.push(
      line.serials.length > SERIALS_SHOWN
        ? i18n.t('DOCUMENTS.LOTS.CELL_SERIALS_MORE', { serials: shown, more: line.serials.length - SERIALS_SHOWN })
        : i18n.t('DOCUMENTS.LOTS.CELL_SERIALS', { serials: shown }),
    );
  }
  return parts.join(' · ');
}

/**
 * The options of a lot picker: the lots by their text.
 *
 * @param i18n Translation service.
 * @param lots The lots of the product.
 */
export function lotOptions(i18n: I18nService, lots: readonly LotRef[]): { value: string; label: string }[] {
  return lots.map((lot) => ({ value: lot.id, label: lotText(i18n, lot) }));
}
