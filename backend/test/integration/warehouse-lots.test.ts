import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { newKey, startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';

/** The movements and operations of the warehouse over lots and serial numbers (D-42, step LT2), through the routes of the backoffice over a real MongoDB. */
let w: WarehouseWorld;
let ctx: TestDatabases;
const hex = (id: ObjectId) => id.toHexString();
const root = () => `/groups/${hex(w.world.group(0).groupId)}/warehouse`;
const sa = () => w.world.group(0).sa;
type Reply = Awaited<ReturnType<WarehouseWorld['call']>>;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const conflict = (field: string, issue: string) => [409, 'CONFLICT', [{ field, issue }]] as const;
const post = (path: string, payload: unknown, actor = sa()) => w.call(actor, 'POST', `${root()}/${path}`, payload, { 'idempotency-key': newKey() });
const detail = (id: string) => w.call(sa(), 'GET', `${root()}/movements/${id}`);
const cancel = async (id: string) => w.call(sa(), 'POST', `${root()}/movements/${id}/cancellation`, undefined, { 'if-match': (await detail(id)).headers.get('etag')! });
const at = (place: ObjectId, storage: ObjectId) => ({ placeId: hex(place), storageId: hex(storage) });
const movement = (type: 'L' | 'D', lines: Document[], extra: Document = {}): Document => ({ type, date: '2026-06-15T10:00:00.000Z', ...at(w.place, w.cashStorage), ruleId: type === 'L' ? 'l2' : 'dc', lines, ...extra });
const level = async (productId: ObjectId, place = w.place, storage = w.cashStorage): Promise<{ value: number; lots: Record<string, number> }> => {
  const found = (((await w.db().collection('products').findOne({ _id: productId }))!['quantity'] as Document)[`__${hex(place)}`] as Document | undefined)?.[`__${hex(storage)}`] as Document | undefined;
  return { value: (found?.['value'] as number | undefined) ?? 0, lots: Object.fromEntries(Object.entries((found?.['lots'] as Document | undefined) ?? {}).map(([key, amount]) => [key.slice(2), amount as number])) };
};
const numbers = async (productId: ObjectId): Promise<string[]> => (((await w.db().collection('products').findOne({ _id: productId }))!['serials'] as Document[] | undefined) ?? []).map((entry) => `${entry['number'] as string}@${hex(entry['storageId'] as ObjectId)}`).sort();

let plain: ObjectId;
let expiring: ObjectId;
let fifo: ObjectId;
let serial: ObjectId;
let component: ObjectId;
let bundle: ObjectId;
let lotA: ObjectId;
let lotB: ObjectId;
const lotOf = (_id: ObjectId, code: string, expiry: string | null, day: number): Document => ({ _id, code, expiry: expiry === null ? null : new Date(expiry), supplierId: null, insertDate: new Date(Date.UTC(2026, 0, day)), updateDate: new Date(Date.UTC(2026, 0, day)) });

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
  plain = new ObjectId();
  expiring = new ObjectId();
  fifo = new ObjectId();
  serial = new ObjectId();
  component = new ObjectId();
  bundle = new ObjectId();
  lotA = new ObjectId();
  lotB = new ObjectId();
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': true } });
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1, measureLoad: 'cs' };
  const stock = (value: number, lots: Record<string, number> = {}) => ({ [`__${hex(w.place)}`]: { [`__${hex(w.cashStorage)}`]: { value, min: 1, ...(Object.keys(lots).length === 0 ? {} : { lots: Object.fromEntries(Object.entries(lots).map(([key, amount]) => [`__${key}`, amount])) }) } } });
  await w.db().collection('products').insertMany([
    { ...shared, _id: plain, code: 'P-1', name: { it: 'Plain' }, quantity: stock(10) },
    { ...shared, _id: expiring, code: 'E-1', name: { it: 'Milk' }, tracking: 'lotExpiry', lots: [lotOf(lotA, 'A', '2026-12-01', 1), lotOf(lotB, 'B', '2027-03-01', 2)], quantity: stock(10, { [hex(lotA)]: 3, [hex(lotB)]: 5 }) },
    { ...shared, _id: fifo, code: 'F-1', name: { it: 'Flour' }, tracking: 'lot', lots: [lotOf(new ObjectId(), 'X', null, 1)], quantity: stock(0) },
    { ...shared, _id: serial, code: 'S-1', name: { it: 'Phone' }, tracking: 'serial', quantity: stock(0) },
    { ...shared, _id: component, code: 'C-1', name: { it: 'Part' }, quantity: stock(20) },
    { ...shared, _id: bundle, code: 'B-1', name: { it: 'Kit' }, tracking: 'lot', lots: [], quantity: {}, bundleProducts: [{ _id: component, quantity: 2, waste: 0 }] },
  ]);
});

