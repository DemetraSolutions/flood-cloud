import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { adjustmentBody, manualMovementBody, movementParams, movementsQuery, productionBody, transferBody } from '../../src/modules/warehouse/warehouse.schemas.ts';

/** The query and the body of the movements of the warehouse (step MG1). */
const id = new ObjectId().toHexString();
const line = (extra: Record<string, unknown> = {}) => ({ productId: id, quantity: 2, ...extra });
const body = (extra: Record<string, unknown> = {}) => ({ type: 'L', date: '2026-06-15T10:00:00.000Z', placeId: id, storageId: id, ruleId: 'l-1', lines: [line()], ...extra });
const details = (schema: Parameters<typeof validate>[0], value: unknown): Array<[string, string]> => {
  try {
    validate(schema, value, '(body)');
  } catch (error) {
    return (error as AppError).details!.map((detail) => [detail.field, detail.issue]);
  }
  return [];
};

describe('the query of the list of the movements', () => {
  it('accepts the filters of the allowlist and converts the ids and the dates', () => {
    const parsed = validate(
      movementsQuery,
      { limit: '10', cursor: 'abc', dateFrom: '2026-06-01', dateTo: '2026-06-30T00:00:00.000Z', type: 'DT', ruleId: 'x_1', companyId: id, placeId: id, storageId: id, supplierId: id, productId: id, origin: 'legacy', inventoryId: id },
      '(query)',
    );
    assert.equal(parsed.limit, 10);
    assert.equal(parsed.productId!.toHexString(), id);
    assert.equal(parsed.inventoryId!.toHexString(), id);
    assert.equal(parsed.dateTo!.toISOString(), '2026-06-30T00:00:00.000Z');
    assert.deepEqual(validate(movementsQuery, {}, '(query)'), {});
  });

  it('refuses an unknown parameter, a type or an origin out of the lists, a page out of the bounds, and a period that does not run forward', () => {
    assert.deepEqual(details(movementsQuery, { other: 'x' }), [['other', 'unknown']]);
    assert.deepEqual(details(movementsQuery, { sort: 'total' }), [['sort', 'enum']]);
    assert.deepEqual(validate(movementsQuery, { sort: '-lineCount' }, '(query)'), { sort: '-lineCount' });
    assert.deepEqual(details(movementsQuery, { type: 'X', origin: 'web', limit: '201' }), [['limit', 'maximum'], ['type', 'enum'], ['origin', 'enum']]);
    assert.deepEqual(details(movementsQuery, { limit: '0' }), [['limit', 'minimum']]);
    assert.deepEqual(details(movementsQuery, { ruleId: '$ne' }), [['ruleId', 'pattern']]);
    assert.deepEqual(details(movementsQuery, { dateFrom: '2026-06-10', dateTo: '2026-06-10' }), [['dateTo', 'incorrect']]);
    assert.deepEqual(details(movementsQuery, { dateFrom: '2026-06-10', dateTo: '2026-06-09' }), [['dateTo', 'incorrect']]);
  });
});

describe('the path of a movement', () => {
  it('needs an id and lets the group through', () => {
    assert.equal(validate(movementParams, { groupId: 'x', movementId: id }, '(params)').movementId.toHexString(), id);
    assert.deepEqual(details(movementParams, { movementId: 'nope' }), [['movementId', 'format']]);
  });
});

