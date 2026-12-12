import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import type { Response } from 'express';
import { csvLinesOf } from '../../src/shared/export/export-table.ts';
import { sheetsOf, sinkResponse as collectingResponse } from '../helpers/export-file.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { csvFileName, createDocumentsController, exportBaseName } from '../../src/modules/documents/documents.controller.ts';
import { CSV_BOM, CSV_COLUMNS, EXPORT_COLUMNS, csvHeader, csvLines, exportRows, referencedIds } from '../../src/modules/documents/documents.csv.ts';
import { documentsConditions, documentsFilter, isFiscalType } from '../../src/modules/documents/documents.filters.ts';
import { DOCUMENTS_CUSTOMER_INDEX, DOCUMENTS_IDEMPOTENCY_INDEX, DOCUMENTS_INDEX_RETRY_MS, DOCUMENTS_LIST_INDEX, createDocumentsIndexGuard, createDocumentsIndexes, createIdempotencyIndex } from '../../src/modules/documents/documents.indexes.ts';
import { DOCUMENT_MAX_LINES, documentDetail, documentRow, linkOf, operatorIdsOf, productIdsOf } from '../../src/modules/documents/documents.mapper.ts';
import { MAX_QUEUE_ERROR_IDS, createDocumentsQueue } from '../../src/modules/documents/documents.queue.ts';
import { createDocumentsRepository } from '../../src/modules/documents/documents.repository.ts';
import { createDocumentsService } from '../../src/modules/documents/documents.service.ts';
import type { DocumentsDeps } from '../../src/modules/documents/documents.service.ts';
import { createSalesRepository } from '../../src/modules/sales/sales.repository.ts';
import type { DocumentsQuery } from '../../src/modules/documents/documents.schemas.ts';
import { memoryLogger } from '../helpers/app.ts';
import { categoryId, contactA, day, did, documentOf, p1, p2, queued } from '../helpers/documents-world.ts';
import { readZip } from '../helpers/documents.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

const group = fixtureId('group', 1);
const other = fixtureId('group', 2);
const hex = (id: ObjectId): string => id.toHexString();
const clean = (document: Document): Document => Object.fromEntries(Object.entries(document).filter(([, value]) => value !== undefined));
let ctx: TestDatabases;
before(async () => {
  ctx = await openTestDatabases();
});
after(async () => ctx.cleanup());

const principal = () => principalOf('SA', { groupId: group });
const accessOf = async () => (await accessFor(principal(), group))!;
const queueCollection = () => ctx.client.db(`${ctx.prefix}development_queue`).collection('documents');
const documents = () => ctx.databases.group(group, 'cluster0').collection('documents');

describe('the controller', () => {
  const body = { locals: { auth: principalOf('PSA'), groupAccess: {}, input: { query: {}, params: {} } } };
  /** A response that goes away after its first chunk, as a client that closes the connection. */
  function leavingResponse(): Response {
    const out = new Writable({
      write(_chunk, _encoding, callback) {
        callback();
        this.destroy();
      },
    });
    return Object.assign(out, { ...body, status: () => out, setHeader: () => out }) as unknown as Response;
  }
  const sinkResponse = (): Response => {
    const sink = new PassThrough();
    sink.resume();
    return Object.assign(sink, { ...body, status: () => sink, setHeader: () => sink }) as unknown as Response;
  };
  const noRows = {
    list: async () => ({ items: [], page: { limit: 1, next: null } }),
    get: async () => { throw new Error('unused'); },
    xml: async () => { throw new Error('unused'); },
    archive: async () => { throw new Error('unused'); },
    export: async () => ({ total: 0, batches: async function* () {} }),
  };

  it('names the file after the day and stops quietly when the client goes away, and lets any other failure through', async () => {
    assert.equal(csvFileName(new Date(Date.UTC(2026, 10, 17, 23, 0, 0))), 'documents_2026-11-17.csv');
    const controller = createDocumentsController({ ...noRows, export: async () => ({ total: 2, batches: async function* () { yield [['a', 1]]; yield [['b', 2]]; } }) }, () => Date.UTC(2026, 10, 17));
    await controller.csv({} as never, leavingResponse(), () => undefined);
    const failing = createDocumentsController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { throw new Error('database down'); } }) }, () => 0);
    await assert.rejects(failing.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, /database down/);
  });

  it('allows one export at a time to a user, and frees the place when it ends or fails', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createDocumentsController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { await gate; yield [['x']]; } }) }, () => 0);
    const first = slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>;
    await assert.rejects(slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    await (slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>);
  });

  it('sends the XLSX of the same table, and the same refusals and failures as the CSV', async () => {
    assert.equal(exportBaseName(new Date(Date.UTC(2026, 10, 17, 23, 0, 0))), 'documents_2026-11-17');
    const controller = createDocumentsController({ ...noRows, export: async () => ({ total: 2, batches: async function* () { yield [['a', 1]]; yield [['b', 2.5]]; } }) }, () => Date.UTC(2026, 10, 17));
    const sent = collectingResponse(body.locals);
    await controller.xlsx({} as never, sent.res, () => undefined);
    assert.equal(sent.headers['Content-Disposition'], 'attachment; filename="documents_2026-11-17.xlsx"');
    assert.deepEqual(sheetsOf(sent.bytes(), ['Documenti'])['Documenti']!.slice(1), [['a', 1], ['b', 2.5]]);
    await controller.xlsx({} as never, leavingResponse(), () => undefined);
    const failing = createDocumentsController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { throw new Error('database down'); } }) }, () => 0);
    await assert.rejects(failing.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>, /database down/);
    const refused = createDocumentsController({ ...noRows, export: async () => { throw new AppError('PAYLOAD_TOO_LARGE'); } }, () => 0);
    await assert.rejects(refused.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    const stuck = createDocumentsController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); } }) }, () => 0, 20);
    await assert.rejects(stuck.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });

  it('shares the one-export-at-a-time place between the CSV, the XLSX and the archive', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createDocumentsController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { await gate; yield [['x']]; } }) }, () => 0);
    const first = slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>;
    await assert.rejects(slow.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    await assert.rejects(slow.zip({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    const second = slow.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>;
    await assert.rejects(slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    await second;
  });

  it('counts the archive as an export: one at a time with the CSV, the place freed when it ends or fails', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let fail = false;
    const archived = { zip: Buffer.from('PK'), fileName: 'documents_2026-11-17.zip', included: 1, skipped: 0 };
    const slow = createDocumentsController(
      {
        ...noRows,
        archive: async () => {
          await gate;
          if (fail) {
            throw new Error('database down');
          }
          return archived;
        },
      },
      () => 0,
    );
    const zipResponse = () => Object.assign(sinkResponse(), { send: () => undefined }) as unknown as Response;
    const first = slow.zip({} as never, zipResponse(), () => undefined) as Promise<void>;
    for (const other of [slow.zip({} as never, zipResponse(), () => undefined), slow.csv({} as never, sinkResponse(), () => undefined)]) {
      await assert.rejects(other as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    }
    release();
    await first;
    fail = true;
    await assert.rejects(slow.zip({} as never, zipResponse(), () => undefined) as Promise<void>, /database down/);
    await (slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>);
  });

  it('stops an export that takes longer than its limit', async () => {
    const stuck = createDocumentsController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); } }) }, () => 0, 20);
    await assert.rejects(stuck.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });
});

