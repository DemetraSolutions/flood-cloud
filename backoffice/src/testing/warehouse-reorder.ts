import { ReorderRow } from '../app/features/warehouse/reorder.types';

/** A product below its minimum, to order from a supplier. */
export function fakeReorderRow(overrides: Partial<ReorderRow> = {}): ReorderRow {
  return {
    productId: '665f1c2e9b1d4a0012ab3701',
    code: 'P1',
    name: 'Birra chiara',
    barcode: '8000000000001',
    measureLoad: 'pz',
    stock: 2,
    min: 10,
    max: 24,
    quantity: 22,
    supplier: { contactId: 's1', name: 'Fornitore Uno', code: 'B-1', articleName: 'Birra 33cl', price: 1.2, discount1: null, discount2: null, discount3: null },
    ...overrides,
  };
}
