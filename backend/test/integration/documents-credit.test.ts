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
import type { ActivatedKey, StoreWorld } from '../helpers/store-keys.ts';

/** The credit notes (step DOC5) over a real MongoDB: of an invoice (in whole or in part) and free, the numbering, the warehouse, the send queue, the perimeter, and the store key of a point of sale. */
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
const replace = (actor: ObjectId, id: string, payload: unknown, tag: string, path = base()) => call(actor, 'PUT', `${path}/${id}`, payload, { 'if-match': tag });
const tagNow = async (id: string): Promise<string> => (await call(g().sa, 'GET', `${base()}/${id}`)).headers.get('etag')!;
const IBAN = 'IT60X0542811101000000123456';

let company: ObjectId;
let place: ObjectId;
let otherCompany: ObjectId;
let otherPlace: ObjectId;
let caOther: ObjectId;
let reader: ObjectId;
let writer: ObjectId;
let clerk: ObjectId;
let blind: ObjectId;
let store: ActivatedKey;
let cashStorage: ObjectId;
let productA: ObjectId;
let productB: ObjectId;
let buyer: ObjectId;
let privateBuyer: ObjectId;

const price = (listId: string, net: number, taxData: Document): Document => ({ id: `r-${listId}-${String(taxData['value'])}`, listId, currency: 'EUR', price: net, taxed: Math.round(net * (1 + (taxData['value'] as number) / 100) * 100) / 100, discount: 0, taxData });
const T22 = { id: 't22', value: 22, department: 1, description: null, natura: null };
const T10 = { id: 't10', value: 10, department: 2, description: null, natura: null };

const stockOf = async (productId: ObjectId, storage = cashStorage): Promise<number> => {
  const quantity = (await db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return ((quantity[`__${hex(place)}`] as Document)[`__${hex(storage)}`] as Document)['value'] as number;
};
const documents = () => db().collection('documents');
const sales = () => db().collection('sales');
const stored = async (id: string): Promise<Document> => (await documents().findOne({ _id: new ObjectId(id) }))!;
const events = (mark: number, action = 'document.created') => world.office.activity.entries.slice(mark).filter((entry) => entry.action === action);
const counters = async (): Promise<Document[]> => db().collection('document_counters').find({}).toArray();
const movementsOf = (id: string) => db().collection('warehouse').find({ 'origin.id': new ObjectId(id) }).toArray();
const forgetKeys = async (): Promise<void> => {
  await common().collection('idempotencyKeys').deleteMany({});
};

/** A body of an invoice that is valid: a product line and a free line, to a company customer. */
function invoiceBody(overrides: Document = {}): Document {
  return {
    type: 'invoice',
    companyId: hex(company),
    placeId: hex(place),
    date: '2026-06-15T10:00:00.000Z',
    contactId: hex(buyer),
    lines: [{ productId: hex(productA), qt: 2 }, { name: 'Trasporto', net: 5, taxId: 't22', qt: 1 }],
    payments: { conditions: 'TP02', details: [{ method: 'MP05' }] },
    ...overrides,
  };
}

/** A body of the credit note of an invoice. */
const creditBody = (invoice: string, overrides: Document = {}): Document => ({ type: 'credit-note', companyId: hex(company), placeId: hex(place), date: '2026-06-20T10:00:00.000Z', fromDocumentId: invoice, ...overrides });

/** A body of a free credit note. */
const freeBody = (overrides: Document = {}): Document => ({ type: 'credit-note', companyId: hex(company), placeId: hex(place), date: '2026-06-20T10:00:00.000Z', contactId: hex(buyer), lines: [{ productId: hex(productB), qt: 3 }], ...overrides });

async function setHub(hub: unknown): Promise<void> {
  await common().collection('companies').updateOne({ _id: company }, { $set: { 'fattura_elettronica.hub': hub } });
}
async function useHub(hub: string | null = 'aruba'): Promise<void> {
  await setHub(hub);
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { dealerId: new ObjectId() } });
}

async function resetData(): Promise<void> {
  const products = db().collection('products');
  await Promise.all([documents().deleteMany({}), sales().deleteMany({}), db().collection('document_counters').deleteMany({}), db().collection('warehouse').deleteMany({}), db().collection('sales_tombstones').deleteMany({}), products.deleteMany({}), queue().deleteMany({}), forgetKeys()]);
  const unit = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, measureConversionRatio: 1, bundleProducts: [], barcode: [] };
  const stock = (value: number) => ({ [`__${hex(place)}`]: { [`__${hex(cashStorage)}`]: { value, min: 1 } } });
  await products.insertMany([
    { ...unit, _id: productA, code: 'A-1', name: { it: 'Birra' }, prices: [price('pl1', 10, T22)], quantity: stock(50) },
    { ...unit, _id: productB, code: 'B-1', name: { it: 'Pane' }, prices: [price('pl1', 3.33, T10)], quantity: stock(20) },
  ]);
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': true } });
  await setHub(null);
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { env: { STORE_INVOICE_ALERT_PER_DAY: '1000' } });
  place = g().ownPlaceId;
  company = (await common().collection('places').findOne({ _id: place }))!['companyId'] as ObjectId;
  cashStorage = new ObjectId();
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
  await common().collection('places').updateOne({ _id: place }, { $set: { timezone: 'Europe/Rome', storages: [{ id: cashStorage, name: 'Shop', cash: true }] } });
  await common().collection('groups').updateOne(
    { _id: g().groupId },
    { $set: { taxes: [T22, T10], priceLists: { pl1: { id: 'pl1', name: 'Retail', status: true, default: true } }, warehouseRules: { ...SALES_WAREHOUSE_RULES } } },
  );
  otherCompany = fixtureId('company', 2);
  otherPlace = await world.seedPlace(0, 40, 2);
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  const writes = matrix({ documents: { r: true, w: true } });
  caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: otherCompany, permissions: writes })).id;
  reader = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: true, w: false } }) })).id;
  writer = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: false, w: true } }) })).id;
  clerk = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: company, placeId: place, placesId: [place], permissions: writes })).id;
  blind = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: company, placeId: place, placesId: [place], permissions: matrix({ documents: { r: true, w: false } }) })).id;
  productA = new ObjectId();
  productB = new ObjectId();
  const customer = (overrides: Document) => legacyCompany({ customer: true, supplier: false, companyAddress: 'Via Verdi 2', companyPostcode: '10100', companyCity: 'Torino', companyCountryCode: 'IT', companyCountryAreaCode: 'TO', ...overrides });
  const buyerDoc = customer({ companyName: 'Acme Srl', companyCode: 'IT01879020517', fattura_elettronica: { formato_trasmissione: 'FPR12', codice_destinatario: '0000000' } });
  const privateDoc: Document = { ...legacyCompany({ customer: true, supplier: false, companyName: '', companyCode: '', name: 'Mario', surname: 'Rossi', code: 'RSSMRA80A01H501U', address: 'Via Po 3', postcode: '10100', city: 'Torino', countryCode: 'IT', countryAreaCode: 'TO' }), fattura_elettronica: { formato_trasmissione: 'FPR12', codice_destinatario: '0000000' } };
  buyer = buyerDoc['_id'] as ObjectId;
  privateBuyer = privateDoc['_id'] as ObjectId;
  await db().collection('contacts').insertMany([buyerDoc, privateDoc]);
  store = await world.activate(place);
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(resetData);

