import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import { createStoreContactsAudit } from '../../src/modules/store-contacts/store-contacts.audit.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { SALES_WAREHOUSE_RULES, saleBody, saleLine } from '../helpers/store-sales.ts';
import { createNumberingIndexGuard } from '../../src/modules/document-numbering/numbering.indexes.ts';
import { createNumberingService } from '../../src/modules/document-numbering/numbering.service.ts';
import { createInvoiceGuard } from '../../src/modules/sales/sales.invoice.guard.ts';
import { createLoyaltyService } from '../../src/modules/loyalty/loyalty.service.ts';
import { createSalesKeyIndexGuard } from '../../src/modules/sales/sales.key-index.ts';
import { createSalesWriteService } from '../../src/modules/sales/sales.write.service.ts';
import type { SaleCreated, SalesWriteContext, SalesWriteDeps } from '../../src/modules/sales/sales.write.service.ts';
import { DETAIL_PROJECTION, saleDetail } from '../../src/modules/sales/sales.mapper.ts';
import { createStockIndexGuard } from '../../src/modules/stock/stock.indexes.ts';
import { createStockService } from '../../src/modules/stock/stock.service.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { cancelSaleBody, createSaleBody, patchSaleBody, refundSaleBody } from '../../src/modules/sales/sales.write.schemas.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';

const NOW = Date.parse('2026-11-27T12:00:00Z');

