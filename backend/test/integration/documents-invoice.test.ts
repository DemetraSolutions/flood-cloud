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

/** The invoice made by hand in the backoffice (step DOC4a) over a real MongoDB: the sale and the document it is made of, the numbering, the send queue, the validation of the electronic invoice, the warehouse, the idempotency and the permissions. */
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

const sortedDetails = (reply: Reply) => [...(reply.body?.error?.details ?? [])].map((detail: Document) => `${detail['field']}:${detail['issue']}`).sort();
const saleOf = async (id: string): Promise<Document> => (await sales().findOne({ _id: new ObjectId((await stored(id))['saleId']) }))!;
const counters = async (): Promise<unknown[]> => db().collection('document_counters').find({}).toArray();

const forgetKeys = async (): Promise<void> => {
  await common().collection('idempotencyKeys').deleteMany({});
};

async function useHub(hub: string | null = 'aruba'): Promise<ObjectId> {
  const dealerId = new ObjectId();
  await setHub(hub);
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { dealerId } });
  return dealerId;
}

describe('the permissions of the invoices written by hand', () => {
  it('follows documents.w for the five roles, and is closed to a reader, to the anonymous, to a store key and to another group', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa, writer]) {
      assert.equal((await create(actor, invoiceBody())).status, 201, String(actor));
    }
    for (const [method, path] of [['POST', base()], ['POST', `${base()}/preview`]] as const) {
      const headers = { 'idempotency-key': randomUUID() };
      assert.equal((await call(reader, method, path, invoiceBody(), headers)).status, 403, path);
      assert.equal((await world.office.call(method, path, undefined, invoiceBody(), headers)).status, 401, path);
      assert.equal((await call(g(1).sa, method, path, invoiceBody(), headers)).status, 404, path);
      assert.equal((await world.asStore((await world.activate(place)).key, method, path, invoiceBody(), headers)).status, 403, path);
    }
  });

  it('keeps a company administrator and a place administrator inside their perimeter, with one answer for every other case', async () => {
    for (const actor of [caOther, paOther]) {
      assert.deepEqual(failure(await create(actor, invoiceBody())), invalid(['placeId', 'incorrect']));
      assert.deepEqual(failure(await preview(actor, invoiceBody())), invalid(['placeId', 'incorrect']));
    }
    const own = await create(paOther, invoiceBody({ companyId: hex(otherCompany), placeId: hex(otherPlace), contactId: hex(buyer), lines: [{ name: 'Servizio', net: 5, taxId: 't22', qt: 1 }] }));
    assert.equal(own.status, 201, JSON.stringify(own.body));
    assert.equal((await call(g().sa, 'GET', `${base()}/${own.body.data.id}`)).status, 200);
    assert.equal((await call(caOther, 'GET', `${base()}/${own.body.data.id}`)).status, 200);
  });
});