describe('the body of a manual movement', () => {
  it('accepts the whole body, with the quantity to six decimals and the prices to eight', () => {
    const parsed = validate(
      manualMovementBody,
      body({
        type: 'D',
        supplierId: id,
        customerId: id,
        documentType: 'DDT',
        documentNumber: '12/A',
        documentDate: '2026-06-14',
        note: 'Shelf refill',
        lines: [line({ quantity: 0.000001, barcode: '8000000000011', price: 12.34567891, tax: 22, discount1: 10, discount2: 5.5, discount3: 0, supplierListId: 'sl-1', supplierCode: 'C-1', supplierName: 'Beer 33cl' })],
      }),
      '(body)',
    );
    assert.equal(parsed.lines[0]!.quantity, 0.000001);
    assert.equal(parsed.documentDate!.toISOString(), '2026-06-14T00:00:00.000Z');
    assert.equal(validate(manualMovementBody, body({ lines: [line({ quantity: 1_000_000 })] }), '(body)').lines.length, 1);
  });

  it('needs the type, the date, the point of sale, the storage, the rule and at least one line, and only a load or an unload', () => {
    assert.deepEqual(details(manualMovementBody, { lines: [] }), [['type', 'required'], ['date', 'required'], ['placeId', 'required'], ['storageId', 'required'], ['ruleId', 'required'], ['lines', 'minLength']]);
    assert.deepEqual(details(manualMovementBody, body({ type: 'LC' })), [['type', 'enum']]);
    assert.deepEqual(details(manualMovementBody, body({ lines: Array.from({ length: 501 }, () => line()) })), [['lines', 'tooMany']]);
  });

  it('refuses unknown keys, the company and the operators of MongoDB, which the server never takes from the client', () => {
    assert.deepEqual(details(manualMovementBody, body({ companyId: id })), [['companyId', 'unknown']]);
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ $set: 1 })] })), [['lines.0.(key)', 'forbiddenKey']]);
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ discountedPrice: 1 })] })), [['lines.0.discountedPrice', 'unknown']]);
  });

  it('refuses a quantity that is zero, negative, too large or finer than six decimals, and a price or a rate that is out of its bounds', () => {
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ quantity: 0 })] })), [['lines.0.quantity', 'minimum']]);
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ quantity: -1 })] })), [['lines.0.quantity', 'minimum']]);
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ quantity: 1_000_001 })] })), [['lines.0.quantity', 'maximum']]);
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ quantity: 0.0000001 })] })), [['lines.0.quantity', 'minimum']]);
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ quantity: 1.0000005 })] })), [['lines.0.quantity', 'format']]);
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ price: -1, tax: 101, discount1: 100.1, discount2: -5, discount3: 1.00001 })] })), [
      ['lines.0.price', 'minimum'],
      ['lines.0.tax', 'maximum'],
      ['lines.0.discount1', 'maximum'],
      ['lines.0.discount2', 'minimum'],
      ['lines.0.discount3', 'format'],
    ]);
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ price: 0.000000001 })] })), [['lines.0.price', 'format']]);
    assert.deepEqual(details(manualMovementBody, body({ lines: [line({ quantity: '2' })] })), [['lines.0.quantity', 'type']]);
  });

  it('refuses a product that is in two lines, with the position of the second', () => {
    assert.deepEqual(details(manualMovementBody, body({ lines: [line(), line({ barcode: 'x' }), line()] })), [['lines.1.productId', 'incorrect'], ['lines.2.productId', 'incorrect']]);
  });

  it('refuses texts with hidden characters or too long, and dates outside the years the warehouse works in', () => {
    assert.deepEqual(details(manualMovementBody, body({ note: 'a\u0000b', documentNumber: '', documentType: 'x'.repeat(41) })), [['documentType', 'maxLength'], ['documentNumber', 'minLength'], ['note', 'pattern']]);
    assert.deepEqual(details(manualMovementBody, body({ date: '1999-12-31T23:59:59.000Z' })), [['date', 'incorrect']]);
    assert.deepEqual(details(manualMovementBody, body({ date: '2101-01-01', documentDate: '1990-01-01' })), [['date', 'incorrect'], ['documentDate', 'incorrect']]);
    assert.deepEqual(details(manualMovementBody, body({ documentDate: '2026-02-30' })), [['documentDate', 'format']]);
    assert.deepEqual(details(manualMovementBody, body({ ruleId: 'a b' })), [['ruleId', 'pattern']]);
  });
});

/** The bodies of the correction, the transfer and the production (step MG3). */
const place = new ObjectId().toHexString();
const storage = new ObjectId().toHexString();
const ref = (extra: Record<string, unknown> = {}) => ({ placeId: place, storageId: storage, ...extra });

