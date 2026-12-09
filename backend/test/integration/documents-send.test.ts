import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { invoiceDocument } from '../helpers/documents.ts';
import { isWithdrawable, queueRecordStateOf, withdrawFilter } from '../../src/db/queue-record-rules.ts';
import { legacyCompany } from '../helpers/contacts.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import { createNumberingIndexGuard } from '../../src/modules/document-numbering/numbering.indexes.ts';
import { createNumberingService } from '../../src/modules/document-numbering/numbering.service.ts';
import { createDocumentsSendService } from '../../src/modules/documents/documents.send.service.ts';
import type { DocumentsSendDeps } from '../../src/modules/documents/documents.send.service.ts';
import { createDocumentsRepository } from '../../src/modules/documents/documents.repository.ts';
import { createInvoiceRepository } from '../../src/modules/sales/sales.invoice.repository.ts';
import { createDocumentsWriteRepository } from '../../src/modules/documents/documents.write.repository.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { SALES_WAREHOUSE_RULES } from '../helpers/store-sales.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** Sending a fiscal document again and handling it by hand (step DOC4c) over a real MongoDB, with the worker of the e-invoicing simulated by the fields it writes on the document and on its record in the queue. */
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

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Step DOC4c: sending a fiscal document again and handling it by hand.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------

const idOf = (value: string) => new ObjectId(value);
const invoiceDocumentOf = (values: Record<string, unknown>): Document => invoiceDocument({ _id: new ObjectId(), companyId: company, placeId: place, 'counterpart._id': buyer, ...values });
const queueOf = (id: string) => queue().findOne({ _id: idOf(id) });
const tagNow = async (id: string): Promise<string> => tagOf(await call(g().sa, 'GET', `${base()}/${id}`));
const resend = (actor: ObjectId, id: string, tag: string | null, path = base()) => call(actor, 'POST', `${path}/${id}/resend`, undefined, tag === null ? {} : { 'if-match': tag });
const manual = (actor: ObjectId, id: string, tag: string | null, path = base()) => call(actor, 'POST', `${path}/${id}/manual`, undefined, tag === null ? {} : { 'if-match': tag });
const past = () => new Date(Date.now() - 600_000);
const future = () => new Date(Date.now() + 600_000);
/** What the e-invoicing worker keeps in the `worker` of a record. */
const workerOf = (state: string | null, lease: Date | null = past()): Document => ({ ...(state === null ? {} : { state }), epoch: 1, ...(lease === null ? {} : { leaseUntil: lease }), attempts: 1 });
const REJECTED = { errorCode: 'SDI_REJECTED', errorDescription: 'Fattura scartata dal SdI' };

/** An invoice that goes to the queue (a hub), or one that does not. */
async function madeInvoice(hub = true): Promise<string> {
  if (hub) {
    await useHub();
  }
  const reply = await create(g().sa, invoiceBody());
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.id;
}

/** What the worker did to a document: the state of sending of the document and the fields of its record in the queue (`null` removes the record). */
async function workerDid(id: string, status: string | null, record: Document | null): Promise<void> {
  await documents().updateOne({ _id: idOf(id) }, { $set: { sendStatus: status } });
  if (record === null) {
    await queue().deleteOne({ _id: idOf(id) });
  } else {
    await queue().replaceOne({ _id: idOf(id) }, { ...(await queueOf(id)), ...record }, { upsert: false });
  }
}

/** A record the worker has not touched: as this backend wrote it, with the fields a worker adds removed. */
async function untouched(id: string): Promise<void> {
  await queue().updateOne({ _id: idOf(id) }, { $unset: { worker: '', error: '', hubId: '', sent: '' } });
}

const operationsOf = (document: Document): string[] => (document['floodCloud'].operations as Document[]).map((operation) => operation['kind'] as string);

