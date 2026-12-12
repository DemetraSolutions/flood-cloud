import { Language } from '../../core/i18n/language';
import { formatMoney } from '../../core/i18n/format';
import { textOf } from '../product-catalog/product-catalog.types';
import { Product } from '../products/product.types';

/** What a print page prints. */
export type PrintKind = 'product-code' | 'product-label' | 'user-code';

/** The kinds of print, in the order of the search and the manual. */
export const PRINT_KINDS: readonly PrintKind[] = Object.freeze([
  'product-code',
  'product-label',
  'user-code',
]);

/** Size of the paper of a kind of print, in millimetres. */
export interface LabelFormat {
  readonly width: number;
  readonly height: number;
  /** Height of the bars in millimetres. */
  readonly barHeight: number;
}

/** The formats of the three prints of the legacy backoffice. */
export const LABEL_FORMATS: Readonly<Record<PrintKind, LabelFormat>> = Object.freeze({
  'product-code': { width: 62, height: 30, barHeight: 17 },
  'product-label': { width: 124, height: 30, barHeight: 17 },
  'user-code': { width: 90, height: 36, barHeight: 22 },
});

/** Fewest copies of a label. */
export const MIN_COPIES = 1;

/** Most copies of a label: each is a page of the printer. */
export const MAX_COPIES = 100;


/**
 * The number of copies a text stands for.
 *
 * @param text What the user typed.
 * @returns A whole number from 1 to 100, `null` for anything else (empty, decimal, out of range).
 */
export function parseCopies(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) {
    return null;
  }
  const copies = Number(text.trim());
  return copies >= MIN_COPIES && copies <= MAX_COPIES ? copies : null;
}

/** A price a label can show. */
export interface LabelPrice {
  /** Position of the price among the prices of the product. */
  readonly value: string;
  /** Name of the price list, `null` when it is not known. */
  readonly list: string | null;
  /** Amount with tax and discount, formatted. */
  readonly amount: string;
}

/** Fraction digits of the amounts the label prints. */
const CENTS = 100;

/**
 * An amount with its currency as the label prints it (`12,50 €`). A currency code the browser
 * does not know is printed after the number instead of failing.
 *
 * @param amount Decimal amount (not cents).
 * @param currency ISO 4217 code.
 * @param language Language of the output.
 */
export function formatLabelAmount(amount: number, currency: string, language: Language): string {
  try {
    return formatMoney(Math.round(amount * CENTS), currency, language);
  } catch {
    // `Intl` throws a RangeError only for a currency code it does not know.
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/**
 * The prices of a product a label can show: the ones that have a price with tax, with the
 * discount of the rule taken off (what the customer pays).
 *
 * @param product The product as the server returns it.
 * @param listNames Names of the price lists of the group, by id.
 * @param language Language of the amounts.
 */
export function labelPrices(
  product: Product,
  listNames: ReadonlyMap<string, string>,
  language: Language,
): LabelPrice[] {
  return product.prices.flatMap((price, index) => {
    if (price.gross === null) {
      return [];
    }
    const amount = price.gross * (1 - (price.discount ?? 0) / 100);
    return [
      {
        value: String(index),
        list: (price.priceListId === null ? undefined : listNames.get(price.priceListId)) ?? null,
        amount: formatLabelAmount(amount, price.currency ?? 'EUR', language),
      },
    ];
  });
}

/**
 * The name a label prints for a product: its name in the language of the user, else the first
 * one it has, else its code.
 *
 * @param product The product as the server returns it.
 * @param language Language of the user.
 */
export function labelName(product: Product, language: Language): string {
  return textOf(product.name, language) || (product.code ?? '');
}
