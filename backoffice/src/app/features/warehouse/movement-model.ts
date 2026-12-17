import { numberIssue, parseDecimal } from '../documents/editor/editor-model';
import { derivedQuantity, isDerived, NO_TRACKED, TrackedKind, trackedBody, TrackedPart } from './tracking.types';

/** The most lines a movement has (`doc/API.md`). */
export const MAX_LINES = 500;

/** The most decimals a quantity has. */
export const QUANTITY_DECIMALS = 6;

/** Largest quantity or price the form accepts; the server has its own limit and has the last word. */
export const MAX_AMOUNT = 1_000_000_000;

/** A line of a movement in a form: every number is the text the user typed. */
export interface LineModel {
  /** Identity of the line in the form (it never changes, whatever the position). */
  readonly key: number;
  readonly productId: string;
  /** The name of the product chosen, shown in the search field. */
  readonly label: string;
  /** The quantity of a load, an unload, a transfer; for a correction, the quantity counted. */
  readonly quantity: string;
  readonly price: string;
  readonly tax: string;
  readonly discount1: string;
  readonly discount2: string;
  readonly discount3: string;
  readonly supplierCode: string;
  readonly supplierName: string;
  /** The lots or serial numbers of a tracked product (`NO_TRACKED` for any other: nothing is shown or sent). */
  readonly tracked: TrackedPart;
}

/**
 * The quantity of a line: the one typed, or for a tracked product the one its lots or serial numbers give.
 *
 * @param line The line.
 * @returns The quantity, `null` while what is typed is not a number.
 */
export function lineQuantity(line: LineModel): number | null {
  return isDerived(line.tracked) ? derivedQuantity(line.tracked) : parseDecimal(line.quantity);
}

/**
 * An empty line.
 *
 * @param key Identity of the line.
 */
export function emptyLine(key: number): LineModel {
  return { key, productId: '', label: '', quantity: '', price: '', tax: '', discount1: '', discount2: '', discount3: '', supplierCode: '', supplierName: '', tracked: NO_TRACKED };
}

/**
 * Whether the user typed something in the lines: a product chosen or a quantity written.
 *
 * @param lines The lines.
 */
export function linesTouched(lines: readonly LineModel[]): boolean {
  return lines.some((line) => line.productId !== '' || line.quantity.trim() !== '');
}

/**
 * Whether a number typed has more decimals than a quantity may have.
 *
 * @param text What the user typed.
 */
export function tooPrecise(text: string): boolean {
  const decimals = /[.,](\d+)$/.exec(text.trim())?.[1];
  return decimals !== undefined && decimals.length > QUANTITY_DECIMALS;
}

/**
 * The problem of a quantity: `required`, `format`, `minimum` (not above zero; below zero when zero is allowed), `maximum`,
 * `precision` (more than 6 decimals).
 *
 * @param text What the user typed.
 * @param zero Whether zero is a quantity (the quantity counted in a correction).
 */
export function quantityIssue(text: string, zero: boolean): string | undefined {
  const issue = numberIssue(text, { min: 0, max: MAX_AMOUNT, required: true, exclusiveMin: !zero });
  return issue ?? (tooPrecise(text) ? 'precision' : undefined);
}

/**
 * The problem of an optional number between 0 and a maximum (a price, a tax rate, a discount).
 *
 * @param text What the user typed.
 * @param max The largest value.
 */
export function optionalIssue(text: string, max: number): string | undefined {
  return numberIssue(text, { min: 0, max, required: false });
}

/**
 * The price after the three discounts, one after the other, as the server calculates it (it has the last word).
 *
 * @param line The line.
 * @returns The price; `null` while there is none or it is not a number.
 */
export function discountedPrice(line: LineModel): number | null {
  const price = parseDecimal(line.price);
  if (price === null) {
    return null;
  }
  const rest = [line.discount1, line.discount2, line.discount3].reduce((factor, text) => factor * (1 - (parseDecimal(text) ?? 0) / 100), 1);
  return Math.round(price * rest * 1e8) / 1e8;
}

/**
 * The value of a line: the quantity at the discounted price.
 *
 * @param line The line.
 * @returns The value; `null` while the quantity or the price is missing.
 */
export function lineValue(line: LineModel): number | null {
  const quantity = lineQuantity(line);
  const price = discountedPrice(line);
  return quantity === null || price === null ? null : Math.round(quantity * price * 100) / 100;
}

/**
 * The value of a line with the tax added: the value of the line increased by its tax rate (none typed is no tax).
 *
 * @param line The line.
 * @returns The value; `null` while the quantity or the price is missing.
 */
export function lineValueWithTax(line: LineModel): number | null {
  const quantity = lineQuantity(line);
  const price = discountedPrice(line);
  return quantity === null || price === null ? null : quantity * price * (1 + (parseDecimal(line.tax) ?? 0) / 100);
}

/**
 * The totals of the lines: the quantity (what is typed), the value (what has a price) and the value with the tax added.
 *
 * @param lines The lines.
 */