describe('the repository', () => {
  it('reads nothing for no ids, and the names of the places and the categories that are there', async () => {
    const repository = createDocumentsRepository(ctx.databases);
    const access = await accessOf();
    assert.deepEqual([...(await repository.placeNames(principal(), access, []))], []);
    assert.deepEqual([...(await repository.categoryNames(principal(), access, []))], []);
    assert.deepEqual([...(await repository.genericProducts(principal(), access, []))], []);
    const generic = new ObjectId();
    const plain = new ObjectId();
    await ctx.databases.group(group, 'cluster0').collection('products').insertMany([{ _id: generic, generic: true }, { _id: plain }]);
    assert.deepEqual([...(await repository.genericProducts(principal(), access, [generic, plain, new ObjectId()]))], [hex(generic)]);
    await ctx.databases.group(group, 'cluster0').collection('products_categories').insertOne({ _id: categoryId, name: { it: 'Bevande' } });
    assert.deepEqual([...(await repository.categoryNames(principal(), access, [categoryId, new ObjectId()]))].map(([id, found]) => [id, found['name']]), [[hex(categoryId), { it: 'Bevande' }]]);
    await ctx.databases.common().collection('places').insertMany([{ _id: p1, groupId: group, name: 'Bar Centro' }, { _id: p2, groupId: group, name: '' }, { _id: new ObjectId(), groupId: other, name: 'Of another group' }]);
    const places = await repository.placeNames(principal(), access, [p1, p2, new ObjectId()]);
    assert.deepEqual([...places], [[hex(p1), 'Bar Centro']]);
  });
});