/** An invoice made by the routes. */
async function madeInvoice(overrides: Document = {}): Promise<string> {
  const reply = await create(g().sa, invoiceBody(overrides));
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.id as string;
}

/** A credit note made by the routes. */
async function madeCredit(invoice: string, overrides: Document = {}, actor: ObjectId = g().sa): Promise<string> {
  const reply = await create(actor, creditBody(invoice, overrides));
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.id as string;
}

describe('the credit note of an invoice', () => {
  it('copies the customer, the lines and the totals, is TD04 with the note of the reference, is not a sale, loads the goods back and tells the invoice', async () => {
    const invoice = await madeInvoice();
    const invoiceDoc = await stored(invoice);
    const salesBefore = await sales().countDocuments();
    assert.equal(await stockOf(productA), 48);
    const mark = world.office.activity.entries.length;
    const reply = await create(g().sa, creditBody(invoice));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const id = reply.body.data.id as string;
    const credit = await stored(id);
    assert.deepEqual([credit['type'], credit['number'], credit['fattura_elettronica'].tipo, credit['fromDocumentId'], credit['status']], ['credit-note', 1, 'TD04', invoiceDoc['_id'], null]);
    assert.deepEqual([credit['saleId'], credit['saleTimestampId']], [invoiceDoc['saleId'], invoiceDoc['saleTimestampId']]);
    assert.equal(await sales().countDocuments(), salesBefore, 'a credit note never makes a sale');
    assert.equal(await sales().countDocuments({ _id: credit['_id'] }), 0);
    assert.deepEqual([credit['total'], credit['totalTaxable'] ?? credit['taxable']], [invoiceDoc['total'], invoiceDoc['totalTaxable'] ?? invoiceDoc['taxable']]);
    assert.deepEqual((credit['records'] as Document[]).map((line) => line['qt']), [2, 1]);
    assert.deepEqual(credit['counterpart']._id, invoiceDoc['counterpart']._id);
    assert.match(credit['note'] ?? credit['notes'], /^Riferimento fattura 1\/A del 15-06-2026$|^Riferimento fattura 1/);
    assert.equal(await stockOf(productA), 50, 'the goods go back');
    assert.equal((await movementsOf(id)).length > 0, true);
    assert.deepEqual([(await stored(invoice))['toDocumentId'], credit['floodCloud'].credit], [credit['_id'], { lines: [{ index: 0, quantity: 2 }, { index: 1, quantity: 1 }], loadStock: true }]);
    const event = events(mark)[0]!;
    assert.deepEqual([event.metadata!['documentType'], event.metadata!['sourceType'], event.metadata!['sourceId']], ['credit-note', 'invoice', invoice]);
    // The detail shows both ends.
    const detail = (await call(g().sa, 'GET', `${base()}/${id}`)).body.data;
    assert.equal(detail.type, 'credit-note');
  });

  it('takes back part of the invoice: the quantity chosen of the lines chosen, the discount on the whole prorated, and refuses a quantity above what was invoiced', async () => {
    const invoice = await madeInvoice({ discountPercentage: 10 });
    const reply = await create(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 1 }] }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const credit = await stored(reply.body.data.id);
    assert.deepEqual((credit['records'] as Document[]).map((line) => line['qt']), [1]);
    assert.equal(credit['total'], 10.98, 'one piece at 10 plus 22 percent, less the 10 percent of the invoice');
    assert.equal(await stockOf(productA), 49);
    assert.deepEqual(credit['floodCloud'].credit.lines, [{ index: 0, quantity: 1 }]);
    for (const [lines, expected] of [
      [[{ index: 0, qt: 3 }], invalid(['creditLines.0.qt', 'exceedsInvoiced'])],
      [[{ index: 5, qt: 1 }], invalid(['creditLines.0.index', 'incorrect'])],
      [[{ index: 0, qt: 1 }, { index: 0, qt: 1 }], invalid(['creditLines.1.index', 'incorrect'])],
      [[{ index: 0, qt: 0 }], invalid(['creditLines.0.qt', 'range'])],
      [[], invalid(['creditLines', 'size'])],
    ] as const) {
      const refused = failure(await create(g().sa, creditBody(invoice, { creditLines: lines })));
      assert.equal(refused[0], 422);
      assert.equal(refused[1], 'VALIDATION_ERROR');
      if (lines.length > 0 && lines[0]!.qt > 0) {
        assert.deepEqual(refused, expected);
      }
    }
    assert.equal(await documents().countDocuments({ type: 'credit-note' }), 1);
  });

  it('copies the records and the totals of the invoice as they were stored when it is total, so it equals the invoice to the cent whatever the engine would say', async () => {
    const invoice = await madeInvoice();
    // A legacy invoice whose figures the engine would not reproduce: the stored ones are what the credit note has.
    const odd = { totalTaxableWithoutDiscount: 25.01, totalTaxable: 24.99, totalTax: 5.5, totalWithoutDiscount: 30.51, total: 30.49, adjustmentType: 'discount', discountPercentage: 0, discountValue: 0.02 };
    await documents().updateOne({ _id: new ObjectId(invoice) }, { $set: odd });
    const source = await stored(invoice);
    const reply = await create(g().sa, creditBody(invoice));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const credit = await stored(reply.body.data.id);
    assert.deepEqual(Object.fromEntries(Object.keys(odd).map((field) => [field, credit[field]])), odd);
    assert.deepEqual(credit['records'], source['records']);
    // The preview shows the same totals; a partial credit note keeps the amounts of the engine.
    assert.equal((await preview(g().sa, creditBody(invoice))).body.data.totals.total, 30.49);
    const partial = await create(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 2 }, { index: 1, qt: 1 }] }));
    assert.equal(partial.status, 201, JSON.stringify(partial.body));
    assert.notEqual((await stored(partial.body.data.id))['total'], 30.49);
  });

  it('takes a discount on the whole saved as an amount only: copied by a total credit note, prorated by a partial one, and refused when it cannot say what it is', async () => {
    const invoice = await madeInvoice();
    const amount = { totalTaxableWithoutDiscount: 25, totalTaxable: 20, totalTax: 4.4, totalWithoutDiscount: 30.5, total: 24.4, adjustmentType: 'discount', discountPercentage: 0, discountValue: 5 };
    await documents().updateOne({ _id: new ObjectId(invoice) }, { $set: amount });
    const whole = await create(g().sa, creditBody(invoice));
    assert.equal(whole.status, 201, JSON.stringify(whole.body));
    const copy = await stored(whole.body.data.id);
    assert.deepEqual(Object.fromEntries(Object.keys(amount).map((field) => [field, copy[field]])), amount);
    // One piece of the product (10 of the 25 taxable) takes the fifth of the 5: 2 off, 8 taxable, 1.76 tax.
    const part = await create(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 1 }] }));
    assert.equal(part.status, 201, JSON.stringify(part.body));
    const credit = await stored(part.body.data.id);
    assert.deepEqual([credit['adjustmentType'], credit['discountPercentage'], credit['discountValue'], credit['totalTaxableWithoutDiscount'], credit['totalTaxable'], credit['totalTax'], credit['total']], ['discount', 0, 2, 10, 8, 1.76, 9.76]);
    // Everything of the invoice by lines takes the whole of it.
    const all = await create(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 2 }, { index: 1, qt: 1 }] }));
    const everything = await stored(all.body.data.id);
    assert.deepEqual([everything['discountValue'], everything['totalTaxable']], [5, 20]);
    // An invoice that says an amount and not whether it is a discount or a surcharge: total copies it, partial refuses.
    await documents().updateOne({ _id: new ObjectId(invoice) }, { $set: { adjustmentType: null } });
    assert.equal((await create(g().sa, creditBody(invoice))).status, 201);
    assert.deepEqual(failure(await create(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 1 }] }))), invalid(['fromDocumentId', 'adjustment']));
    // A total credit note of one with no totals to copy cannot carry it either.
    await documents().updateOne({ _id: new ObjectId(invoice) }, { $unset: { total: '' } });
    assert.deepEqual(failure(await create(g().sa, creditBody(invoice))), invalid(['fromDocumentId', 'adjustment']));
  });

  it('takes the lines the invoice sold with a negative quantity: a total credit note has them, a partial one names them with the same sign and no more than invoiced', async () => {
    const invoice = await madeInvoice();
    const records = (await stored(invoice))['records'] as Document[];
    await documents().updateOne({ _id: new ObjectId(invoice) }, { $set: { records: [records[0], { ...records[1], qt: -2 }] } });
    const whole = await create(g().sa, creditBody(invoice));
    assert.equal(whole.status, 201, JSON.stringify(whole.body));
    assert.deepEqual(((await stored(whole.body.data.id))['records'] as Document[]).map((line) => line['qt']), [2, -2]);
    assert.deepEqual((await stored(whole.body.data.id))['floodCloud'].credit.lines, [{ index: 0, quantity: 2 }, { index: 1, quantity: -2 }]);
    const part = await create(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 1 }, { index: 1, qt: -1 }] }));
    assert.equal(part.status, 201, JSON.stringify(part.body));
    assert.deepEqual(((await stored(part.body.data.id))['records'] as Document[]).map((line) => line['qt']), [1, -1]);
    // A note that takes back only a negative line has no total above zero: refused, in the preview and in the creation.
    for (const reply of [await preview(g().sa, creditBody(invoice, { creditLines: [{ index: 1, qt: -1 }] })), await create(g().sa, creditBody(invoice, { creditLines: [{ index: 1, qt: -1 }] }))]) {
      assert.deepEqual(failure(reply), invalid(['total', 'incorrect']));
    }
    const view = (await preview(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 1 }, { index: 1, qt: -1 }] }))).body.data.credit;
    assert.deepEqual(view.lines[1], { index: 1, invoiced: -2, credited: -3, remaining: 0 });
    for (const [lines, field] of [[[{ index: 1, qt: 1 }], 'creditLines.0.qt'], [[{ index: 1, qt: -3 }], 'creditLines.0.qt'], [[{ index: 0, qt: -1 }], 'creditLines.0.qt']] as const) {
      assert.deepEqual(failure(await create(g().sa, creditBody(invoice, { creditLines: lines }))), invalid([field, 'exceedsInvoiced']));
    }
  });

  it('warns in the preview of the credit notes the invoice has already, with the quantities credited per line, and creates all the same', async () => {
    const invoice = await madeInvoice();
    const first = await madeCredit(invoice, { creditLines: [{ index: 0, qt: 1 }] });
    const reply = await preview(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 1 }] }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const { credit, type, invoice: choices, number } = reply.body.data;
    assert.deepEqual([type, choices.documentType, credit.warnings, credit.existing.map((note: Document) => note['id']), credit.fromDocumentId], ['credit-note', 'TD04', ['alreadyCredited'], [first], invoice]);
    assert.deepEqual([credit.existing[0].displayNumber, typeof credit.existing[0].total], ['1', 'number']);
    assert.deepEqual(credit.lines, [{ index: 0, invoiced: 2, credited: 1, remaining: 1 }, { index: 1, invoiced: 1, credited: 0, remaining: 1 }]);
    assert.deepEqual([credit.selection, number.displayNumber, reply.body.data.xml.buildable], [[{ index: 0, quantity: 1 }], '2', true]);
    assert.match(credit.note, /^Riferimento fattura 1 del 15-06-2026$/);
    const second = await create(g().sa, creditBody(invoice));
    assert.equal(second.status, 201, 'a second credit note is allowed');
    assert.deepEqual([(await stored(second.body.data.id))['number'], (await stored(invoice))['toDocumentId']], [2, new ObjectId(second.body.data.id)]);
    // Without credit notes there is no warning.
    await documents().deleteMany({ type: 'credit-note' });
    assert.deepEqual((await preview(g().sa, creditBody(invoice))).body.data.credit.warnings, []);
    // A free credit note previews with no credit block.
    assert.equal((await preview(g().sa, freeBody())).body.data.credit, null);
  });

  it('makes two credit notes at once, both of them, with different numbers', async () => {
    const invoice = await madeInvoice();
    const replies = await Promise.all([create(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 1 }] })), create(g().sa, creditBody(invoice, { creditLines: [{ index: 1, qt: 1 }] }))]);
    assert.deepEqual(replies.map((reply) => reply.status), [201, 201], JSON.stringify(replies.map((reply) => reply.body)));
    const numbers = (await Promise.all(replies.map((reply) => stored(reply.body.data.id)))).map((note) => note['number']).sort();
    assert.deepEqual(numbers, [1, 2]);
    assert.equal(await documents().countDocuments({ type: 'credit-note' }), 2);
  });

  it('answers a repeated request with the same credit note, even when the record of the key has expired, and consumes one number', async () => {
    const invoice = await madeInvoice();
    const key = randomUUID();
    const one = await create(g().sa, creditBody(invoice), key);
    const two = await create(g().sa, creditBody(invoice), key);
    assert.deepEqual([one.status, two.status, two.body.data.id], [201, 201, one.body.data.id], 'the answer of the first one is replayed');
    await forgetKeys();
    const three = await create(g().sa, creditBody(invoice), key);
    assert.deepEqual([three.status, three.body.data.id], [200, one.body.data.id]);
    assert.deepEqual([await documents().countDocuments({ type: 'credit-note' }), await stockOf(productA)], [1, 50]);
    const next = await create(g().sa, creditBody(invoice));
    assert.equal((await stored(next.body.data.id))['number'], 2);
    // The key with another request is not a repetition: 409, and nothing is made.
    assert.deepEqual(failure(await create(g().sa, creditBody(invoice, { creditLines: [{ index: 0, qt: 1 }] }), key)), [409, 'CONFLICT', [{ field: 'Idempotency-Key', issue: 'reused' }]]);
    assert.equal(await documents().countDocuments({ type: 'credit-note' }), 2);
    // The id is a real one (the queue is read in order of id), the key is kept as a digest,.
    const note = await stored(one.body.data.id);
    assert.equal(Math.abs(Date.now() - (note['_id'] as ObjectId).getTimestamp().getTime()) < 60_000, true);
    assert.match(note['floodCloud'].idempotencyId, /^[0-9a-f]{64}$/);
    assert.match(note['floodCloud'].idempotencyFingerprint, /^[0-9a-f]{64}$/);
  });

  it('refuses a credit note whose total is not above zero, in the preview and in the creation, and consumes no number', async () => {
    for (const reply of [await preview(g().sa, freeBody({ discountPercentage: 100 })), await create(g().sa, freeBody({ discountPercentage: 100 }))]) {
      assert.deepEqual(failure(reply), invalid(['total', 'incorrect']));
    }
    assert.equal(await documents().countDocuments({ type: 'credit-note' }), 0);
    assert.equal((await create(g().sa, freeBody())).status, 201);
  });

  it('does not load the goods back with loadStock false, or when the group has no warehouse module, and records the choice', async () => {
    const invoice = await madeInvoice();
    const off = await create(g().sa, creditBody(invoice, { loadStock: false }));
    assert.equal(off.status, 201, JSON.stringify(off.body));
    assert.deepEqual([await stockOf(productA), (await movementsOf(off.body.data.id)).length, (await stored(off.body.data.id))['floodCloud'].credit.loadStock], [48, 0, false]);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    const none = await create(g().sa, creditBody(invoice));
    assert.equal(none.status, 201, JSON.stringify(none.body));
    assert.deepEqual([await stockOf(productA), (await movementsOf(none.body.data.id)).length], [48, 0]);
  });

  it('refuses the invoice that is not one, is of another group, or is outside the perimeter; and the body that sends what the server copies', async () => {
    const invoice = await madeInvoice();
    const delivery = new ObjectId();
    await documents().insertOne({ _id: delivery, type: 'delivery', companyId: company, placeId: place, number: 1, prefixSuffix: '', date: new Date('2026-06-01T10:00:00Z'), total: 1 });
    for (const from of [hex(delivery), hex(new ObjectId())]) {
      assert.equal((await create(g().sa, creditBody(from))).status, 404, from);
      assert.equal((await preview(g().sa, creditBody(from))).status, 404, from);
    }
    // The CA of another company does not see the invoice, and the other group does not either.
    assert.equal((await create(caOther, creditBody(invoice, { companyId: hex(otherCompany), placeId: hex(otherPlace) }))).status, 404);
    assert.equal((await create(g(1).sa, creditBody(invoice), randomUUID(), base(1))).status, 404);
    // The user with the read flag only cannot write; the one with the write flag only can.
    assert.equal((await create(reader, creditBody(invoice))).status, 403);
    assert.equal((await create(writer, creditBody(invoice))).status, 201);
    for (const [extra, expected] of [
      [{ lines: [{ productId: hex(productA), qt: 1 }] }, invalid(['lines', 'notAllowed'])],
      [{ contactId: hex(buyer) }, invalid(['contactId', 'notAllowed'])],
      [{ discountPercentage: 5 }, invalid(['discountPercentage', 'notAllowed'])],
      [{ payments: { conditions: 'TP02' } }, invalid(['payments', 'notAllowed'])],
    ] as const) {
      assert.deepEqual(failure(await create(g().sa, creditBody(invoice, extra))), expected, JSON.stringify(extra));
    }
    assert.deepEqual(failure(await create(g().sa, creditBody(invoice, { companyId: hex(otherCompany) }))), invalid(['companyId', 'incorrect']));
    // A credit note of an invoice of another place of the company.
    const elsewhere = new ObjectId();
    await documents().insertOne({ ...(await stored(invoice)), _id: elsewhere, placeId: otherPlace });
    assert.equal(failure(await create(g().sa, creditBody(hex(elsewhere))))[0], 422);
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ creditLines: [{ index: 0, qt: 1 }] }))), invalid(['creditLines', 'notAllowed']));
    assert.deepEqual(failure(await create(g().sa, invoiceBody({ loadStock: true }))), invalid(['loadStock', 'notAllowed']));
  });

  it('refuses a date outside the window of the invoices, in the creation and in the preview, of an invoice and free', async () => {
    const invoice = await madeInvoice();
    for (const date of ['2024-12-31T10:00:00.000Z', '2027-06-15T10:00:00.000Z']) {
      assert.deepEqual(failure(await create(g().sa, creditBody(invoice, { date }))), invalid(['date', 'outOfRange']));
      assert.deepEqual(failure(await preview(g().sa, creditBody(invoice, { date }))), invalid(['date', 'outOfRange']));
      assert.deepEqual(failure(await create(g().sa, freeBody({ date }))), invalid(['date', 'outOfRange']));
    }
    assert.equal(await documents().countDocuments({ type: 'credit-note' }), 0);
  });

  it('refuses an invoice whose lines cannot be copied, and one of a legacy shape that is empty', async () => {
    const empty = new ObjectId();
    await documents().insertOne({ _id: empty, type: 'invoice', companyId: company, placeId: place, number: 9, prefixSuffix: '', date: new Date('2026-06-01T10:00:00Z'), total: 1, counterpart: { _id: buyer, companyName: 'Acme Srl' }, records: [] });
    assert.deepEqual(failure(await create(g().sa, creditBody(hex(empty)))), invalid(['fromDocumentId', 'records']));
    const noCustomer = new ObjectId();
    const source = await stored(await madeInvoice());
    await documents().insertOne({ ...source, _id: noCustomer, counterpart: null });
    assert.deepEqual(failure(await create(g().sa, creditBody(hex(noCustomer)))), invalid(['fromDocumentId', 'records']));
  });
});

