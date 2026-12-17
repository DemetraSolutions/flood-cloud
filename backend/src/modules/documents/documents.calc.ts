import type { ObjectId } from 'mongodb';
import {
  AMOUNT2_SCALE,
  AMOUNT8_SCALE,
  ZERO,
  add,
  allocateProportionally,
  compare,
  decimal,
  divide,
  formatDecimal,
  fromNumber,
  isZero,
  mul,
  priceAfterPercent,
  round,
  sub,
  taxAmount,
  taxableAmount,
} from '../../../../fatturapa/src/index.ts';
import type { Decimal } from '../../../../fatturapa/src/index.ts';
import type { Tax } from '../groups/catalogs/taxes.ts';
import type { PriceView } from '../products/products.pricing.ts';
import type { StoredLot, Tracking } from '../products/products.tracking.ts';
import { localDay } from '../document-numbering/numbering.resolve.ts';
import { localizedOf } from '../sales/sales.mapper.ts';
import { MAX_DOCUMENT_AMOUNT, MAX_UNIT_PRICE, QUANTITY_DECIMALS } from './documents.limits.ts';
import type { BodyDocumentType, BodyLine } from './documents.write.schemas.ts';

/**
 * The calculation engine of the documents (`doc/Tasks.md` step DOC3): the **only** place that turns the lines a user asked for into prices, totals and a summary by tax rate and nature, for every document the backend writes by hand (delivery notes,
 * estimates, pro forma invoices, orders now; the invoice and the credit note later). The legacy computed everything in the browser, in four places with different formulas; here there is one implementation, on the server, over the exact decimals of the shared
 * FatturaPA package, and the rounding rules are the ones of the SdI (`taxableAmount`, `taxAmount`, `allocateProportionally`), so the totals of a document are the ones its electronic invoice will have.
 *
 * It is a pure function: it reads nothing and writes nothing; the catalog it needs is passed in.
 *
 * @module
 */

/** The product of the catalog as the calculation needs it: read from the group database with a fixed projection, never taken from the client. */
export interface CalcProduct {
  readonly id: ObjectId;
  readonly code: unknown;
  /** The stored name (a text by language, or a text). */
  readonly name: unknown;
  readonly type: unknown;
  readonly categories: unknown;
  readonly departmentId: unknown;
  /** A generic product: its description may be changed on a line (the cash register sells it at a price and a name chosen at the sale). */
  readonly generic: boolean;
  /** `availability.warehouse`: the product is kept in stock. */
  readonly warehouse: boolean;
  readonly bundleProducts: readonly { readonly _id: ObjectId; readonly quantity: unknown; readonly waste: unknown }[];
  /** `measureConversionRatio`: how many units of sale one unit of load is, as stored. */
  readonly conversionRatio: unknown;
  /** `measureLoad`: the name of the unit of load, as stored. */
  readonly loadUnit: unknown;
  /** The prices (the rules of the price lists), read tolerantly. */
  readonly prices: readonly PriceView[];
  /** The tracking of the stock of the product (step LT3): absent or `none` when it is not tracked. */
  readonly tracking?: Tracking;
  /** The master data of the lots of the product (step LT3), read only for a product that is tracked by lot. */
  readonly lots?: readonly StoredLot[];
}

/** The lot a document line says its goods are of, as the line keeps it (a snapshot: the id, the code and the expiry date the lot had). */
export interface LineLot {
  readonly id: ObjectId | null;
  readonly code: string | null;
  readonly expiry: Date | null;
  /** The lot the goods of the line were put in or taken from, decided when the line was first written (a sale): an id, or `null` for the unassigned stock; absent when it was never decided. */
  readonly resolvedId?: ObjectId | null;
}

/** The discount or surcharge on the whole document. */
export interface DocumentAdjustment {
  readonly type: 'discount' | 'surcharge';
  /** In percent, above 0 and at most 100, with at most two decimals; `0` when {@link amount} is set. */
  readonly percentage: number;
  /**
   * An amount instead of a percentage (step DOC5: a credit note of an invoice whose discount on the whole was saved as an amount only): `value` is the discount (or surcharge) of the whole invoice and `of` the taxable amount of that invoice before it. The document takes the share of `value`
   * its taxable amount is of `of`, split in cents by the largest remainder, and never more than its own taxable amounts when it is a discount.
   */
  readonly amount?: { readonly value: number; readonly of: number };
}

/**
 * A line the **server** copies from a delivery note or a sale that already exists, to put it in the invoice that gathers them (step DOC4b): the price, the discount and the tax rate are the ones the source saved, never re-priced from the price list. It is an internal
 * input: the calculation takes it only from `CalcInput.copied`, which no request can fill (the body schema is closed, a request has no `copied` key and its lines are {@link BodyLine}s), and the prices and quantity limits of the price lists are never applied to it.
 */
