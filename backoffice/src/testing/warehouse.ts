import { ApiError } from '../app/core/api/api-error';
import { ApiErrorCode, ApiErrorDetail, ClientErrorCode } from '../app/core/api/api.types';
import { MovementDetail, MovementLine, MovementRow, SetupPlace, SetupRule, WarehouseSetup } from '../app/features/warehouse/warehouse.types';

/** A movement of the list: a manual load of two lines, not canceled. */
export function fakeMovementRow(overrides: Partial<MovementRow> = {}): MovementRow {
  return {
    id: '665f1c2e9b1d4a0012ab3501',
    type: 'L',
    date: '2026-12-04T10:30:00.000Z',
    rule: { id: 'load', name: 'Carico da fornitore', type: 'load', quantity: '+' },
    companyId: '665f1c2e9b1d4a0012ab34c1',
    placeId: '665f1c2e9b1d4a0012ab34b3',
    storageId: '665f1c2e9b1d4a0012ab3601',
    supplierId: '665f1c2e9b1d4a0012ab34f1',
    customerId: null,
    documentType: 'DDT',
    documentNumber: '123',
    documentDate: '2026-12-03T00:00:00.000Z',
    note: null,
    lineCount: 2,
    origin: { kind: 'manual', saleId: null, documentId: null },
    canceled: false,
    reversalOf: null,
    userId: '665f1c2e9b1d4a0012ab34e1',
    operation: null,
    ...overrides,
  };
}

/** A line of a movement. */
export function fakeMovementLine(overrides: Partial<MovementLine> = {}): MovementLine {
  return {
    product: { id: '665f1c2e9b1d4a0012ab3701', code: 'P1', name: 'Birra chiara', type: 'product', measureLoad: 'pz' },
    barcode: null,
    listId: null,
    code: null,
    name: null,
    quantity: 10,
    price: 2,
    tax: 22,
    discount1: 10,
    discount2: 0,
    discount3: null,
    discountedPrice: 1.8,
    value: 10,
    amount: 18,
    ...overrides,
  };
}

/** The detail of a manual load with one line. */
export function fakeMovementDetail(overrides: Partial<MovementDetail> = {}): MovementDetail {
  const { lineCount, ...row } = fakeMovementRow();
  void lineCount;
  return {
    ...row,
    lines: [fakeMovementLine()],
    totalAmount: 18,
    author: { userId: '665f1c2e9b1d4a0012ab34e1', storeKeyId: null, name: 'Mario Rossi' },
    insertDate: '2026-12-04T10:31:00.000Z',
    updateDate: null,
    cancellation: null,
    ...overrides,
  };
}

/** A rule of the setup: a load from a supplier. */
export function fakeRule(overrides: Partial<SetupRule> = {}): SetupRule {
  return { id: 'load', name: 'Carico da fornitore', type: 'L', counterpart: 'suppliers', quantity: '+', default: false, ...overrides };
}

/** A point of sale of the setup with two storages. */
export function fakePlace(overrides: Partial<SetupPlace> = {}): SetupPlace {
  return {
    id: '665f1c2e9b1d4a0012ab34b3',
    name: 'Bar Centrale',
    companyId: '665f1c2e9b1d4a0012ab34c1',
    companyName: 'Azienda Uno',
    storages: [
      { id: '665f1c2e9b1d4a0012ab3601', name: 'Cucina', cash: false },
      { id: '665f1c2e9b1d4a0012ab3602', name: 'Cantina', cash: true },
    ],
    ...overrides,
  };
}

/** The setup of the warehouse: the rules (a load from a supplier, an unload) and two points of sale of two companies. */
export function fakeSetup(overrides: Partial<WarehouseSetup> = {}): WarehouseSetup {
  return {
    rules: [fakeRule(), fakeRule({ id: 'unload', name: 'Scarico', type: 'D', counterpart: null, quantity: '-' })],
    places: [
      fakePlace(),
      fakePlace({ id: '665f1c2e9b1d4a0012ab34b4', name: 'Pub Nord', companyId: '665f1c2e9b1d4a0012ab34c2', companyName: 'Azienda Due', storages: [{ id: '665f1c2e9b1d4a0012ab3603', name: 'Magazzino', cash: false }] }),
    ],
    ...overrides,
  };
}

/** The error a failed write of the warehouse raises, as the interceptor builds it. */
export function fakeApiError(status: number, code: ApiErrorCode | ClientErrorCode, details: readonly ApiErrorDetail[] = [], retryAfterSeconds: number | null = null): ApiError {
  return new ApiError({ status, code, message: code, details, retryAfterSeconds });
}
