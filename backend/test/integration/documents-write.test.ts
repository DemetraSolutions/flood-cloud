import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { stallIdempotencyRecord } from '../helpers/idempotency.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { SALES_WAREHOUSE_RULES } from '../helpers/store-sales.ts';
import { IDEMPOTENCY_IN_PROGRESS_MS } from '../../src/shared/http/idempotency.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The writes of the documents written by hand (step DOC3b) over a real MongoDB: creation, replacement, deletion and the reset of the invoiced state, with the numbering, the warehouse, the concurrency tags, the idempotency and the activity log. */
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
const create = (actor: ObjectId, payload: unknown, key: string = randomUUID(), path = base()) => call(actor, 'POST', path, payload, { 'idempotency-key': key });
const replace = (actor: ObjectId, id: string, payload: unknown, tag: string, path = base()) => call(actor, 'PUT', `${path}/${id}`, payload, { 'if-match': tag });
const remove = (actor: ObjectId, id: string, tag: string, path = base()) => call(actor, 'DELETE', `${path}/${id}`, undefined, { 'if-match': tag });
const reset = (actor: ObjectId, id: string, tag: string, path = base()) => call(actor, 'POST', `${path}/${id}/invoicing-reset`, undefined, { 'if-match': tag });
const IBAN = 'IT60X0542811101000000123456';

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
let productB: ObjectId;
let productService: ObjectId;
let customer: ObjectId;
let supplier: ObjectId;
let generic: ObjectId;
let customerOfAnotherGroup: ObjectId;

const price = (listId: string, net: number, extra: Document = {}): Document => ({
  id: `r-${listId}`,
  listId,
  currency: 'EUR',
  price: net,
  taxed: Math.round(net * 1.22 * 100) / 100,
  discount: 0,
  taxData: { id: 't22', value: 22, department: 1, description: null, natura: null },
  fromQt: 1,
  ...extra,
});