describe('the invoice as a sale and a document', () => {
  it('makes both in one go: the sale of the road of the invoice, the document in the shape of the legacy, the number, the warehouse and the events', async () => {
    const mark = world.office.activity.entries.length;
    const key = randomUUID();
    const made = await create(g().sa, invoiceBody({ notes: 'Grazie' }), key);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.match(tagOf(made), /^W\/"[A-Za-z0-9_-]{43}"$/);
    assert.equal(made.headers.get('location'), `/v1${base()}/${made.body.data.id}`);
    const data = made.body.data;
    assert.deepEqual([data.type, data.number, data.displayNumber, data.documentType, data.counterpart.companyName, data.totals.taxable, data.totals.tax, data.totals.total, data.operator.id, data.links.saleId !== null, data.send.status], ['invoice', 1, '1', 'TD01', 'Acme Srl', 25, 5.5, 30.5, hex(g().sa), true, null]);
    const document = await stored(data.id);
    const sale = await saleOf(data.id);
    assert.deepEqual([document['type'], document['userId'], document['storageId'], document['customerType'], document['note'], document['saleId'], document['saleTimestampId'], document['fattura_elettronica']], ['invoice', g().sa, cashStorage, 2, 'Grazie', sale['_id'], sale['timestampId'], { tipo: 'TD01', progressivo_invio: null }]);
    assert.deepEqual([sale['receiptType'], sale['finalTotalCheckout'], sale['timestampId'].startsWith('doc-'), sale['floodCloud'].totalsBy, sale['floodCloud'].serverCheck.status, sale['floodCloud'].anomalies, sale['floodCloud'].createdBy, sale['floodCloud'].invoice.documentId], ['invoice', 30.5, true, 'server', 'ok', [], { kind: 'user', userId: g().sa }, document['_id']]);
    assert.deepEqual([sale['cashAmount'], sale['electronicAmount'], sale['chequeAmount'], sale['unpaid']].map(Number), [0, 30.5, 0, 0]);
    assert.equal(await stockOf(productA), 48);
    assert.equal(await db().collection('warehouse').countDocuments({ saleId: sale['_id'] }), 1);
    assert.equal(await queue().countDocuments(), 0, 'no hub, no queue');
    const names = events(mark).map((entry) => entry.action);
    assert.ok(names.includes('sale.created') && names.includes('document.created'), names.join());
    const entry = events(mark).find((candidate) => candidate.action === 'document.created')!;
    assert.deepEqual([entry.actor.id, entry.resource!.type, entry.resource!.id, entry.metadata], [g().sa, 'document', data.id, { documentType: 'invoice', number: '1' }]);
    const detail = await call(g().sa, 'GET', `${base()}/${data.id}`);
    assert.deepEqual([detail.status, tagOf(detail), detail.body.data], [200, tagOf(made), data]);
  });

  it('makes the same invoice once for the same Idempotency-Key: the retry answers 200 with the same document, even when the record of the key is gone', async () => {
    const key = randomUUID();
    const made = await create(g().sa, invoiceBody(), key);
    assert.equal(made.status, 201);
    const again = await create(g().sa, invoiceBody(), key);
    assert.deepEqual([again.status, again.body], [201, made.body], 'the replay of the idempotency record');
    await forgetKeys();
    const retried = await create(g().sa, invoiceBody(), key);
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    assert.equal(retried.body.data.id, made.body.data.id);
    assert.deepEqual([await documents().countDocuments(), await sales().countDocuments(), await stockOf(productA)], [1, 1, 48]);
    assert.equal(await create(g().sa, invoiceBody({ notes: 'altro' }), key).then((reply) => reply.status), 409);
    const other = await create(g().ca, invoiceBody(), key);
    assert.equal(other.status, 201, 'the keys are the user\'s');
    assert.equal(await documents().countDocuments(), 2);
  });

  it('answers 409 for a key whose sale was deleted', async () => {
    const key = randomUUID();
    const made = await create(g().sa, invoiceBody(), key);
    const sale = await saleOf(made.body.data.id);
    await sales().deleteOne({ _id: sale['_id'] });
    await db().collection('sales_tombstones').insertOne({ key: `${hex(place)}|${sale['timestampId']}`, saleId: sale['_id'] });
    await forgetKeys();
    const reply = await create(g().sa, invoiceBody(), key);
    assert.deepEqual(failure(reply).slice(0, 2), [409, 'CONFLICT']);
  });

  it('numbers in the series of the invoices, in the sectional of the body, and the preview gives the number the creation takes', async () => {
    const first = await preview(g().sa, invoiceBody({ prefixSuffix: 'B' }));
    assert.deepEqual([first.status, first.body.data.number.value, first.body.data.number.prefixSuffix, first.body.data.number.indicative], [200, 1, 'B', true]);
    assert.deepEqual(await counters(), [], 'the preview consumes nothing');
    const one = await create(g().sa, invoiceBody({ prefixSuffix: 'B' }));
    const two = await create(g().sa, invoiceBody({ prefixSuffix: 'B' }));
    const plain = await create(g().sa, invoiceBody());
    assert.deepEqual([one, two, plain].map((reply) => [reply.body.data.number, reply.body.data.prefixSuffix, reply.body.data.displayNumber]), [[1, 'B', '1B'], [2, 'B', '2B'], [1, null, '1']]);
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ prefixSuffix: 'Z' }))), invalid(['prefixSuffix', 'incorrect']));
  });

  it('writes the blocks of the invoice in the partial XML: payments, transport, purchase order and the sale keeps the payments by kind', async () => {
    const body = invoiceBody({
      payments: { conditions: 'TP02', details: [{ method: 'MP01', amount: 10 }, { method: 'MP02', amount: 5 }, { method: 'MP05', dueDate: '2026-07-15', iban: IBAN }] },
      transport: { means: 'Furgone', reason: 'Vendita', packages: 2, grossWeight: 12.5, weightUnit: 'KG' },
      purchaseOrder: { reference: 'ORD-1', date: '2026-06-01', cup: 'CUP1', cig: 'ZA12345678' },
    });
    const made = await create(g().sa, body);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const xml = (await stored(made.body.data.id))['XML'].FatturaElettronicaBody;
    assert.equal(xml.DatiPagamento.CondizioniPagamento, 'TP02');
    assert.deepEqual(xml.DatiPagamento.DettaglioPagamento.map((detail: Document) => [detail['ModalitaPagamento'], detail['ImportoPagamento']]), [['MP01', 10], ['MP02', 5], ['MP05', 15.5]]);
    assert.deepEqual([xml.DatiGenerali.DatiTrasporto.MezzoTrasporto, xml.DatiGenerali.DatiTrasporto.NumeroColli, xml.DatiGenerali.DatiOrdineAcquisto.IdDocumento, xml.DatiGenerali.DatiOrdineAcquisto.CodiceCIG], ['Furgone', 2, 'ORD-1', 'ZA12345678']);
    const paid = await saleOf(made.body.data.id);
    assert.deepEqual([paid['cashAmount'], paid['chequeAmount'], paid['electronicAmount'], paid['unpaid']], [10, 5, 15.5, 0]);
    assert.deepEqual([made.body.data.xml.payments.length, made.body.data.xml.transport !== null, made.body.data.xml.purchaseOrders.length], [3, true, 1]);
  });

  it('needs payment details that add up exactly to the amount due: the preview warns, the creation refuses and makes nothing', async () => {
    const cases: Array<[Document, Document]> = [
      [{ conditions: 'TP02', details: [] }, { field: 'payments.details', issue: 'required' }],
      [{ conditions: 'TP02', details: [{ method: 'MP01' }, { method: 'MP05' }] }, { field: 'payments.details', issue: 'amountRequired' }],
      [{ conditions: 'TP02', details: [{ method: 'MP01', amount: 40 }] }, { field: 'payments.details', issue: 'exceedsTotal', amount: 9.5 }],
      [{ conditions: 'TP02', details: [{ method: 'MP01', amount: 10 }, { method: 'MP02', amount: 5 }] }, { field: 'payments.details', issue: 'underTotal', amount: 15.5 }],
    ];
    for (const [payments, warning] of cases) {
      const body = invoiceBody({ payments });
      const shown = await preview(g().sa, body);
      assert.equal(shown.status, 200, JSON.stringify(shown.body));
      assert.deepEqual([shown.body.data.invoice.amountDue, shown.body.data.invoice.warnings, shown.body.data.invoice.payments], [30.5, [warning], null]);
      assert.deepEqual(failure(await create(g().sa, body)), invalid([warning['field'] as string, warning['issue'] as string]));
    }
    const missing = invoiceBody();
    delete missing['payments'];
    assert.deepEqual(failure(await create(g().sa, missing)), invalid(['payments.details', 'required']));
    assert.deepEqual([await documents().countDocuments(), await sales().countDocuments(), (await counters()).length], [0, 0, 0]);
    // Exact amounts: no warning, the sale has the payments by kind and nothing unpaid.
    const exact = invoiceBody({ payments: { conditions: 'TP02', details: [{ method: 'MP01', amount: 10.5 }, { method: 'MP02', amount: 20 }] } });
    assert.deepEqual((await preview(g().sa, exact)).body.data.invoice.warnings, []);
    const made = await create(g().sa, exact);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const sale = await saleOf(made.body.data.id);
    assert.deepEqual([sale['cashAmount'], sale['chequeAmount'], sale['electronicAmount'], sale['unpaid'], sale['floodCloud'].serverCheck.status], [10.5, 20, 0, 0, 'ok']);
  });

  it('with split payment the customer pays the total less the tax: the amounts are judged and written against it, the tax is out of the payments and the check of the sale stays in order', async () => {
    // 25 taxable + 5.5 tax: 25 is due.
    const shown = await preview(g().sa, invoiceBody({ contactId: hex(publicBody) }));
    assert.deepEqual([shown.body.data.invoice.amountDue, shown.body.data.invoice.warnings, shown.body.data.invoice.payments], [25, [], { cash: 0, electronic: 25, cheque: 0, unpaid: 0 }]);
    const made = await create(g().sa, invoiceBody({ contactId: hex(publicBody) }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const xml = (await stored(made.body.data.id))['XML'].FatturaElettronicaBody;
    assert.deepEqual(xml.DatiPagamento.DettaglioPagamento.map((detail: Document) => detail['ImportoPagamento']), [25]);
    const sale = await saleOf(made.body.data.id);
    assert.deepEqual([sale['electronicAmount'], sale['unpaid'], sale['floodCloud'].serverCheck.status, sale['floodCloud'].splitPayment], [25, 0, 'ok', true]);
    const total = invoiceBody({ contactId: hex(publicBody), payments: { conditions: 'TP02', details: [{ method: 'MP01', amount: 30.5 }] } });
    assert.deepEqual(failure(await create(g().sa, total)), invalid(['payments.details', 'exceedsTotal']));
    const under = await preview(g().sa, invoiceBody({ contactId: hex(publicBody), payments: { conditions: 'TP02', details: [{ method: 'MP01', amount: 20 }] } }));
    assert.deepEqual(under.body.data.invoice.warnings, [{ field: 'payments.details', issue: 'underTotal', amount: 5 }]);
    // Without split payment the whole total is due, and the sale does not carry the flag.
    const full = await create(g().sa, invoiceBody({ contactId: hex(publicBody), splitPayment: false }));
    assert.equal(full.status, 201, JSON.stringify(full.body));
    const plain = await saleOf(full.body.data.id);
    assert.deepEqual([plain['electronicAmount'], plain['floodCloud'].serverCheck.status, 'splitPayment' in plain['floodCloud']], [30.5, 'ok', false]);
  });

  it('keeps the description a user gave to a generic product in the sale, the document and the file, and never for another product', async () => {
    await useHub();
    const body = invoiceBody({ lines: [{ productId: hex(productGeneric), qt: 1, name: 'Consulenza di giugno' }, { productId: hex(productA), qt: 1 }] });
    const made = await create(g().sa, body);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const document = await stored(made.body.data.id);
    const names = (lines: Document[]) => lines.map((line) => line['name']);
    assert.deepEqual(names(document['records']), [{ it: 'Consulenza di giugno' }, { it: 'Birra' }]);
    assert.deepEqual(names((await saleOf(made.body.data.id))['products']), [{ it: 'Consulenza di giugno' }, { it: 'Birra' }]);
    const file = await world.office.call('GET', `${base()}/${made.body.data.id}/xml`, await world.as.tokenOf(g().sa));
    assert.equal(file.status, 200);
    const text = await file.text();
    assert.ok(text.includes('<Descrizione>Consulenza di giugno</Descrizione>') && text.includes('<Descrizione>Birra</Descrizione>'));
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ lines: [{ productId: hex(productA), qt: 1, name: 'Altro' }] }))), invalid(['lines.0.name', 'notAllowed']));
  });

  it('refuses payments above the total and an IBAN that is not one of the banks of the company', async () => {
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ payments: { conditions: 'TP02', details: [{ method: 'MP01', amount: 40 }] } }))), invalid(['payments.details', 'exceedsTotal']));
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ payments: { conditions: 'TP02', details: [{ method: 'MP01' }, { method: 'MP05' }] } }))), invalid(['payments.details', 'amountRequired']));
    const bad = await create(g().sa, invoiceBody({ payments: { conditions: 'TP02', details: [{ method: 'MP05', iban: 'IT28W8000000292100645211208' }] } }));
    assert.equal(bad.status, 422, JSON.stringify(bad.body));
    assert.equal(await documents().countDocuments(), 0);
  });

  it('gives the totals of the engine to the preview, the sale and the document, with the check of the sale in order, for several rates, a discount and a surcharge', async () => {
    const lines = [{ productId: hex(productA), qt: 3 }, { productId: hex(productB), qt: 7 }, { productId: hex(productZero), qt: 5 }, { name: 'Esente', net: 3.33, taxId: 't0', qt: 3 }];
    for (const adjustment of [{}, { discountPercentage: 7.5 }, { surchargePercentage: 3.3 }, { discountPercentage: 99.99 }]) {
      const body = invoiceBody({ lines, ...adjustment });
      const shown = await preview(g().sa, body);
      assert.equal(shown.status, 200, JSON.stringify(shown.body));
      const made = await create(g().sa, body);
      assert.equal(made.status, 201, JSON.stringify(made.body));
      const document = await stored(made.body.data.id);
      const sale = await saleOf(made.body.data.id);
      const t = shown.body.data.totals;
      assert.deepEqual([document['totalTaxable'], document['totalTax'], document['total']].map(Number), [t.totalTaxable, t.totalTax, t.total], JSON.stringify(adjustment));
      assert.deepEqual([sale['finalTotalCheckout']].map(Number), [t.total]);
      assert.deepEqual([made.body.data.totals.taxable, made.body.data.totals.tax, made.body.data.totals.total], [t.totalTaxable, t.totalTax, t.total]);
      assert.deepEqual([sale['floodCloud'].serverCheck.status, sale['floodCloud'].anomalies], ['ok', []], JSON.stringify(adjustment));
    }
  });
});

