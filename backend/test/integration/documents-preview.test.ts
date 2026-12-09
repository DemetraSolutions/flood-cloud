import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryRateLimiter } from '../helpers/activity.ts';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The calculation preview of a document written by hand (step DOC3a) over a real MongoDB: perimeter, isolation of the groups, validation, calculation and the guarantee that nothing is written. */
let ctx: TestDatabases;
let world: StoreWorld;
const limiter = memoryRateLimiter();
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const common = () => ctx.databases.common();
const path = (index = 0) => `/groups/${hex(g(index).groupId)}/documents/preview`;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const IBAN = 'IT60X0542811101000000123456';

let company: ObjectId;
let place: ObjectId;
let otherCompany: ObjectId;
let otherPlace: ObjectId;
let caOther: ObjectId;
let paOther: ObjectId;
let reader: ObjectId;
let writer: ObjectId;
let limited: ObjectId;
let productA: ObjectId;
let productZero: ObjectId;
let productGeneric: ObjectId;
let productBare: ObjectId;
let productTrashed: ObjectId;
let productOfAnotherGroup: ObjectId;
let contactPlain: ObjectId;
let contactCompany: ObjectId;
let contactTrashed: ObjectId;
let contactOfAnotherGroup: ObjectId;
let companyOfAnotherGroup: ObjectId;

const price = (listId: string, net: number, extra: Document = {}, tax: Document = { id: 't22', value: 22, department: 1, description: null, natura: null }): Document => ({
  id: `r-${listId}`,
  listId,
  currency: 'EUR',
  price: net,
  taxed: Math.round(net * (1 + (tax['value'] as number) / 100) * 100) / 100,
  discount: 0,
  taxData: tax,
  fromQt: 1,
  ...extra,
});

/** A body that is valid: a delivery note of one product line and a free line. */
function body(overrides: Document = {}): Document {
  return {
    type: 'delivery',
    companyId: hex(company),
    placeId: hex(place),
    date: '2026-06-15T10:00:00.000Z',
    contactId: hex(contactPlain),
    lines: [{ productId: hex(productA), qt: 2 }, { name: 'Trasporto', net: 5, taxId: 't0', qt: 1 }],
    ...overrides,
  };
}
const preview = (actor: ObjectId, payload: unknown, index = 0) => call(actor, 'POST', path(index), payload);
const failure = (reply: Awaited<ReturnType<typeof call>>) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const counts = async () => ({
  documents: await db().collection('documents').countDocuments(),
  counters: await db().collection('document_counters').countDocuments(),
  products: await db().collection('products').countDocuments(),
  contacts: await db().collection('contacts').countDocuments(),
});

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { rateLimiter: limiter, env: { RATE_LIMIT_DOCUMENTS_PREVIEW_PER_USER: '12' } });
  place = g().ownPlaceId;
  company = (await common().collection('places').findOne({ _id: place }))!['companyId'] as ObjectId;
  await common().collection('companies').updateOne(
    { _id: company },
    {
      $set: {
        name: 'Bar Esempio S.r.l.',
        invoicesPS: 'suffix',
        invoicesPSValues: [{ name: 'A', cash: false }, { name: 'B', cash: false }],
        banks: [{ id: 'bank-1', name: 'Banca Esempio', iban: IBAN, abi: '05428', cab: '11101', bic: 'BLOPIT22' }],
      },
    },
  );
  await common().collection('groups').updateOne(
    { _id: g().groupId },
    {
      $set: {
        taxes: [
          { id: 't22', value: 22, department: 1, description: null, natura: null },
          { id: 't0', value: 0, department: 2, description: 'Escluso art. 15', natura: 'N1' },
        ],
        priceLists: {
          pl1: { id: 'pl1', name: 'Retail', status: true, default: true },
          pl2: { id: 'pl2', name: 'Wholesale', status: true, default: false },
          pl3: { id: 'pl3', name: 'Off', status: false, default: false },
        },
      },
    },
  );
  await common().collection('groups').updateOne({ _id: g(1).groupId }, { $set: { priceLists: { pl1: { id: 'pl1', name: 'Retail', status: true, default: true } } } });
  otherCompany = fixtureId('company', 2);
  companyOfAnotherGroup = (await common().collection('places').findOne({ _id: g(1).ownPlaceId }))!['companyId'] as ObjectId;
  otherPlace = await world.seedPlace(0, 40, 2);
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  const writes = matrix({ documents: { r: true, w: true } });
  caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: otherCompany, permissions: writes })).id;
  paOther = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: otherCompany, placeId: otherPlace, placesId: [otherPlace], permissions: writes })).id;
  reader = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: true, w: false } }) })).id;
  writer = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: false, w: true } }) })).id;
  limited = (await addUser(ctx, world.office, { permissions: writes })).id;

  const products = db().collection('products');
  const base = { type: 'product', categories: ['cat-1'], availability: { pos: true, warehouse: true }, measureLoad: 'cartone', measureConversionRatio: 6, bundleProducts: [] };
  productA = new ObjectId();
  productZero = new ObjectId();
  productGeneric = new ObjectId();
  productBare = new ObjectId();
  productTrashed = new ObjectId();
  productOfAnotherGroup = new ObjectId();
  await products.insertMany([
    { ...base, _id: productA, code: 'A-1', name: { it: 'Birra' }, prices: [price('pl1', 10), price('pl2', 8)] },
    { ...base, _id: productZero, code: 'Z-1', name: { it: 'Servizio esente' }, prices: [price('pl1', 20, {}, { id: 't0', value: 0, department: 2, description: 'Escluso art. 15', natura: 'N1' })] },
    { ...base, _id: productGeneric, code: 'G-1', name: { it: 'Generico' }, generic: true, prices: [price('pl1', 1)] },
    { ...base, _id: productBare, code: 'B-1', name: { it: 'Senza prezzo' }, prices: [price('pl2', 3)] },
    { ...base, _id: productTrashed, code: 'T-1', name: { it: 'Cestinato' }, trash: true, prices: [price('pl1', 3)] },
  ]);
  await db(1).collection('products').insertOne({ ...base, _id: productOfAnotherGroup, code: 'X-1', name: { it: 'Altro gruppo' }, prices: [price('pl1', 3)] });
  const contacts = db().collection('contacts');
  contactPlain = new ObjectId();
  contactCompany = new ObjectId();
  contactTrashed = new ObjectId();
  contactOfAnotherGroup = new ObjectId();
  await contacts.insertMany([
    { _id: contactPlain, customer: true, name: 'Mario', surname: 'Rossi', listId: 'pl2', account: { email: 'secret@example.com' }, notes: 'internal note' },
    { _id: contactCompany, customer: true, companyName: 'Acme Srl', companyCode: 'IT01879020517', listId: 'pl3' },
    { _id: contactTrashed, customer: true, name: 'Gone', trash: true },
  ]);
  await db(1).collection('contacts').insertOne({ _id: contactOfAnotherGroup, customer: true, name: 'Altro' });
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(() => limiter.reset());