export interface CopiedLine {
  /** Always `true`: what tells a copied line from a line of the request. */
  readonly copied: true;
  /** The product of the catalog the source line was of; `null` for a free line. A product that is no longer in the catalog (or is in the trash) makes the line a free one, which keeps the name and the price as saved. */
  readonly productId: ObjectId | null;
  readonly timestampId: string | null;
  /** The name as saved, a text by language. */
  readonly name: Readonly<Record<string, string>>;
  readonly quantity: number;
  /** The unit price without tax as saved (the one the electronic invoice writes). */
  readonly net: number;
  /** The discount of the line in percent, as saved. */
  readonly discount: number;
  readonly listId: string | null;
  readonly currency: string | null;
  /** The tax rate as saved. */
  readonly taxData: CalcPrice['taxData'];
  /** What the electronic invoice reads of the line besides the price (`AltriDatiGestionali`), as the sale keeps it; `null` for none. */
  readonly xml: Readonly<Record<string, unknown>> | null;
  /** The lot and the serial numbers the source line had (step LT3), copied so the goods come back exactly where they left from; absent for none. */
  readonly lot?: LineLot;
  readonly serials?: readonly string[];
}

/** What the calculation needs: the lines and the data they refer to. */
export interface CalcInput {
  readonly type: BodyDocumentType;
  /** The lines as validated. */
  readonly lines: readonly BodyLine[];
  /** The lines the server copied from the sources of an invoice (step DOC4b), after the ones of `lines` (one of the two is empty). */
  readonly copied?: readonly CopiedLine[];
  /** The products of the catalog of the group that are not in the trash, by hexadecimal id. A product that is not here is `incorrect`. */
  readonly products: ReadonlyMap<string, CalcProduct>;
  /** The tax rates of the group, by id: what a free line may name. */
  readonly taxes: ReadonlyMap<string, Tax>;
  /** The price list of the prices of the products; `null` when the group has none (every product line then needs an explicit price). */
  readonly priceListId: string | null;
  /** The day of the document in the time zone of its point of sale (`YYYY-MM-DD`): the validity of the prices is judged on it, never on the clock of the server. */
  readonly day: string;
  /** The time zone of the point of sale: the days a price is valid from and to are the days its dates have in it. */
  readonly timeZone: string;
  /** The language of the user: the name of a free line is written in it. */
  readonly language: string;
  /** The discount or surcharge on the whole document. */
  readonly adjustment: DocumentAdjustment | null;
  /** The company spreads the discount on the whole document over the lines (`settings.global.discountLines`): the electronic invoice then reduces every line, otherwise it adds one adjustment line per tax rate and nature. The totals are the ones of that invoice. */
  readonly discountLines: boolean;
  /** An order in the unit of load (`useLoadMeasureUnit`): every product line also carries its quantity in that unit. */
  readonly useLoadMeasureUnit: boolean;
  /** The group tracks lots and serial numbers (`settings.stockTracking`): the lots and the serial numbers of the lines are judged against the tracking of their products; without it they are `notTracked`. */
  readonly stockTracking?: boolean;
  /** The document moves the warehouse (a delivery note, an invoice, a credit note that loads the goods back): a product tracked by serial number then needs its serial numbers. */
  readonly stockMoves?: boolean;
}

/** The price of a line, in the legacy names (`records[].price`): the unit price without tax, the one with tax, the rate and the discount of the line. */
export interface CalcPrice {
  readonly price: number;
  readonly taxed: number;
  readonly tax: number;
  readonly discount: number;
  /** The price list the price comes from; `null` for an explicit price. */
  readonly listId: string | null;
  /** The currency of the rule of the price list, `null` for an explicit price. */
  readonly currency: string | null;
  readonly taxData: { readonly id: string | null; readonly value: number; readonly natura: string | null; readonly description: string | null; readonly department: number | null };
}

/** The amounts of a line, in the legacy names (`records[].calculated`): `et` without tax, `it` with tax, all rounded to eight decimals. */
export interface CalcAmounts {
  readonly et: { readonly discounted: number; readonly perQt: number; readonly discountedPerQt: number };
  readonly it: { readonly price: number; readonly discounted: number; readonly perQt: number; readonly discountedPerQt: number };
  readonly taxValue: number;
}

/** A line of the document, calculated. */
export interface CalcLine {
  /** The position of the line in the request. */
  readonly index: number;
  /** The product of the catalog; `null` for a free line. */
  readonly product: CalcProduct | null;
  readonly timestampId: string | null;
  /** The name to keep in the line: the stored name of the product, or a text by language for a free line and for a generic product the user renamed. */
  readonly name: unknown;
  /** The name to show, in the language of the user. */
  readonly displayName: string | null;
  /** The quantity asked for and the one applied (less than the asked one when the price list limits what can be sold, `maxQtSell`). */
  readonly requestedQuantity: number;
  readonly quantity: number;
  /** The quantity in the unit of load of an order that uses it (`quantity` over the conversion ratio), `null` otherwise. */
  readonly loadQuantity: number | null;
  /** The conversion ratio used for `loadQuantity`; `null` when the line has none. */
  readonly conversionRatio: number | null;
  readonly source: 'list' | 'explicit';
  /** What the electronic invoice reads of a copied line besides the price (`XML`); absent for any other line. */
  readonly xml?: Readonly<Record<string, unknown>>;
  /** The lot the goods of the line are of (step LT3); absent for none. */
  readonly lot?: LineLot;
  /** The serial numbers of the goods of the line (step LT3); absent for none. */
  readonly serials?: readonly string[];
  /** The line was copied by the server from another document (a credit note of an invoice): its lot and serial numbers are never refused by the warehouse. */
  readonly copied?: true;
  readonly price: CalcPrice;
  readonly calculated: CalcAmounts;
  /** The total of the line without tax, the discount of the line applied. */
  readonly netTotal: number;
  /** The total of the line with tax, the discount of the line applied. */
  readonly grossTotal: number;
}

