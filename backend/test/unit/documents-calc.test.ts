import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Tax } from '../../src/modules/groups/catalogs/taxes.ts';
import { calculateDocument, selectPriceRule } from '../../src/modules/documents/documents.calc.ts';
import type { CalcInput, CalcOutput, CalcProduct, CopiedLine, DocumentAdjustment } from '../../src/modules/documents/documents.calc.ts';
import type { BodyLine } from '../../src/modules/documents/documents.write.schemas.ts';
import { priceView } from '../../src/modules/products/products.pricing.ts';

/** The day of the document and the time zone of its point of sale: the validity of the prices is judged on them. */
const NOW = { day: '2026-12-03', timeZone: 'Europe/Rome' };
const LIST = 'list-1';
const idOf = (n: number): ObjectId => ObjectId.createFromHexString(n.toString(16).padStart(24, '0'));

/** A price rule as the catalog stores it. */
function rule(values: Record<string, unknown> = {}) {
  return priceView({ id: 'r', listId: LIST, currency: 'EUR', price: 10, taxed: 12.2, discount: 0, fromQt: 1, maxQtSell: null, startDate: null, endDate: null, taxData: { id: 'tax-22', value: 22, natura: null, description: null, department: 1 }, ...values });
}

/** A product of the catalog. */
function product(n: number, prices = [rule()], values: Partial<CalcProduct> = {}): CalcProduct {
  return { id: idOf(n), code: `C${String(n)}`, name: { it: `Prodotto ${String(n)}` }, type: 'simple', categories: [], departmentId: null, generic: false, warehouse: true, bundleProducts: [], conversionRatio: 1, loadUnit: 'kg', prices, ...values };
}

const TAXES = new Map<string, Tax>([
  ['tax-22', { id: 'tax-22', rate: 22, department: 1, description: null, vatNature: null }],
  ['tax-0', { id: 'tax-0', rate: 0, department: 2, description: 'Art. 10', vatNature: 'N4' }],
  ['tax-0-bare', { id: 'tax-0-bare', rate: 0, department: 3, description: null, vatNature: null }],
]);

/** A line of a product. */
const line = (n: number, qt: number, values: Partial<BodyLine> = {}): BodyLine => ({ productId: idOf(n), qt, ...values });

function input(lines: BodyLine[], products: CalcProduct[], values: Partial<CalcInput> = {}): CalcInput {
  return { type: 'delivery', lines, products: new Map(products.map((item) => [item.id.toHexString(), item])), taxes: TAXES, priceListId: LIST, ...NOW, language: 'it', adjustment: null, discountLines: false, useLoadMeasureUnit: false, ...values };
}

function ok(result: ReturnType<typeof calculateDocument>): CalcOutput {
  assert.ok(result.ok, JSON.stringify(result));
  return result.value;
}

function problems(result: ReturnType<typeof calculateDocument>): readonly { field: string; issue: string }[] {
  assert.ok(!result.ok);
  return result.problems;
}

