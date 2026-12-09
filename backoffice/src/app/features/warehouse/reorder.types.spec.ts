import { fakeReorderRow } from '../../../testing/warehouse-reorder';
import { groupBySupplier, parseOrderQuantity, quantityText } from './reorder.types';

describe('reorder types', () => {
  it('groups the consecutive rows of a supplier, the products with none apart', () => {
    const a1 = fakeReorderRow({ productId: 'a1' });
    const a2 = fakeReorderRow({ productId: 'a2' });
    const b1 = fakeReorderRow({ productId: 'b1', supplier: { ...a1.supplier!, contactId: 's2', name: null } });
    const none = fakeReorderRow({ productId: 'n1', supplier: null });
    expect(groupBySupplier([a1, a2, b1, none]).map((group) => [group.supplierId, group.name, group.rows.map((row) => row.productId)])).toEqual([
      ['s1', 'Fornitore Uno', ['a1', 'a2']],
      ['s2', null, ['b1']],
      [null, null, ['n1']],
    ]);
    expect(groupBySupplier([])).toEqual([]);
  });

  it('reads a quantity for an order line', () => {
    expect(parseOrderQuantity('12')).toBe(12);
    expect(parseOrderQuantity(' 1,5 ')).toBe(1.5);
    expect(parseOrderQuantity('0')).toBeUndefined();
    expect(parseOrderQuantity('')).toBeUndefined();
    expect(parseOrderQuantity('-2')).toBeUndefined();
    expect(parseOrderQuantity('1.1234567')).toBeUndefined();
    expect(parseOrderQuantity('abc')).toBeUndefined();
  });

  it('writes a quantity with a comma', () => {
    expect(quantityText(2.5)).toBe('2,5');
    expect(quantityText(3)).toBe('3');
  });
});