/** The summary of the document for one tax rate and nature (a `DatiRiepilogo` of the electronic invoice). */
export interface CalcSummary {
  readonly taxRate: number;
  /** The nature of a zero-rate operation (`N2.2`…), `null` when the rate is not zero. */
  readonly taxNature: string | null;
  /** The legal reference of a zero-rate operation (the description of the tax rate), `null` for none. */
  readonly taxReference: string | null;
  /** The taxable amount of the lines, before the discount or surcharge on the document, rounded to two decimals. */
  readonly taxableWithoutDiscount: number;
  /** The taxable amount after the discount or surcharge on the document. */
  readonly taxable: number;
  /** The tax on `taxable`, computed on the rounded amount. */
  readonly tax: number;
  /** `taxable + tax`. */
  readonly total: number;
}

/** The totals of the document, in the names the legacy keeps (`documents.total*`). */
export interface CalcTotals {
  readonly totalTaxableWithoutDiscount: number;
  readonly totalTaxable: number;
  readonly totalTax: number;
  readonly totalWithoutDiscount: number;
  /** Always `totalTaxable + totalTax`. */
  readonly total: number;
  readonly adjustmentType: 'discount' | 'surcharge' | null;
  readonly discountPercentage: number;
  /** The amount the discount (or surcharge) took off (or added to) the taxable amount: `totalTaxableWithoutDiscount` against `totalTaxable`, never negative. */
  readonly discountValue: number;
}

/** Something the calculation went around: never a reason to refuse the document, always shown. */
export type CalcAnomaly =
  /** The price list limits the quantity sold at the price (`maxQtSell`): the line has less than asked. */
  | { readonly code: 'maxQtSell'; readonly line: number; readonly requested: number; readonly applied: number; readonly max: number }
  /** The conversion ratio of the product is not a positive number: `1` was used for the quantity of load. */
  | { readonly code: 'invalidRatio'; readonly line: number }
  /** A zero-rate line with no nature: the electronic invoice will not accept it. */
  | { readonly code: 'natureMissing'; readonly line: number };

/** What is wrong with a field of the request (`422`). */
export interface CalcProblem {
  readonly field: string;
  readonly issue: string;
}

/** The result of the calculation. */
export interface CalcOutput {
  readonly lines: readonly CalcLine[];
  readonly summary: readonly CalcSummary[];
  readonly totals: CalcTotals;
  readonly anomalies: readonly CalcAnomaly[];
}

/** The calculation, or the problems that stopped it. */
export type CalcResult = { readonly ok: true; readonly value: CalcOutput } | { readonly ok: false; readonly problems: readonly CalcProblem[] };

/** What the price of a line is made of once it is known where it comes from: the product, the tax rate, the unit price (net or gross), the discount, the quantity and what limits it. */
interface Resolved {
  readonly product: CalcProduct | null;
  readonly tax: { readonly rate: number; readonly data: CalcPrice['taxData'] };
  readonly net: number | null;
  readonly gross: number | null;
  readonly discount: number;
  readonly quantity: number;
  /** The most that can be sold at the price in all the lines of the product (`maxQtSell`); `null` for none. */
  readonly limit: number | null;
  readonly explicit: boolean;
  readonly listId: string | null;
  readonly currency: string | null;
  readonly timestampId: string | null;
  readonly name: unknown;
  readonly xml: Readonly<Record<string, unknown>> | null;
  readonly lot?: LineLot;
  readonly serials?: readonly string[];
  readonly copied?: true;
}

const ONE = decimal(1n);

/** The exact decimal of a finite number (the callers guarantee it is finite: the schema and the readers of the catalog refuse the rest). */
const dec = (value: number): Decimal => fromNumber(value)!;

/** A decimal as a number, rounded to `scale` decimals. */
const num = (value: Decimal, scale: number): number => Number(formatDecimal(round(value, scale), 0, scale));

/** `percent` percent of `base`, exact. */
const percentOf = (base: Decimal, percent: Decimal): Decimal => {
  const product = mul(base, percent);
  return decimal(product.units, product.scale + 2);
};

/** `1 + rate / 100`. */
const taxFactor = (rate: Decimal): Decimal => add(ONE, percentOf(ONE, rate));