describe('calculateDocument: lines', () => {
  it('prices a product from the price list with its rate, and gives the amounts in the names of the legacy', () => {
    const out = ok(calculateDocument(input([line(1, 2)], [product(1)])));
    const [first] = out.lines;
    assert.equal(first!.source, 'list');
    assert.deepEqual(first!.price, {
      price: 10,
      taxed: 12.2,
      tax: 22,
      discount: 0,
      listId: LIST,
      currency: 'EUR',
      taxData: { id: 'tax-22', value: 22, natura: null, description: null, department: 1 },
    });
    assert.deepEqual(first!.calculated, { et: { discounted: 10, perQt: 20, discountedPerQt: 20 }, it: { price: 12.2, discounted: 12.2, perQt: 24.4, discountedPerQt: 24.4 }, taxValue: 4.4 });
    assert.equal(first!.netTotal, 20);
    assert.equal(first!.grossTotal, 24.4);
    assert.equal(first!.displayName, 'Prodotto 1');
    assert.equal(first!.timestampId, null);
    assert.deepEqual(out.summary, [{ taxRate: 22, taxNature: null, taxReference: null, taxableWithoutDiscount: 20, taxable: 20, tax: 4.4, total: 24.4 }]);
    assert.deepEqual(out.totals, { totalTaxableWithoutDiscount: 20, totalTaxable: 20, totalTax: 4.4, totalWithoutDiscount: 24.4, total: 24.4, adjustmentType: null, discountPercentage: 0, discountValue: 0 });
    assert.deepEqual(out.anomalies, []);
  });

  it('applies the discount of the price list, and the one of the line instead of it when the line has one', () => {
    const discounted = product(1, [rule({ discount: 10 })]);
    const a = ok(calculateDocument(input([line(1, 1)], [discounted])));
    assert.equal(a.lines[0]!.price.discount, 10);
    assert.deepEqual(a.lines[0]!.calculated.et, { discounted: 9, perQt: 10, discountedPerQt: 9 });
    const b = ok(calculateDocument(input([line(1, 1, { discount: 50 })], [discounted])));
    assert.equal(b.lines[0]!.price.discount, 50);
    assert.equal(b.totals.totalTaxable, 5);
    const c = ok(calculateDocument(input([line(1, 1, { discount: 0 })], [discounted])));
    assert.equal(c.totals.totalTaxable, 10);
  });

  it('takes no discount and no currency from a rule that has none', () => {
    const bare = ok(calculateDocument(input([line(1, 1)], [product(1, [rule({ discount: null, currency: null })])])));
    assert.equal(bare.lines[0]!.price.discount, 0);
    assert.equal(bare.lines[0]!.price.currency, null);
  });

  it('works the net price out of the gross one of the rule when the rule has no net price, and takes the gross one from the net price', () => {
    const grossOnly = product(1, [rule({ price: null, taxed: 12.2 })]);
    const a = ok(calculateDocument(input([line(1, 1)], [grossOnly])));
    assert.equal(a.lines[0]!.price.price, 10);
    assert.equal(a.lines[0]!.price.taxed, 12.2);
    const netOnly = product(1, [rule({ price: 8.19672131, taxed: null })]);
    const b = ok(calculateDocument(input([line(1, 1)], [netOnly])));
    assert.equal(b.lines[0]!.price.taxed, 10);
  });

  it('takes an explicit net price, and works the gross one out of it with the rate of the product', () => {
    const out = ok(calculateDocument(input([line(1, 3, { net: 10.5 })], [product(1)])));
    const [first] = out.lines;
    assert.equal(first!.source, 'explicit');
    assert.equal(first!.price.listId, null);
    assert.equal(first!.price.currency, null);
    assert.equal(first!.price.price, 10.5);
    assert.equal(first!.price.taxed, 12.81);
    assert.equal(first!.price.tax, 22);
  });

  it('takes an explicit gross price, and works the net one out of it with the rate of the product (eight decimals)', () => {
    const out = ok(calculateDocument(input([line(1, 1, { gross: 10 })], [product(1)])));
    assert.equal(out.lines[0]!.price.price, 8.19672131);
    assert.equal(out.lines[0]!.price.taxed, 10);
    // The taxable amount and the tax of the summary add up to the price the user typed.
    assert.deepEqual(out.summary, [{ taxRate: 22, taxNature: null, taxReference: null, taxableWithoutDiscount: 8.2, taxable: 8.2, tax: 1.8, total: 10 }]);
    assert.equal(out.totals.total, 10);
  });

  it('takes the rate of an explicit price from the rule of the list, else from any rule of the product, never from the client', () => {
    const elsewhere = product(1, [rule({ listId: 'other', taxData: { id: 'tax-10', value: 10, natura: null, description: null, department: 1 } })]);
    const out = ok(calculateDocument(input([line(1, 1, { net: 100 })], [elsewhere])));
    assert.equal(out.lines[0]!.price.tax, 10);
    assert.equal(out.lines[0]!.price.taxed, 110);
    const none = ok(calculateDocument(input([line(1, 1, { net: 100 })], [elsewhere], { priceListId: null })));
    assert.equal(none.lines[0]!.price.tax, 10);
  });

  it('gives a product with a price and no price list at all an explicit-price-only line', () => {
    const result = calculateDocument(input([line(1, 1)], [product(1)], { priceListId: null }));
    assert.deepEqual(problems(result), [{ field: 'lines.0.price', issue: 'priceMissing' }]);
  });

  it('refuses a product with no price in the price list of the document, and an explicit price on a product with no tax rate at all', () => {
    const other = product(1, [rule({ listId: 'other' })]);
    assert.deepEqual(problems(calculateDocument(input([line(1, 1)], [other]))), [{ field: 'lines.0.price', issue: 'priceMissing' }]);
    const unusable = product(2, [rule({ taxData: { id: 't', value: null }, tax: null }), rule({ price: null, taxed: null }), rule({ price: -1 }), rule({ taxed: 2_000_000 }), rule({ discount: 101 }), rule({ taxData: { id: 't', value: 101 } })]);
    assert.deepEqual(problems(calculateDocument(input([line(2, 1, { net: 5 })], [unusable]))), [{ field: 'lines.0.price', issue: 'taxMissing' }]);
    assert.deepEqual(problems(calculateDocument(input([line(2, 1)], [unusable]))), [{ field: 'lines.0.price', issue: 'priceMissing' }]);
  });

  it('refuses a product that is not in the catalog of the group (any reason: missing, of another group, in the trash)', () => {
    assert.deepEqual(problems(calculateDocument(input([line(1, 1), line(9, 1)], [product(1)]))), [{ field: 'lines.1.productId', issue: 'incorrect' }]);
  });

  it('lets the name of a product be changed only when it is generic, and writes it in the language of the user', () => {
    assert.deepEqual(problems(calculateDocument(input([line(1, 1, { name: 'Altro' })], [product(1)]))), [{ field: 'lines.0.name', issue: 'notAllowed' }]);
    const out = ok(calculateDocument(input([line(1, 1, { name: 'Consulenza' })], [product(1, [rule()], { generic: true })], { language: 'en' })));
    assert.deepEqual(out.lines[0]!.name, { en: 'Consulenza' });
    assert.equal(out.lines[0]!.displayName, 'Consulenza');
  });

  it('keeps the stored name of a product, in the language asked for when it has it and otherwise the first it has; a name that is a text is shown as it is', () => {
    const named = product(1, [rule()], { name: { it: 'Caffè', en: 'Coffee' } });
    assert.equal(ok(calculateDocument(input([line(1, 1)], [named], { language: 'en' }))).lines[0]!.displayName, 'Coffee');
    assert.equal(ok(calculateDocument(input([line(1, 1)], [named], { language: 'de' }))).lines[0]!.displayName, 'Caffè');
    const text = product(1, [rule()], { name: 'Solo testo' });
    assert.equal(ok(calculateDocument(input([line(1, 1)], [text]))).lines[0]!.displayName, 'Solo testo');
    const odd = product(1, [rule()], { name: 42 });
    assert.equal(ok(calculateDocument(input([line(1, 1)], [odd]))).lines[0]!.displayName, null);
  });

  it('prices a free line with the tax rate of the group, and refuses a rate that is not one of the group', () => {
    const free: BodyLine = { qt: 2, name: 'Trasporto', net: 50, taxId: 'tax-22', timestampId: 'row-1' };
    const out = ok(calculateDocument(input([free], [])));
    const [first] = out.lines;
    assert.equal(first!.product, null);
    assert.equal(first!.timestampId, 'row-1');
    assert.deepEqual(first!.name, { it: 'Trasporto' });
    assert.deepEqual(first!.price.taxData, { id: 'tax-22', value: 22, natura: null, description: null, department: 1 });
    assert.equal(first!.price.taxed, 61);
    assert.equal(first!.loadQuantity, null);
    assert.deepEqual(problems(calculateDocument(input([{ ...free, taxId: 'tax-x' }], []))), [{ field: 'lines.0.taxId', issue: 'incorrect' }]);
  });

  it('puts the zero-rate lines in a summary of their own by nature, with the reference of the tax rate, and says when a zero-rate line has no nature', () => {
    const lines: BodyLine[] = [
      { qt: 1, name: 'Esente', net: 10, taxId: 'tax-0' },
      { qt: 1, name: 'Esente 2', net: 5, taxId: 'tax-0' },
      { qt: 1, name: 'Senza natura', net: 1, taxId: 'tax-0-bare' },
      { qt: 1, name: 'Ordinaria', net: 100, taxId: 'tax-22' },
    ];
    const out = ok(calculateDocument(input(lines, [])));
    assert.deepEqual(out.summary, [
      { taxRate: 0, taxNature: 'N4', taxReference: 'Art. 10', taxableWithoutDiscount: 15, taxable: 15, tax: 0, total: 15 },
      { taxRate: 0, taxNature: null, taxReference: null, taxableWithoutDiscount: 1, taxable: 1, tax: 0, total: 1 },
      { taxRate: 22, taxNature: null, taxReference: null, taxableWithoutDiscount: 100, taxable: 100, tax: 22, total: 122 },
    ]);
    assert.deepEqual(out.anomalies, [{ code: 'natureMissing', line: 2 }]);
  });

  it('refuses an amount beyond the limits, in a line and in the document', () => {
    assert.deepEqual(problems(calculateDocument(input([{ qt: 1_000_000, name: 'Grande', net: 1_000_000, taxId: 'tax-22' }], []))), [{ field: 'lines.0.qt', issue: 'maximum' }]);
    const near = { qt: 1_000_000, name: 'Quasi', net: 99_999, taxId: 'tax-0' };
    assert.deepEqual(problems(calculateDocument(input([near, near], []))), [{ field: 'lines', issue: 'maximum' }]);
  });

  it('collects the problems of every line', () => {
    const result = calculateDocument(input([line(9, 1), line(1, 1, { name: 'x' }), { qt: 1, name: 'Libera', net: 1, taxId: 'nope' }], [product(1)]));
    assert.deepEqual(problems(result).map((entry) => entry.field), ['lines.0.productId', 'lines.1.name', 'lines.2.taxId']);
  });

  it('rounds the amounts of a line to eight decimals and the taxable amount of the summary to two', () => {
    const out = ok(calculateDocument(input([{ qt: 3, name: 'Tre', net: 0.333333, taxId: 'tax-22' }], [])));
    assert.equal(out.lines[0]!.calculated.et.discountedPerQt, 0.999999);
    assert.equal(out.totals.totalTaxable, 1);
    assert.equal(out.totals.totalTax, 0.22);
    assert.equal(out.totals.total, 1.22);
  });
});