describe('manual movements of tracked products', () => {
  it('asks a load for its lots or numbers and an unload of a serial product for its numbers, and refuses them for a product that is not tracked', async () => {
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 1 }]))), invalid(['lines.0.lots', 'lotRequired']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(serial), quantity: 1 }]))), invalid(['lines.0.serials', 'serialsRequired']));
    assert.deepEqual(failure(await post('movements', movement('D', [{ productId: hex(serial), quantity: 1 }]))), invalid(['lines.0.serials', 'serialsRequired']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(serial), quantity: 2, serials: ['S1'] }]))), invalid(['lines.0.serials', 'serialQuantity']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(serial), quantity: 1, serials: ['S1'], lots: [{ lotId: hex(lotA), quantity: 1 }] }]))), invalid(['lines.0.lots', 'notTracked']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(serial), quantity: 1, serials: ['S1'], newLot: { code: 'N' } }]))), invalid(['lines.0.newLot', 'notTracked']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 1, serials: ['S1'] }]))), invalid(['lines.0.serials', 'notTracked']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(plain), quantity: 1, newLot: { code: 'N' } }]))), invalid(['lines.0.newLot', 'notTracked']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(plain), quantity: 1, serials: ['S1'] }]))), invalid(['lines.0.serials', 'notTracked']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(plain), quantity: 1, lots: [{ lotId: hex(lotA), quantity: 1 }] }]))), invalid(['lines.0.lots', 'notTracked']));
    // Lots that do not add up to the quantity, two lots that are the same, a lot to create and lots to take from, a new lot in an unload.
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 2, lots: [{ lotId: hex(lotA), quantity: 1 }] }]))), invalid(['lines.0.lots', 'incorrect']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 2, lots: [{ lotId: hex(lotA), quantity: 1 }, { lotId: hex(lotA), quantity: 1 }] }]))), invalid(['lines.0.lots.1.lotId', 'incorrect']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 1, lots: [{ lotId: hex(lotA), quantity: 1 }], newLot: { code: 'N' } }]))), invalid(['lines.0.newLot', 'incorrect']));
    assert.deepEqual(failure(await post('movements', movement('D', [{ productId: hex(expiring), quantity: 1, newLot: { code: 'N' } }]))), invalid(['lines.0.newLot', 'incorrect']));
    assert.deepEqual(await w.db().collection('warehouse').find({}).toArray(), []);
    // A group without the tracking treats every product as not tracked.
    await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': false } });
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 1, newLot: { code: 'N' } }]))), invalid(['lines.0.newLot', 'notTracked']));
    assert.equal((await post('movements', movement('L', [{ productId: hex(expiring), quantity: 1 }]))).status, 201);
  });

  it('loads in a new lot and in an existing one, unloads by soonest expiry, and shows the lot of each record in the detail', async () => {
    const created = await post('movements', movement('L', [{ productId: hex(fifo), quantity: 4, newLot: { code: 'N-1' } }, { productId: hex(expiring), quantity: 6, lots: [{ lotId: hex(lotB), quantity: 6 }] }]));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const lines = created.body.data.lines as Document[];
    assert.deepEqual(lines.map((line) => [line.value, line.lot.code, line.lot.expiry, line.serials]), [[4, 'N-1', null, undefined], [6, 'B', '2027-03-01T00:00:00.000Z', undefined]]);
    assert.equal((await level(expiring)).lots[hex(lotB)], 11);
    const [flour] = ((await w.db().collection('products').findOne({ _id: fifo }))!['lots'] as Document[]).filter((entry) => entry['code'] === 'N-1');
    assert.deepEqual(await level(fifo), { value: 4, lots: { [hex(flour!['_id'])]: 4 } });
    const unload = await post('movements', movement('D', [{ productId: hex(expiring), quantity: 5 }]));
    assert.equal(unload.status, 201);
    assert.deepEqual((unload.body.data.lines as Document[]).map((line) => [line.lot.code, line.value]), [['A', -3], ['B', -2]]);
    // The refusals of the stock, by field.
    assert.deepEqual(failure(await post('movements', movement('D', [{ productId: hex(expiring), quantity: 50, lots: [{ lotId: hex(lotA), quantity: 50 }] }]))), conflict('lines.0.lots', 'lotInsufficient'));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 1, lots: [{ lotId: hex(new ObjectId()), quantity: 1 }] }]))), invalid(['lines.0.lots', 'lotUnknown']));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 1, newLot: { code: 'a', expiry: '2027-01-01' } }]))), conflict('lines.0.newLot', 'lotCodeTaken'));
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 1, newLot: { code: 'Z' } }]))), invalid(['lines.0.newLot', 'expiryRequired']));
  });

  it('cancels a movement of lots and gives each lot back exactly', async () => {
    const created = await post('movements', movement('L', [{ productId: hex(expiring), quantity: 4, newLot: { code: 'N', expiry: '2028-01-01' } }]));
    const before = await level(expiring);
    assert.equal(before.value, 14);
    const canceled = await cancel(created.body.data.id);
    assert.equal(canceled.status, 201, JSON.stringify(canceled.body));
    assert.deepEqual((await level(expiring)).value, 10);
    assert.deepEqual(Object.values((await level(expiring)).lots).sort(), [0, 3, 5]);
    // A movement of the lots that were deleted meanwhile still reverses: the part goes to the unassigned stock.
    const again = await post('movements', movement('L', [{ productId: hex(expiring), quantity: 2, lots: [{ lotId: hex(lotA), quantity: 2 }] }]));
    await w.db().collection('products').updateOne({ _id: expiring }, { $pull: { lots: { _id: lotA } } } as Document);
    assert.equal((await cancel(again.body.data.id)).status, 201);
    assert.equal((await level(expiring)).value, 10);
  });

  it('loads and unloads the serial numbers, refuses a number that is in stock and one that is not, and cancels the load with its numbers', async () => {
    const loaded = await post('movements', movement('L', [{ productId: hex(serial), quantity: 3, serials: ['S1', 'S2', 'S3'] }]));
    assert.equal(loaded.status, 201, JSON.stringify(loaded.body));
    assert.deepEqual(loaded.body.data.lines[0].serials, ['S1', 'S2', 'S3']);
    assert.deepEqual(await numbers(serial), [`S1@${hex(w.cashStorage)}`, `S2@${hex(w.cashStorage)}`, `S3@${hex(w.cashStorage)}`]);
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(serial), quantity: 1, serials: ['S2'] }]))), conflict('lines.0.serials', 'serialInStock'));
    assert.deepEqual(failure(await post('movements', movement('D', [{ productId: hex(serial), quantity: 1, serials: ['S9'] }]))), conflict('lines.0.serials', 'serialNotInStock'));
    assert.equal((await post('movements', movement('D', [{ productId: hex(serial), quantity: 1, serials: ['S2'] }]))).status, 201);
    // A number that left cannot be taken back: the cancellation of the load is refused and nothing changes.
    assert.deepEqual(failure(await cancel(loaded.body.data.id)), conflict('reversal', 'impossible'));
    assert.deepEqual(await numbers(serial), [`S1@${hex(w.cashStorage)}`, `S3@${hex(w.cashStorage)}`]);
    assert.equal((await level(serial)).value, 2);
    const unloaded = await post('movements', movement('D', [{ productId: hex(serial), quantity: 2, serials: ['S1', 'S3'] }]));
    assert.equal((await cancel(unloaded.body.data.id)).status, 201);
    assert.deepEqual(await numbers(serial), [`S1@${hex(w.cashStorage)}`, `S3@${hex(w.cashStorage)}`]);
  });
});