/** The product line of the group that has its own prices: a rule is usable when it has a tax rate between 0 and 100 and at least one price within the bounds of a unit price. */
function isUsable(rule: PriceView): boolean {
  const rate = rule.tax?.rate ?? null;
  const within = (value: number | null, max: number): boolean => value === null || (value >= 0 && value <= max);
  return rate !== null && rate >= 0 && rate <= 100 && (rule.net !== null || rule.gross !== null) && within(rule.net, MAX_UNIT_PRICE) && within(rule.gross, MAX_UNIT_PRICE) && within(rule.discount, 100);
}

/** The day (and the time zone it is read in) a document is dated: what the validity of a price is judged at. */
export interface PriceMoment {
  /** `YYYY-MM-DD`. */
  readonly day: string;
  readonly timeZone: string;
}

/** Whether a dated rule is valid on a day: the days its dates have in the time zone of the point of sale are compared with it, both ends included. */
function isValidAt(rule: PriceView, moment: PriceMoment): boolean {
  const dayOf = (instant: string): string => localDay(new Date(instant), moment.timeZone);
  return (rule.validFrom === null || dayOf(rule.validFrom) <= moment.day) && (rule.validTo === null || moment.day <= dayOf(rule.validTo));
}

/** The first quantity a rule applies from (`1` when it has none). */
const fromQuantityOf = (rule: PriceView): number => rule.fromQuantity ?? 1;

/** The rule with the largest first quantity among the rules (the earlier one of equal rules), `null` when there are none. */
const highest = (rules: readonly PriceView[]): PriceView | null => rules.reduce<PriceView | null>((best, rule) => (best === null || fromQuantityOf(rule) > fromQuantityOf(best) ? rule : best), null);

/** The rule with the smallest first quantity, when that is at most one (the base price, which a quantity below one unit still gets), `null` otherwise. */
function baseRule(rules: readonly PriceView[]): PriceView | null {
  const lowest = rules.reduce<PriceView | null>((best, rule) => (best === null || fromQuantityOf(rule) < fromQuantityOf(best) ? rule : best), null);
  return lowest !== null && fromQuantityOf(lowest) <= 1 ? lowest : null;
}

/**
 * The rule of the price list that prices a product for a quantity at an instant: among the rules of the list that are usable, the ones with dates that are valid at the instant come first, then the ones with no dates; in each group the rule with the largest first quantity
 * the quantity reaches (the tiered price), or else the base price (the first quantity is one or less). It is the rule of the legacy form with its two defects corrected: the order of the rules no longer decides the tier, and a quantity below one unit (a weight) still gets the base price.
 *
 * @param product The product.
 * @param listId The price list.
 * @param quantity The quantity of the product in the whole document.
 * @param moment The day of the document and the time zone of its point of sale: the dates of the rules are judged on that day.
 * @returns The rule, or `null` when the list has none for this quantity.
 */
