import {
  dateTimeIssue,
  dateTimeLocal,
  discountedPrice,
  emptyLine,
  firstDuplicate,
  instantOf,
  lineQuantity,
  lineValue,
  lineValueWithTax,
  LineModel,
  mergeLines,
  optionalIssue,
  pickProduct,
  quantityIssue,
  stockLineBody,
  tooPrecise,
  totals,
  withoutLine,
  withTracked,
} from './movement-model';

import { initialPart, NO_TRACKED, TrackedPart } from './tracking.types';

const line = (key: number, overrides: Partial<LineModel> = {}): LineModel => ({ ...emptyLine(key), ...overrides });

describe('quantity checks', () => {
  it('flags too many decimals', () => {
    expect(tooPrecise('1,1234567')).toBe(true);
    expect(tooPrecise('1.123456')).toBe(false);
    expect(tooPrecise('12')).toBe(false);
  });

  it('checks a quantity, with or without zero', () => {
    expect(quantityIssue('', false)).toBe('required');
    expect(quantityIssue('0', false)).toBe('minimum');
    expect(quantityIssue('0', true)).toBeUndefined();
    expect(quantityIssue('2.5', false)).toBeUndefined();
    expect(quantityIssue('1.1234567', false)).toBe('precision');
    expect(quantityIssue('abc', false)).toBe('format');
  });

  it('checks an optional number', () => {
    expect(optionalIssue('', 100)).toBeUndefined();
    expect(optionalIssue('101', 100)).toBe('maximum');
    expect(optionalIssue('5', 100)).toBeUndefined();
  });
});

describe('prices and totals', () => {
  it('applies the discounts one after the other', () => {
    expect(discountedPrice(line(1, { price: '10', discount1: '10', discount2: '10' }))).toBe(8.1);
    expect(discountedPrice(line(1, { price: '10' }))).toBe(10);
    expect(discountedPrice(line(1, { price: '' }))).toBeNull();
  });

  it('values a line', () => {
    expect(lineValue(line(1, { quantity: '3', price: '2,5' }))).toBe(7.5);
    expect(lineValue(line(1, { quantity: '', price: '2' }))).toBeNull();
    expect(lineValue(line(1, { quantity: '3', price: '' }))).toBeNull();
  });

  it('adds the tax to the value of a line, none meaning no tax', () => {
    expect(lineValueWithTax(line(1, { quantity: '2', price: '10', tax: '22' }))).toBeCloseTo(24.4);
    expect(lineValueWithTax(line(1, { quantity: '2', price: '10' }))).toBe(20);
    expect(lineValueWithTax(line(1, { quantity: '', price: '10' }))).toBeNull();
    expect(lineValueWithTax(line(1, { quantity: '2', price: '' }))).toBeNull();
    expect(totals([line(1, { quantity: '2', price: '10', tax: '22' })]).valueWithTax).toBe(24.4);
  });

  it('totals the quantities and the values', () => {
    expect(totals([line(1, { quantity: '1', price: '2' }), line(2, { quantity: '2' }), line(3)])).toEqual({ quantity: 3, value: 2, valueWithTax: 2 });
    expect(totals([])).toEqual({ quantity: 0, value: 0, valueWithTax: 0 });
  });
});

describe('duplicates', () => {
  it('finds the first repeated product', () => {
    const lines = [line(1, { productId: 'a' }), line(2, { productId: '' }), line(3, { productId: '' }), line(4, { productId: 'a' })];
    expect(firstDuplicate(lines)).toEqual({ index: 3, existing: 0 });
    expect(firstDuplicate([line(1, { productId: 'a' }), line(2, { productId: 'b' })])).toBeNull();
    expect(firstDuplicate([])).toBeNull();
  });

  it('merges the quantities into the first line', () => {
    const merged = mergeLines([line(1, { productId: 'a', quantity: '1,5' }), line(2, { productId: 'b' }), line(3, { productId: 'a', quantity: '2' })], 2, 0);
    expect(merged.map((l) => l.key)).toEqual([1, 2]);
    expect(merged[0].quantity).toBe('3.5');
    expect(mergeLines([line(1, { quantity: 'x' }), line(2)], 1, 0)[0].quantity).toBe('0');
  });
});