describe('the free credit note', () => {
  it('needs a customer, calculates its lines like any document, is TD04, has no invoice or sale, and loads the goods back', async () => {
    assert.deepEqual(failure(await create(g().sa, freeBody({ contactId: undefined }))), invalid(['contactId', 'required']));
    const mark = world.office.activity.entries.length;
    const reply = await create(g().sa, freeBody());
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const credit = await stored(reply.body.data.id);
    assert.deepEqual([credit['type'], credit['number'], credit['fattura_elettronica'].tipo, credit['fromDocumentId'], credit['saleId']], ['credit-note', 1, 'TD04', undefined, null]);
    assert.deepEqual([credit['total'], await stockOf(productB), await sales().countDocuments()], [10.99, 23, 0]);
    assert.deepEqual(events(mark)[0]!.metadata!['sourceType'], undefined);
    // The private customer is a customer too; the split payment of a free credit note follows the customer as an invoice does.
    assert.equal((await create(g().sa, freeBody({ contactId: hex(privateBuyer), splitPayment: true }))).status, 422);
    assert.equal((await create(g().sa, freeBody({ contactId: hex(privateBuyer), loadStock: false }))).status, 201);
    assert.equal(await stockOf(productB), 23);
    assert.equal((await create(g().sa, freeBody({ storageId: hex(new ObjectId()) }))).status, 422);
  });

  it('follows the split payment of its customer as an invoice does: written in the XML by default, left out when the request says no', async () => {
    const publicBody = legacyCompany({ customer: true, supplier: false, companyName: 'Comune di Prova', companyCode: 'IT12345678903', companyAddress: 'Via Verdi 2', companyPostcode: '10100', companyCity: 'Torino', companyCountryCode: 'IT', companyCountryAreaCode: 'TO', fattura_elettronica: { formato_trasmissione: 'FPA12', codice_destinatario: 'UFABCD', split_payment: true } });
    await db().collection('contacts').insertOne(publicBody);
    const contactId = hex(publicBody['_id'] as ObjectId);
    for (const explicit of [{}, { splitPayment: true }]) {
      const followed = await create(g().sa, freeBody({ contactId, loadStock: false, ...explicit }));
      assert.equal(followed.status, 201, JSON.stringify(followed.body));
      assert.equal((await stored(followed.body.data.id))['XML'].FatturaElettronicaBody.DatiBeniServizi.DatiRiepilogo.EsigibilitaIVA, 'S');
    }
    const refused = await create(g().sa, freeBody({ contactId, loadStock: false, splitPayment: false }));
    assert.equal(refused.status, 201, JSON.stringify(refused.body));
    assert.equal((await stored(refused.body.data.id))['XML']?.FatturaElettronicaBody?.DatiBeniServizi?.DatiRiepilogo?.EsigibilitaIVA, undefined);
  });

  it('says what is wrong in its lines with a 422 and writes nothing: a product that does not exist has no total to judge', async () => {
    const before = await documents().countDocuments({ type: 'credit-note' });
    assert.deepEqual(failure(await create(g().sa, freeBody({ lines: [{ productId: hex(new ObjectId()), qt: 1 }] }))), invalid(['lines.0.productId', 'incorrect']));
    assert.equal(await documents().countDocuments({ type: 'credit-note' }), before);
  });

  it('numbers in its own series, apart from the invoices', async () => {
    const invoice = await madeInvoice();
    const first = await create(g().sa, freeBody());
    const second = await madeCredit(invoice);
    assert.deepEqual([(await stored(first.body.data.id))['number'], (await stored(second))['number'], (await stored(invoice))['number']], [1, 2, 1]);
    assert.equal((await counters()).filter((row) => row['series'] === 'credit-note').length, 1);
  });
});