export function totals(lines: readonly LineModel[]): { readonly quantity: number; readonly value: number; readonly valueWithTax: number } {
  return {
    valueWithTax: Math.round(lines.reduce((sum, line) => sum + (lineValueWithTax(line) ?? 0), 0) * 100) / 100,
    quantity: Math.round(lines.reduce((sum, line) => sum + (lineQuantity(line) ?? 0), 0) * 1e6) / 1e6,
    value: Math.round(lines.reduce((sum, line) => sum + (lineValue(line) ?? 0), 0) * 100) / 100,
  };
}

/**
 * The first line that has the product of an earlier one: the server accepts a product once.
 *
 * @param lines The lines.
 * @returns The position of the repeated line and of the one it repeats, `null` when there is none.
 */
export function firstDuplicate(lines: readonly LineModel[]): { readonly index: number; readonly existing: number } | null {
  for (let index = 1; index < lines.length; index++) {
    const existing = lines.findIndex((line, at) => at < index && line.productId !== '' && line.productId === lines[index].productId);
    if (existing >= 0) {
      return { index, existing };
    }
  }
  return null;
}

/**
 * Adds the quantity of a line to the one that has the same product and removes it.
 *
 * @param lines The lines.
 * @param from The position of the line to remove.
 * @param into The position of the line that takes its quantity.
 */
export function mergeLines(lines: readonly LineModel[], from: number, into: number): LineModel[] {
  const sum = Math.round(((parseDecimal(lines[from].quantity) ?? 0) + (parseDecimal(lines[into].quantity) ?? 0)) * 1e6) / 1e6;
  return lines.flatMap((line, at) => (at === from ? [] : at === into ? [{ ...line, quantity: String(sum) }] : [line]));
}

/**
 * The line of the request for a load or an unload: with a supplier it carries the price, the tax, the discounts and the
 * codes the supplier gives the product.
 *
 * @param line The line.
 * @param supplier Whether the movement has a supplier (a price is then asked).
 * @param listId The price list of the supplier the movement uses, empty for none.
 * @param kind The kind of movement, for the lots and serial numbers of a tracked product.
 */
export function stockLineBody(line: LineModel, supplier: boolean, listId: string, kind: TrackedKind = 'load'): Record<string, unknown> {
  const body: Record<string, unknown> = { productId: line.productId, quantity: lineQuantity(line) ?? 0, ...trackedBody(line.tracked, kind) };
  if (!supplier) {
    return body;
  }
  const numbers: readonly (readonly [string, string])[] = [
    ['price', line.price],
    ['tax', line.tax],
    ['discount1', line.discount1],
    ['discount2', line.discount2],
    ['discount3', line.discount3],
  ];
  for (const [name, text] of numbers) {
    if (text.trim() !== '') {
      body[name] = parseDecimal(text) ?? 0;
    }
  }
  const texts: readonly (readonly [string, string])[] = [
    ['supplierCode', line.supplierCode.trim()],
    ['supplierName', line.supplierName.trim()],
    ['supplierListId', listId],
  ];
  for (const [name, text] of texts) {
    if (text !== '') {
      body[name] = text;
    }
  }
  return body;
}

/**
 * The value of a `datetime-local` field for an instant, in the time zone of the browser.
 *
 * @param seconds Epoch seconds.
 */
export function dateTimeLocal(seconds: number): string {
  const date = new Date(seconds * 1000);
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${String(date.getFullYear())}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/**
 * The instant of a `datetime-local` value (the browser's time zone) as the ISO text the server wants.
 *
 * @param text The value of the field.
 * @returns The ISO text, `null` when it is not a date and a time.
 */
export function instantOf(text: string): string | null {
  const date = new Date(text);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

/**
 * The problem of a date and a time: `required` or `format`.
 *
 * @param text The value of the field.
 */
export function dateTimeIssue(text: string): string | undefined {
  return text === '' ? 'required' : instantOf(text) === null ? 'format' : undefined;
}

/**
 * The lines with the product of one of them chosen, or cleared (`null`).
 *
 * @param lines The lines.
 * @param index The position of the line.
 * @param option The product chosen: its id and the text to show, `null` to clear it.
 */
export function pickProduct(lines: readonly LineModel[], index: number, option: { readonly value: string; readonly label: string } | null): LineModel[] {
  return lines.map((line, at) => (at === index ? { ...line, productId: option?.value ?? '', label: option?.label ?? '', tracked: NO_TRACKED } : line));
}

/**
 * The lines with the lots or serial numbers of one of them replaced.
 *
 * @param lines The lines.
 * @param index The position of the line.
 * @param tracked What the line carries now.
 */
export function withTracked(lines: readonly LineModel[], index: number, tracked: TrackedPart): LineModel[] {
  return lines.map((line, at) => (at === index ? { ...line, tracked } : line));
}

/**
 * The lines without one of them.
 *
 * @param lines The lines.
 * @param index The position of the line to remove.
 */
export function withoutLine(lines: readonly LineModel[], index: number): LineModel[] {
  return lines.filter((_, at) => at !== index);
}
