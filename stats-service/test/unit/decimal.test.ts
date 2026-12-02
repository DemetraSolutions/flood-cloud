import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Decimal128 } from 'mongodb';
import { ACCUMULATORS, MEASURE_NAMES, isDistinct, measureOf } from '../../src/semantic/catalog.ts';
import { DIVISION_DIGITS, ZERO, add, compare, divide, fromValue, parseDecimal, roundHalfAwayFromZero, subtract, toNumber } from '../../src/semantic/decimal.ts';
import type { Decimal } from '../../src/semantic/decimal.ts';
import { round2 } from '../../src/semantic/expressions.ts';
import { evaluate } from '../../src/semantic/merge.ts';

const D = (text: string): Decimal => parseDecimal(text);
const rounded = (text: string, places = 2): number => toNumber(roundHalfAwayFromZero(D(text), places));

test('parseDecimal reads plain numbers, exponent forms and what Decimal128 and String(number) print', () => {
  const cases: Array<[string, number]> = [
    ['12', 12],
    ['-12.50', -12.5],
    ['0.000', 0],
    ['1.5E-7', 1.5e-7],
    ['1E+3', 1000],
    ['1e+21', 1e21],
    ['-2.5e-3', -0.0025],
    ['1.00000000000000E+21', 1e21],
    ['123456789012345678901234567890.123', 123456789012345678901234567890.123],
  ];
  for (const [text, expected] of cases) {
    assert.equal(toNumber(D(text)), expected, text);
  }
  // exactness: 20 digits survive
  assert.equal(add(D('12345678901234567890.12345'), D('0.00001')).m, 1234567890123456789012346n);
  for (const bad of ['NaN', 'Infinity', '-Infinity', '', '1.', '.5', '1e', 'abc']) {
    assert.throws(() => D(bad), /Not a finite decimal/, bad);
  }
  assert.deepEqual(fromValue(Decimal128.fromString('0.30')), { m: 30n, e: -2 });
  assert.deepEqual(fromValue(7), { m: 7n, e: 0 });
  assert.deepEqual(fromValue(0.1), { m: 1n, e: -1 });
  assert.throws(() => fromValue(Number.NaN), /Not a finite/);
});

test('sums and differences are exact; the order of the terms changes nothing', () => {
  assert.equal(toNumber(add(D('0.1'), D('0.2'))), 0.3);
  assert.equal(toNumber(subtract(D('0.3'), D('0.1'))), 0.2);
  assert.equal(subtract(D('1E+3'), D('1E-20')).m, 10n ** 23n - 1n);
  assert.deepEqual(subtract(D('5'), D('5.00')), { m: 0n, e: -2 });
  const terms = ['0.1', '0.2', '0.3', '1e-7', '33.335', '-0.045', '1.5E+3', '1.665', '1.665', '1.665', '0.015', '123456789.123456789'];
  const total = (list: string[]): Decimal => list.reduce((sum, term) => add(sum, D(term)), ZERO);
  const reference = total(terms);
  let seed = 5;
  for (let round = 0; round < 200; round += 1) {
    const shuffled = [...terms];
    for (let position = shuffled.length - 1; position > 0; position -= 1) {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      const other = seed % (position + 1);
      [shuffled[position], shuffled[other]] = [shuffled[other] as string, shuffled[position] as string];
    }
    assert.equal(compare(total(shuffled), reference), 0);
    // cut into two partial sums and added: the same number
    const cut = round % terms.length;
    assert.equal(compare(add(total(shuffled.slice(0, cut)), total(shuffled.slice(cut))), reference), 0);
  }
});

test('compare is by value', () => {
  assert.equal(compare(D('1.0'), D('1')), 0);
  assert.equal(compare(D('1E+2'), D('99.99')), 1);
  assert.equal(compare(D('-1'), D('-1.001')), 1);
  assert.equal(compare(D('0.5'), D('1')), -1);
});