describe('calculateDocument: price lists with tiers, dates and quantity limits', () => {
  const tiers = product(1, [rule({ price: 10, taxed: 12.2, fromQt: 1 }), rule({ price: 8, taxed: 9.76, fromQt: 10 }), rule({ price: 6, taxed: 7.32, fromQt: 100 })]);

  it('takes the tier the quantity of the whole document reaches, the lines of the same product adding up, whatever the order of the rules', () => {
    const shuffled = product(1, [...tiers.prices].reverse());
    for (const item of [tiers, shuffled]) {
      assert.equal(ok(calculateDocument(input([line(1, 5)], [item]))).lines[0]!.price.price, 10);
      assert.equal(ok(calculateDocument(input([line(1, 10)], [item]))).lines[0]!.price.price, 8);
      assert.equal(ok(calculateDocument(input([line(1, 99.5)], [item]))).lines[0]!.price.price, 8);
      assert.equal(ok(calculateDocument(input([line(1, 100)], [item]))).lines[0]!.price.price, 6);
      const split = ok(calculateDocument(input([line(1, 6), line(1, 6)], [item])));
      assert.deepEqual(
        split.lines.map((entry) => entry.price.price),
        [8, 8],
      );
    }
  });

  it('gives a quantity below the first quantity of the base price the base price (a weight under one unit)', () => {
    assert.equal(ok(calculateDocument(input([line(1, 0.5)], [tiers]))).lines[0]!.price.price, 10);
    // No base price (the first tier starts above one): nothing prices a smaller quantity.
    const noBase = product(1, [rule({ fromQt: 5 })]);
    assert.deepEqual(problems(calculateDocument(input([line(1, 2)], [noBase]))), [{ field: 'lines.0.price', issue: 'priceMissing' }]);
    assert.equal(ok(calculateDocument(input([line(1, 5)], [noBase]))).lines[0]!.price.price, 10);
  });

  it('takes a rule with no first quantity as the base price', () => {
    const open = product(1, [rule({ fromQt: null })]);
    assert.equal(ok(calculateDocument(input([line(1, 0.25)], [open]))).lines[0]!.price.price, 10);
  });

  it('prefers a rule with dates that is valid now, ignores one that is not, and falls back to the rules without dates', () => {
    const dated = (values: Record<string, unknown>) => rule({ price: 5, taxed: 6.1, startDate: '2026-12-01T00:00:00.000Z', endDate: '2026-12-31T00:00:00.000Z', ...values });
    const base = rule();
    assert.equal(ok(calculateDocument(input([line(1, 1)], [product(1, [base, dated({})])]))).lines[0]!.price.price, 5);
    assert.equal(ok(calculateDocument(input([line(1, 1)], [product(1, [base, dated({ startDate: '2026-12-04T00:00:00.000Z' })])]))).lines[0]!.price.price, 10);
    assert.equal(ok(calculateDocument(input([line(1, 1)], [product(1, [base, dated({ endDate: '2026-12-02T00:00:00.000Z' })])]))).lines[0]!.price.price, 10);
    // Only one end of the period: it is still a period.
    assert.equal(ok(calculateDocument(input([line(1, 1)], [product(1, [base, dated({ startDate: null })])]))).lines[0]!.price.price, 5);
    assert.equal(ok(calculateDocument(input([line(1, 1)], [product(1, [base, dated({ endDate: null })])]))).lines[0]!.price.price, 5);
    // A dated rule that does not reach the quantity is skipped in favour of the undated one that does.
    assert.equal(ok(calculateDocument(input([line(1, 1)], [product(1, [base, dated({ fromQt: 5 })])]))).lines[0]!.price.price, 10);
    // Only a dated rule, and not valid now: no price.
    assert.deepEqual(problems(calculateDocument(input([line(1, 1)], [product(1, [dated({ endDate: '2026-12-02T00:00:00.000Z' })])]))), [{ field: 'lines.0.price', issue: 'priceMissing' }]);
  });

  it('judges the dates on the day of the document, never on the clock', () => {
    const dated = product(1, [rule({ startDate: '2026-12-01T00:00:00.000Z', endDate: '2026-12-31T00:00:00.000Z' })]);
    assert.equal(ok(calculateDocument(input([line(1, 1)], [dated], { day: '2026-12-15' }))).lines[0]!.price.price, 10);
    assert.equal(problems(calculateDocument(input([line(1, 1)], [dated], { day: '2027-01-15' }))).length, 1);
    assert.equal(problems(calculateDocument(input([line(1, 1)], [dated], { day: '2026-11-30' }))).length, 1);
  });

  it('compares days in the time zone of the point of sale, both ends included', () => {
    // A period written as instants: from 1 December 00:00 in Rome (2026-11-30T23:00Z) to 31 December 23:59 in Rome (2026-12-31T22:59Z).
    const dated = product(1, [rule({ startDate: '2026-11-30T23:00:00.000Z', endDate: '2026-12-31T22:59:00.000Z' })]);
    const on = (day: string, timeZone: string) => calculateDocument(input([line(1, 1)], [dated], { day, timeZone }));
    assert.ok(on('2026-12-01', 'Europe/Rome').ok);
    assert.ok(on('2026-12-31', 'Europe/Rome').ok);
    assert.equal(problems(on('2026-11-30', 'Europe/Rome')).length, 1);
    assert.equal(problems(on('2027-01-01', 'Europe/Rome')).length, 1);
    // In New York the same instants are the 30 November and the 31 December: the period starts a day earlier.
    assert.ok(on('2026-11-30', 'America/New_York').ok);
    assert.equal(problems(on('2027-01-01', 'America/New_York')).length, 1);
  });

  it('selectPriceRule gives null without a price list and takes the first of two equal tiers', () => {
    assert.equal(selectPriceRule(tiers, null, 1, NOW), null);
    const twins = product(1, [rule({ price: 1, taxed: 1.22 }), rule({ price: 2, taxed: 2.44 })]);
    assert.equal(selectPriceRule(twins, LIST, 1, NOW)!.net, 1);
  });

  it('cuts a line at the quantity the price list lets be sold (maxQtSell) and says so', () => {
    const limited = product(1, [rule({ maxQtSell: 5 })]);
    const out = ok(calculateDocument(input([line(1, 8)], [limited])));
    assert.equal(out.lines[0]!.quantity, 5);
    assert.equal(out.lines[0]!.requestedQuantity, 8);
    assert.equal(out.totals.totalTaxable, 50);
    assert.deepEqual(out.anomalies, [{ code: 'maxQtSell', line: 0, requested: 8, applied: 5, max: 5 }]);
    // Within the limit: nothing to say.
    assert.deepEqual(ok(calculateDocument(input([line(1, 5)], [limited]))).anomalies, []);
  });

  it('sells no more than the limit in all the lines of a product, and refuses the line that is left with nothing', () => {
    const limited = product(1, [rule({ maxQtSell: 4 })]);
    const out = ok(calculateDocument(input([line(1, 3), line(1, 3)], [limited])));
    assert.deepEqual(
      out.lines.map((entry) => entry.quantity),
      [3, 1],
    );
    assert.deepEqual(out.anomalies, [{ code: 'maxQtSell', line: 1, requested: 3, applied: 1, max: 4 }]);
    assert.deepEqual(problems(calculateDocument(input([line(1, 4), line(1, 1)], [limited]))), [{ field: 'lines.1.qt', issue: 'maxQtSell' }]);
  });

  it('does not limit an explicit price, nor a limit of zero', () => {
    const limited = product(1, [rule({ maxQtSell: 2 })]);
    assert.equal(ok(calculateDocument(input([line(1, 8, { net: 3 })], [limited]))).lines[0]!.quantity, 8);
    const zero = product(1, [rule({ maxQtSell: 0 })]);
    assert.equal(ok(calculateDocument(input([line(1, 8)], [zero]))).lines[0]!.quantity, 8);
  });
});