describe('corrections of tracked products', () => {
  const adjust = (lines: Document[]) => post('adjustments', { date: '2026-06-15T10:00:00.000Z', ...at(w.place, w.cashStorage), lines });

  it('corrects each lot, the part that belongs to no lot and the lots it creates, and says nothing when nothing differs', async () => {
    const done = await adjust([{ productId: hex(expiring), lots: [{ lotId: hex(lotA), countedQuantity: 1 }, { lotId: hex(lotB), countedQuantity: 6 }], unassignedCounted: 0, newLots: [{ code: 'N', expiry: '2028-01-01', countedQuantity: 2 }], countedQuantity: 9 }]);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.deepEqual(await level(expiring).then((entry) => [entry.value, entry.lots[hex(lotA)], entry.lots[hex(lotB)]]), [9, 1, 6]);
    assert.deepEqual((done.body.data.movements as Document[]).map((entry) => entry.type).sort(), ['DC', 'LC']);
    const quiet = await adjust([{ productId: hex(expiring), lots: [{ lotId: hex(lotA), countedQuantity: 1 }] }]);
    assert.deepEqual([quiet.status, quiet.body.data.unchanged], [200, true]);
    // The total with the lots is checked.
    assert.deepEqual(failure(await adjust([{ productId: hex(expiring), lots: [{ lotId: hex(lotA), countedQuantity: 0 }], countedQuantity: 99 }])), invalid(['lines.0.countedQuantity', 'incorrect']));
    assert.deepEqual(failure(await adjust([{ productId: hex(expiring), lots: [{ lotId: hex(new ObjectId()), countedQuantity: 1 }] }])), invalid(['lines.0.lots.0.lotId', 'lotUnknown']));
    assert.deepEqual(failure(await adjust([{ productId: hex(expiring), serials: ['S1'] }])), invalid(['lines.0.serials', 'notTracked']));
    assert.deepEqual(failure(await adjust([{ productId: hex(plain), lots: [{ lotId: hex(lotA), countedQuantity: 1 }] }])), invalid(['lines.0.lots', 'notTracked']));
    assert.deepEqual(failure(await adjust([{ productId: hex(plain), newLots: [{ code: 'N', countedQuantity: 1 }] }])), invalid(['lines.0.newLots', 'notTracked']));
    assert.deepEqual(failure(await adjust([{ productId: hex(plain), unassignedCounted: 1 }])), invalid(['lines.0.unassignedCounted', 'notTracked']));
    assert.deepEqual(failure(await adjust([{ productId: hex(plain), serials: [] }])), invalid(['lines.0.serials', 'notTracked']));
    assert.deepEqual(failure(await adjust([{ productId: hex(serial), lots: [{ lotId: hex(lotA), countedQuantity: 1 }] }])), invalid(['lines.0.lots', 'notTracked']));
    assert.deepEqual(failure(await adjust([{ productId: hex(serial), newLots: [{ code: 'N', countedQuantity: 1 }] }])), invalid(['lines.0.newLots', 'notTracked']));
    assert.deepEqual(failure(await adjust([{ productId: hex(serial), unassignedCounted: 1 }])), invalid(['lines.0.unassignedCounted', 'notTracked']));
    // A line with a quantity only is still the automatic correction of the total, and a line with nothing is no line.
    assert.equal((await adjust([{ productId: hex(expiring), countedQuantity: 4 }])).status, 201);
    assert.equal((await level(expiring)).value, 4);
    assert.equal((await adjust([{ productId: hex(expiring) }])).status, 422);
    await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': false } });
    assert.deepEqual(failure(await adjust([{ productId: hex(expiring), unassignedCounted: 1 }])), invalid(['lines.0.unassignedCounted', 'notTracked']));
  });

  it('counts a lot that holds nothing, a lot it creates without an expiry and the part that belongs to no lot alone, and refuses a code that is taken', async () => {
    const [lot] = (await w.db().collection('products').findOne({ _id: fifo }))!['lots'] as Document[];
    assert.equal((await adjust([{ productId: hex(fifo), lots: [{ lotId: hex(lot!['_id']), countedQuantity: 2 }] }])).status, 201);
    assert.deepEqual(await level(fifo), { value: 2, lots: { [hex(lot!['_id'])]: 2 } });
    assert.equal((await adjust([{ productId: hex(fifo), newLots: [{ code: 'Z', countedQuantity: 1 }] }])).status, 201);
    assert.equal((await level(fifo)).value, 3);
    assert.equal((await adjust([{ productId: hex(expiring), unassignedCounted: 4 }])).status, 201);
    assert.equal((await level(expiring)).value, 12);
    assert.deepEqual(failure(await adjust([{ productId: hex(expiring), newLots: [{ code: 'a', expiry: '2028-01-01', countedQuantity: 1 }] }])), conflict('lines.0.newLot', 'lotCodeTaken'));
  });

  it('refuses to correct a serial product by its total, whatever the line says, unless the group does not track', async () => {
    await post('movements', movement('L', [{ productId: hex(serial), quantity: 2, serials: ['S1', 'S2'] }]));
    assert.deepEqual(failure(await adjust([{ productId: hex(serial), countedQuantity: 5 }])), invalid(['lines.0.serials', 'serialsRequired']));
    assert.deepEqual(failure(await adjust([{ productId: hex(plain), countedQuantity: 1 }, { productId: hex(serial), countedQuantity: 0 }])), invalid(['lines.1.serials', 'serialsRequired']));
    assert.deepEqual(await numbers(serial), [`S1@${hex(w.cashStorage)}`, `S2@${hex(w.cashStorage)}`]);
    assert.equal((await adjust([{ productId: hex(serial), serials: ['S1', 'S2'] }])).body.data.unchanged, true);
    await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': false } });
    assert.equal((await adjust([{ productId: hex(serial), countedQuantity: 5 }])).status, 201);
  });

  it('refuses a request with more allocations than the limit, counting the lots and the lots it creates over all its lines', async () => {
    const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1, measureLoad: 'cs', tracking: 'lot', lots: [], quantity: {} };
    const ids = Array.from({ length: 21 }, () => new ObjectId());
    await w.db().collection('products').insertMany(ids.map((_id, index) => ({ ...shared, _id, code: `M-${String(index)}`, name: { it: 'Many' } })));
    const line = (productId: ObjectId): Document => ({ productId: hex(productId), quantity: 100, lots: Array.from({ length: 100 }, () => ({ lotId: hex(new ObjectId()), quantity: 1 })) });
    assert.deepEqual(failure(await post('movements', movement('L', ids.map(line)))), invalid(['lines', 'tooManyAllocations']));
    // Twenty lines of a hundred lots are within the limit: they are refused for what they name (lots that do not exist), not for their number.
    assert.deepEqual(failure(await post('movements', movement('L', ids.slice(0, 20).map(line))))[2]?.some((detail: { issue: string }) => detail.issue === 'tooManyAllocations'), false);
  });

  it('counts the serial numbers of a storage: the ones that are not counted leave, the new ones enter', async () => {
    await post('movements', movement('L', [{ productId: hex(serial), quantity: 3, serials: ['S1', 'S2', 'S3'] }]));
    const done = await adjust([{ productId: hex(serial), serials: ['S2', 'S4'], countedQuantity: 2 }]);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.deepEqual(await numbers(serial), [`S2@${hex(w.cashStorage)}`, `S4@${hex(w.cashStorage)}`]);
    assert.equal((await level(serial)).value, 2);
    assert.deepEqual(failure(await adjust([{ productId: hex(serial), serials: ['S2'], countedQuantity: 7 }])), invalid(['lines.0.countedQuantity', 'incorrect']));
    assert.equal((await cancel(done.body.data.movements[0].id)).status, 201);
    assert.deepEqual(await numbers(serial), [`S1@${hex(w.cashStorage)}`, `S2@${hex(w.cashStorage)}`, `S3@${hex(w.cashStorage)}`]);
  });
});