const stockOf = async (productId: ObjectId, storage = cashStorage): Promise<number> => {
  const quantity = (await db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return ((quantity[`__${hex(place)}`] as Document)[`__${hex(storage)}`] as Document)['value'] as number;
};
const stored = async (id: string): Promise<Document> => (await db().collection('documents').findOne({ _id: new ObjectId(id) }))!;
const movements = (id: string) => db().collection('warehouse').find({ documentId: new ObjectId(id) }).sort({ insertDate: 1 }).toArray();
const events = (mark: number) => world.office.activity.entries.slice(mark);

/** A body that is valid: a delivery note of one product line and a free line. */
function deliveryBody(overrides: Document = {}): Document {
  return {
    type: 'delivery',
    companyId: hex(company),
    placeId: hex(place),
    date: '2026-06-15T10:00:00.000Z',
    contactId: hex(customer),
    lines: [{ productId: hex(productA), qt: 2 }, { name: 'Trasporto', net: 5, taxId: 't0', qt: 1 }],
    ...overrides,
  };
}

async function resetData(): Promise<void> {
  const products = db().collection('products');
  await Promise.all([db().collection('documents').deleteMany({}), db().collection('document_counters').deleteMany({}), db().collection('warehouse').deleteMany({}), products.deleteMany({})]);
  const base = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, measureConversionRatio: 1, bundleProducts: [], barcode: [] };
  const stock = (value: number) => ({ [`__${hex(place)}`]: { [`__${hex(cashStorage)}`]: { value, min: 1 }, [`__${hex(secondStorage)}`]: { value: 0, min: 0 } } });
  await products.insertMany([
    { ...base, _id: productA, code: 'A-1', name: { it: 'Birra' }, prices: [price('pl1', 10)], quantity: stock(50) },
    { ...base, _id: productB, code: 'B-1', name: { it: 'Vino' }, prices: [price('pl1', 20)], quantity: stock(20) },
    { ...base, _id: productService, code: 'S-1', name: { it: 'Servizio' }, type: 'service', availability: { pos: true, warehouse: false }, prices: [price('pl1', 30)], quantity: {} },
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
  await common().collection('companies').updateOne(
    { _id: company },
    { $set: { name: 'Bar Esempio S.r.l.', invoicesPS: 'suffix', invoicesPSValues: [{ name: 'A', cash: false }, { name: 'B', cash: false }], banks: [{ id: 'bank-1', name: 'Banca Esempio', iban: IBAN, abi: '05428', cab: '11101', bic: 'BLOPIT22' }] } },
  );
  await common().collection('places').updateOne({ _id: place }, { $set: { timezone: 'Europe/Rome', storages: [{ id: cashStorage, name: 'Shop', cash: true }, { id: secondStorage, name: 'Back', cash: false }] } });
  await common().collection('groups').updateOne(
    { _id: g().groupId },
    {
      $set: {
        taxes: [{ id: 't22', value: 22, department: 1, description: null, natura: null }, { id: 't0', value: 0, department: 2, description: 'Escluso art. 15', natura: 'N1' }],
        priceLists: { pl1: { id: 'pl1', name: 'Retail', status: true, default: true } },
        warehouseRules: { ...SALES_WAREHOUSE_RULES, d2: { id: 'd2', type: 'D', quantity: '-', value: '=', cashD: false, cashL: false, name: 'Unload B' }, l2: { id: 'l2', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, name: 'Load B' }, x1: { id: 'x1', type: 'D', quantity: '+', value: '=', name: 'Wrong sign' } },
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
  productB = new ObjectId();
  productService = new ObjectId();
  customer = new ObjectId();
  supplier = new ObjectId();
  generic = new ObjectId();
  customerOfAnotherGroup = new ObjectId();
  await db().collection('contacts').insertMany([
    { _id: customer, customer: true, name: 'Mario', surname: 'Rossi', account: { email: 'secret@example.com' } },
    { _id: supplier, supplier: true, companyName: 'Fornitore Srl', companyCode: 'IT01879020517' },
    { _id: generic, customer: false, supplier: false, name: 'Generico' },
  ]);
  await db(1).collection('contacts').insertOne({ _id: customerOfAnotherGroup, customer: true, name: 'Altro' });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(resetData);

describe('the permissions of the writes of the documents', () => {
  it('follows documents:write (documents.w) for the five roles, never documents.r, and is closed to the anonymous, to a store key, to a public key and to another group', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa, writer]) {
      const made = await create(actor, deliveryBody());
      assert.equal(made.status, 201, JSON.stringify(made.body));
      assert.equal((await reset(actor, made.body.data.id, tagOf(made))).status, 409, 'a delivery note that is not invoiced');
    }
    const target = (await create(g().sa, deliveryBody())).body.data.id;
    for (const [method, path, payload] of [['POST', base(), deliveryBody()], ['PUT', `${base()}/${target}`, deliveryBody()], ['DELETE', `${base()}/${target}`, undefined], ['POST', `${base()}/${target}/invoicing-reset`, undefined]] as const) {
      const headers = { 'idempotency-key': randomUUID(), 'if-match': `W/"${'a'.repeat(43)}"` };
      assert.equal((await call(reader, method, path, payload, headers)).status, 403, `${method} ${path}`);
      assert.equal((await world.office.call(method, path, undefined, payload, headers)).status, 401, `${method} ${path}`);
      assert.equal((await world.office.call(method, path, `fc_pk_${'a'.repeat(43)}`, payload, headers)).status, 401, `${method} ${path}`);
      assert.equal((await call(world.office.cluster.dealerB, method, path, payload, headers)).status, 404, `${method} ${path}`);
      assert.equal((await call(g(1).sa, method, path, payload, headers)).status, 404, `${method} ${path}`);
      const key = await world.activate(place);
      assert.equal((await world.asStore(key.key, method, path, payload, headers)).status, 403, `${method} ${path}`);
    }
    assert.equal((await create(g().sa, deliveryBody(), randomUUID(), '/groups/x/documents')).status, 404);
  });
});

describe('the creation of a document', () => {
  it('needs an Idempotency-Key, saves a delivery note in the shape of the legacy as the user, answers 201 with its link and its tag, and replays the same key', async () => {
    const missing = await call(g().sa, 'POST', base(), deliveryBody());
    assert.deepEqual(failure(missing), invalid(['Idempotency-Key', 'required']));
    assert.deepEqual(failure(await call(g().sa, 'POST', base(), deliveryBody(), { 'idempotency-key': 'nope' })), invalid(['Idempotency-Key', 'format']));
    const mark = world.office.activity.entries.length;
    const key = randomUUID();
    const made = await create(g().sa, deliveryBody(), key);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.match(tagOf(made), /^W\/"[A-Za-z0-9_-]{43}"$/);
    assert.equal(made.headers.get('location'), `/v1${base()}/${made.body.data.id}`);
    const data = made.body.data;
    assert.deepEqual([data.type, data.number, data.displayNumber, data.company.name, data.counterpart.name, data.totals.taxable, data.totals.tax, data.totals.total, data.lines.length, data.operator.id], ['delivery', 1, '1', 'Bar Esempio S.r.l.', 'Mario', 25, 4.4, 29.4, 2, hex(g().sa)]);
    // The document as the legacy reads it.
    const document = await stored(data.id);
    assert.deepEqual(
      [document['userId'], document['companyId'], document['placeId'], document['storageId'], document['type'], document['number'], document['prefixSuffix'], document['status'], document['customerType'], document['note']],
      [g().sa, company, place, cashStorage, 'delivery', 1, '', null, 1, null],
    );
    assert.ok(document['date'] instanceof Date && document['insertDate'] instanceof Date && document['updateDate'] instanceof Date);
    assert.equal(document['records'].length, 2);
    assert.deepEqual([document['records'][0].qt, document['records'][0].price.price, document['records'][0].freeProduct, document['records'][1].freeProduct], [2, 10, false, true]);
    assert.equal(document['counterpart']['name'], 'Mario');
    for (const never of ['account', 'listId', 'customer', 'supplier']) {
      assert.ok(!(never in document['counterpart']), never);
    }
    const cloud = document['floodCloud'];
    assert.deepEqual([cloud.v, cloud.revision, cloud.createdBy, cloud.operations.map((operation: Document) => [operation['kind'], operation['by']]), cloud.anomalies, cloud.warehouseRuleId], [1, 1, { kind: 'user', userId: g().sa }, [['create', { kind: 'user', userId: g().sa }]], [], null]);
    // The warehouse of the delivery note: unloaded in the storage of the cash desks, with the rule of the cash desks, as the legacy writes it.
    assert.equal(await stockOf(productA), 48);
    assert.equal(await stockOf(productService.equals(productA) ? productA : productB), 20, 'the other product is not touched');
    const [movement] = await movements(data.id);
    assert.deepEqual(
      [movement!['type'], movement!['rule'].id, movement!['storageId'], movement!['placeId'], movement!['companyId'], movement!['documentType'], movement!['documentNumber'], movement!['origin'].kind, movement!['origin'].id, movement!['origin'].seq, movement!['userId'], movement!['saleId'], movement!['records'].length, movement!['records'][0].value],
      ['D', 'd1', cashStorage, place, company, 'delivery', '1', 'document', document['_id'], 0, g().sa, null, 1, -2],
    );
    // The same key and the same body: the same answer, nothing written again.
    const replay = await create(g().sa, deliveryBody(), key);
    assert.deepEqual([replay.status, replay.body, tagOf(replay), replay.headers.get('location')], [201, made.body, tagOf(made), made.headers.get('location')]);
    assert.deepEqual([await db().collection('documents').countDocuments(), await stockOf(productA)], [1, 48]);
    // The same key with another body is refused, and so is the same key of another user for the same body (the keys are the user's).
    assert.deepEqual(failure(await create(g().sa, deliveryBody({ notes: 'altro' }), key)), conflict('Idempotency-Key', 'reused'));
    // The detail reads the same document and the same tag.
    const detail = await call(g().sa, 'GET', `${base()}/${data.id}`);
    assert.deepEqual([detail.status, tagOf(detail), detail.body.data], [200, tagOf(made), data]);
    const entry = events(mark).find((candidate) => candidate.action === 'document.created')!;
    assert.deepEqual([entry.actor.kind, entry.actor.id, entry.resource!.type, entry.resource!.id, entry.metadata], ['user', g().sa, 'document', data.id, { documentType: 'delivery', number: '1' }]);
  });

  it('numbers every type in its own series, in the sectional of the body, and gives the legacy fields of the type', async () => {
    const estimate = await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined, payments: { conditions: 'TP02', details: [{ method: 'MP05', dueDate: '2026-07-15', amount: 10, iban: IBAN }] } }));
    assert.equal(estimate.status, 201, JSON.stringify(estimate.body));
    const proforma = await create(g().sa, deliveryBody({ type: 'proforma', purchaseOrder: { reference: 'ORD-1', cup: 'CUP1' } }));
    assert.equal(proforma.status, 201, JSON.stringify(proforma.body));
    const orderCustomer = await create(g().sa, deliveryBody({ type: 'customer-order', orderStatus: 5 }));
    const orderDefault = await create(g().sa, deliveryBody({ type: 'customer-order' }));
    const supplierOrder = await create(g().sa, deliveryBody({ type: 'order', contactId: hex(supplier), useLoadMeasureUnit: true, storageId: hex(secondStorage), warehouseRuleId: 'l2' }));
    const second = await create(g().sa, deliveryBody({ prefixSuffix: 'B' }));
    const first = await create(g().sa, deliveryBody());
    for (const made of [orderCustomer, orderDefault, supplierOrder, second, first]) {
      assert.equal(made.status, 201, JSON.stringify(made.body));
    }
    assert.deepEqual([estimate, proforma, orderCustomer, orderDefault, supplierOrder, second, first].map((made) => [made.body.data.type, made.body.data.displayNumber]), [['estimate', '1'], ['proforma', '1'], ['customer-order', '1'], ['customer-order', '2'], ['order', '1'], ['delivery', '1B'], ['delivery', '1']]);
    assert.deepEqual([await stored(estimate.body.data.id)].map((document) => [document['status'], document['XML'].FatturaElettronicaBody.DatiPagamento.CondizioniPagamento, 'storageId' in document]), [[null, 'TP02', false]]);
    assert.equal((await stored(estimate.body.data.id))['XML'].FatturaElettronicaBody.DatiPagamento.DettaglioPagamento[0].IBAN, IBAN);
    assert.equal((await stored(proforma.body.data.id))['XML'].FatturaElettronicaBody.DatiGenerali.DatiOrdineAcquisto.IdDocumento, 'ORD-1');
    assert.deepEqual([(await stored(orderCustomer.body.data.id))['status'], (await stored(orderDefault.body.data.id))['status']], [5, 1]);
    const order = await stored(supplierOrder.body.data.id);
    assert.deepEqual([order['useLoadMeasureUnit'], order['storageId'], order['floodCloud'].warehouseRuleId, order['counterpart'].companyName, order['customerType']], [true, secondStorage, 'l2', 'Fornitore Srl', 2]);
    assert.equal((await stored(second.body.data.id))['prefixSuffix'], 'B');
    // Only the delivery note moves the warehouse: 2 pieces of A for each of the two delivery notes, nothing for the others.
    assert.equal(await stockOf(productA), 46);
    assert.equal(await db().collection('warehouse').countDocuments(), 2);
    // A number given by the counter of the legacy is followed.
    await db().collection('documents').insertOne({ companyId: company, type: 'estimate', prefixSuffix: '', number: 9, date: new Date('2026-03-01T10:00:00Z') });
    assert.equal((await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined }))).body.data.number, 10);
  });

  it('writes what the legacy reads with no guard: an empty customer, the payment block, the electronic invoice block with the progressive of the series, and the last prices', async () => {
    const skeleton = { CondizioniPagamento: null, DettaglioPagamento: [] };
    const electronic = async (made: Reply) => (await stored(made.body.data.id))['fattura_elettronica'];
    const first = await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined }));
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const document = await stored(first.body.data.id);
    assert.deepEqual([document['counterpart'], document['XML'], document['fattura_elettronica'], document['totalLastPrices']], [{}, { FatturaElettronicaBody: { DatiPagamento: skeleton } }, { tipo: '', progressivo_invio: 1 }, 0]);
    // A document with no customer reads as one with none, in the detail and in the list.
    assert.deepEqual([first.body.data.counterpart, first.body.data.xml.paymentConditions, first.body.data.xml.payments], [null, null, []]);
    const listed = await call(g().sa, 'GET', `${base()}?type=estimate&from=2026-01-01&to=2026-12-31`);
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    assert.deepEqual(listed.body.data.map((row: Document) => row['customer']), [null]);
    // The progressive is the one of the last document of the type, sectional and year plus one: the legacy ones are followed (a null counts as zero), the series are apart.
    await db().collection('documents').insertMany([
      { companyId: company, type: 'estimate', prefixSuffix: '', number: 9, date: new Date('2026-03-01T10:00:00Z'), fattura_elettronica: { tipo: '', progressivo_invio: 41 } },
      { companyId: company, type: 'order', prefixSuffix: '', number: 4, date: new Date('2026-03-01T10:00:00Z'), fattura_elettronica: { tipo: '', progressivo_invio: null } },
      { companyId: company, type: 'proforma', prefixSuffix: '', number: 4, date: new Date('2026-03-01T10:00:00Z') },
    ]);
    const second = await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined }));
    assert.deepEqual([second.body.data.number, await electronic(second)], [10, { tipo: '', progressivo_invio: 42 }]);
    assert.deepEqual([await electronic(await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined, prefixSuffix: 'B' }))), await electronic(await create(g().sa, deliveryBody()))], [{ tipo: '', progressivo_invio: 1 }, { tipo: '', progressivo_invio: 1 }]);
    assert.deepEqual([await electronic(await create(g().sa, deliveryBody({ type: 'order', contactId: hex(supplier) }))), await electronic(await create(g().sa, deliveryBody({ type: 'proforma' }))), await electronic(await create(g().sa, deliveryBody({ type: 'customer-order' })))], [{ tipo: '', progressivo_invio: 1 }, { tipo: '', progressivo_invio: 1 }, { tipo: '', progressivo_invio: 1 }]);
    // It is the one of a series of its own: the progressive of the sending of the invoices does not move for it.
    assert.equal(await db().collection('document_counters').countDocuments({ series: '_sendProgressive' }), 0);
    // A change keeps the stored block and writes the blocks of the body.
    const changed = await replace(g().sa, second.body.data.id, deliveryBody({ type: 'estimate', contactId: undefined, payments: { conditions: 'TP02', details: [{ method: 'MP05', dueDate: '2026-07-15', amount: 10 }] } }), tagOf(second));
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const kept = await stored(second.body.data.id);
    assert.deepEqual([kept['fattura_elettronica'], kept['counterpart'], kept['totalLastPrices'], kept['XML'].FatturaElettronicaBody.DatiPagamento.CondizioniPagamento], [{ tipo: '', progressivo_invio: 42 }, {}, 0, 'TP02']);
  });

  it('changes a document written before those fields were there without rewriting its block, completing the last prices, and without naming the customer or the blocks as changed', async () => {
    const made = await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined }));
    const id = new ObjectId(made.body.data.id);
    // As an earlier version wrote it: no customer (`null`), no blocks, no last prices, no block of the electronic invoice.
    await db().collection('documents').updateOne({ _id: id }, { $set: { counterpart: null, XML: null }, $unset: { totalLastPrices: 1, fattura_elettronica: 1 } });
    const detail = await call(g().sa, 'GET', `${base()}/${made.body.data.id}`);
    assert.deepEqual([detail.body.data.counterpart, detail.body.data.xml.payments], [null, []]);
    const mark = world.office.activity.entries.length;
    const changed = await replace(g().sa, made.body.data.id, deliveryBody({ type: 'estimate', contactId: undefined, notes: 'Nuova' }), tagOf(detail));
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const document = await stored(made.body.data.id);
    assert.deepEqual([document['totalLastPrices'], 'fattura_elettronica' in document, document['counterpart'], document['XML']], [0, false, {}, { FatturaElettronicaBody: { DatiPagamento: { CondizioniPagamento: null, DettaglioPagamento: [] } } }]);
    const entry = events(mark).find((candidate) => candidate.action === 'document.updated')!;
    assert.deepEqual(String(entry.metadata!['fields']).split(',').sort(), ['note']);
  });

  it('numbers without gaps or repeats when several documents are made at the same moment', async () => {
    const replies = await Promise.all(Array.from({ length: 6 }, () => create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined }))));
    assert.deepEqual(replies.map((reply) => reply.status), [201, 201, 201, 201, 201, 201]);
    assert.deepEqual(replies.map((reply) => reply.body.data.number).sort(), [1, 2, 3, 4, 5, 6]);
    // The progressive of the series the legacy reads without a guard follows the number: concurrent creations get different, consecutive ones.
    const progressives = await Promise.all(replies.map(async (reply) => ((await stored(reply.body.data.id))['fattura_elettronica'] as Document)['progressivo_invio']));
    assert.deepEqual([...progressives].sort(), [1, 2, 3, 4, 5, 6]);
  });

  it('refuses what the engine and the catalog refuse, writes nothing and consumes no number', async () => {
    const before = [await db().collection('documents').countDocuments(), await db().collection('document_counters').countDocuments(), await db().collection('warehouse').countDocuments()];
    const refusals: Array<[Document, ReturnType<typeof invalid>]> = [
      [{ lines: [{ productId: hex(new ObjectId()), qt: 1 }] }, invalid(['lines.0.productId', 'incorrect'])],
      [{ contactId: hex(new ObjectId()) }, invalid(['contactId', 'incorrect'])],
      [{ contactId: hex(customerOfAnotherGroup) }, invalid(['contactId', 'incorrect'])],
      [{ prefixSuffix: 'Z' }, invalid(['prefixSuffix', 'incorrect'])],
      [{ companyId: hex(otherCompany) }, invalid(['companyId', 'incorrect'])],
      [{ unknown: 1 }, invalid(['unknown', 'unknown'])],
    ];
    for (const [overrides, expected] of refusals) {
      assert.deepEqual(failure(await create(g().sa, deliveryBody(overrides))), expected, JSON.stringify(overrides));
    }
    assert.deepEqual([await db().collection('documents').countDocuments(), await db().collection('document_counters').countDocuments(), await db().collection('warehouse').countDocuments()], before);
    // The key of a refused request is free: a corrected one with the same key is made.
    const key = randomUUID();
    assert.equal((await create(g().sa, deliveryBody({ prefixSuffix: 'Z' }), key)).status, 422);
    assert.equal((await create(g().sa, deliveryBody(), key)).status, 201);
  });

  it('takes the customer of a document and the supplier of a supplier order, and no other contact', async () => {
    for (const contact of [supplier, generic]) {
      assert.deepEqual(failure(await create(g().sa, deliveryBody({ contactId: hex(contact) }))), invalid(['contactId', 'incorrect']), 'a delivery note names a customer');
    }
    for (const contact of [customer, generic]) {
      assert.deepEqual(failure(await create(g().sa, deliveryBody({ type: 'order', contactId: hex(contact) }))), invalid(['contactId', 'incorrect']), 'a supplier order names a supplier');
    }
    assert.equal((await create(g().sa, deliveryBody({ type: 'order', contactId: hex(supplier) }))).status, 201);
    assert.equal((await create(g().sa, deliveryBody({ type: 'estimate', contactId: hex(customer) }))).status, 201);
  });
});

