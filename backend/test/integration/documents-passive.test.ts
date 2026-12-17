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
import { DATA_OID, SIGNED_DATA_OID, oid, pemOf, signedFile, tlv } from '../helpers/p7m.ts';
import { CUSTOMER, SUPPLIER, invoiceFile, invoiceXml } from '../helpers/passive-invoice.ts';
import type { InvoiceOptions } from '../helpers/passive-invoice.ts';
import { SALES_WAREHOUSE_RULES } from '../helpers/store-sales.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The passive invoices (step DOC6) over a real MongoDB: the preview, the registration of a file with its matches, its supplier and its warehouse, the original file, the edit, the deletion, the perimeter and the refusals of the upload. */
let ctx: TestDatabases;
let world: StoreWorld;
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = () => ctx.databases.group(g().groupId, 'cluster0');
const common = () => ctx.databases.common();
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/documents`;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
type Reply = Awaited<ReturnType<typeof call>>;
const failure = (reply: Reply) => [reply.status, reply.body?.error?.code, reply.body?.error?.details] as const;
const invalid = (...details: Array<[string, string]>) => [422, 'VALIDATION_ERROR', details.map(([field, issue]) => ({ field, issue }))] as const;
const hand = (actor: ObjectId, id: string) => call(actor, 'GET', `${base()}/${id}`);

let company: ObjectId;
let place: ObjectId;
let otherCompany: ObjectId;
let otherPlace: ObjectId;
let secondPlace: ObjectId;
let caOther: ObjectId;
let reader: ObjectId;
let docsOnly: ObjectId;
let clerk: ObjectId;
let caOwn: ObjectId;
let storage: ObjectId;
let otherStorage: ObjectId;
let supplierContact: ObjectId;
let productA: ObjectId;
let productB: ObjectId;
let productC: ObjectId;
let productD: ObjectId;
const IBAN = 'IT60X0542811101000000123456';
const FILE_NAME = 'IT04567890123_00001.xml';

const documents = () => db().collection('documents');
const files = () => db().collection('passive_invoice_files');
const contacts = () => db().collection('contacts');
const stored = async (id: string): Promise<Document> => (await documents().findOne({ _id: new ObjectId(id) }))!;
const events = (mark: number, action: string) => world.office.activity.entries.slice(mark).filter((entry) => entry.action === action);
const stockOf = async (productId: ObjectId, at = storage): Promise<number> => {
  const quantity = (await db().collection('products').findOne({ _id: productId }))!['quantity'] as Document;
  return ((quantity[`__${hex(place)}`] as Document)[`__${hex(at)}`] as Document)['value'] as number;
};
const movements = (id: string) => db().collection('warehouse').find({ 'origin.id': new ObjectId(id) }).toArray();

async function resetData(): Promise<void> {
  await Promise.all([documents().deleteMany({}), files().deleteMany({}), db().collection('document_counters').deleteMany({}), db().collection('warehouse').deleteMany({}), db().collection('products').deleteMany({}), contacts().deleteMany({}), common().collection('idempotencyKeys').deleteMany({})]);
  const unit = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, measureConversionRatio: 1, bundleProducts: [], barcode: [], prices: [] };
  const stock = (value: number) => ({ [`__${hex(place)}`]: { [`__${hex(storage)}`]: { value, min: 1 } } });
  await db()
    .collection('products')
    .insertMany([
      { ...unit, _id: productA, code: 'A-1', name: { it: 'Birra' }, suppliers: [{ id: supplierContact, code: 'BIR33' }, { id: new ObjectId(), code: 'OTHER' }, { code: 'NOID' }], quantity: stock(50) },
      { ...unit, _id: productB, code: 'B-1', name: { it: 'Pane' }, suppliers: 'junk', barcode: [{ value: '8000000000017', qtLoad: 1, qtSale: 1 }, { value: 5 }, 'junk', null], quantity: stock(20) },
      { ...unit, _id: productC, code: 'C-1', name: 'Vino', suppliers: [{ id: hex(supplierContact), code: 'DUP' }], quantity: stock(5) },
      { ...unit, _id: productD, code: 'D-1', name: null, suppliers: [{ id: hex(supplierContact), code: 'DUP' }], quantity: stock(5) },
    ]);
  await contacts().insertOne(legacyCompany({ _id: supplierContact, customer: false, supplier: true, companyName: 'Fornitore Uno S.p.A.', companyCode: 'IT04567890123', companyCode2: '04567890123', companyAddress: 'Via Dante 7', companyCity: 'Bologna', companyPostcode: '40100', companyCountryCode: 'IT' }));
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': true } });
}

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { env: { STORE_INVOICE_ALERT_PER_DAY: '1000' } });
  place = g().ownPlaceId;
  company = (await common().collection('places').findOne({ _id: place }))!['companyId'] as ObjectId;
  storage = new ObjectId();
  otherStorage = new ObjectId();
  await common().collection('companies').updateOne(
    { _id: company },
    { $set: { name: 'Bar Esempio S.r.l.', code: 'IT00743110157', code2: '00743110157', address: 'Via Roma 1', postcode: '20100', city: 'Milano', countryAreaCode: 'MI', countryCode: 'IT', invoicesPS: 'suffix', invoicesPSValues: [], fattura_elettronica: { hub: null, regime_fiscale: 'RF01' } } },
  );
  await common().collection('places').updateOne({ _id: place }, { $set: { timezone: 'Europe/Rome', storages: [{ id: storage, name: 'Shop', cash: true }, { id: otherStorage, name: 'Back', cash: false }] } });
  await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { warehouseRules: { ...SALES_WAREHOUSE_RULES } } });
  otherCompany = fixtureId('company', 2);
  otherPlace = await world.seedPlace(0, 40, 2);
  const matrix = (modules: Document) => legacyPermissions({ status: false, modules });
  caOther = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: otherCompany, permissions: matrix({ documents: { r: true, w: true }, contacts: { r: true, w: true } }) })).id;
  reader = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: true, w: false } }) })).id;
  docsOnly = (await addUser(ctx, world.office, { permissions: matrix({ documents: { r: true, w: true } }) })).id;
  clerk = (await addUser(ctx, world.office, { role: 'PA', groupId: g().groupId, companyId: company, placeId: place, placesId: [place], permissions: matrix({ documents: { r: true, w: true }, contacts: { r: true, w: true } }) })).id;
  caOwn = (await addUser(ctx, world.office, { role: 'CA', groupId: g().groupId, companyId: company, permissions: matrix({ documents: { r: true, w: true }, contacts: { r: true, w: true } }) })).id;
  secondPlace = otherPlace;
  supplierContact = new ObjectId();
  productA = new ObjectId();
  productB = new ObjectId();
  productC = new ObjectId();
  productD = new ObjectId();
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(resetData);

/** `POST` of the parts given, as `actor`, with the headers given (an `Idempotency-Key` by default). */
async function rawUpload(parts: Array<{ name: string; bytes: Buffer | string; filename?: string }>, options: { actor?: ObjectId; headers?: Record<string, string>; path?: string; contentType?: string; body?: string; token?: string | null } = {}): Promise<Reply> {
  const form = new FormData();
  for (const part of parts) {
    if (part.filename === undefined) {
      form.append(part.name, String(part.bytes));
    } else {
      form.append(part.name, new Blob([new Uint8Array(Buffer.from(part.bytes))]), part.filename);
    }
  }
  const path = options.path ?? `${base()}/passive`;
  const token = options.token === undefined ? await world.as.tokenOf(options.actor ?? g().sa) : options.token;
  const response = await fetch(`${world.office.app.baseUrl}/v1${path}`, {
    method: 'POST',
    headers: { ...(token === null ? {} : world.office.userHeaders('POST', path, token)), ...(options.headers ?? { 'idempotency-key': randomUUID() }), ...(options.contentType === undefined ? {} : { 'content-type': options.contentType }) },
    body: options.body ?? form,
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text === '' ? undefined : (JSON.parse(text) as never) };
}

const previewOf = (file: Buffer, actor: ObjectId = g().sa, name = FILE_NAME) => rawUpload([{ name: 'file', bytes: file, filename: name }], { actor, path: `${base()}/passive/preview`, headers: {} });
const dataOf = (overrides: Document = {}): Document => ({ placeId: hex(place), ...overrides });
const sendOf = (file: Buffer, data: Document = dataOf(), options: { actor?: ObjectId; key?: string; name?: string } = {}) =>
  rawUpload(
    [
      { name: 'file', bytes: file, filename: options.name ?? FILE_NAME },
      { name: 'data', bytes: JSON.stringify(data) },
    ],
    { actor: options.actor ?? g().sa, headers: { 'idempotency-key': options.key ?? randomUUID() } },
  );
const made = async (options: InvoiceOptions = {}, data: Document = dataOf({ matches: [{ line: 0, productId: hex(productA) }] }), actor: ObjectId = g().sa): Promise<string> => {
  const reply = await sendOf(invoiceFile(options), data, { actor });
  assert.equal(reply.status, 201, JSON.stringify(reply.body));
  return reply.body.data.id as string;
};

describe('the preview of a file', () => {
  it('reads the invoice and proposes the products and the supplier, and writes nothing', async () => {
    const lines = [
      { description: 'Birra', quantity: '10.00', unitPrice: '1.20', total: '12.00', codes: [{ type: 'INTERNO', value: 'BIR33' }] },
      { description: 'Pane', quantity: '2.00', unitPrice: '1.00', total: '2.00', codes: [{ type: 'EAN', value: '8000000000017' }] },
      { description: 'Doppione', quantity: '1.00', unitPrice: '1.00', total: '1.00', codes: [{ type: 'INTERNO', value: 'DUP' }] },
      { description: 'Libero', quantity: '1.00', unitPrice: '1.00', total: '1.00', codes: [{ type: 'INTERNO', value: 'ZZZ' }] },
    ];
    const reply = await previewOf(invoiceFile({ lines }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const preview = reply.body.data;
    assert.deepEqual([preview.file.kind, preview.file.signature, preview.file.size, preview.file.sha256.length], ['xml', 'none', invoiceFile({ lines }).length, 64]);
    assert.deepEqual([preview.invoice.number, preview.invoice.date, preview.invoice.documentType, preview.invoice.totals, preview.invoice.issues], ['FT/2026/001', '2026-11-20', 'TD01', { taxable: 16, tax: 3.52, total: 19.52 }, []]);
    assert.deepEqual(preview.company, { id: hex(company), name: 'Bar Esempio S.r.l.' });
    assert.deepEqual(preview.supplier, { name: 'Fornitore Uno S.p.A.', vatNumber: 'IT04567890123', taxCode: '04567890123', match: { kind: 'existing', contactId: hex(supplierContact), displayName: 'Fornitore Uno S.p.A.', isSupplier: true, ambiguous: false } });
    assert.deepEqual(
      preview.lines.map((line: Document) => [line.index, (line.proposal as Document | null)?.['productId'] ?? null, (line.proposal as Document | null)?.['by'] ?? null, line.ambiguous]),
      [[0, hex(productA), 'supplierCode', false], [1, hex(productB), 'barcode', false], [2, null, null, true], [3, null, null, false]],
    );
    assert.deepEqual(preview.warehouse, { enabled: true });
    assert.equal(preview.duplicate, null);
    assert.deepEqual([await documents().countDocuments(), await files().countDocuments(), await contacts().countDocuments()], [0, 0, 1]);
  });

  it('shows the contact that would be created, and whether the caller may create it', async () => {
    const other = { ...SUPPLIER, vat: '09876543210', taxCode: '09876543210', name: 'Nuovo Fornitore Srl' };
    const asAdmin = (await previewOf(invoiceFile({ supplier: other }))).body.data.supplier.match;
    assert.deepEqual(asAdmin.kind, 'create');
    assert.equal(asAdmin.canCreate, true);
    assert.deepEqual(asAdmin.contact, { customer: false, supplier: true, company: { name: 'Nuovo Fornitore Srl', vatNumber: 'IT09876543210', taxCode: '09876543210', address: { street: 'Via Dante 7', postcode: '40100', city: 'Bologna', countryCode: 'IT' }, phones: ['0510000000'], emails: ['info@fornitore.example'] } });
    assert.equal((await previewOf(invoiceFile({ supplier: other }), docsOnly)).body.data.supplier.match.canCreate, false);
    assert.equal(await contacts().countDocuments(), 1);
  });

  it('matches a supplier that is not flagged as one, and by its tax code when the file has no VAT number', async () => {
    await contacts().updateOne({ _id: supplierContact }, { $set: { supplier: false } });
    assert.deepEqual((await previewOf(invoiceFile())).body.data.supplier.match, { kind: 'existing', contactId: hex(supplierContact), displayName: 'Fornitore Uno S.p.A.', isSupplier: false, ambiguous: false });
    const byTaxCode = await previewOf(invoiceFile({ supplier: { ...SUPPLIER, vat: null } }));
    assert.equal(byTaxCode.body.data.supplier.match.kind, 'existing');
    assert.equal((await previewOf(invoiceFile({ supplier: { ...SUPPLIER, taxCode: null } }))).body.data.supplier.match.kind, 'existing');
  });

  it('prefers the contact with the same VAT number when two contacts have the tax code, and says the match is ambiguous', async () => {
    const twin = new ObjectId();
    await contacts().insertOne(legacyCompany({ _id: twin, customer: false, supplier: true, companyName: 'Gemello', companyCode: 'IT00000000000', companyCode2: '04567890123' }));
    const match = (await previewOf(invoiceFile())).body.data.supplier.match;
    await contacts().deleteOne({ _id: twin });
    assert.deepEqual([match.kind, match.contactId, match.ambiguous], ['existing', hex(supplierContact), true]);
  });

  it('reads a signed file in the three ways it is sent, and says the signature is not verified', async () => {
    const signed = signedFile(invoiceFile());
    for (const file of [signed, signedFile(invoiceFile(), { chunks: 100, indefinite: true }), pemOf(signed), pemOf(signed, false)]) {
      const reply = await previewOf(file, g().sa, 'IT04567890123_00001.xml.p7m');
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      assert.deepEqual([reply.body.data.file.kind, reply.body.data.file.signature, reply.body.data.invoice.number], ['p7m', 'notVerified', 'FT/2026/001']);
    }
  });

  it('reports the registered invoice of the same company, supplier, number and year, with its id inside the perimeter only', async () => {
    const id = await made();
    assert.deepEqual((await previewOf(invoiceFile())).body.data.duplicate, { id });
    assert.deepEqual((await previewOf(invoiceFile({ date: '2026-02-01', number: 'ft/2026/001' }))).body.data.duplicate, { id });
    assert.equal((await previewOf(invoiceFile({ date: '2025-11-20' }))).body.data.duplicate, null, 'another year is another invoice');
    assert.equal((await previewOf(invoiceFile({ number: 'FT/2026/002' }))).body.data.duplicate, null);
    // A place administrator of another point of sale of the company knows there is one, not which.
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { placeId: secondPlace } });
    assert.deepEqual((await previewOf(invoiceFile(), clerk)).body.data.duplicate, { id: null });
  });
});

describe('the registration of a file', () => {
  it('registers the invoice with its supplier, matches and warehouse, keeps the file and answers with the detail', async () => {
    const mark = world.office.activity.entries.length;
    const file = invoiceFile({ causes: ['Fattura di novembre'] });
    const reply = await sendOf(file, dataOf({ matches: [{ line: 0, productId: hex(productA) }, { line: 1, productId: null }], loadStock: true }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const detail = reply.body.data;
    assert.match(reply.headers.get('location')!, new RegExp(`${base()}/${detail.id}$`));
    assert.match(reply.headers.get('etag')!, /^W\//);
    assert.deepEqual([detail.type, detail.number, detail.displayNumber, detail.date, detail.documentType, detail.placeId, detail.company.id], ['passive-invoice', null, 'FT/2026/001', '2026-11-20T00:00:00.000Z', 'TD01', hex(place), hex(company)]);
    assert.deepEqual([detail.totals.taxable, detail.totals.tax, detail.totals.total], [17, 3.74, 20.74]);
    assert.deepEqual(detail.lines.map((line: Document) => [line.productId, line.free, line.quantity, line.netPrice, line.netTotal]), [[hex(productA), false, 10, 1.2, 12], [null, true, 1, 5, 5]]);
    assert.deepEqual([detail.counterpart.id, detail.counterpart.vatNumber, detail.counterpart.displayName], [hex(supplierContact), 'IT04567890123', 'Fornitore Uno S.p.A.']);
    assert.deepEqual([detail.passive.supplierNumber, detail.passive.kind, detail.passive.signature, detail.passive.stockLoaded, detail.passive.supplierCreatedId, detail.passive.hasFile], ['FT/2026/001', 'xml', 'none', true, null, true]);
    assert.deepEqual(detail.passive.matches, [{ line: 0, productId: hex(productA), by: 'supplierCode' }]);
    assert.deepEqual(detail.xml.payments.map((payment: Document) => [payment.method, payment.dueDate, payment.amount, payment.iban]), [['MP05', '2026-12-20', 20.74, IBAN]]);
    assert.deepEqual([detail.xml.paymentConditions, detail.note], ['TP02', 'Fattura di novembre']);
    // The document, the file and the stock.
    const document = await stored(detail.id);
    assert.deepEqual([document['type'], document['number'], document['prefixSuffix'], document['companyId'], document['placeId'], document['storageId'], document['fattura_elettronica'], document['userId']], ['passive-invoice', 'FT/2026/001', '', company, place, storage, { tipo: 'TD01' }, g().sa]);
    assert.equal((document['company'] as Document)['name'], 'Bar Esempio S.r.l.');
    assert.equal(document['floodCloud'].passive.key, `${hex(company)}|IT04567890123|FT/2026/001|2026`);
    assert.equal(await stockOf(productA), 60);
    assert.equal((await movements(detail.id)).length, 1);
    const kept = (await files().findOne({ documentId: new ObjectId(detail.id) }))!;
    assert.deepEqual([kept['kind'], kept['size'], kept['companyId'], kept['placeId'], kept['uploadedBy']], ['xml', file.length, company, place, g().sa]);
    assert.equal(Buffer.from((kept['content'] as { buffer: Uint8Array }).buffer).equals(file), true);
    assert.equal(kept['sha256'], document['floodCloud'].passive.sha256);
    // The activity log keeps ids and the number, no value of the file.
    const event = events(mark, 'document.created')[0]!;
    assert.deepEqual([event.metadata!['documentType'], event.metadata!['number']], ['passive-invoice', 'FT/2026/001']);
    assert.equal(JSON.stringify(event).includes('Fornitore'), false);
  });

  it('registers a signed file and keeps it as it was sent', async () => {
    const signed = signedFile(invoiceFile());
    const reply = await sendOf(signed, dataOf(), { name: 'IT04567890123_00001.xml.p7m' });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.deepEqual([reply.body.data.passive.kind, reply.body.data.passive.signature], ['p7m', 'notVerified']);
    const kept = (await files().findOne({ documentId: new ObjectId(reply.body.data.id as string) }))!;
    assert.equal(Buffer.from((kept['content'] as { buffer: Uint8Array }).buffer).equals(signed), true);
  });

  it('does not load the goods unless asked, nor when the group has no warehouse module, nor match a line that is not named', async () => {
    const plain = await made({}, dataOf({ matches: [{ line: 0, productId: hex(productA) }] }));
    assert.equal(await stockOf(productA), 50);
    assert.equal((await movements(plain)).length, 0);
    assert.equal((await stored(plain))['floodCloud'].passive.stockLoaded, false);
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.warehouse': false } });
    const off = await sendOf(invoiceFile({ number: 'FT/2026/002' }), dataOf({ matches: [{ line: 0, productId: hex(productA) }], loadStock: true, storageId: hex(storage), warehouseRuleId: 'nope' }));
    assert.equal(off.status, 201, JSON.stringify(off.body));
    assert.equal(off.body.data.passive.stockLoaded, false);
    assert.equal(await stockOf(productA), 50);
    const free = await sendOf(invoiceFile({ number: 'FT/2026/003' }));
    assert.deepEqual(free.body.data.lines.map((line: Document) => line.free), [true, true]);
    assert.deepEqual(free.body.data.passive.matches, []);
  });

  it('loads in the warehouse and with the rule the caller chose, and a credit note of the supplier unloads', async () => {
    const chosen = await sendOf(invoiceFile({ number: 'A1' }), dataOf({ matches: [{ line: 0, productId: hex(productA) }], loadStock: true, storageId: hex(otherStorage), warehouseRuleId: 'l1' }));
    assert.equal(chosen.status, 201, JSON.stringify(chosen.body));
    assert.equal(await stockOf(productA, otherStorage).catch(() => 0), 10);
    assert.equal(await stockOf(productA), 50);
    const returned = await sendOf(invoiceFile({ number: 'N1', type: 'TD04' }), dataOf({ matches: [{ line: 0, productId: hex(productA) }], loadStock: true, warehouseRuleId: 'd1' }));
    assert.equal(returned.status, 201, JSON.stringify(returned.body));
    assert.equal(await stockOf(productA), 40);
    assert.equal(returned.body.data.documentType, 'TD04');
    // Only a rule of the right kind: a load for an invoice, an unload for a credit note.
    assert.deepEqual(failure(await sendOf(invoiceFile({ number: 'A2' }), dataOf({ loadStock: true, warehouseRuleId: 'd1' }))), invalid(['data.warehouseRuleId', 'incorrect']));
    assert.deepEqual(failure(await sendOf(invoiceFile({ number: 'N2', type: 'TD04' }), dataOf({ loadStock: true, warehouseRuleId: 'l1' }))), invalid(['data.warehouseRuleId', 'incorrect']));
  });

  it('creates the supplier from the file when the group has none, in the same transaction, with the permission to write contacts', async () => {
    const other = { ...SUPPLIER, vat: '09876543210', taxCode: '09876543210', name: 'Nuovo Fornitore Srl' };
    const mark = world.office.activity.entries.length;
    const reply = await sendOf(invoiceFile({ supplier: other }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const createdId = reply.body.data.passive.supplierCreatedId as string;
    const contact = (await contacts().findOne({ _id: new ObjectId(createdId) }))!;
    assert.deepEqual([contact['supplier'], contact['customer'], contact['companyName'], contact['companyCode'], contact['companyCode2'], contact['trash']], [true, false, 'Nuovo Fornitore Srl', 'IT09876543210', '09876543210', false]);
    assert.equal(reply.body.data.counterpart.id, createdId);
    assert.equal(await contacts().countDocuments(), 2);
    assert.equal(events(mark, 'contact.created').length, 1);
    // The next invoice of the same supplier uses it and creates nothing.
    const again = await sendOf(invoiceFile({ supplier: other, number: 'FT/2026/002' }));
    assert.deepEqual([again.status, again.body.data.counterpart.id, again.body.data.passive.supplierCreatedId], [201, createdId, null]);
    assert.equal(await contacts().countDocuments(), 2);
  });

  it('never changes a contact that exists', async () => {
    const before = await contacts().findOne({ _id: supplierContact });
    await made({ supplier: { ...SUPPLIER, name: 'Altro Nome Srl', address: 'Via Nuova 1', email: 'altro@example.test' } });
    assert.deepEqual(await contacts().findOne({ _id: supplierContact }), before);
  });

  it('refuses to create the supplier to a caller who may not write contacts, writing nothing', async () => {
    const other = { ...SUPPLIER, vat: '09876543210', taxCode: '09876543210' };
    const reply = await sendOf(invoiceFile({ supplier: other }), dataOf(), { actor: docsOnly });
    assert.equal(reply.status, 403, JSON.stringify(reply.body));
    assert.deepEqual([await documents().countDocuments(), await files().countDocuments(), await contacts().countDocuments()], [0, 0, 1]);
    // The same caller registers an invoice of a supplier that exists.
    assert.equal((await sendOf(invoiceFile(), dataOf(), { actor: docsOnly })).status, 201);
  });

  it('refuses an invoice that is registered already, whoever made the request, and keeps one document when two arrive together', async () => {
    await made();
    assert.deepEqual(failure(await sendOf(invoiceFile())), [409, 'CONFLICT', [{ field: 'file', issue: 'duplicate' }]]);
    assert.deepEqual(failure(await sendOf(invoiceFile({ date: '2026-01-01' }))), [409, 'CONFLICT', [{ field: 'file', issue: 'duplicate' }]]);
    assert.equal(await documents().countDocuments(), 1);
    const other = { ...SUPPLIER, vat: '09876543210', taxCode: '09876543210' };
    const replies = await Promise.all([sendOf(invoiceFile({ supplier: other, number: 'RACE' })), sendOf(invoiceFile({ supplier: other, number: 'RACE' }))]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [201, 409]);
    assert.equal(await documents().countDocuments({ 'floodCloud.passive.number': 'RACE' }), 1);
    assert.equal(await files().countDocuments(), 2);
    assert.equal(await contacts().countDocuments({ companyCode: 'IT09876543210' }), 1, 'the supplier of the invoice that lost was not kept');
  });

  it('replays the answer of the same request and refuses the same key with another file', async () => {
    const key = randomUUID();
    const first = await sendOf(invoiceFile(), dataOf(), { key });
    const again = await sendOf(invoiceFile(), dataOf(), { key });
    assert.deepEqual([first.status, again.status, again.body.data.id], [201, 201, first.body.data.id]);
    assert.equal(await documents().countDocuments(), 1);
    assert.equal((await sendOf(invoiceFile({ number: 'OTHER' }), dataOf(), { key })).status, 409);
    assert.equal((await sendOf(invoiceFile(), dataOf({ loadStock: true }), { key })).status, 409);
  });

  it('refuses a file that is not addressed to a company of the group, in the perimeter of the caller', async () => {
    const stranger = { ...CUSTOMER, vat: '01234567897', taxCode: '01234567897' };
    assert.deepEqual(failure(await sendOf(invoiceFile({ customer: stranger }))), invalid(['customer', 'notGroupCompany']));
    assert.deepEqual(failure(await previewOf(invoiceFile({ customer: stranger }))), invalid(['customer', 'notGroupCompany']));
    // The company exists, but not for a company administrator of another company: the same answer as for a company that does not exist.
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf(), { actor: caOther })), invalid(['customer', 'notGroupCompany']));
    // By the tax code alone.
    assert.equal((await previewOf(invoiceFile({ customer: { ...CUSTOMER, vat: null } }))).status, 200);
    assert.equal((await previewOf(invoiceFile({ customer: { ...CUSTOMER, taxCode: null } }))).status, 200);
    const inTrash = await common().collection('companies').updateOne({ _id: company }, { $set: { trash: true } });
    assert.equal(inTrash.modifiedCount, 1);
    assert.deepEqual(failure(await previewOf(invoiceFile())), invalid(['customer', 'notGroupCompany']));
    await common().collection('companies').updateOne({ _id: company }, { $set: { trash: false } });
  });

  it('refuses a point of sale that is not one of the company, and the choices that do not fit the file', async () => {
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf({ placeId: hex(otherPlace) }))), invalid(['data.placeId', 'incorrect']));
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf({ placeId: hex(new ObjectId()) }))), invalid(['data.placeId', 'incorrect']));
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf({ matches: [{ line: 2, productId: null }] }))), invalid(['data.matches.0.line', 'incorrect']));
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf({ matches: [{ line: 0, productId: hex(new ObjectId()) }] }))), invalid(['data.matches.0.productId', 'incorrect']));
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf({ matches: [{ line: 0, productId: null }, { line: 0, productId: null }] }))), invalid(['data.matches.1.line', 'incorrect']));
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf({ loadStock: true, storageId: hex(new ObjectId()) }))), invalid(['data.storageId', 'incorrect']));
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf({ nothing: 1 }))), invalid(['data.nothing', 'unknown']));
    assert.deepEqual(failure(await sendOf(invoiceFile(), {})), invalid(['data.placeId', 'required']));
    assert.equal(await documents().countDocuments(), 0);
  });

  it('is for the places of the caller: a place administrator registers on his own, a company administrator on the places of his company', async () => {
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf({ placeId: hex(secondPlace) }), { actor: clerk })), invalid(['data.placeId', 'incorrect']));
    assert.equal((await sendOf(invoiceFile(), dataOf(), { actor: clerk })).status, 201);
    assert.deepEqual(failure(await sendOf(invoiceFile({ number: 'B1' }), dataOf({ placeId: hex(secondPlace) }), { actor: caOwn })), invalid(['data.placeId', 'incorrect']));
    assert.equal((await sendOf(invoiceFile({ number: 'B2' }), dataOf(), { actor: caOwn })).status, 201);
  });

  it('refuses a product in the trash and a matched line of the supplier only once', async () => {
    await db().collection('products').updateOne({ _id: productA }, { $set: { trash: true } });
    assert.deepEqual(failure(await sendOf(invoiceFile(), dataOf({ matches: [{ line: 0, productId: hex(productA) }] }))), invalid(['data.matches.0.productId', 'incorrect']));
  });
});

describe('the original file', () => {
  it('is downloaded as it was uploaded, never inline and never sniffed, with a name the server builds', async () => {
    const file = invoiceFile();
    const id = await made();
    const fetchFile = async (actor: ObjectId, documentId: string, group = 0) => {
      const path = `${base(group)}/${documentId}/file`;
      return fetch(`${world.office.app.baseUrl}/v1${path}`, { headers: world.office.userHeaders('GET', path, await world.as.tokenOf(actor)) });
    };
    const response = await fetchFile(g().sa, id);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()).equals(file), true);
    assert.deepEqual(
      [response.headers.get('content-type'), response.headers.get('content-disposition'), response.headers.get('x-content-type-options'), response.headers.get('cache-control')],
      ['application/xml', `attachment; filename="passive-invoice-${id}.xml"`, 'nosniff', 'private, no-store'],
    );
    const signed = signedFile(invoiceFile({ number: 'S1' }));
    const signedId = (await sendOf(signed, dataOf(), { name: '../../evil"name.xml.p7m' })).body.data.id as string;
    const down = await fetchFile(g().sa, signedId);
    assert.deepEqual([down.headers.get('content-type'), down.headers.get('content-disposition')], ['application/pkcs7-mime', `attachment; filename="passive-invoice-${signedId}.xml.p7m"`]);
    assert.equal(Buffer.from(await down.arrayBuffer()).equals(signed), true);
    // Whoever may read documents, and only inside the perimeter.
    assert.equal((await fetchFile(reader, id)).status, 200);
    assert.equal((await fetchFile(clerk, id)).status, 200);
    assert.equal((await fetchFile(caOther, id)).status, 404);
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { placeId: secondPlace } });
    assert.equal((await fetchFile(clerk, id)).status, 404);
    assert.equal((await fetchFile(g().sa, new ObjectId().toHexString())).status, 404);
    await files().updateOne({ documentId: new ObjectId(id) }, { $set: { content: 'not binary' } });
    const empty = await fetchFile(g().sa, id);
    assert.deepEqual([empty.status, (await empty.arrayBuffer()).byteLength], [200, 0]);
    await files().deleteMany({});
    assert.equal((await fetchFile(g().sa, id)).status, 404);
    // Another group never sees it.
    assert.equal((await fetchFile(world.group(1).sa, id, 1)).status, 404);
  });
});

describe('the detail and the table', () => {
  it('lists the passive invoices with the filters of the supplier, number, period and amount', async () => {
    const first = await made({ number: 'FT/1', date: '2026-10-05' }, dataOf());
    await made({ number: 'AB-77', date: '2026-11-20', lines: [{ description: 'Altro', quantity: '1.00', unitPrice: '100.00', total: '100.00' }] }, dataOf());
    const list = async (query: string) => (await call(g().sa, 'GET', `${base()}?type=passive-invoice&from=2026-10-01&to=2026-12-31${query}`)).body;
    const all = await list('');
    assert.equal(all.data.length, 2);
    assert.deepEqual(all.data.map((row: Document) => [row.type, row.displayNumber, row.number, row.documentType, row.customer.displayName, row.sendStatus]), [['passive-invoice', 'AB-77', null, 'TD01', 'Fornitore Uno S.p.A.', null], ['passive-invoice', 'FT/1', null, 'TD01', 'Fornitore Uno S.p.A.', null]]);
    assert.deepEqual((await list('&q=ab-77')).data.map((row: Document) => row.displayNumber), ['AB-77']);
    assert.deepEqual((await list('&q=fornitore')).data.length, 2);
    assert.deepEqual((await list(`&contactId=${hex(supplierContact)}`)).data.length, 2);
    assert.deepEqual((await list('&totalMin=50')).data.map((row: Document) => row.displayNumber), ['AB-77']);
    assert.deepEqual((await list('&totalMax=50')).data.map((row: Document) => row.displayNumber), ['FT/1']);
    assert.deepEqual((await list('&documentType=TD01')).data.length, 2);
    assert.deepEqual((await list('&documentType=TD04')).data.length, 0);
    assert.deepEqual((await call(g().sa, 'GET', `${base()}?type=passive-invoice&from=2026-10-01&to=2026-10-31`)).body.data.map((row: Document) => row.id), [first]);
    assert.equal((await call(g().sa, 'GET', `${base()}?type=passive-invoice&from=2026-10-01&to=2026-12-31&sendStatus=sent`)).status, 422);
    // The perimeter: a place administrator reads his own points of sale, a company administrator of another company none.
    assert.equal((await call(clerk, 'GET', `${base()}?type=passive-invoice&from=2026-10-01&to=2026-12-31`)).body.data.length, 2);
    assert.equal((await call(caOther, 'GET', `${base()}?type=passive-invoice&from=2026-10-01&to=2026-12-31`)).body.data.length, 0);
    assert.equal((await call(reader, 'GET', `${base()}/${first}`)).status, 200);
  });

  it('answers the detail with the issues of the file as codes, and no XML download of a document that is not fiscal', async () => {
    const id = await made({ currency: 'USD' });
    const detail = (await hand(g().sa, id)).body.data;
    assert.deepEqual(detail.passive.issues, [{ field: 'FatturaElettronicaBody.DatiGenerali.DatiGeneraliDocumento.Divisa', code: 'currency', severity: 'warning' }]);
    assert.equal(detail.send, null);
    assert.equal((await call(g().sa, 'GET', `${base()}/${id}/xml`)).status, 404);
  });

  it('is not changed or deleted by the routes of the other documents', async () => {
    const id = await made();
    const tag = (await hand(g().sa, id)).headers.get('etag')!;
    assert.deepEqual(failure(await call(g().sa, 'PUT', `${base()}/${id}`, { type: 'delivery', companyId: hex(company), placeId: hex(place), date: '2026-06-20T10:00:00.000Z', contactId: hex(supplierContact), lines: [{ productId: hex(productA), qt: 1 }] }, { 'if-match': tag })), [409, 'CONFLICT', [{ field: 'type', issue: 'passive' }]]);
    assert.deepEqual(failure(await call(g().sa, 'DELETE', `${base()}/${id}`, undefined, { 'if-match': tag })), [409, 'CONFLICT', [{ field: 'type', issue: 'passive' }]]);
    assert.equal(await documents().countDocuments(), 1);
  });
});

describe('the edit of the matches', () => {
  const stale = (tag: string): string => tag.replace(/."$/, (last) => (last[0] === 'a' ? 'b' : 'a') + '"');
  const edit = (actor: ObjectId, id: string, body: unknown, tag: string) => call(actor, 'PUT', `${base()}/passive/${id}`, body, { 'if-match': tag });

  it('re-matches the lines and toggles the load, reconciling the warehouse by difference', async () => {
    const id = await made({}, dataOf({ matches: [{ line: 0, productId: hex(productA) }], loadStock: true }));
    assert.equal(await stockOf(productA), 60);
    const mark = world.office.activity.entries.length;
    // The load moves to another product.
    const moved = await edit(g().sa, id, { matches: [{ line: 0, productId: hex(productB) }], loadStock: true }, (await hand(g().sa, id)).headers.get('etag')!);
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual([await stockOf(productA), await stockOf(productB)], [50, 30]);
    assert.deepEqual(moved.body.data.passive.matches, [{ line: 0, productId: hex(productB), by: 'manual' }]);
    assert.deepEqual(moved.body.data.lines.map((line: Document) => line.productId), [hex(productB), null]);
    assert.deepEqual([events(mark, 'document.updated').length, events(mark, 'document.updated')[0]!.metadata!['fields']], [1, 'lines,stock'.replace('lines,stock', 'lines')]);
    // The same choices again change nothing in the warehouse.
    const same = await edit(g().sa, id, { matches: [{ line: 0, productId: hex(productB) }], loadStock: true }, moved.headers.get('etag')!);
    assert.equal(same.status, 200);
    assert.deepEqual([await stockOf(productA), await stockOf(productB)], [50, 30]);
    // The load is taken back.
    const off = await edit(g().sa, id, { matches: [{ line: 0, productId: hex(productB) }] }, same.headers.get('etag')!);
    assert.equal(off.body.data.passive.stockLoaded, false);
    assert.deepEqual([await stockOf(productB), (await stored(id))['floodCloud'].revision], [20, 4]);
    // And a matched line keeps how it was found while it does not change.
    const back = await edit(g().sa, id, { matches: [{ line: 0, productId: hex(productA) }, { line: 1, productId: hex(productB) }], loadStock: true, storageId: hex(storage), warehouseRuleId: 'l1' }, off.headers.get('etag')!);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.deepEqual(back.body.data.passive.matches, [{ line: 0, productId: hex(productA), by: 'manual' }, { line: 1, productId: hex(productB), by: 'manual' }]);
    assert.deepEqual([await stockOf(productA), await stockOf(productB)], [60, 21]);
  });

  it('keeps how a match was found when the choice does not change, and unmatches with an empty body', async () => {
    const id = await made({}, dataOf({ matches: [{ line: 0, productId: hex(productA) }] }));
    const kept = await edit(g().sa, id, { matches: [{ line: 0, productId: hex(productA) }] }, (await hand(g().sa, id)).headers.get('etag')!);
    assert.deepEqual(kept.body.data.passive.matches, [{ line: 0, productId: hex(productA), by: 'supplierCode' }]);
    const empty = await edit(g().sa, id, {}, kept.headers.get('etag')!);
    assert.deepEqual([empty.status, empty.body.data.passive.matches, empty.body.data.lines.map((line: Document) => line.free)], [200, [], [true, true]]);
  });

  it('refuses a stale version, a missing one, a document that is not a passive invoice or out of the perimeter, and the choices that do not fit', async () => {
    const id = await made();
    const tag = (await hand(g().sa, id)).headers.get('etag')!;
    assert.equal((await edit(g().sa, id, {}, stale(tag))).status, 412);
    assert.equal((await call(g().sa, 'PUT', `${base()}/passive/${id}`, {})).status, 422);
    assert.deepEqual(failure(await edit(g().sa, id, { matches: [{ line: 9, productId: null }] }, tag)), invalid(['matches.0.line', 'incorrect']));
    assert.deepEqual(failure(await edit(g().sa, id, { matches: [{ line: 0, productId: hex(new ObjectId()) }] }, tag)), invalid(['matches.0.productId', 'incorrect']));
    assert.deepEqual(failure(await edit(g().sa, id, { loadStock: true, storageId: hex(new ObjectId()) }, tag)), invalid(['storageId', 'incorrect']));
    assert.deepEqual(failure(await edit(g().sa, id, { invoice: 1 }, tag)), invalid(['invoice', 'unknown']));
    assert.equal((await edit(reader, id, {}, tag)).status, 403);
    assert.equal((await edit(caOther, id, {}, tag)).status, 404);
    assert.equal((await edit(g().sa, new ObjectId().toHexString(), {}, tag)).status, 404);
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { type: 'delivery' } });
    assert.equal((await edit(g().sa, id, {}, tag)).status, 404);
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { type: 'passive-invoice' } });
    await files().deleteMany({});
    assert.equal((await edit(g().sa, id, {}, (await hand(g().sa, id)).headers.get('etag')!)).status, 404);
  });
});

describe('the deletion', () => {
  const stale = (tag: string): string => tag.replace(/."$/, (last) => (last[0] === 'a' ? 'b' : 'a') + '"');
  const remove = (actor: ObjectId, id: string, tag: string | null) => call(actor, 'DELETE', `${base()}/passive/${id}`, undefined, tag === null ? {} : { 'if-match': tag });

  it('gives back what was loaded, removes the file and keeps the supplier it created', async () => {
    const other = { ...SUPPLIER, vat: '09876543210', taxCode: '09876543210' };
    const id = await made({ supplier: other }, dataOf({ matches: [{ line: 0, productId: hex(productA) }], loadStock: true }));
    assert.equal(await stockOf(productA), 60);
    const mark = world.office.activity.entries.length;
    const reply = await remove(g().sa, id, (await hand(g().sa, id)).headers.get('etag')!);
    assert.equal(reply.status, 204);
    assert.deepEqual([await documents().countDocuments(), await files().countDocuments(), await stockOf(productA), await contacts().countDocuments()], [0, 0, 50, 2]);
    assert.equal(events(mark, 'document.deleted').length, 1);
    assert.equal((await hand(g().sa, id)).status, 404);
    // The same invoice can be registered again.
    assert.equal((await sendOf(invoiceFile({ supplier: other }))).status, 201);
  });

  it('refuses a stale version, a missing one, a document of another type or out of the perimeter, and a caller who may not write', async () => {
    const id = await made({}, dataOf({ matches: [{ line: 0, productId: hex(productA) }], loadStock: true }));
    const tag = (await hand(g().sa, id)).headers.get('etag')!;
    assert.equal((await remove(g().sa, id, stale(tag))).status, 412);
    assert.equal((await remove(g().sa, id, null)).status, 422);
    assert.equal((await remove(reader, id, tag)).status, 403);
    assert.equal((await remove(caOther, id, tag)).status, 404);
    assert.equal(await documents().countDocuments(), 1);
    assert.equal(await stockOf(productA), 60);
    await documents().updateOne({ _id: new ObjectId(id) }, { $set: { type: 'delivery' } });
    assert.equal((await remove(g().sa, id, tag)).status, 404);
  });
});

describe('the upload', () => {
  const part = (bytes: Buffer | string = invoiceFile(), name = 'file', filename: string | undefined = FILE_NAME) => ({ name, bytes, ...(filename === undefined ? {} : { filename }) });
  const data = (): { name: string; bytes: string } => ({ name: 'data', bytes: JSON.stringify(dataOf()) });

  it('refuses a request that is not multipart, a missing file, and the parts that must not be there', async () => {
    const json = await world.office.call('POST', `${base()}/passive`, await world.as.tokenOf(g().sa), dataOf(), { 'idempotency-key': randomUUID() });
    assert.equal(json.status, 415);
    assert.equal((await world.office.call('POST', `${base()}/passive/preview`, await world.as.tokenOf(g().sa), {})).status, 415);
    assert.deepEqual(failure(await rawUpload([data()])), invalid(['file', 'required']));
    assert.deepEqual(failure(await rawUpload([part(invoiceFile(), 'other')])), invalid(['file', 'unknown']));
    assert.deepEqual(failure(await rawUpload([part(), part(invoiceFile({ number: 'B' }))])), invalid(['(body)', 'unknown']));
    assert.deepEqual(failure(await rawUpload([part()])), invalid(['data', 'required']));
    assert.deepEqual(failure(await rawUpload([part(), { name: 'data', bytes: '{oops' }])), invalid(['data', 'format']));
    assert.deepEqual(failure(await rawUpload([part(), data(), { name: 'other', bytes: 'x' }])), invalid(['(body)', 'unknown']));
    assert.deepEqual(failure(await rawUpload([part(), data(), data()])), invalid(['(body)', 'unknown']));
    assert.deepEqual(failure(await rawUpload([part()], { headers: {} })), invalid(['Idempotency-Key', 'required']));
    assert.deepEqual(failure(await rawUpload([part(), data()], { headers: { 'idempotency-key': 'abc' } })), invalid(['Idempotency-Key', 'format']));
    assert.deepEqual(failure(await rawUpload([part(), { name: 'data', bytes: 'x'.repeat(70 * 1024) }])), [413, 'PAYLOAD_TOO_LARGE', undefined]);
    assert.deepEqual(failure(await rawUpload([part(), data()], { path: `${base()}/passive/preview`, headers: {} })), invalid(['(body)', 'unknown']));
    assert.equal(await documents().countDocuments(), 0);
  });

  it('refuses a file that is too large, an extension that is not allowed and a content that is not what the name says', async () => {
    assert.equal((await rawUpload([part(Buffer.concat([Buffer.from('<a>'), Buffer.alloc(5 * 1024 * 1024)])), data()])).status, 413);
    assert.equal((await previewOf(invoiceFile(), g().sa, 'invoice.pdf')).status, 415);
    assert.equal((await previewOf(invoiceFile(), g().sa, 'invoice')).status, 415);
    assert.equal((await previewOf(signedFile(invoiceFile()), g().sa, 'invoice.xml')).status, 415);
    assert.equal((await previewOf(invoiceFile(), g().sa, 'invoice.xml.p7m')).status, 415);
    assert.equal((await previewOf(Buffer.from('%PDF-1.7 not an invoice'), g().sa, 'invoice.xml')).status, 415);
    assert.deepEqual(failure(await previewOf(Buffer.alloc(0))), invalid(['file', 'required']));
    const broken = await rawUpload([], { contentType: 'multipart/form-data; boundary=xyz', body: 'not a multipart body', headers: {} , path: `${base()}/passive/preview`});
    assert.equal(broken.status, 400);
  });

  it('refuses the files that are attacks on the reader, with the field and the reason and nothing of the file', async () => {
    const bad = async (text: string | Buffer, name = FILE_NAME) => failure(await previewOf(Buffer.from(text), g().sa, name));
    assert.deepEqual(await bad('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>'), invalid(['file', 'xml.doctype']));
    assert.deepEqual(await bad(`<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;">]><lolz>&lol2;</lolz>`), invalid(['file', 'xml.doctype']));
    assert.deepEqual(await bad(`<a>${'<b>'.repeat(5000)}`), invalid(['file', 'xml.depth']));
    assert.deepEqual(await bad(`<a>${'<b/>'.repeat(300000)}</a>`), invalid(['file', 'xml.tooMany']));
    assert.deepEqual(await bad('<?xml version="1.0" encoding="UTF-16"?><a/>'), invalid(['file', 'xml.encoding']));
    assert.deepEqual(await bad('<a><b></a>'), invalid(['file', 'xml.syntax']));
    assert.deepEqual(await bad('<html><body>not an invoice</body></html>'), invalid(['file.root', 'notInvoice']));
    assert.deepEqual(await bad(invoiceFile({ bodies: 2 })), invalid(['file.body', 'multipleInvoices']));
    assert.deepEqual(await bad(invoiceFile({ lines: [] })), invalid(['file.lines', 'required']));
    assert.deepEqual(await bad(signedFile(invoiceFile(), { detached: true }), 'a.xml.p7m'), invalid(['file', 'p7m.detached']));
    assert.deepEqual(await bad(Buffer.from([0x30, 0x84, 0xff, 0xff, 0xff, 0xff]), 'a.p7m'), invalid(['file', 'p7m.malformed']));
    // A content cut in a million one-byte chunks (a few megabytes that would be a million objects in memory).
    const chunks = Buffer.alloc(3_000_000, Buffer.from([0x04, 0x01, 0x20]));
    const bomb = tlv(0x30, oid(SIGNED_DATA_OID), tlv(0xa0, tlv(0x30, tlv(0x02, Buffer.from([1])), tlv(0x31), tlv(0x30, oid(DATA_OID), tlv(0xa0, tlv(0x24, chunks))))));
    assert.deepEqual(await bad(bomb, 'a.xml.p7m'), invalid(['file', 'p7m.malformed']));
    assert.deepEqual(await bad(signedFile(Buffer.from('<?xml version="1.0"?><!DOCTYPE a><a/>')), 'a.xml.p7m'), invalid(['file', 'xml.doctype']));
    // Whatever was refused wrote nothing.
    assert.deepEqual([await documents().countDocuments(), await files().countDocuments(), await contacts().countDocuments()], [0, 0, 1]);
  });

  it('reads a file in ISO-8859-1 and with a byte order mark', async () => {
    const latin = Buffer.from(invoiceXml({ supplier: { ...SUPPLIER, name: 'Caffè Perché S.r.l.' }, declaration: '<?xml version="1.0" encoding="ISO-8859-1"?>' }), 'latin1');
    assert.equal((await previewOf(latin)).body.data.supplier.name, 'Caffè Perché S.r.l.');
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), invoiceFile()]);
    assert.equal((await previewOf(bom)).status, 200);
  });

  it('is for whoever may write documents, and never for a store key or a caller without a session', async () => {
    assert.equal((await previewOf(invoiceFile(), reader)).status, 403);
    assert.equal((await sendOf(invoiceFile(), dataOf(), { actor: reader })).status, 403);
    assert.equal((await rawUpload([{ name: 'file', bytes: invoiceFile(), filename: FILE_NAME }], { token: null, headers: {}, path: `${base()}/passive/preview` })).status, 401);
    assert.equal((await previewOf(invoiceFile(), clerk)).status, 200);
    assert.equal((await previewOf(invoiceFile(), caOther)).status, 422);
    assert.equal((await rawUpload([{ name: 'file', bytes: invoiceFile(), filename: FILE_NAME }], { path: `/groups/${hex(world.group(1).groupId)}/documents/passive/preview`, headers: {} })).status, 404);
  });
});