describe('transfers and productions of tracked products', () => {
  const transfer = (lines: Document[]) => post('transfers', { date: '2026-06-15T10:00:00.000Z', from: at(w.place, w.cashStorage), to: at(w.place, w.secondStorage), lines });

  it('moves lots with the transfer, by the order or by the lots named, and cancels the two movements together', async () => {
    const moved = await transfer([{ productId: hex(expiring), quantity: 6 }]);
    assert.equal(moved.status, 201, JSON.stringify(moved.body));
    assert.deepEqual(await level(expiring), { value: 4, lots: { [hex(lotA)]: 0, [hex(lotB)]: 2 } });
    assert.deepEqual(await level(expiring, w.place, w.secondStorage), { value: 6, lots: { [hex(lotA)]: 3, [hex(lotB)]: 3 } });
    const named = await transfer([{ productId: hex(expiring), quantity: 2, lots: [{ lotId: hex(lotB), quantity: 2 }] }]);
    assert.equal(named.status, 201);
    assert.deepEqual((await level(expiring, w.place, w.secondStorage)).lots, { [hex(lotA)]: 3, [hex(lotB)]: 5 });
    assert.equal((await cancel(moved.body.data.movements[0].id)).status, 201);
    assert.deepEqual(await level(expiring), { value: 8, lots: { [hex(lotA)]: 3, [hex(lotB)]: 3 } });
    assert.deepEqual(failure(await transfer([{ productId: hex(expiring), quantity: 100, lots: [{ lotId: hex(lotB), quantity: 100 }] }])), conflict('lines.0.lots', 'lotInsufficient'));
    assert.deepEqual(failure(await transfer([{ productId: hex(plain), quantity: 1, lots: [{ lotId: hex(lotB), quantity: 1 }] }])), invalid(['lines.0.lots', 'notTracked']));
  });

  it('moves the serial numbers with the transfer and asks for them', async () => {
    await post('movements', movement('L', [{ productId: hex(serial), quantity: 2, serials: ['S1', 'S2'] }]));
    assert.deepEqual(failure(await transfer([{ productId: hex(serial), quantity: 1 }])), invalid(['lines.0.serials', 'serialsRequired']));
    assert.deepEqual(failure(await transfer([{ productId: hex(serial), quantity: 1, serials: ['S9'] }])), conflict('lines.0.serials', 'serialNotInStock'));
    const moved = await transfer([{ productId: hex(serial), quantity: 1, serials: ['S1'] }]);
    assert.equal(moved.status, 201, JSON.stringify(moved.body));
    assert.deepEqual(await numbers(serial), [`S1@${hex(w.secondStorage)}`, `S2@${hex(w.cashStorage)}`]);
    assert.equal((await cancel(moved.body.data.movements[0].id)).status, 201);
    assert.deepEqual(await numbers(serial), [`S1@${hex(w.cashStorage)}`, `S2@${hex(w.cashStorage)}`]);
  });

  it('produces a tracked product with its lot or numbers, from components that are allocated by the order', async () => {
    const production = (extra: Document) => post('productions', { date: '2026-06-15T10:00:00.000Z', productId: hex(bundle), quantity: 3, from: at(w.place, w.cashStorage), to: at(w.place, w.secondStorage), ...extra });
    assert.deepEqual(failure(await production({})), invalid(['lots', 'lotRequired']));
    const done = await production({ newLot: { code: 'K-1' } });
    assert.equal(done.status, 201, JSON.stringify(done.body));
    const [lot] = (await w.db().collection('products').findOne({ _id: bundle }))!['lots'] as Document[];
    assert.deepEqual(await level(bundle, w.place, w.secondStorage), { value: 3, lots: { [hex(lot!['_id'])]: 3 } });
    assert.equal((await level(component)).value, 14);
    assert.equal((await production({ lots: [{ lotId: hex(lot!['_id']), quantity: 3 }] })).status, 201);
    assert.deepEqual(failure(await production({ lots: [{ lotId: hex(lot!['_id']), quantity: 3 }], serials: ['S1', 'S2', 'S3'] })), invalid(['serials', 'notTracked']));
    assert.deepEqual(failure(await production({ newLot: { code: 'K-1' } })), conflict('newLot', 'lotCodeTaken'));
    assert.equal((await production({ newLot: { code: 'K-2', expiry: '2028-01-01' } })).status, 201);
    assert.equal((await cancel(done.body.data.movements[0].id)).status, 201);
  });

  it('produces a tracked product by serial number', async () => {
    const phones = new ObjectId();
    await w.db().collection('products').insertOne({ type: 'product', categories: [], availability: { pos: true, warehouse: true }, barcode: [], measureConversionRatio: 1, measureLoad: 'cs', _id: phones, code: 'S-2', name: { it: 'Phone kit' }, tracking: 'serial', quantity: {}, bundleProducts: [{ _id: component, quantity: 1, waste: 0 }] });
    const done = await post('productions', { date: '2026-06-15T10:00:00.000Z', productId: hex(phones), quantity: 2, from: at(w.place, w.cashStorage), to: at(w.place, w.secondStorage), serials: ['P1', 'P2'] });
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.deepEqual(await numbers(phones), [`P1@${hex(w.secondStorage)}`, `P2@${hex(w.secondStorage)}`]);
  });
});