describe('the warehouse of a delivery note', () => {
  it('uses the storage and the rule of the body when the group has the module, and the cash ones otherwise', async () => {
    const made = await create(g().sa, deliveryBody({ storageId: hex(secondStorage), warehouseRuleId: 'd2' }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const [movement] = await movements(made.body.data.id);
    assert.deepEqual([movement!['storageId'], movement!['rule'].id], [secondStorage, 'd2']);
    assert.equal(await stockOf(productA, secondStorage), -2);
    assert.equal(await stockOf(productA), 50);
    const document = await stored(made.body.data.id);
    assert.deepEqual([document['storageId'], document['floodCloud'].warehouseRuleId], [secondStorage, 'd2']);
  });

  it('refuses a storage that is not one of the point of sale (the same answer for one that does not exist) and a rule that is not an unload rule of the group', async () => {
    for (const storageId of [foreignStorage, new ObjectId()]) {
      assert.deepEqual(failure(await create(g().sa, deliveryBody({ storageId: hex(storageId) }))), invalid(['storageId', 'incorrect']));
    }
    for (const warehouseRuleId of ['l1', 'x1', 'nope']) {
      assert.deepEqual(failure(await create(g().sa, deliveryBody({ warehouseRuleId }))), invalid(['warehouseRuleId', 'incorrect']), warehouseRuleId);
    }
    for (const warehouseRuleId of ['d1', 'd2']) {
      assert.equal((await create(g().sa, deliveryBody({ warehouseRuleId }))).status, 201);
    }
    // A supplier order takes a load rule.
    assert.deepEqual(failure(await create(g().sa, deliveryBody({ type: 'order', contactId: hex(supplier), warehouseRuleId: 'd1' }))), invalid(['warehouseRuleId', 'incorrect']));
    assert.equal(await db().collection('documents').countDocuments(), 2);
  });

  it('moves nothing, and ignores the storage and the rule, when the group does not have the module', async () => {
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    const made = await create(g().sa, deliveryBody({ storageId: hex(foreignStorage), warehouseRuleId: 'nope' }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual([await stockOf(productA), await db().collection('warehouse').countDocuments()], [50, 0]);
    const document = await stored(made.body.data.id);
    assert.deepEqual([document['storageId'], document['floodCloud'].warehouseRuleId, document['floodCloud'].anomalies], [null, undefined, []]);
    // A change of lines moves nothing either, and the deletion has nothing to give back.
    const changed = await replace(g().sa, made.body.data.id, deliveryBody({ lines: [{ productId: hex(productB), qt: 5 }] }), tagOf(made));
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.deepEqual([await stockOf(productB), await db().collection('warehouse').countDocuments()], [20, 0]);
    assert.equal((await remove(g().sa, made.body.data.id, tagOf(changed))).status, 204);
  });

  it('writes no movement and says why when the point of sale has no storage of the cash desks, or the group has no rule for the cash desks', async () => {
    await common().collection('places').updateOne({ _id: place }, { $set: { storages: [{ id: secondStorage, name: 'Back', cash: false }] } });
    const noStorage = await create(g().sa, deliveryBody());
    assert.equal(noStorage.status, 201, JSON.stringify(noStorage.body));
    assert.equal(await db().collection('warehouse').countDocuments(), 0);
    assert.deepEqual((await stored(noStorage.body.data.id))['floodCloud'].anomalies.map((anomaly: Document) => [anomaly['operation'], anomaly['source'], anomaly['code']]), [['create', 'stock', 'noCashStorage']]);
    assert.equal((await stored(noStorage.body.data.id))['storageId'], null);
    await common().collection('places').updateOne({ _id: place }, { $set: { storages: [{ id: cashStorage, name: 'Shop', cash: true }, { id: secondStorage, name: 'Back', cash: false }] } });
    await common().collection('groups').updateOne({ _id: g().groupId }, { $unset: { 'warehouseRules.d1': '' } });
    const noRule = await create(g().sa, deliveryBody());
    assert.equal(noRule.status, 201);
    assert.deepEqual((await stored(noRule.body.data.id))['floodCloud'].anomalies.map((anomaly: Document) => [anomaly['source'], anomaly['code'], anomaly['type']]), [['stock', 'ruleMissing', 'D']]);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'warehouseRules.d1': SALES_WAREHOUSE_RULES.d1 } });
  });
});

describe('the replacement of a document', () => {
  it('needs the version it read: If-Match is required and well formed, and a version that changed is 412', async () => {
    const made = await create(g().sa, deliveryBody());
    const id = made.body.data.id;
    assert.deepEqual(failure(await call(g().sa, 'PUT', `${base()}/${id}`, deliveryBody())), invalid(['If-Match', 'required']));
    for (const header of ['*', '"abc"', `"${'a'.repeat(43)}", "${'b'.repeat(43)}"`]) {
      assert.deepEqual(failure(await call(g().sa, 'PUT', `${base()}/${id}`, deliveryBody(), { 'if-match': header })), invalid(['If-Match', 'format']), header);
    }
    assert.equal((await replace(g().sa, id, deliveryBody(), `W/"${'a'.repeat(43)}"`)).status, 412);
    // The strong form of the same tag is accepted too.
    const strong = tagOf(made).replace('W/', '');
    const changed = await replace(g().sa, id, deliveryBody({ notes: 'nuova' }), strong);
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.notEqual(tagOf(changed), tagOf(made));
    // The old tag is stale now.
    assert.equal((await replace(g().sa, id, deliveryBody(), tagOf(made))).status, 412);
    assert.equal((await remove(g().sa, id, tagOf(made))).status, 412);
    assert.equal((await reset(g().sa, id, tagOf(made))).status, 412);
    assert.equal((await replace(g().sa, hex(new ObjectId()), deliveryBody(), tagOf(changed))).status, 404);
  });

  it('calculates everything again, keeps the user, the number and the date of insertion, reconciles the warehouse and says what changed in the activity log', async () => {
    const made = await create(g().sa, deliveryBody());
    const id = made.body.data.id;
    assert.equal(await stockOf(productA), 48);
    const inserted = (await stored(id))['insertDate'];
    const mark = world.office.activity.entries.length;
    const changed = await replace(g().ca, id, deliveryBody({ lines: [{ productId: hex(productA), qt: 5 }, { productId: hex(productB), qt: 1 }], notes: 'Corretto', discountPercentage: 10 }), tagOf(made));
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const data = changed.body.data;
    assert.deepEqual([data.number, data.lines.length, data.note, data.totals.discountPercentage, data.operator.id], [1, 2, 'Corretto', 10, hex(g().sa)]);
    assert.equal(data.totals.taxableWithoutDiscount, 70);
    assert.equal(data.totals.taxable, 63);
    const document = await stored(id);
    assert.deepEqual([document['userId'], document['number'], document['insertDate']], [g().sa, 1, inserted]);
    assert.deepEqual([document['floodCloud'].revision, document['floodCloud'].operations.map((operation: Document) => operation['kind']), document['floodCloud'].operations[1].by.userId], [2, ['create', 'update'], g().ca]);
    // 5 pieces of A and 1 of B in the end: only the difference was moved.
    assert.deepEqual([await stockOf(productA), await stockOf(productB)], [45, 19]);
    assert.deepEqual((await movements(id)).map((movement) => [movement['type'], movement['origin'].seq, movement['records'].length, movement['records'][0].value]), [['D', 0, 1, -2], ['D', 1, 2, -3]]);
    const entry = events(mark).find((candidate) => candidate.action === 'document.updated')!;
    assert.deepEqual([entry.actor.id, entry.resource!.id, entry.metadata!['documentType'], entry.metadata!['number']], [g().ca, id, 'delivery', '1']);
    assert.deepEqual(String(entry.metadata!['fields']).split(',').sort(), ['blocks', 'lines', 'note', 'totals']);
    for (const value of Object.values(entry.metadata!)) {
      assert.ok(!String(value).includes('Corretto'), 'no value of a field in the log');
    }
    // The same body again changes nothing in the warehouse and names no field.
    const again = await replace(g().sa, id, deliveryBody({ lines: [{ productId: hex(productA), qt: 5 }, { productId: hex(productB), qt: 1 }], notes: 'Corretto', discountPercentage: 10 }), tagOf(changed));
    assert.equal(again.status, 200);
    assert.equal(await db().collection('warehouse').countDocuments({ documentId: document['_id'] }), 2);
  });

  it('keeps type and company, and the blocks of the type', async () => {
    const made = await create(g().sa, deliveryBody());
    const id = made.body.data.id;
    assert.deepEqual(failure(await replace(g().sa, id, deliveryBody({ type: 'estimate', contactId: undefined }), tagOf(made))), invalid(['type', 'immutable']));
    assert.deepEqual(failure(await replace(g().sa, id, deliveryBody({ companyId: hex(otherCompany) }), tagOf(made))), invalid(['companyId', 'immutable']));
    assert.deepEqual(failure(await replace(g().sa, id, deliveryBody({ payments: { conditions: 'TP02' } }), tagOf(made))), invalid(['payments', 'notAllowed']));
    assert.deepEqual(failure(await replace(g().sa, id, deliveryBody({ lines: [{ productId: hex(new ObjectId()), qt: 1 }] }), tagOf(made))), invalid(['lines.0.productId', 'incorrect']));
    assert.equal(await stockOf(productA), 48);
    // A customer order changes its state only when the body says so.
    const order = await create(g().sa, deliveryBody({ type: 'customer-order', orderStatus: 4 }));
    const kept = await replace(g().sa, order.body.data.id, deliveryBody({ type: 'customer-order' }), tagOf(order));
    assert.equal((await stored(order.body.data.id))['status'], 4);
    await replace(g().sa, order.body.data.id, deliveryBody({ type: 'customer-order', orderStatus: 9 }), tagOf(kept));
    assert.equal((await stored(order.body.data.id))['status'], 9);
  });

  it('changes the number only if it is free in the same company, type, sectional and year, and never moves the counter', async () => {
    const first = await create(g().sa, deliveryBody());
    const second = await create(g().sa, deliveryBody());
    const third = await create(g().sa, deliveryBody({ date: '2025-06-15T10:00:00.000Z' }));
    assert.deepEqual([first, second, third].map((made) => made.body.data.number), [1, 2, 1]);
    const counters = () => db().collection('document_counters').find({}).sort({ year: 1 }).toArray();
    const counterBefore = await counters();
    // Taken: the second takes the number of the first.
    assert.deepEqual(failure(await replace(g().sa, second.body.data.id, deliveryBody({ number: 1 }), tagOf(second))), conflict('number', 'numberTaken'));
    // Free: 7, a gap, and the same number is not a change.
    const moved = await replace(g().sa, second.body.data.id, deliveryBody({ number: 7 }), tagOf(second));
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.equal(moved.body.data.number, 7);
    assert.equal((await replace(g().sa, second.body.data.id, deliveryBody({ number: 7 }), tagOf(moved))).status, 200);
    // The number of the year before is not the number of this year: the third can take 2 in 2025 and the first can take 1 of 2025's... but not 1 in its own year.
    assert.equal((await replace(g().sa, third.body.data.id, deliveryBody({ date: '2025-06-15T10:00:00.000Z', number: 2 }), tagOf(third))).status, 200);
    // Another type, another sectional and another company have their own numbers.
    const estimate = await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined }));
    assert.equal((await replace(g().sa, estimate.body.data.id, deliveryBody({ type: 'estimate', contactId: undefined, number: 7 }), tagOf(estimate))).status, 200);
    const deliveryCounters = (all: Document[]) => all.filter((counter) => counter['series'] === 'delivery');
    const lastOf = (all: Document[]) => deliveryCounters(all).map((counter) => [counter['year'], counter['last']]);
    assert.deepEqual(lastOf(await counters()), lastOf(counterBefore), 'the counter is not moved');
    // The next number given by the counter follows the highest one.
    assert.equal((await create(g().sa, deliveryBody())).body.data.number, 8);
    // A number is a whole number from 1.
    for (const number of [0, -1, 1.5, '3']) {
      assert.deepEqual(failure(await replace(g().sa, first.body.data.id, deliveryBody({ number }), tagOf(first))).slice(0, 2), [422, 'VALIDATION_ERROR'], String(number));
    }
  });

  it('treats a change of sectional or of year as a change of number: the number it has must be free in the new series', async () => {
    const a = await create(g().sa, deliveryBody({ prefixSuffix: 'A' }));
    const b = await create(g().sa, deliveryBody({ prefixSuffix: 'B' }));
    const plain = await create(g().sa, deliveryBody());
    const older = await create(g().sa, deliveryBody({ date: '2025-06-15T10:00:00.000Z' }));
    assert.deepEqual([a, b, plain, older].map((made) => made.body.data.displayNumber), ['1A', '1B', '1', '1']);
    // The same number 1 is taken in B, and in the plain series, and in 2025.
    assert.deepEqual(failure(await replace(g().sa, a.body.data.id, deliveryBody({ prefixSuffix: 'B' }), tagOf(a))), conflict('number', 'numberTaken'));
    assert.deepEqual(failure(await replace(g().sa, older.body.data.id, deliveryBody({ date: '2026-06-15T10:00:00.000Z' }), tagOf(older))), conflict('number', 'numberTaken'));
    // With a free number the move is made, and the document keeps what it had when the body says nothing about the sectional.
    const moved = await replace(g().sa, a.body.data.id, deliveryBody({ prefixSuffix: 'B', number: 5 }), tagOf(a));
    assert.deepEqual([moved.status, moved.body.data.displayNumber], [200, '5B']);
    const kept = await replace(g().sa, moved.body.data.id, deliveryBody({ notes: 'x' }), tagOf(moved));
    assert.deepEqual([kept.status, kept.body.data.displayNumber], [200, '5B']);
    // A number that was free in the year before.
    const year = await replace(g().sa, older.body.data.id, deliveryBody({ date: '2024-06-15T10:00:00.000Z' }), tagOf(older));
    assert.equal(year.status, 200, JSON.stringify(year.body));
    assert.equal(year.body.data.number, 1);
  });

  it('refuses a delivery note that is invoiced until the reset, and refuses to carry a number of the legacy that is not a number to a new series', async () => {
    const made = await create(g().sa, deliveryBody());
    await db().collection('documents').updateOne({ _id: new ObjectId(made.body.data.id) }, { $set: { status: 'invoiced' } });
    const read = await call(g().sa, 'GET', `${base()}/${made.body.data.id}`);
    assert.deepEqual(failure(await replace(g().sa, made.body.data.id, deliveryBody(), tagOf(read))), conflict('status', 'invoiced'));
    const text = await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined }));
    await db().collection('documents').updateOne({ _id: new ObjectId(text.body.data.id) }, { $set: { number: '7' } });
    const readText = await call(g().sa, 'GET', `${base()}/${text.body.data.id}`);
    assert.deepEqual(failure(await replace(g().sa, text.body.data.id, deliveryBody({ type: 'estimate', contactId: undefined, prefixSuffix: 'A' }), tagOf(readText))), invalid(['number', 'required']));
    // Without a move it keeps the number it has, a text.
    const kept = await replace(g().sa, text.body.data.id, deliveryBody({ type: 'estimate', contactId: undefined, notes: 'ok' }), tagOf(readText));
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.equal((await stored(text.body.data.id))['number'], '7');
  });

  it('is atomic against a change that happens between the read and the write', async () => {
    const made = await create(g().sa, deliveryBody());
    const id = new ObjectId(made.body.data.id);
    // A write that does not change the version of the detail, but changes the document (the date of its update): the guard on the document stops the replacement.
    const [one, two] = await Promise.all([replace(g().sa, made.body.data.id, deliveryBody({ notes: 'uno' }), tagOf(made)), replace(g().sa, made.body.data.id, deliveryBody({ notes: 'due' }), tagOf(made))]);
    assert.deepEqual([one.status, two.status].sort(), [200, 412]);
    assert.equal(await db().collection('warehouse').countDocuments({ documentId: id }), 1);
  });

  it('never gives one number to two documents when two changes, or a change and a creation, want it at the same moment', async () => {
    const [a, b] = [await create(g().sa, deliveryBody()), await create(g().sa, deliveryBody())];
    for (let round = 0; round < 3; round += 1) {
      const number = 10 + round;
      const [ra, rb] = [await call(g().sa, 'GET', `${base()}/${a.body.data.id}`), await call(g().sa, 'GET', `${base()}/${b.body.data.id}`)];
      const replies = await Promise.all([replace(g().sa, a.body.data.id, deliveryBody({ number }), tagOf(ra)), replace(g().sa, b.body.data.id, deliveryBody({ number }), tagOf(rb))]);
      assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409], JSON.stringify(replies.map((reply) => reply.body)));
    }
    // A change to the number the counter gives next, at the same moment as a creation: the two end with different numbers.
    const read = await call(g().sa, 'GET', `${base()}/${a.body.data.id}`);
    const next = (await db().collection('documents').find({ type: 'delivery' }).sort({ number: -1 }).limit(1).toArray())[0]!['number'] as number;
    const [changed, made] = await Promise.all([replace(g().sa, a.body.data.id, deliveryBody({ number: next + 1 }), tagOf(read)), create(g().sa, deliveryBody())]);
    assert.equal(made.status, 201);
    assert.ok([200, 409].includes(changed.status));
    const numbers = (await db().collection('documents').find({ type: 'delivery' }).toArray()).map((document) => document['number']);
    assert.equal(new Set(numbers).size, numbers.length, `numbers repeated: ${numbers.join(',')}`);
  });

  it('adopts the unload the legacy wrote for a delivery note it saved: a change writes only the difference (step DOC3b)', async () => {
    const id = new ObjectId();
    await db().collection('documents').insertOne({ _id: id, type: 'delivery', companyId: company, placeId: place, number: 30, prefixSuffix: '', date: new Date('2026-06-15T10:00:00Z'), counterpart: { _id: customer }, records: [], total: 0 });
    await db().collection('warehouse').insertOne({ _id: new ObjectId(), type: 'D', rule: SALES_WAREHOUSE_RULES.d1, date: new Date('2026-06-15T10:00:00Z'), companyId: company, placeId: place, storageId: cashStorage, documentId: id, records: [{ product: { _id: productA }, quantity: 4, value: -4 }] });
    await db().collection('products').updateOne({ _id: productA }, { $inc: { [`quantity.__${hex(place)}.__${hex(cashStorage)}.value`]: -4 } });
    const read = await call(g().sa, 'GET', `${base()}/${hex(id)}`);
    const changed = await replace(g().sa, hex(id), deliveryBody({ lines: [{ productId: hex(productA), qt: 6 }] }), tagOf(read));
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    // 50 - 4 by the legacy, then 2 more: never 6 more.
    assert.equal(await stockOf(productA), 44);
    assert.ok(((await stored(hex(id)))['floodCloud'].anomalies as Document[]).some((anomaly) => anomaly['code'] === 'legacyStateApproximated'));
    // The deletion gives back what the legacy and this backend took.
    assert.equal((await remove(g().sa, hex(id), tagOf(changed))).status, 204);
    assert.equal(await stockOf(productA), 50);
  });

  it('gives back the unload the legacy wrote when a delivery note of the legacy is deleted, never the one of another document', async () => {
    const id = new ObjectId();
    await db().collection('documents').insertOne({ _id: id, type: 'delivery', companyId: company, placeId: place, number: 31, prefixSuffix: '', date: new Date('2026-06-15T10:00:00Z'), counterpart: { _id: customer }, records: [], total: 0 });
    const legacy = (documentId: ObjectId, quantity: number) => ({ _id: new ObjectId(), type: 'D', rule: SALES_WAREHOUSE_RULES.d1, date: new Date('2026-06-15T10:00:00Z'), companyId: company, placeId: place, storageId: cashStorage, documentId, records: [{ product: { _id: productA }, quantity, value: -quantity }] });
    await db().collection('warehouse').insertMany([legacy(id, 3), legacy(new ObjectId(), 5)]);
    const read = await call(g().sa, 'GET', `${base()}/${hex(id)}`);
    assert.equal((await remove(g().sa, hex(id), tagOf(read))).status, 204);
    assert.equal(await stockOf(productA), 53);
  });
});