describe('calculateDocument: discount or surcharge on the whole document', () => {
  const lines = [line(1, 1), line(2, 1), line(3, 1)];
  const catalog = [product(1, [rule({ price: 100 })]), product(2, [rule({ price: 50, taxData: { id: 'tax-10', value: 10, natura: null, description: null, department: 1 } })]), product(3, [rule({ price: 30, taxData: { id: 'tax-0', value: 0, natura: 'N4', description: 'Art. 10', department: 2 } })])];
  const adjust = (type: DocumentAdjustment['type'], percentage: number): DocumentAdjustment => ({ type, percentage });

  /** The invariant of every total: taxable plus tax, in each group and in the document. */
  function consistent(out: CalcOutput): void {
    for (const group of out.summary) {
      assert.equal(Math.round((group.taxable + group.tax) * 100), Math.round(group.total * 100));
    }
    assert.equal(Math.round((out.totals.totalTaxable + out.totals.totalTax) * 100), Math.round(out.totals.total * 100));
    assert.equal(Math.round(out.summary.reduce((sum, group) => sum + group.taxable, 0) * 100), Math.round(out.totals.totalTaxable * 100));
    assert.equal(Math.round(out.summary.reduce((sum, group) => sum + group.tax, 0) * 100), Math.round(out.totals.totalTax * 100));
  }

  it('does nothing without a discount: the legacy figures, by tax rate and nature', () => {
    const out = ok(calculateDocument(input(lines, catalog)));
    assert.equal(out.totals.totalTaxable, 180);
    assert.equal(out.totals.totalTax, 27);
    assert.equal(out.totals.total, 207);
    assert.equal(out.totals.adjustmentType, null);
    consistent(out);
  });

  it('reduces the taxable amount and the tax of every group by a discount, split in proportion to the taxable amounts (not only the total)', () => {
    const out = ok(calculateDocument(input(lines, catalog, { adjustment: adjust('discount', 10) })));
    assert.deepEqual(
      out.summary.map((group) => [group.taxableWithoutDiscount, group.taxable, group.tax, group.total]),
      [
        [100, 90, 19.8, 109.8],
        [50, 45, 4.5, 49.5],
        [30, 27, 0, 27],
      ],
    );
    assert.deepEqual(out.totals, { totalTaxableWithoutDiscount: 180, totalTaxable: 162, totalTax: 24.3, totalWithoutDiscount: 207, total: 186.3, adjustmentType: 'discount', discountPercentage: 10, discountValue: 18 });
    consistent(out);
  });

  it('increases them by a surcharge', () => {
    const out = ok(calculateDocument(input(lines, catalog, { adjustment: adjust('surcharge', 5) })));
    assert.deepEqual(
      out.summary.map((group) => [group.taxable, group.tax]),
      [
        [105, 23.1],
        [52.5, 5.25],
        [31.5, 0],
      ],
    );
    assert.deepEqual(out.totals, { totalTaxableWithoutDiscount: 180, totalTaxable: 189, totalTax: 28.35, totalWithoutDiscount: 207, total: 217.35, adjustmentType: 'surcharge', discountPercentage: 5, discountValue: 9 });
    consistent(out);
  });

  it('splits the cents of a discount by the largest remainder, the parts adding up to the amount', () => {
    const odd = [product(1, [rule({ price: 33.33 })]), product(2, [rule({ price: 33.33, taxData: { id: 'tax-10', value: 10, natura: null, description: null, department: 1 } })]), product(3, [rule({ price: 33.34, taxData: { id: 'tax-4', value: 4, natura: null, description: null, department: 1 } })])];
    const out = ok(calculateDocument(input(lines, odd, { adjustment: adjust('discount', 10) })));
    assert.deepEqual(
      out.summary.map((group) => group.taxable),
      [33.33 - 3.33, 33.33 - 3.33, 33.34 - 3.34].map((value) => Math.round(value * 100) / 100),
    );
    assert.equal(out.totals.discountValue, 10);
    consistent(out);
  });

  it('spreads the discount over the lines when the company does, the totals being the ones of the lines reduced', () => {
    const odd = [product(1, [rule({ price: 33.33 })]), product(2, [rule({ price: 33.33, taxData: { id: 'tax-10', value: 10, natura: null, description: null, department: 1 } })]), product(3, [rule({ price: 33.34, taxData: { id: 'tax-4', value: 4, natura: null, description: null, department: 1 } })])];
    const out = ok(calculateDocument(input(lines, odd, { adjustment: adjust('discount', 10), discountLines: true })));
    // 33.33 x 0.9 = 29.997 and 33.34 x 0.9 = 30.006: each line is reduced, then rounded in its summary.
    assert.deepEqual(
      out.summary.map((group) => group.taxable),
      [30, 30, 30.01],
    );
    assert.equal(out.totals.discountValue, 9.99);
    consistent(out);
    const raised = ok(calculateDocument(input([line(1, 2)], [product(1, [rule({ price: 10 })])], { adjustment: adjust('surcharge', 10), discountLines: true })));
    assert.equal(raised.totals.totalTaxable, 22);
    assert.equal(raised.totals.discountValue, 2);
    consistent(raised);
  });

  it('gives a discount of one hundred percent a taxable amount of zero', () => {
    const out = ok(calculateDocument(input(lines, catalog, { adjustment: adjust('discount', 100) })));
    assert.equal(out.totals.totalTaxable, 0);
    assert.equal(out.totals.total, 0);
    assert.equal(out.totals.discountValue, 180);
  });

  it('never takes off more than the summaries have: a discount of one hundred percent leaves every summary at zero, never one below it', () => {
    // 1.004 and 1.004: each summary rounds to 1.00, the total of the lines to 2.01; the cent above the summaries is not taken off.
    const free = [
      { name: 'Uno', net: 1.004, taxId: 'tax-22', qt: 1 },
      { name: 'Due', net: 1.004, taxId: 'tax-0', qt: 1 },
    ];
    const out = ok(calculateDocument(input(free, [], { adjustment: adjust('discount', 100) })));
    assert.deepEqual(out.summary.map((group) => [group.taxableWithoutDiscount, group.taxable, group.tax, group.total]), [[1, 0, 0, 0], [1, 0, 0, 0]]);
    assert.deepEqual([out.totals.totalTaxable, out.totals.total, out.totals.discountValue], [0, 0, 2]);
    // A surcharge has no such ceiling.
    const more = ok(calculateDocument(input(free, [], { adjustment: adjust('surcharge', 100) })));
    assert.equal(more.totals.discountValue, 2.01);
  });

  it('does not divide by nothing when every price is zero', () => {
    const free = [product(1, [rule({ price: 0, taxed: 0 })])];
    const out = ok(calculateDocument(input([line(1, 3)], free, { adjustment: adjust('discount', 10) })));
    assert.equal(out.totals.total, 0);
    assert.equal(out.totals.discountValue, 0);
  });
});