export function selectPriceRule(product: CalcProduct, listId: string | null, quantity: number, moment: PriceMoment): PriceView | null {
  if (listId === null) {
    return null;
  }
  const rules = product.prices.filter((rule) => rule.priceListId === listId && isUsable(rule));
  const dated = rules.filter((rule) => (rule.validFrom !== null || rule.validTo !== null) && isValidAt(rule, moment));
  const undated = rules.filter((rule) => rule.validFrom === null && rule.validTo === null);
  for (const group of [dated, undated]) {
    const found = highest(group.filter((rule) => fromQuantityOf(rule) <= quantity)) ?? baseRule(group);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** The rule whose tax rate an explicit price takes: the one of the price list, else the first usable rule of the product. */
const taxRuleOf = (product: CalcProduct, listId: string | null): PriceView | null => product.prices.find((rule) => rule.priceListId === listId && isUsable(rule)) ?? product.prices.find(isUsable) ?? null;

/** The unit prices of a line, exact: without tax, with tax and the rate. */
interface UnitPrices {
  readonly net: Decimal;
  readonly gross: Decimal;
  readonly rate: Decimal;
}

/** The two prices of a unit from the one that is known and the rate: the net one is the gross one over `1 + rate / 100`, the gross one the net one times it, both at eight decimals as the legacy form did. */
function unitPricesOf(rate: Decimal, net: number | null, gross: number | null): UnitPrices {
  const factor = taxFactor(rate);
  if (net !== null) {
    const exactNet = round(dec(net), AMOUNT8_SCALE);
    return { net: exactNet, gross: round(mul(exactNet, factor), AMOUNT8_SCALE), rate };
  }
  const exactGross = round(dec(gross as number), AMOUNT8_SCALE);
  return { net: divide(exactGross, factor, AMOUNT8_SCALE), gross: exactGross, rate };
}

/** The amounts of a line, as the legacy form computed them (`calculated`): all rounded to eight decimals, with exact arithmetic. */
function amountsOf(prices: UnitPrices, quantity: Decimal, discount: Decimal): { readonly amounts: CalcAmounts; readonly netTotal: Decimal; readonly unitNet: Decimal } {
  const etDiscounted = priceAfterPercent(prices.net, discount);
  const itDiscounted = priceAfterPercent(prices.gross, discount);
  const etPerQt = round(mul(quantity, prices.net), AMOUNT8_SCALE);
  const itPerQt = round(mul(quantity, prices.gross), AMOUNT8_SCALE);
  const etTotal = round(mul(quantity, etDiscounted), AMOUNT8_SCALE);
  const itTotal = round(mul(quantity, itDiscounted), AMOUNT8_SCALE);
  const amounts: CalcAmounts = {
    et: { discounted: num(etDiscounted, AMOUNT8_SCALE), perQt: num(etPerQt, AMOUNT8_SCALE), discountedPerQt: num(etTotal, AMOUNT8_SCALE) },
    it: { price: num(prices.gross, AMOUNT8_SCALE), discounted: num(itDiscounted, AMOUNT8_SCALE), perQt: num(itPerQt, AMOUNT8_SCALE), discountedPerQt: num(itTotal, AMOUNT8_SCALE) },
    taxValue: num(sub(itTotal, etTotal), AMOUNT8_SCALE),
  };
  return { amounts, netTotal: etTotal, unitNet: etDiscounted };
}

/** The key of a tax summary: the rate to two decimals and the nature. */
const summaryKey = (rate: Decimal, nature: string | null): string => `${formatDecimal(round(rate, 2), 2, 2)}|${nature ?? ''}`;

/** The adjustment on the whole document as the calculation works with it: the percentage also as an exact decimal. */
interface Adjust extends DocumentAdjustment {
  readonly percent: Decimal;
}

/** One tax summary being built. */
interface Group {
  readonly rate: Decimal;
  readonly nature: string | null;
  reference: string | null;
  readonly totals: Decimal[];
  readonly spreadTotals: Decimal[];
}

/** The quantity of the unit of load of a line: the quantity over the ratio, to six decimals. A ratio that is not a number above zero is `1`, with the anomaly. */
function loadOf(product: CalcProduct, quantity: Decimal, index: number, anomalies: CalcAnomaly[]): { readonly loadQuantity: number; readonly conversionRatio: number } {
  const stored = product.conversionRatio;
  const valid = typeof stored === 'number' && Number.isFinite(stored) && stored > 0;
  if (!valid) {
    anomalies.push({ code: 'invalidRatio', line: index });
  }
  const ratio = valid ? stored : 1;
  return { loadQuantity: num(divide(quantity, dec(ratio), QUANTITY_DECIMALS), QUANTITY_DECIMALS), conversionRatio: ratio };
}

/**
 * Calculates a document: the price of every line (from the price list with its tiers, dates and quantity limit, or the explicit price of the request), the amounts of every line, the summary by tax rate and nature, the discount or the surcharge on the whole and the totals.
 *
 * **Lines.** A product line takes its rate and nature from the catalog (the rule of the price list that prices it) and never from the client; its description is the one of the product, which only a generic product lets the client change. A free line has its description, price
 * and tax rate (an id of the tax rates of the group) from the request. The price of a product line is the one of the price list of the document for the quantity of the **whole document** (the lines of the same product add up for the tier), unless the line has an explicit price,
 * net or with tax (never both), of which the other is worked out with the rate. A rule that limits the quantity (`maxQtSell`) cuts the line and says so in the anomalies; no more than the limit is sold in all the lines of the product. The discount of a line is the one of the
 * request, else the one of the rule of the price list.
 *
 * **Summary and totals.** The lines are grouped by tax rate and nature; the taxable amount of a group is the sum of its line totals rounded to two decimals and its tax is computed on that rounded amount, as the SdI checks it (00421, 00422), so `taxable + tax = total` always. A discount or
 * a surcharge on the whole document reduces or increases the taxable amount and so the tax of every group (it never leaves the tax of the full amount, the defect of the legacy form): with `discountLines` it is spread over the lines (each unit price is reduced or increased), without it the
 * amount (the percentage of the taxable total, two decimals) is split between the groups in proportion to their taxable amount, in cents, by the largest remainder. The two are the two ways the electronic invoice writes it, so the totals are the ones of the invoice.
 *
 * **Correspondence with the legacy document** (see `legacyRecords` and `legacyTotals`): `price` is `records[].price`, `calculated` is `records[].calculated`, `totals` are `totalTaxableWithoutDiscount`, `totalTaxable`, `totalTax`, `totalWithoutDiscount`, `total`, `adjustmentType`,
 * `discountPercentage` and `discountValue`; `discountValue` is the amount taken off (or added to) the **taxable amount**, which is what the invoice writes.
 *
 * @param input The lines, the catalog they refer to and the settings of the document.
 * @returns The calculation, or the problems of the request with their field (`lines.2.productId`…): `incorrect` for a product that is not in the catalog of the group or a tax rate that is not one of the group, `notAllowed` for the description of a product that is not generic,
 * `priceMissing` for a product with no price in the price list of the document (and no explicit price), `taxMissing` for an explicit price on a product that has no tax rate at all, `maxQtSell` for a line the quantity limit leaves with nothing, `maximum` for an amount beyond the limit.
 */
export function calculateDocument(input: CalcInput): CalcResult {
  const problems: CalcProblem[] = [];
  const anomalies: CalcAnomaly[] = [];
  const requested = new Map<string, Decimal>();
  for (const line of input.lines) {
    if (line.productId !== undefined) {
      const key = line.productId.toHexString();
      requested.set(key, add(requested.get(key) ?? ZERO, dec(line.qt)));
    }
  }
  const sold = new Map<string, Decimal>();
  const adjust: Adjust | null = input.adjustment === null ? null : { ...input.adjustment, percent: dec(input.adjustment.percentage) };
  const groups = new Map<string, Group>();
  const calculated: CalcLine[] = [];

  /** What the price of a line of the request is made of: found in the catalog and the price list, or given by the request. Pushes the problems of the request. */
  const resolveRequested = (line: BodyLine, index: number): Resolved | null => {
    const at = (field: string): string => `lines.${String(index)}.${field}`;
    const product = line.productId === undefined ? null : (input.products.get(line.productId.toHexString()) ?? null);
    if (line.productId !== undefined && product === null) {
      problems.push({ field: at('productId'), issue: 'incorrect' });
      return null;
    }
    if (product !== null && line.name !== undefined && !product.generic) {
      problems.push({ field: at('name'), issue: 'notAllowed' });
      return null;
    }
    // The price: the rule of the price list for a product, the request for a free line; the rate and the nature come with it.
    let rule: PriceView | null = null;
    let tax: Resolved['tax'];
    let net = line.net ?? null;
    let gross = line.gross ?? null;
    const explicit = net !== null || gross !== null;
    let discount: number;
    if (product === null) {
      const found = input.taxes.get(line.taxId as string);
      if (found === undefined) {
        problems.push({ field: at('taxId'), issue: 'incorrect' });
        return null;
      }
      tax = { rate: found.rate, data: { id: found.id, value: found.rate, natura: found.vatNature, description: found.description, department: found.department } };
      discount = line.discount ?? 0;
    } else {
      const total = requested.get(product.id.toHexString()) as Decimal;
      rule = explicit ? taxRuleOf(product, input.priceListId) : selectPriceRule(product, input.priceListId, Number(formatDecimal(total, 0, QUANTITY_DECIMALS)), { day: input.day, timeZone: input.timeZone });
      if (rule === null) {
        problems.push({ field: at('price'), issue: explicit ? 'taxMissing' : 'priceMissing' });
        return null;
      }
      const ruleTax = rule.tax as NonNullable<PriceView['tax']>;
      tax = { rate: ruleTax.rate as number, data: { id: rule.taxId, value: ruleTax.rate as number, natura: ruleTax.vatNature, description: ruleTax.description, department: ruleTax.department } };
      if (!explicit) {
        net = rule.net;
        gross = net === null ? rule.gross : null;
      }
      discount = line.discount ?? rule.discount ?? 0;
    }
    const tracked = trackedOf(line, product, at);
    if (tracked === null) {
      return null;
    }
    const name: unknown = product === null ? { [input.language]: line.name } : line.name === undefined ? product.name : { [input.language]: line.name };
    return { ...tracked, product, tax, net, gross, discount, quantity: line.qt, limit: !explicit && rule !== null ? rule.maxSaleQuantity : null, explicit, listId: explicit ? null : input.priceListId, currency: explicit ? null : (rule as PriceView).currency, timestampId: line.timestampId ?? null, name, xml: null };
  };

  /**
   * The lot and the serial numbers of a line of the request (step LT3), judged against the tracking of its product: only a delivery note, an invoice and a credit note carry them, a free line and a product that is not tracked (or a group that does not track) have none (`notTracked`), the lot must be one of the product
   * (`lotUnknown`) and a product tracked by serial number needs as many numbers as the quantity in load units, an integer (`serialsRequired`, `serialQuantity`) when the document moves the warehouse. Pushes the problems; `null` when there are some.
   */
  const trackedOf = (line: BodyLine, product: CalcProduct | null, at: (field: string) => string): Pick<Resolved, 'lot' | 'serials'> | null => {
    const tracking = input.stockTracking === true && product?.warehouse === true ? (product.tracking ?? 'none') : 'none';
    const fields = [line.lotId === undefined ? null : 'lotId', line.serials === undefined ? null : 'serials'].filter((field): field is 'lotId' | 'serials' => field !== null);
    const refuse = (field: string, issue: string): null => {
      problems.push({ field: at(field), issue });
      return null;
    };
    if (fields.length > 0 && (product === null || !['delivery', 'invoice', 'credit-note'].includes(input.type))) {
      return refuse(fields[0]!, 'notAllowed');
    }
    if (tracking === 'none') {
      return fields.length > 0 ? refuse(fields[0]!, 'notTracked') : {};
    }
    if (tracking === 'serial') {
      if (line.lotId !== undefined) {
        return refuse('lotId', 'notTracked');
      }
      const ratio = typeof product!.conversionRatio === 'number' && Number.isFinite(product!.conversionRatio) && product!.conversionRatio > 0 ? product!.conversionRatio : 1;
      const units = Math.round((line.qt / ratio) * 1e6) / 1e6;
      if (line.serials === undefined) {
        return input.stockMoves === true ? refuse('serials', 'serialsRequired') : {};
      }
      return input.stockMoves === true && !(Number.isInteger(units) && units === line.serials.length) ? refuse('serials', 'serialQuantity') : { serials: line.serials };
    }
    if (line.serials !== undefined) {
      return refuse('serials', 'notTracked');
    }
    if (line.lotId === undefined) {
      return {};
    }
    const lot = (product!.lots ?? []).find((candidate) => candidate.id.equals(line.lotId!));
    return lot === undefined ? refuse('lotId', 'lotUnknown') : { lot: { id: lot.id, code: lot.code, expiry: lot.expiry } };
  };

  /** A line the server copied: its price, discount and tax rate are the saved ones, no price list or quantity limit applies, and a product that is no longer in the catalog makes it a free line. */
  const resolveCopied = (copy: CopiedLine): Resolved => ({
    product: copy.productId === null ? null : (input.products.get(copy.productId.toHexString()) ?? null),
    tax: { rate: copy.taxData.value, data: copy.taxData },
    net: copy.net,
    gross: null,
    discount: copy.discount,
    quantity: copy.quantity,
    limit: null,
    explicit: true,
    listId: copy.listId,
    currency: copy.currency,
    timestampId: copy.timestampId,
    name: copy.name,
    xml: copy.xml,
    ...(copy.lot === undefined ? {} : { lot: copy.lot }),
    ...(copy.serials === undefined ? {} : { serials: copy.serials }),
    copied: true,
  });

  [...input.lines, ...(input.copied ?? [])].forEach((entry, index) => {
    const at = (field: string): string => `lines.${String(index)}.${field}`;
    const resolved = 'copied' in entry ? resolveCopied(entry) : resolveRequested(entry, index);
    if (resolved === null) {
      return;
    }
    const { product, tax, net, gross, discount, explicit } = resolved;
    const prices = unitPricesOf(dec(tax.rate), net, gross);

    // The quantity: what the price list lets be sold at its price, in all the lines of the product.
    let quantity = dec(resolved.quantity);
    const { limit } = resolved;
    if (product !== null && limit !== null && limit > 0) {
      const key = product.id.toHexString();
      const left = sub(dec(limit), sold.get(key) ?? ZERO);
      if (compare(quantity, left) > 0) {
        if (compare(left, ZERO) <= 0) {
          problems.push({ field: at('qt'), issue: 'maxQtSell' });
          return;
        }
        anomalies.push({ code: 'maxQtSell', line: index, requested: resolved.quantity, applied: num(left, QUANTITY_DECIMALS), max: limit });
        quantity = left;
      }
      sold.set(key, add(sold.get(key) ?? ZERO, quantity));
    }

    const unit = amountsOf(prices, quantity, dec(discount));
    if (Math.abs(unit.amounts.et.discountedPerQt) > MAX_DOCUMENT_AMOUNT || Math.abs(unit.amounts.it.discountedPerQt) > MAX_DOCUMENT_AMOUNT) {
      problems.push({ field: at('qt'), issue: 'maximum' });
      return;
    }
    const natura = isZero(prices.rate) ? tax.data.natura : null;
    if (isZero(prices.rate) && natura === null) {
      anomalies.push({ code: 'natureMissing', line: index });
    }
    const key = summaryKey(prices.rate, natura);
    let group = groups.get(key);
    if (group === undefined) {
      group = { rate: prices.rate, nature: natura, reference: null, totals: [], spreadTotals: [] };
      groups.set(key, group);
    }
    group.totals.push(unit.netTotal);
    if (natura !== null && group.reference === null) {
      group.reference = tax.data.description;
    }
    // The line total when the discount on the whole document is spread over the lines: every unit price reduced (or increased) by the percentage, then the quantity.
    if (adjust !== null) {
      const delta = percentOf(unit.unitNet, adjust.percent);
      const adjusted = adjust.type === 'discount' ? sub(unit.unitNet, delta) : add(unit.unitNet, delta);
      group.spreadTotals.push(round(mul(adjusted, quantity), AMOUNT8_SCALE));
    }

    const { name } = resolved;
    const load = input.type === 'order' && input.useLoadMeasureUnit && product !== null ? loadOf(product, quantity, index, anomalies) : null;
    calculated.push({
      index,
      product,
      timestampId: resolved.timestampId,
      name,
      displayName: typeof name === 'string' ? name : localizedOf(name, input.language),
      requestedQuantity: resolved.quantity,
      quantity: num(quantity, QUANTITY_DECIMALS),
      loadQuantity: load?.loadQuantity ?? null,
      conversionRatio: load?.conversionRatio ?? null,
      source: explicit ? 'explicit' : 'list',
      ...(resolved.xml === null ? {} : { xml: resolved.xml }),
      ...(resolved.lot === undefined ? {} : { lot: resolved.lot }),
      ...(resolved.serials === undefined ? {} : { serials: resolved.serials }),
      ...(resolved.copied === undefined ? {} : { copied: true as const }),
      price: {
        price: num(prices.net, AMOUNT8_SCALE),
        taxed: num(prices.gross, AMOUNT8_SCALE),
        tax: tax.rate,
        discount,
        listId: resolved.listId,
        currency: resolved.currency,
        taxData: tax.data,
      },
      calculated: unit.amounts,
      netTotal: unit.amounts.et.discountedPerQt,
      grossTotal: unit.amounts.it.discountedPerQt,
    });
  });
  if (problems.length > 0) {
    return { ok: false, problems };
  }

  const { summary, totals } = summarize([...groups.values()], adjust, input.discountLines && adjust?.amount === undefined);
  if (Math.abs(totals.total) > MAX_DOCUMENT_AMOUNT) {
    return { ok: false, problems: [{ field: 'lines', issue: 'maximum' }] };
  }
  return { ok: true, value: { lines: calculated, summary, totals, anomalies } };
}

/** The share of an amount of a whole invoice (`value` of the taxable amount `of`) that a document with the taxable amount `lines` (in cents) takes, in cents: nothing when either is not above zero, all of it when the document is the whole invoice or more. */
function shareOf(amount: { readonly value: number; readonly of: number }, lines: bigint): bigint {
  const value = round(dec(amount.value), AMOUNT2_SCALE).units;
  const whole = round(dec(amount.of), AMOUNT2_SCALE).units;
  if (lines <= 0n || whole <= 0n) {
    return 0n;
  }
  return lines >= whole ? value : (allocateProportionally(value, [lines, whole - lines])[0] as bigint);
}

/**
 * The summary by tax rate and nature and the totals, from the groups of lines. Without an adjustment the taxable amount of a group is the sum of its line totals rounded to two decimals; with the discount spread over the lines it is the sum of the reduced line totals; otherwise it is
 * the one of the group less (or plus) its share of the amount of the adjustment, split in cents by the largest remainder. The tax is always the one of the rounded taxable amount.
 */
function summarize(groups: readonly Group[], adjust: Adjust | null, spread: boolean): { readonly summary: CalcSummary[]; readonly totals: CalcTotals } {
  const before = groups.map((group) => taxableAmount(group.totals));
  let shares = before.map(() => 0n);
  if (adjust !== null && !spread) {
    const weights = before.map((taxable) => taxable.units);
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0n);
    const lines = taxableAmount(groups.flatMap((group) => group.totals));
    const amount = adjust.amount === undefined ? taxAmount(lines, adjust.percent).units : shareOf(adjust.amount, lines.units);
    // A discount never takes off more than the taxable amounts of the summaries: the percentage of the total of the lines, rounded once, may be one cent above the sum of the summaries rounded one by one (at 100 percent, or close to it), and that cent would
    // leave a summary below zero. The amount kept is the one `discountValue` stores, which is the one the electronic invoice then writes.
    const kept = adjust.type === 'discount' && amount > weightSum ? weightSum : amount;
    shares = weightSum > 0n ? allocateProportionally(kept, weights) : shares;
  }
  const sign = adjust?.type === 'discount' ? -1n : 1n;
  const after = groups.map((group, index) => {
    if (adjust === null) {
      return before[index] as Decimal;
    }
    return spread ? taxableAmount(group.spreadTotals) : add(before[index] as Decimal, decimal((shares[index] as bigint) * sign, AMOUNT2_SCALE));
  });
  const summary = groups.map((group, index): CalcSummary => {
    const taxable = after[index] as Decimal;
    const tax = taxAmount(taxable, group.rate);
    return {
      taxRate: num(group.rate, AMOUNT2_SCALE),
      taxNature: group.nature,
      taxReference: group.reference,
      taxableWithoutDiscount: num(before[index] as Decimal, AMOUNT2_SCALE),
      taxable: num(taxable, AMOUNT2_SCALE),
      tax: num(tax, AMOUNT2_SCALE),
      total: num(add(taxable, tax), AMOUNT2_SCALE),
    };
  });
  const sumOf = (values: readonly Decimal[]): Decimal => values.reduce((sum, value) => add(sum, value), ZERO);
  const taxableBefore = sumOf(before);
  const taxBefore = sumOf(groups.map((group, index) => taxAmount(before[index] as Decimal, group.rate)));
  const taxableAfter = sumOf(after);
  const taxAfter = sumOf(groups.map((group, index) => taxAmount(after[index] as Decimal, group.rate)));
  const difference = sub(taxableAfter, taxableBefore);
  const totals: CalcTotals = {
    totalTaxableWithoutDiscount: num(taxableBefore, AMOUNT2_SCALE),
    totalTaxable: num(taxableAfter, AMOUNT2_SCALE),
    totalTax: num(taxAfter, AMOUNT2_SCALE),
    totalWithoutDiscount: num(add(taxableBefore, taxBefore), AMOUNT2_SCALE),
    total: num(add(taxableAfter, taxAfter), AMOUNT2_SCALE),
    adjustmentType: adjust === null || (adjust.amount !== undefined && isZero(difference)) ? null : adjust.type,
    discountPercentage: adjust?.percentage ?? 0,
    discountValue: Math.abs(num(difference, AMOUNT2_SCALE)),
  };
  return { summary, totals };
}