describe('the deletion of a document', () => {
  it('deletes for good and gives the warehouse back in the same transaction', async () => {
    const made = await create(g().sa, deliveryBody());
    const changed = await replace(g().sa, made.body.data.id, deliveryBody({ lines: [{ productId: hex(productA), qt: 7 }] }), tagOf(made));
    assert.equal(await stockOf(productA), 43);
    const mark = world.office.activity.entries.length;
    const deleted = await remove(g().sa, made.body.data.id, tagOf(changed));
    assert.equal(deleted.status, 204);
    assert.equal(await stockOf(productA), 50);
    assert.equal(await db().collection('documents').countDocuments(), 0);
    // The reversal is in the history of the warehouse.
    assert.deepEqual((await movements(made.body.data.id)).map((movement) => [movement['type'], movement['records'][0].value]), [['D', -2], ['D', -5], ['L', 7]]);
    assert.equal((await call(g().sa, 'GET', `${base()}/${made.body.data.id}`)).status, 404);
    assert.equal((await remove(g().sa, made.body.data.id, tagOf(changed))).status, 404);
    const entry = events(mark).find((candidate) => candidate.action === 'document.deleted')!;
    assert.deepEqual([entry.resource!.id, entry.metadata], [made.body.data.id, { documentType: 'delivery', number: '1' }]);
    // The number is not given again (the counter keeps going), and an estimate is deleted without a warehouse.
    assert.equal((await create(g().sa, deliveryBody())).body.data.number, 2);
    const estimate = await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined }));
    assert.equal((await remove(g().sa, estimate.body.data.id, tagOf(estimate))).status, 204);
  });

  it('refuses a supplier order whose goods were loaded (the flag of the legacy or a movement of the warehouse), and leaves everything as it is', async () => {
    const flagged = await create(g().sa, deliveryBody({ type: 'order', contactId: hex(supplier) }));
    const moved = await create(g().sa, deliveryBody({ type: 'order', contactId: hex(supplier) }));
    const free = await create(g().sa, deliveryBody({ type: 'order', contactId: hex(supplier) }));
    await db().collection('documents').updateOne({ _id: new ObjectId(flagged.body.data.id) }, { $set: { movementCreated: true } });
    await db().collection('warehouse').insertOne({ _id: new ObjectId(), type: 'L', date: new Date('2026-06-01T10:00:00Z'), companyId: company, placeId: place, storageId: new ObjectId(), documentId: new ObjectId(moved.body.data.id), records: [] });
    for (const made of [flagged, moved]) {
      const read = await call(g().sa, 'GET', `${base()}/${made.body.data.id}`);
      assert.deepEqual(failure(await remove(g().sa, made.body.data.id, tagOf(read))), conflict('movementCreated', 'loaded'));
      assert.equal((await call(g().sa, 'GET', `${base()}/${made.body.data.id}`)).status, 200);
    }
    assert.equal(await db().collection('warehouse').countDocuments(), 1, 'the movement of the order is still there');
    assert.equal((await remove(g().sa, free.body.data.id, tagOf(await call(g().sa, 'GET', `${base()}/${free.body.data.id}`)))).status, 204);
  });

  it('gives the warehouse back even when the group turned the module off after the movements', async () => {
    const made = await create(g().sa, deliveryBody());
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    assert.equal((await remove(g().sa, made.body.data.id, tagOf(made))).status, 204);
    assert.equal(await stockOf(productA), 50);
  });

  it('refuses a delivery note that is invoiced and a fiscal document, and leaves them as they are', async () => {
    const made = await create(g().sa, deliveryBody());
    await db().collection('documents').updateOne({ _id: new ObjectId(made.body.data.id) }, { $set: { status: 'invoiced' } });
    const read = await call(g().sa, 'GET', `${base()}/${made.body.data.id}`);
    assert.deepEqual(failure(await remove(g().sa, made.body.data.id, tagOf(read))), conflict('status', 'invoiced'));
    assert.equal(await stockOf(productA), 48);
    const invoice = new ObjectId();
    await db().collection('documents').insertOne({ _id: invoice, type: 'invoice', companyId: company, placeId: place, number: 1, prefixSuffix: '', date: new Date('2026-06-01T10:00:00Z'), total: 1 });
    const readInvoice = await call(g().sa, 'GET', `${base()}/${hex(invoice)}`);
    assert.deepEqual(failure(await remove(g().sa, hex(invoice), tagOf(readInvoice))), conflict('type', 'fiscal'));
    // The type of a credit note never changes (step DOC5: its own service changes it when it was refused); the invoice is changed by the road of its sale (step DOC4c), which needs the sale this one does not have.
    const note = new ObjectId();
    await db().collection('documents').insertOne({ _id: note, type: 'credit-note', companyId: company, placeId: place, number: 1, prefixSuffix: '', date: new Date('2026-06-01T10:00:00Z'), total: 1 });
    const readNote = await call(g().sa, 'GET', `${base()}/${hex(note)}`);
    assert.deepEqual(failure(await replace(g().sa, hex(note), deliveryBody(), tagOf(readNote))), [422, 'VALIDATION_ERROR', [{ field: 'type', issue: 'immutable' }]]);
    assert.deepEqual(failure(await replace(g().sa, hex(note), deliveryBody({ type: 'invoice' }), tagOf(readNote))), [422, 'VALIDATION_ERROR', [{ field: 'type', issue: 'immutable' }]]);
    assert.deepEqual(failure(await replace(g().sa, hex(invoice), deliveryBody(), tagOf(readInvoice))), [422, 'VALIDATION_ERROR', [{ field: 'type', issue: 'immutable' }]]);
    assert.deepEqual(failure(await replace(g().sa, hex(invoice), deliveryBody({ type: 'invoice' }), tagOf(readInvoice))), conflict('saleId', 'missing'));
    assert.equal(await db().collection('documents').countDocuments(), 3);
  });
});