describe('calculateDocument: discount or surcharge on the whole document saved as an amount', () => {
  const catalog1 = [product(1, [rule({ price: 10 })])];
  const amountOf = (type: 'discount' | 'surcharge', value: number, of: number, values: Partial<CalcInput> = {}, qt = 2) => ok(calculateDocument(input([line(1, qt)], catalog1, { adjustment: { type, percentage: 0, amount: { value, of }, }, ...values }))).totals;

  it('takes the share of the amount that the taxable amount of the document is of the one of the invoice, by the largest remainder in cents', () => {
    assert.deepEqual(amountOf('discount', 5, 25), { totalTaxableWithoutDiscount: 20, totalTaxable: 16, totalTax: 3.52, totalWithoutDiscount: 24.4, total: 19.52, adjustmentType: 'discount', discountPercentage: 0, discountValue: 4 });
    assert.deepEqual([amountOf('surcharge', 5, 25).totalTaxable, amountOf('surcharge', 5, 25).discountValue, amountOf('surcharge', 5, 25).adjustmentType], [24, 4, 'surcharge']);
    assert.equal(amountOf('discount', 1, 30).discountValue, 0.67);
  });

  it('takes the whole amount when the document is the whole invoice or more, never a discount above its own taxable amount, and nothing when either is not above zero', () => {
    assert.equal(amountOf('discount', 5, 20).discountValue, 5);
    assert.equal(amountOf('discount', 5, 10).discountValue, 5);
    assert.deepEqual([amountOf('discount', 100, 20).totalTaxable, amountOf('discount', 100, 20).discountValue], [0, 20]);
    const none = amountOf('discount', 5, 0);
    assert.deepEqual([none.adjustmentType, none.discountValue, none.totalTaxable], [null, 0, 20]);
    const negative = amountOf('discount', 5, 25, {}, -2);
    assert.deepEqual([negative.adjustmentType, negative.discountValue, negative.totalTaxable], [null, 0, -20]);
  });

  it('is not spread over the lines, even for a company that spreads the discount', () => {
    const spread = amountOf('discount', 5, 25, { discountLines: true });
    assert.deepEqual([spread.totalTaxable, spread.discountValue], [16, 4]);
  });
});

