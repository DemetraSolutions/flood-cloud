import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { legacyCompany } from '../helpers/contacts.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { SALES_WAREHOUSE_RULES } from '../helpers/store-sales.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The invoice made from an estimate, a pro forma invoice, delivery notes or sales (step DOC4b) over a real MongoDB: the conversion in one transaction, the saved prices, the marks of the sources, the races, the perimeter and the preview. */
let ctx: TestDatabases;
let world: StoreWorld;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const common = () => ctx.databases.common();
const queue = () => ctx.client.db(`${ctx.prefix}development_queue`).collection('documents');
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/documents`;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
type Reply = Awaited<ReturnType<typeof call>>;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const create = (actor: ObjectId, payload: unknown, key: string = randomUUID(), path = base()) => call(actor, 'POST', path, payload, { 'idempotency-key': key });
const preview = (actor: ObjectId, payload: unknown, path = base()) => call(actor, 'POST', `${path}/preview`, payload);
const tagOf = (reply: Reply): string => reply.headers.get('etag')!;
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
let productA: ObjectId;
let productB: ObjectId;
let productZero: ObjectId;
let productGeneric: ObjectId;
let buyer: ObjectId;
let publicBody: ObjectId;
let privateBuyer: ObjectId;
let supplier: ObjectId;

const price = (listId: string, net: number, taxData: Document): Document => ({ id: `r-${listId}-${String(taxData['value'])}`, listId, currency: 'EUR', price: net, taxed: Math.round(net * (1 + (taxData['value'] as number) / 100) * 100) / 100, discount: 0, taxData, fromQt: 1 });
const T22 = { id: 't22', value: 22, department: 1, description: null, natura: null };
const T10 = { id: 't10', value: 10, department: 2, description: null, natura: null };
const T4 = { id: 't4', value: 4, department: 3, description: null, natura: null };
const T0 = { id: 't0', value: 0, department: 4, description: 'Escluso art. 15', natura: 'N1' };

const stockOf = async (productId: ObjectId, storage = cashStorage): Promise<number> => {
  const quantity = (await db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return ((quantity[`__${hex(place)}`] as Document)[`__${hex(storage)}`] as Document)['value'] as number;
};
const documents = () => db().collection('documents');
const sales = () => db().collection('sales');
const stored = async (id: string): Promise<Document> => (await documents().findOne({ _id: new ObjectId(id) }))!;
const events = (mark: number) => world.office.activity.entries.slice(mark);

/** A body that is valid: an invoice of a product line and a free line, to a company customer. */
function invoiceBody(overrides: Document = {}): Document {
  return {
    type: 'invoice',
    companyId: hex(company),
    placeId: hex(place),
    date: '2026-06-15T10:00:00.000Z',
    contactId: hex(buyer),
    lines: [{ productId: hex(productA), qt: 2 }, { name: 'Trasporto', net: 5, taxId: 't22', qt: 1 }],
    // An invoice needs payments that add up to the amount due: one detail without an amount takes it all.
    payments: { conditions: 'TP02', details: [{ method: 'MP05' }] },
    ...overrides,
  };
}

async function setHub(hub: unknown): Promise<void> {
  await common().collection('companies').updateOne({ _id: company }, { $set: { 'fattura_elettronica.hub': hub } });
}

async function resetData(): Promise<void> {
  const products = db().collection('products');
  await Promise.all([documents().deleteMany({}), sales().deleteMany({}), db().collection('document_counters').deleteMany({}), db().collection('warehouse').deleteMany({}), db().collection('sales_tombstones').deleteMany({}), products.deleteMany({}), queue().deleteMany({})]);
  const unit = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, measureConversionRatio: 1, bundleProducts: [], barcode: [] };
  const stock = (value: number) => ({ [`__${hex(place)}`]: { [`__${hex(cashStorage)}`]: { value, min: 1 }, [`__${hex(secondStorage)}`]: { value: 0, min: 0 } } });
  await products.insertMany([
    { ...unit, _id: productA, code: 'A-1', name: { it: 'Birra' }, prices: [price('pl1', 10, T22)], quantity: stock(50) },
    { ...unit, _id: productB, code: 'B-1', name: { it: 'Pane' }, prices: [price('pl1', 3.33, T10)], quantity: stock(20) },
    { ...unit, _id: productZero, code: 'Z-1', name: { it: 'Libro' }, prices: [price('pl1', 7.77, T4)], quantity: stock(20) },
    { ...unit, _id: productGeneric, code: 'G-1', name: { it: 'Varie' }, generic: true, prices: [price('pl1', 10, T22)], quantity: stock(20) },
  ]);
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': true } });
  await setHub(null);
  await common().collection('companies').updateOne({ _id: company }, { $set: { 'settings.global.discountLines': false } });
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, {});
  place = g().ownPlaceId;
  company = (await common().collection('places').findOne({ _id: place }))!['companyId'] as ObjectId;
  cashStorage = new ObjectId();
  secondStorage = new ObjectId();
  await common().collection('companies').updateOne(
    { _id: company },
    {
      $set: {
        name: 'Bar Esempio S.r.l.',
        code: 'IT00743110157',
        code2: '00743110157',
        address: 'Via Roma 1',
        postcode: '20100',
        city: 'Milano',
        countryAreaCode: 'MI',
        countryCode: 'IT',
        email: 'bar@example.test',
        invoicesPS: 'suffix',
        invoicesPSValues: [{ name: 'A', cash: false }, { name: 'B', cash: false }],
        fattura_elettronica: { hub: null, regime_fiscale: 'RF01' },
        banks: [{ id: 'bank-1', name: 'Banca Esempio', iban: IBAN, abi: '05428', cab: '11101', bic: 'BLOPIT22' }],
      },
    },
  );
  await common().collection('places').updateOne({ _id: place }, { $set: { timezone: 'Europe/Rome', storages: [{ id: cashStorage, name: 'Shop', cash: true }, { id: secondStorage, name: 'Back', cash: false }] } });
  await common().collection('groups').updateOne(
    { _id: g().groupId },
    {
      $set: {
        taxes: [T22, T10, T4, T0],
        priceLists: { pl1: { id: 'pl1', name: 'Retail', status: true, default: true } },
        warehouseRules: { ...SALES_WAREHOUSE_RULES, d2: { id: 'd2', type: 'D', quantity: '-', value: '=', cashD: false, cashL: false, name: 'Unload B' }, l2: { id: 'l2', type: 'L', quantity: '+', value: '=', cashD: false, cashL: false, name: 'Load B' } },
      },
    },
  );
  otherCompany = fixtureId('company', 2);
  otherPlace = await world.seedPlace(0, 40, 2);
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  const writes = matrix({ documents: { r: true, w: true } });
  caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: otherCompany, permissions: writes })).id;
  paOther = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: otherCompany, placeId: otherPlace, placesId: [otherPlace], permissions: writes })).id;
  reader = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: true, w: false } }) })).id;
  writer = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: false, w: true } }) })).id;
  productA = new ObjectId();
  productB = new ObjectId();
  productZero = new ObjectId();
  productGeneric = new ObjectId();
  const customer = (overrides: Document) => legacyCompany({ customer: true, supplier: false, companyAddress: 'Via Verdi 2', companyPostcode: '10100', companyCity: 'Torino', companyCountryCode: 'IT', companyCountryAreaCode: 'TO', ...overrides });
  const buyerDoc = customer({ companyName: 'Acme Srl', companyCode: 'IT01879020517', fattura_elettronica: { formato_trasmissione: 'FPR12', codice_destinatario: '0000000' } });
  const publicDoc = customer({ companyName: 'Comune di Prova', companyCode: 'IT12345678903', fattura_elettronica: { formato_trasmissione: 'FPA12', codice_destinatario: 'UFABCD', split_payment: true } });
  const privateDoc = { ...legacyCompany({ customer: true, supplier: false, companyName: '', companyCode: '', name: 'Mario', surname: 'Rossi', code: 'RSSMRA80A01H501U', address: 'Via Po 3', postcode: '10100', city: 'Torino', countryCode: 'IT', countryAreaCode: 'TO', fattura_elettronica: { formato_trasmissione: 'FPR12', codice_destinatario: '0000000', split_payment: true } }) };
  const supplierDoc = legacyCompany({ customer: false, supplier: true });
  buyer = buyerDoc['_id'] as ObjectId;
  publicBody = publicDoc['_id'] as ObjectId;
  privateBuyer = privateDoc['_id'] as ObjectId;
  supplier = supplierDoc['_id'] as ObjectId;
  await db().collection('contacts').insertMany([buyerDoc, publicDoc, privateDoc, supplierDoc]);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(resetData);


const saleOf = async (id: string): Promise<Document> => (await sales().findOne({ _id: new ObjectId((await stored(id))['saleId']) }))!;
const counters = async (): Promise<unknown[]> => db().collection('document_counters').find({}).toArray();
const forgetKeys = async (): Promise<void> => {
  await common().collection('idempotencyKeys').deleteMany({});
};
const sourceLines = (): Document[] => [{ productId: hex(productA), qt: 2 }, { name: 'Trasporto', net: 5, taxId: 't22', qt: 1 }];

/** A document of the type, made by the routes (the way the backoffice makes them). */
async function made(type: 'delivery' | 'estimate' | 'proforma', overrides: Document = {}, actor: ObjectId = g().sa): Promise<string> {
  const reply = await create(actor, { type, companyId: hex(company), placeId: hex(place), date: '2026-06-10T10:00:00.000Z', contactId: hex(buyer), lines: sourceLines(), ...overrides });
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.id as string;
}

/** The body of an invoice that names a source instead of the lines. */
const fromBody = (source: Document, overrides: Document = {}): Document => {
  const body = invoiceBody({ ...source, ...overrides });
  if (overrides['lines'] === undefined && source['fromDocumentId'] === undefined) {
    delete body['lines'];
  }
  return body;
};

let counter = 0;
/** A fiscal sale of the till that left something unpaid (a receipt, or a charge), written as the legacy writes it. */
async function unpaidSale(overrides: Document = {}): Promise<ObjectId> {
  const id = new ObjectId();
  counter += 1;
  await sales().insertOne({
    _id: id,
    timestampId: `S-${String(counter)}`,
    companyId: company,
    placeId: place,
    customer: { _id: buyer },
    sType: false,
    status: '',
    fiscalState: '',
    receiptType: 'receipt',
    unpaid: 24.4,
    date: new Date('2026-11-27T10:00:00.000Z'),
    finalTotalTaxable: 20,
    finalTotalCheckout: 24.4,
    fiscalReceiptInfo: { date: new Date('2026-11-27T10:00:04.000Z'), reportNumber: 101, number: 12 },
    products: [{ _id: productA, qt: 2, price: { price: 10, taxed: 12.2, discount: 0, tax: 22, listId: 'pl1', currency: 'EUR', taxData: T22 } }],
    ...overrides,
  });
  return id;
}
const gathering = (ids: ObjectId[]): Document => ({ saleIds: ids.map(hex) });
const deliveries = (ids: string[]): Document => ({ deliveryIds: ids });

describe('an invoice from an estimate or a pro forma invoice', () => {
  it('converts it: the lines are the ones of the request, the source is marked with the invoice, the stock moves once and the detail shows both ends', async () => {
    for (const type of ['estimate', 'proforma'] as const) {
      await resetData();
      const source = await made(type);
      const before = await stockOf(productA);
      const mark = world.office.activity.entries.length;
      const reply = await create(g().sa, fromBody({ fromDocumentId: source }, { lines: [{ productId: hex(productA), qt: 3 }] }));
      assert.equal(reply.status, 201, JSON.stringify(reply.body));
      assert.deepEqual([reply.body.data.totals.taxable, reply.body.data.documentType], [30, 'TD01'], type);
      const marked = await stored(source);
      assert.deepEqual([marked['status'], String(marked['toDocumentId'])], ['invoiced', reply.body.data.id], type);
      assert.equal(await stockOf(productA), before - 3, type);
      const invoice = await stored(reply.body.data.id);
      assert.deepEqual(invoice['metadata'].fromDocumentId, source);
      assert.equal('fromDocumentId' in invoice, false, 'the queue reads that field as the original of a credit note');
      const detail = await call(g().sa, 'GET', `${base()}/${reply.body.data.id}`);
      assert.deepEqual(detail.body.data.links.gathered, { fromDocumentId: source, deliveryIds: [], saleIds: [] });
      const converted = await call(g().sa, 'GET', `${base()}/${source}`);
      assert.deepEqual([converted.body.data.links.invoiceId, converted.body.data.flags.invoiced], [reply.body.data.id, true]);
      const entry = world.office.activity.entries.slice(mark).find((candidate) => candidate.action === 'document.created')!;
      assert.deepEqual(entry.metadata, { documentType: 'invoice', number: '1', sourceType: 'fromDocumentId', sourceCount: 1, sourceId: source });
    }
  });

  it('refuses a second invoice from the same source with 409 and makes nothing: no sale, no number, no stock', async () => {
    const source = await made('estimate');
    assert.equal((await create(g().sa, fromBody({ fromDocumentId: source }))).status, 201);
    const stock = await stockOf(productA);
    const [documentsCount, salesCount, numbers] = [await documents().countDocuments(), await sales().countDocuments(), await counters()];
    const second = await create(g().sa, fromBody({ fromDocumentId: source }));
    assert.deepEqual(failure(second), [409, 'CONFLICT', [{ field: 'fromDocumentId', issue: 'invoiced' }]]);
    assert.deepEqual([await documents().countDocuments(), await sales().countDocuments(), await counters(), await stockOf(productA)], [documentsCount, salesCount, numbers, stock]);
  });

  it('takes an estimate without a customer for any customer, and refuses another customer, another company, another type and a missing id', async () => {
    const open = await made('estimate', { contactId: undefined });
    assert.equal((await create(g().sa, fromBody({ fromDocumentId: open }))).status, 201);
    const other = await made('estimate', { contactId: hex(publicBody) });
    assert.deepEqual(failure(await create(g().sa, fromBody({ fromDocumentId: other }))), invalid(['fromDocumentId', 'customerMismatch']));
    const foreign = await made('proforma');
    await documents().updateOne({ _id: new ObjectId(foreign) }, { $set: { companyId: otherCompany } });
    assert.deepEqual(failure(await create(g().sa, fromBody({ fromDocumentId: foreign }))), invalid(['fromDocumentId', 'companyMismatch']));
    const order = await made('customer-order' as 'estimate');
    assert.deepEqual(failure(await create(g().sa, fromBody({ fromDocumentId: order }))), invalid(['fromDocumentId', 'incorrect']));
    const note = await made('delivery');
    assert.deepEqual(failure(await create(g().sa, fromBody({ fromDocumentId: note }))), invalid(['fromDocumentId', 'incorrect']));
    assert.equal((await create(g().sa, fromBody({ fromDocumentId: hex(new ObjectId()) }))).status, 404);
  });

  it('needs lines, and the payments of every invoice', async () => {
    const source = await made('estimate');
    const noLines = invoiceBody({ fromDocumentId: source });
    delete noLines['lines'];
    assert.deepEqual(failure(await create(g().sa, noLines)), invalid(['lines', 'required']));
    const noPayments = fromBody({ fromDocumentId: source }, { lines: sourceLines() });
    delete noPayments['payments'];
    assert.deepEqual(failure(await create(g().sa, noPayments)), invalid(['payments.details', 'required']));
    assert.deepEqual(failure(await create(g().sa, fromBody({ fromDocumentId: source }, { payments: { conditions: 'TP02', details: [{ method: 'MP01', amount: 1 }] } }))), invalid(['payments.details', 'underTotal']));
    assert.equal((await stored(source))['status'], null);
  });
});

describe('an invoice from delivery notes', () => {
  it('gathers them with the lines and the prices they were saved with, forces the deferred type, moves no stock and marks them', async () => {
    const [one, two] = [await made('delivery'), await made('delivery', { lines: [{ productId: hex(productB), qt: 4 }] })];
    // The price list changes after the delivery notes: the invoice keeps the price of the notes.
    await db().collection('products').updateOne({ _id: productA }, { $set: { prices: [price('pl1', 99, T22)] } });
    const movements = await db().collection('warehouse').countDocuments();
    const stock = [await stockOf(productA), await stockOf(productB)];
    const mark = world.office.activity.entries.length;
    const reply = await create(g().sa, fromBody(deliveries([one, two])));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual([reply.body.data.documentType, reply.body.data.totals.taxable, reply.body.data.totals.tax], ['TD24', 38.32, 6.83]);
    const invoice = await stored(reply.body.data.id);
    assert.deepEqual([invoice['fattura_elettronica'].tipo, invoice['records'].length], ['TD24', 3]);
    assert.deepEqual(invoice['metadata'].deliveryIds, [one, two]);
    // The electronic invoice cites the notes with the lines that come from them (one note has two lines, the other one).
    const [numberOne, numberTwo] = [(await stored(one))['number'], (await stored(two))['number']];
    assert.deepEqual(invoice['XML'].FatturaElettronicaBody.DatiGenerali.DatiDDT, [
      { NumeroDDT: String(numberOne), DataDDT: '2026-06-10', RiferimentoNumeroLinea: [1, 2] },
      { NumeroDDT: String(numberTwo), DataDDT: '2026-06-10', RiferimentoNumeroLinea: [3] },
    ]);
    assert.deepEqual([await db().collection('warehouse').countDocuments(), await stockOf(productA), await stockOf(productB)], [movements, ...stock]);
    for (const id of [one, two]) {
      const note = await stored(id);
      assert.deepEqual([note['status'], (await call(g().sa, 'GET', `${base()}/${id}`)).body.data.flags.invoiced], ['invoiced', true]);
    }
    const sale = await saleOf(reply.body.data.id);
    assert.deepEqual([sale['floodCloud'].noWarehouse, sale['floodCloud'].serverCheck.status], [true, 'ok']);
    const detail = await call(g().sa, 'GET', `${base()}/${reply.body.data.id}`);
    assert.deepEqual(detail.body.data.links.gathered, { fromDocumentId: null, deliveryIds: [one, two], saleIds: [] });
    const entry = world.office.activity.entries.slice(mark).find((candidate) => candidate.action === 'document.created')!;
    assert.deepEqual(entry.metadata, { documentType: 'invoice', number: '1', sourceType: 'deliveryIds', sourceCount: 2 });
  });

  it('is closed to the lines and the discount of the client, and to a type other than the deferred one', async () => {
    const note = await made('delivery');
    assert.deepEqual(failure(await create(g().sa, fromBody(deliveries([note]), { lines: sourceLines() }))), invalid(['lines', 'notAllowed']));
    assert.deepEqual(failure(await create(g().sa, fromBody(deliveries([note]), { discountPercentage: 5 }))), invalid(['discountPercentage', 'notAllowed']));
    assert.deepEqual(failure(await create(g().sa, fromBody({ ...deliveries([note]), fromDocumentId: note }))), invalid(['deliveryIds', 'notAllowed']));
    assert.deepEqual(failure(await create(g().sa, fromBody(deliveries([note, note])))), invalid(['deliveryIds.1', 'incorrect']));
    assert.deepEqual(failure(await create(g().sa, fromBody(deliveries([note]), { documentType: 'TD01' }))), invalid(['documentType', 'incorrect']));
    assert.equal((await create(g().sa, fromBody(deliveries([note]), { documentType: 'TD24' }))).status, 201);
    assert.deepEqual(failure(await create(g().sa, fromBody(deliveries([]) ))).slice(0, 2), [422, 'VALIDATION_ERROR']);
    assert.deepEqual(failure(await create(g().sa, fromBody({ deliveryIds: ['nope'] }))).slice(0, 2), [422, 'VALIDATION_ERROR']);
    assert.deepEqual(failure(await create(g().sa, fromBody({ deliveryIds: [{ $ne: null }] }))).slice(0, 2), [422, 'VALIDATION_ERROR']);
  });

  it('cannot be reached with the internal mode of the engine: a line of the client that says it is copied is refused', async () => {
    const note = await made('delivery');
    const forged = { productId: hex(productA), qt: 1, copied: true, net: 1 };
    assert.equal((await create(g().sa, invoiceBody({ lines: [forged] }))).status, 422);
    assert.equal((await create(g().sa, fromBody(deliveries([note]), { lines: [forged] }))).status, 422);
  });

  it('answers 409 for a note that is already invoiced and makes nothing', async () => {
    const [one, two] = [await made('delivery'), await made('delivery')];
    assert.equal((await create(g().sa, fromBody(deliveries([one])))).status, 201);
    const count = await documents().countDocuments();
    const reply = await create(g().sa, fromBody(deliveries([two, one])));
    assert.deepEqual(failure(reply), [409, 'CONFLICT', [{ field: 'deliveryIds.1', issue: 'invoiced' }]]);
    assert.deepEqual([await documents().countDocuments(), (await stored(two))['status']], [count, null]);
  });

  it('lets exactly one of two invoices that gather the same note win', async () => {
    const note = await made('delivery');
    const replies = await Promise.all([create(g().sa, fromBody(deliveries([note]))), create(g().ca, fromBody(deliveries([note])))]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [201, 409], JSON.stringify(replies.map((reply) => reply.body)));
    assert.equal(await documents().countDocuments({ type: 'invoice' }), 1);
    assert.equal(await sales().countDocuments({ receiptType: 'invoice' }), 1);
    assert.equal((await counters()).length, 2);
  });

  it('refuses notes of two customers or two companies with the index of each, and notes with different discounts on the whole', async () => {
    const [one, two, three] = [await made('delivery'), await made('delivery', { contactId: hex(publicBody) }), await made('delivery')];
    await documents().updateOne({ _id: new ObjectId(three) }, { $set: { companyId: otherCompany } });
    assert.deepEqual(failure(await create(g().sa, fromBody(deliveries([one, two, three])))), invalid(['deliveryIds.1', 'customerMismatch'], ['deliveryIds.2', 'companyMismatch']));
    const [plain, discounted] = [await made('delivery'), await made('delivery', { discountPercentage: 10 })];
    assert.deepEqual(failure(await create(g().sa, fromBody(deliveries([plain, discounted])))), invalid(['deliveryIds.1', 'adjustmentMismatch']));
    assert.equal((await create(g().sa, fromBody(deliveries([discounted])))).status, 201);
    const also = await made('delivery', { discountPercentage: 10 });
    assert.equal((await create(g().sa, fromBody(deliveries([also])))).status, 201);
  });

  it('repeats the same request with the same key: 200 with the same invoice, and the note is not marked again', async () => {
    const note = await made('delivery');
    const key = randomUUID();
    const first = await create(g().sa, fromBody(deliveries([note])), key);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const marked = (await stored(note))['updateDate'];
    await forgetKeys();
    const again = await create(g().sa, fromBody(deliveries([note])), key);
    assert.deepEqual([again.status, again.body.data.id], [200, first.body.data.id]);
    assert.deepEqual([(await stored(note))['updateDate'], await documents().countDocuments({ type: 'invoice' })], [marked, 1]);
  });
});

describe('an invoice from receipts and charges', () => {
  it('writes a line for each sale and tax rate, with the reference to the receipt, and marks the sales without touching what they left unpaid', async () => {
    const receipt = await unpaidSale();
    const charge = await unpaidSale({ receiptType: 'charge', unpaid: 99, finalTotalTaxable: 90, finalTotalCheckout: 99, fiscalReceiptInfo: null, products: [{ qt: 1, price: { price: 100, taxed: 110, discount: 10, tax: 10, taxData: T10 } }] });
    const discounted = await unpaidSale({ fiscalReceiptInfo: { date: new Date('2026-11-27T10:00:04.000Z') }, unpaid: 54.9, finalTotalTaxable: 45, finalTotalCheckout: 54.9, products: [{ qt: 1, price: { price: 30, taxed: 36.6, discount: 0, tax: 22, taxData: T22 } }, { qt: 1, price: { price: 20, taxed: 24.4, discount: 0, tax: 22, taxData: T22 } }] });
    const stock = await stockOf(productA);
    const movements = await db().collection('warehouse').countDocuments();
    const reply = await create(g().sa, fromBody(gathering([receipt, charge, discounted])));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual([reply.body.data.documentType, reply.body.data.totals.taxable, reply.body.data.totals.tax, reply.body.data.totals.total], ['TD24', 155, 4.4 + 9 + 9.9, 178.3]);
    const invoice = await stored(reply.body.data.id);
    assert.deepEqual(invoice['records'].map((line: Document) => [line['name'], line['qt']]), [
      [{ it: 'Riferimento scontrino 0101/0012 del 27/11/2026' }, 1],
      [{ it: 'Riferimento addebito del 27/11/2026' }, 1],
      [{ it: 'Riferimento scontrino del 27/11/2026' }, 1],
    ]);
    assert.deepEqual(invoice['records'][0]['XML'], { AltriDatiGestionali: [{ TipoDato: 'SCONTRINO', RiferimentoTesto: '0101-0012', RiferimentoData: '2026-11-27' }] });
    assert.equal('XML' in invoice['records'][2] && Object.keys(invoice['records'][2]['XML'].AltriDatiGestionali[0]).includes('RiferimentoTesto'), false);
    assert.deepEqual(invoice['metadata'].unpaidIds, [hex(receipt), hex(charge), hex(discounted)]);
    for (const id of [receipt, charge, discounted]) {
      const sale = (await sales().findOne({ _id: id }))!;
      assert.equal(sale['status'], 'invoiced');
    }
    assert.deepEqual([(await sales().findOne({ _id: receipt }))!['unpaid'], (await sales().findOne({ _id: charge }))!['unpaid']], [24.4, 99]);
    assert.deepEqual([await stockOf(productA), await db().collection('warehouse').countDocuments()], [stock, movements]);
    const detail = await call(g().sa, 'GET', `${base()}/${reply.body.data.id}`);
    assert.deepEqual(detail.body.data.links.gathered.saleIds, [hex(receipt), hex(charge), hex(discounted)]);
    const second = await create(g().sa, fromBody(gathering([receipt])));
    assert.equal(second.status, 409);
  });

  it('takes a sale without a customer for the customer of the invoice, and refuses one of another customer or company', async () => {
    const open = await unpaidSale({ customer: null });
    assert.equal((await create(g().sa, fromBody(gathering([open])))).status, 201);
    const other = await unpaidSale({ customer: { _id: publicBody } });
    assert.deepEqual(failure(await create(g().sa, fromBody(gathering([other])))), invalid(['saleIds.0', 'customerMismatch']));
    const foreign = await unpaidSale({ companyId: otherCompany });
    assert.deepEqual(failure(await create(g().sa, fromBody(gathering([foreign])))), invalid(['saleIds.0', 'companyMismatch']));
  });

  it('refuses the sales that are not for it: canceled, returned, paid, already an invoice; and answers 404 for a sale that is not fiscal or does not exist', async () => {
    const cases: Array<[Document, string]> = [[{ fiscalState: 'canceled' }, 'canceled'], [{ fiscalState: 'refunded' }, 'refunded'], [{ unpaid: 0 }, 'paid'], [{ receiptType: 'invoice' }, 'incorrect']];
    for (const [overrides, issue] of cases) {
      const sale = await unpaidSale(overrides);
      assert.deepEqual(failure(await create(g().sa, fromBody(gathering([sale])))), invalid(['saleIds.0', issue]), issue);
    }
    assert.equal((await create(g().sa, fromBody(gathering([await unpaidSale({ sType: true })])))).status, 404);
    assert.equal((await create(g().sa, fromBody(gathering([new ObjectId()])))).status, 404);
    assert.equal(await sales().countDocuments({ receiptType: 'invoice', status: { $ne: 'invoiced' } }), 1, 'the invoice sale seeded above is the only one');
    const unreadable = await unpaidSale({ products: [{ qt: 1, price: { price: 10, taxData: { value: 200 } } }] });
    assert.deepEqual(failure(await create(g().sa, fromBody(gathering([unreadable])))), invalid(['saleIds.0', 'records']));
  });

  it('lets exactly one of two invoices that gather the same sale win', async () => {
    const sale = await unpaidSale();
    const replies = await Promise.all([create(g().sa, fromBody(gathering([sale]))), create(g().ca, fromBody(gathering([sale])))]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [201, 409], JSON.stringify(replies.map((reply) => reply.body)));
    assert.equal(await documents().countDocuments({ type: 'invoice' }), 1);
  });
});

describe('what cannot be copied or shown', () => {
  it('refuses notes that would make more lines than an invoice has, and shows a sale of an unknown kind in the preview', async () => {
    const [one, two] = [await made('delivery'), await made('delivery')];
    const record = (await stored(one))['records'][0];
    for (const id of [one, two]) {
      await documents().updateOne({ _id: new ObjectId(id) }, { $set: { records: Array.from({ length: 260 }, () => ({ ...record })) } });
    }
    assert.deepEqual(failure(await create(g().sa, fromBody(deliveries([one, two])))), invalid(['deliveryIds', 'tooManyLines']));
    const sale = await unpaidSale({ receiptType: null, fiscalReceiptInfo: null });
    const texted = await unpaidSale({ fiscalReceiptInfo: { date: new Date('2026-11-27T10:00:04.000Z'), reportNumber: '7', number: '8' } });
    const shown = await preview(g().sa, fromBody(gathering([sale, texted])));
    assert.deepEqual([shown.status, shown.body.data.sources.items.map((item: Document) => [item['type'], item['displayNumber']])], [200, [[null, null], ['receipt', '0007-0008']]]);
  });

  it('shows in the detail only the ids an invoice kept that are ids, at most one hundred', async () => {
    const made1 = await create(g().sa, invoiceBody());
    const id = made1.body.data.id;
    const valid = Array.from({ length: 105 }, () => hex(new ObjectId()));
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { metadata: { deliveryIds: ['nope', 5, null, new ObjectId(valid[0]!), ...valid.slice(1)], unpaidIds: 'not a list', fromDocumentId: 'nope' } } });
    const detail = await call(g().sa, 'GET', `${base()}/${id}`);
    assert.deepEqual([detail.body.data.links.gathered.deliveryIds, detail.body.data.links.gathered.saleIds, detail.body.data.links.gathered.fromDocumentId], [valid.slice(0, 100), [], null]);
  });
});

describe('the perimeter and the group', () => {
  it('answers 404 for a source of another company outside the perimeter, and of another group, the same as for a source that does not exist', async () => {
    const note = await made('delivery');
    const estimate = await made('estimate');
    const sale = await unpaidSale();
    const foreign = { companyId: hex(otherCompany), placeId: hex(otherPlace) };
    for (const source of [{ fromDocumentId: estimate }, deliveries([note]), gathering([sale])]) {
      for (const actor of [caOther, paOther]) {
        assert.equal((await create(actor, fromBody(source, foreign))).status, 404, JSON.stringify(source));
        assert.equal((await preview(actor, fromBody(source, foreign))).status, 404, JSON.stringify(source));
      }
      assert.equal((await create(g(1).sa, fromBody(source), randomUUID(), base(1))).status, 404, 'another group');
    }
    assert.deepEqual([(await stored(note))['status'], (await stored(estimate))['status']], [null, null]);
  });
});

describe('the preview of an invoice from sources', () => {
  it('shows the sources, the copied lines and what blocks, and writes nothing', async () => {
    const estimate = await made('estimate');
    const [one, two] = [await made('delivery'), await made('delivery')];
    const sale = await unpaidSale();
    const before = [await documents().countDocuments(), await sales().countDocuments(), await counters()];
    const fromEstimate = await preview(g().sa, fromBody({ fromDocumentId: estimate }));
    assert.equal(fromEstimate.status, 200, JSON.stringify(fromEstimate.body));
    assert.deepEqual([fromEstimate.body.data.sources.field, fromEstimate.body.data.sources.items.map((item: Document) => [item['id'], item['type'], item['invoiced']]), fromEstimate.body.data.sources.blocking], ['fromDocumentId', [[estimate, 'estimate', false]], []]);
    const noted = await preview(g().sa, fromBody(deliveries([one, two])));
    assert.equal(noted.status, 200, JSON.stringify(noted.body));
    assert.deepEqual([noted.body.data.sources.field, noted.body.data.sources.items.length, noted.body.data.totals.total, noted.body.data.invoice.documentType], ['deliveryIds', 2, 61, 'TD24']);
    const receipts = await preview(g().sa, fromBody(gathering([sale])));
    assert.deepEqual([receipts.status, receipts.body.data.sources.items[0].displayNumber, receipts.body.data.totals.total], [200, '0101-0012', 24.4]);
    assert.deepEqual([await documents().countDocuments(), await sales().countDocuments(), await counters()], before);
    assert.equal((await call(g().sa, 'POST', `${base()}/preview`, invoiceBody())).body.data.sources, null);
    assert.equal((await create(g().sa, fromBody(deliveries([one])))).status, 201);
    const blocked = await preview(g().sa, fromBody(deliveries([two, one])));
    assert.deepEqual([blocked.status, blocked.body.data.sources.blocking, blocked.body.data.sources.items.map((item: Document) => item['invoiced'])], [200, [{ field: 'deliveryIds.1', issue: 'invoiced' }], [false, true]]);
    assert.deepEqual(failure(await preview(g().sa, fromBody(deliveries([two]), { contactId: hex(publicBody) }))), invalid(['deliveryIds.0', 'customerMismatch']));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Step DOC4c: changing an invoice that gathers: the header blocks change, the lines and the sources never do.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------

const change = (actor: ObjectId, id: string, tag: string | null, payload: unknown) => call(actor, 'PUT', `${base()}/${id}`, payload, tag === null ? {} : { 'if-match': tag });
const tagNow = async (id: string): Promise<string> => tagOf(await call(g().sa, 'GET', `${base()}/${id}`));
/** What the worker does with a refused invoice: its state and its record. */
async function refused(id: string): Promise<void> {
  await documents().updateOne({ _id: new ObjectId(id) }, { $set: { sendStatus: 'rejected' } });
  await queue().updateOne({ _id: new ObjectId(id) }, { $set: { worker: { state: 'done', epoch: 1, leaseUntil: new Date(Date.now() - 600_000), attempts: 1 }, hubId: 'H1', sent: true, error: { errorCode: 'SDI_REJECTED' } } });
}
async function useHub(): Promise<void> {
  await setHub('aruba');
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { dealerId: new ObjectId() } });
}

describe('changing an invoice that gathers delivery notes, sales or an estimate', () => {
  it('changes the payments, the notes, the purchase order and the date of an invoice of delivery notes, and keeps its lines, its totals, its notes of delivery and the warehouse', async () => {
    await useHub();
    const [one, two] = [await made('delivery'), await made('delivery', { lines: [{ productId: hex(productB), qt: 4 }] })];
    const reply = await create(g().sa, fromBody(deliveries([one, two])));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const id = reply.body.data.id as string;
    await refused(id);
    const before = await stored(id);
    const saleBefore = await saleOf(id);
    const movements = await db().collection('warehouse').countDocuments();
    const stock = [await stockOf(productA), await stockOf(productB)];
    const send = async (overrides: Document) => change(g().sa, id, await tagNow(id), { ...invoiceBody({ ...overrides }), lines: undefined });
    // The lines are the sources': sending them (or a discount) is refused, and so is a source.
    assert.deepEqual(failure(await change(g().sa, id, await tagNow(id), invoiceBody())), invalid(['lines', 'notAllowed']));
    assert.deepEqual(failure(await send({ discountPercentage: 5 })), invalid(['discountPercentage', 'notAllowed']));
    assert.deepEqual(failure(await send({ surchargePercentage: 5 })), invalid(['surchargePercentage', 'notAllowed']));
    assert.deepEqual(failure(await send({ deliveryIds: [one] })), invalid(['deliveryIds', 'notAllowed']));
    assert.deepEqual(failure(await send({ documentType: 'TD01' })), invalid(['documentType', 'incorrect']));
    const changed = await send({
      date: '2026-06-20T10:00:00.000Z',
      notes: 'Pagata in contanti',
      purchaseOrder: { reference: 'ORD-1' },
      payments: { conditions: 'TP02', details: [{ method: 'MP01', amount: 20 }, { method: 'MP05' }] },
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const after = await stored(id);
    const saleAfter = await saleOf(id);
    assert.deepEqual([after['records'], after['total'], after['metadata'], after['XML'].FatturaElettronicaBody.DatiGenerali.DatiDDT, after['number'], after['sendStatus']], [before['records'], before['total'], before['metadata'], before['XML'].FatturaElettronicaBody.DatiGenerali.DatiDDT, before['number'], 'queued']);
    assert.deepEqual([after['date'], after['note'], after['XML'].FatturaElettronicaBody.DatiGenerali.DatiOrdineAcquisto, saleAfter['products'], saleAfter['finalTotalCheckout'], saleAfter['cashAmount'], saleAfter['electronicAmount']], [new Date('2026-06-20T10:00:00.000Z'), 'Pagata in contanti', { IdDocumento: 'ORD-1' }, saleBefore['products'], saleBefore['finalTotalCheckout'], 20, 25.15]);
    assert.deepEqual([saleAfter['floodCloud'].serverCheck.status, saleAfter['floodCloud'].noWarehouse, await db().collection('warehouse').countDocuments(), await stockOf(productA), await stockOf(productB)], ['ok', true, movements, ...stock]);
    assert.deepEqual([(await stored(one))['status'], (await stored(two))['status'], await queue().countDocuments({ _id: new ObjectId(id) })], ['invoiced', 'invoiced', 1]);
    assert.deepEqual((await queue().findOne({ _id: new ObjectId(id) }))!['records'], before['records']);
  });

  it('keeps the totals as they were for an invoice whose sale did not have them worked out by the server', async () => {
    await useHub();
    const one = await made('delivery');
    const reply = await create(g().sa, fromBody(deliveries([one])));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const id = reply.body.data.id as string;
    await refused(id);
    await sales().updateOne({ _id: (await saleOf(id))['_id'] }, { $set: { 'floodCloud.totalsBy': 'pos' } });
    const changed = await change(g().sa, id, await tagNow(id), { ...invoiceBody({ notes: 'Nota' }), lines: undefined });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal((await saleOf(id))['floodCloud'].totalsBy, 'pos');
  });

  it('changes an invoice of sales the same way, and one made from an estimate may change its lines: the estimate stays invoiced', async () => {
    await useHub();
    const receipt = await unpaidSale();
    const summary = await create(g().sa, fromBody(gathering([receipt])));
    assert.equal(summary.status, 201, JSON.stringify(summary.body));
    const id = summary.body.data.id as string;
    await refused(id);
    const before = await saleOf(id);
    const noLines = { ...invoiceBody({ notes: 'Riepilogo', payments: { conditions: 'TP02', details: [{ method: 'MP01' }] } }), lines: undefined };
    const reply = await change(g().sa, id, await tagNow(id), noLines);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const sale = await saleOf(id);
    assert.deepEqual([sale['products'], sale['finalTotalCheckout'], sale['cashAmount'], sale['savedCheckoutsNote'], (await stored(id))['metadata'], (await sales().findOne({ _id: receipt }))!['status']], [before['products'], before['finalTotalCheckout'], 24.4, 'Riepilogo', { unpaidIds: [hex(receipt)] }, 'invoiced']);
    const estimate = await made('estimate');
    const converted = await create(g().sa, invoiceBody({ fromDocumentId: estimate }));
    assert.equal(converted.status, 201, JSON.stringify(converted.body));
    const other = converted.body.data.id as string;
    await refused(other);
    const edit = await change(g().sa, other, await tagNow(other), invoiceBody({ lines: [{ productId: hex(productA), qt: 1 }] }));
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.deepEqual([(await stored(other))['total'], (await stored(other))['metadata'].fromDocumentId, (await stored(estimate))['status']], [12.2, estimate, 'invoiced']);
  });
});