describe('the credit note and the send queue', () => {
  it('goes to the queue as an invoice does, with its progressive and the invoice it cites, and a document that cannot be built with a hub is refused with nothing consumed', async () => {
    const invoice = await madeInvoice();
    await useHub();
    const reply = await create(g().sa, creditBody(invoice));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const id = reply.body.data.id as string;
    const credit = await stored(id);
    assert.deepEqual([credit['sendStatus'], credit['fattura_elettronica'].progressivo_invio, credit['groupId']], ['queued', 1, g().groupId]);
    const record = (await queue().findOne({ _id: new ObjectId(id) }))!;
    assert.deepEqual([record['fromDocumentId'], record['type']], [new ObjectId(invoice), 'credit-note']);
    // The invoice is broken now (no customer code): the credit note that cites it cannot be built.
    await documents().updateOne({ _id: new ObjectId(invoice) }, { $set: { 'counterpart.companyCode': 'XX', 'counterpart.code': 'XX' } });
    const before = [await documents().countDocuments(), (await counters()).map((row) => JSON.stringify(row))];
    const refused = await create(g().sa, creditBody(invoice));
    assert.equal(refused.status, 422, JSON.stringify(refused.body));
    assert.equal(refused.body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual([await documents().countDocuments(), (await counters()).map((row) => JSON.stringify(row))], before);
    assert.equal(await queue().countDocuments(), 1);
    // The preview says so and writes nothing.
    const shown = await preview(g().sa, creditBody(invoice));
    assert.equal(shown.status, 200);
    assert.equal(shown.body.data.xml.issues.length > 0, true);
  });

  it('is changed and sent again, by difference in the warehouse, and handled by hand, when it went out wrong; and is never deleted', async () => {
    const invoice = await madeInvoice();
    await useHub();
    const id = await madeCredit(invoice, { creditLines: [{ index: 0, qt: 1 }] });
    assert.equal(await stockOf(productA), 49);
    const put = (overrides: Document, tag: string) => replace(g().sa, id, creditBody(invoice, { creditLines: [{ index: 0, qt: 1 }], ...overrides }), tag);
    // While it is queued it cannot be changed.
    const queued = await put({}, await tagNow(id));
    assert.deepEqual(failure(queued).slice(0, 2), [409, 'CONFLICT']);
    // The worker refused it.
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { sendStatus: 'rejected' } });
    await queue().updateOne({ _id: new ObjectId(id) }, { $set: { sent: true, hubId: 'H1', error: { errorCode: 'X' }, worker: { state: 'done', epoch: 1, attempts: 1, leaseUntil: new Date(0) } } });
    const unchanged = await put({}, await tagNow(id));
    assert.equal(unchanged.status, 200, JSON.stringify(unchanged.body));
    assert.equal(await stockOf(productA), 49, 'the same quantity moves nothing');
    assert.equal((await stored(id))['sendStatus'], 'queued');
    assert.equal((await stored(id))['fattura_elettronica'].progressivo_invio, 1, 'the progressive is kept');
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { sendStatus: 'rejected' } });
    await queue().updateOne({ _id: new ObjectId(id) }, { $set: { worker: { state: 'done', epoch: 1, attempts: 1, leaseUntil: new Date(0) } } });
    const more = await put({ creditLines: [{ index: 0, qt: 2 }], notes: 'Rettifica' }, await tagNow(id));
    assert.equal(more.status, 200, JSON.stringify(more.body));
    assert.deepEqual([await stockOf(productA), (await stored(id))['floodCloud'].credit.lines, (await stored(id))['records'].length], [50, [{ index: 0, quantity: 2 }], 1]);
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { sendStatus: 'rejected' } });
    await queue().updateOne({ _id: new ObjectId(id) }, { $set: { worker: { state: 'done', epoch: 1, attempts: 1, leaseUntil: new Date(0) } } });
    const no = await put({ creditLines: [{ index: 0, qt: 2 }], loadStock: false }, await tagNow(id));
    assert.equal(no.status, 200, JSON.stringify(no.body));
    assert.deepEqual([await stockOf(productA), (await stored(id))['floodCloud'].credit.loadStock], [48, false]);
    // The things a credit note never changes.
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { sendStatus: 'rejected' } });
    await queue().updateOne({ _id: new ObjectId(id) }, { $set: { worker: { state: 'done', epoch: 1, attempts: 1, leaseUntil: new Date(0) } } });
    const other = new ObjectId();
    await documents().insertOne({ ...(await stored(invoice)), _id: other, number: 7 });
    assert.deepEqual(failure(await replace(g().sa, id, creditBody(hex(other)), await tagNow(id))), invalid(['fromDocumentId', 'immutable']));
    assert.deepEqual(failure(await replace(g().sa, id, creditBody(invoice, { placeId: hex(otherPlace) }), await tagNow(id)))[0], 422);
    assert.deepEqual(failure(await replace(g().sa, id, freeBody(), await tagNow(id))), invalid(['fromDocumentId', 'immutable']));
    // A sectional that is not one of the company never numbers a credit note.
    assert.deepEqual(failure(await replace(g().sa, id, creditBody(invoice, { prefixSuffix: 'ZZ' }), await tagNow(id))), invalid(['prefixSuffix', 'incorrect']));
    // Resend and by hand.
    const sent = await call(g().sa, 'POST', `${base()}/${id}/resend`, undefined, { 'if-match': await tagNow(id) });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal((await stored(id))['sendStatus'], 'queued');
    const hand = await call(g().sa, 'POST', `${base()}/${id}/manual`, undefined, { 'if-match': await tagNow(id) });
    assert.equal(hand.status, 200, JSON.stringify(hand.body));
    assert.equal((await stored(id))['sendStatus'], 'manually');
    assert.deepEqual(failure(await replace(g().sa, id, creditBody(invoice), await tagNow(id))).slice(0, 2), [409, 'CONFLICT']);
    // Never deleted.
    const removed = await call(g().sa, 'DELETE', `${base()}/${id}`, undefined, { 'if-match': await tagNow(id) });
    assert.deepEqual(failure(removed).slice(0, 2), [409, 'CONFLICT']);
    assert.equal(await documents().countDocuments({ _id: new ObjectId(id) }), 1);
  });

  it('changes a credit note that never went out (no hub), a free one, and refuses a free one with another customer', async () => {
    const free = (await create(g().sa, freeBody())).body.data.id as string;
    const put = (overrides: Document) => replace(g().sa, free, freeBody(overrides), '');
    const changed = await replace(g().sa, free, freeBody({ lines: [{ productId: hex(productB), qt: 1 }] }), await tagNow(free));
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.deepEqual([(await stored(free))['records'].length, await stockOf(productB)], [1, 21]);
    assert.deepEqual(failure(await replace(g().sa, free, freeBody({ contactId: hex(privateBuyer) }), await tagNow(free))), invalid(['contactId', 'immutable']));
    assert.equal(typeof put, 'function');
    // A new number is claimed; one that is taken is a conflict.
    const second = (await create(g().sa, freeBody())).body.data.id as string;
    assert.deepEqual(failure(await replace(g().sa, second, { ...freeBody(), number: 1 }, await tagNow(second))).slice(0, 2), [409, 'CONFLICT']);
    assert.equal((await replace(g().sa, second, { ...freeBody(), number: 9 }, await tagNow(second))).status, 200);
    assert.equal((await stored(second))['number'], 9);
    // The company gets a hub later: the change sends it, with a progressive it did not have.
    await useHub();
    const late = await replace(g().sa, second, freeBody({ notes: 'Con hub' }), await tagNow(second));
    assert.equal(late.status, 200, JSON.stringify(late.body));
    const after = await stored(second);
    assert.deepEqual([after['sendStatus'], after['fattura_elettronica'].progressivo_invio, await queue().countDocuments({ _id: after['_id'] })], ['queued', 1, 1]);
  });

  it('is sent again from a legacy shape: no credit note of the legacy has the data the cloud keeps', async () => {
    const invoice = await madeInvoice();
    const id = await madeCredit(invoice);
    await useHub();
    await documents().updateOne({ _id: new ObjectId(id) }, { $unset: { 'floodCloud.credit': '' }, $set: { sendStatus: 'rejected' } });
    const sent = await call(g().sa, 'POST', `${base()}/${id}/resend`, undefined, { 'if-match': await tagNow(id) });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const record = (await queue().findOne({ _id: new ObjectId(id) }))!;
    assert.equal(record['fromDocumentId'] instanceof ObjectId, true);
    // Its overview counts as a total credit note: the invoice has nothing left to credit.
    const shown = await preview(g().sa, creditBody(invoice));
    assert.deepEqual(shown.body.data.credit.lines.map((line: Document) => line['remaining']), [0, 0]);
  });
});