describe('calculateDocument: unit of load of an order', () => {
  it('gives every product line its quantity in the unit of load, to six decimals, only for an order that uses it', () => {
    const boxes = product(1, [rule()], { conversionRatio: 12 });
    const out = ok(calculateDocument(input([line(1, 6)], [boxes], { type: 'order', useLoadMeasureUnit: true })));
    assert.equal(out.lines[0]!.loadQuantity, 0.5);
    assert.equal(out.lines[0]!.conversionRatio, 12);
    const third = ok(calculateDocument(input([line(1, 1)], [product(1, [rule()], { conversionRatio: 3 })], { type: 'order', useLoadMeasureUnit: true })));
    assert.equal(third.lines[0]!.loadQuantity, 0.333333);
    assert.equal(ok(calculateDocument(input([line(1, 6)], [boxes], { type: 'order', useLoadMeasureUnit: false }))).lines[0]!.loadQuantity, null);
    assert.equal(ok(calculateDocument(input([line(1, 6)], [boxes], { type: 'delivery', useLoadMeasureUnit: true }))).lines[0]!.loadQuantity, null);
  });

  it('uses one for a ratio that is not a number above zero, with the anomaly, and gives a free line no unit of load', () => {
    for (const ratio of [0, -2, Number.NaN, 'x', null, undefined]) {
      const out = ok(calculateDocument(input([line(1, 4), { qt: 1, name: 'Libera', net: 1, taxId: 'tax-22' }], [product(1, [rule()], { conversionRatio: ratio })], { type: 'order', useLoadMeasureUnit: true })));
      assert.equal(out.lines[0]!.loadQuantity, 4, String(ratio));
      assert.equal(out.lines[0]!.conversionRatio, 1);
      assert.equal(out.lines[1]!.loadQuantity, null);
      assert.deepEqual(out.anomalies, [{ code: 'invalidRatio', line: 0 }]);
    }
  });
});

