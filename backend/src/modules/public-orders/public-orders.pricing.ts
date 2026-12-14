import type { Document, ObjectId } from 'mongodb';
import { recordsOf } from '../groups/catalogs/kit.ts';
import { parseMinutes, wallOf, weekdayOf } from '../calendar/calendar.time.ts';
import { numberValue } from '../product-categories/categories.mapper.ts';
import { instantOf } from '../products/products.pricing.ts';
import { roundMoney } from '../integration-orders/integration-orders.total.ts';
import type { PublicOrderLine } from './public-orders.document.ts';

/**
 * A finite amount in decimal units as whole cents, rounded half away from zero on its decimal form (`1.005` is 101, which `value * 100` would make 100).
 *
 * @param value A finite number.
 */
export const exactCents = (value: number): number => Math.round(roundMoney(value)! * 100);

/** What the price of a product depends on: the rules of its price lists, read as stored. */
export interface PricedProduct {
  /** The stored `prices` of the product. */
  readonly prices: unknown;
  /** For a modifier: the percentage of the price of the product it adds (`variant.pricePercentagePlus`), `null` for none. */
  readonly percentagePlus: number | null;
}

/** The products an order names, by id in hexadecimal. */
export type PricedProducts = ReadonlyMap<string, PricedProduct>;

/** When the order is priced: the instant and the wall time of the place at it. */
interface PricingMoment {
  readonly ms: number;
  readonly weekday: number;
  readonly minutes: number;
}

/** A rule of a price list that holds at a moment, with what ranks it. */
interface ActiveRule {
  readonly band: boolean;
  readonly days: boolean;
  readonly period: boolean;
  readonly fromQt: number;
  readonly cents: number;
}

/** Whether a daily time band holds at a wall time (a band whose end is not after its start runs over midnight). */
function inBand(start: unknown, end: unknown, minutes: number): boolean | null {
  const from = typeof start === 'string' ? parseMinutes(start) : null;
  const to = typeof end === 'string' ? parseMinutes(end) : null;
  if (from === null || to === null) {
    return null;
  }
  return to > from ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

/** The rules of a list that hold at a moment for a quantity, each with its rank; a rule without a usable price is left out. */
function activeRules(prices: unknown, listId: string, moment: PricingMoment, quantity: number): ActiveRule[] {
  return recordsOf(prices).flatMap((rule): ActiveRule[] => {
    const cents = numberValue(rule['taxed']);
    const fromQt = numberValue(rule['fromQt']) ?? 1;
    if (rule['listId'] !== listId || cents === null || fromQt > quantity) {
      return [];
    }
    const start = instantOf(rule['startDate']);
    const end = instantOf(rule['endDate']);
    const period = start !== null || end !== null;
    if ((start !== null && moment.ms < Date.parse(start)) || (end !== null && moment.ms > Date.parse(end))) {
      return [];
    }
    const days = Array.isArray(rule['weekDays']) && rule['weekDays'].length > 0;
    if (days && !(rule['weekDays'] as unknown[]).map((day) => numberValue(day)).includes(moment.weekday)) {
      return [];
    }
    const band = inBand(rule['startTimeDaily'], rule['endTimeDaily'], moment.minutes);
    return band === false ? [] : [{ band: band === true, days, period, fromQt, cents: exactCents(cents) }];
  });
}

/** The rank of a rule: the time band first, then the days, then the period, then the highest quantity it applies from. */
function rank(rule: ActiveRule): [number, number, number, number] {
  return [rule.band ? 1 : 0, rule.days ? 1 : 0, rule.period ? 1 : 0, rule.fromQt];
}

/**
 * The price a product must have for a quantity in a price list at a moment, in cents: among the rules of the list that hold (period, weekdays, daily band, quantity) the one with the time band wins, then the one with the days, then the one with the period,
 * then the one that applies from the highest quantity. `taxed` is the price with tax already discounted.
 *
 * @param prices The stored `prices` of the product.
 * @param listId The price list.
 * @param moment The moment the order is priced.
 * @param quantity The quantity of the product in the whole order.
 * @returns The price in cents, `null` when no rule holds.
 */
function expectedCents(prices: unknown, listId: string, moment: PricingMoment, quantity: number): number | null {
  const best = activeRules(prices, listId, moment, quantity).sort((a, b) => {
    const [x, y] = [rank(a), rank(b)];
    return (y[0] - x[0]) || (y[1] - x[1]) || (y[2] - x[2]) || (y[3] - x[3]);
  })[0];
  return best === undefined ? null : best.cents;
}

/** The total quantity of every product in an order: the lines, and the modifiers by the quantity of their line. */
function quantitiesOf(lines: readonly PublicOrderLine[]): Map<string, number> {
  const totals = new Map<string, number>();
  const add = (id: ObjectId, quantity: number): void => void totals.set(id.toHexString(), (totals.get(id.toHexString()) ?? 0) + quantity);
  for (const line of lines) {
    add(line.productId, line.quantity);
    for (const modifier of line.modifiers) {
      add(modifier.productId, line.quantity * modifier.quantity);
    }
  }
  return totals;
}

/**
 * Whether some price of an order differs from the one of its price list: a function of the order, the price list, the products and the moment, never an error (an order with another price is accepted and flagged). The price of a line is the expected one of its product; the price
 * of an `add` modifier with a percentage above zero is that percentage of the expected price of its product, else the expected price of the modifier itself. A product with no rule that holds, or no price list, is flagged.
 *
 * @param lines The lines of the order.
 * @param priceListId The price list the order is priced with, `null` for none.
 * @param products The products the order names with their prices.
 * @param timezone The time zone of the place.
 * @param nowMs The moment the order is priced.
 */
export function priceMismatchOf(lines: readonly PublicOrderLine[], priceListId: string | null, products: PricedProducts, timezone: string, nowMs: number): boolean {
  if (priceListId === null) {
    return true;
  }
  const wall = wallOf(timezone, nowMs);
  const moment: PricingMoment = { ms: nowMs, weekday: weekdayOf(wall.day), minutes: wall.minutes };
  const totals = quantitiesOf(lines);
  const expected = (id: ObjectId): number | null => {
    const product = products.get(id.toHexString());
    return product === undefined ? null : expectedCents(product.prices, priceListId, moment, totals.get(id.toHexString())!);
  };
  return lines.some((line) => {
    const unit = expected(line.productId);
    return unit === null || unit !== line.grossCents || line.modifiers.some((modifier) => {
      if (modifier.type !== 'add') {
        return false;
      }
      const percentage = products.get(modifier.productId.toHexString())?.percentagePlus ?? null;
      const price = percentage !== null && percentage > 0 ? Math.round((unit * percentage) / 100) : expected(modifier.productId);
      return price === null || price !== modifier.grossCents;
    });
  });
}

/** A document of a product as the pricing reads it. */
export function pricedProductOf(document: Document): PricedProduct {
  const plus = numberValue((document['variant'] as Document | undefined)?.['pricePercentagePlus']);
  return { prices: document['prices'], percentagePlus: plus };
}
