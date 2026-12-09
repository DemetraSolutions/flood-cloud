import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { MOVEMENT_LINES_CSV_COLUMNS, STOCK_AT_DATE_CSV_COLUMNS, STOCK_CSV_COLUMNS, movementLinesCsvHeader, movementLinesCsvLines, stockAtDateCsvHeader, stockAtDateCsvLines, stockCsvHeader, stockCsvLines } from '../../src/modules/warehouse/warehouse-reports.csv.ts';
import { printedMovement, stockAtDateRow, stockRow, totalMoney, totalQuantity } from '../../src/modules/warehouse/warehouse-reports.mapper.ts';
import { movementDetail } from '../../src/modules/warehouse/warehouse.mapper.ts';
import type { MovementDetail } from '../../src/modules/warehouse/warehouse.mapper.ts';
import type { StockAtDateRow, StockRow } from '../../src/modules/warehouse/warehouse-reports.mapper.ts';

/** The rows, the numbers and the files of the reports of the warehouse (step MG4), without a database. */
const place = new ObjectId();
const storage = new ObjectId();
const productId = new ObjectId();

describe('the rows of the stock', () => {
  const entry = (value: unknown, extra: Record<string, unknown> = {}) => ({ [`__${place.toHexString()}`]: { [`__${storage.toHexString()}`]: { value, ...extra } } });

  it('read an odd document tolerantly: a missing or null stock is zero, a ratio that is not a number is 1, a text or an infinity is an anomaly, anything else is left out', () => {
    const bare = stockRow({ _id: productId }, place, storage, 'weighted');
    assert.deepEqual(bare, { id: productId.toHexString(), name: null, code: null, barcode: null, loadUnit: null, saleUnit: null, ratio: 1, min: null, max: null, quantityLoad: 0, quantitySale: 0, unitCost: 0, value: 0, anomaly: false });
    const odd = stockRow({ _id: productId, title: 'T', barcode: 'x', quantity: 'x', lastAveragePrice: { total: 5 }, measureConversionRatio: -2 }, place, storage, 'last');
    assert.deepEqual([odd.barcode, odd.ratio, odd.quantityLoad, odd.unitCost], [null, 1, 0, 0]);
    const nulled = stockRow({ _id: productId, barcode: [{ value: 5 }], quantity: entry(null, { min: 'x', max: Number.POSITIVE_INFINITY }), lastAveragePrice: 'x' }, place, storage, 'average');
    assert.deepEqual([nulled.barcode, nulled.quantityLoad, nulled.min, nulled.max, nulled.unitCost], [null, 0, null, null, 0]);
    for (const stored of ['12', Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      const anomaly = stockRow({ _id: productId, quantity: entry(stored), lastAveragePrice: { total: { averagePrice: 2 } } }, place, storage, 'average');
      assert.deepEqual([anomaly.anomaly, anomaly.quantityLoad, anomaly.quantitySale, anomaly.value, anomaly.unitCost], [true, null, null, null, 2]);
    }
    const elsewhere = stockRow({ _id: productId, quantity: { [`__${place.toHexString()}`]: 'x' } }, place, storage, 'none');
    assert.deepEqual([elsewhere.quantityLoad, elsewhere.unitCost, elsewhere.value], [0, null, null]);
  });

  it('round the stock to the six decimals it keeps and the value to two, with no negative zero', () => {
    const row = stockRow({ _id: productId, measureConversionRatio: 3, quantity: entry(0.1 + 0.2), lastAveragePrice: { total: { weightedAveragePrice: 1.005 } } }, place, storage, 'weighted');
    assert.deepEqual([row.quantityLoad, row.quantitySale, row.value], [0.3, 0.9, 0.3]);
    assert.equal(stockRow({ _id: productId, quantity: entry(-0.001), lastAveragePrice: { total: { weightedAveragePrice: 0.1 } } }, place, storage, 'weighted').value, 0);
    assert.equal(totalMoney(0.1 + 0.2), 0.3);
    assert.equal(totalQuantity(1.0000004), 1);
  });
});

describe('the rows of the stock at a date', () => {
  it('value the stock at the weighted cost of the loads, and are zero for a product that was never moved', () => {
    assert.deepEqual(stockAtDateRow({ _id: productId, title: 'Birra', measureConversionRatio: 24 }, { quantity: 10, costQuantity: 8, cost: 17 }), {
      id: productId.toHexString(),
      name: 'Birra',
      code: null,
      barcode: null,
      loadUnit: null,
      saleUnit: null,
      ratio: 24,
      quantityLoad: 10,
      quantitySale: 240,
      unitCost: 2.13,
      value: 21.3,
    });
    assert.deepEqual([stockAtDateRow({ _id: productId }, undefined).quantityLoad, stockAtDateRow({ _id: productId }, undefined).value], [0, 0]);
    assert.equal(stockAtDateRow({ _id: productId }, { quantity: 5, costQuantity: 0, cost: 0 }).unitCost, 0);
  });
});

describe('the printed movements', () => {
  const stored = { _id: new ObjectId(), type: 'L', records: [{ product: { _id: productId }, quantity: 2, discountedPrice: 1.5 }, { product: { _id: new ObjectId() }, quantity: 1, discountedPrice: 10 }, 'x'] };
  it('keep all the lines, or only the ones of a product, with the total of the lines they keep', () => {
    assert.equal(printedMovement(stored, undefined).lines.length, 2);
    assert.equal(printedMovement(stored, undefined).totalAmount, 13);
    assert.deepEqual(printedMovement(stored, productId).lines.map((line) => line.product.id), [productId.toHexString()]);
    assert.equal(printedMovement(stored, productId).totalAmount, 3);
  });
});

describe('the CSV files', () => {
  const row = (fields: Partial<StockRow>): StockRow => ({ id: 'x', name: null, code: null, barcode: null, loadUnit: null, saleUnit: null, ratio: 1, min: null, max: null, quantityLoad: null, quantitySale: null, unitCost: null, value: null, anomaly: false, ...fields });
  const where = { place: 'Roma', storage: 'abc' };

  it('have a header as wide as their columns, in the order of the legacy file', () => {
    assert.equal(stockCsvHeader().split(';').length, STOCK_CSV_COLUMNS.length);
    assert.equal(stockAtDateCsvHeader().split(';').length, STOCK_AT_DATE_CSV_COLUMNS.length);
    assert.equal(movementLinesCsvHeader().split(';').length, MOVEMENT_LINES_CSV_COLUMNS.length);
    assert.ok(stockCsvHeader().startsWith('NOME;CODICE;BARCODE;UMC;UMS;RAPPORTO;PUNTO VENDITA;DEPOSITO;QT MIN;QT MAX;QT UMC;QT UMS;COSTO;VALORE'));
  });

  it('write a product with nothing as empty cells, Italian numbers and a formula as text', () => {
    assert.equal(stockCsvLines([row({})], where), ';;;;;1;Roma;abc;;;;;;\r\n');
    assert.equal(stockCsvLines([row({ name: '=1+1', code: '-x', quantityLoad: -1.5, quantitySale: 0.000001, unitCost: 1234.5, value: -2 })], where), "'=1+1;'-x;;;;1;Roma;abc;;;-1,5;0,000001;1234,50;-2,00\r\n");
    const atDate = (fields: Partial<StockAtDateRow>): StockAtDateRow => ({ id: 'x', name: null, code: null, barcode: null, loadUnit: null, saleUnit: null, ratio: 1, quantityLoad: 0, quantitySale: 0, unitCost: 0, value: 0, ...fields });
    assert.equal(stockAtDateCsvLines([atDate({})], where, '2026-03-01T23:30:00.000Z'), ';;;;;1;Roma;abc;02-03-2026 00:30:00;0;0;0,00;0,00\r\n');
  });

  it('write each line of each movement, with the name of the product in the language asked, in another one, or the one of the line; a movement that is broken is empty cells', () => {
    const detail = (stored: object): MovementDetail => movementDetail({ _id: new ObjectId(), ...stored });
    const text = movementLinesCsvLines(
      [
        detail({ date: new Date('2026-07-01T10:00:00Z'), type: 'L', rule: { name: 'Carico' }, placeId: place, storageId: storage, documentType: 'DDT', documentNumber: '9', note: '@x', records: [{ product: { code: 'P1', name: { it: 'Birra', en: 'Beer' } }, quantity: 2, price: 1, discount1: 5, discountedPrice: 0.95, value: 2, barcode: '800' }] }),
        detail({ records: [{ product: { name: { de: 'Bier' } } }, { product: { name: 'Plain' }, code: 'C2' }, { product: { name: {} }, name: 'Supplier name', code: 'S1' }, { product: {} }] }),
        detail({ documentType: 'Nota', placeId: new ObjectId(), records: [{}] }),
        detail({ documentNumber: '5', records: [] }),
      ],
      new Map([[place.toHexString(), 'Roma']]),
      new Map([[storage.toHexString(), 'Shop']]),
      'en',
    );
    const lines = text.split('\r\n').filter((line) => line !== '');
    assert.deepEqual(lines.map((line) => line.split(';').length), Array.from({ length: 6 }, () => 19));
    assert.equal(lines[0], `01-07-2026;12:00:00;L;Carico;Roma;Shop;DDT 9;'@x;P1;Beer;800;2;1,00;5,00;;;0,95;2;1,90`);
    assert.deepEqual(lines.slice(1, 5).map((line) => [line.split(';')[8], line.split(';')[9]]), [['', 'Bier'], ['C2', 'Plain'], ['S1', 'Supplier name'], ['', '']]);
    assert.equal(lines[1]!.split(';')[0], '');
    const emptyNames = detail({ records: [{ product: { name: 'x' } }] });
    const handmade = { ...emptyNames, lines: [{ ...emptyNames.lines[0]!, product: { ...emptyNames.lines[0]!.product, name: {} } }] };
    assert.equal(movementLinesCsvLines([handmade], new Map(), new Map(), 'en').split(';')[9], '');
    assert.equal(lines[5]!.split(';')[6], 'Nota');
  });
});