describe('sending an invoice again', () => {
  it('sends again an invoice the worker refused: the same document with the customer as it is now, the same number and progressive, a new record', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION', errorDescription: '1 errore di validazione' } });
    await db().collection('contacts').updateOne({ _id: buyer }, { $set: { companyName: 'Acme Nuova Srl' } });
    const before = await stored(id);
    const mark = world.office.activity.entries.length;
    const reply = await resend(g().sa, id, await tagNow(id));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.match(tagOf(reply), /^W\/"[A-Za-z0-9_-]{43}"$/);
    assert.deepEqual([reply.body.data.send.status, reply.body.data.counterpart.companyName, reply.body.data.send.progressive, reply.body.data.number], ['queued', 'Acme Nuova Srl', '1', 1]);
    const after = await stored(id);
    assert.deepEqual([after['sendStatus'], after['number'], after['fattura_elettronica'], after['date'], after['total'], after['saleId'], after['groupId']], ['queued', before['number'], before['fattura_elettronica'], before['date'], before['total'], before['saleId'], g().groupId]);
    assert.ok(after['updateDate'] instanceof Date);
    assert.equal(after['floodCloud'].revision, (before['floodCloud']?.revision ?? 0) + 1);
    assert.equal(operationsOf(after).at(-1), 'resend');
    const record = (await queueOf(id))!;
    assert.deepEqual([record['worker'], record['error'], record['hubId'], record['sent'], record['sendStatus'], record['counterpart'].companyName, record['sale']._id, record['groupId']], [undefined, undefined, undefined, undefined, null, 'Acme Nuova Srl', after['saleId'], g().groupId]);
    assert.equal(await queue().countDocuments({ _id: idOf(id) }), 1);
    const entry = events(mark).find((candidate) => candidate.action === 'document.resent')!;
    assert.deepEqual([entry.actor.id, entry.resource!.id, entry.metadata], [g().sa, id, { documentType: 'invoice', number: '1', fields: 'contact', previousStatus: 'validationError' }]);
    // The same version cannot be sent again: it is `queued` now.
    assert.equal((await resend(g().sa, id, tagOf(reply))).status, 409);
  });

  it('sends again from every state that never reached the SdI, whatever the record the worker left', async () => {
    const cases: Array<[string, string | null, Document | null]> = [
      ['rejected by the SdI', 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED }],
      ['refused by the provider after the upload', 'processingError', { worker: workerOf('done'), hubId: 'H1', sent: true, error: { errorCode: 'PROCESSING_ERROR' } }],
      ['refused by the provider at the upload', 'processingError', { worker: workerOf('failed'), error: { errorCode: 'E1' } }],
      ['the record the legacy engine refused before the upload', 'processingError', { error: { errorCode: '0001' } }],
      ['a record the worker gave up on before the upload', 'notQueued', { worker: workerOf('claimed') }],
      ['no record at all', 'rejected', null],
    ];
    for (const [label, status, record] of cases) {
      await resetData();
      const id = await madeInvoice();
      if (record !== null || status !== 'notQueued') {
        await workerDid(id, status, record);
      } else {
        await untouched(id);
        await documents().updateOne({ _id: idOf(id) }, { $set: { sendStatus: 'notQueued' } });
      }
      const reply = await resend(g().sa, id, await tagNow(id));
      assert.equal(reply.status, 200, `${label}: ${JSON.stringify(reply.body)}`);
      const record2 = (await queueOf(id))!;
      assert.deepEqual([(await stored(id))['sendStatus'], record2['worker'], record2['error'], record2['hubId']], ['queued', undefined, undefined, undefined], label);
    }
  });

  it('sends again an invoice that never went out once a hub is configured: it takes a progressive of sending, the company as it is now, and goes to the queue', async () => {
    const id = await madeInvoice(false);
    const first = await stored(id);
    assert.deepEqual([first['sendStatus'], first['fattura_elettronica'].progressivo_invio, first['groupId'], first['company'].fattura_elettronica.hub, await queue().countDocuments()], [null, null, undefined, null, 0]);
    // Without a hub there is nowhere to send it.
    assert.deepEqual(failure(await resend(g().sa, id, await tagNow(id))), [409, 'CONFLICT', [{ field: 'company', issue: 'noHub' }]]);
    assert.deepEqual([(await stored(id))['sendStatus'], await db().collection('document_counters').countDocuments({ series: '_sendProgressive' })], [null, 0]);
    await useHub();
    const mark = world.office.activity.entries.length;
    const reply = await resend(g().sa, id, await tagNow(id));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const after = await stored(id);
    assert.deepEqual([after['sendStatus'], after['fattura_elettronica'], after['groupId'], after['company'].fattura_elettronica.hub], ['queued', { tipo: 'TD01', progressivo_invio: 1 }, g().groupId, 'aruba']);
    assert.equal(await queue().countDocuments({ _id: idOf(id) }), 1);
    assert.equal(events(mark).find((candidate) => candidate.action === 'document.resent')!.metadata!['fields'], 'company,progressive');
  });

  it('refuses the states the SdI or the provider may already have, the invoice handled by hand, and the documents that are not invoices; nothing changes', async () => {
    const id = await madeInvoice();
    const refusals: Array<[string, string]> = [['queued', 'notResendable'], ['takingCharge', 'notResendable'], ['sent', 'notResendable'], ['delivered', 'notResendable'], ['notDelivered', 'notResendable'], ['deliveryImpossible', 'notResendable'], ['accepted', 'notResendable'], ['effectiveDate', 'notResendable'], ['refused', 'notResendable'], ['manually', 'manually']];
    for (const [status, issue] of refusals) {
      await documents().updateOne({ _id: idOf(id) }, { $set: { sendStatus: status } });
      const mark = world.office.activity.entries.length;
      assert.deepEqual(failure(await resend(g().sa, id, await tagNow(id))), [409, 'CONFLICT', [{ field: 'sendStatus', issue }]], status);
      assert.equal(events(mark).length, 0);
    }
    assert.equal(await queue().countDocuments({ _id: idOf(id) }), 1);
    const delivery = invoiceDocumentOf({ type: 'delivery', sendStatus: undefined, fattura_elettronica: undefined });
    const noSale = invoiceDocumentOf({ sendStatus: 'rejected' });
    await documents().insertMany([delivery, noSale]);
    for (const document of [delivery]) {
      assert.deepEqual(failure(await resend(g().sa, hex(document['_id']), await tagNow(hex(document['_id'])))), [409, 'CONFLICT', [{ field: 'type', issue: 'notAllowed' }]], document['type']);
    }
    assert.deepEqual(failure(await resend(g().sa, hex(noSale['_id']), await tagNow(hex(noSale['_id'])))), [409, 'CONFLICT', [{ field: 'saleId', issue: 'missing' }]]);
  });

  it('refuses a company without a hub, a hub of another dealer, a sale that is gone or that is not fiscal, and a document without a place; nothing changes', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    const before = await stored(id);
    const attempt = async () => failure(await resend(g().sa, id, await tagNow(id)));
    await setHub(null);
    assert.deepEqual(await attempt(), [409, 'CONFLICT', [{ field: 'company', issue: 'noHub' }]]);
    await setHub(`aruba__${hex(new ObjectId())}`);
    assert.deepEqual(await attempt(), [409, 'CONFLICT', [{ field: 'company', issue: 'hubMismatch' }]]);
    await setHub('aruba');
    const sale = await saleOf(id);
    await sales().updateOne({ _id: sale['_id'] }, { $set: { sType: true } });
    // A sale that is not fiscal is refused as a missing one: the refusal does not reveal it.
    assert.deepEqual(await attempt(), [409, 'CONFLICT', [{ field: 'saleId', issue: 'missing' }]]);
    await sales().deleteOne({ _id: sale['_id'] });
    assert.deepEqual(await attempt(), [409, 'CONFLICT', [{ field: 'saleId', issue: 'missing' }]]);
    const copy = (await common().collection('companies').findOne({ _id: company }))!;
    await common().collection('companies').deleteOne({ _id: company });
    assert.deepEqual(await attempt(), [409, 'CONFLICT', [{ field: 'company', issue: 'missing' }]]);
    await common().collection('companies').insertOne(copy);
    await documents().updateOne({ _id: idOf(id) }, { $set: { companyId: 'not-an-id' } });
    assert.deepEqual(await attempt(), [409, 'CONFLICT', [{ field: 'company', issue: 'missing' }]]);
    await documents().updateOne({ _id: idOf(id) }, { $set: { companyId: company } });
    assert.deepEqual([(await stored(id))['updateDate'], (await stored(id))['sendStatus'], (await queueOf(id))!['error']], [before['updateDate'], 'rejected', REJECTED]);
  });

  it('does not touch a record the worker holds or that may be at the provider: 409, the document and the record exactly as they were', async () => {
    const held: Array<[string, Document]> = [
      ['claimed, the lease running', { worker: workerOf('claimed', future()) }],
      ['uploading, the lease over: the file may have gone out', { worker: workerOf('uploading') }],
      ['uploading, no lease', { worker: workerOf('uploading', null) }],
      ['uploaded: the worker asks the provider about it', { worker: workerOf('uploaded'), hubId: 'H1', sent: true }],
      ['review without a hub id: a file that may have been sent', { worker: workerOf('review') }],
      ['review with a hub id: stopped, but the file is there', { worker: workerOf('review'), hubId: 'H1', sent: true }],
      ['finished with the lease running', { worker: workerOf('done', future()), hubId: 'H1', sent: true, error: REJECTED }],
      ['a worker of a state nobody knows', { worker: workerOf(null) }],
      ['claimed with the lease over, but at the provider', { worker: workerOf('claimed'), hubId: 'H1', sent: true }],
      ['a record of the legacy engine in flight', { hubId: 'H1', sent: true }],
      ['a record of the legacy engine with an error, at the provider: it still asks about it', { hubId: 'H1', sent: true, error: REJECTED }],
      ['a record the legacy engine uploads again after the rate limit', { error: { errorCode: '0099' } }],
      ['a record nobody claimed yet: the legacy engine may be uploading it', {}],
    ];
    for (const [label, record] of held) {
      await resetData();
      const id = await madeInvoice();
      await workerDid(id, 'notQueued', record);
      const document = await stored(id);
      const kept = await queueOf(id);
      assert.deepEqual(failure(await resend(g().sa, id, await tagNow(id))), [409, 'CONFLICT', [{ field: 'queue', issue: 'inFlight' }]], label);
      assert.deepEqual([await stored(id), await queueOf(id), await db().collection('document_counters').countDocuments({ series: '_sendProgressive' })], [document, kept, 1], label);
    }
  });

  it('validates the electronic invoice as the worker will: errors refuse the resend and change nothing', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    await common().collection('companies').updateOne({ _id: company }, { $set: { code: 'IT00743110158' } });
    const document = await stored(id);
    const kept = await queueOf(id);
    const reply = await resend(g().sa, id, await tagNow(id));
    assert.equal(reply.status, 422, JSON.stringify(reply.body));
    assert.ok(reply.body.error.details.every((detail: Document) => typeof detail['field'] === 'string' && typeof detail['issue'] === 'string'));
    assert.deepEqual([await stored(id), await queueOf(id)], [document, kept]);
    await common().collection('companies').updateOne({ _id: company }, { $set: { code: 'IT00743110157' } });
  });

  it('needs the version it read, and two requests at once send it once', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const tag = await tagNow(id);
    assert.deepEqual(failure(await resend(g().sa, id, null)), invalid(['If-Match', 'required']));
    assert.deepEqual(failure(await resend(g().sa, id, 'nope')), invalid(['If-Match', 'format']));
    assert.equal((await resend(g().sa, id, `W/"${'a'.repeat(43)}"`)).status, 412);
    const replies = await Promise.all([resend(g().sa, id, tag), resend(g().sa, id, tag), resend(g().sa, id, tag)]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 412, 412]);
    assert.equal(await queue().countDocuments({ _id: idOf(id) }), 1);
    const after = await stored(id);
    assert.deepEqual([after['sendStatus'], operationsOf(after).filter((kind) => kind === 'resend').length], ['queued', 1]);
    assert.equal((await resend(g().sa, id, tag)).status, 412, 'the version it read is not the one it has now');
  });

  it('follows documents.w and the perimeter of the role, with one answer for every other case', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const tag = await tagNow(id);
    const path = `${base()}/${id}/resend`;
    assert.equal((await resend(reader, id, tag)).status, 403);
    assert.equal((await world.office.call('POST', path, undefined, undefined, { 'if-match': tag })).status, 401);
    assert.equal((await world.asStore((await world.activate(place)).key, 'POST', path, undefined, { 'if-match': tag })).status, 403);
    assert.equal((await call(g(1).sa, 'POST', path, undefined, { 'if-match': tag })).status, 404);
    for (const actor of [caOther, paOther]) {
      assert.equal((await resend(actor, id, tag)).status, 404, String(actor));
    }
    assert.equal((await resend(g().ca, id, tag)).status, 200);
    const again = await madeInvoice();
    await workerDid(again, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    assert.equal((await resend(writer, again, await tagNow(again))).status, 200, 'documents.w alone is enough');
  });
});