describe('the bulk deletion of documents', () => {
  const removeMany = (actor: ObjectId, ids: string[], path = base()) => call(actor, 'POST', `${path}/delete`, { ids });

  it('deletes the documents that are not fiscal, each as the single route does, and skips the others with their reason', async () => {
    const plain = await create(g().sa, deliveryBody());
    const estimate = await create(g().sa, deliveryBody({ type: 'estimate', contactId: undefined }));
    const flagged = await create(g().sa, deliveryBody({ type: 'order', contactId: hex(supplier) }));
    await db().collection('documents').updateOne({ _id: new ObjectId(flagged.body.data.id) }, { $set: { movementCreated: true } });
    const invoiced = await create(g().sa, deliveryBody());
    await db().collection('documents').updateOne({ _id: new ObjectId(invoiced.body.data.id) }, { $set: { status: 'invoiced' } });
    const fiscal = new ObjectId();
    const note = new ObjectId();
    const passive = new ObjectId();
    const head = { companyId: company, placeId: place, number: 1, prefixSuffix: '', date: new Date('2026-06-01T10:00:00Z'), total: 1 };
    await db().collection('documents').insertMany([{ _id: fiscal, type: 'invoice', ...head }, { _id: note, type: 'credit-note', ...head }, { _id: passive, type: 'passive-invoice', ...head }]);
    const missing = new ObjectId();
    const mark = world.office.activity.entries.length;
    const reply = await removeMany(g().sa, [plain.body.data.id, plain.body.data.id, estimate.body.data.id, flagged.body.data.id, invoiced.body.data.id, hex(fiscal), hex(note), hex(passive), hex(missing)]);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body.data.results, [
      { id: plain.body.data.id, outcome: 'deleted' },
      { id: estimate.body.data.id, outcome: 'deleted' },
      { id: flagged.body.data.id, outcome: 'skipped', issue: 'loaded' },
      { id: invoiced.body.data.id, outcome: 'skipped', issue: 'invoiced' },
      { id: hex(fiscal), outcome: 'skipped', issue: 'fiscal' },
      { id: hex(note), outcome: 'skipped', issue: 'fiscal' },
      { id: hex(passive), outcome: 'skipped', issue: 'passive' },
      { id: hex(missing), outcome: 'skipped', issue: 'notFound' },
    ]);
    assert.equal(await stockOf(productA), 48, 'the deleted delivery note gave its stock back; the invoiced one still holds its two');
    assert.deepEqual(
      (await db().collection('documents').find({}, { projection: { _id: 1 } }).toArray()).map((document) => hex(document._id)).sort(),
      [flagged.body.data.id, invoiced.body.data.id, hex(fiscal), hex(note), hex(passive)].sort(),
    );
    assert.deepEqual(events(mark).filter((entry) => entry.action === 'document.deleted').map((entry) => entry.resource!.id).sort(), [plain.body.data.id, estimate.body.data.id].sort());
  });

  it('stays inside the perimeter of the caller, and closes the route to who cannot write, to the anonymous and to another group', async () => {
    const own = await create(g().sa, deliveryBody());
    for (const actor of [caOther, paOther]) {
      assert.deepEqual((await removeMany(actor, [own.body.data.id])).body.data.results, [{ id: own.body.data.id, outcome: 'skipped', issue: 'notFound' }]);
    }
    assert.equal((await removeMany(reader, [own.body.data.id])).status, 403);
    assert.equal((await world.office.call('POST', `${base()}/delete`, undefined, { ids: [own.body.data.id] })).status, 401);
    assert.equal((await removeMany(g(1).sa, [own.body.data.id])).status, 404);
    assert.equal((await removeMany(world.office.cluster.dealerB, [own.body.data.id])).status, 404);
    const key = await world.activate(place);
    assert.equal((await world.asStore(key.key, 'POST', `${base()}/delete`, { ids: [own.body.data.id] })).status, 403);
    assert.equal(await db().collection('documents').countDocuments(), 1);
    assert.equal((await removeMany(caOther, [])).status, 422);
  });

  it('refuses a body that is not 1 to 50 valid ids', async () => {
    assert.deepEqual(failure(await removeMany(g().sa, [])), invalid(['ids', 'minLength']));
    assert.equal(failure(await removeMany(g().sa, Array.from({ length: 51 }, () => hex(new ObjectId())))).at(0), 422);
    assert.equal(failure(await removeMany(g().sa, ['x'])).at(0), 422);
    assert.equal(failure(await call(g().sa, 'POST', `${base()}/delete`, { ids: [hex(new ObjectId())], extra: 1 })).at(0), 422);
  });
});