describe('lots and serial numbers in the sales (step LT3)', () => {
  let ctx: TestDatabases;
  before(async () => {
    ctx = await openTestDatabases();
  });
  after(async () => ctx.cleanup());

  async function world(tracking = true, overrides: Partial<SalesWriteDeps> = {}) {
    const groupId = new ObjectId();
    const placeId = new ObjectId();
    const companyId = new ObjectId();
    const cash = new ObjectId();
    await ctx.databases.common().collection('groups').insertOne({ _id: groupId, settings: { warehouse: true, stockTracking: tracking }, warehouseRules: SALES_WAREHOUSE_RULES });
    await ctx.databases.common().collection('places').insertOne({ _id: placeId, groupId, storages: [{ id: cash, cash: true }] });
    const db = ctx.databases.group(groupId, 'cluster0');
    const caller = principalOf('SA', { groupId });
    const access = (await accessFor(caller, groupId))! as GroupAccess;
    const logs = memoryLogger();
    const activity = memoryActivityLog();
    const stockIndexes = createStockIndexGuard(ctx.databases, logs.logger);
    const numberingIndexes = createNumberingIndexGuard(ctx.databases, logs.logger);
    const service = createSalesWriteService({
      databases: ctx.databases,
      keyIndex: createSalesKeyIndexGuard(ctx.databases, logs.logger),
      stock: createStockService({ databases: ctx.databases, indexes: stockIndexes, now: () => NOW }),
      stockOver: (joined) => createStockService({ databases: joined, nested: true, indexes: stockIndexes, now: () => NOW }),
      warehouseIndexes: { ensure: async () => undefined },
      loyaltyOver: (joined) => createLoyaltyService({ databases: joined, nested: true }),
      invoiceGuard: createInvoiceGuard({ rateLimiter: memoryRateLimiter(), activityLog: activity, logger: logs.logger, limits: { perMinute: 1000, perDay: 1000 } }),
      numbering: createNumberingService({ databases: ctx.databases, indexes: numberingIndexes, now: () => NOW }),
      numberingOver: (joined) => createNumberingService({ databases: joined, nested: true, indexes: numberingIndexes, now: () => NOW }),
      activityLog: activity,
      audit: createStoreContactsAudit({ activityLog: activity, rateLimiter: memoryRateLimiter(), logger: logs.logger, now: () => NOW, limits: { perOperation: 100, perDay: 1000 } }),
      storeUsers: { findUser: async () => null },
      logger: logs.logger,
      now: () => NOW,
      ...overrides,
    });
    const context: SalesWriteContext = { caller, access, companyId, placeId, request: { requestId: 'req-1', ip: null, userAgent: null }, store: null };
    const lotDoc = (code: string, expiry: string | null, day = 1): Document => ({ _id: new ObjectId(), code, expiry: expiry === null ? null : new Date(expiry), supplierId: null, insertDate: new Date(Date.UTC(2026, 0, day)), updateDate: new Date(Date.UTC(2026, 0, day)) });
    const product = async (fields: Document = {}, stock = 10, lots: Record<string, number> = {}): Promise<ObjectId> => {
      const _id = new ObjectId();
      await db.collection('products').insertOne({ _id, code: 'P', name: { it: 'P' }, type: 'product', availability: { warehouse: true }, measureConversionRatio: 1, barcode: [], quantity: { [`__${placeId.toHexString()}`]: { [`__${cash.toHexString()}`]: { value: stock, ...(Object.keys(lots).length === 0 ? {} : { lots: Object.fromEntries(Object.entries(lots).map(([key, amount]) => [`__${key}`, amount])) }) } } }, ...fields });
      return _id;
    };
    const serialProduct = async (numbers: string[], fields: Document = {}): Promise<ObjectId> => {
      const _id = await product({ tracking: 'serial', ...fields, serials: numbers.map((number) => ({ number, placeId, storageId: cash, insertDate: new Date(NOW) })) }, numbers.length);
      return _id;
    };
    const level = async (productId: ObjectId): Promise<{ value: number; lots: Record<string, number> }> => {
      const found = (((await db.collection('products').findOne({ _id: productId }))!['quantity'] as Document)[`__${placeId.toHexString()}`][`__${cash.toHexString()}`]) as Document;
      return { value: found['value'] as number, lots: Object.fromEntries(Object.entries((found['lots'] as Document | undefined) ?? {}).map(([key, amount]) => [key.slice(2), amount as number])) };
    };
    const serialsOf = async (productId: ObjectId): Promise<string[]> => (((await db.collection('products').findOne({ _id: productId }))!['serials'] as Document[] | undefined) ?? []).map((entry) => entry['number'] as string).sort();
    const stock = async (productId: ObjectId): Promise<number> => (await level(productId)).value;
    const body = (productId: ObjectId, overrides: Document = {}) => validate(createSaleBody, JSON.parse(JSON.stringify(saleBody([saleLine(productId)], overrides))), '(body)');
    const make = (lines: Document[], overrides: Document = {}) => validate(createSaleBody, JSON.parse(JSON.stringify(saleBody(lines, overrides))), '(body)');
    const addLot = async (productId: ObjectId, lot: Document): Promise<void> => {
      await db.collection('products').updateOne({ _id: productId }, { $push: { lots: lot } } as never);
    };
    return { db, caller, context, service, activity, logs, product, serialProduct, addLot, stock, level, serialsOf, lotDoc, body, make, placeId, groupId };
  }


  const id = (created: { result: unknown }): ObjectId => new ObjectId((created.result as SaleCreated).id);
  const refundOf = (timestampId: string, products: Document[]) => validate(refundSaleBody, { timestampId, date: '2026-11-28T09:00:00.000Z', products }, '(body)');
  const hex = (value: ObjectId): string => value.toHexString();

  it('saves the lot of a line and takes the sold quantity from it; a refund puts it back in the same lot and a cancellation undoes the sale exactly', async () => {
    const w = await world();
    const [a, b] = [w.lotDoc('A', '2026-12-01'), w.lotDoc('B', '2027-01-01')];
    const item = await w.product({ tracking: 'lotExpiry', lots: [a, b] }, 10, { [hex(a['_id'])]: 5, [hex(b['_id'])]: 5 });
    const created = await w.service.create(w.context, w.make([saleLine(item, { qt: 3, lot: { id: hex(b['_id']), code: 'B', expiry: '2027-01-01', other: 1 } })]));
    const saved = (await w.db.collection('sales').findOne({}))!['products'][0];
    assert.deepEqual([saved.lot.id.equals(b['_id']), saved.lot.code, saved.lot.expiry, saved.lot.other], [true, 'B', new Date('2027-01-01'), undefined]);
    assert.deepEqual(await w.level(item), { value: 7, lots: { [hex(a['_id'])]: 5, [hex(b['_id'])]: 2 } });
    await w.service.refund(w.context, id(created), refundOf('R-1', [{ index: 0, quantity: 1 }]), null);
    assert.deepEqual((await w.level(item)).lots, { [hex(a['_id'])]: 5, [hex(b['_id'])]: 3 });
    await w.service.cancel(w.context, id(created), validate(cancelSaleBody, { date: '2026-11-28T10:00:00.000Z' }, '(body)'), null);
    assert.deepEqual(await w.level(item), { value: 10, lots: { [hex(a['_id'])]: 5, [hex(b['_id'])]: 5 } });
  });

  it('keeps a lot only for a product tracked by lot, in a group that tracks; an unknown or foreign lot is an anomaly and never a refusal', async () => {
    const w = await world();
    const a = w.lotDoc('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 4, { [hex(a['_id'])]: 4 });
    const plain = await w.product({}, 4);
    const created = await w.service.create(w.context, w.make([saleLine(item, { qt: 1, lot: { id: hex(new ObjectId()) } }), saleLine(plain, { qt: 1, timestampId: 'l2', lot: { code: 'A' }, serials: ['X'] })]));
    assert.equal(created.created, true);
    const products = (await w.db.collection('sales').findOne({}))!['products'] as Document[];
    assert.equal(products[1]!['lot'], undefined);
    assert.equal(products[1]!['serials'], undefined);
    assert.deepEqual(await w.level(item), { value: 3, lots: { [hex(a['_id'])]: 4 } });
    const anomalies = (await w.db.collection('sales').findOne({}))!['floodCloud'].anomalies as Document[];
    assert.ok(anomalies.some((entry) => JSON.stringify(entry).includes('lotUnknown')));
    const off = await world(false);
    const lotted = await off.product({ tracking: 'lot', lots: [off.lotDoc('A', null)] }, 4);
    await off.service.create(off.context, off.make([saleLine(lotted, { qt: 1, lot: { code: 'A' }, serials: ['S'] })]));
    const saved = (await off.db.collection('sales').findOne({}))!['products'][0];
    assert.deepEqual([saved.lot, saved.serials], [undefined, undefined]);
  });

  it('refuses a serial product sold without the numbers or with the wrong count (422 on products.N.serials), but not a component of a menu or a return', async () => {
    const w = await world();
    const item = await w.serialProduct(['S1', 'S2', 'S3']);
    const refused = async (lines: Document[]) => w.service.create(w.context, w.make(lines)).then(() => null, (error: { details: Document[] }) => error.details.map((entry) => [entry['field'], entry['issue']]));
    assert.deepEqual(await refused([saleLine(item, { qt: 2 })]), [['products.0.serials', 'serialsRequired']]);
    assert.deepEqual(await refused([saleLine(item, { qt: 2, serials: ['S1'] })]), [['products.0.serials', 'serialQuantity']]);
    assert.deepEqual(await refused([saleLine(item, { qt: 1, serials: ['S1', 'S2'] })]), [['products.0.serials', 'serialQuantity']]);
    assert.deepEqual(await w.serialsOf(item), ['S1', 'S2', 'S3']);
    const sold = await w.service.create(w.context, w.make([saleLine(item, { qt: 2, serials: ['S1 ', 'S3'] })]));
    assert.equal(sold.created, true);
    assert.deepEqual(await w.serialsOf(item), ['S2']);
    assert.deepEqual((await w.db.collection('sales').findOne({}))!['products'][0].serials, ['S1', 'S3']);
    // A return line (negative quantity) is never refused for its numbers.
    const other = await w.product({}, 5);
    const returned = await w.service.create(w.context, w.make([saleLine(other, { qt: 2 }), saleLine(item, { qt: -1, serials: ['S3'], timestampId: 'line-2' })], { timestampId: 'T-2', totals: { taxable: 10, tax: 2.2, total: 12.2 }, payments: { cash: 12.2 }, fiscalReceiptInfo: { date: '2026-11-27T10:00:04.000Z', report: 101, number: 13, amount: 12.2 } }));
    assert.equal(returned.created, true);
    assert.deepEqual(await w.serialsOf(item), ['S2', 'S3']);
  });

  it('shows the lot and the serial numbers of a line and of a refund in the detail of the backoffice, and nothing for an untracked sale (step LT7)', async () => {
    const w = await world();
    const a = w.lotDoc('A', '2026-12-01');
    const lotted = await w.product({ tracking: 'lotExpiry', lots: [a] }, 10, { [hex(a['_id'])]: 10 });
    const item = await w.serialProduct(['S1', 'S2']);
    const plain = await w.product();
    const detailOf = async (created: { result: unknown }) => saleDetail((await w.db.collection('sales').findOne({ _id: id(created) }, { projection: DETAIL_PROJECTION }))!, new Map(), null, true, null);
    const tracked = await w.service.create(w.context, w.make([saleLine(lotted, { qt: 1, lot: { id: hex(a['_id']), code: 'A', expiry: '2026-12-01' } }), saleLine(item, { qt: 2, timestampId: 'l2', serials: ['S1', 'S2'] })], { totals: { taxable: 20, tax: 4.4, total: 24.4 }, payments: { cash: 24.4 }, fiscalReceiptInfo: { date: '2026-11-27T10:00:04.000Z', report: 101, number: 21, amount: 24.4 } }));
    await w.service.refund(w.context, id(tracked), refundOf('R-L7', [{ index: 1, quantity: 1, serials: ['S2'] }]), null);
    const detail = await detailOf(tracked);
    assert.deepEqual(detail.products.map((line) => [line.lot, line.serials]), [[{ id: hex(a['_id']), code: 'A', expiry: '2026-12-01' }, []], [null, ['S1', 'S2']]]);
    assert.equal(JSON.stringify(detail).includes('resolvedId'), false);
    assert.deepEqual(detail.refunds[0]!.products.map((good) => [good.index, good.quantity, good.serials]), [[1, 1, ['S2']]]);
    const untracked = await w.service.create(w.context, w.make([saleLine(plain, { qt: 1 })], { timestampId: 'T-L7' }));
    assert.deepEqual((await detailOf(untracked)).products.map((line) => [line.lot, line.serials]), [[null, []]]);
  });

  it('refunds a serial number typed in a decomposed form: the body is normalized to NFC like the saved numbers', async () => {
    const w = await world();
    const composed = 'S\u00E9-1';
    const decomposed = 'Se\u0301-1';
    const item = await w.serialProduct([composed, 'S2']);
    const created = await w.service.create(w.context, w.make([saleLine(item, { qt: 2, serials: [decomposed, 'S2'] })], { totals: { taxable: 20, tax: 4.4, total: 24.4 }, payments: { cash: 24.4 }, fiscalReceiptInfo: { date: '2026-11-27T10:00:04.000Z', report: 101, number: 31, amount: 24.4 } }));
    assert.deepEqual((await w.db.collection('sales').findOne({}))!['products'][0].serials, [composed, 'S2']);
    await w.service.refund(w.context, id(created), refundOf('R-NFC', [{ index: 0, quantity: 1, serials: [decomposed] }]), null);
    assert.deepEqual(await w.serialsOf(item), [composed]);
    assert.deepEqual(((await w.db.collection('sales').findOne({}))!['refund'] as Document[])[0]!['returnedGoods'][0].serials, [composed]);
  });

  it('refunds serial numbers: the ones a line has left when the quantity allows no choice, those named otherwise, with the refusals of the body', async () => {
    const w = await world();
    const item = await w.serialProduct(['S1', 'S2', 'S3', 'S4']);
    const created = await w.service.create(w.context, w.make([saleLine(item, { qt: 3, serials: ['S1', 'S2', 'S3'] })], { totals: { taxable: 30, tax: 6.6, total: 36.6 }, payments: { cash: 36.6 }, fiscalReceiptInfo: { date: '2026-11-27T10:00:04.000Z', report: 101, number: 12, amount: 36.6 } }));
    const refuse = async (products: Document[]) => w.service.refund(w.context, id(created), refundOf(`R-${String(Math.random())}`, products), null).then(() => null, (error: { details: Document[] }) => error.details.map((entry) => [entry['field'], entry['issue']]));
    assert.deepEqual(await refuse([{ index: 0, quantity: 1 }]), [['products.0.serials', 'serialsRequired']]);
    assert.deepEqual(await refuse([{ index: 0, quantity: 2, serials: ['S1'] }]), [['products.0.serials', 'serialQuantity']]);
    assert.deepEqual(await refuse([{ index: 0, quantity: 1, serials: ['S9'] }]), [['products.0.serials', 'serialsNotInLine']]);
    await w.service.refund(w.context, id(created), refundOf('R-1', [{ index: 0, quantity: 1, serials: ['S2'] }]), null);
    assert.deepEqual(await w.serialsOf(item), ['S2', 'S4']);
    assert.deepEqual(await refuse([{ index: 0, quantity: 1, serials: ['S2'] }]), [['products.0.serials', 'serialsNotInLine']]);
    // Two numbers left and two returned: no choice, the sale takes them.
    await w.service.refund(w.context, id(created), refundOf('R-2', [{ index: 0, quantity: 2 }]), null);
    assert.deepEqual(await w.serialsOf(item), ['S1', 'S2', 'S3', 'S4']);
    const refunds = (await w.db.collection('sales').findOne({}))!['refund'] as Document[];
    assert.deepEqual(refunds.map((entry) => entry['returnedGoods'].map((good: Document) => good['serials'])), [[['S2']], [['S1', 'S3']]]);
    const whole = await w.service.create(w.context, w.make([saleLine(item, { qt: 1, serials: ['S4'] })], { timestampId: 'T-3', totals: { taxable: 10, tax: 2.2, total: 12.2 }, payments: { cash: 12.2 }, fiscalReceiptInfo: { date: '2026-11-27T10:00:04.000Z', report: 101, number: 14, amount: 12.2 } }));
    await w.service.refund(w.context, id(whole), refundOf('R-3', [{ index: 0, quantity: 1 }]), null);
    assert.deepEqual(await w.serialsOf(item), ['S1', 'S2', 'S3', 'S4']);
    // Cancelling a sale with a partial refund gives back exactly what the refund left.
    const again = await w.service.create(w.context, w.make([saleLine(item, { qt: 2, serials: ['S1', 'S2'] })], { timestampId: 'T-4', totals: { taxable: 20, tax: 4.4, total: 24.4 }, payments: { cash: 24.4 }, fiscalReceiptInfo: { date: '2026-11-27T10:00:04.000Z', report: 101, number: 15, amount: 24.4 } }));
    await w.service.refund(w.context, id(again), refundOf('R-4', [{ index: 0, quantity: 1, serials: ['S1'] }]), null);
    assert.deepEqual(await w.serialsOf(item), ['S1', 'S3', 'S4']);
    await w.service.cancel(w.context, id(again), validate(cancelSaleBody, { date: '2026-11-28T10:00:00.000Z' }, '(body)'), null);
    assert.deepEqual(await w.serialsOf(item), ['S1', 'S2', 'S3', 'S4']);
  });

  it('takes the lot of a returned line (negative quantity) back into the lot the line names', async () => {
    const w = await world();
    const a = w.lotDoc('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 2, { [hex(a['_id'])]: 2 });
    const other = await w.product({}, 5);
    await w.service.create(w.context, w.make([saleLine(other, { qt: 2 }), saleLine(item, { qt: -1, lot: { code: 'a' }, timestampId: 'line-2' })], { totals: { taxable: 10, tax: 2.2, total: 12.2 }, payments: { cash: 12.2 }, fiscalReceiptInfo: { date: '2026-11-27T10:00:04.000Z', report: 101, number: 12, amount: 12.2 } }));
    assert.deepEqual(await w.level(item), { value: 3, lots: { [hex(a['_id'])]: 3 } });
  });

  const totalsOf = (pieces: number, number: number) => ({ timestampId: `T-${String(number)}`, totals: { taxable: pieces * 10, tax: pieces * 2.2, total: pieces * 12.2 }, payments: { cash: pieces * 12.2 }, fiscalReceiptInfo: { date: '2026-11-27T10:00:04.000Z', report: 101, number, amount: pieces * 12.2 } });
  const anomaliesOf = async (w: Awaited<ReturnType<typeof world>>): Promise<string[]> => (((await w.db.collection('sales').findOne({}))!['floodCloud'].anomalies ?? []) as Document[]).map((entry) => JSON.stringify(entry));

  it('pins the lot a line was resolved to when it was sold: a lot created afterwards with the same code moves nothing in a refund, an amendment or a cancellation', async () => {
    const w = await world();
    const a = w.lotDoc('A', null);
    const item = await w.product({ tracking: 'lot', lots: [a] }, 4, { [hex(a['_id'])]: 4 });
    const created = await w.service.create(w.context, w.make([saleLine(item, { qt: 2, lot: { code: 'Later' } })]));
    assert.equal((await w.db.collection('sales').findOne({}))!['products'][0].lot.resolvedId, null);
    assert.deepEqual(await w.level(item), { value: 2, lots: { [hex(a['_id'])]: 4 } });
    const later = w.lotDoc('Later', null, 2);
    await w.addLot(item, later);
    await w.service.refund(w.context, id(created), refundOf('R-1', [{ index: 0, quantity: 1 }]), null);
    assert.deepEqual(await w.level(item), { value: 3, lots: { [hex(a['_id'])]: 4 } });
    await w.service.amend(w.context, id(created), validate(patchSaleBody, { lotteryCode: 'ABCD1234' }, '(body)'), null);
    assert.deepEqual(await w.level(item), { value: 3, lots: { [hex(a['_id'])]: 4 } });
    await w.service.cancel(w.context, id(created), validate(cancelSaleBody, { date: '2026-11-28T10:00:00.000Z' }, '(body)'), null);
    assert.deepEqual(await w.level(item), { value: 4, lots: { [hex(a['_id'])]: 4 } });
    assert.ok(!(await anomaliesOf(w)).some((entry) => entry.includes('lotOverdrawn')));
    // A known lot is pinned by its id, and so is the lot of the barcode that was read.
    const known = await w.service.create(w.context, w.make([saleLine(item, { qt: 1, lot: { code: 'a' }, timestampId: 'k' })], totalsOf(1, 20)));
    assert.equal(known.created, true);
    assert.ok((await w.db.collection('sales').find({}).toArray())[1]!['products'][0].lot.resolvedId.equals(a['_id']));
    const labelled = await w.product({ tracking: 'lot', lots: [a], barcode: [{ value: '123', qtLoad: 1, lotId: a['_id'] }] }, 4, { [hex(a['_id'])]: 4 });
    await w.service.create(w.context, w.make([saleLine(labelled, { qt: 1, barcodeRead: '123' })], totalsOf(1, 21)));
    assert.deepEqual(await w.level(labelled), { value: 3, lots: { [hex(a['_id'])]: 3 } });
    assert.equal((await w.db.collection('sales').find({}).toArray())[2]!['products'][0].lot.code, 'A');
  });

  it('counts the serial numbers of a refund in load units when the product has a ratio', async () => {
    const w = await world();
    const item = await w.serialProduct(['S1', 'S2'], { measureConversionRatio: 2 });
    const created = await w.service.create(w.context, w.make([saleLine(item, { qt: 4, serials: ['S1', 'S2'] })], totalsOf(4, 12)));
    const refuse = async (products: Document[]) => w.service.refund(w.context, id(created), refundOf(`R-${String(Math.random())}`, products), null).then(() => null, (error: { details: Document[] }) => error.details.map((entry) => [entry['field'], entry['issue']]));
    assert.deepEqual(await refuse([{ index: 0, quantity: 2 }]), [['products.0.serials', 'serialsRequired']]);
    assert.deepEqual(await refuse([{ index: 0, quantity: 2, serials: ['S1', 'S2'] }]), [['products.0.serials', 'serialQuantity']]);
    await w.service.refund(w.context, id(created), refundOf('R-1', [{ index: 0, quantity: 2, serials: ['S1'] }]), null);
    assert.deepEqual(await w.serialsOf(item), ['S1']);
    await w.service.refund(w.context, id(created), refundOf('R-2', [{ index: 0, quantity: 2 }]), null);
    assert.deepEqual(await w.serialsOf(item), ['S1', 'S2']);
  });

  it('keeps a serial number on the first line of its product and caps the numbers of a product in a sale, with anomalies and never a refusal', async () => {
    const w = await world();
    const item = await w.serialProduct(['S1', 'S2']);
    await w.service.create(w.context, w.make([saleLine(item, { qt: 1, serials: ['S1'] }), saleLine(item, { qt: 1, serials: ['S1'], timestampId: 'l2' })], totalsOf(2, 30)));
    const products = (await w.db.collection('sales').findOne({}))!['products'] as Document[];
    assert.deepEqual([products[0]!['serials'], products[1]!['serials']], [['S1'], undefined]);
    assert.ok((await anomaliesOf(w)).some((entry) => entry.includes('serialDuplicate')));
    assert.deepEqual(await w.serialsOf(item), ['S2']);
    const many = await world();
    const bulk = await many.serialProduct(Array.from({ length: 300 }, (_, n) => `N${String(n)}`));
    await many.service.create(many.context, many.make([saleLine(bulk, { qt: 200, serials: Array.from({ length: 200 }, (_, n) => `N${String(n)}`) }), saleLine(bulk, { qt: 200, serials: Array.from({ length: 200 }, (_, n) => `N${String(n + 150)}`), timestampId: 'l2' })], totalsOf(400, 31)));
    assert.deepEqual(await many.serialsOf(bulk), []);
    const kinds = ((await many.db.collection('sales').findOne({}))!['floodCloud'].anomalies as Document[]).map((entry) => JSON.stringify(entry));
    assert.ok(kinds.some((entry) => entry.includes('serialDuplicate')) && kinds.some((entry) => entry.includes('serialsExcess')));
    const huge = await world();
    const stock = await huge.serialProduct(['X']);
    const lines = Array.from({ length: 11 }, (_, line) => saleLine(stock, { qt: 300, serials: Array.from({ length: 300 }, (_, n) => `H${String(line)}-${String(n)}`), timestampId: `l${String(line)}` }));
    const error = await huge.service.create(huge.context, huge.make(lines, totalsOf(3300, 40))).then(() => null, (failure: { details: Document[] }) => failure.details.map((entry) => [entry['field'], entry['issue']]));
    assert.deepEqual(error, [['products', 'tooManySerials']]);
  });
});