describe('handling a document by hand', () => {
  it('marks as handled by hand and takes the record out, when the worker has nothing more to do with it', async () => {
    const cases: Array<[string, string | null, Document | null]> = [
      ['an invoice that never went out', null, null],
      ['queued, not claimed', 'queued', {}],
      ['queued, the claim given up', 'queued', { worker: workerOf('claimed') }],
      ['failed', 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } }],
      ['rejected', 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED }],
      ['refused', 'refused', { worker: workerOf('done'), hubId: 'H1', sent: true, error: { errorCode: 'REFUSED' } }],
      ['stopped for a manual check', 'sent', { worker: workerOf('review'), hubId: 'H1', sent: true }],
      ['finished: the worker removed the record', 'accepted', null],
      ['an error of the legacy engine', 'rejected', { hubId: 'H1', sent: true, error: REJECTED }],
    ];
    for (const [label, status, record] of cases) {
      await resetData();
      const id = await madeInvoice(status !== null);
      if (status !== null) {
        if (record === null) {
          await workerDid(id, status, null);
        } else if (Object.keys(record).length === 0) {
          await untouched(id);
        } else {
          await workerDid(id, status, record);
        }
      }
      const mark = world.office.activity.entries.length;
      const before = await stored(id);
      const reply = await manual(g().sa, id, await tagNow(id));
      assert.equal(reply.status, 200, `${label}: ${JSON.stringify(reply.body)}`);
      assert.deepEqual([reply.body.data.send.status, (await stored(id))['sendStatus'], await queueOf(id)], ['manually', 'manually', null], label);
      assert.equal(operationsOf(await stored(id)).at(-1), 'manual');
      assert.equal((await stored(id))['floodCloud'].revision, (before['floodCloud']?.revision ?? 0) + 1);
      const entry = events(mark).find((candidate) => candidate.action === 'document.manual')!;
      assert.deepEqual(entry.metadata, { documentType: 'invoice', number: '1', previousStatus: status ?? 'none' }, label);
    }
  });

  it('does not touch a record the worker holds or that may be at the provider: 409, the document and the record exactly as they were', async () => {
    const held: Array<[string, string, Document]> = [
      ['claimed, the lease running', 'queued', { worker: workerOf('claimed', future()) }],
      ['uploading', 'queued', { worker: workerOf('uploading') }],
      ['uploaded', 'takingCharge', { worker: workerOf('uploaded'), hubId: 'H1', sent: true }],
      ['review without a hub id', 'queued', { worker: workerOf('review') }],
      ['finished, the lease running', 'rejected', { worker: workerOf('done', future()), hubId: 'H1', sent: true, error: REJECTED }],
    ];
    for (const [label, status, record] of held) {
      await resetData();
      const id = await madeInvoice();
      await workerDid(id, status, record);
      const document = await stored(id);
      const kept = await queueOf(id);
      assert.deepEqual(failure(await manual(g().sa, id, await tagNow(id))), [409, 'CONFLICT', [{ field: 'queue', issue: 'inFlight' }]], label);
      assert.deepEqual([await stored(id), await queueOf(id)], [document, kept], label);
    }
  });

  it('is idempotent, needs the version it read, and is for fiscal documents only; the credit note may be handled by hand', async () => {
    const id = await madeInvoice(false);
    assert.deepEqual(failure(await manual(g().sa, id, null)), invalid(['If-Match', 'required']));
    assert.equal((await manual(g().sa, id, `W/"${'a'.repeat(43)}"`)).status, 412);
    const mark = world.office.activity.entries.length;
    const done = await manual(g().sa, id, await tagNow(id));
    assert.equal(done.status, 200);
    const document = await stored(id);
    const again = await manual(g().sa, id, tagOf(done));
    assert.deepEqual([again.status, again.body, events(mark).filter((entry) => entry.action === 'document.manual').length, await stored(id)], [200, done.body, 1, document]);
    assert.equal((await manual(g().sa, id, `W/"${'a'.repeat(43)}"`)).status, 412);
    assert.deepEqual(failure(await resend(g().sa, id, tagOf(done))), [409, 'CONFLICT', [{ field: 'sendStatus', issue: 'manually' }]]);
    const note = invoiceDocumentOf({ type: 'credit-note', sendStatus: 'rejected' });
    const delivery = invoiceDocumentOf({ type: 'delivery', sendStatus: undefined, fattura_elettronica: undefined });
    await documents().insertMany([note, delivery]);
    assert.deepEqual(failure(await manual(g().sa, hex(delivery['_id']), await tagNow(hex(delivery['_id'])))), [409, 'CONFLICT', [{ field: 'type', issue: 'notFiscal' }]]);
    const handled = await manual(g().sa, hex(note['_id']), await tagNow(hex(note['_id'])));
    assert.deepEqual([handled.status, handled.body.data.send.status], [200, 'manually']);
  });

  it('two requests at once do it once, and the permissions are the ones of the writes', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const tag = await tagNow(id);
    assert.equal((await manual(reader, id, tag)).status, 403);
    assert.equal((await call(g(1).sa, 'POST', `${base()}/${id}/manual`, undefined, { 'if-match': tag })).status, 404);
    assert.equal((await manual(caOther, id, tag)).status, 404);
    const replies = await Promise.all([manual(g().sa, id, tag), manual(g().sa, id, tag)]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 412]);
    assert.equal(operationsOf(await stored(id)).filter((kind) => kind === 'manual').length, 1);
  });
});