describe('stockLineBody', () => {
  it('carries only product and quantity without a supplier', () => {
    expect(stockLineBody(line(1, { productId: 'p', quantity: '2', price: '9' }), false, 'l')).toEqual({ productId: 'p', quantity: 2 });
  });

  it('carries the filled price fields and codes with a supplier', () => {
    expect(
      stockLineBody(line(1, { productId: 'p', quantity: '2', price: '9,5', tax: '22', discount1: '5', supplierCode: ' C ', supplierName: ' N ' }), true, 'list'),
    ).toEqual({ productId: 'p', quantity: 2, price: 9.5, tax: 22, discount1: 5, supplierCode: 'C', supplierName: 'N', supplierListId: 'list' });
    expect(stockLineBody(line(1, { productId: 'p', quantity: '2' }), true, '')).toEqual({ productId: 'p', quantity: 2 });
  });

  it('keeps a typed but unreadable number as 0 and an unreadable quantity as 0', () => {
    expect(stockLineBody(line(1, { productId: 'p', quantity: 'x', price: 'y' }), true, '')).toEqual({ productId: 'p', quantity: 0, price: 0 });
  });
});

describe('date and time', () => {
  it('writes and reads a datetime-local value', () => {
    const text = dateTimeLocal(Date.UTC(2026, 11, 4, 10, 5) / 1000);
    expect(text).toMatch(/^2026-12-0[34]T\d{2}:\d{2}$/);
    expect(instantOf('2026-12-04T10:30')).toBe(new Date('2026-12-04T10:30').toISOString());
    expect(instantOf('2026-12-04')).toBeNull();
    expect(instantOf('2026-13-45T10:30')).toBeNull();
  });

  it('reports the problem of a value', () => {
    expect(dateTimeIssue('')).toBe('required');
    expect(dateTimeIssue('x')).toBe('format');
    expect(dateTimeIssue('2026-12-04T10:30')).toBeUndefined();
  });
});

describe('line list edits', () => {
  it('picks and clears a product', () => {
    const lines = [line(1), line(2)];
    expect(pickProduct(lines, 1, { value: 'p', label: 'P' })[1]).toMatchObject({ productId: 'p', label: 'P' });
    expect(pickProduct(pickProduct(lines, 0, { value: 'p', label: 'P' }), 0, null)[0]).toMatchObject({ productId: '', label: '' });
    expect(pickProduct(lines, 1, null)[0]).toBe(lines[0]);
  });

  it('removes a line', () => {
    expect(withoutLine([line(1), line(2)], 0).map((l) => l.key)).toEqual([2]);
  });
});

describe('tracked lines', () => {
  const serials: TrackedPart = { ...initialPart('load', 'serial'), serials: ['a', 'b', 'c'] };
  const lots: TrackedPart = { ...initialPart('load', 'lot'), lots: [{ lotId: 'l', quantity: '1,5' }] };

  it('takes the quantity from the typed text, or from the lots and serial numbers', () => {
    expect(lineQuantity(line(1, { quantity: '2' }))).toBe(2);
    expect(lineQuantity(line(1, { quantity: 'x' }))).toBeNull();
    expect(lineQuantity(line(1, { quantity: '9', tracked: serials }))).toBe(3);
    expect(lineQuantity(line(1, { quantity: '9', tracked: lots }))).toBe(1.5);
    expect(lineQuantity(line(1, { quantity: '9', tracked: { ...lots, mode: 'auto' } }))).toBe(9);
  });

  it('values and totals use the derived quantity', () => {
    const tracked = line(1, { price: '2', tax: '10', tracked: serials });
    expect(lineValue(tracked)).toBe(6);
    expect(lineValueWithTax(tracked)).toBeCloseTo(6.6);
    expect(totals([tracked, line(2, { quantity: '1' })]).quantity).toBe(4);
  });

  it('sends the lots or serial numbers with the quantity of the line', () => {
    expect(stockLineBody(line(1, { productId: 'p', tracked: serials }), false, '')).toEqual({ productId: 'p', quantity: 3, serials: ['a', 'b', 'c'] });
    expect(stockLineBody(line(1, { productId: 'p', tracked: lots }), false, '', 'unload')).toEqual({ productId: 'p', quantity: 1.5, lots: [{ lotId: 'l', quantity: 1.5 }] });
    expect(stockLineBody(line(1, { productId: 'p', quantity: '2' }), false, '')).toEqual({ productId: 'p', quantity: 2 });
  });

  it('replaces the lots of one line only, and clears them when the product changes', () => {
    const lines = [line(1), line(2)];
    const next = withTracked(lines, 1, serials);
    expect(next[0].tracked).toBe(NO_TRACKED);
    expect(next[1].tracked).toBe(serials);
    expect(pickProduct(next, 1, { value: 'p', label: 'P' })[1].tracked).toBe(NO_TRACKED);
  });
});