describe('POST /v1/groups/{groupId}/documents/preview: access', () => {
  it('follows documents:write (documents.w) for the five roles, never documents.r, and is closed to the anonymous, to a store key, to a public key and to another group', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa, writer]) {
      const reply = await preview(actor, body());
      assert.equal(reply.status, 200, `${hex(actor)} ${JSON.stringify(reply.body)} ${hex(company)}`);
    }
    assert.equal((await preview(reader, body())).status, 403);
    assert.equal((await world.office.call('POST', path(), undefined, body())).status, 401);
    assert.equal((await world.office.call('POST', path(), `fc_pk_${'a'.repeat(43)}`, body())).status, 401);
    const key = await world.activate(place);
    assert.equal((await world.asStore(key.key, 'POST', path(), body())).status, 403);
    // Another dealer or another group: the group does not exist for them.
    assert.equal((await preview(world.office.cluster.dealerB, body())).status, 404);
    assert.equal((await preview(g(1).sa, body())).status, 404);
    assert.equal((await call(g().sa, 'POST', '/groups/x/documents/preview', body())).status, 404);
  });

  it('is limited per user, with the limit of the configuration', async () => {
    for (let n = 0; n < 12; n += 1) {
      assert.equal((await preview(limited, body())).status, 200);
    }
    const refused = await preview(limited, body());
    assert.equal(refused.status, 429);
    assert.equal(refused.body.error.code, 'RATE_LIMITED');
    // Another user is not affected.
    assert.equal((await preview(g().sa, body())).status, 200);
  });
});