describe('the body of a correction', () => {
  it('takes the counted quantities, zero included, with the date, the storage and a note', () => {
    const parsed = validate(adjustmentBody, { date: '2026-06-15', placeId: place, storageId: storage, note: 'Inventory', lines: [{ productId: id, countedQuantity: 0 }, { productId: new ObjectId().toHexString(), countedQuantity: 12.5 }] }, '(body)');
    assert.deepEqual(parsed.lines.map((entry) => entry.countedQuantity), [0, 12.5]);
    assert.equal(validate(adjustmentBody, { date: '2026-06-15', placeId: place, storageId: storage, lines: [{ productId: id, countedQuantity: 1 }] }, '(body)').note, undefined);
  });

  it('refuses a negative or too fine quantity, a product twice, more than 500 lines, unknown keys and a date out of the years', () => {
    const base = { date: '2026-06-15', placeId: place, storageId: storage };
    assert.deepEqual(details(adjustmentBody, { ...base, lines: [{ productId: id, countedQuantity: -1 }] }), [['lines.0.countedQuantity', 'minimum']]);
    assert.deepEqual(details(adjustmentBody, { ...base, lines: [{ productId: id, countedQuantity: 1.0000005 }] }), [['lines.0.countedQuantity', 'format']]);
    assert.deepEqual(details(adjustmentBody, { ...base, lines: [{ productId: id, countedQuantity: 1 }, { productId: id, countedQuantity: 2 }] }), [['lines.1.productId', 'incorrect']]);
    assert.deepEqual(details(adjustmentBody, { ...base, lines: Array.from({ length: 501 }, () => ({ productId: id, countedQuantity: 1 })) }), [['lines', 'tooMany']]);
    assert.deepEqual(details(adjustmentBody, { ...base, companyId: id, lines: [{ productId: id, countedQuantity: 1, quantity: 1 }] }), [['companyId', 'unknown'], ['lines.0.quantity', 'unknown']]);
    assert.deepEqual(details(adjustmentBody, { ...base, date: '1990-01-01', lines: [{ productId: id, countedQuantity: 1 }] }), [['date', 'incorrect']]);
    assert.deepEqual(details(adjustmentBody, {}), [['date', 'required'], ['placeId', 'required'], ['storageId', 'required'], ['lines', 'required']]);
  });
});

describe('the body of a transfer', () => {
  const other = ref({ storageId: new ObjectId().toHexString() });
  it('takes two storages and the quantities, and refuses the same storage twice', () => {
    assert.equal(validate(transferBody, { date: '2026-06-15', from: ref(), to: other, lines: [{ productId: id, quantity: 3 }] }, '(body)').lines[0]!.quantity, 3);
    assert.deepEqual(details(transferBody, { date: '2026-06-15', from: ref(), to: ref(), lines: [{ productId: id, quantity: 3 }] }), [['to.storageId', 'incorrect']]);
    assert.equal(validate(transferBody, { date: '2026-06-15', from: ref(), to: ref({ placeId: new ObjectId().toHexString() }), lines: [{ productId: id, quantity: 3 }] }, '(body)').lines.length, 1);
  });

  it('refuses a quantity that is not greater than zero, a product twice, and what is missing', () => {
    assert.deepEqual(details(transferBody, { date: '2026-06-15', from: ref(), to: other, lines: [{ productId: id, quantity: 0 }] }), [['lines.0.quantity', 'minimum']]);
    assert.deepEqual(details(transferBody, { date: '2026-06-15', from: ref(), to: other, lines: [{ productId: id, quantity: 2 }, { productId: id, quantity: 1 }] }), [['lines.1.productId', 'incorrect']]);
    assert.deepEqual(details(transferBody, { lines: [] }), [['date', 'required'], ['from', 'required'], ['to', 'required'], ['lines', 'minLength']]);
    assert.deepEqual(details(transferBody, { date: '2026-06-15', from: { placeId: place }, to: other, lines: [{ productId: id, quantity: 1 }] }), [['from.storageId', 'required']]);
  });
});

describe('the body of a production', () => {
  it('takes the product, the quantity and the two storages, which may be the same one', () => {
    const parsed = validate(productionBody, { date: '2026-06-15', productId: id, quantity: 2.5, from: ref(), to: ref(), note: 'Batch' }, '(body)');
    assert.deepEqual([parsed.quantity, parsed.note], [2.5, 'Batch']);
    assert.deepEqual(details(productionBody, { date: '2026-06-15', productId: id, quantity: 0, from: ref(), to: ref() }), [['quantity', 'minimum']]);
    assert.deepEqual(details(productionBody, { date: '2026-06-15', productId: id, quantity: 1, from: ref(), to: ref(), lines: [] }), [['lines', 'unknown']]);
    assert.deepEqual(details(productionBody, { date: '2101-01-01', productId: id, quantity: 1, from: ref(), to: ref() }), [['date', 'incorrect']]);
  });
});