test('rounding is half away from zero: 2.675 gives 2.68, 2.665 gives 2.67, negatives mirror, exact ties are not left to the even digit', () => {
  const cases: Array<[string, number]> = [
    ['2.675', 2.68],
    ['2.665', 2.67],
    ['-2.675', -2.68],
    ['-2.665', -2.67],
    ['0.125', 0.13],
    ['0.135', 0.14],
    ['-0.125', -0.13],
    ['1.005', 1.01],
    ['10.005', 10.01],
    ['0.005', 0.01],
    ['-0.005', -0.01],
    ['0.004999999999999999', 0],
    ['0.0049', 0],
    ['2.5', 2.5],
    ['2.50', 2.5],
    ['1E+3', 1000],
    ['1.5E-2', 0.02],
    ['4.995', 5],
    ['0', 0],
    ['-0.0049', 0],
    ['123456789012345.675', 123456789012345.68],
  ];
  for (const [text, expected] of cases) {
    assert.equal(rounded(text), expected, text);
  }
  assert.equal(rounded('2.5', 0), 3);
  assert.equal(rounded('-2.5', 0), -3);
  assert.equal(rounded('2.4999', 0), 2);
  assert.ok(!Object.is(rounded('-0.0049'), -0), 'no negative zero');
});

test('division keeps at least 34 significant digits, is exact when it terminates and never makes a tie', () => {
  assert.equal(DIVISION_DIGITS >= 34, true);
  assert.equal(toNumber(divide(D('10'), D('4'))), 2.5);
  assert.equal(toNumber(roundHalfAwayFromZero(divide(D('5.35'), D('2')), 2)), 2.68); // 2.675 exactly
  assert.equal(toNumber(divide(D('-1'), D('3'))), -0.3333333333333333);
  const third = divide(D('1'), D('3'));
  assert.ok(third.m.toString().length >= 34);
  assert.equal(compare(roundHalfAwayFromZero(divide(D('2'), D('3')), 2), D('0.67')), 0);
  // a long divisor and a small dividend
  const small = divide(D('1E-30'), D('123456789.123456789012345678901234567890'));
  assert.ok(small.m.toString().length >= 34);
  assert.equal(toNumber(divide(D('0'), D('7'))), 0);
  assert.equal(toNumber(divide(D('1'), D('-4'))), -0.25);
  assert.throws(() => divide(D('1'), D('0')), RangeError);
  assert.equal(toNumber(divide(D('7E+20'), D('7E+20'))), 1);
});

test('zero denominators: the catalog divides through a guard, so every measure of the catalog is 0, never a failure', () => {
  const accumulators = [...new Set(MEASURE_NAMES.flatMap((measure) => measureOf(measure).accumulators))];
  assert.ok(accumulators.every((name) => name in ACCUMULATORS || isDistinct(name)));
  const zeros = (): Decimal => D('0.00');
  for (const measure of MEASURE_NAMES) {
    const value = evaluate(round2(measureOf(measure).finalize((name) => `$${name}`)), zeros);
    assert.equal(toNumber(value as Decimal), 0, measure);
  }
});

test('every measure of the catalog on known sums: exact results, rounded half away from zero', () => {
  const sums: Record<string, string> = {};
  [...new Set(MEASURE_NAMES.flatMap((measure) => measureOf(measure).accumulators))].forEach((name, position) => {
    sums[name] = `${String(position + 1)}.335`;
  });
  const read = (name: string): Decimal => D(sums[name] as string);
  const value = (measure: (typeof MEASURE_NAMES)[number]): number => toNumber(evaluate(round2(measureOf(measure).finalize((name) => `$${name}`)), read) as Decimal);
  // a measure that is one accumulator is that accumulator rounded: x.335 gives x.34 (half away from zero)
  assert.equal(value('revenue'), 1.34);
  assert.equal(value('salesCount'), 2.34);
  // a ratio of two of them, then rounded
  const ratio = (numerator: string, denominator: string): number => toNumber(roundHalfAwayFromZero(divide(read(numerator), read(denominator)), 2));
  assert.equal(value('averageTicket'), ratio('revenue', 'sales'));
  assert.equal(value('averageDiscount'), toNumber(roundHalfAwayFromZero(divide(add(add(read('receiptDiscount'), read('lineDiscount')), read('discountLines')), read('discountedSales')), 2)));
  assert.equal(value('marginAverage'), toNumber(roundHalfAwayFromZero(subtract(read('netWithAverageCost'), read('averageCost')), 2)));
  for (const measure of MEASURE_NAMES) {
    assert.ok(Number.isFinite(value(measure)), measure);
  }
});