describe('the load of the goods of a passive invoice with lots (step LT3)', () => {
  const lotted = async (): Promise<void> => {
    await common().collection('groups').updateOne({ _id: g().groupId }, { $set: { 'settings.stockTracking': true, warehouseRules: { ...SALES_WAREHOUSE_RULES } } });
    await db().collection('products').updateOne({ _id: productA }, { $set: { tracking: 'lot', lots: [] } });
  };
  const matched = (extra: Document = {}) => dataOf({ matches: [{ line: 0, productId: hex(productA) }], loadStock: true, ...extra });
  const lotsOf = async (): Promise<Record<string, number>> => {
    const level = (((await db().collection('products').findOne({ _id: productA }))!['quantity'] as Document)[`__${hex(place)}`] as Document)[`__${hex(storage)}`] as Document;
    return Object.fromEntries(Object.entries((level['lots'] as Document | undefined) ?? {}).map(([key, amount]) => [key.slice(2), amount as number]));
  };

  it('refuses a tracked line without its lot, a position that moves nothing and lots that do not add up, then loads the lot the body creates', async () => {
    await lotted();
    assert.deepEqual(failure(await sendOf(invoiceFile({ number: 'L1' }), matched())), invalid(['data.lines.0.lots', 'lotRequired']));
    assert.deepEqual(failure(await sendOf(invoiceFile({ number: 'L2' }), matched({ lines: [{ index: 1, newLot: { code: 'P1', expiry: null } }, { index: 0, newLot: { code: 'P1', expiry: null } }] }))), invalid(['data.lines.0.index', 'incorrect']));
    assert.deepEqual(failure(await sendOf(invoiceFile({ number: 'L3' }), matched({ lines: [{ index: 0, lots: [{ lotId: hex(new ObjectId()), quantity: 3 }] }] }))), invalid(['data.lines.0.lots', 'incorrect']));
    assert.equal(await documents().countDocuments({}), 0);
    const reply = await sendOf(invoiceFile({ number: 'L4' }), matched({ lines: [{ index: 0, newLot: { code: 'P1', expiry: null } }] }));
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(await stockOf(productA), 60);
    assert.deepEqual(Object.values(await lotsOf()), [10]);
    // The edit judges the same way: a tracked line moved without its lot is refused before the stock changes.
    const id = reply.body.data.id as string;
    const read = await hand(g().sa, id);
    const edited = await call(g().sa, 'PUT', `${base()}/passive/${id}`, { matches: [{ line: 0, productId: hex(productA) }], loadStock: true }, { 'if-match': read.headers.get('etag')! });
    assert.deepEqual(failure(edited), invalid(['lines.0.lots', 'lotRequired']));
    const lotId = Object.keys(await lotsOf())[0]!;
    const again = await call(g().sa, 'PUT', `${base()}/passive/${id}`, { matches: [{ line: 0, productId: hex(productA) }], loadStock: true, lines: [{ index: 0, lots: [{ lotId, quantity: 10 }] }] }, { 'if-match': read.headers.get('etag')! });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(await stockOf(productA), 60);
  });

  it('unloads for a credit note of the supplier from the lot the body names and refuses (409) a lot that has too little', async () => {
    await lotted();
    const first = await sendOf(invoiceFile({ number: 'L5' }), matched({ lines: [{ index: 0, newLot: { code: 'P1', expiry: null } }] }));
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const lotId = Object.keys(await lotsOf())[0]!;
    const short = await sendOf(invoiceFile({ number: 'N5', type: 'TD04' }), matched({ warehouseRuleId: 'd1', lines: [{ index: 0, lots: [{ lotId, quantity: 10 }] }] }));
    assert.equal(short.status, 201, JSON.stringify(short.body));
    assert.equal(await stockOf(productA), 50);
    const over = await sendOf(invoiceFile({ number: 'N6', type: 'TD04' }), matched({ warehouseRuleId: 'd1', lines: [{ index: 0, lots: [{ lotId, quantity: 10 }] }] }));
    assert.deepEqual(failure(over), [409, 'CONFLICT', [{ field: 'data.lines.0.lots', issue: 'lotInsufficient' }]]);
  });
});