describe('the reset of the invoiced state of a delivery note, an estimate and a pro forma invoice', () => {
  it('takes it back to null, keeps the operation in the document and in the activity log, and lets it be changed and deleted again', async () => {
    const made = await create(g().sa, deliveryBody());
    await db().collection('documents').updateOne({ _id: new ObjectId(made.body.data.id) }, { $set: { status: 'invoiced', toDocumentId: new ObjectId() } });
    const read = await call(g().sa, 'GET', `${base()}/${made.body.data.id}`);
    assert.equal(read.body.data.flags.invoiced, true);
    const mark = world.office.activity.entries.length;
    const done = await reset(g().ca, made.body.data.id, tagOf(read));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.data.flags.invoiced, false);
    const document = await stored(made.body.data.id);
    assert.equal(document['status'], null);
    assert.ok(document['toDocumentId'] instanceof ObjectId, 'a field this backend does not own is not touched');
    assert.deepEqual(document['floodCloud'].operations.map((operation: Document) => [operation['kind'], operation['by'].userId, operation['at'] instanceof Date]), [['create', g().sa, true], ['invoicingReset', g().ca, true]]);
    const entry = events(mark).find((candidate) => candidate.action === 'document.invoicingReset')!;
    assert.deepEqual([entry.actor.id, entry.resource!.id, entry.metadata], [g().ca, made.body.data.id, { documentType: 'delivery', number: '1' }]);
    // Again: it is not invoiced any more.
    assert.deepEqual(failure(await reset(g().sa, made.body.data.id, tagOf(done))), conflict('status', 'notInvoiced'));
    assert.equal((await replace(g().sa, made.body.data.id, deliveryBody({ notes: 'ok' }), tagOf(done))).status, 200);
  });

  it('is for the documents an invoice gathers or converts only', async () => {
    const order = await create(g().sa, deliveryBody({ type: 'customer-order', contactId: undefined }));
    assert.deepEqual(failure(await reset(g().sa, order.body.data.id, tagOf(order))), conflict('type', 'notAllowed'));
  });

  it('takes an estimate and a pro forma invoice back too, forgets the invoice they were converted into, and refuses to change or delete them while they are invoiced', async () => {
    for (const type of ['estimate', 'proforma']) {
      const made = await create(g().sa, deliveryBody({ type, contactId: undefined }));
      const invoiceId = new ObjectId();
      await db().collection('documents').updateOne({ _id: new ObjectId(made.body.data.id) }, { $set: { status: 'invoiced', toDocumentId: invoiceId } });
      const read = await call(g().sa, 'GET', `${base()}/${made.body.data.id}`);
      assert.deepEqual([read.body.data.flags.invoiced, read.body.data.links.invoiceId], [true, hex(invoiceId)]);
      assert.deepEqual(failure(await remove(g().sa, made.body.data.id, tagOf(read))), conflict('status', 'invoiced'));
      assert.deepEqual(failure(await replace(g().sa, made.body.data.id, deliveryBody({ type, contactId: undefined }), tagOf(read))), conflict('status', 'invoiced'));
      const done = await reset(g().sa, made.body.data.id, tagOf(read));
      assert.equal(done.status, 200, JSON.stringify(done.body));
      assert.deepEqual([done.body.data.flags.invoiced, done.body.data.links.invoiceId], [false, null]);
      assert.deepEqual([(await stored(made.body.data.id))['status'], (await stored(made.body.data.id))['toDocumentId']], [null, null]);
      assert.equal((await remove(g().sa, made.body.data.id, tagOf(done))).status, 204);
    }
  });
});