describe('what the detail offers', () => {
  const actionsOf = async (id: string) => (await call(g().sa, 'GET', `${base()}/${id}`)).body.data.actions;

  it('says what can be done with the document in every state of the sending, so the screen does not have to know the machine', async () => {
    const cases: Array<[string, string | null, Document | null, { resend: boolean; edit: boolean; manual: boolean }]> = [
      ['queued, waiting for the worker', 'queued', {}, { resend: false, edit: false, manual: true }],
      ['claimed by the worker', 'queued', { worker: workerOf('claimed', future()) }, { resend: false, edit: false, manual: false }],
      ['refused by validation', 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } }, { resend: true, edit: true, manual: true }],
      ['rejected by the SdI', 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED }, { resend: true, edit: true, manual: true }],
      ['refused by the customer', 'refused', { worker: workerOf('done'), hubId: 'H1', sent: true, error: { errorCode: 'REFUSED' } }, { resend: false, edit: false, manual: true }],
      ['asked to the provider', 'takingCharge', { worker: workerOf('uploaded'), hubId: 'H1', sent: true }, { resend: false, edit: false, manual: false }],
      ['a check by hand', 'sent', { worker: workerOf('review'), hubId: 'H1', sent: true }, { resend: false, edit: false, manual: true }],
      ['accepted, the record removed', 'accepted', null, { resend: false, edit: false, manual: true }],
      ['handled by hand', 'manually', null, { resend: false, edit: false, manual: false }],
    ];
    for (const [label, status, record, expected] of cases) {
      await resetData();
      const id = await madeInvoice();
      if (record !== null && Object.keys(record).length === 0) {
        await untouched(id);
      } else {
        await workerDid(id, status, record);
      }
      assert.deepEqual(await actionsOf(id), { ...expected, logistaExport: false, stockLoad: false }, label);
    }
    await resetData();
    const never = await madeInvoice(false);
    assert.deepEqual(await actionsOf(never), { resend: true, edit: true, manual: true, logistaExport: false, stockLoad: false });
    const note = invoiceDocumentOf({ type: 'credit-note', sendStatus: 'rejected' });
    const delivery = invoiceDocumentOf({ type: 'delivery', sendStatus: undefined, fattura_elettronica: undefined });
    await documents().insertMany([note, delivery]);
    assert.deepEqual([await actionsOf(hex(note['_id'])), await actionsOf(hex(delivery['_id']))], [{ resend: true, edit: true, manual: true, logistaExport: false, stockLoad: false }, null]);
  });
});

describe('the rules of the record of the queue', () => {
  it('say in Mongo and in memory the same thing, for every shape of record the worker and the legacy engine leave', async () => {
    const collection = queue();
    await collection.deleteMany({});
    const now = new Date();
    const shapes: Document[] = [];
    for (const hubId of [undefined, 'H1']) {
      for (const sent of [undefined, true]) {
        for (const error of [undefined, null, { errorCode: 'X' }, { errorCode: '0099' }, 'text']) {
          const lease: Array<Date | null | undefined> = [undefined, null, past(), future(), new Date(now.getTime())];
          const workers: Array<Document | undefined> = [undefined, ...['claimed', 'uploading', 'uploaded', 'failed', 'done', 'review', 'other'].flatMap((state) => lease.map((leaseUntil) => ({ state, ...(leaseUntil === undefined ? {} : { leaseUntil }) }))), {}];
          for (const worker of workers) {
            shapes.push({ _id: new ObjectId(), groupId: g().groupId, ...(hubId === undefined ? {} : { hubId }), ...(sent === undefined ? {} : { sent }), ...(error === undefined ? {} : { error }), ...(worker === undefined ? {} : { worker }) });
          }
        }
      }
    }
    await collection.insertMany(shapes);
    let allowed = 0;
    for (const mode of ['resend', 'manual'] as const) {
      for (const shape of shapes) {
        const inMongo = (await collection.countDocuments(withdrawFilter(shape['_id'], mode, now))) === 1;
        assert.equal(inMongo, isWithdrawable(queueRecordStateOf(shape), mode, now), JSON.stringify({ mode, shape }));
        allowed += inMongo ? 1 : 0;
      }
    }
    assert.ok(allowed > 100 && allowed < shapes.length * 2, String(allowed));
    assert.equal(isWithdrawable(null, 'resend', now), true);
    await collection.deleteMany({});
  });

  it('takes a record out only when it is free, and says why not: removed, absent or busy', async () => {
    const inbox = ctx.databases.queueInbox();
    const free = new ObjectId();
    const held = new ObjectId();
    const waiting = new ObjectId();
    await queue().insertMany([{ _id: free, groupId: g().groupId, error: { errorCode: '0001' } }, { _id: held, groupId: g().groupId, worker: workerOf('claimed', future()) }, { _id: waiting, groupId: g().groupId }]);
    assert.deepEqual([await inbox.withdraw(free, 'resend', new Date()), await inbox.withdraw(free, 'resend', new Date()), await inbox.withdraw(held, 'manual', new Date()), await inbox.withdraw(held, 'manual', new Date(Date.now() + 1_200_000))], ['removed', 'absent', 'busy', 'removed']);
    // A record nobody claimed is sent again only by its consumer (the legacy engine reads it without a claim), but may be handled by hand.
    assert.deepEqual([await inbox.withdraw(waiting, 'resend', new Date()), await inbox.withdraw(waiting, 'manual', new Date())], ['busy', 'removed']);
  });
});