describe('the queue of the legacy', () => {
  const queue = () => createDocumentsQueue(ctx.databases);
  const errorOf = (n: number, error: unknown, groupId: ObjectId = group, extra: Document = {}) => queued(n, groupId, { error, ...extra });
  beforeEach(async () => {
    await queueCollection().deleteMany({});
  });

  it('says which documents of the group have an error, and nothing of another group or of a record with no error', async () => {
    await queueCollection().insertMany([errorOf(1, { errorCode: '1' }), errorOf(2, null), queued(3, group), errorOf(4, 'raw'), errorOf(5, { errorCode: '5' }, other)]);
    const access = await accessOf();
    assert.deepEqual([...(await queue().withError(principal(), access, [1, 2, 3, 4, 5, 6].map(did)))].sort(), [hex(did(1)), hex(did(4))]);
    assert.deepEqual([...(await queue().withError(principal(), access, []))], []);
  });

  it('lists the ids of the documents with an error of one type, in a period, newest first', async () => {
    await queueCollection().insertMany([
      errorOf(1, 'e', group, { date: day('10T10:00:00.000') }),
      errorOf(2, 'e', group, { date: day('20T10:00:00.000') }),
      errorOf(3, 'e', group, { type: 'credit-note' }),
      errorOf(4, 'e', other),
      { ...errorOf(5, 'e'), _id: 'not-an-object-id' },
    ]);
    const access = await accessOf();
    assert.deepEqual((await queue().errorIds(principal(), access, 'invoice', {})).map(hex), [hex(did(2)), hex(did(1))].sort().reverse());
    assert.deepEqual((await queue().errorIds(principal(), access, 'invoice', { from: day('15T00:00:00.000') })).map(hex), [hex(did(2))]);
    assert.deepEqual((await queue().errorIds(principal(), access, 'invoice', { to: day('15T00:00:00.000') })).map(hex), [hex(did(1))]);
    assert.deepEqual((await queue().errorIds(principal(), access, 'credit-note', {})).map(hex), [hex(did(3))]);
  });

  it('refuses a result of more than the limit instead of cutting it', async () => {
    await queueCollection().insertMany(Array.from({ length: MAX_QUEUE_ERROR_IDS + 1 }, (_, index) => ({ _id: new ObjectId(), groupId: group, type: 'invoice', error: 'e', date: day('10T10:00:00.000'), index })));
    await assert.rejects(queue().errorIds(principal(), await accessOf(), 'invoice', {}), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
  });

  it('reads the last error as a code and a message, whatever the legacy stored, cut and trimmed, and nothing for a record of another group', async () => {
    await queueCollection().insertMany([
      errorOf(1, { errorCode: ' 0034 ', errorDescription: '  File gia inviato ', raw: 'secret' }),
      errorOf(2, '  raw failure '),
      errorOf(3, { errorCode: 5, errorDescription: '   ' }),
      errorOf(4, [1]),
      errorOf(5, { errorCode: 'c'.repeat(80), errorDescription: 'm'.repeat(3000) }),
      errorOf(6, ''),
      errorOf(7, { errorCode: '7' }, other),
      queued(8, group),
    ]);
    const access = await accessOf();
    const last = (n: number) => queue().lastError(principal(), access, did(n));
    assert.deepEqual(await last(1), { code: '0034', message: 'File gia inviato' });
    assert.deepEqual(await last(2), { code: null, message: 'raw failure' });
    assert.deepEqual(await last(3), { code: null, message: null });
    assert.deepEqual(await last(4), { code: null, message: null });
    assert.deepEqual([(await last(5))!.code!.length, (await last(5))!.message!.length], [50, 2000]);
    assert.deepEqual(await last(6), { code: null, message: null });
    assert.equal(await last(7), null);
    assert.equal(await last(8), null);
    assert.equal(await last(9), null);
  });

  it('refuses an access that was not verified for the caller', async () => {
    const access = await accessOf();
    const stranger = principalOf('SA', { groupId: other });
    await assert.rejects(queue().withError(stranger, access, [did(1)]));
    await assert.rejects(queue().errorIds(stranger, access, 'invoice', {}));
    await assert.rejects(queue().lastError(stranger, access, did(1)));
  });
});

describe('the service', () => {
  const sales = () => createSalesRepository(ctx.databases);
  const noIndexes = { ensure: async () => undefined };
  const make = (overrides: Partial<DocumentsDeps> = {}) =>
    createDocumentsService({
      repository: createDocumentsRepository(ctx.databases),
      queue: createDocumentsQueue(ctx.databases),
      operators: sales(),
      users: { findById: async () => null },
      indexes: noIndexes,
      now: () => Date.UTC(2026, 11, 2, 10, 0, 0),
      ...overrides,
    });
  const query = (extra: Record<string, unknown> = {}): DocumentsQuery => ({ type: 'invoice', from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-12-01T00:00:00Z'), ...extra }) as DocumentsQuery;
  const lines = async (service: ReturnType<typeof make>, extra: Record<string, unknown> = {}) => {
    const exported = await service.export(principal(), await accessOf(), query(extra));
    const chunks: string[] = [];
    for await (const chunk of exported.batches()) {
      chunks.push(csvLinesOf(EXPORT_COLUMNS, chunk));
    }
    return { total: exported.total, chunks };
  };

  beforeEach(async () => {
    await queueCollection().deleteMany({});
    await documents().deleteMany({});
    await documents().insertMany([1, 2, 3, 4, 5].map((n) => clean(documentOf(n, { date: day(`${String(10 + n)}T10:00:00.000`), 'records.0.categories': [categoryId], companyId: fixtureId('company', 1) }))));
    await ctx.databases.group(group, 'cluster0').collection('products_categories').deleteMany({});
    await ctx.databases.group(group, 'cluster0').collection('products_categories').insertOne({ _id: categoryId, name: { it: 'Bevande', en: 'Drinks' } });
  });

  it('exports in batches that give the same lines as one, and in the language of the user', async () => {
    const whole = await lines(make());
    assert.equal(whole.total, 5);
    assert.equal(whole.chunks.length, 1);
    const batched = await lines(make({ limits: { batchDocuments: 2 } }));
    assert.equal(batched.chunks.length, 3);
    assert.equal(batched.chunks.join(''), whole.chunks.join(''));
    assert.ok(whole.chunks[0]!.includes(';Caffè espresso;'));
    const english = await lines(make({ users: { findById: async () => ({ user: { language: 'en' } }) as never } }));
    assert.ok(english.chunks[0]!.includes(';Espresso;') && english.chunks[0]!.includes(';Drinks'));
    // A batch that is exactly the end of the result needs no other read.
    assert.equal((await lines(make({ limits: { batchDocuments: 5 } }))).chunks.length, 1);
  });

  it('refuses an export of more documents than the limit, and never writes more than the limit when documents are added meanwhile', async () => {
    await assert.rejects(lines(make({ limits: { maxExportDocuments: 4 } })), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    const real = createDocumentsRepository(ctx.databases);
    const growing = make({ repository: { ...real, count: async () => 2 }, limits: { maxExportDocuments: 2, batchDocuments: 1 } });
    const { chunks } = await lines(growing);
    assert.equal(chunks.length, 2);
    const capped = make({ repository: { ...real, count: async () => 2 }, limits: { maxExportDocuments: 2 } });
    assert.equal((await lines(capped)).chunks.length, 1);
    assert.equal((await lines(capped)).chunks[0]!.split('\r\n').filter((line) => line.startsWith('0d')).length, 2);
  });

  it('refuses an archive of more bytes than the limit, and a list of ids none of which is there', async () => {
    const access = await accessOf();
    const ids = [1, 2].map((n) => hex(did(n)));
    await assert.rejects(make({ limits: { maxZipBytes: 3000 } }).archive(principal(), access, ids), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    const ok = await make().archive(principal(), access, ids);
    assert.deepEqual([ok.included, ok.skipped, ok.fileName], [2, 0, 'documents_2026-12-02.zip']);
    assert.deepEqual(readZip(ok.zip).map((entry) => entry.name), ['IT01879020517_7.xml', `IT01879020517_7_${hex(did(2))}.xml`, 'riepilogo.txt']);
    await assert.rejects(make().archive(principal(), access, [hex(did(99))]), (error: unknown) => error instanceof AppError && error.code === 'NOT_FOUND');
  });

  it('finds the invoice a credit note corrects whether the legacy stored its id as an id or as text, and warns for what it cannot find', async () => {
    const note = (n: number, from: unknown) => clean(documentOf(n, { type: 'credit-note', 'fattura_elettronica.tipo': 'TD04', fromDocumentId: from, date: day('20T10:00:00.000') }));
    await documents().insertMany([note(11, did(1)), note(12, hex(did(1))), note(13, 'zz'), note(14, 123), note(15, hex(did(99)))]);
    const service = make();
    const access = await accessOf();
    const linked = async (n: number) => (await service.get(principal(), access, did(n), 'exclude')).links.fromDocument?.id ?? null;
    assert.deepEqual(await Promise.all([11, 12, 13, 14, 15].map(linked)), [hex(did(1)), hex(did(1)), null, null, null]);
    const warnings = async (n: number) => (await service.xml(principal(), access, did(n))).warnings;
    assert.deepEqual(await Promise.all([11, 12, 13, 14, 15].map(warnings)), [0, 0, 1, 1, 1]);
  });

  it('leaves out of a line of the file the name of a category that has none', async () => {
    const nameless = new ObjectId();
    await ctx.databases.group(group, 'cluster0').collection('products_categories').insertOne({ _id: nameless });
    await documents().insertOne(clean(documentOf(21, { type: 'delivery', fattura_elettronica: undefined, date: day('20T10:00:00.000'), 'records.0.categories': [nameless, categoryId] })));
    const { chunks } = await lines(make(), { type: 'delivery' });
    assert.ok(chunks.join('').includes(';Caffè espresso;1,00;2,00;0,00;Bevande\r\n'));
  });

  it('asks the queue for the errors only when the filter wants them, and the indexes of the group on every list', async () => {
    const asked: string[] = [];
    const queue = createDocumentsQueue(ctx.databases);
    const spying = make({ queue: { ...queue, errorIds: async (...args) => (asked.push('errorIds'), queue.errorIds(...args)), withError: async (...args) => (asked.push('withError'), queue.withError(...args)) }, indexes: { ensure: async () => void asked.push('indexes') } });
    await spying.list(principal(), await accessOf(), query());
    await spying.list(principal(), await accessOf(), query({ sendState: 'error' }));
    await spying.list(principal(), await accessOf(), query({ type: 'delivery' }));
    assert.deepEqual(asked, ['indexes', 'withError', 'indexes', 'errorIds', 'withError', 'indexes']);
  });
});

describe('the mapper', () => {
  it('reads junk values as missing and never throws', () => {
    const junk = { _id: did(1), type: 'invoice', number: {}, prefixSuffix: 7, date: 'xx', companyId: 5, placeId: {}, userId: 'zz', company: [], counterpart: 'str', totalTaxable: 'a', total: NaN, sendStatus: { a: 1 }, fattura_elettronica: null, toDocumentId: '' };
    assert.deepEqual(documentRow(junk, new Map(), new Set()), {
      id: hex(did(1)),
      type: 'invoice',
      number: null,
      prefixSuffix: null,
      displayNumber: null,
      date: null,
      documentType: null,
      company: { id: null, name: null },
      placeId: null,
      operator: null,
      customer: null,
      taxable: 0,
      tax: 0,
      total: 0,
      sendStatus: null,
      flags: { hasCreditNote: false, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: false },
    });
    assert.equal(documentRow({ _id: did(1), type: 'invoice', toDocumentId: null }, new Map(), new Set()).flags.hasCreditNote, false);
    assert.equal(documentRow({ _id: did(1), type: 'customer-order', status: 'x' }, new Map(), new Set()).flags.orderStatus, null);
    assert.deepEqual(documentRow({ _id: did(1), type: 'order', downloaded: 'yes' }, new Map(), new Set()).flags.downloaded, false);
    const row = documentRow({ _id: did(1), type: 'invoice', prefixSuffix: 'x'.repeat(80), counterpart: { _id: contactA }, userId: fixtureId('user', 3) }, new Map([[hex(fixtureId('user', 3)), 'Op']]), new Set([hex(did(1))]));
    assert.deepEqual([row.prefixSuffix!.length, row.customer, row.operator, row.flags.queueError], [50, { id: hex(contactA), displayName: null }, { id: hex(fixtureId('user', 3)), name: 'Op' }, true]);
    assert.deepEqual(operatorIdsOf([{ userId: fixtureId('user', 3) }, { userId: fixtureId('user', 3) }, { userId: 'zz' }, {}]).map(hex), [hex(fixtureId('user', 3))]);
  });

  it('gives back what the body of a replacement takes: the credit lines, the carrier, the choices and the flags of the lines', () => {
    const generics = new Set([hex(did(8))]);
    const extras = { operators: new Map<string, string>(), language: 'it', issues: null, original: null, creditNotes: [], lastError: null, saleVisible: true, genericProductIds: generics };
    const credit = documentDetail({ _id: did(1), type: 'credit-note', floodCloud: { credit: { lines: [{ index: 2, quantity: -1 }, { index: 'x', quantity: 1 }, { index: 3 }, 5], loadStock: false } } }, extras);
    assert.deepEqual(credit.credit, { lines: [{ index: 2, qt: -1 }], loadStock: false });
    assert.deepEqual(documentDetail({ _id: did(1), type: 'credit-note', floodCloud: { credit: { lines: [] } } }, extras).credit, { lines: [], loadStock: true });
    assert.equal(documentDetail({ _id: did(1), type: 'credit-note', floodCloud: { credit: { loadStock: true } } }, extras).credit, null);
    assert.equal(documentDetail({ _id: did(1), type: 'credit-note' }, extras).credit, null);
    assert.equal(documentDetail({ _id: did(1), type: 'invoice', floodCloud: { credit: { lines: [] } } }, extras).credit, null);
    const body = documentDetail(
      {
        _id: did(1),
        type: 'invoice',
        XML: {
          FatturaElettronicaBody: {
            DatiGenerali: {
              DatiTrasporto: {
                DatiAnagraficiVettore: { IdFiscaleIVA: { IdPaese: 'IT', IdCodice: '1' }, CodiceFiscale: 'RSSMRA80A01H501U', Anagrafica: { Nome: 'Carlo', Cognome: 'Verdi', Titolo: 'Dott', CodEORI: 'IT12345678901234' }, NumeroLicenzaGuida: 'L1' },
                DataInizioTrasporto: new Date('2026-11-26T08:00:00.000Z'),
                DataOraRitiro: '2026-11-26T08:00:00',
                IndirizzoResa: { Indirizzo: 'Via A' },
                NumeroColli: 'x',
              },
            },
          },
        },
      },
      extras,
    );
    assert.deepEqual(body.xml.transport!.body, {
      carrier: { countryCode: 'IT', vatNumber: '1', taxCode: 'RSSMRA80A01H501U', firstName: 'Carlo', lastName: 'Verdi', title: 'Dott', eori: 'IT12345678901234', licenseNumber: 'L1' },
      pickupAt: '2026-11-26T08:00:00',
      startDate: '2026-11-26',
      deliveryAddress: { street: 'Via A' },
    });
    assert.equal(documentDetail({ _id: did(1), type: 'invoice', XML: { FatturaElettronicaBody: { DatiGenerali: { DatiTrasporto: { Foo: 1 } } } } }, extras).xml.transport!.body, null);
    const lines = documentDetail({ _id: did(1), type: 'delivery', records: [{ _id: did(8), qt: 1, name: 'x' }, { _id: did(9), qt: 1, name: 'y', price: { listId: 'pl1' } }, { name: 'z', qt: 1, timestampId: 'T-1', price: { taxData: { id: 't22' } } }, 7] }, extras).lines;
    assert.deepEqual(lines.map((line) => [line.generic, line.taxId, line.timestampId]), [[true, null, null], [false, null, null], [false, 't22', 'T-1'], [false, null, null]]);
    assert.deepEqual(productIdsOf({ records: [{ _id: did(8) }, { _id: did(8) }, { _id: 'x' }, 3, {}] }), [did(8)]);
    assert.deepEqual(productIdsOf({}), []);
    const order = documentDetail({ _id: did(1), type: 'order', customerType: 1, storageId: did(5), useLoadMeasureUnit: true, records: [{ qt: 1, name: 'a' }, { qt: 1, name: 'b', price: { listId: 'pl9' } }], floodCloud: { warehouseRuleId: 'R1' } }, extras);
    assert.deepEqual(order.edit, { customerType: 'private', priceListId: 'pl9', storageId: hex(did(5)), warehouseRuleId: 'R1', useLoadMeasureUnit: true });
    const invoice = documentDetail({ _id: did(1), type: 'invoice', customerType: 2, floodCloud: { warehouseRuleId: 'R1' } }, { ...extras, warehouseRuleId: 'R2' });
    assert.deepEqual([invoice.edit.customerType, invoice.edit.warehouseRuleId, invoice.edit.useLoadMeasureUnit, invoice.edit.storageId], ['company', 'R2', null, null]);
    assert.deepEqual(documentDetail({ _id: did(1), type: 'estimate', customerType: 3, storageId: did(5), floodCloud: { warehouseRuleId: 'R1' } }, extras).edit, { customerType: null, priceListId: null, storageId: null, warehouseRuleId: null, useLoadMeasureUnit: null });
  });

  it('reads junk values of a detail as missing, cuts the lines, and reads a block of the XML given as one object or as a list', () => {
    const extras = { operators: new Map<string, string>(), language: 'en', issues: null, original: null, creditNotes: [], lastError: null, saleVisible: true };
    const empty = documentDetail({ _id: did(1), type: 'estimate', records: 'x', counterpart: 5, XML: 'x', company: null, fattura_elettronica: [] }, extras);
    assert.deepEqual([empty.counterpart, empty.lines, empty.linesTruncated, empty.send, empty.company.name, empty.xml], [null, [], false, null, null, { paymentConditions: null, payments: [], transport: null, purchaseOrders: [], splitPayment: false, buildable: null, issues: null }]);
    const long = documentDetail({ _id: did(1), type: 'delivery', records: Array.from({ length: DOCUMENT_MAX_LINES + 3 }, () => ({ name: 'x', qt: 1, price: { taxed: 1 } })) }, extras);
    assert.deepEqual([long.lines.length, long.linesTruncated], [DOCUMENT_MAX_LINES, true]);
    const blocks = documentDetail(
      {
        _id: did(1),
        type: 'invoice',
        counterpart: { companyName: 'Acme', companyAddress: 'Via A', companyPostcode: '1', companyCity: 'Roma', companyCountryCode: 'ITA', fattura_elettronica: { pec: 'a@pec.test' } },
        fattura_elettronica: { progressivo_invio: 'AB12' },
        XML: {
          FatturaElettronicaBody: {
            DatiGenerali: {
              DatiTrasporto: { DatiAnagraficiVettore: { Anagrafica: { Nome: 'Carlo', Cognome: 'Verdi' } }, DataInizioTrasporto: new Date('2026-11-26T08:00:00.000Z'), DataOraConsegna: 'junk' },
              DatiOrdineAcquisto: [{ IdDocumento: 'A' }, { IdDocumento: 'B', Data: '2026-11-02T10:00' }],
            },
            DatiPagamento: { DettaglioPagamento: { ModalitaPagamento: 'MP01', DataScadenzaPagamento: '2026-11-0' } },
            DatiBeniServizi: { DatiRiepilogo: [{ EsigibilitaIVA: 'I' }] },
          },
        },
      },
      { ...extras, issues: { buildable: true, list: [] } },
    );
    assert.deepEqual([blocks.counterpart!.address, blocks.counterpart!.city, blocks.counterpart!.countryCode, blocks.counterpart!.pec], ['Via A', 'Roma', 'ITA', 'a@pec.test']);
    assert.deepEqual([blocks.xml.transport!.carrier, blocks.xml.transport!.startedAt, blocks.xml.transport!.deliveredAt], ['Carlo Verdi', '2026-11-26T08:00:00.000Z', null]);
    assert.deepEqual(blocks.xml.purchaseOrders.map((order) => [order.reference, order.date]), [['A', null], ['B', '2026-11-02T10:00']]);
    assert.deepEqual(blocks.xml.payments.map((payment) => [payment.method, payment.dueDate]), [['MP01', null]]);
    assert.deepEqual([blocks.xml.splitPayment, blocks.send!.progressive], [false, 'AB12']);
    const noName = documentDetail({ _id: did(1), type: 'invoice', XML: { FatturaElettronicaBody: { DatiGenerali: { DatiTrasporto: { DatiAnagraficiVettore: { Anagrafica: {} } } } } } }, extras);
    assert.equal(noName.xml.transport!.carrier, null);
    assert.equal(documentDetail({ _id: did(1), type: 'invoice', fattura_elettronica: { progressivo_invio: 12 } }, extras).send!.progressive, '12');
    assert.equal(documentDetail({ _id: did(1), type: 'invoice', fattura_elettronica: { progressivo_invio: Infinity } }, extras).send!.progressive, null);
    assert.deepEqual(documentDetail({ _id: did(1), type: 'invoice', company: { invoicesPS: 'suffix' } }, extras).company.sectionalPosition, 'suffix');
    assert.deepEqual(linkOf({ _id: did(2), type: 'invoice', number: 'x', date: 'y' }), { id: hex(did(2)), type: 'invoice', number: null, displayNumber: 'x', date: null });
    const free = documentDetail({ _id: did(1), type: 'delivery', records: [{ name: { en: 'Free', it: 'Libero' }, freeProduct: true, qt: 1, price: { price: 2, taxed: 2.4, tax: 20, taxData: { natura: 'N1' }, discount: 50 } }] }, extras).lines[0]!;
    assert.deepEqual([free.free, free.name, free.taxNature, free.netTotal, free.grossTotal], [true, 'Free', 'N1', 1, 1.2]);
  });
});

describe('the CSV', () => {
  it('has the header of the legacy file, with the empty column, and every line as wide', () => {
    assert.equal(CSV_COLUMNS.length, 21);
    assert.equal(csvHeader(), `${CSV_COLUMNS.join(';')}\r\n`);
    assert.equal(CSV_BOM, '﻿');
    const names = { places: new Map(), operators: new Map(), categories: new Map() };
    const junk = [{ _id: did(1), type: 'delivery', date: new Date('2026-11-01T10:00:00.000Z'), company: 'x', counterpart: [], placeId: 5, userId: 'zz', records: [{ name: 5, qt: 'x', price: 'x', categories: [5, 'zz', categoryId] }, null, 'junk'] }];
    const text = csvLines(junk, names, null);
    assert.ok(text.split('\r\n').slice(0, -1).every((line) => line.split(';').length === 21));
    assert.equal(csvLines([], names, null), '');
    // The name of a product is its text, or the one of the language of the user: a blank text is an empty cell, not a cell of spaces.
    const nameCell = CSV_COLUMNS.indexOf('NOME');
    const named = csvLines([{ _id: did(1), type: 'delivery', date: new Date('2026-11-01T10:00:00.000Z'), records: [{ name: '  Pane  ', qt: 1 }, { name: '   ', qt: 1 }, { name: { it: 'Latte' }, qt: 1 }] }], names, 'it');
    assert.deepEqual(named.split('\r\n').slice(1, -1).map((line) => line.split(';')[nameCell]), ['Pane', '', 'Latte']);
  });

  it('has the rows of the table: amounts and quantities as numbers, the texts as they are, as wide as the columns', () => {
    const names = { places: new Map(), operators: new Map(), categories: new Map() };
    const rows = exportRows([{ _id: did(1), type: 'delivery', date: new Date('2026-11-01T10:00:00.000Z'), total: 12.5, records: [{ name: '=x', qt: 1.5, price: { taxed: 2, discount: 10 } }] }], names, null);
    assert.ok(rows.every((row) => row.length === EXPORT_COLUMNS.length));
    assert.equal(rows[0]![CSV_COLUMNS.indexOf('TOTALE')], 12.5);
    assert.deepEqual(rows[1]!.slice(CSV_COLUMNS.indexOf('QUANTITÀ')), [1.5, '=x', 2, 3, 10, '']);
  });

  it('names the ids of the places and of the categories a batch has, as ids or as text, once', () => {
    const text = hex(p2);
    const { places, categories } = referencedIds([
      { placeId: p1, records: [{ categories: [categoryId, hex(categoryId), 'zz', 5] }] },
      { placeId: text, records: [{ categories: null }, 'junk'] },
      { placeId: 'zz', records: 'x' },
      { placeId: p1 },
    ]);
    assert.deepEqual(places.map(hex).sort(), [hex(p1), text].sort());
    assert.deepEqual(categories.map(hex), [hex(categoryId)]);
  });
});

describe('the filters', () => {
  it('knows the fiscal types, and builds the conditions of a query that has only the type', () => {
    assert.deepEqual([isFiscalType('invoice'), isFiscalType('credit-note'), isFiscalType('delivery'), isFiscalType(5)], [true, true, false, false]);
    const conditions = documentsConditions({ type: 'invoice' } as never, null);
    assert.deepEqual(conditions, [{ type: 'invoice' }, { date: { $type: 'date' } }]);
    const error = documentsConditions({ type: 'invoice', sendState: 'error' } as never, null);
    assert.deepEqual(error[2], { $or: [error[2]!['$or']![0], { _id: { $in: [] } }] });
  });

  it('puts the perimeter first and the cursor last', () => {
    const filter = documentsFilter(principal().scope, { type: 'invoice' } as never, null, { date: new Date(0), id: did(1) });
    assert.equal(filter['$and']!.length, 4);
    assert.deepEqual(filter['$and']![3], { $or: [{ date: { $lt: new Date(0) } }, { date: new Date(0), _id: { $lt: did(1) } }] });
  });
});

describe('the indexes of the documents', () => {
  const keyOf = async (db: Db, name: string): Promise<unknown> => (await db.collection('documents').indexes()).find((index) => index.name === name)?.key;
  const hexOf = (id: ObjectId): string => id.toHexString();

  it('are two explicitly named indexes, not unique', () => {
    assert.deepEqual([DOCUMENTS_LIST_INDEX.key, DOCUMENTS_LIST_INDEX.options], [{ type: 1, date: -1, _id: -1 }, { name: 'type_1_date_-1__id_-1' }]);
    assert.deepEqual([DOCUMENTS_CUSTOMER_INDEX.key, DOCUMENTS_CUSTOMER_INDEX.options], [{ 'counterpart._id': 1, date: -1 }, { name: 'counterpart._id_1_date_-1' }]);
  });

  it('are created on the real collection, again without a trace, and an equivalent index under another name is information and not a failure', async () => {
    const id = new ObjectId();
    const db = ctx.databases.group(id, 'cluster0');
    const logs = memoryLogger();
    assert.equal(await createDocumentsIndexes(db, id, logs.logger), true);
    assert.deepEqual(await keyOf(db, 'type_1_date_-1__id_-1'), { type: 1, date: -1, _id: -1 });
    assert.deepEqual(await keyOf(db, 'counterpart._id_1_date_-1'), { 'counterpart._id': 1, date: -1 });
    assert.equal(await createDocumentsIndexes(db, id, logs.logger), true);
    assert.equal(logs.events.length, 0);
    const named = new ObjectId();
    const namedDb = ctx.databases.group(named, 'cluster0');
    await namedDb.collection('documents').createIndex({ type: 1, date: -1, _id: -1 }, { name: 'made_by_an_administrator' });
    const namedLogs = memoryLogger();
    assert.equal(await createDocumentsIndexes(namedDb, named, namedLogs.logger), true);
    assert.deepEqual(namedLogs.events.map((event) => [event['level'], event['index']]), [['info', 'type_1_date_-1__id_-1']]);
  });

  it('has a unique partial index of the idempotency of the credit notes: documents with no key coexist, a key used twice is refused', async () => {
    const id = new ObjectId();
    const db = ctx.databases.group(id, 'cluster0');
    const logs = memoryLogger();
    assert.equal(await createIdempotencyIndex(db, id, logs.logger), true);
    assert.equal(await createIdempotencyIndex(db, id, logs.logger), true);
    assert.deepEqual([DOCUMENTS_IDEMPOTENCY_INDEX.key, DOCUMENTS_IDEMPOTENCY_INDEX.options.unique], [{ 'floodCloud.idempotencyId': 1 }, true]);
    const documents = db.collection('documents');
    await documents.insertMany([{ type: 'invoice' }, { type: 'invoice' }, { floodCloud: { idempotencyId: 'a' } }]);
    await assert.rejects(documents.insertOne({ floodCloud: { idempotencyId: 'a' } }), (error: unknown) => error instanceof MongoServerError && error.code === 11000);
    await documents.insertOne({ floodCloud: { idempotencyId: 'b' } });
    assert.equal(logs.events.length, 0);
  });

  it('log a failure with the group, the index and the kind of failure, never the text of the server, and still try the other index', async () => {
    const id = new ObjectId();
    const logs = memoryLogger();
    const calls: string[] = [];
    const failing = (error: unknown) => ({ collection: () => ({ createIndex: (key: Document) => (calls.push(Object.keys(key)[0]!), Promise.reject(error)) }) }) as unknown as Db;
    for (const [error, code] of [[new MongoServerError({ message: 'secret detail of the server', code: 13, codeName: 'Unauthorized' }), 13], [new Error('secret detail of the server'), null]] as const) {
      calls.length = 0;
      assert.equal(await createDocumentsIndexes(failing(error), id, logs.logger), false);
      assert.deepEqual(calls, ['type', 'counterpart._id']);
      assert.deepEqual(logs.events.slice(-2).map((event) => [event['level'], event['groupId'], event['index'], event['errorCode']]), [['error', hexOf(id), 'type_1_date_-1__id_-1', code], ['error', hexOf(id), 'counterpart._id_1_date_-1', code]]);
    }
    assert.equal(logs.lines.join('').includes('secret detail'), false);
  });

  it('are created once per group and process by the guard, without making the caller wait, and again only after the pause when it failed', async () => {
    const id = new ObjectId();
    const user = principalOf('SA', { groupId: id });
    const access = (await accessFor(user, id))!;
    let clock = 1000;
    let attempts = 0;
    let down = true;
    const databases = {
      ...ctx.databases,
      group: (...args: Parameters<typeof ctx.databases.group>) => {
        attempts += 1;
        return down ? ({ collection: () => ({ createIndex: () => Promise.reject(new MongoServerError({ message: 'no', code: 13, codeName: 'Unauthorized' })) }) } as unknown as Db) : ctx.databases.group(...args);
      },
    } as typeof ctx.databases;
    const guard = createDocumentsIndexGuard(databases, memoryLogger().logger, () => clock);
    await Promise.all([guard.ensure(user, access), guard.ensure(user, access)]);
    assert.equal(attempts, 1);
    clock += DOCUMENTS_INDEX_RETRY_MS - 1;
    await guard.ensure(user, access);
    assert.equal(attempts, 1, 'inside the pause');
    down = false;
    clock += 1;
    await guard.ensure(user, access);
    assert.equal(attempts, 2);
    assert.deepEqual(await keyOf(ctx.databases.group(id, 'cluster0'), 'type_1_date_-1__id_-1'), { type: 1, date: -1, _id: -1 });
    clock += 100 * DOCUMENTS_INDEX_RETRY_MS;
    await guard.ensure(user, access);
    assert.equal(attempts, 2, 'never again once it worked');
  });
});