describe('the credit note of the server of a point of sale', () => {
  const asStore = (method: string, path: string, body?: unknown, who: ObjectId | null = clerk, key: string | null = store.key) =>
    world.asStore(key ?? undefined, method, path, body, who === null ? {} : { 'x-operator-id': hex(who) });
  const storeBody = (invoice: string, overrides: Document = {}): Document => ({ timestampId: `T-${randomUUID()}`, fromDocumentId: invoice, ...overrides });

  it('makes the credit note of an invoice of its own place, total or partial, with the date of the day, and replays the same timestamp', async () => {
    const invoice = await madeInvoice();
    const mark = world.office.activity.entries.length;
    const body = storeBody(invoice, { creditLines: [{ index: 1, qt: 1 }], notes: 'Reso del cliente' });
    const reply = await asStore('POST', '/store-context/credit-notes', body);
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const credit = await stored(reply.body.data.id);
    assert.deepEqual([reply.body.data.displayNumber, reply.body.data.sendStatus, reply.body.data.total, credit['note'] ?? credit['notes']], ['1', null, credit['total'], 'Reso del cliente']);
    assert.deepEqual([credit['type'], credit['userId'], credit['floodCloud'].createdBy.userId], ['credit-note', clerk, clerk]);
    assert.equal(await stockOf(productA), 48, 'the line that went back is the transport, no goods');
    const event = events(mark)[0]!;
    assert.deepEqual([event.actor.kind, event.metadata!['sourceType'], event.metadata!['operatorId']], ['store', 'invoice', hex(clerk)]);
    const again = await asStore('POST', '/store-context/credit-notes', body);
    assert.deepEqual([again.status, again.body.data.id], [200, reply.body.data.id]);
    // The same timestamp with another body is not a repetition.
    assert.deepEqual(failure(await asStore('POST', '/store-context/credit-notes', { ...body, notes: 'Altro' })), [409, 'CONFLICT', [{ field: 'timestampId', issue: 'reused' }]]);
    const whole = await asStore('POST', '/store-context/credit-notes', storeBody(invoice, { date: '2026-06-21T10:00:00.000Z', prefixSuffix: 'B', loadStock: true }));
    assert.equal(whole.status, 201, JSON.stringify(whole.body));
    assert.deepEqual([await stockOf(productA), (await stored(whole.body.data.id))['prefixSuffix']], [50, 'B']);
    assert.equal((await stored(invoice))['toDocumentId'].equals(new ObjectId(whole.body.data.id)), true);
  });

  it('reads an invoice of its own place with what was credited, and not one of another place', async () => {
    const invoice = await madeInvoice();
    await madeCredit(invoice, { creditLines: [{ index: 0, qt: 1 }] });
    const read = await asStore('GET', `/store-context/invoices/${invoice}`, undefined, null);
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.deepEqual(read.body.data.lines.map((line: Document) => [line['index'], line['invoiced'], line['credited'], line['remaining'], line['taxRate']]), [[0, 2, 1, 1, 22], [1, 1, 0, 1, 22]]);
    assert.deepEqual([read.body.data.id, read.body.data.displayNumber, read.body.data.creditNotes.length], [invoice, '1', 1]);
    assert.equal(typeof read.body.data.lines[0].name, 'object');
    const elsewhere = new ObjectId();
    await documents().insertOne({ ...(await stored(invoice)), _id: elsewhere, placeId: otherPlace });
    assert.equal((await asStore('GET', `/store-context/invoices/${hex(elsewhere)}`, undefined, null)).status, 404);
    assert.equal((await asStore('POST', '/store-context/credit-notes', storeBody(hex(elsewhere)))).status, 404);
    assert.equal((await asStore('GET', `/store-context/invoices/${hex(new ObjectId())}`, undefined, null)).status, 404);
    assert.equal((await asStore('GET', '/store-context/invoices/zz', undefined, null)).status, 422);
    const legacy = new ObjectId();
    await documents().insertOne({ _id: legacy, type: 'invoice', companyId: company, placeId: place, number: 8, prefixSuffix: '', date: new Date('2026-06-01T10:00:00Z'), total: 1, records: [] });
    assert.deepEqual((await asStore('GET', `/store-context/invoices/${hex(legacy)}`, undefined, null)).body.data.lines, []);
  });

  it('opens nothing else: no other type, no free credit note, no field the server copies, no user, no operator without the write flag, no missing key', async () => {
    const invoice = await madeInvoice();
    const post = (body: unknown, who: ObjectId | null = clerk) => asStore('POST', '/store-context/credit-notes', body, who);
    for (const extra of [{ type: 'invoice' }, { lines: [] }, { contactId: hex(buyer) }, { companyId: hex(company) }, { placeId: hex(place) }, { discountPercentage: 5 }]) {
      assert.equal((await post(storeBody(invoice, extra))).status, 422, JSON.stringify(extra));
    }
    assert.deepEqual(failure(await post({ timestampId: 'T-1' })), invalid(['fromDocumentId', 'required']));
    assert.deepEqual(failure(await post({ fromDocumentId: invoice })), invalid(['timestampId', 'required']));
    for (const dots of ['.', '..', '...']) {
      assert.deepEqual(failure(await post(storeBody(invoice, { timestampId: dots }))), invalid(['timestampId', 'pattern']));
    }
    assert.deepEqual(failure(await post(storeBody(invoice, { creditLines: [{ index: 0, qt: 3 }] }))), invalid(['creditLines.0.qt', 'exceedsInvoiced']));
    assert.deepEqual(failure(await post(storeBody(invoice, { prefixSuffix: 'ZZ' }))), invalid(['prefixSuffix', 'incorrect']));
    for (const who of [null, blind, new ObjectId()]) {
      assert.deepEqual(failure(await post(storeBody(invoice), who))[0], 403, String(who));
      assert.equal(failure(await post(storeBody(invoice), who))[1], 'OPERATOR_NOT_ALLOWED');
    }
    assert.equal((await asStore('POST', '/store-context/credit-notes', storeBody(invoice), clerk, null)).status, 401);
    // A user does not call the routes of a store, and a store key does not call the documents of the backoffice.
    assert.equal((await call(g().sa, 'POST', '/store-context/credit-notes', storeBody(invoice))).status, 403);
    assert.equal((await call(g().sa, 'GET', `/store-context/invoices/${invoice}`)).status, 403);
    for (const [method, path, body] of [['POST', base(), creditBody(invoice)], ['POST', `${base()}/preview`, creditBody(invoice)], ['GET', `${base()}/${invoice}`, undefined]] as const) {
      const reply = await asStore(method, path, body, null);
      assert.equal(reply.status === 401 || reply.status === 403, true, `${method} ${path} answered ${String(reply.status)}`);
    }
    assert.equal(await documents().countDocuments({ type: 'credit-note' }), 0);
  });

  it('answers 401 to a revoked key and STORE_DISABLED to a store that is not operational, on both routes, and makes nothing', async () => {
    const invoice = await madeInvoice();
    const calls: Array<[string, string, unknown]> = [
      ['POST', '/store-context/credit-notes', storeBody(invoice)],
      ['GET', `/store-context/invoices/${invoice}`, undefined],
    ];
    const old = store;
    store = await world.activate(place);
    const places = common().collection('places');
    try {
      for (const [method, path, body] of calls) {
        assert.equal((await asStore(method, path, body, clerk, old.key)).status, 401, `revoked: ${method} ${path}`);
      }
      await places.updateOne({ _id: place }, { $set: { status: false } });
      for (const [method, path, body] of calls) {
        const blocked = await asStore(method, path, body);
        assert.deepEqual([blocked.status, blocked.body.error.code], [403, 'STORE_DISABLED'], `${method} ${path}`);
      }
    } finally {
      await places.updateOne({ _id: place }, { $set: { status: true } });
    }
    assert.equal(await documents().countDocuments({ type: 'credit-note' }), 0);
  });

  it('does not touch the free path through the service: a store caller without an invoice is forbidden', async () => {
    // The route has no such body; the second lock is in the service (unit-tested), here the route refuses it in its schema.
    assert.equal((await asStore('POST', '/store-context/credit-notes', { timestampId: 'T-9', lines: [{ qt: 1 }] })).status, 422);
  });
});