describe('POST /v1/groups/{groupId}/documents/preview: calculation', () => {
  it('calculates the lines, the summary by rate and nature and the totals from the catalog of the group, and shows the number that would be given', async () => {
    const reply = await preview(g().sa, body());
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    const data = reply.body.data;
    assert.equal(data.type, 'delivery');
    assert.equal(data.priceListId, 'pl2', 'the price list of the customer');
    assert.equal(data.customerType, 'private');
    assert.deepEqual(
      data.lines.map((line: Document) => [line['index'], line['productId'], line['code'], line['name'], line['quantity'], line['netPrice'], line['taxRate'], line['taxNature'], line['netTotal'], line['grossTotal'], line['source'], line['free']]),
      [
        [0, hex(productA), 'A-1', 'Birra', 2, 8, 22, null, 16, 19.52, 'list', false],
        [1, null, null, 'Trasporto', 1, 5, 0, 'N1', 5, 5, 'explicit', true],
      ],
    );
    assert.deepEqual(
      data.summary.map((row: Document) => [row['taxRate'], row['taxNature'], row['taxable'], row['tax'], row['total']]),
      [
        [22, null, 16, 3.52, 19.52],
        [0, 'N1', 5, 0, 5],
      ],
    );
    assert.equal(data.totals.totalTaxable, 21);
    assert.equal(data.totals.totalTax, 3.52);
    assert.equal(data.totals.total, 24.52);
    assert.deepEqual(data.number, { value: 1, prefixSuffix: '', prefixSuffixPosition: 'suffix', displayNumber: '1', year: 2026, indicative: true, anomalies: [] });
    // The copies the document would keep: the company with its banks, the customer without the price list and without what a document never copies.
    assert.equal(data.company.name, 'Bar Esempio S.r.l.');
    assert.equal(data.company.banks[0].iban, IBAN);
    assert.equal(data.counterpart.name, 'Mario');
    for (const never of ['listId', 'account', 'notes']) {
      assert.ok(!(never in data.counterpart), never);
    }
    assert.ok(!JSON.stringify(reply.body).includes('secret@example.com'));
  });

  it('resolves the price list: the one asked for, else the one of the customer, else the default of the group; a disabled or unknown one is refused', async () => {
    const withList = async (extra: Document) => (await preview(g().sa, body(extra))).body.data?.priceListId;
    assert.equal(await withList({ priceListId: 'pl1' }), 'pl1');
    assert.equal(await withList({}), 'pl2');
    // The customer's list is disabled: the default one applies.
    assert.equal(await withList({ contactId: hex(contactCompany) }), 'pl1');
    assert.equal((await preview(g().sa, body({ contactId: hex(contactCompany) }))).body.data.customerType, 'company');
    assert.deepEqual(failure(await preview(g().sa, body({ priceListId: 'pl3' }))), invalid(['priceListId', 'incorrect']));
    assert.deepEqual(failure(await preview(g().sa, body({ priceListId: 'nope' }))), invalid(['priceListId', 'incorrect']));
    // The type of customer can be said.
    assert.equal((await preview(g().sa, body({ customerType: 'company' }))).body.data.customerType, 'company');
  });

  it('applies the discount of the document to the taxable amount and the tax of every rate, and reports the quantity limits and the missing natures as anomalies', async () => {
    const reply = await preview(g().sa, body({ discountPercentage: 10, priceListId: 'pl1' }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const { totals, summary } = reply.body.data;
    assert.equal(totals.adjustmentType, 'discount');
    assert.equal(totals.totalTaxableWithoutDiscount, 25);
    assert.equal(totals.totalTaxable, 22.5);
    assert.equal(summary.reduce((sum: number, row: { tax: number }) => sum + row.tax, 0).toFixed(2), totals.totalTax.toFixed(2));
    assert.equal(totals.total, Math.round((totals.totalTaxable + totals.totalTax) * 100) / 100);
    assert.deepEqual(reply.body.data.anomalies, []);
  });

  it('writes nothing, and the number it shows follows the counter and the documents without moving them', async () => {
    const before = await counts();
    const first = await preview(g().sa, body({ type: 'estimate', contactId: undefined }));
    assert.equal(first.body.data.number.value, 1);
    assert.equal((await preview(g().sa, body({ type: 'estimate', contactId: undefined }))).body.data.number.value, 1);
    assert.deepEqual(await counts(), before);
    // A document of the legacy with a higher number, in the same year, type and sectional.
    await db().collection('documents').insertOne({ companyId: company, type: 'estimate', prefixSuffix: '', number: 7, date: new Date('2026-03-01T10:00:00Z') });
    assert.equal((await preview(g().sa, body({ type: 'estimate', contactId: undefined }))).body.data.number.value, 8);
    // The sectional of the document: its own counter, and it is printed after the number (the company says `suffix`).
    const sectional = await preview(g().sa, body({ prefixSuffix: 'B' }));
    assert.deepEqual([sectional.body.data.number.value, sectional.body.data.number.prefixSuffix, sectional.body.data.number.displayNumber], [1, 'B', '1B']);
    assert.deepEqual(failure(await preview(g().sa, body({ prefixSuffix: 'Z' }))), invalid(['prefixSuffix', 'incorrect']));
    await db().collection('documents').deleteMany({});
    assert.deepEqual(await counts(), { ...before, documents: 0 });
  });

  it('takes the bank data of a payment from the bank of the company the IBAN names, and refuses an IBAN the company does not have', async () => {
    const payments = (iban: string) => ({ conditions: 'TP02', details: [{ method: 'MP05', dueDate: '2026-07-15', amount: 10, iban }] });
    const ok = await preview(g().sa, body({ type: 'estimate', contactId: undefined, payments: payments(IBAN.toLowerCase()) }));
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(failure(await preview(g().sa, body({ type: 'estimate', payments: payments('IT28W8000000292100645211208') }))), invalid(['payments.details.0.iban', 'incorrect']));
  });

  it('accepts the blocks of the type and the description of a generic product, and refuses what the catalog or the type does not allow', async () => {
    const transport = { means: 'Furgone', carrier: { countryCode: 'IT', vatNumber: '01111111111', companyName: 'Corriere' }, deliveryTerms: 'EXW', packages: 2 };
    assert.equal((await preview(g().sa, body({ transport }))).status, 200);
    assert.equal((await preview(g().sa, body({ type: 'proforma', purchaseOrder: { reference: 'ORD-1', date: '2026-06-01' }, contactId: undefined }))).status, 200);
    assert.equal((await preview(g().sa, body({ type: 'customer-order', orderStatus: 1, contactId: undefined }))).status, 200);
    const order = await preview(g().sa, body({ type: 'order', useLoadMeasureUnit: true, contactId: undefined }));
    assert.equal(order.status, 200, JSON.stringify(order.body));
    assert.equal(order.body.data.lines[0].loadQuantity, 0.333333, 'two pieces in cartons of six');
    const renamed = await preview(g().sa, body({ priceListId: 'pl1', lines: [{ productId: hex(productGeneric), qt: 1, name: 'Servizio' }] }));
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(renamed.body.data.lines[0].name, 'Servizio');
    assert.deepEqual(failure(await preview(g().sa, body({ lines: [{ productId: hex(productA), qt: 1, name: 'Mine' }] }))), invalid(['lines.0.name', 'notAllowed']));
    assert.deepEqual(failure(await preview(g().sa, body({ priceListId: 'pl1', lines: [{ productId: hex(productBare), qt: 1 }] }))), invalid(['lines.0.price', 'priceMissing']));
    assert.deepEqual(failure(await preview(g().sa, body({ lines: [{ name: 'Free', net: 1, taxId: 'nope', qt: 1 }] }))), invalid(['lines.0.taxId', 'incorrect']));
    // The nature of a zero-rate product comes from the catalog.
    const zero = await preview(g().sa, body({ lines: [{ productId: hex(productZero), qt: 1 }], priceListId: 'pl1' }));
    assert.deepEqual([zero.body.data.lines[0].taxRate, zero.body.data.lines[0].taxNature], [0, 'N1']);
  });
});

describe('POST /v1/groups/{groupId}/documents/preview: validation', () => {
  it('refuses unknown fields, operators and the blocks of another type, with a 422 per field', async () => {
    assert.deepEqual(failure(await preview(g().sa, body({ transport: { means: 'Van' }, type: 'estimate' }))), invalid(['transport', 'notAllowed']));
    assert.deepEqual(failure(await preview(g().sa, body({ useLoadMeasureUnit: true }))), invalid(['useLoadMeasureUnit', 'notAllowed']));
    assert.deepEqual(failure(await preview(g().sa, body({ payments: { conditions: 'TP02' } }))), invalid(['payments', 'notAllowed']));
    assert.deepEqual(failure(await preview(g().sa, body({ total: 1 }))), invalid(['total', 'unknown']));
    assert.deepEqual(failure(await preview(g().sa, body({ contactId: undefined }))), invalid(['contactId', 'required']));
    assert.deepEqual(failure(await preview(g().sa, body({ discountPercentage: 5, surchargePercentage: 5 }))), invalid(['surchargePercentage', 'notAllowed']));
    assert.deepEqual(failure(await preview(g().sa, body({ lines: [{ productId: hex(productA), qt: 1, net: 1, gross: 1 }] }))), invalid(['lines.0.gross', 'notAllowed']));
    assert.equal((await preview(g().sa, body({ lines: [] }))).status, 422);
    assert.equal((await preview(g().sa, body({ contactId: { $ne: null } }))).status, 422);
    assert.equal((await call(g().sa, 'POST', path(), '[]')).status, 400);
  });
});

describe('POST /v1/groups/{groupId}/documents/preview: perimeter and isolation', () => {
  it('lets a company administrator and a place administrator preview only inside their company and point of sale, with one answer for every other case', async () => {
    const other = body({ companyId: hex(otherCompany), placeId: hex(otherPlace) });
    assert.equal((await preview(caOther, other)).status, 200);
    assert.equal((await preview(paOther, other)).status, 200);
    // The own point of sale of the group is outside their perimeter, whatever company is named with it.
    const outside = invalid(['placeId', 'incorrect']);
    assert.deepEqual(failure(await preview(caOther, body())), outside);
    assert.deepEqual(failure(await preview(paOther, body())), outside);
    assert.deepEqual(failure(await preview(caOther, body({ companyId: hex(otherCompany) }))), outside);
    // Another point of sale of the same company: the company administrator reaches it, the place administrator does not.
    const sibling = await world.seedPlace(0, 41, 2);
    const next = body({ companyId: hex(otherCompany), placeId: hex(sibling) });
    assert.equal((await preview(caOther, next)).status, 200);
    assert.deepEqual(failure(await preview(paOther, next)), outside);
    // A point of sale that is reached with a company that is not its own, that does not exist or is of another group: the company is `incorrect`.
    const wrongCompany = invalid(['companyId', 'incorrect']);
    assert.deepEqual(failure(await preview(g().sa, body({ companyId: hex(otherCompany) }))), wrongCompany);
    assert.deepEqual(failure(await preview(g().sa, body({ companyId: hex(new ObjectId()) }))), wrongCompany);
    assert.deepEqual(failure(await preview(caOther, body({ companyId: hex(new ObjectId()), placeId: hex(otherPlace) }))), wrongCompany);
    assert.deepEqual(failure(await preview(g().sa, body({ companyId: hex(companyOfAnotherGroup) }))), wrongCompany);
    // A point of sale of another group or in the trash is `incorrect` too.
    assert.deepEqual(failure(await preview(g().sa, body({ placeId: hex(g(1).ownPlaceId) }))), outside);
    await common().collection('places').updateOne({ _id: sibling }, { $set: { trash: true } });
    assert.deepEqual(failure(await preview(g().sa, next)), outside);
    // A company in the trash is refused to the roles that have companies in their perimeter.
    await common().collection('companies').updateOne({ _id: otherCompany }, { $set: { trash: true } });
    assert.deepEqual(failure(await preview(caOther, other)), wrongCompany);
    assert.deepEqual(failure(await preview(g().sa, other)), wrongCompany);
    await common().collection('companies').updateOne({ _id: otherCompany }, { $set: { trash: false } });
    assert.ok(!JSON.stringify(failure(await preview(caOther, body()))).includes('Bar Esempio'));
  });

  it('never reads a product or a contact of another group, or one in the trash, and answers as for one that does not exist', async () => {
    for (const id of [productTrashed, productOfAnotherGroup, new ObjectId()]) {
      assert.deepEqual(failure(await preview(g().sa, body({ lines: [{ productId: hex(id), qt: 1 }] }))), invalid(['lines.0.productId', 'incorrect']));
    }
    for (const id of [contactTrashed, contactOfAnotherGroup, new ObjectId()]) {
      assert.deepEqual(failure(await preview(g().sa, body({ contactId: hex(id) }))), invalid(['contactId', 'incorrect']));
    }
    // The other group previews with its own catalog.
    const own = await preview(g(1).sa, { ...body({ companyId: hex(companyOfAnotherGroup), placeId: hex(g(1).ownPlaceId), contactId: hex(contactOfAnotherGroup) }), lines: [{ productId: hex(productOfAnotherGroup), qt: 1 }] }, 1);
    assert.equal(own.status, 200, JSON.stringify(own.body));
  });
});