describe('the customer, the split payment and the type of document', () => {
  it('needs a customer that is a customer of the group', async () => {
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ contactId: undefined }))), invalid(['contactId', 'required']));
    assert.equal((await create(g().sa, invoiceBody({ contactId: hex(supplier) }))).status, 422);
    assert.equal((await create(g().sa, invoiceBody({ contactId: hex(new ObjectId()) }))).status, 422);
    assert.equal(await documents().countDocuments(), 0);
  });

  it('turns the split payment on for a customer that has it, lets it be turned off, and refuses it for the others and for a private customer', async () => {
    const automatic = await create(g().sa, invoiceBody({ contactId: hex(publicBody) }));
    assert.equal(automatic.status, 201, JSON.stringify(automatic.body));
    assert.equal(automatic.body.data.xml.splitPayment, true);
    assert.equal((await stored(automatic.body.data.id))['XML'].FatturaElettronicaBody.DatiBeniServizi.DatiRiepilogo.EsigibilitaIVA, 'S');
    const shown = await preview(g().sa, invoiceBody({ contactId: hex(publicBody) }));
    assert.equal(shown.body.data.invoice.splitPayment, true);
    const off = await create(g().sa, invoiceBody({ contactId: hex(publicBody), splitPayment: false }));
    assert.deepEqual([off.status, off.body.data.xml.splitPayment], [201, false]);
    const forced = await create(g().sa, invoiceBody({ contactId: hex(publicBody), splitPayment: true }));
    assert.deepEqual([forced.status, forced.body.data.xml.splitPayment], [201, true]);
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ splitPayment: true }))), invalid(['splitPayment', 'notAllowed']));
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ contactId: hex(privateBuyer), splitPayment: true }))), invalid(['splitPayment', 'notAllowed']));
    const privateInvoice = await create(g().sa, invoiceBody({ contactId: hex(privateBuyer) }));
    assert.equal(privateInvoice.status, 201, JSON.stringify(privateInvoice.body));
    assert.deepEqual([privateInvoice.body.data.xml.splitPayment, (await stored(privateInvoice.body.data.id))['customerType']], [false, 1]);
  });

  it('takes the type of document from the list of the invoices and refuses the deferred invoice, which is made from the sales', async () => {
    const credit = await create(g().sa, invoiceBody({ documentType: 'TD02' }));
    assert.deepEqual([credit.status, credit.body.data.documentType, (await stored(credit.body.data.id))['fattura_elettronica'].tipo], [201, 'TD02', 'TD02']);
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ documentType: 'TD24' }))), invalid(['documentType', 'incorrect']));
    assert.equal((await create(g().sa, invoiceBody({ documentType: 'TD99' }))).status, 422);
  });

  it('refuses a date outside the window of the invoices, in the creation and in the preview', async () => {
    for (const date of ['2024-12-31T10:00:00.000Z', '2027-06-15T10:00:00.000Z']) {
      assert.deepEqual(failure(await create(g().sa, invoiceBody({ date }))), invalid(['date', 'outOfRange']));
      assert.deepEqual(failure(await preview(g().sa, invoiceBody({ date }))), invalid(['date', 'outOfRange']));
    }
    assert.equal((await create(g().sa, invoiceBody({ date: '2025-01-01T10:00:00.000Z' }))).status, 201);
    assert.deepEqual([await documents().countDocuments(), (await counters()).length], [1, 1]);
  });

  it('refuses the blocks of the other types', async () => {
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ orderStatus: 1 }))), invalid(['orderStatus', 'notAllowed']));
  });
});