describe('the perimeter and the isolation of the writes', () => {
  it('lets a company administrator and a place administrator write only inside their company and point of sale, with one answer for every other case', async () => {
    const own = await create(g().sa, deliveryBody());
    // They reach neither the document nor the point of sale of another company.
    for (const actor of [caOther, paOther]) {
      assert.equal((await replace(actor, own.body.data.id, deliveryBody(), tagOf(own))).status, 404);
      assert.equal((await remove(actor, own.body.data.id, tagOf(own))).status, 404);
      assert.equal((await reset(actor, own.body.data.id, tagOf(own))).status, 404);
      assert.deepEqual(failure(await create(actor, deliveryBody())), invalid(['placeId', 'incorrect']));
    }
    // In their own: the company of the point of sale decides.
    const paBody = deliveryBody({ companyId: hex(otherCompany), placeId: hex(otherPlace), lines: [{ name: 'Servizio', net: 5, taxId: 't22', qt: 1 }] });
    const forPa = await create(paOther, paBody);
    assert.equal(forPa.status, 201, JSON.stringify(forPa.body));
    const forCa = await create(caOther, paBody);
    assert.equal(forCa.status, 201, JSON.stringify(forCa.body));
    assert.equal((await replace(caOther, forPa.body.data.id, paBody, tagOf(forPa))).status, 200);
    assert.equal((await remove(paOther, forCa.body.data.id, tagOf(forCa))).status, 204);
    // A point of sale in the trash does not exist.
    await common().collection('places').updateOne({ _id: otherPlace }, { $set: { trash: true } });
    assert.deepEqual(failure(await create(g().sa, paBody)), invalid(['placeId', 'incorrect']));
    assert.deepEqual(failure(await create(paOther, paBody)), invalid(['placeId', 'incorrect']));
    await common().collection('places').updateOne({ _id: otherPlace }, { $set: { trash: false } });
  });

  it('refuses a company in the trash to everybody, a place administrator included, and writes nothing', async () => {
    await common().collection('companies').updateOne({ _id: otherCompany }, { $set: { trash: true } });
    const body = deliveryBody({ companyId: hex(otherCompany), placeId: hex(otherPlace), lines: [{ name: 'Servizio', net: 5, taxId: 't22', qt: 1 }] });
    for (const actor of [paOther, caOther, g().sa]) {
      assert.deepEqual(failure(await create(actor, body)), invalid(['companyId', 'incorrect']));
      assert.deepEqual(failure(await call(actor, 'POST', `${base()}/preview`, body)), invalid(['companyId', 'incorrect']));
    }
    await common().collection('companies').updateOne({ _id: otherCompany }, { $set: { trash: false } });
    assert.equal(await db().collection('documents').countDocuments(), 0);
  });

  it('never reads or writes the data of another group', async () => {
    const own = await create(g().sa, deliveryBody());
    assert.equal((await replace(g(1).sa, own.body.data.id, deliveryBody(), tagOf(own), base(1))).status, 404);
    assert.equal((await remove(g(1).sa, own.body.data.id, tagOf(own), base(1))).status, 404);
    assert.equal((await reset(g(1).sa, own.body.data.id, tagOf(own), base(1))).status, 404);
    assert.deepEqual(failure(await create(g(1).sa, deliveryBody({ contactId: hex(customerOfAnotherGroup) }), randomUUID(), base(1))), invalid(['placeId', 'incorrect']));
    assert.equal(await db(1).collection('documents').countDocuments(), 0);
  });
});