/** The send service over the real databases, with what a test replaces. */
async function service(overrides: Partial<DocumentsSendDeps> = {}) {
  const logs = memoryLogger();
  const activity = memoryActivityLog();
  const caller = principalOf('SA', { groupId: g().groupId });
  const access = (await accessFor(caller, g().groupId))! as GroupAccess;
  const guard = createNumberingIndexGuard(ctx.databases, logs.logger);
  const instance = createDocumentsSendService({
    databases: ctx.databases,
    sales: createDocumentsRepository(ctx.databases),
    reader: { versioned: async (_principal, _access, id) => ({ document: (await documents().findOne({ _id: id }))!, detail: {} as never, etag: 'W/"t"' }) },
    numbering: createNumberingService({ databases: ctx.databases, indexes: guard, now: () => Date.now() }),
    numberingOver: (joined) => createNumberingService({ databases: joined, nested: true, indexes: guard, now: () => Date.now() }),
    preparer: { prepare: () => Promise.reject(new Error('not used')) },
    salesWrite: { reviseInvoice: () => Promise.reject(new Error('not used')) },
    activityLog: activity,
    logger: logs.logger,
    now: () => Date.now(),
    ...overrides,
  });
  const client = { requestId: 'req-1', ip: '10.0.0.1', userAgent: null };
  return { instance, caller, access, logs, activity, client, guard, resend: (id: string) => instance.resend(caller, access, idOf(id), 't', client), manual: (id: string) => instance.markManual(caller, access, idOf(id), 't', client) };
}
describe('the send of a document when something under it fails', () => {
  const failed = async (hub = true): Promise<string> => {
    const id = await madeInvoice(hub);
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    return id;
  };

  it('leaves the document `notQueued` when the queue refuses the record, and it can be sent again; a log without data', async () => {
    const real = ctx.databases;
    let down = true;
    const { resend, logs, activity } = await service({ databases: { ...real, queueInbox: () => (down ? { ...real.queueInbox(), enqueue: () => Promise.reject(new Error('queue down')) } : real.queueInbox()) } });
    const id = await failed();
    await resend(id);
    assert.deepEqual([(await stored(id))['sendStatus'], await queueOf(id)], ['notQueued', null]);
    assert.ok(logs.lines.some((line) => /handing an invoice to the send queue failed/.test(line)));
    assert.deepEqual(activity.entries.map((entry) => [entry.action, entry.ip]), [['document.resent', '10.0.0.1']]);
    down = false;
    await resend(id);
    assert.deepEqual([(await stored(id))['sendStatus'], (await queueOf(id))!['sendStatus']], ['queued', null]);
  });

  it('keeps the record in the queue when only the move to `queued` fails: the worker moves the state itself', async () => {
    const { resend, logs } = await service({ invoicesOver: (joined) => ({ ...createInvoiceRepository(joined), moveSendStatus: () => Promise.reject(new Error('down')) }) });
    const id = await failed();
    await resend(id);
    assert.deepEqual([(await stored(id))['sendStatus'], (await queueOf(id)) !== null], ['notQueued', true]);
    assert.ok(logs.lines.some((line) => /marking an invoice as queued failed/.test(line)));
  });

  it('never fails for the activity log, and does not ask for an IP that is not there', async () => {
    const logs = memoryLogger();
    const { resend, manual } = await service({ activityLog: { record: () => Promise.reject(new Error('log down')) }, logger: logs.logger });
    const id = await failed();
    await resend(id);
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    await manual(id);
    assert.deepEqual([(await stored(id))['sendStatus'], logs.lines.filter((line) => /recording the activity of a document failed/.test(line)).length], ['manually', 2]);
    const quiet = await service();
    const other = await failed();
    await quiet.instance.resend(quiet.caller, quiet.access, idOf(other), 't', { requestId: 'r', ip: null, userAgent: null });
    assert.equal('ip' in quiet.activity.entries[0]!, false);
  });

  it('says 503 when the counters cannot be had, and refuses a document that has no place or no date to take a progressive for', async () => {
    const down = await service({ numbering: { ensureIndexes: () => Promise.reject(new Error('no index')), dateOf: () => Promise.reject(new Error('not used')) } });
    const id = await madeInvoice(false);
    await useHub();
    await assert.rejects(() => down.resend(id), (error: Error & { code?: string }) => error.code === 'SERVICE_UNAVAILABLE');
    assert.ok(down.logs.lines.some((line) => /indexes of the numbering of the documents are not available/.test(line)));
    const ok = await service();
    await documents().updateOne({ _id: idOf(id) }, { $unset: { placeId: '' } });
    await assert.rejects(() => ok.resend(id), (error: Error & { details?: unknown }) => JSON.stringify(error.details) === JSON.stringify([{ field: 'document', issue: 'incomplete' }]));
    await documents().updateOne({ _id: idOf(id) }, { $set: { placeId: place, date: '2026-06-15' } });
    await assert.rejects(() => ok.resend(id), (error: Error & { details?: unknown }) => JSON.stringify(error.details) === JSON.stringify([{ field: 'document', issue: 'incomplete' }]));
    assert.equal(await db().collection('document_counters').countDocuments({ series: '_sendProgressive' }), 0);
  });

  it('answers 412 when the document changed between the read and the write, and undoes everything', async () => {
    const lost = { repositoryOver: (joined: Parameters<NonNullable<DocumentsSendDeps['repositoryOver']>>[0]) => ({ ...createDocumentsWriteRepository(joined), update: () => Promise.resolve(false) }) };
    const { resend, manual } = await service(lost);
    const id = await failed();
    const document = await stored(id);
    const kept = await queueOf(id);
    for (const attempt of [resend, manual]) {
      await assert.rejects(() => attempt(id), (error: Error & { code?: string }) => error.code === 'PRECONDITION_FAILED');
    }
    assert.deepEqual([await stored(id), await queueOf(id)], [document, kept]);
  });

  it('keeps the copy of the customer the invoice has when the customer has no id or is gone', async () => {
    const { resend } = await service();
    for (const prepare of [async (id: string) => documents().updateOne({ _id: idOf(id) }, { $unset: { 'counterpart._id': '' } }), async (id: string) => documents().updateOne({ _id: idOf(id) }, { $set: { 'counterpart._id': new ObjectId() } })]) {
      const id = await failed();
      await prepare(id);
      const before = (await stored(id))['counterpart'];
      await resend(id);
      assert.deepEqual((await stored(id))['counterpart'], before);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Step DOC4c: changing an invoice that was refused or never went out, and sending it again (`PUT`).
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------

const change = (actor: ObjectId, id: string, tag: string | null, payload: unknown, path = base()) => call(actor, 'PUT', `${path}/${id}`, payload, tag === null ? {} : { 'if-match': tag });
const movementsOf = (id: string) => db().collection('warehouse').find({ 'origin.id': idOf(id) }).toArray();
const aAndB = () => [{ productId: hex(productA), qt: 5 }, { productId: hex(productB), qt: 1 }];

describe('changing an invoice and sending it again', () => {
  it('replaces the lines and the totals of the same sale, moves the warehouse by the difference only, and sends it again with the same number and progressive', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    const before = await stored(id);
    const saleBefore = await saleOf(id);
    assert.deepEqual([await stockOf(productA), await stockOf(productB)], [48, 20]);
    const mark = world.office.activity.entries.length;
    const reply = await change(g().sa, id, await tagNow(id), invoiceBody({ lines: aAndB() }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.match(tagOf(reply), /^W\/"[A-Za-z0-9_-]{43}"$/);
    // The same sale and the same document, the number and the progressive as they were, with the new lines and totals; only the difference moved the warehouse.
    assert.deepEqual([await sales().countDocuments(), await documents().countDocuments()], [1, 1]);
    const after = await stored(id);
    const saleAfter = await saleOf(id);
    assert.deepEqual([after['saleId'], saleAfter['_id'], after['number'], after['fattura_elettronica'], after['sendStatus'], after['groupId']], [before['saleId'], saleBefore['_id'], before['number'], before['fattura_elettronica'], 'queued', g().groupId]);
    assert.deepEqual([after['records'].length, saleAfter['products'].length, after['total'], saleAfter['finalTotalCheckout'], reply.body.data.totals.total], [2, 2, 64.66, 64.66, 64.66]);
    assert.deepEqual([await stockOf(productA), await stockOf(productB)], [45, 19]);
    assert.equal(saleAfter['floodCloud'].serverCheck.status, 'ok');
    assert.deepEqual([saleAfter['floodCloud'].totalsBy, saleAfter['floodCloud'].operations.at(-1).kind, saleAfter['floodCloud'].invoice.number, after['floodCloud'].operations.at(-1).kind], ['server', 'revise', 1, 'update']);
    // Every payment follows the new total, and the record of the queue is a new one made from the new document.
    assert.deepEqual([saleAfter['electronicAmount'], saleAfter['unpaid'], after['XML'].FatturaElettronicaBody.DatiPagamento.DettaglioPagamento[0].ImportoPagamento], [64.66, 0, 64.66]);
    const record = (await queueOf(id))!;
    assert.deepEqual([record['worker'], record['error'], record['hubId'], record['sendStatus'], record['total'], record['records'].length, record['sale']._id], [undefined, undefined, undefined, null, 64.66, 2, after['saleId']]);
    const entries = events(mark);
    assert.deepEqual(entries.find((entry) => entry.action === 'document.updated')!.metadata, { documentType: 'invoice', number: '1', fields: 'totals,lines,blocks', resent: true, previousStatus: 'rejected' });
    assert.equal(entries.some((entry) => entry.action === 'sale.amended'), true);
    // Changing it again to fewer goods loads the difference back.
    await workerDid(id, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    const again = await change(g().sa, id, await tagNow(id), invoiceBody({ lines: [{ productId: hex(productA), qt: 1 }] }));
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual([await stockOf(productA), await stockOf(productB), (await movementsOf(String((await stored(id))['saleId']))).length > 0], [49, 20, true]);
  });

  it('refuses payments that do not add up, split payment where it does not apply, and the errors of the electronic invoice: 422 and nothing changes', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const document = await stored(id);
    const sale = await saleOf(id);
    const kept = await queueOf(id);
    const stock = [await stockOf(productA), await stockOf(productB)];
    const attempt = async (payload: Document) => change(g().sa, id, await tagNow(id), payload);
    assert.deepEqual(failure(await attempt(invoiceBody({ payments: { conditions: 'TP02', details: [{ method: 'MP05', amount: 10 }] }, lines: aAndB() }))), invalid(['payments.details', 'underTotal']));
    assert.deepEqual(failure(await attempt(invoiceBody({ payments: { conditions: 'TP02', details: [{ method: 'MP05', amount: 999 }] } }))), invalid(['payments.details', 'exceedsTotal']));
    assert.deepEqual(failure(await attempt(invoiceBody({ splitPayment: true }))), invalid(['splitPayment', 'notAllowed']));
    assert.deepEqual(failure(await attempt(invoiceBody({ date: '2020-01-02T10:00:00.000Z' }))), invalid(['date', 'outOfRange']));
    assert.deepEqual(failure(await attempt(invoiceBody({ lines: undefined }))), invalid(['lines', 'required']));
    // The electronic invoice of the new body is validated as the worker will: the company has a wrong code, and with a hub that is an error.
    await common().collection('companies').updateOne({ _id: company }, { $set: { code: 'IT00743110158' } });
    const refused = await attempt(invoiceBody({ lines: aAndB() }));
    await common().collection('companies').updateOne({ _id: company }, { $set: { code: 'IT00743110157' } });
    assert.equal(refused.status, 422, JSON.stringify(refused.body));
    assert.ok(refused.body.error.details.every((detail: Document) => typeof detail['field'] === 'string' && typeof detail['issue'] === 'string'));
    assert.deepEqual([await stored(id), await saleOf(id), await queueOf(id), [await stockOf(productA), await stockOf(productB)]], [document, sale, kept, stock]);
  });

  it('keeps split payment: the payments add up to the total less the tax, and turning it off is the customer\'s to have', async () => {
    await useHub();
    const made = await create(g().sa, invoiceBody({ contactId: hex(publicBody), lines: [{ productId: hex(productA), qt: 2 }] }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.data.id as string;
    assert.equal((await saleOf(id))['floodCloud'].splitPayment, true);
    await workerDid(id, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    // 20 taxable + 4.4 tax: the customer pays 20 only.
    const wrong = await change(g().sa, id, await tagNow(id), invoiceBody({ contactId: hex(publicBody), lines: [{ productId: hex(productA), qt: 2 }], payments: { conditions: 'TP02', details: [{ method: 'MP05', amount: 24.4 }] } }));
    assert.deepEqual(failure(wrong), invalid(['payments.details', 'exceedsTotal']));
    const right = await change(g().sa, id, await tagNow(id), invoiceBody({ contactId: hex(publicBody), lines: [{ productId: hex(productA), qt: 3 }], payments: { conditions: 'TP02', details: [{ method: 'MP05', amount: 30 }] } }));
    assert.equal(right.status, 200, JSON.stringify(right.body));
    const sale = await saleOf(id);
    assert.deepEqual([sale['floodCloud'].splitPayment, sale['electronicAmount'], sale['finalTotalCheckout'], sale['floodCloud'].serverCheck.status], [true, 30, 36.6, 'ok']);
    await workerDid(id, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    const off = await change(g().sa, id, await tagNow(id), invoiceBody({ contactId: hex(publicBody), lines: [{ productId: hex(productA) , qt: 3 }], splitPayment: false }));
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.deepEqual([(await saleOf(id))['floodCloud'].splitPayment, (await saleOf(id))['electronicAmount']], [undefined, 36.6]);
  });

  it('keeps the number by default, and takes another one, a new sectional or a new fiscal year as a number somebody chose: claimed on the counter, `409` when it is taken', async () => {
    const first = await madeInvoice();
    const second = (await create(g().sa, invoiceBody())).body.data.id as string;
    for (const id of [first, second]) {
      await workerDid(id, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    }
    assert.deepEqual([(await stored(first))['number'], (await stored(second))['number']], [1, 2]);
    assert.deepEqual(failure(await change(g().sa, second, await tagNow(second), invoiceBody({ number: 1 }))), [409, 'CONFLICT', [{ field: 'number', issue: 'numberTaken' }]]);
    assert.equal((await stored(second))['number'], 2);
    const free = await change(g().sa, second, await tagNow(second), invoiceBody({ number: 7 }));
    assert.equal(free.status, 200, JSON.stringify(free.body));
    assert.deepEqual([(await stored(second))['number'], (await saleOf(second))['floodCloud'].invoice.number, free.body.data.number], [7, 7, 7]);
    // The same number in another sectional is free; the old number is free again in the first one.
    await workerDid(second, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    const moved = await change(g().sa, second, await tagNow(second), invoiceBody({ prefixSuffix: 'B' }));
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual([(await stored(second))['number'], (await stored(second))['prefixSuffix']], [7, 'B']);
    await workerDid(second, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    assert.deepEqual(failure(await change(g().sa, second, await tagNow(second), invoiceBody({ prefixSuffix: 'Z' }))), invalid(['prefixSuffix', 'incorrect']));
    // A date in the previous fiscal year (inside the window of the invoices) is a new series: the number is claimed in it.
    await workerDid(second, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    const earlier = await change(g().sa, second, await tagNow(second), invoiceBody({ prefixSuffix: 'B', date: '2025-06-15T10:00:00.000Z' }));
    assert.equal(earlier.status, 200, JSON.stringify(earlier.body));
    assert.deepEqual([(await stored(second))['number'], (await saleOf(second))['floodCloud'].invoice.year, (await stored(second))['date']], [7, 2025, new Date('2025-06-15T10:00:00.000Z')]);
  });

  it('refuses the states the SdI or the provider may already have, the credit note and the invoice handled by hand; and a record the worker holds, which undoes the whole change', async () => {
    const id = await madeInvoice();
    for (const [status, issue] of [['queued', 'notResendable'], ['sent', 'notResendable'], ['accepted', 'notResendable'], ['manually', 'manually']] as const) {
      await documents().updateOne({ _id: idOf(id) }, { $set: { sendStatus: status } });
      assert.deepEqual(failure(await change(g().sa, id, await tagNow(id), invoiceBody())), [409, 'CONFLICT', [{ field: 'sendStatus', issue }]], status);
    }
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    // The worker took the record a moment after the screen read it: `uploading`.
    await queue().updateOne({ _id: idOf(id) }, { $set: { worker: workerOf('uploading', future()) } });
    const document = await stored(id);
    const sale = await saleOf(id);
    const kept = await queueOf(id);
    const stock = [await stockOf(productA), await stockOf(productB)];
    assert.deepEqual(failure(await change(g().sa, id, await tagNow(id), invoiceBody({ lines: aAndB() }))), [409, 'CONFLICT', [{ field: 'queue', issue: 'inFlight' }]]);
    assert.deepEqual([await stored(id), await saleOf(id), await queueOf(id), [await stockOf(productA), await stockOf(productB)]], [document, sale, kept, stock]);
  });

  it('never changes the point of sale or the customer, and takes no source: the invoice is the one it was made from', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const send = async (payload: Document) => failure(await change(g().sa, id, await tagNow(id), payload));
    assert.deepEqual(await send(invoiceBody({ placeId: hex(otherPlace) })), invalid(['placeId', 'immutable']));
    assert.deepEqual(await send(invoiceBody({ contactId: hex(publicBody) })), invalid(['contactId', 'immutable']));
    assert.deepEqual(await send(invoiceBody({ companyId: hex(otherCompany) })), invalid(['companyId', 'immutable']));
    assert.deepEqual(await send(invoiceBody({ type: 'estimate' })), invalid(['type', 'immutable']));
    const source = hex(new ObjectId());
    assert.deepEqual(await send(invoiceBody({ fromDocumentId: source })), invalid(['fromDocumentId', 'notAllowed']));
    assert.deepEqual(await send(invoiceBody({ deliveryIds: [source] })), invalid(['deliveryIds', 'notAllowed']));
  });

  it('never moves the goods to another warehouse or rule: the ones the sale moves with are kept, the same ones may be named again', async () => {
    await useHub();
    const made = await create(g().sa, invoiceBody({ storageId: hex(secondStorage), warehouseRuleId: 'd1' }));
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id: string = made.body.data.id;
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const document = await stored(id);
    const send = async (payload: Document) => failure(await change(g().sa, id, await tagNow(id), payload));
    assert.deepEqual(await send(invoiceBody({ storageId: hex(cashStorage), warehouseRuleId: 'd1' })), invalid(['storageId', 'immutable']));
    assert.deepEqual(await send(invoiceBody({ storageId: hex(secondStorage), warehouseRuleId: 'l1' })), invalid(['warehouseRuleId', 'immutable']));
    assert.deepEqual(await stored(id), document);
    // The same warehouse and rule, or none named: the document keeps the warehouse its sale moves.
    const same = await change(g().sa, id, await tagNow(id), invoiceBody({ storageId: hex(secondStorage), warehouseRuleId: 'd1', lines: aAndB() }));
    assert.equal(same.status, 200, JSON.stringify(same.body));
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const unnamed = await change(g().sa, id, await tagNow(id), invoiceBody({ lines: aAndB() }));
    assert.equal(unnamed.status, 200, JSON.stringify(unnamed.body));
    assert.deepEqual([(await stored(id))['storageId'], (await saleOf(id))['floodCloud'].warehouse], [secondStorage, { storageId: secondStorage, ruleId: 'd1' }]);
  });

  it('answers 412 for another version and 428 for none, once for two requests at once, and only to who may write documents; 404 outside the perimeter', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const tag = await tagNow(id);
    assert.deepEqual(failure(await change(g().sa, id, null, invoiceBody())), invalid(['If-Match', 'required']));
    assert.equal((await change(g().sa, id, `W/"${'a'.repeat(43)}"`, invoiceBody())).status, 412);
    assert.equal((await change(reader, id, tag, invoiceBody())).status, 403);
    assert.equal((await change(caOther, id, tag, invoiceBody())).status, 404);
    assert.equal((await change(paOther, id, tag, invoiceBody())).status, 404);
    const replies = await Promise.all([1, 2, 3].map(() => change(g().sa, id, tag, invoiceBody({ lines: aAndB() }))));
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 412, 412]);
    assert.deepEqual([await stockOf(productA), await stockOf(productB), await queue().countDocuments({ _id: idOf(id) })], [45, 19, 1]);
  });

  it('notes a sale that lost its customer as an anomaly of the change, and still changes it', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'rejected', { worker: workerOf('done'), hubId: 'H1', sent: true, error: REJECTED });
    await sales().updateOne({ _id: (await saleOf(id))['_id'] }, { $set: { customer: {} } });
    const reply = await change(g().sa, id, await tagNow(id), invoiceBody({ lines: aAndB() }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const anomalies = (await saleOf(id))['floodCloud'].anomalies as Document[];
    assert.deepEqual(anomalies.filter((anomaly) => anomaly['operation'] === 'revise').map((anomaly) => anomaly['code']), ['customerMissing']);
  });

  it('changes an invoice that never went out without a hub: it is only changed, nothing is queued and it gets no progressive', async () => {
    const id = await madeInvoice(false);
    const reply = await change(g().sa, id, await tagNow(id), invoiceBody({ lines: aAndB() }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const after = await stored(id);
    assert.deepEqual([after['sendStatus'], after['fattura_elettronica'], after['groupId'], await queue().countDocuments(), after['total'], await stockOf(productA)], [null, { tipo: 'TD01', progressivo_invio: null }, undefined, 0, 64.66, 45]);
    assert.equal(events(0).filter((entry) => entry.action === 'document.updated').at(-1)!.metadata!['resent'], false);
    // A hub configured later: the change sends it, with the progressive it did not have.
    await useHub();
    const sent = await change(g().sa, id, await tagNow(id), invoiceBody());
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const queued = await stored(id);
    assert.deepEqual([queued['sendStatus'], queued['fattura_elettronica'], queued['groupId'], await queue().countDocuments({ _id: idOf(id) }), await stockOf(productA)], ['queued', { tipo: 'TD01', progressivo_invio: 1 }, g().groupId, 1, 48]);
    assert.equal(events(0).filter((entry) => entry.action === 'document.updated').at(-1)!.metadata!['fields'], 'company,totals,lines,blocks,progressive');
  });

  it('refuses a sale that was canceled or returned, one that is not an invoice, a document without its sale or whose sale is not fiscal; nothing changes', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const sale = await saleOf(id);
    const set = (values: Document) => sales().updateOne({ _id: sale['_id'] }, { $set: values });
    const cases: Array<[Document, string, string]> = [[{ fiscalState: 'canceled' }, 'fiscalState', 'canceled'], [{ fiscalState: 'refunded' }, 'fiscalState', 'refunded'], [{ receiptType: 'receipt' }, 'receiptType', 'notInvoice'], [{ sType: true }, 'saleId', 'missing']];
    for (const [values, field, issue] of cases) {
      await set(values);
      assert.deepEqual(failure(await change(g().sa, id, await tagNow(id), invoiceBody())), [409, 'CONFLICT', [{ field, issue }]], issue);
      await set({ fiscalState: sale['fiscalState'], receiptType: 'invoice', sType: false });
    }
    await sales().deleteOne({ _id: sale['_id'] });
    assert.deepEqual(failure(await change(g().sa, id, await tagNow(id), invoiceBody())), [409, 'CONFLICT', [{ field: 'saleId', issue: 'missing' }]]);
    await documents().updateOne({ _id: idOf(id) }, { $unset: { saleId: '' } });
    assert.deepEqual(failure(await change(g().sa, id, await tagNow(id), invoiceBody())), [409, 'CONFLICT', [{ field: 'saleId', issue: 'missing' }]]);
  });
});

describe('changing an invoice that moves the credit of a card', () => {
  it('asks a user who adds a refill to a card for the right to change the cards too, and writes nothing without it', async () => {
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'fidelity.cardsTypes': [{ id: 'ct', status: true, prepaid: { status: true, type: 'multi' }, pointsCollect: { status: false, collectionIds: [] }, placesAvailability: [] }], fidelityCardRules: { EUR: { value: 5 } } } });
    const card = new ObjectId();
    await db().collection('fidelity_cards').deleteMany({});
    await db().collection('fidelity_cards_movements').deleteMany({});
    await db().collection('fidelity_cards').insertOne({ _id: card, code: 'ADV-1', cardTypeId: 'ct', status: true, balance: 10, pointsCollections: {}, insertDate: new Date(), updateDate: new Date() });
    const refill = new ObjectId();
    await db().collection('products').insertOne({ _id: refill, type: 'product', categories: [], availability: { pos: true, warehouse: false }, measureConversionRatio: 1, bundleProducts: [], barcode: [], code: '000-r-multi-50', name: { it: 'Ricarica 50' }, prices: [price('pl1', 40.98, T22)] });
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    await sales().updateOne({ _id: (await saleOf(id))['_id'] }, { $set: { fidelityCard: { code: 'ADV-1' } } });
    const balance = async () => (await db().collection('fidelity_cards').findOne({ _id: card }))!['balance'];
    const full = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: true }, fidelity: { r: true, w: true } } }) })).id;
    const lines = [{ productId: hex(refill), qt: 2 }];
    const sale = await saleOf(id);
    assert.deepEqual(failure(await change(writer, id, await tagNow(id), invoiceBody({ lines }))).slice(0, 2), [403, 'FORBIDDEN']);
    assert.deepEqual([await balance(), (await saleOf(id))['finalTotalCheckout'], (await stored(id))['sendStatus']], [10, sale['finalTotalCheckout'], 'validationError']);
    const reply = await change(full, id, await tagNow(id), invoiceBody({ lines }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual([await balance(), (await saleOf(id))['finalTotalCheckout']], [109.99, 99.99]);
  });
});

describe('changing an invoice when something under it fails', () => {
  const MOMENT = { day: '2026-06-15', year: 2026, timeZone: 'Europe/Rome' };
  /** What the engine gives for an invoice of nothing: enough for the hooks of the change to be driven by hand. */
  const prepared = {
    company: {},
    counterpart: null,
    xml: null,
    warehouse: null,
    moment: MOMENT,
    invoice: { documentType: 'TD01', splitPayment: false, warnings: [], payments: { cash: 0, electronic: 1, cheque: 0, unpaid: 0 } },
    calculated: { lines: [], totals: { totalTaxable: 1, totalTax: 0, total: 1, totalTaxableWithoutDiscount: 1, totalWithoutDiscount: 1, adjustmentType: null, discountPercentage: 0, discountValue: 0 } },
  } as never;
  const body = (values: Document = {}) => ({ type: 'invoice', companyId: company, placeId: place, contactId: buyer, date: new Date('2026-06-15T10:00:00Z'), lines: [], ...values }) as never;

  /** The service with the sale write stood in for by a call of its two hooks over the real databases, as the transaction of the sale would make them. */
  async function driven(overrides: Partial<DocumentsSendDeps> = {}) {
    const run = await service({
      preparer: { prepare: async () => prepared },
      salesWrite: {
        reviseInvoice: async (_context, saleId, revision) => {
          const sale = (await sales().findOne({ _id: saleId }))!;
          await revision.writeDocument({ databases: ctx.databases, sale, at: new Date() });
          await revision.release();
          return {} as never;
        },
      },
      ...overrides,
    });
    // The unique index of the counters, which the sale write asks for before its transaction opens.
    await createNumberingService({ databases: ctx.databases, indexes: run.guard, now: () => Date.now() }).ensureIndexes(run.caller, run.access);
    return run;
  }
  const revise = (run: Awaited<ReturnType<typeof driven>>, document: Document, values: Document = {}) => run.instance.revise(run.caller, run.access, document, body(values), run.client);
  const refusedWith = (field: string, issue: string) => (error: Error & { details?: unknown }) => JSON.stringify(error.details) === JSON.stringify([{ field, issue }]);

  it('refuses a company that is gone between the read and the write, and a hub of another dealer', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const gone = await driven({ invoicesOver: (joined) => ({ ...createInvoiceRepository(joined), findCompany: async () => null }) });
    await assert.rejects(async () => revise(gone, await stored(id)), refusedWith('company', 'missing'));
    await setHub(`aruba__${hex(new ObjectId())}`);
    const other = await driven();
    await assert.rejects(async () => revise(other, await stored(id)), refusedWith('company', 'hubMismatch'));
    assert.equal((await stored(id))['sendStatus'], 'validationError');
  });

  it('keeps a number the legacy wrote as a text, and asks for a number when such an invoice moves to another series', async () => {
    const id = await madeInvoice(false);
    await documents().updateOne({ _id: idOf(id) }, { $set: { number: '12/A' } });
    const run = await driven();
    await revise(run, await stored(id));
    assert.deepEqual([(await stored(id))['number'], (await saleOf(id))['floodCloud'].invoice.number], ['12/A', 1]);
    await assert.rejects(async () => revise(run, await stored(id), { prefixSuffix: 'B' }), refusedWith('number', 'required'));
    // A date the legacy kept as a text has no year to compare: the series is looked at again.
    await documents().updateOne({ _id: idOf(id) }, { $set: { number: 5 } });
    await revise(run, { ...(await stored(id)), date: '2026-06-15' });
    assert.equal((await stored(id))['number'], 5);
    // An invoice whose customer has no id keeps what it has, and a body without a customer is left to the engine.
    await documents().updateOne({ _id: idOf(id) }, { $unset: { 'counterpart._id': '' } });
    await assert.rejects(async () => revise(run, await stored(id)), refusedWith('contactId', 'immutable'));
    await revise(run, await stored(id), { contactId: undefined });
  });

  it('refuses the lines of an invoice that gathers, and the lines of its sale when they cannot be read again', async () => {
    const id = await madeInvoice();
    await workerDid(id, 'validationError', { worker: workerOf('failed'), error: { errorCode: 'VALIDATION' } });
    const document = await stored(id);
    const run = await driven();
    await documents().updateOne({ _id: idOf(id) }, { $set: { metadata: { deliveryIds: [hex(new ObjectId())] } } });
    // The lines of the sale are there but no delivery note says what they are: they are the lines it keeps, whatever the sources.
    await assert.rejects(async () => revise(run, { ...document, metadata: { deliveryIds: ['x'] } }, { lines: [{ qt: 1 }] }), refusedWith('lines', 'notAllowed'));
    await sales().updateOne({ _id: document['saleId'] }, { $set: { products: [{ qt: 1 }] } });
    await assert.rejects(async () => revise(run, { ...document, metadata: { unpaidIds: ['x'] } }, { lines: undefined }), refusedWith('records', 'unreadable'));
  });
});