describe('calculateDocument: lines copied by the server', () => {
  const TAX = { id: 'tax-10', value: 10, natura: null, description: null, department: 2 };
  const copy = (values: Partial<CopiedLine> = {}): CopiedLine => ({ copied: true, productId: idOf(1), timestampId: null, name: { it: 'Salvato' }, quantity: 3, net: 7, discount: 10, listId: 'old', currency: 'EUR', taxData: TAX, xml: null, ...values });

  it('keeps the price, the discount and the tax rate it was saved with, whatever the price list says now, and the name as saved for a free line', () => {
    const out = ok(calculateDocument(input([], [product(1, [rule({ price: 99, maxQtSell: 1 })])], { copied: [copy(), copy({ productId: null, xml: { AltriDatiGestionali: [] } })] })));
    const [first, free] = out.lines;
    assert.deepEqual([first!.source, first!.quantity, first!.price.price, first!.price.discount, first!.price.tax, first!.price.listId, first!.netTotal, first!.xml], ['explicit', 3, 7, 10, 10, 'old', 18.9, undefined]);
    assert.deepEqual([first!.product?.id, free!.product, free!.name, free!.xml, out.anomalies], [idOf(1), null, { it: 'Salvato' }, { AltriDatiGestionali: [] }, []]);
    assert.equal(out.totals.totalTaxable, 37.8);
  });

  it('makes a free line of a product that is no longer in the catalog, after the lines of the request', () => {
    const out = ok(calculateDocument(input([line(2, 1)], [product(2)], { copied: [copy({ productId: idOf(77) })] })));
    assert.deepEqual(out.lines.map((entry) => [entry.index, entry.product?.id ?? null, entry.price.price]), [[0, idOf(2), 10], [1, null, 7]]);
  });
});