describe('reads of the stock by lot and of the serial numbers', () => {
  const lots = (actor = sa()) => w.call(actor, 'GET', `/groups/${hex(w.world.group(0).groupId)}/products/${hex(expiring)}/lots`);
  const serials = (actor = sa(), product = serial) => w.call(actor, 'GET', `/groups/${hex(w.world.group(0).groupId)}/products/${hex(product)}/serials`);

  it('shows the stock of each lot by storage and the part that belongs to no lot, only to who reads the warehouse and only in his points of sale', async () => {
    const other = (await w.db().collection('products').findOne({ _id: expiring }))!;
    assert.deepEqual(other['lots'].length, 2);
    await w.db().collection('products').updateOne({ _id: expiring }, { $set: { [`quantity.__${hex(w.sisterPlace)}`]: { [`__${hex(w.sisterStorage)}`]: { value: 4, lots: { [`__${hex(lotA)}`]: 1 } } } } });
    const reply = await lots();
    assert.equal(reply.status, 200);
    const byCode = Object.fromEntries((reply.body.data as Document[]).map((entry) => [entry.code, entry.stock]));
    assert.deepEqual(byCode['A'], [{ placeId: hex(w.place), storageId: hex(w.cashStorage), quantity: 3 }, { placeId: hex(w.sisterPlace), storageId: hex(w.sisterStorage), quantity: 1 }]);
    assert.deepEqual(byCode['B'], [{ placeId: hex(w.place), storageId: hex(w.cashStorage), quantity: 5 }]);
    assert.deepEqual(reply.body.unassigned, [{ placeId: hex(w.place), storageId: hex(w.cashStorage), quantity: 2 }, { placeId: hex(w.sisterPlace), storageId: hex(w.sisterStorage), quantity: 3 }]);
    // A place administrator sees his point of sale only; a company administrator of another company sees none.
    const mine = await lots(w.world.group(0).pa);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.deepEqual((mine.body.data as Document[]).map((entry) => entry.stock.length), [1, 1]);
    assert.deepEqual(mine.body.unassigned, [{ placeId: hex(w.place), storageId: hex(w.cashStorage), quantity: 2 }]);
  });

  it('shows nothing of the stock of other points of sale or other companies, and nothing at all to who does not read the warehouse', async () => {
    await w.db().collection('products').updateOne({ _id: expiring }, { $set: { [`quantity.__${hex(w.sisterPlace)}`]: { [`__${hex(w.sisterStorage)}`]: { value: 4, lots: { [`__${hex(lotA)}`]: 1 } } } } });
    await post('movements', movement('L', [{ productId: hex(serial), quantity: 1, serials: ['S1'] }]));
    // Another company: the product is out of its perimeter or its reads are empty, never the stock of this group's points of sale.
    for (const actor of [w.caOther, w.paOther]) {
      const read = await lots(actor);
      assert.ok(read.status === 403 || read.status === 404 || (read.status === 200 && (read.body.data as Document[]).every((entry) => entry.stock.length === 0) && read.body.unassigned.length === 0), JSON.stringify(read.body));
      const numbersRead = await serials(actor);
      assert.ok(numbersRead.status === 403 || numbersRead.status === 404 || (numbersRead.status === 200 && numbersRead.body.data.length === 0), JSON.stringify(numbersRead.body));
    }
    // A place administrator of the other point of sale of the company sees none of the stock of the first.
    const sister = (await addUser(w.ctx, w.world.office, { role: 'PA', groupId: w.world.group(0).groupId, companyId: w.company, placeId: w.sisterPlace, placesId: [w.sisterPlace], permissions: legacyPermissions({ status: true, modules: { warehouse: { r: true, w: true }, products: { r: true, w: false } } }) })).id;
    const mine = await lots(sister);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.deepEqual((mine.body.data as Document[]).map((entry) => entry.stock), [[{ placeId: hex(w.sisterPlace), storageId: hex(w.sisterStorage), quantity: 1 }], []]);
    assert.deepEqual(mine.body.unassigned, [{ placeId: hex(w.sisterPlace), storageId: hex(w.sisterStorage), quantity: 3 }]);
    assert.deepEqual((await serials(sister)).body.data, []);
    // Who reads the products but not the warehouse sees the lots as before the stock existed, and is refused the serial numbers.
    const productsOnly = (await addUser(w.ctx, w.world.office, { permissions: legacyPermissions({ status: true, modules: { products: { r: true, w: false } } }) })).id;
    const plainRead = await lots(productsOnly);
    assert.equal(plainRead.status, 200, JSON.stringify(plainRead.body));
    assert.equal('unassigned' in plainRead.body, false);
    assert.ok((plainRead.body.data as Document[]).every((entry) => !('stock' in entry)));
    assert.equal((await serials(productsOnly)).status, 403);
    // The product of another group is not found.
    assert.equal((await w.call(w.world.group(0).sa, 'GET', `/groups/${hex(w.world.group(1).groupId)}/products/${hex(expiring)}/lots`)).status, 404);
  });

  it('refuses the lot of another product, and a storage out of the perimeter, whatever the new fields', async () => {
    const [other] = (await w.db().collection('products').findOne({ _id: fifo }))!['lots'] as Document[];
    const foreign = { lotId: hex(other!['_id']), quantity: 1 };
    assert.deepEqual(failure(await post('movements', movement('L', [{ productId: hex(expiring), quantity: 1, lots: [foreign] }]))), invalid(['lines.0.lots', 'lotUnknown']));
    assert.deepEqual(failure(await post('movements', movement('D', [{ productId: hex(expiring), quantity: 1, lots: [foreign] }]))), invalid(['lines.0.lots', 'lotUnknown']));
    assert.deepEqual(failure(await post('transfers', { date: '2026-06-15T10:00:00.000Z', from: at(w.place, w.cashStorage), to: at(w.place, w.secondStorage), lines: [{ productId: hex(expiring), quantity: 1, lots: [foreign] }] })), invalid(['lines.0.lots', 'lotUnknown']));
    assert.deepEqual(failure(await post('productions', { date: '2026-06-15T10:00:00.000Z', productId: hex(bundle), quantity: 1, from: at(w.place, w.cashStorage), to: at(w.place, w.secondStorage), lots: [foreign] })), invalid(['lots', 'lotUnknown']));
    // A point of sale the caller does not reach: the storage is judged before the lots and the numbers.
    const pa = w.world.group(0).pa;
    const away = { ...movement('L', [{ productId: hex(serial), quantity: 1, serials: ['X1'] }]), ...at(w.sisterPlace, w.sisterStorage) };
    assert.equal(failure(await post('movements', away, pa))[0], 422);
    assert.equal(failure(await post('movements', { ...away, lines: [{ productId: hex(expiring), quantity: 1, newLot: { code: 'Q' } }] }, pa))[0], 422);
    assert.deepEqual(await numbers(serial), []);
    assert.equal((await w.db().collection('products').findOne({ _id: expiring }))!['lots'].length, 2);
  });

  it('lists the serial numbers by number in the perimeter of the caller, and refuses what is not allowed', async () => {
    await post('movements', movement('L', [{ productId: hex(serial), quantity: 2, serials: ['S2', 'S1'] }]));
    const reply = await serials();
    assert.equal(reply.status, 200);
    assert.deepEqual((reply.body.data as Document[]).map((entry) => [entry.number, entry.placeId, entry.storageId, typeof entry.since]), [['S1', hex(w.place), hex(w.cashStorage), 'string'], ['S2', hex(w.place), hex(w.cashStorage), 'string']]);
    assert.deepEqual((await serials(w.world.group(0).pa)).body.data.length, 2);
    assert.equal((await serials(sa(), new ObjectId())).status, 404);
    await ctx.databases.common().collection('groups').updateOne({ _id: w.world.group(0).groupId }, { $set: { 'settings.stockTracking': false } });
    assert.equal((await serials()).status, 403);
  });
});