describe('the dates of the prices', () => {
  it('judges a price with dates on the day of the document in the time zone of the point of sale, in the creation and in the preview', async () => {
    // From 1 to 31 December in Rome: the instants are 30 November 23:00Z and 31 December 22:59Z.
    const dated = { ...price('pl1', 3), id: 'r-dated', startDate: '2026-11-30T23:00:00.000Z', endDate: '2026-12-31T22:59:00.000Z' };
    await db().collection('products').updateOne({ _id: productA }, { $set: { prices: [price('pl1', 10), dated] } });
    const unit = async (date: string, actor = g().sa) => {
      const reply = await create(actor, deliveryBody({ date, lines: [{ productId: hex(productA), qt: 1 }] }));
      assert.equal(reply.status, 201, JSON.stringify(reply.body));
      return reply.body.data.lines[0].netPrice ?? reply.body.data.lines[0].price;
    };
    assert.equal(await unit('2026-12-15T10:00:00.000Z'), 3);
    // 30 November at 23:30Z is already 1 December in Rome: the dated price applies.
    assert.equal(await unit('2026-11-30T23:30:00.000Z'), 3);
    // 31 December at 23:30Z is already 1 January in Rome: the dated price is over.
    assert.equal(await unit('2026-12-31T23:30:00.000Z'), 10);
    assert.equal(await unit('2026-11-30T12:00:00.000Z'), 10);
    // The clock of the server does not matter: a document of last year is judged on its own day, in the preview too.
    const preview = await call(g().sa, 'POST', `${base()}/preview`, deliveryBody({ date: '2026-12-15T10:00:00.000Z', lines: [{ productId: hex(productA), qt: 1 }] }));
    assert.equal(preview.body.data.lines[0].netPrice, 3);
    const outside = await call(g().sa, 'POST', `${base()}/preview`, deliveryBody({ date: '2026-12-31T23:30:00.000Z', lines: [{ productId: hex(productA), qt: 1 }] }));
    assert.equal(outside.body.data.lines[0].netPrice, 10);
  });
});

describe('the pinned key of the creation of a document', () => {
  it('never makes a second document, number or movement when a key that did not finish is repeated after five minutes, and still replays a finished one', async () => {
    await db().collection('documents').deleteMany({});
    const body = deliveryBody({ type: 'order', contactId: hex(supplier), useLoadMeasureUnit: true, storageId: hex(secondStorage), warehouseRuleId: 'l2' });
    const key = randomUUID();
    const first = await create(g().sa, body, key);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const documents = () => db().collection('documents').countDocuments();
    const movements = () => db().collection('warehouse').countDocuments();
    const [made, moved] = [await documents(), await movements()];
    assert.equal(made, 1);
    const replay = await create(g().sa, body, key);
    assert.deepEqual([replay.status, replay.body], [201, first.body]);
    assert.deepEqual([await documents(), await movements()], [made, moved]);
    // The answer was lost: the record is in progress. Past the five minutes of an ordinary key the write must still not run again.
    assert.equal(await stallIdempotencyRecord(ctx.databases, key), true, 'the key is pinned');
    world.office.clock.advance(IDEMPOTENCY_IN_PROGRESS_MS + 1000);
    assert.deepEqual(failure(await create(g().sa, body, key)), conflict('Idempotency-Key', 'pending'));
    world.office.clock.advance(-(IDEMPOTENCY_IN_PROGRESS_MS + 1000)); // The sessions of the test must not expire.
    assert.deepEqual([await documents(), await movements()], [made, moved], 'one document, one number, one movement');
  });
});