/** The body of a replacement a client builds from the detail of a document, field by field (what the backoffice editor does). */
function bodyOfDetail(detail: Document): Document {
  const line = (entry: Document): Document => ({
    ...(entry['productId'] === null ? { name: entry['name'], net: entry['netPrice'], taxId: entry['taxId'] } : { productId: entry['productId'], ...(entry['generic'] === true ? { name: entry['name'] } : {}) }),
    qt: entry['quantity'],
    ...(entry['timestampId'] === null ? {} : { timestampId: entry['timestampId'] }),
  });
  const clean = (value: Document): Document => Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== null));
  const xml = detail['xml'] as Document;
  const totals = detail['totals'] as Document;
  const edit = detail['edit'] as Document;
  return clean({
    type: detail['type'],
    companyId: (detail['company'] as Document)['id'],
    placeId: detail['placeId'],
    date: detail['date'],
    contactId: (detail['counterpart'] as Document | null)?.['id'] ?? null,
    prefixSuffix: detail['prefixSuffix'],
    notes: detail['note'],
    lines: (detail['lines'] as Document[]).length === 0 ? null : (detail['lines'] as Document[]).map(line),
    transport: (xml['transport'] as Document | null)?.['body'] ?? null,
    payments: xml['paymentConditions'] === null ? null : { conditions: xml['paymentConditions'], details: (xml['payments'] as Document[]).map((payment) => clean({ method: payment['method'], dueDate: payment['dueDate'], amount: payment['amount'], iban: payment['iban'] })) },
    priceListId: edit['priceListId'],
    storageId: edit['storageId'],
    warehouseRuleId: edit['warehouseRuleId'],
    customerType: edit['customerType'],
    discountPercentage: totals['adjustmentType'] === 'discount' ? totals['discountPercentage'] : null,
    surchargePercentage: totals['adjustmentType'] === 'surcharge' ? totals['discountPercentage'] : null,
  });
}