describe('the electronic invoice and the send queue', () => {
  it('refuses a text the electronic invoice cannot carry, with the path of the element in the body of the invoice, and writes nothing', async () => {
    const reply = await create(g().sa, invoiceBody({ transport: { means: 'Furgone & Co' } }));
    assert.deepEqual(failure(reply), invalid(['xml.FatturaElettronicaBody.DatiGenerali.DatiTrasporto.MezzoTrasporto', 'incorrect']));
    assert.deepEqual(failure(await preview(g().sa, invoiceBody({ transport: { means: 'Furgone & Co' } }))), invalid(['xml.FatturaElettronicaBody.DatiGenerali.DatiTrasporto.MezzoTrasporto', 'incorrect']));
    assert.deepEqual([await documents().countDocuments(), await sales().countDocuments(), (await counters()).length], [0, 0, 0]);
  });

  it('queues the invoice through a hub that may carry the group, and the document, the sale and the queue say the same', async () => {
    const dealerId = await useHub();
    const shown = await preview(g().sa, invoiceBody());
    assert.deepEqual([shown.body.data.invoice.queued, shown.body.data.xml], [true, { buildable: true, issues: [] }]);
    const made = await create(g().sa, invoiceBody());
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const document = await stored(made.body.data.id);
    assert.deepEqual([document['fattura_elettronica'], document['sendStatus'], document['groupId']], [{ tipo: 'TD01', progressivo_invio: 1 }, 'queued', g().groupId]);
    const record = (await queue().findOne({ _id: document['_id'] }))!;
    assert.deepEqual([record['dealerId'], record['total'], record['number']], [dealerId, 30.5, 1]);
    assert.deepEqual([made.body.data.send.status, made.body.data.xml.issues], ['queued', []]);
  });

  it('refuses an invoice with errors that goes to the queue, names each anomaly, and makes nothing: no sale, no document, no number, no warehouse movement', async () => {
    await useHub();
    await common().collection('companies').updateOne({ _id: company }, { $set: { code: 'IT00743110158' } });
    const body = invoiceBody();
    const shown = await preview(g().sa, body);
    assert.equal(shown.status, 200);
    assert.ok(shown.body.data.xml.issues.some((issue: Document) => issue['severity'] === 'error'));
    const refused = await create(g().sa, body);
    assert.equal(refused.status, 422, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'VALIDATION_ERROR');
    assert.ok(refused.body.error.details.every((detail: Document) => typeof detail['field'] === 'string' && typeof detail['issue'] === 'string'));
    assert.deepEqual(refused.body.error.details.map((detail: Document) => detail['field']).sort(), shown.body.data.xml.issues.filter((issue: Document) => issue['severity'] === 'error').map((issue: Document) => issue['field']).sort());
    assert.deepEqual([await documents().countDocuments(), await sales().countDocuments(), await queue().countDocuments(), await stockOf(productA), await db().collection('warehouse').countDocuments(), (await counters()).length], [0, 0, 0, 50, 0, 0]);
    await common().collection('companies').updateOne({ _id: company }, { $set: { code: 'IT00743110157' } });
    const good = await create(g().sa, body);
    assert.deepEqual([good.status, good.body.data.number], [201, 1], 'the number was not consumed');
  });

  it('issues the invoice without a hub, whatever the anomalies of the file, and shows them in its detail', async () => {
    await common().collection('companies').updateOne({ _id: company }, { $set: { code: 'IT00743110158' } });
    const made = await create(g().sa, invoiceBody());
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.ok(made.body.data.xml.issues.some((issue: Document) => issue['severity'] === 'error'));
    // Nothing is queued, so the missing progressive of sending is not an anomaly: the file is built and judged on everything else.
    assert.equal(made.body.data.xml.buildable, true);
    assert.equal(made.body.data.xml.issues.some((issue: Document) => issue['code'] === 'MAPPING'), false);
    assert.equal(await queue().countDocuments(), 0);
    assert.deepEqual([await documents().countDocuments(), await sales().countDocuments()], [1, 1]);
  });

  it('does not queue with a hub of another dealer, and issues the invoice all the same', async () => {
    await setHub(`aruba__${hex(new ObjectId())}`);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { dealerId: new ObjectId() } });
    const shown = await preview(g().sa, invoiceBody());
    assert.equal(shown.body.data.invoice.queued, false);
    const made = await create(g().sa, invoiceBody());
    assert.deepEqual([made.status, (await stored(made.body.data.id))['sendStatus'], await queue().countDocuments()], [201, 'notQueued', 0]);
  });
});

