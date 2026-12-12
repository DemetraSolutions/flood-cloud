import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { createDeferredInvoicesRepository } from '../../src/modules/deferred-invoices/deferred-invoices.repository.ts';
import { legacyCompany } from '../helpers/contacts.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { sheetsOf } from '../helpers/export-file.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The tool of the deferred and summary invoices (step DOC12a) over a real MongoDB: the candidates grouped by company and customer, the creation of one TD24 invoice per group, the partial success, the replay and the race on the same sources. */
let ctx: TestDatabases;
let world: StoreWorld;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const common = () => ctx.databases.common();
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/deferred-invoices`;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
type Reply = Awaited<ReturnType<typeof call>>;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const candidates = (actor: ObjectId, params: Record<string, string>, index = 0) => call(actor, 'GET', `${base(index)}/candidates?${new URLSearchParams(params).toString()}`);
const batch = (actor: ObjectId, payload: unknown, key: string = randomUUID(), index = 0) => call(actor, 'POST', base(index), payload, { 'idempotency-key': key });
const forgetKeys = async (): Promise<void> => {
  await common().collection('idempotencyKeys').deleteMany({});
};
/** A user of the group with the permissions of the documents: the creation has a limit of its own per user, so a test that makes many requests uses its own. */
let writes: Document;
const fresh = async (): Promise<ObjectId> => (await addUser(ctx, world.office, { permissions: writes })).id;

let company: ObjectId;
let place: ObjectId;
let otherPlace: ObjectId;
let otherCompany: ObjectId;
let caOther: ObjectId;
let paOther: ObjectId;
let reader: ObjectId;
let writer: ObjectId;
let productA: ObjectId;
let buyer: ObjectId;
let buyer2: ObjectId;
let publicBody: ObjectId;
let privateBuyer: ObjectId;

const T22 = { id: 't22', value: 22, department: 1, description: null, natura: null };
const price = (listId: string, net: number): Document => ({ id: `r-${listId}`, listId, currency: 'EUR', price: net, taxed: Math.round(net * 1.22 * 100) / 100, discount: 0, taxData: T22, fromQt: 1 });
const documents = () => db().collection('documents');
const sales = () => db().collection('sales');
const stored = async (id: string): Promise<Document> => (await documents().findOne({ _id: new ObjectId(id) }))!;

async function resetData(): Promise<void> {
  await Promise.all([documents().deleteMany({}), sales().deleteMany({}), db().collection('document_counters').deleteMany({}), db().collection('warehouse').deleteMany({}), db().collection('sales_tombstones').deleteMany({}), db().collection('products').deleteMany({})]);
  await db()
    .collection('products')
    .insertOne({ _id: productA, type: 'product', categories: [], availability: { pos: true, warehouse: false }, measureConversionRatio: 1, bundleProducts: [], barcode: [], code: 'A-1', name: { it: 'Birra' }, prices: [price('pl1', 10)] });
  await forgetKeys();
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { env: { RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER: '40' } });
  place = g().ownPlaceId;
  company = (await common().collection('places').findOne({ _id: place }))!['companyId'] as ObjectId;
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
        invoicesPSValues: [{ name: 'A', cash: false }],
        fattura_elettronica: { hub: null, regime_fiscale: 'RF01' },
        banks: [],
      },
    },
  );
  await common().collection('places').updateOne({ _id: place }, { $set: { timezone: 'Europe/Rome', storages: [] } });
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { taxes: [T22], priceLists: { pl1: { id: 'pl1', name: 'Retail', status: true, default: true } } } });
  otherCompany = fixtureId('company', 2);
  otherPlace = await world.seedPlace(0, 40, 2);
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  writes = matrix({ documents: { r: true, w: true } });
  caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: otherCompany, permissions: writes })).id;
  paOther = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: otherCompany, placeId: otherPlace, placesId: [otherPlace], permissions: writes })).id;
  reader = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: true, w: false } }) })).id;
  writer = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: false, w: true } }) })).id;
  productA = new ObjectId();
  const customer = (overrides: Document) => legacyCompany({ customer: true, supplier: false, companyAddress: 'Via Verdi 2', companyPostcode: '10100', companyCity: 'Torino', companyCountryCode: 'IT', companyCountryAreaCode: 'TO', ...overrides });
  const terms = { condizioni_pagamento: 'TP02', modalita_pagamento: 'MP05' };
  const buyerDoc = customer({ companyName: 'Acme Srl', companyCode: 'IT01879020517', fattura_elettronica: { formato_trasmissione: 'FPR12', codice_destinatario: '0000000', ...terms } });
  const buyer2Doc = customer({ companyName: 'Beta Srl', companyCode: 'IT02471810280', fattura_elettronica: { formato_trasmissione: 'FPR12', codice_destinatario: '0000000', ...terms } });
  const publicDoc = customer({ companyName: 'Comune di Prova', companyCode: 'IT12345678903', fattura_elettronica: { formato_trasmissione: 'FPR12', codice_destinatario: '0000000' } });
  const privateDoc = legacyCompany({ customer: true, supplier: false, companyName: '', companyCode: '', name: 'Mario', surname: 'Rossi', code: 'RSSMRA80A01H501U', address: 'Via Po 3', postcode: '10100', city: 'Torino', countryCode: 'IT', countryAreaCode: 'TO', fattura_elettronica: { formato_trasmissione: 'FPR12', codice_destinatario: '0000000', ...terms } });
  [buyer, buyer2, publicBody, privateBuyer] = [buyerDoc, buyer2Doc, publicDoc, privateDoc].map((document) => document['_id'] as ObjectId) as [ObjectId, ObjectId, ObjectId, ObjectId];
  await db().collection('contacts').insertMany([buyerDoc, buyer2Doc, publicDoc, privateDoc]);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(resetData);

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
    customer: { _id: buyer, companyName: 'Acme Srl' },
    customerType: 2,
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

const sourceLines = (): Document[] => [{ productId: hex(productA), qt: 2 }, { name: 'Trasporto', net: 5, taxId: 't22', qt: 1 }];
/** A delivery note made by the routes of the documents (the way the backoffice makes them). */
async function delivery(overrides: Document = {}): Promise<string> {
  const reply = await call(g().sa, 'POST', `/groups/${hex(g().groupId)}/documents`, { type: 'delivery', companyId: hex(company), placeId: hex(place), date: '2026-11-10T10:00:00.000Z', contactId: hex(buyer), lines: sourceLines(), ...overrides }, { 'idempotency-key': randomUUID() });
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.id as string;
}

const PERIOD = { from: '2026-11-01', to: '2026-12-01' };
const group = (overrides: Document = {}): Document => ({ companyId: hex(company), contactId: hex(buyer), ids: [], date: '2026-12-01T10:00:00.000Z', ...overrides });


const place_ = (): ObjectId => place;
const keyOf = (row: Document): string => `${row['company'].id as string}:${row['customer'].id as string}`;

describe('the candidates', () => {
  it('groups receipts by company and customer with the counts, the totals and the oldest ids, and reports the sales without a customer apart', async () => {
    const keep = await unpaidSale({ date: new Date('2026-11-01T00:00:00.000Z') });
    const second = await unpaidSale({ unpaid: 10, finalTotalCheckout: 12.2 });
    // A total that is not a number counts as nothing; a sale without a point of sale has none to report.
    const odd = await unpaidSale({ finalTotalCheckout: 'garbage', placeId: null });
    const person = await unpaidSale({ customer: { _id: privateBuyer, name: 'Mario', surname: 'Rossi' }, customerType: 1 });
    const unnamed = await unpaidSale({ customer: { _id: buyer2 }, customerType: 9 });
    const foreign = await unpaidSale({ companyId: otherCompany, placeId: otherPlace });
    const orphan = await unpaidSale({ customer: null, unpaid: 5, finalTotalCheckout: 6 });
    const orphanOther = await unpaidSale({ customer: { name: 'x' }, companyId: otherCompany });
    // A customer that is not an id is a sale without a customer.
    const orphanBad = await unpaidSale({ customer: { _id: 'not-an-id' }, companyId: otherCompany });
    // What a summary invoice cannot gather: paid, canceled, returned, invoiced, not fiscal, a charge, an invoice, outside the period (`to` is exclusive), a company that is not an id.
    await unpaidSale({ unpaid: 0 });
    await unpaidSale({ fiscalState: 'canceled' });
    await unpaidSale({ fiscalState: 'refunded' });
    await unpaidSale({ status: 'invoiced' });
    await unpaidSale({ sType: true });
    await unpaidSale({ receiptType: 'charge' });
    await unpaidSale({ receiptType: 'invoice' });
    await unpaidSale({ date: new Date('2026-12-01T00:00:00.000Z') });
    await unpaidSale({ date: new Date('2026-10-31T23:59:59.999Z') });
    await unpaidSale({ companyId: 'not-an-id' });
    const reply = await candidates(g().sa, { source: 'receipts', ...PERIOD });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const data = reply.body.data;
    assert.deepEqual([data.source, data.from, data.to], ['receipts', '2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z']);
    const rows = data.groups as Document[];
    const wanted = [`${hex(company)}:${hex(buyer)}`, `${hex(company)}:${hex(privateBuyer)}`, `${hex(company)}:${hex(buyer2)}`, `${hex(otherCompany)}:${hex(buyer)}`].sort();
    assert.deepEqual(rows.map(keyOf), wanted, 'ordered by company, then customer');
    const row = (companyId: ObjectId, customerId: ObjectId): Document => rows.find((entry) => keyOf(entry) === `${hex(companyId)}:${hex(customerId)}`)!;
    const acme = row(company, buyer);
    assert.deepEqual([acme['count'], acme['total'], acme['unpaid'], acme['truncated'], acme['company'].name, acme['customer'].name, acme['customer'].type], [3, 36.6, 58.8, false, 'Bar Esempio S.r.l.', 'Acme Srl', 'company']);
    assert.deepEqual([acme['ids'], acme['placeIds'], acme['firstDate'], acme['lastDate']], [[keep, second, odd].map(hex), [hex(place)], '2026-11-01T00:00:00.000Z', '2026-11-27T10:00:00.000Z']);
    const mario = row(company, privateBuyer);
    assert.deepEqual([mario['customer'].name, mario['customer'].type, mario['ids'], mario['count']], ['Rossi Mario', 'private', [hex(person)], 1]);
    const nameless = row(company, buyer2);
    assert.deepEqual([nameless['customer'].name, nameless['customer'].type, nameless['ids']], [null, null, [hex(unnamed)]]);
    const abroad = row(otherCompany, buyer);
    assert.deepEqual([abroad['ids'], abroad['placeIds']], [[hex(foreign)], [hex(otherPlace)]]);
    const orphans = data.withoutCustomer as Document[];
    const summary = orphans.map((entry) => [entry['company'].id, entry['count'], entry['total'], entry['unpaid'], entry['ids'], entry['assignable'], entry['truncated']]);
    const expected = [
      [hex(company), 1, 6, 5, [hex(orphan)], true, false],
      [hex(otherCompany), 2, 48.8, 48.8, [hex(orphanOther), hex(orphanBad)], true, false],
    ].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    assert.deepEqual(summary, expected);
    assert.deepEqual(data.page, { limit: 20, next: null });
  });

  it('reads the charges and the delivery notes the same way, and the delivery notes without a customer cannot be given one', async () => {
    const charge = await unpaidSale({ receiptType: 'charge', customer: { _id: buyer, companyName: 'Acme Srl' } });
    await unpaidSale();
    const [one, two, three] = [await delivery(), await delivery(), await delivery({ contactId: hex(publicBody) })];
    const invoiced = await delivery();
    await documents().updateOne({ _id: new ObjectId(invoiced) }, { $set: { status: 'invoiced' } });
    const abroad = await delivery();
    await documents().updateOne({ _id: new ObjectId(abroad) }, { $set: { companyId: otherCompany } });
    const orphan = await delivery();
    await documents().updateOne({ _id: new ObjectId(orphan) }, { $set: { counterpart: null } });
    await documents().insertOne({ _id: new ObjectId(), type: 'estimate', companyId: company, placeId: place, counterpart: { _id: buyer }, date: new Date('2026-11-10T10:00:00.000Z'), total: 5 });
    const charges = await candidates(g().sa, { source: 'charges', ...PERIOD });
    assert.deepEqual(
      [charges.body.data.groups.length, charges.body.data.groups[0].ids, charges.body.data.groups[0].customer.name, charges.body.data.withoutCustomer],
      [1, [hex(charge)], 'Acme Srl', []],
    );
    const notes = await candidates(g().sa, { source: 'deliveries', ...PERIOD });
    assert.equal(notes.status, 200, JSON.stringify(notes.body));
    const rows = notes.body.data.groups as Document[];
    const totalOf = async (ids: string[]): Promise<number> => Math.round((await Promise.all(ids.map(async (id) => (await stored(id))['total'] as number))).reduce((sum, value) => sum + value, 0) * 100) / 100;
    const acme = rows.find((entry) => entry['customer'].id === hex(buyer) && entry['company'].id === hex(company))!;
    assert.deepEqual([acme['ids'], acme['count'], acme['total'], acme['unpaid'], acme['customer'].name, acme['placeIds']], [[one, two], 2, await totalOf([one, two]), null, 'Acme Srl', [hex(place)]]);
    const council = rows.find((entry) => entry['customer'].id === hex(publicBody))!;
    assert.deepEqual([council['ids'], council['customer'].name], [[three], 'Comune di Prova']);
    assert.equal(rows.length, 3, 'the invoiced note and the estimate are not listed');
    assert.deepEqual(
      notes.body.data.withoutCustomer.map((entry: Document) => [entry['company'].id, entry['ids'], entry['assignable'], entry['unpaid']]),
      [[hex(company), [orphan], false, null]],
    );
  });

  it('narrows by company, point of sale and customer, and pages by group with an opaque cursor', async () => {
    const [a, b] = [await unpaidSale(), await unpaidSale({ customer: { _id: buyer2, companyName: 'Beta Srl' } })];
    const c = await unpaidSale({ customer: { _id: privateBuyer, name: 'Mario', surname: 'Rossi' }, customerType: 1 });
    const d = await unpaidSale({ companyId: otherCompany, placeId: otherPlace });
    const everything = (await candidates(g().sa, { source: 'receipts', ...PERIOD })).body.data.groups as Document[];
    assert.equal(everything.length, 4);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let pages = 0; pages < 4; pages += 1) {
      const page: Reply = await candidates(g().sa, { source: 'receipts', ...PERIOD, limit: '3', ...(cursor === null ? {} : { cursor }) });
      assert.equal(page.status, 200, JSON.stringify(page.body));
      seen.push(...page.body.data.groups.map(keyOf));
      cursor = page.body.data.page.next;
      assert.equal(page.body.data.page.limit, 3);
      if (cursor === null) {
        assert.equal(pages, 1);
        break;
      }
    }
    assert.deepEqual(seen, everything.map(keyOf));
    const only = async (params: Record<string, string>): Promise<string[]> => ((await candidates(g().sa, { source: 'receipts', ...PERIOD, ...params })).body.data.groups as Document[]).flatMap((entry) => entry['ids'] as string[]);
    assert.deepEqual(await only({ companyId: hex(otherCompany) }), [hex(d)]);
    assert.deepEqual(await only({ placeId: hex(otherPlace) }), [hex(d)]);
    assert.deepEqual((await only({ contactId: hex(buyer2) })), [hex(b)]);
    assert.deepEqual((await only({ companyId: hex(company) })).sort(), [a, b, c].map(hex).sort());
    assert.deepEqual(await only({ contactId: hex(new ObjectId()) }), []);
    const delivered = await delivery();
    const rows = (await candidates(g().sa, { source: 'deliveries', ...PERIOD, companyId: hex(company), placeId: hex(place), contactId: hex(buyer) })).body.data.groups as Document[];
    assert.deepEqual(rows.flatMap((entry) => entry['ids']), [delivered]);
    assert.deepEqual((await candidates(g().sa, { source: 'deliveries', ...PERIOD, placeId: hex(otherPlace) })).body.data.groups, []);
  });

  it('gives at most 100 ids for a group and says there are more', async () => {
    const ids: ObjectId[] = [];
    for (let n = 0; n < 101; n += 1) {
      ids.push(await unpaidSale({ customer: { _id: buyer2, companyName: 'Beta Srl' }, date: new Date(Date.UTC(2026, 10, 2, 8, 0, n)) }));
    }
    const [row] = (await candidates(g().sa, { source: 'receipts', ...PERIOD })).body.data.groups as Document[];
    assert.deepEqual([row!['count'], row!['ids'].length, row!['truncated'], row!['ids'][0], row!['ids'].at(-1)], [101, 100, true, hex(ids[0]!), hex(ids[99]!)]);
  });

  it('shows a company administrator and a place administrator only what is in their perimeter', async () => {
    const mine = await unpaidSale();
    const [theirs, theirsAtPlace] = [await unpaidSale({ companyId: otherCompany, placeId: new ObjectId() }), await unpaidSale({ companyId: otherCompany, placeId: otherPlace, customer: { _id: buyer2, companyName: 'Beta Srl' } })];
    const idsOf = async (actor: ObjectId, source = 'receipts'): Promise<string[]> => ((await candidates(actor, { source, ...PERIOD })).body.data.groups as Document[]).flatMap((entry) => entry['ids'] as string[]).sort();
    assert.deepEqual(await idsOf(g().sa), [mine, theirs, theirsAtPlace].map(hex).sort());
    assert.deepEqual(await idsOf(caOther), [theirs, theirsAtPlace].map(hex).sort());
    assert.deepEqual(await idsOf(paOther), [hex(theirsAtPlace)]);
    const orphans = (await candidates(paOther, { source: 'receipts', ...PERIOD })).body.data.withoutCustomer;
    assert.deepEqual(orphans, []);
    assert.deepEqual(await idsOf(paOther, 'deliveries'), []);
  });

  it('refuses what it should: no token, no permission, another group, a bad query', async () => {
    assert.equal((await world.office.call('GET', `${base()}/candidates?source=receipts&from=2026-11-01&to=2026-12-01`, undefined)).status, 401);
    assert.equal((await candidates(writer, { source: 'receipts', ...PERIOD })).status, 403);
    assert.equal((await candidates(reader, { source: 'receipts', ...PERIOD })).status, 200);
    assert.equal((await call(g().sa, 'GET', `${base(1)}/candidates?source=receipts&from=2026-11-01&to=2026-12-01`)).status, 404);
    const bad = async (params: Record<string, string>) => failure(await candidates(g().sa, params));
    assert.deepEqual(await bad({ source: 'receipts', to: '2026-12-01' }), invalid(['from', 'required']));
    assert.deepEqual(await bad({ source: 'receipts', from: '2026-12-01', to: '2026-11-01' }), invalid(['to', 'incorrect']));
    assert.deepEqual(await bad({ source: 'receipts', from: '2025-11-01', to: '2026-11-02' }), invalid(['to', 'maximum']));
    assert.deepEqual(await bad({ source: 'estimates', ...PERIOD }), invalid(['source', 'enum']));
    assert.deepEqual(await bad({ ...PERIOD }), invalid(['source', 'required']));
    assert.deepEqual(await bad({ source: 'receipts', ...PERIOD, cursor: 'not a cursor!' }), invalid(['cursor', 'format']));
    assert.deepEqual(await bad({ source: 'receipts', ...PERIOD, cursor: Buffer.from('{"ver":1,"c":"x","u":"y"}').toString('base64url') }), invalid(['cursor', 'format']));
    assert.deepEqual(await bad({ source: 'receipts', ...PERIOD, cursor: Buffer.from('nope').toString('base64url') }), invalid(['cursor', 'format']));
    assert.deepEqual(await bad({ source: 'receipts', ...PERIOD, cursor: Buffer.from('[1]').toString('base64url') }), invalid(['cursor', 'format']));
    assert.deepEqual(await bad({ source: 'receipts', ...PERIOD, limit: '51' }), invalid(['limit', 'maximum']));
    assert.deepEqual(await bad({ source: 'receipts', ...PERIOD, filter: '{"$ne":1}' }), invalid(['filter', 'unknown']));
    assert.deepEqual(await bad({ source: 'receipts', ...PERIOD, companyId: '{"$ne":1}' }), invalid(['companyId', 'format']));
  });
});

describe('the creation of the invoices', () => {
  it('makes one TD24 invoice per group, with the payment of the customer for the whole amount, and marks every source', async () => {
    const [a, b] = [await unpaidSale(), await unpaidSale({ unpaid: 10, finalTotalCheckout: 12.2, finalTotalTaxable: 10, products: [{ _id: productA, qt: 1, price: { price: 10, taxed: 12.2, discount: 0, tax: 22, listId: 'pl1', currency: 'EUR', taxData: T22 } }] })];
    const c = await unpaidSale({ customer: { _id: buyer2, companyName: 'Beta Srl' } });
    const actor = await fresh();
    const mark = world.office.activity.entries.length;
    const reply = await batch(actor, { source: 'receipts', groups: [group({ ids: [hex(a), hex(b)] }), group({ contactId: hex(buyer2), ids: [hex(c)] })] });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const { results, summary, source } = reply.body.data;
    assert.deepEqual([source, summary], ['receipts', { requested: 2, created: 2, existing: 0, failed: 0 }]);
    assert.deepEqual(results.map((result: Document) => [result['index'], result['status'], result['error'], result['companyId'], result['contactId']]), [
      [0, 'created', null, hex(company), hex(buyer)],
      [1, 'created', null, hex(company), hex(buyer2)],
    ]);
    assert.deepEqual(results.map((result: Document) => [result['invoice'].documentType, result['invoice'].number, result['invoice'].total]), [['TD24', 1, 36.6], ['TD24', 2, 24.4]]);
    const first = await stored(results[0].invoice.id);
    assert.deepEqual([first['fattura_elettronica'].tipo, first['metadata'].unpaidIds], ['TD24', [hex(a), hex(b)]]);
    assert.deepEqual(first['XML'].FatturaElettronicaBody.DatiPagamento.DettaglioPagamento.map((payment: Document) => [payment['ModalitaPagamento'], payment['ImportoPagamento']]), [['MP05', first['total']]]);
    for (const id of [a, b, c]) {
      assert.equal((await sales().findOne({ _id: id }))!['status'], 'invoiced');
    }
    assert.equal((await sales().findOne({ _id: a }))!['unpaid'], 24.4, 'what the sale left unpaid is not changed');
    const events = world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'document.created');
    assert.deepEqual(events.map((entry) => [entry.metadata?.['sourceType'], entry.metadata?.['sourceCount']]), [['saleIds', 2], ['saleIds', 1]]);
    // The sources are gone from the candidates.
    assert.deepEqual((await candidates(actor, { source: 'receipts', ...PERIOD })).body.data.groups, []);
  });

  it('gathers charges and delivery notes the same way, with the point of sale of the sources and the date of today by default', async () => {
    const charge = await unpaidSale({ receiptType: 'charge' });
    const [one, two] = [await delivery(), await delivery()];
    const actor = await fresh();
    const charges = await batch(actor, { source: 'charges', groups: [{ companyId: hex(company), contactId: hex(buyer), ids: [hex(charge)] }] });
    assert.deepEqual([charges.status, charges.body.data.results[0].status], [200, 'created']);
    const invoice = await stored(charges.body.data.results[0].invoice.id);
    assert.deepEqual([invoice['placeId'], invoice['date'] instanceof Date && Math.abs(invoice['date'].getTime() - world.office.clock.now()) < 60_000], [place, true]);
    const notes = await batch(actor, { source: 'deliveries', groups: [group({ ids: [one, two] })] });
    assert.deepEqual([notes.status, notes.body.data.summary], [200, { requested: 1, created: 1, existing: 0, failed: 0 }], JSON.stringify(notes.body));
    const gathered = await stored(notes.body.data.results[0].invoice.id);
    assert.deepEqual([gathered['fattura_elettronica'].tipo, gathered['metadata'].deliveryIds, (await stored(one))['status'], (await stored(two))['status']], ['TD24', [one, two], 'invoiced', 'invoiced']);
    assert.equal(gathered['XML'].FatturaElettronicaBody.DatiGenerali.DatiDDT.length, 2);
  });

  it('uses the payments of the group when it has them, and the sectional it names', async () => {
    const sale = await unpaidSale();
    const actor = await fresh();
    const reply = await batch(actor, { source: 'receipts', groups: [group({ ids: [hex(sale)], prefixSuffix: 'A', payments: { conditions: 'TP02', details: [{ method: 'MP08' }] } })] });
    assert.equal(reply.body.data.results[0].status, 'created', JSON.stringify(reply.body));
    const invoice = await stored(reply.body.data.results[0].invoice.id);
    assert.deepEqual([invoice['prefixSuffix'], invoice['XML'].FatturaElettronicaBody.DatiPagamento.DettaglioPagamento[0].ModalitaPagamento], ['A', 'MP08']);
  });

  it('reports the groups that failed and still makes the others: the code, the status and the details of each, named after the group', async () => {
    const good = await unpaidSale();
    const noTerms = await unpaidSale({ customer: { _id: publicBody, companyName: 'Comune di Prova' } });
    const paid = await unpaidSale({ unpaid: 0 });
    const charge = await unpaidSale({ receiptType: 'charge' });
    const wrongCompany = await unpaidSale({ companyId: otherCompany });
    const odd = await unpaidSale({ customer: { _id: buyer2, companyName: 'Beta Srl' } });
    const odd2 = await unpaidSale({ customer: { _id: buyer2, companyName: 'Beta Srl' } });
    const actor = await fresh();
    const reply = await batch(actor, {
      source: 'receipts',
      groups: [
        group({ ids: [hex(good)] }),
        group({ contactId: hex(publicBody), ids: [hex(noTerms)] }),
        group({ ids: [hex(paid)] }),
        group({ ids: [hex(charge)] }),
        group({ ids: [hex(new ObjectId())] }),
        group({ ids: [hex(wrongCompany)] }),
        group({ contactId: hex(new ObjectId()), ids: [hex(odd)] }),
        group({ contactId: hex(buyer2), ids: [hex(odd2)], placeId: hex(otherPlace) }),
      ],
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const outcomes = reply.body.data.results.map((result: Document) => [result['index'], result['status'], result['error'] === null ? null : [result['error'].code, result['error'].status, result['error'].details]]);
    assert.deepEqual(outcomes, [
      [0, 'created', null],
      [1, 'failed', ['VALIDATION_ERROR', 422, [{ field: 'payments', issue: 'required' }]]],
      [2, 'failed', ['VALIDATION_ERROR', 422, [{ field: 'ids.0', issue: 'paid' }]]],
      [3, 'failed', ['VALIDATION_ERROR', 422, [{ field: 'ids.0', issue: 'incorrect' }]]],
      [4, 'failed', ['NOT_FOUND', 404, []]],
      [5, 'failed', ['VALIDATION_ERROR', 422, [{ field: 'ids.0', issue: 'companyMismatch' }]]],
      [6, 'failed', ['VALIDATION_ERROR', 422, [{ field: 'contactId', issue: 'incorrect' }]]],
      [7, 'failed', ['VALIDATION_ERROR', 422, [{ field: 'companyId', issue: 'incorrect' }]]],
    ]);
    assert.deepEqual(reply.body.data.summary, { requested: 8, created: 1, existing: 0, failed: 7 });
    assert.equal(await documents().countDocuments({ type: 'invoice' }), 1);
    // Nothing was written for the groups that failed: their sources are still free.
    for (const id of [noTerms, paid, charge, wrongCompany, odd, odd2]) {
      assert.notEqual((await sales().findOne({ _id: id }))!['status'], 'invoiced');
    }
  });

  it('asks for the point of sale when the sources have several, and takes the one the group names', async () => {
    const [here, there, nowhere] = [await unpaidSale(), await unpaidSale({ placeId: new ObjectId() }), await unpaidSale({ placeId: null })];
    const actor = await fresh();
    const without = await batch(actor, { source: 'receipts', groups: [group({ ids: [hex(here), hex(there)] }), group({ ids: [hex(nowhere)] })] });
    assert.deepEqual(
      without.body.data.results.map((result: Document) => [result['status'], result['error'].details]),
      [['failed', [{ field: 'placeId', issue: 'required' }]], ['failed', [{ field: 'placeId', issue: 'required' }]]],
    );
    const named = await batch(actor, { source: 'receipts', groups: [group({ ids: [hex(here), hex(there), hex(nowhere)], placeId: hex(place) })] });
    assert.deepEqual([named.body.data.results[0].status, (await stored(named.body.data.results[0].invoice.id))['placeId']], ['created', place]);
  });

  it('answers the same for a source outside the perimeter of the caller as for one that does not exist', async () => {
    const mine = await unpaidSale();
    const actor = await fresh();
    const outside = await batch(caOther, { source: 'receipts', groups: [group({ ids: [hex(mine)] })] });
    const missing = await batch(actor, { source: 'receipts', groups: [group({ ids: [hex(new ObjectId())] })] });
    assert.deepEqual(outside.body.data.results[0].error, missing.body.data.results[0].error);
    assert.equal(outside.body.data.results[0].error.code, 'NOT_FOUND');
    assert.notEqual((await sales().findOne({ _id: mine }))!['status'], 'invoiced');
    // A sale that is not fiscal is not found either, before its kind or its point of sale is judged: nothing tells that it exists.
    const [hiddenCharge, hiddenNowhere] = [await unpaidSale({ sType: true, receiptType: 'charge' }), await unpaidSale({ sType: 1, placeId: null })];
    const hidden = await batch(actor, { source: 'receipts', groups: [group({ ids: [hex(hiddenCharge)] }), group({ ids: [hex(hiddenNowhere)] })] });
    assert.deepEqual(hidden.body.data.results.map((result: Document) => result['error']), [missing.body.data.results[0].error, missing.body.data.results[0].error]);
    const abroad = await unpaidSale({ companyId: otherCompany, placeId: otherPlace, customer: { _id: buyer2, companyName: 'Beta Srl' } });
    const made = await batch(paOther, { source: 'receipts', groups: [group({ companyId: hex(otherCompany), contactId: hex(buyer2), ids: [hex(abroad)], payments: { conditions: 'TP02', details: [{ method: 'MP05' }] } })] });
    assert.deepEqual([made.status, made.body.data.results[0].status], [200, 'created'], JSON.stringify(made.body));
  });

  it('repeats the answer for the same key and body, finds the invoices already made once the record expired, and refuses the key with another body', async () => {
    const [a, b] = [await unpaidSale(), await unpaidSale({ customer: { _id: buyer2, companyName: 'Beta Srl' } })];
    const actor = await fresh();
    const key = randomUUID();
    const body = { source: 'receipts', groups: [group({ ids: [hex(a)] }), group({ contactId: hex(buyer2), ids: [hex(b)] })] };
    const first = await batch(actor, body, key);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const again = await batch(actor, body, key);
    assert.deepEqual([again.status, again.body], [200, first.body]);
    assert.deepEqual(failure(await batch(actor, { ...body, groups: [body.groups[0]] }, key)), [409, 'CONFLICT', [{ field: 'Idempotency-Key', issue: 'reused' }]]);
    const marked = (await sales().findOne({ _id: a }))!['updateDate'];
    await forgetKeys();
    const later = await batch(actor, body, key);
    assert.deepEqual(
      later.body.data.results.map((result: Document) => [result['status'], result['invoice'].id]),
      first.body.data.results.map((result: Document) => ['existing', result['invoice'].id]),
    );
    assert.deepEqual(later.body.data.summary, { requested: 2, created: 0, existing: 2, failed: 0 });
    assert.deepEqual([await documents().countDocuments({ type: 'invoice' }), (await sales().findOne({ _id: a }))!['updateDate']], [2, marked]);
    // A new key for the same sources is a new request: they are invoiced already.
    const other = await batch(actor, body);
    assert.deepEqual(other.body.data.results.map((result: Document) => [result['status'], result['error'].code, result['error'].status]), [['failed', 'CONFLICT', 409], ['failed', 'CONFLICT', 409]]);
    assert.deepEqual(other.body.data.results[0].error.details, [{ field: 'ids.0', issue: 'invalid' }]);
  });

  it('lets exactly one of two requests that invoice the same sources win', async () => {
    const sale = await unpaidSale();
    const note = await delivery();
    for (const [source, id] of [['receipts', hex(sale)], ['deliveries', note]] as const) {
      const [one, two] = [await fresh(), await fresh()];
      const replies = await Promise.all([batch(one, { source, groups: [group({ ids: [id] })] }), batch(two, { source, groups: [group({ ids: [id] })] })]);
      assert.deepEqual(replies.map((reply) => reply.status), [200, 200]);
      const statuses = replies.map((reply) => reply.body.data.results[0].status).sort();
      assert.deepEqual(statuses, ['created', 'failed'], source);
      const lost = replies.map((reply) => reply.body.data.results[0]).find((result) => result.status === 'failed');
      assert.deepEqual([lost.error.code, lost.error.status], ['CONFLICT', 409]);
    }
    assert.equal(await documents().countDocuments({ type: 'invoice' }), 2);
    assert.equal(await sales().countDocuments({ receiptType: 'invoice' }), 2);
  });

  it('refuses a malformed request whole, and writes nothing', async () => {
    const sale = await unpaidSale();
    const ok = group({ ids: [hex(sale)] });
    // Each request counts for the limit of its user, even one that is refused: every refusal is made by a user of its own.
    const wrong = async (body: unknown, key: string | null = randomUUID()) => failure(await call(await fresh(), 'POST', base(), body, key === null ? {} : { 'idempotency-key': key }));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [ok] }, null), invalid(['Idempotency-Key', 'required']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [ok] }, 'nope'), invalid(['Idempotency-Key', 'format']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [] }), invalid(['groups', 'minLength']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: Array.from({ length: 21 }, () => ok) }), invalid(['groups', 'tooMany']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [group({ ids: [] })] }), invalid(['groups.0.ids', 'minLength']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [group({ ids: Array.from({ length: 101 }, () => hex(sale)) })] }), invalid(['groups.0.ids', 'tooMany']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [ok, group({ ids: [hex(new ObjectId()), hex(sale)] })] }), invalid(['groups.1.ids.1', 'incorrect']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [group({ ids: [hex(sale), hex(sale)] })] }), invalid(['groups.0.ids.1', 'incorrect']));
    assert.deepEqual(await wrong({ source: 'sales', groups: [ok] }), invalid(['source', 'enum']));
    assert.deepEqual(await wrong({ groups: [ok] }), invalid(['source', 'required']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [{ ...ok, lines: [] }] }), invalid(['groups.0.lines', 'unknown']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [{ ...ok, ids: [{ $ne: null }] }] }), invalid(['groups.0.ids.0', 'type']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [{ ...ok, payments: { conditions: 'TP99' } }] }), invalid(['groups.0.payments.conditions', 'enum']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [{ ...ok, date: 'yesterday' }] }), invalid(['groups.0.date', 'format']));
    assert.deepEqual(await wrong({ source: 'receipts', groups: [{ ...ok, contactId: undefined }] }), invalid(['groups.0.contactId', 'required']));
    assert.notEqual((await sales().findOne({ _id: sale }))!['status'], 'invoiced');
  });

  it('is closed to a user that cannot write documents, without a token and in another group; the candidates are open to a reader', async () => {
    const sale = await unpaidSale();
    const body = { source: 'receipts', groups: [group({ ids: [hex(sale)] })] };
    assert.equal((await world.office.call('POST', base(), undefined, body, { 'idempotency-key': randomUUID() })).status, 401);
    assert.equal((await batch(reader, body)).status, 403);
    assert.equal((await batch(g().sa, body, randomUUID(), 1)).status, 404);
    assert.equal((await world.asStore((await world.activate(place)).key, 'POST', base(), body, { 'idempotency-key': randomUUID() })).status, 403);
    assert.notEqual((await sales().findOne({ _id: sale }))!['status'], 'invoiced');
  });

  it('limits the requests of a user to six a minute, on top of the limit of the API, and not those of another user', async () => {
    const [user, other] = [await fresh(), await fresh()];
    const body = { source: 'receipts', groups: [group({ ids: [hex(new ObjectId())] })] };
    for (let n = 0; n < 6; n += 1) {
      assert.equal((await batch(user, body)).status, 200, String(n));
    }
    const mark = world.office.activity.entries.length;
    const over = await batch(user, body);
    assert.deepEqual([over.status, over.body.error.code], [429, 'RATE_LIMITED']);
    assert.match(over.headers.get('retry-after') ?? '', /^\d+$/);
    assert.deepEqual(world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'rateLimit.exceeded').map((entry) => entry.metadata?.['bucket']), ['deferred-invoices:user']);
    assert.equal((await batch(other, body)).status, 200);
  });
});

describe('the creation of the invoices of a selection of sales', () => {
  const fromSales = (actor: ObjectId, payload: unknown, key: string = randomUUID(), index = 0) => call(actor, 'POST', `${base(index)}/from-sales`, payload, { 'idempotency-key': key });
  const outcomes = (reply: Reply): Array<[string, string | undefined]> => reply.body.data.results.map((item: Document) => [item['outcome'], item['outcome'] === 'invoiced' ? 'ok' : item['issue']]);

  it('groups the sales that pass by company, customer and kind, makes one TD24 invoice for each, and skips the others with their reason', async () => {
    const [a, b] = [await unpaidSale(), await unpaidSale()];
    const c = await unpaidSale({ customer: { _id: buyer2, companyName: 'Beta Srl' } });
    const d = await unpaidSale({ receiptType: 'charge' });
    const collected = await unpaidSale({ unpaid: 0 });
    const noAmount = await unpaidSale({ unpaid: 'x' });
    const done = await unpaidSale({ status: 'invoiced' });
    const canceled = await unpaidSale({ fiscalState: 'canceled' });
    const refunded = await unpaidSale({ fiscalState: 'refunded' });
    const anonymous = await unpaidSale({ customer: null });
    const invoiceSale = await unpaidSale({ receiptType: 'invoice' });
    const noCompany = await unpaidSale({ companyId: null });
    const hidden = await unpaidSale({ sType: true });
    const split = await unpaidSale({ receiptType: 'partitioned' });
    const missing = new ObjectId();
    const actor = await fresh();
    const mark = world.office.activity.entries.length;
    const reply = await fromSales(actor, { ids: [a, b, a, c, d, collected, noAmount, done, canceled, refunded, anonymous, invoiceSale, noCompany, hidden, split, missing].map(hex), date: '2026-12-01T10:00:00.000Z' });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const data = reply.body.data;
    assert.deepEqual(outcomes(reply), [
      ['invoiced', 'ok'], ['invoiced', 'ok'], ['invoiced', 'ok'], ['invoiced', 'ok'],
      ['skipped', 'collected'], ['skipped', 'collected'], ['skipped', 'alreadyInvoiced'], ['skipped', 'canceled'], ['skipped', 'canceled'], ['skipped', 'noCustomer'],
      ['skipped', 'notInvoiceable'], ['skipped', 'notInvoiceable'], ['skipped', 'notFound'], ['skipped', 'notFound'], ['skipped', 'notFound'],
    ]);
    assert.deepEqual(data.results.slice(0, 4).map((item: Document) => item['id']), [a, b, c, d].map(hex));
    assert.equal(data.results[0].invoiceId, data.results[1].invoiceId);
    assert.notEqual(data.results[0].invoiceId, data.results[2].invoiceId);
    assert.deepEqual(data.summary, { requested: 15, invoiced: 4, skipped: 11, invoices: 3 });
    assert.deepEqual(data.groups.map((entry: Document) => [entry['source'], entry['status'], entry['saleIds'].length, entry['invoice'].documentType, entry['index']]), [['receipts', 'created', 2, 'TD24', undefined], ['receipts', 'created', 1, 'TD24', undefined], ['charges', 'created', 1, 'TD24', undefined]]);
    for (const id of [a, b, c, d]) {
      assert.equal((await sales().findOne({ _id: id }))!['status'], 'invoiced');
    }
    for (const id of [collected, canceled, anonymous, invoiceSale]) {
      assert.notEqual((await sales().findOne({ _id: id }))!['status'], 'invoiced');
    }
    assert.equal(world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'document.created').length, 3);
    assert.equal(await documents().countDocuments({ 'fattura_elettronica.tipo': 'TD24' }), 3);
  });

  it('reports the sales of a group whose invoice could not be made as failed, and still makes the other groups', async () => {
    const [here, there] = [await unpaidSale(), await unpaidSale({ placeId: new ObjectId() })];
    const other = await unpaidSale({ customer: { _id: buyer2, companyName: 'Beta Srl' } });
    const actor = await fresh();
    const reply = await fromSales(actor, { ids: [hex(here), hex(there), hex(other)] });
    assert.deepEqual(outcomes(reply), [['skipped', 'failed'], ['skipped', 'failed'], ['invoiced', 'ok']]);
    assert.deepEqual(reply.body.data.groups.map((entry: Document) => [entry['status'], entry['error']?.details]), [['failed', [{ field: 'placeId', issue: 'required' }]], ['created', undefined]]);
    assert.deepEqual(reply.body.data.summary, { requested: 3, invoiced: 1, skipped: 2, invoices: 1 });
    const named = await fromSales(actor, { ids: [hex(here), hex(there)], placeId: hex(place), prefixSuffix: 'A' });
    assert.deepEqual(outcomes(named), [['invoiced', 'ok'], ['invoiced', 'ok']]);
    assert.deepEqual(await stored(named.body.data.groups[0].invoice.id).then((document) => [document['placeId'], document['prefixSuffix']]), [place, 'A']);
  });

  it('answers the same for a sale outside the perimeter of the caller as for one that does not exist', async () => {
    const mine = await unpaidSale();
    const outside = await fromSales(caOther, { ids: [hex(mine), hex(new ObjectId())] });
    assert.deepEqual(outcomes(outside), [['skipped', 'notFound'], ['skipped', 'notFound']]);
    assert.equal(outside.body.data.groups.length, 0);
    assert.notEqual((await sales().findOne({ _id: mine }))!['status'], 'invoiced');
    const abroad = await unpaidSale({ companyId: otherCompany, placeId: otherPlace, customer: { _id: buyer2, companyName: 'Beta Srl' } });
    const made = await fromSales(paOther, { ids: [hex(abroad)] });
    assert.deepEqual(outcomes(made), [['invoiced', 'ok']], JSON.stringify(made.body));
  });

  it('refuses a selection that makes more invoices than a request may, whole, before anything is written', async () => {
    const many = await Promise.all(Array.from({ length: 21 }, () => unpaidSale({ customer: { _id: new ObjectId(), companyName: 'Cliente' } })));
    const actor = await fresh();
    assert.deepEqual(failure(await fromSales(actor, { ids: many.map(hex) })), invalid(['ids', 'maximum']));
    assert.equal(await documents().countDocuments(), 0);
    assert.equal(await sales().countDocuments({ status: 'invoiced' }), 0);
    const twenty = await fromSales(actor, { ids: many.slice(0, 20).map(hex), placeId: hex(place) });
    assert.equal(twenty.status, 200);
    assert.equal(twenty.body.data.summary.requested, 20);
  });

  it('repeats the answer for the same key and body, and refuses a malformed request', async () => {
    const sale = await unpaidSale();
    const actor = await fresh();
    const key = randomUUID();
    const first = await fromSales(actor, { ids: [hex(sale)] }, key);
    const again = await fromSales(actor, { ids: [hex(sale)] }, key);
    assert.deepEqual([again.status, again.body.data.results], [200, first.body.data.results]);
    assert.equal(await documents().countDocuments(), 1);
    // Every request counts against the limit of the user, a refused one too: each of these has its own user.
    assert.deepEqual(failure(await fromSales(await fresh(), { ids: [] })), invalid(['ids', 'minLength']));
    assert.equal(failure(await fromSales(await fresh(), { ids: Array.from({ length: 101 }, () => hex(new ObjectId())) })).at(0), 422);
    assert.equal(failure(await fromSales(await fresh(), { ids: ['x'] })).at(0), 422);
    assert.equal(failure(await fromSales(await fresh(), { ids: [hex(sale)], extra: 1 })).at(0), 422);
    assert.equal(failure(await fromSales(await fresh(), { ids: [hex(sale)], date: 'yesterday' })).at(0), 422);
    assert.equal((await call(await fresh(), 'POST', `${base()}/from-sales`, { ids: [hex(sale)] })).status, 422, 'the Idempotency-Key is required');
  });

  it('is closed to a user that cannot write documents, without a token, in another group and to a store key, and shares the limit of the creation', async () => {
    const sale = await unpaidSale();
    const body = { ids: [hex(sale)] };
    assert.equal((await world.office.call('POST', `${base()}/from-sales`, undefined, body, { 'idempotency-key': randomUUID() })).status, 401);
    assert.equal((await fromSales(reader, body)).status, 403);
    assert.equal((await fromSales(g().sa, body, randomUUID(), 1)).status, 404);
    assert.equal((await world.asStore((await world.activate(place)).key, 'POST', `${base()}/from-sales`, body, { 'idempotency-key': randomUUID() })).status, 403);
    assert.notEqual((await sales().findOne({ _id: sale }))!['status'], 'invoiced');
    const user = await fresh();
    for (let n = 0; n < 6; n += 1) {
      assert.equal((await fromSales(user, { ids: [hex(new ObjectId())] })).status, 200, String(n));
    }
    assert.equal((await fromSales(user, { ids: [hex(new ObjectId())] })).status, 429);
  });
});

describe('the files of the candidates', () => {
  const file = async (format: 'csv' | 'xlsx', params: Record<string, string>, actor: ObjectId = g().sa, index = 0) => {
    const response = await world.office.call('GET', `${base(index)}/candidates.${format}?${new URLSearchParams(params).toString()}`, await world.as.tokenOf(actor));
    return { response, bytes: Buffer.from(await response.arrayBuffer()) };
  };
  const csvLines = (bytes: Buffer): string[] => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes).slice(1).split('\r\n').slice(0, -1);
  const HEADER = 'Cliente;Azienda;Numero documenti;Totale;Non riscosso;Primo documento;Ultimo documento;Punti vendita';

  it('writes the same table as the list in a CSV, with the sales without a customer at the end, and in an XLSX with a worksheet for them', async () => {
    await unpaidSale({ date: new Date('2026-11-01T00:00:00.000Z') });
    await unpaidSale({ unpaid: 10, finalTotalCheckout: 12.2 });
    await unpaidSale({ customer: { _id: privateBuyer, name: 'Mario', surname: 'Rossi' }, customerType: 1, placeId: otherPlace });
    await unpaidSale({ customer: null, unpaid: 5, finalTotalCheckout: 6 });
    const params = { source: 'receipts', ...PERIOD };
    const csv = await file('csv', params);
    assert.equal(csv.response.status, 200);
    assert.equal(csv.response.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(csv.response.headers.get('content-disposition'), 'attachment; filename="fatture-differite-receipts_2026-11-01_2026-12-01.csv"');
    assert.equal(csv.response.headers.get('cache-control'), 'no-store');
    const lines = csvLines(csv.bytes);
    const list = (await candidates(g().sa, params)).body.data;
    assert.equal(lines.length, 1 + list.groups.length + list.withoutCustomer.length);
    assert.equal(lines[0], HEADER);
    const place = (await common().collection('places').findOne({ _id: place_() }))!['name'] as string;
    assert.ok(lines.includes(`Acme Srl;Bar Esempio S.r.l.;2;36,60;34,40;01-11-2026;27-11-2026;${place}`), lines.join('\n'));
    assert.ok(lines.some((line) => line.startsWith('Rossi Mario;')));
    assert.equal(lines.at(-1), `Senza cliente;Bar Esempio S.r.l.;1;6,00;5,00;27-11-2026;27-11-2026;${place}`);
    const xlsx = await file('xlsx', params);
    assert.equal(xlsx.response.status, 200);
    assert.equal(xlsx.response.headers.get('content-disposition'), 'attachment; filename="fatture-differite-receipts_2026-11-01_2026-12-01.xlsx"');
    const sheets = sheetsOf(xlsx.bytes, ['Clienti', 'Senza cliente']);
    assert.equal(sheets['Clienti']!.length, 1 + list.groups.length);
    assert.deepEqual(sheets['Clienti']![0], HEADER.split(';'));
    assert.ok(sheets['Clienti']!.some((cells) => cells[0] === 'Acme Srl' && cells[2] === 2 && cells[3] === 36.6 && cells[4] === 34.4));
    assert.deepEqual(sheets['Senza cliente'], [HEADER.split(';'), ['Senza cliente', 'Bar Esempio S.r.l.', 1, 6, 5, '27-11-2026', '27-11-2026', place]]);
  });

  it('leaves the amount to collect of the delivery notes empty and gives the customers alone when no sale is without a customer', async () => {
    await delivery();
    const csv = csvLines((await file('csv', { source: 'deliveries', ...PERIOD })).bytes);
    assert.equal(csv.length, 2);
    assert.match(csv[1]!, /^Acme Srl;Bar Esempio S\.r\.l\.;1;\d+,\d\d;;10-11-2026;10-11-2026;/);
    const sheets = sheetsOf((await file('xlsx', { source: 'deliveries', ...PERIOD })).bytes, ['Clienti', 'Senza cliente']);
    assert.deepEqual([sheets['Clienti']!.length, sheets['Senza cliente']!.length], [2, 1]);
  });

  it('narrows like the list and shows a company administrator and a place administrator only what is in their perimeter', async () => {
    const mine = await unpaidSale();
    await unpaidSale({ companyId: otherCompany, placeId: new ObjectId() });
    await unpaidSale({ companyId: otherCompany, placeId: otherPlace, customer: { _id: buyer2, companyName: 'Beta Srl' } });
    const rows = async (actor: ObjectId, extra: Record<string, string> = {}) => csvLines((await file('csv', { source: 'receipts', ...PERIOD, ...extra }, actor)).bytes).length - 1;
    assert.deepEqual([await rows(g().sa), await rows(caOther), await rows(paOther)], [3, 2, 1]);
    assert.equal(await rows(g().sa, { companyId: hex(company), contactId: hex(buyer) }), 1);
    assert.equal(await rows(g().sa, { placeId: hex(otherPlace) }), 1);
    assert.ok(mine);
  });

  it('refuses what the list refuses and what is not allowed to the caller', async () => {
    const bad = async (format: 'csv' | 'xlsx', params: Record<string, string>) => {
      const { response, bytes } = await file(format, params);
      return [response.status, (JSON.parse(bytes.toString()) as Document)['error']?.code, (JSON.parse(bytes.toString()) as Document)['error']?.details] as const;
    };
    for (const format of ['csv', 'xlsx'] as const) {
      assert.deepEqual(await bad(format, { ...PERIOD }), invalid(['source', 'required']));
      assert.deepEqual(await bad(format, { source: 'receipts', to: PERIOD.to }), invalid(['from', 'required']));
      assert.deepEqual(await bad(format, { source: 'estimates', ...PERIOD }), invalid(['source', 'enum']));
      assert.deepEqual(await bad(format, { source: 'receipts', from: '2026-12-01', to: '2026-11-01' }), invalid(['to', 'incorrect']));
      assert.deepEqual(await bad(format, { source: 'receipts', from: '2025-11-01', to: '2026-11-02' }), invalid(['to', 'maximum']));
      assert.deepEqual(await bad(format, { source: 'receipts', ...PERIOD, limit: '5' }), invalid(['limit', 'unknown']));
      assert.deepEqual(await bad(format, { source: 'receipts', ...PERIOD, cursor: 'x' }), invalid(['cursor', 'unknown']));
      assert.equal((await file(format, { source: 'receipts', ...PERIOD }, writer)).response.status, 403);
      assert.equal((await file(format, { source: 'receipts', ...PERIOD }, reader)).response.status, 200);
      assert.equal((await file(format, { source: 'receipts', ...PERIOD }, g().sa, 1)).response.status, 404);
      assert.equal((await world.office.call('GET', `${base()}/candidates.${format}?source=receipts&from=2026-11-01&to=2026-12-01`, undefined)).status, 401);
      const key = await world.activate(place_());
      assert.equal((await world.asStore(key.key, 'GET', `${base()}/candidates.${format}?source=receipts&from=2026-11-01&to=2026-12-01`)).status, 403);
    }
  });

  it('reads the customers of an export in one aggregation, in the order of the list, in batches and never beyond its limit', async () => {
    await unpaidSale();
    await unpaidSale({ customer: { _id: buyer2, companyName: 'Beta Srl' } });
    await unpaidSale({ customer: { _id: privateBuyer, name: 'Mario', surname: 'Rossi' }, customerType: 1 });
    await unpaidSale({ customer: null });
    const principal = principalOf('SA', { groupId: g().groupId });
    const access = (await accessFor(principal, g().groupId))!;
    const repository = createDeferredInvoicesRepository(ctx.databases);
    const read = async (limit: number, size: number): Promise<string[][]> => {
      const batches: string[][] = [];
      for await (const kept of repository.streamGroups(principal, access, 'receipts', {}, limit, size)) {
        batches.push(kept.map((row) => row.customer!));
      }
      return batches;
    };
    const everything = await read(10, 2);
    assert.deepEqual(everything.map((kept) => kept.length), [2, 1]);
    assert.deepEqual(everything.flat(), [hex(buyer), hex(buyer2), hex(privateBuyer)].sort());
    assert.deepEqual(await read(2, 5), [everything.flat().slice(0, 2)]);
    const [first] = (await read(1, 1))[0]!;
    assert.equal(first, everything[0]![0]);
    assert.equal(await repository.countGroups(principal, access, 'receipts', {}, 1), 2, 'the count stops one past the limit');
    assert.equal(await repository.countGroups(principal, access, 'receipts', {}, 10), 3);
  });

  it('has the rate limit of the exports of the documents, per user, shared by the two formats', async () => {
    const user = await fresh();
    const params = { source: 'receipts', ...PERIOD };
    for (let attempt = 0; attempt < 40; attempt += 1) {
      assert.equal((await file(attempt % 2 === 0 ? 'csv' : 'xlsx', params, user)).response.status, 200, String(attempt));
    }
    assert.equal((await file('csv', params, user)).response.status, 429);
    assert.equal((await file('xlsx', params, user)).response.status, 429);
    assert.equal((await candidates(user, params)).status, 200);
  });
});
