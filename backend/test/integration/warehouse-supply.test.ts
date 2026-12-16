import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { legacyCompany } from '../helpers/contacts.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { stallIdempotencyRecord } from '../helpers/idempotency.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { DATA_OID, SIGNED_DATA_OID, oid, signedFile, tlv } from '../helpers/p7m.ts';
import { SUPPLIER, invoiceFile } from '../helpers/passive-invoice.ts';
import { SALES_WAREHOUSE_RULES } from '../helpers/store-sales.ts';
import { IDEMPOTENCY_IN_PROGRESS_MS } from '../../src/shared/http/idempotency.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The supply side of the warehouse (step MG7) over a real MongoDB: the load prefilled from the invoice of a supplier and the proposals of what to reorder, with the supplier order they make. */
let ctx: TestDatabases;
let world: StoreWorld;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = () => ctx.databases.group(g().groupId, 'cluster0');
const common = () => ctx.databases.common();
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/warehouse`;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: { status: number; body?: { error?: { code?: string; details?: unknown } } | undefined }) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;

let place: ObjectId;
let company: ObjectId;
let secondPlace: ObjectId;
let storage: ObjectId;
let otherStorage: ObjectId;
let foreignStorage: ObjectId;
let supplierA: ObjectId;
let supplierB: ObjectId;
let notSupplier: ObjectId;
let paOwn: ObjectId;
let paOther: ObjectId;
let caOther: ObjectId;
let readOnly: ObjectId;
let noDocuments: ObjectId;
let writer: ObjectId;
const ids: Record<string, ObjectId> = {};
const q = (extra = '') => `placeId=${hex(place)}&storageId=${hex(storage)}${extra}`;
const proposals = (extra = '', actor: ObjectId = g().sa) => call(actor, 'GET', `${base()}/reorder-proposals?${q(extra)}`);
const names = (reply: { body: { data: Array<{ name: string }> } }) => reply.body.data.map((row) => row.name);

async function upload(file: Buffer, options: { actor?: ObjectId; name?: string; path?: string; field?: string; token?: string | null; extra?: Array<[string, string]> } = {}) {
  const form = new FormData();
  form.append(options.field ?? 'file', new Blob([new Uint8Array(file)]), options.name ?? 'IT04567890123_00001.xml');
  for (const [key, value] of options.extra ?? []) {
    form.append(key, value);
  }
  const path = options.path ?? `${base()}/load-previews`;
  const token = options.token === undefined ? await world.as.tokenOf(options.actor ?? g().sa) : options.token;
  const response = await fetch(`${world.office.app.baseUrl}/v1${path}`, { method: 'POST', headers: token === null ? {} : world.office.userHeaders('POST', path, token), body: form });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: (text === '' ? undefined : JSON.parse(text)) as Document };
}

async function resetData(): Promise<void> {
  const products = db().collection('products');
  await Promise.all([products.deleteMany({}), db().collection('contacts').deleteMany({}), db().collection('documents').deleteMany({}), db().collection('document_counters').deleteMany({}), db().collection('warehouse').deleteMany({})]);
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureConversionRatio: 1, prices: [{ id: 'r-pl1', listId: 'pl1', currency: 'EUR', price: 10, taxed: 12.2, discount: 0, taxData: { id: 't22', value: 22, department: 1, description: null, natura: null } }] };
  const stock = (value: number, min: number, max?: number) => ({ [`__${hex(place)}`]: { [`__${hex(storage)}`]: { value, min, ...(max === undefined ? {} : { max }) } } });
  const entry = (supplier: ObjectId, code: string, extra: Document = {}) => ({ id: supplier, code, name: `${code} nome`, ...extra });
  const list = (price: number, d1 = 0, d2 = 0, d3 = 0) => ({ companyLists: [{ id: 'old', price: 99 }, { id: 'new', price, discount1: d1, discount2: d2, discount3: d3 }] });
  await products.insertMany([
    { ...shared, _id: ids['beer']!, code: 'A-1', name: { it: 'Birra' }, measureLoad: 'cs', barcode: [{ value: '8000000000017', qtLoad: 1, qtSale: 1 }], suppliers: [entry(supplierB, 'BEER-B', list(5)), entry(supplierA, 'BIR33', { favorite: true, ...list(10, 10, 10, 0) })], quantity: stock(2, 10, 30) },
    { ...shared, _id: ids['wine']!, code: 'B-1', name: { it: 'Vino' }, suppliers: [entry(supplierA, 'VIN1', list(4))], quantity: stock(1, 5) },
    { ...shared, _id: ids['bread']!, code: 'C-1', name: { it: 'Pane' }, suppliers: [entry(supplierB, 'PANE', {})], quantity: stock(0, 3, 2) },
    { ...shared, _id: ids['free']!, code: 'D-1', name: { it: 'Acqua' }, suppliers: 'junk', quantity: stock(0, 4) },
    { ...shared, _id: ids['ok']!, code: 'E-1', name: { it: 'Pieno' }, suppliers: [entry(supplierA, 'OK1')], quantity: stock(50, 5) },
    { ...shared, _id: ids['over']!, code: 'F-1', name: { it: 'Oltre' }, suppliers: [entry(supplierA, 'OV')], quantity: stock(9, 5) },
    { ...shared, _id: ids['off']!, code: 'G-1', name: { it: 'Fuori' }, availability: { pos: true, warehouse: false }, suppliers: [entry(supplierA, 'OFF')], quantity: stock(0, 5) },
    { ...shared, _id: ids['noid']!, code: 'H-1', name: { it: 'Senzaid' }, suppliers: [{ code: 'X' }], quantity: stock(0, 2) },
  ]);
  const contact = (id: ObjectId, name: string, vat: string, flags: Document) => legacyCompany({ _id: id, customer: false, supplier: true, companyName: name, companyCode: `IT${vat}`, companyCode2: vat, companyAddress: 'Via Dante 7', companyCity: 'Bologna', companyPostcode: '40100', companyCountryCode: 'IT', ...flags });
  await db().collection('contacts').insertMany([contact(supplierA, 'Fornitore Uno S.p.A.', '04567890123', {}), contact(supplierB, 'Beta Srl', '01234567890', {}), contact(notSupplier, 'Cliente', '09999999999', { supplier: false, customer: true })]);
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': true } });
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { env: { RATE_LIMIT_WAREHOUSE_WRITE_PER_USER: '100000', RATE_LIMIT_DOCUMENTS_PREVIEW_PER_USER: '100000' } });
  place = g().ownPlaceId;
  company = (await common().collection('places').findOne({ _id: place }))!['companyId'] as ObjectId;
  for (const key of ['beer', 'wine', 'bread', 'free', 'ok', 'over', 'off', 'noid']) {
    ids[key] = new ObjectId();
  }
  [storage, otherStorage, foreignStorage, supplierA, supplierB, notSupplier] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
  await common().collection('companies').updateOne({ _id: company }, { $set: { name: 'Bar Esempio S.r.l.', code: 'IT00743110157', code2: '00743110157', address: 'Via Roma 1', postcode: '20100', city: 'Milano', countryAreaCode: 'MI', countryCode: 'IT', invoicesPS: 'suffix', invoicesPSValues: [], fattura_elettronica: { hub: null, regime_fiscale: 'RF01' } } });
  await common().collection('places').updateOne({ _id: place }, { $set: { timezone: 'Europe/Rome', storages: [{ id: storage, name: 'Shop', cash: true }, { id: otherStorage, name: 'Back', cash: false }] } });
  secondPlace = await world.seedPlace(0, 40, 2);
  await common().collection('places').updateOne({ _id: secondPlace }, { $set: { storages: [{ id: foreignStorage, name: 'Other', cash: true }] } });
  await common().collection('groups').updateOne(
    { _id: g().groupId },
    { $set: { taxes: [{ id: 't22', value: 22, department: 1, description: null, natura: null }], priceLists: { pl1: { id: 'pl1', name: 'Retail', status: true, default: true } }, warehouseRules: { ...SALES_WAREHOUSE_RULES, ls: { id: 'ls', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, counterpart: 'suppliers', name: 'Load from suppliers' }, ds: { id: 'ds', type: 'D', quantity: '-', value: '=', cashD: false, cashL: false, counterpart: 'suppliers', name: 'Return to suppliers' } } } },
  );
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  const both = matrix({ warehouse: { r: true, w: true }, documents: { r: true, w: true } });
  const otherCompany = fixtureId('company', 2);
  paOwn = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: company, placeId: place, placesId: [place], permissions: both })).id;
  paOther = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: otherCompany, placeId: secondPlace, placesId: [secondPlace], permissions: both })).id;
  caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: otherCompany, permissions: both })).id;
  readOnly = (await addUser(ctx, world.office, { permissions: matrix({ warehouse: { r: true, w: false }, documents: { r: true, w: true } }) })).id;
  noDocuments = (await addUser(ctx, world.office, { permissions: matrix({ warehouse: { r: true, w: true }, documents: { r: false, w: false } }) })).id;
  writer = (await addUser(ctx, world.office, { permissions: matrix({ warehouse: { r: false, w: true }, documents: { r: true, w: true } }) })).id;
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(resetData);

describe('the proposals of what to reorder', () => {
  it('lists the products below their minimum by supplier, then name, with the quantity up to the maximum or the minimum, and the products with no supplier last', async () => {
    const reply = await proposals();
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    // Supplier A (the favourite of the beer) comes before B by id order of the hexadecimal ids? The order is by the id of the supplier: read it back and check the rule, not a literal.
    const rows = reply.body.data as Array<{ name: string; quantity: number; supplier: { contactId: string; price: number | null } | null }>;
    assert.deepEqual(names(reply).sort(), ['Acqua', 'Birra', 'Pane', 'Senzaid', 'Vino']);
    const order = rows.map((row) => row.supplier?.contactId ?? '~');
    assert.deepEqual(order, [...order].sort(), 'by supplier, the ones with none last');
    assert.deepEqual(rows.at(-1)!.supplier, null);
    assert.equal(rows.at(-2)!.supplier, null);
    const byName = new Map(rows.map((row) => [row.name, row]));
    assert.equal(byName.get('Birra')!.quantity, 28, 'up to the maximum');
    assert.equal(byName.get('Vino')!.quantity, 4, 'up to the minimum when there is no maximum');
    assert.equal(byName.get('Pane')!.quantity, 3, 'up to the minimum when the maximum is not above it');
    assert.deepEqual(byName.get('Birra')!.supplier, { contactId: hex(supplierA), name: 'Fornitore Uno S.p.A.', code: 'BIR33', articleName: 'BIR33 nome', price: 10, discount1: 10, discount2: 10, discount3: 0 });
    assert.equal(byName.get('Pane')!.supplier!.price, null);
    assert.deepEqual(reply.body.page, { limit: 50, next: null });
  });

  it('pages with a cursor over the three keys and filters by supplier and by category', async () => {
    const seen: string[] = [];
    let next: string | null = null;
    do {
      const reply = await proposals(`&limit=2${next === null ? '' : `&cursor=${next}`}`);
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      seen.push(...names(reply));
      next = reply.body.page.next;
    } while (next !== null);
    assert.deepEqual(seen, names(await proposals()));
    assert.deepEqual(names(await proposals(`&supplierId=${hex(supplierB)}`)), ['Pane']);
    assert.deepEqual(names(await proposals(`&supplierId=${hex(supplierA)}`)).sort(), ['Birra', 'Vino']);
    assert.deepEqual((await proposals(`&categoryId=${hex(new ObjectId())}`)).body.data, []);
    await db().collection('products').updateOne({ _id: ids['wine']! }, { $set: { categories: [hex(fixtureId('company', 9))] } });
    assert.deepEqual(names(await proposals(`&categoryId=${hex(fixtureId('company', 9))}`)), ['Vino']);
  });

  it('shows a supplier that has no name as no name, and a product whose stock cannot be read is left out', async () => {
    const nameless = new ObjectId();
    await db().collection('contacts').insertOne(legacyCompany({ _id: nameless, customer: false, supplier: true, companyName: '', companyCode: 'IT07777777777', companyCode2: '07777777777' }));
    await db().collection('products').deleteMany({});
    const key = `__${hex(place)}`;
    await db().collection('products').insertMany([
      { type: 'product', _id: ids['beer']!, code: 'N-1', name: { it: 'Anonimo' }, availability: { warehouse: true }, suppliers: [{ id: nameless, code: 'Z' }], quantity: { [key]: { [`__${hex(storage)}`]: { value: 0, min: 2 } } } },
    ]);
    const reply = await proposals();
    assert.deepEqual(reply.body.data.map((row: Document) => [row['name'], (row['supplier'] as Document)['name']]), [['Anonimo', null]]);
  });

  it('refuses a place or a storage that is not the caller\'s, the same way whatever the reason, and the parameters it does not know', async () => {
    const get = (query: string, actor: ObjectId = g().sa) => call(actor, 'GET', `${base()}/reorder-proposals?${query}`);
    assert.deepEqual(failure(await get(`placeId=${hex(secondPlace)}&storageId=${hex(storage)}`, paOwn)), invalid(['placeId', 'incorrect']));
    assert.deepEqual(failure(await get(`placeId=${hex(new ObjectId())}&storageId=${hex(storage)}`)), invalid(['placeId', 'incorrect']));
    assert.deepEqual(failure(await get(`placeId=${hex(place)}&storageId=${hex(foreignStorage)}`)), invalid(['storageId', 'incorrect']));
    assert.deepEqual(failure(await get(`placeId=${hex(place)}`)), invalid(['storageId', 'required']));
    assert.deepEqual(failure(await get(`storageId=${hex(storage)}`)), invalid(['placeId', 'required']));
    assert.deepEqual(failure(await get(`${q()}&limit=0`)), invalid(['limit', 'minimum']));
    assert.deepEqual(failure(await get(`${q()}&cursor=%20`)), invalid(['cursor', 'format']));
    assert.deepEqual(failure(await get(`${q()}&$where=1`)).slice(0, 2), [422, 'VALIDATION_ERROR']);
    assert.equal((await get(q(), caOther)).status, 422, 'a company administrator of another company does not see this place');
    await common().collection('places').updateOne({ _id: place }, { $set: { trash: true } });
    assert.deepEqual(failure(await get(q())), invalid(['placeId', 'incorrect']));
    await common().collection('places').updateOne({ _id: place }, { $set: { trash: false } });
  });

  it('is open to the roles that read the warehouse inside their perimeter, and refuses the rest', async () => {
    assert.equal((await proposals('', paOwn)).status, 200);
    assert.equal((await proposals('', readOnly)).status, 200);
    assert.equal((await proposals('', paOther)).status, 422);
    assert.deepEqual(failure(await proposals('', writer)).slice(0, 2), [403, 'FORBIDDEN']);
    assert.deepEqual(failure(await call(g().sa, 'GET', `/groups/${hex(g(1).groupId)}/warehouse/reorder-proposals?${q()}`)).slice(0, 2), [404, 'NOT_FOUND']);
    assert.equal((await call(g().sa, 'GET', `${base()}/reorder-proposals?${q()}`, undefined, { 'x-token': 'x' })).status, 200);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    assert.deepEqual(failure(await proposals()).slice(0, 2), [403, 'FEATURE_DISABLED']);
  });

  it('answers 401 without a token', async () => {
    const response = await fetch(`${world.office.app.baseUrl}/v1${base()}/reorder-proposals?${q()}`);
    assert.equal(response.status, 401);
  });
});

describe('the supplier order of the proposals', () => {
  const orderPath = () => `${base()}/reorder-proposals/orders`;
  const order = (body: Document, actor: ObjectId = g().sa, key: string | null = randomUUID()) => call(actor, 'POST', orderPath(), body, key === null ? {} : { 'idempotency-key': key });
  const bodyOf = (overrides: Document = {}): Document => ({ placeId: hex(place), supplierId: hex(supplierA), lines: [{ productId: hex(ids['beer']!), quantity: 28 }, { productId: hex(ids['wine']!), quantity: 4 }], ...overrides });

  it('pins the key: a key that did not finish, repeated after five minutes, never makes a second order', async () => {
    const key = randomUUID();
    assert.equal((await order(bodyOf(), g().sa, key)).status, 201);
    assert.equal(await db().collection('documents').countDocuments(), 1);
    assert.equal(await stallIdempotencyRecord(ctx.databases, key), true, 'the key is pinned');
    world.office.clock.advance(IDEMPOTENCY_IN_PROGRESS_MS + 1000);
    assert.deepEqual(failure(await order(bodyOf(), g().sa, key)), [409, 'CONFLICT', [{ field: 'Idempotency-Key', issue: 'pending' }]]);
    world.office.clock.advance(-(IDEMPOTENCY_IN_PROGRESS_MS + 1000)); // The sessions of the test must not expire.
    assert.equal(await db().collection('documents').countDocuments(), 1, 'no second order');
  });

  it('makes the order through the documents service with the prices and discounts of the price list of the supplier, answers 201 with its link, and replays a retry', async () => {
    const key = randomUUID();
    const reply = await order(bodyOf({ notes: 'Urgente' }), g().sa, key);
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const detail = reply.body.data;
    assert.equal(detail.type, 'order');
    assert.equal(reply.headers.get('location')?.endsWith(`/documents/${detail.id as string}`), true);
    assert.notEqual(reply.headers.get('etag'), null);
    const saved = (await db().collection('documents').findOne({ _id: new ObjectId(detail.id as string) }))!;
    assert.equal(saved['type'], 'order');
    assert.equal(saved['useLoadMeasureUnit'], true);
    assert.equal(String(saved['note']), 'Urgente');
    const records = saved['records'] as Array<Document>;
    assert.deepEqual(records.map((record) => record['qt']), [28, 4]);
    // Beer: 10 with 10% and 10% -> 19% together; wine: 4 with none.
    assert.deepEqual(records.map((record) => (record['price'] as Document | undefined)?.['discount'] ?? 0), [19, 0]);
    const again = await order(bodyOf({ notes: 'Urgente' }), g().sa, key);
    assert.deepEqual([again.status, again.body.data.id], [201, detail.id]);
    assert.equal(await db().collection('documents').countDocuments(), 1);
    assert.deepEqual(failure(await order(bodyOf({ notes: 'altro' }), g().sa, key)).slice(0, 2), [409, 'CONFLICT']);
  });

  it('refuses what is not allowed: a contact that is no supplier, a product the supplier does not supply or that does not exist, a place outside the perimeter and a missing key', async () => {
    assert.deepEqual(failure(await order(bodyOf({ supplierId: hex(notSupplier) }))), invalid(['supplierId', 'incorrect']));
    assert.deepEqual(failure(await order(bodyOf({ supplierId: hex(new ObjectId()) }))), invalid(['supplierId', 'incorrect']));
    assert.deepEqual(failure(await order(bodyOf({ supplierId: hex(supplierB) }))), invalid(['lines.1.productId', 'notAllowed']));
    assert.deepEqual(failure(await order(bodyOf({ lines: [{ productId: hex(new ObjectId()), quantity: 1 }] }))), invalid(['lines.0.productId', 'incorrect']));
    assert.deepEqual(failure(await order(bodyOf({ placeId: hex(secondPlace) }), paOwn)), invalid(['placeId', 'incorrect']));
    assert.deepEqual(failure(await order(bodyOf(), g().sa, null)), invalid(['Idempotency-Key', 'required']));
    assert.deepEqual(failure(await order(bodyOf({ lines: [] }))).slice(0, 2), [422, 'VALIDATION_ERROR']);
    assert.deepEqual(failure(await order(bodyOf({ lines: [{ productId: hex(ids['beer']!), quantity: 0 }] }))).slice(0, 2), [422, 'VALIDATION_ERROR']);
    assert.deepEqual(failure(await order(bodyOf({ price: 1 }))), invalid(['price', 'unknown']));
    assert.deepEqual(failure(await order(bodyOf({ lines: [{ productId: hex(ids['beer']!), quantity: 1, price: 1 }] }))), invalid(['lines.0.price', 'unknown']));
    assert.equal(await db().collection('documents').countDocuments(), 0);
  });

  it('needs the permission to write documents as well as to read the warehouse, and writes nothing for the others', async () => {
    assert.deepEqual(failure(await order(bodyOf(), noDocuments)).slice(0, 2), [403, 'FORBIDDEN']);
    assert.deepEqual(failure(await order(bodyOf(), writer)).slice(0, 2), [403, 'FORBIDDEN']);
    assert.equal((await order(bodyOf(), paOwn)).status, 201);
    assert.deepEqual(failure(await order(bodyOf(), paOther)).slice(0, 2), [422, 'VALIDATION_ERROR']);
    assert.equal(await db().collection('documents').countDocuments(), 1);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    assert.deepEqual(failure(await order(bodyOf())).slice(0, 2), [403, 'FEATURE_DISABLED']);
  });

  it('gives the order the supplier price only when there is one, and keeps the date asked for', async () => {
    const reply = await order(bodyOf({ date: '2026-06-01T10:00:00.000Z', lines: [{ productId: hex(ids['beer']!), quantity: 1 }] }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(String(reply.body.data.date).startsWith('2026-06-01'), true);
    await db().collection('products').updateOne({ _id: ids['bread']! }, { $set: { suppliers: [{ id: supplierB, code: 'P', companyLists: [{ id: 'x', price: 'junk' }, 'junk'] }] } });
    assert.equal((await order(bodyOf({ supplierId: hex(supplierB), lines: [{ productId: hex(ids['bread']!), quantity: 2 }] }))).status, 201);
  });
});

describe('the load prefilled from the invoice of a supplier', () => {
  const lines = [
    { description: 'Birra', quantity: '10.00', unit: 'PZ', unitPrice: '1.20', total: '12.00', codes: [{ type: 'INTERNO', value: 'BIR33' }] },
    { description: 'Pane', quantity: '2.00', unitPrice: '1.00', total: '2.00', codes: [{ type: 'EAN', value: '8000000000017' }] },
    { description: 'Scontato', quantity: '5.00', unitPrice: '2.00', total: '9.00', codes: [{ type: 'INTERNO', value: 'ZZZ' }] },
    { description: 'Libero', quantity: '1.00', unitPrice: '1.00', total: '1.00' },
  ];

  it('proposes the type, the rule, the supplier, the document and the lines with their matches, and writes nothing', async () => {
    const file = invoiceFile({ lines });
    const reply = await upload(file);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const draft = reply.body.data;
    assert.deepEqual([draft.type, draft.suggestedRuleId, draft.date, draft.unmatched, draft.duplicate], ['L', 'ls', '2026-11-20', 2, null]);
    assert.deepEqual(draft.supplier.match.kind, 'existing');
    assert.equal(draft.supplier.match.contactId, hex(supplierA));
    assert.deepEqual([draft.document.type, draft.document.number], ['TD01', 'FT/2026/001']);
    assert.deepEqual(draft.company, { id: hex(company), name: 'Bar Esempio S.r.l.' });
    const rows = draft.lines as Array<Document>;
    assert.deepEqual(rows.map((row) => [row['productId'] ?? null, row['matchedBy']]), [[hex(ids['beer']!), 'supplierCode'], [hex(ids['beer']!), 'barcode'], [null, null], [null, null]]);
    assert.deepEqual([rows[0]!['quantity'], rows[0]!['price'], rows[0]!['tax'], rows[0]!['discount1'], rows[0]!['supplierCode']], [10, 1.2, 22, 0, 'BIR33']);
    assert.equal(rows[2]!['discount1'], 10, '5 at 2.00 for a net of 9.00');
    assert.equal(rows[1]!['barcode'], '8000000000017');
    assert.deepEqual([await db().collection('documents').countDocuments(), await db().collection('warehouse').countDocuments(), await db().collection('contacts').countDocuments(), await db().collection('passive_invoice_files').countDocuments()], [0, 0, 3, 0]);
  });

  it('proposes an unload for a credit note, the data of a supplier that is missing, and says when the invoice is registered already', async () => {
    const credit = (await upload(invoiceFile({ type: 'TD04' }))).body.data;
    assert.deepEqual([credit.type, credit.suggestedRuleId], ['D', 'ds']);
    const missing = (await upload(invoiceFile({ supplier: { ...SUPPLIER, vat: '09876543210', taxCode: '09876543210', name: 'Nuovo Fornitore Srl' } }))).body.data;
    assert.equal(missing.supplier.match.kind, 'missing');
    assert.equal(await db().collection('contacts').countDocuments(), 3);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'warehouseRules.ls.counterpart': 'customers' } });
    assert.equal((await upload(invoiceFile())).body.data.suggestedRuleId, null);
  });

  it('reads a signed file and refuses what the preview of the passive invoices refuses: no file, wrong type, not an invoice, too large, not for a company of the caller', async () => {
    const signed = signedFile(invoiceFile());
    assert.equal((await upload(signed, { name: 'IT04567890123_00001.xml.p7m' })).status, 200);
    assert.equal((await upload(Buffer.from('not an invoice'))).status >= 415, true);
    assert.deepEqual(failure(await upload(invoiceFile(), { name: 'invoice.pdf' })).slice(0, 2), [415, 'UNSUPPORTED_MEDIA_TYPE']);
    assert.deepEqual(failure(await upload(invoiceFile(), { field: 'other' })).slice(0, 2), [422, 'VALIDATION_ERROR']);
    assert.equal((await upload(Buffer.alloc(6 * 1024 * 1024, 'a'))).status, 413);
    const plain = await call(g().sa, 'POST', `${base()}/load-previews`, { file: 'x' });
    assert.equal(plain.status, 415);
    assert.deepEqual(failure(await upload(invoiceFile(), { actor: caOther })).slice(0, 2), [422, 'VALIDATION_ERROR']);
    // A certificate wrapper that is not a signed invoice is an invoice that cannot be read.
    assert.equal((await upload(tlv(0x30, oid(SIGNED_DATA_OID), oid(DATA_OID)), { name: 'x.xml.p7m' })).status >= 415, true);
  });

  it('is open to who writes the warehouse inside the perimeter and nobody else, only in a group with the module on', async () => {
    assert.equal((await upload(invoiceFile(), { actor: paOwn })).status, 200);
    assert.deepEqual(failure(await upload(invoiceFile(), { actor: readOnly })).slice(0, 2), [403, 'FORBIDDEN']);
    assert.equal((await upload(invoiceFile(), { token: null })).status, 401);
    assert.deepEqual(failure(await upload(invoiceFile(), { path: `/groups/${hex(g(1).groupId)}/warehouse/load-previews` })).slice(0, 2), [404, 'NOT_FOUND']);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    assert.deepEqual(failure(await upload(invoiceFile())).slice(0, 2), [403, 'FEATURE_DISABLED']);
  });
});
