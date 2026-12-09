import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { SALES_WAREHOUSE_RULES } from '../helpers/store-sales.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';
import { DEFAULT_XLSX_LIMITS } from '../../src/shared/xlsx/limits.ts';
import { readXlsx } from '../../src/shared/xlsx/reader.ts';
import { XLSX_CONTENT_TYPE } from '../../src/shared/xlsx/writer.ts';

/** The actions of a supplier order (step DOC8a) over a real MongoDB: the export for the supplier and the load into the warehouse, with the flags, the concurrency tags, the idempotency, the perimeter and the activity log. */
let ctx: TestDatabases;
let world: StoreWorld;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const common = () => ctx.databases.common();
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/documents`;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
type Reply = Awaited<ReturnType<typeof call>>;
const tagOf = (reply: Reply): string => reply.headers.get('etag')!;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const conflict = (field: string, issue: string) => [409, 'CONFLICT', [{ field, issue }]] as const;
const create = (actor: ObjectId, payload: unknown, key: string = randomUUID()) => call(actor, 'POST', base(), payload, { 'idempotency-key': key });
const load = (actor: ObjectId, id: string, tag: string | undefined, payload: unknown = {}, key: string | null = randomUUID(), path = base()) =>
  call(actor, 'POST', `${path}/${id}/stock-load`, payload, { ...(tag === undefined ? {} : { 'if-match': tag }), ...(key === null ? {} : { 'idempotency-key': key }) });
const detail = async (id: string, actor = g().sa) => call(actor, 'GET', `${base()}/${id}`);
const events = (mark: number) => world.office.activity.entries.slice(mark);

/** The file of an export: the status, the headers and the rows of its worksheet. */
const exportOf = async (actor: ObjectId, id: string, path = base()) => {
  const url = `${path}/${id}/logista-export`;
  const response = await fetch(`${world.office.app.baseUrl}/v1${url}`, { method: 'POST', headers: world.office.userHeaders('POST', url, await world.as.tokenOf(actor)) });
  const bytes = Buffer.from(await response.arrayBuffer());
  const type = response.headers.get('content-type') ?? '';
  return {
    status: response.status,
    headers: response.headers,
    rows: response.status === 200 ? readXlsx(bytes, DEFAULT_XLSX_LIMITS).rows.map((row) => [...row.cells]) : [],
    error: type.includes('json') ? (JSON.parse(bytes.toString('utf8')) as { error: { code: string; details: unknown } }).error : undefined,
  };
};

let company: ObjectId;
let place: ObjectId;
let otherCompany: ObjectId;
let otherPlace: ObjectId;
let caOther: ObjectId;
let paOther: ObjectId;
let reader: ObjectId;
let writer: ObjectId;
let cashStorage: ObjectId;
let secondStorage: ObjectId;
let foreignStorage: ObjectId;
let productA: ObjectId;
let productC: ObjectId;
let productService: ObjectId;
let supplier: ObjectId;
let customer: ObjectId;
let supplierRule: string;

const price = (net: number): Document => ({ id: 'r-pl1', listId: 'pl1', currency: 'EUR', price: net, taxed: Math.round(net * 1.22 * 100) / 100, discount: 0, taxData: { id: 't22', value: 22, department: 1, description: null, natura: null }, fromQt: 1 });
const stockOf = async (productId: ObjectId, storage = cashStorage): Promise<number> => {
  const quantity = (await db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return ((quantity[`__${hex(place)}`] as Document)[`__${hex(storage)}`] as Document)['value'] as number;
};
const stored = async (id: string): Promise<Document> => (await db().collection('documents').findOne({ _id: new ObjectId(id) }))!;
const movements = (id: string) => db().collection('warehouse').find({ documentId: new ObjectId(id) }).sort({ insertDate: 1 }).toArray();

/** A supplier order: 2 of the product A (ratio 1), 25 of the product C (ratio 10: 2.5 loads) and a free line. */
const orderBody = (overrides: Document = {}): Document => ({
  type: 'order',
  companyId: hex(company),
  placeId: hex(place),
  date: '2026-06-15T10:00:00.000Z',
  contactId: hex(supplier),
  lines: [{ productId: hex(productA), qt: 2 }, { productId: hex(productC), qt: 25 }, { name: 'Trasporto', net: 5, taxId: 't22', qt: 1 }],
  ...overrides,
});
const madeOrder = async (overrides: Document = {}): Promise<string> => {
  const made = await create(g().sa, orderBody(overrides));
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.data.id as string;
};

async function resetData(): Promise<void> {
  const products = db().collection('products');
  await Promise.all([db().collection('documents').deleteMany({}), db().collection('document_counters').deleteMany({}), db().collection('warehouse').deleteMany({}), products.deleteMany({})]);
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [] };
  const stock = (value: number) => ({ [`__${hex(place)}`]: { [`__${hex(cashStorage)}`]: { value, min: 1 }, [`__${hex(secondStorage)}`]: { value: 0, min: 0 } } });
  await products.insertMany([
    { ...shared, _id: productA, code: 'A-1', name: { it: 'Birra' }, measureConversionRatio: 1, prices: [price(10)], quantity: stock(50) },
    { ...shared, _id: productC, code: 'C-1', name: { it: 'Sigarette' }, measureConversionRatio: 10, prices: [price(5)], quantity: stock(5) },
    { ...shared, _id: productService, code: 'S-1', name: { it: 'Servizio' }, type: 'service', availability: { pos: true, warehouse: false }, measureConversionRatio: 1, prices: [price(30)], quantity: {} },
  ]);
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': true } });
  await common().collection('companies').updateOne({ _id: company }, { $set: { trash: false } });
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, {});
  place = g().ownPlaceId;
  company = (await common().collection('places').findOne({ _id: place }))!['companyId'] as ObjectId;
  cashStorage = new ObjectId();
  secondStorage = new ObjectId();
  foreignStorage = new ObjectId();
  supplierRule = 'ls';
  await common().collection('companies').updateOne({ _id: company }, { $set: { name: 'Bar Esempio S.r.l.', invoicesPS: 'suffix', invoicesPSValues: [{ name: 'A', cash: false }] } });
  await common().collection('places').updateOne({ _id: place }, { $set: { timezone: 'Europe/Rome', storages: [{ id: cashStorage, name: 'Shop', cash: true }, { id: secondStorage, name: 'Back', cash: false }] } });
  await common().collection('groups').updateOne(
    { _id: g().groupId },
    {
      $set: {
        taxes: [{ id: 't22', value: 22, department: 1, description: null, natura: null }],
        priceLists: { pl1: { id: 'pl1', name: 'Retail', status: true, default: true } },
        warehouseRules: {
          ...SALES_WAREHOUSE_RULES,
          l2: { id: 'l2', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, name: 'Load B' },
          [supplierRule]: { id: supplierRule, type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, counterpart: 'suppliers', default: true, name: 'Load from suppliers' },
          x1: { id: 'x1', type: 'L', quantity: '-', value: '=', name: 'Wrong sign' },
        },
      },
    },
  );
  await common().collection('groups').updateOne({ _id: g(1).groupId }, { $set: { priceLists: { pl1: { id: 'pl1', name: 'Retail', status: true, default: true } } } });
  otherCompany = fixtureId('company', 2);
  otherPlace = await world.seedPlace(0, 40, 2);
  await common().collection('places').updateOne({ _id: otherPlace }, { $set: { storages: [{ id: foreignStorage, name: 'Other', cash: true }] } });
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  const writes = matrix({ documents: { r: true, w: true } });
  caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: otherCompany, permissions: writes })).id;
  paOther = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: otherCompany, placeId: otherPlace, placesId: [otherPlace], permissions: writes })).id;
  reader = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: true, w: false } }) })).id;
  writer = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: false, w: true } }) })).id;
  productA = new ObjectId();
  productC = new ObjectId();
  productService = new ObjectId();
  supplier = new ObjectId();
  customer = new ObjectId();
  await db().collection('contacts').insertMany([
    { _id: supplier, supplier: true, companyName: 'Fornitore Srl', companyCode: 'IT01879020517' },
    { _id: customer, customer: true, name: 'Mario', surname: 'Rossi' },
  ]);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(resetData);

describe('the permissions of the actions of a supplier order', () => {
  it('follow documents:write for the five roles, never documents.r, and are closed to the anonymous, to a store key, to a public key, to another group and to the perimeter of another company', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa, writer]) {
      const id = await madeOrder();
      assert.equal((await exportOf(actor, id)).status, 200);
      assert.equal((await load(actor, id, tagOf(await detail(id)))).status, 200);
    }
    const target = await madeOrder();
    const tag = tagOf(await detail(target));
    const attempts: Array<[string, string, unknown]> = [['logista-export', 'POST', undefined], ['stock-load', 'POST', {}]];
    for (const [action, method, payload] of attempts) {
      const path = `${base()}/${target}/${action}`;
      const headers = { 'idempotency-key': randomUUID(), 'if-match': tag };
      assert.equal((await call(reader, method, path, payload, headers)).status, 403, action);
      assert.equal((await world.office.call(method, path, undefined, payload, headers)).status, 401, action);
      assert.equal((await world.office.call(method, path, `fc_pk_${'a'.repeat(43)}`, payload, headers)).status, 401, action);
      assert.equal((await call(world.office.cluster.dealerB, method, path, payload, headers)).status, 404, action);
      assert.equal((await call(g(1).sa, method, path, payload, headers)).status, 404, action);
      assert.equal((await call(caOther, method, path, payload, headers)).status, 404, action);
      assert.equal((await call(paOther, method, path, payload, headers)).status, 404, action);
      const key = await world.activate(place);
      assert.equal((await world.asStore(key.key, method, path, payload, headers)).status, 403, action);
    }
    assert.equal((await exportOf(g().sa, target, '/groups/x/documents')).status, 404);
    assert.equal((await exportOf(g(1).sa, target, base())).status, 404);
    assert.equal((await exportOf(caOther, target)).status, 404);
    assert.equal((await exportOf(reader, target)).status, 403);
    const untouched = await stored(target);
    assert.deepEqual([untouched['downloaded'], untouched['movementCreated']], [undefined, undefined]);
  });
});

describe('the export of a supplier order for the supplier', () => {
  it('writes the AAMS code and the quantity in the unit of load, lists the lines without a code and marks the order as downloaded once', async () => {
    const id = await madeOrder();
    const before = await detail(id);
    assert.deepEqual([before.body.data.flags.downloaded, before.body.data.actions.logistaExport], [false, true]);
    const mark = world.office.activity.entries.length;
    const first = await exportOf(g().sa, id);
    assert.equal(first.status, 200);
    assert.deepEqual(first.rows, [['AAMS', 'Quantita'], ['A-1', 2], ['C-1', 2.5]]);
    assert.deepEqual(
      [first.headers.get('content-type'), first.headers.get('content-disposition'), first.headers.get('cache-control'), first.headers.get('x-skipped-lines'), first.headers.get('content-encoding')],
      [XLSX_CONTENT_TYPE, 'attachment; filename="order_1.xlsx"', 'no-store', '3', null],
    );
    const after = await detail(id);
    assert.equal(first.headers.get('etag'), tagOf(after));
    assert.notEqual(tagOf(after), tagOf(before));
    assert.deepEqual([after.body.data.flags.downloaded, (await stored(id))['downloaded']], [true, true]);
    const revision = (await stored(id))['floodCloud'].revision;
    assert.equal((await stored(id))['floodCloud'].operations.at(-1).kind, 'logistaExport');
    // Again: the same file, nothing is written.
    const again = await exportOf(g().sa, id);
    assert.deepEqual([again.status, again.rows, again.headers.get('etag')], [200, first.rows, first.headers.get('etag')]);
    assert.equal((await stored(id))['floodCloud'].revision, revision);
    const entries = events(mark).filter((entry) => entry.action === 'document.logistaExported');
    assert.equal(entries.length, 2);
    assert.deepEqual([entries[0]!.metadata, entries[0]!.resource!.type], [{ documentType: 'order', number: '1', lines: 2, skipped: 1 }, 'document']);
    assert.equal(JSON.stringify(entries).includes('A-1'), false, 'no code in the log');
  });

  it('uses the ratio stored in the line, else the one of the product, and exports a quantity as it is when the ratio is 1, missing or not a number', async () => {
    const id = await madeOrder({ useLoadMeasureUnit: true });
    const rows = (await exportOf(g().sa, id)).rows;
    assert.deepEqual(rows.slice(1), [['A-1', 2], ['C-1', 2.5]]);
    // The legacy line has no ratio of its own and the product's changed: the product's counts.
    await db().collection('products').updateOne({ _id: productC }, { $set: { measureConversionRatio: 4 } });
    await db().collection('documents').updateOne({ _id: new ObjectId(id) }, { $unset: { 'records.1.measureConversionRatio': '' } });
    assert.deepEqual((await exportOf(g().sa, id)).rows.slice(1), [['A-1', 2], ['C-1', 6.25]]);
    await db().collection('products').updateOne({ _id: productC }, { $set: { measureConversionRatio: 'x' } });
    assert.deepEqual((await exportOf(g().sa, id)).rows.slice(1), [['A-1', 2], ['C-1', 25]]);
  });

  it('refuses an order none of whose lines has a code, listing them, and marks nothing; and a document that is not a supplier order', async () => {
    const free = await madeOrder({ lines: [{ name: 'Trasporto', net: 5, taxId: 't22', qt: 1 }, { name: 'Altro', net: 5, taxId: 't22', qt: 1 }] });
    const reply = await exportOf(g().sa, free);
    assert.deepEqual([reply.status, reply.error?.code, reply.error?.details], [422, 'VALIDATION_ERROR', [{ field: 'lines.0.code', issue: 'required' }, { field: 'lines.1.code', issue: 'required' }]]);
    assert.equal((await stored(free))['downloaded'], undefined);
    await db().collection('documents').updateOne({ _id: new ObjectId(free) }, { $set: { records: [] } });
    assert.deepEqual([(await exportOf(g().sa, free)).error?.details], [[{ field: 'lines', issue: 'required' }]]);
    const delivery = await create(g().sa, orderBody({ type: 'delivery', contactId: hex(customer) }));
    const refused = await exportOf(g().sa, delivery.body.data.id);
    assert.deepEqual([refused.status, refused.error?.details], [409, [{ field: 'type', issue: 'notAllowed' }]]);
    assert.deepEqual((await detail(delivery.body.data.id)).body.data.actions, null);
  });

  it('keeps a legacy order as it is: a code kept as a number, the flag of the legacy kept, no container of ours', async () => {
    const id = new ObjectId();
    await db().collection('documents').insertOne({ _id: id, type: 'order', companyId: company, placeId: place, number: 'x', prefixSuffix: '', date: new Date('2026-06-01T10:00:00Z'), downloaded: false, records: [{ _id: productA, code: 1234, qt: 3, freeProduct: false }, 'bad', { _id: productA, code: ' ', qt: 3 }, { code: '77', qt: 'x', freeProduct: true }, { code: '=HYPERLINK("http://x")', qt: 1, freeProduct: true }] });
    const reply = await exportOf(g().sa, hex(id));
    // A code that a spreadsheet could read as a formula stays text, with the leading apostrophe of the writer: it never becomes a formula.
    assert.deepEqual([reply.status, reply.rows, reply.headers.get('x-skipped-lines'), reply.headers.get('content-disposition')], [200, [['AAMS', 'Quantita'], ['1234', 3], ['77', 0], ['\'=HYPERLINK("http://x")', 1]], '2,3', 'attachment; filename="order.xlsx"']);
    const written = await stored(hex(id));
    assert.deepEqual([written['downloaded'], written['floodCloud'].createdBy, written['floodCloud'].revision], [true, { kind: 'legacy' }, 1]);
  });
});

describe('the load of a supplier order into the warehouse', () => {
  it('loads the goods in the unit of load with the default rule for suppliers, marks the order, and refuses a second load', async () => {
    const id = await madeOrder({ useLoadMeasureUnit: true });
    const read = await detail(id);
    assert.deepEqual([read.body.data.flags.movementCreated, read.body.data.actions.stockLoad], [false, true]);
    const mark = world.office.activity.entries.length;
    const done = await load(g().sa, id, tagOf(read));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual([done.body.data.flags.movementCreated, done.body.data.actions.stockLoad, done.body.data.flags.downloaded], [true, false, false]);
    assert.equal(tagOf(done), tagOf(await detail(id)));
    // 2 pieces of A (ratio 1) and 25 pieces of C: 2.5 loads, in the warehouse of the order (the cash desks), with the rule for suppliers.
    assert.deepEqual([await stockOf(productA), await stockOf(productC)], [52, 7.5]);
    const written = await movements(id);
    assert.equal(written.length, 1);
    assert.deepEqual([written[0]!['type'], written[0]!['rule'].id, written[0]!['storageId'], written[0]!['documentType'], written[0]!['documentNumber'], written[0]!['origin'].kind], ['L', supplierRule, cashStorage, 'order', '1', 'document']);
    assert.deepEqual(written[0]!['records'].map((record: Document) => [record['product']._id, record['quantity']]), [[productA, 2], [productC, 2.5]]);
    const order = await stored(id);
    assert.deepEqual([order['movementCreated'], order['floodCloud'].operations.at(-1).kind, order['floodCloud'].warehouseRuleId], [true, 'stockLoad', supplierRule]);
    const entry = events(mark).find((candidate) => candidate.action === 'document.stockLoaded')!;
    assert.deepEqual(entry.metadata, { documentType: 'order', number: '1', movements: 1, lines: 2 });
    // The second load, with the tag of the order as it is now, is refused and moves nothing; so is the deletion of the loaded order.
    assert.deepEqual(failure(await load(g().sa, id, tagOf(done))), conflict('movementCreated', 'loaded'));
    assert.deepEqual([await stockOf(productA), await stockOf(productC), (await movements(id)).length], [52, 7.5, 1]);
    // The movement carries the supplier of the order, and the loaded order is not replaced either.
    assert.deepEqual(written[0]!['supplierId'], supplier);
    assert.deepEqual(failure(await call(g().sa, 'PUT', `${base()}/${id}`, orderBody(), { 'if-match': tagOf(done) })), conflict('movementCreated', 'loaded'));
    assert.deepEqual(failure(await call(g().sa, 'DELETE', `${base()}/${id}`, undefined, { 'if-match': tagOf(done) })), conflict('movementCreated', 'loaded'));
  });

  it('uses the warehouse and the rule of the body, else the ones of the order, and refuses ones that are not of the point of sale or not load rules', async () => {
    const own = await madeOrder({ storageId: hex(secondStorage), warehouseRuleId: 'l2' });
    assert.equal((await load(g().sa, own, tagOf(await detail(own)))).status, 200);
    const ownMovement = (await movements(own))[0]!;
    assert.deepEqual([ownMovement['storageId'], ownMovement['rule'].id], [secondStorage, 'l2']);
    const chosen = await madeOrder({ storageId: hex(secondStorage), warehouseRuleId: 'l2' });
    assert.equal((await load(g().sa, chosen, tagOf(await detail(chosen)), { storageId: hex(cashStorage), warehouseRuleId: 'l1' })).status, 200);
    const chosenMovement = (await movements(chosen))[0]!;
    assert.deepEqual([chosenMovement['storageId'], chosenMovement['rule'].id], [cashStorage, 'l1']);
    // A warehouse the order keeps that is not (or no longer) one of its point of sale is not used: the one of the cash desks is.
    const stale = await madeOrder();
    await db().collection('documents').updateOne({ _id: new ObjectId(stale) }, { $set: { storageId: foreignStorage } });
    assert.equal((await load(g().sa, stale, tagOf(await detail(stale)))).status, 200);
    assert.deepEqual((await movements(stale))[0]!['storageId'], cashStorage);
    const bad = await madeOrder();
    const tag = tagOf(await detail(bad));
    assert.deepEqual(failure(await load(g().sa, bad, tag, { storageId: hex(foreignStorage) })), invalid(['storageId', 'incorrect']));
    assert.deepEqual(failure(await load(g().sa, bad, tag, { storageId: hex(new ObjectId()) })), invalid(['storageId', 'incorrect']));
    for (const rule of ['d1', 'x1', 'nothing']) {
      assert.deepEqual(failure(await load(g().sa, bad, tag, { warehouseRuleId: rule })), invalid(['warehouseRuleId', 'incorrect']), rule);
    }
    assert.deepEqual(failure(await load(g().sa, bad, tag, { warehouseRuleId: 'a b' })), invalid(['warehouseRuleId', 'pattern']));
    assert.deepEqual(failure(await load(g().sa, bad, tag, { surprise: 1 })), invalid(['surprise', 'unknown']));
    assert.equal((await stored(bad))['movementCreated'], undefined);
    assert.equal((await db().collection('warehouse').countDocuments({ documentId: new ObjectId(bad) })), 0);
  });

  it('is repeated safely: the same key gives the same answer without a second load, and a stale tag, a missing tag or a missing key are refused', async () => {
    const id = await madeOrder();
    const read = await detail(id);
    const key = randomUUID();
    const first = await load(g().sa, id, tagOf(read), {}, key);
    const replay = await load(g().sa, id, tagOf(read), {}, key);
    assert.deepEqual([first.status, replay.status, replay.body, tagOf(replay)], [200, 200, first.body, tagOf(first)]);
    assert.equal((await movements(id)).length, 1);
    assert.deepEqual(failure(await load(g().sa, id, tagOf(read), { storageId: hex(secondStorage) }, key)), [409, 'CONFLICT', [{ field: 'Idempotency-Key', issue: 'reused' }]]);
    const other = await madeOrder();
    assert.equal((await load(g().sa, other, `W/"${'a'.repeat(43)}"`)).status, 412);
    assert.deepEqual(failure(await load(g().sa, other, undefined)), invalid(['If-Match', 'required']));
    assert.deepEqual(failure(await load(g().sa, other, tagOf(await detail(other)), {}, null)), invalid(['Idempotency-Key', 'required']));
    assert.equal((await stored(other))['movementCreated'], undefined);
    assert.equal(await stockOf(productA), 52);
  });

  it('moves the stock once when two requests race for the same order', async () => {
    const id = await madeOrder();
    const tag = tagOf(await detail(id));
    const replies = await Promise.all([load(g().sa, id, tag), load(g().sa, id, tag), load(g().sa, id, tag)]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409, 409].length === 3 ? replies.map((reply) => reply.status).sort() : []);
    assert.equal(replies.filter((reply) => reply.status === 200).length, 1);
    assert.ok(replies.filter((reply) => reply.status !== 200).every((reply) => reply.status === 409 || reply.status === 412));
    assert.deepEqual([await stockOf(productA), (await movements(id)).length], [52, 1]);
  });

  it('is refused in a group without the warehouse module, for a document that is not a supplier order, for lines that move nothing and for a load made before', async () => {
    const id = await madeOrder();
    const tag = tagOf(await detail(id));
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    assert.deepEqual(failure(await load(g().sa, id, tag)), [403, 'FEATURE_DISABLED', undefined]);
    assert.equal((await detail(id)).body.data.actions.stockLoad, false);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': true } });
    const delivery = await create(g().sa, orderBody({ type: 'delivery', contactId: hex(customer) }));
    assert.deepEqual(failure(await load(g().sa, delivery.body.data.id, tagOf(delivery))), conflict('type', 'notAllowed'));
    const free = await madeOrder({ lines: [{ name: 'Trasporto', net: 5, taxId: 't22', qt: 1 }] });
    assert.deepEqual(failure(await load(g().sa, free, tagOf(await detail(free)))), invalid(['lines', 'required']));
    assert.equal((await detail(free)).body.data.actions.stockLoad, false);
    const service = await madeOrder({ lines: [{ productId: hex(productService), qt: 1 }] });
    assert.deepEqual(failure(await load(g().sa, service, tagOf(await detail(service)))), invalid(['lines', 'incorrect']));
    assert.equal((await stored(service))['movementCreated'], undefined);
    // A movement of the warehouse with the id of the order is a load already, whatever the flag says; the flag of the legacy too.
    const moved = await madeOrder();
    await db().collection('warehouse').insertOne({ _id: new ObjectId(), type: 'L', date: new Date('2026-06-01T10:00:00Z'), companyId: company, placeId: place, storageId: cashStorage, documentId: new ObjectId(moved), records: [] });
    assert.deepEqual(failure(await load(g().sa, moved, tagOf(await detail(moved)))), conflict('movementCreated', 'loaded'));
    const flagged = await madeOrder();
    await db().collection('documents').updateOne({ _id: new ObjectId(flagged) }, { $set: { movementCreated: true } });
    assert.deepEqual(failure(await load(g().sa, flagged, tagOf(await detail(flagged)))), conflict('movementCreated', 'loaded'));
    // Only the delivery note made on the way moved the warehouse (2 pieces of A).
    assert.equal(await stockOf(productA), 48);
  });

  it('refuses to replace an order with a movement of the warehouse whatever the flag says, and still replaces one that was not loaded; a supplier that left the group is not written', async () => {
    const moved = await madeOrder();
    await db().collection('warehouse').insertOne({ _id: new ObjectId(), type: 'L', date: new Date('2026-06-01T10:00:00Z'), companyId: company, placeId: place, storageId: cashStorage, documentId: new ObjectId(moved), records: [] });
    assert.deepEqual(failure(await call(g().sa, 'PUT', `${base()}/${moved}`, orderBody(), { 'if-match': tagOf(await detail(moved)) })), conflict('movementCreated', 'loaded'));
    const free = await madeOrder();
    assert.equal((await call(g().sa, 'PUT', `${base()}/${free}`, orderBody(), { 'if-match': tagOf(await detail(free)) })).status, 200);
    await db().collection('contacts').deleteOne({ _id: supplier });
    const orphan = await madeOrder().catch(() => null);
    assert.equal(orphan, null, 'a supplier order needs a supplier that exists');
    await db().collection('contacts').insertOne({ _id: supplier, supplier: true, companyName: 'Fornitore Srl', companyCode: 'IT01879020517' });
    const kept = await madeOrder();
    await db().collection('contacts').deleteOne({ _id: supplier });
    assert.equal((await load(g().sa, kept, tagOf(await detail(kept)))).status, 200);
    assert.equal((await movements(kept))[0]!['supplierId'], null);
    await db().collection('contacts').insertOne({ _id: supplier, supplier: true, companyName: 'Fornitore Srl', companyCode: 'IT01879020517' });
  });

  it('asks for a warehouse or a rule when there is none to use', async () => {
    const id = await madeOrder();
    await db().collection('documents').updateOne({ _id: new ObjectId(id) }, { $unset: { storageId: '' }, $set: { 'floodCloud.warehouseRuleId': 'gone' } });
    await common().collection('places').updateOne({ _id: place }, { $set: { storages: [{ id: secondStorage, name: 'Back', cash: false }] } });
    assert.deepEqual(failure(await load(g().sa, id, tagOf(await detail(id)))), invalid(['storageId', 'required']));
    await common().collection('places').updateOne({ _id: place }, { $set: { storages: [{ id: cashStorage, name: 'Shop', cash: true }, { id: secondStorage, name: 'Back', cash: false }] } });
    const rules = (await common().collection('groups').findOne({ _id: g().groupId }))!['warehouseRules'] as Document;
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { warehouseRules: { d1: rules['d1'] } } });
    assert.deepEqual(failure(await load(g().sa, id, tagOf(await detail(id)))), invalid(['warehouseRuleId', 'required']));
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { warehouseRules: rules } });
  });
});
