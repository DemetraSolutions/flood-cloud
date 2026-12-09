import { InventoryDifference, InventoryLine, InventorySession } from '../app/features/warehouse/inventory.types';

/** An inventory session that is open, with a progress of 3 counted of 10. */
export function fakeSession(overrides: Partial<InventorySession> = {}): InventorySession {
  return {
    id: '665f1c2e9b1d4a0012ab3801',
    placeId: '665f1c2e9b1d4a0012ab34b3',
    storageId: '665f1c2e9b1d4a0012ab3601',
    companyId: '665f1c2e9b1d4a0012ab34c1',
    name: 'Inventario di dicembre',
    categoryIds: [],
    blind: false,
    note: null,
    state: 'open',
    createdAt: '2026-12-04T10:30:00.000Z',
    createdBy: '665f1c2e9b1d4a0012ab34e1',
    updatedAt: '2026-12-04T10:40:00.000Z',
    progress: { perimeter: 10, counted: 3, withDifference: 2, increaseValue: 12.5, decreaseValue: 4 },
    confirmation: null,
    movements: { count: 0, ids: [] },
    canceledAt: null,
    canceledBy: null,
    ...overrides,
  };
}

/** A line of the count, not counted yet. */
export function fakeLine(overrides: Partial<InventoryLine> = {}): InventoryLine {
  return {
    productId: '665f1c2e9b1d4a0012ab3701',
    code: 'P1',
    name: { it: 'Birra chiara' },
    measureLoad: 'pz',
    countedQuantity: null,
    countedAt: null,
    countedBy: null,
    currentStock: 8,
    ...overrides,
  };
}

/** A difference: counted 10 against a stock of 8, worth 4. */
export function fakeDifference(overrides: Partial<InventoryDifference> = {}): InventoryDifference {
  return {
    productId: '665f1c2e9b1d4a0012ab3701',
    code: 'P1',
    name: { it: 'Birra chiara' },
    measureLoad: 'pz',
    countedQuantity: 10,
    countedAt: '2026-12-04T10:35:00.000Z',
    countedBy: '665f1c2e9b1d4a0012ab34e1',
    currentStock: 8,
    difference: 2,
    value: 4,
    ...overrides,
  };
}