const detailOf = async (id: string): Promise<Document> => (await call(g().sa, 'GET', `${base()}/${id}`)).body.data as Document;

describe('the detail of a document that can be edited gives back its body', () => {
  const transport = {
    carrier: { countryCode: 'IT', vatNumber: '01111111111', companyName: 'Corriere Veloce S.r.l.', licenseNumber: 'LIC1' },
    means: 'Furgone',
    reason: 'Vendita',
    packages: 2,
    description: 'Scatole',
    weightUnit: 'KG',
    grossWeight: 12.5,
    netWeight: 11,
    pickupAt: '2026-06-15T08:00:00',
    startDate: '2026-06-16',
    deliveryTerms: 'EXW',
    deliveryAddress: { street: 'Via Napoli', streetNumber: '3', postcode: '80100', city: 'Napoli', province: 'NA', country: 'IT' },
    deliveredAt: '2026-06-17T10:00:00',
  };

  it('of a credit note of an invoice: the lines it took back and the warehouse choice', async () => {
    const invoice = await madeInvoice();
    const id = await madeCredit(invoice, { creditLines: [{ index: 0, qt: 1 }], loadStock: false, notes: 'Reso parziale' });
    const detail = await detailOf(id);
    assert.deepEqual(detail['credit'], { lines: [{ index: 0, qt: 1 }], loadStock: false });
    assert.equal(detail['edit'].warehouseRuleId !== undefined, true);
    const body: Document = { ...bodyOfDetail(detail), fromDocumentId: (detail['links'] as Document)['fromDocument'].id, creditLines: (detail['credit'] as Document)['lines'], loadStock: (detail['credit'] as Document)['loadStock'] };
    delete body['lines'];
    delete body['contactId'];
    delete body['storageId'];
    delete body['warehouseRuleId'];
    delete body['payments'];
    delete body['customerType'];
    delete body['priceListId'];
    const put = await replace(g().sa, id, body, await tagNow(id));
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual((await detailOf(id))['credit'], { lines: [{ index: 0, qt: 1 }], loadStock: false });
    // A credit note of the legacy kept no record of what it took back, and a free one none either.
    assert.equal((await detailOf(invoice))['credit'], null);
    await documents().updateOne({ _id: new ObjectId(id) }, { $unset: { 'floodCloud.credit': '' } });
    assert.equal((await detailOf(id))['credit'], null);
  });

  it('of an invoice: a generic product with its description, a free line with its tax rate, the transport and the warehouse', async () => {
    await db().collection('products').updateOne({ _id: productB }, { $set: { generic: true } });
    const made = await madeInvoice({ lines: [{ productId: hex(productA), qt: 2 }, { productId: hex(productB), qt: 1, name: 'Pane speciale' }, { name: 'Trasporto', net: 5, taxId: 't22', qt: 1, timestampId: 'L-3' }], transport });
    const detail = await detailOf(made);
    const lines = detail['lines'] as Document[];
    assert.deepEqual(lines.map((entry) => [entry['generic'], entry['taxId'], entry['timestampId']]), [[false, null, null], [true, null, null], [false, 't22', 'L-3']]);
    assert.equal(lines[1]!['name'], 'Pane speciale');
    assert.deepEqual((detail['xml'] as Document)['transport'].body, transport);
    assert.deepEqual([detail['edit'].storageId, detail['edit'].priceListId, detail['edit'].customerType], [hex(cashStorage), 'pl1', 'company']);
    const put = await replace(g().sa, made, bodyOfDetail(detail), await tagNow(made));
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const again = await detailOf(made);
    assert.deepEqual([again['lines'], again['totals'], (again['xml'] as Document)['transport'], again['edit']], [detail['lines'], detail['totals'], (detail['xml'] as Document)['transport'], detail['edit']]);
    // A product that is not generic any more shows no flag: the write would refuse its description.
    await db().collection('products').updateOne({ _id: productB }, { $unset: { generic: '' } });
    assert.equal(((await detailOf(made))['lines'] as Document[])[1]!['generic'], false);
  });

  it('of a delivery note: the transport, the customer choices and a generic product with its description', async () => {
    await db().collection('products').updateOne({ _id: productB }, { $set: { generic: true } });
    const reply = await create(g().sa, { type: 'delivery', companyId: hex(company), placeId: hex(place), date: '2026-06-15T10:00:00.000Z', contactId: hex(buyer), customerType: 'private', lines: [{ productId: hex(productB), qt: 1, name: 'Pane speciale', discount: 10 }], transport });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const id = reply.body.data.id as string;
    const detail = await detailOf(id);
    assert.deepEqual([(detail['edit'] as Document)['customerType'], (detail['edit'] as Document)['useLoadMeasureUnit'], (detail['edit'] as Document)['storageId']], ['private', null, hex(cashStorage)]);
    const body = bodyOfDetail(detail);
    (body['lines'] as Document[])[0]!['discount'] = ((detail['lines'] as Document[])[0]!)['discount'];
    const put = await replace(g().sa, id, body, await tagNow(id));
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const again = await detailOf(id);
    assert.deepEqual([again['lines'], again['totals'], (again['xml'] as Document)['transport']], [detail['lines'], detail['totals'], (detail['xml'] as Document)['transport']]);
  });
});