describe('the warehouse of the invoice', () => {
  it('unloads like a sale with the storage and the rule of the body, and gives them back with the refund of the sale', async () => {
    const made = await create(g().sa, invoiceBody({ storageId: hex(secondStorage), warehouseRuleId: 'd2' }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const sale = await saleOf(made.body.data.id);
    assert.deepEqual([(await stored(made.body.data.id))['storageId'], sale['floodCloud'].warehouse], [secondStorage, { storageId: secondStorage, ruleId: 'd2' }]);
    assert.equal(await stockOf(productA, secondStorage), -2);
    assert.equal(await stockOf(productA, cashStorage), 50);
    const movement = await db().collection('warehouse').findOne({ saleId: sale['_id'] });
    assert.deepEqual([movement!['storageId'], movement!['rule'].id], [secondStorage, 'd2']);
  });

  it('refuses a storage that is not one of the point of sale and a rule that is not an unload rule, and writes nothing', async () => {
    for (const overrides of [{ storageId: hex(new ObjectId()) }, { warehouseRuleId: 'l1' }, { warehouseRuleId: 'nope' }]) {
      assert.equal((await create(g().sa, invoiceBody(overrides))).status, 422, JSON.stringify(overrides));
    }
    assert.deepEqual([await documents().countDocuments(), await sales().countDocuments(), (await counters()).length], [0, 0, 0]);
  });

  it('moves nothing, and ignores the storage and the rule, when the group does not have the module', async () => {
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    const made = await create(g().sa, invoiceBody({ storageId: hex(new ObjectId()), warehouseRuleId: 'nope' }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual([await stockOf(productA), await db().collection('warehouse').countDocuments()], [50, 0]);
  });
});

describe('the invoice is fiscal: no deletion by the routes of the documents, and a change only while it has not reached the SdI', () => {
  it('answers 409 for the deletion of an invoice written by hand, and for the replacement of one that the provider or the SdI may have', async () => {
    const made = await create(g().sa, invoiceBody());
    const id = made.body.data.id;
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { sendStatus: 'accepted' } });
    const read = await call(g().sa, 'GET', `${base()}/${id}`);
    assert.deepEqual(failure(await call(g().sa, 'PUT', `${base()}/${id}`, invoiceBody(), { 'if-match': tagOf(read) })), [409, 'CONFLICT', [{ field: 'sendStatus', issue: 'notResendable' }]]);
    assert.deepEqual(failure(await call(g().sa, 'DELETE', `${base()}/${id}`, undefined, { 'if-match': tagOf(read) })).slice(0, 2), [409, 'CONFLICT']);
    assert.equal(await documents().countDocuments(), 1);
  });
});
