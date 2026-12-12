import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Response } from 'express';
import type { ExportRow } from '../../src/shared/export/export-table.ts';
import { sheetsOf, sinkResponse as collectingResponse } from '../helpers/export-file.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { createSalesController, salesCsvFileName, salesExportBaseName } from '../../src/modules/sales/sales.controller.ts';
import { SALES_CSV_COLUMNS, salesCsvHeader, salesCsvLines, salesExportRows, salesReferencedIds } from '../../src/modules/sales/sales.csv.ts';
import { INVOICEABLE_RECEIPT_TYPES, invoiceableSale, salesConditions } from '../../src/modules/sales/sales.filters.ts';
import { createSalesInvoicingService } from '../../src/modules/sales/sales.invoicing.service.ts';
import { createSalesRepository } from '../../src/modules/sales/sales.repository.ts';
import { createSalesService } from '../../src/modules/sales/sales.service.ts';
import { versionOf } from '../../src/modules/sales/sales.document.ts';
import type { SalesRepository } from '../../src/modules/sales/sales.repository.ts';

const hex = (id: ObjectId) => id.toHexString();
const noNames = { companies: new Map<string, string>(), places: new Map<string, string>(), operators: new Map<string, string>(), categories: new Map<string, string>() };

describe('the controller of the CSV of the sales', () => {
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
    summary: async () => ({ total: 0, count: 0, average: 0, refunded: 0 }),
    get: async () => {
      throw new Error('unused');
    },
    export: async () => ({ total: 0, batches: async function* () {} }),
  };

  it('names the file after the day and stops quietly when the client goes away, and lets any other failure through', async () => {
    assert.equal(salesCsvFileName(new Date(Date.UTC(2026, 10, 17, 23, 0, 0))), 'sales_2026-11-17.csv');
    const controller = createSalesController({ ...noRows, export: async () => ({ total: 2, batches: async function* () { yield [['a', 1]]; yield [['b', 2]]; } }) }, () => Date.UTC(2026, 10, 17));
    await controller.csv({} as never, leavingResponse(), () => undefined);
    const failing = createSalesController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { throw new Error('database down'); } }) }, () => 0);
    await assert.rejects(failing.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, /database down/);
  });

  it('sends the XLSX of the same table, and the same refusals and failures as the CSV', async () => {
    assert.equal(salesExportBaseName(new Date(Date.UTC(2026, 10, 17, 23, 0, 0))), 'sales_2026-11-17');
    const controller = createSalesController({ ...noRows, export: async () => ({ total: 2, batches: async function* () { yield [['a', 1]]; yield [['b', 2.5]]; } }) }, () => Date.UTC(2026, 10, 17));
    const sent = collectingResponse(body.locals);
    await controller.xlsx({} as never, sent.res, () => undefined);
    assert.equal(sent.headers['Content-Disposition'], 'attachment; filename="sales_2026-11-17.xlsx"');
    assert.deepEqual(sheetsOf(sent.bytes(), ['Vendite'])['Vendite']!.slice(1), [['a', 1], ['b', 2.5]]);
    await controller.xlsx({} as never, leavingResponse(), () => undefined);
    const failing = createSalesController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { throw new Error('database down'); } }) }, () => 0);
    await assert.rejects(failing.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>, /database down/);
    const refused = createSalesController({ ...noRows, export: async () => { throw new AppError('PAYLOAD_TOO_LARGE'); } });
    await assert.rejects(refused.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    const stuck = createSalesController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); } }) }, () => 0, 20);
    await assert.rejects(stuck.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });

  it('shares the one-export-at-a-time place between the CSV and the XLSX', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createSalesController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { await gate; yield [['x']]; } }) });
    const first = slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>;
    await assert.rejects(slow.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    const second = slow.xlsx({} as never, sinkResponse(), () => undefined) as Promise<void>;
    await assert.rejects(slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    await second;
  });

  it('allows one export at a time to a user, and frees the place when it ends or fails', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createSalesController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { await gate; yield [['x']]; } }) });
    const first = slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>;
    await assert.rejects(slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    await (slow.csv({} as never, sinkResponse(), () => undefined) as Promise<void>);
    const refused = createSalesController({ ...noRows, export: async () => { throw new AppError('PAYLOAD_TOO_LARGE'); } });
    await assert.rejects(refused.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    await assert.rejects(refused.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
  });

  it('stops an export that takes longer than its limit', async () => {
    const stuck = createSalesController({ ...noRows, export: async () => ({ total: 1, batches: async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); } }) }, () => 0, 20);
    await assert.rejects(stuck.csv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });
});

describe('the CSV of the sales', () => {
  it('has a header with as many cells as the columns, and writes a sale that is broken as empty cells and zeros', () => {
    assert.equal(salesCsvHeader().split(';').length, SALES_CSV_COLUMNS.length);
    const sale = { _id: new ObjectId() };
    const [line] = salesCsvLines([sale], noNames, null).split('\r\n');
    assert.equal(line!.split(';').length, SALES_CSV_COLUMNS.length);
    assert.ok(line!.startsWith(`${hex(sale._id)};01-01-1970;`));
    const odd = salesCsvLines(
      [{ _id: new ObjectId(), date: new Date('2026-05-01T10:00:00Z'), receiptType: 'weird', customer: 'x', device: 'x', table: { originalTable: 5 }, hotel: 'x', products: ['x', { name: 'Plain', qt: 'x', price: 5, categories: ['nope', new ObjectId()] }, { name: 5 }], fiscalState: 'canceled', refund: ['x', { canceled: false, returnedGoods: ['y'] }] }],
      noNames,
      'it',
    );
    assert.equal(odd.split('\r\n').filter((line) => line !== '').length, 6);
    assert.ok(odd.includes(';Plain;0,00;0,00;0,00;'));
    assert.ok(odd.includes(';Annullo;'));
    // The name of a product is its text, or the one of the language of the user: a blank text is an empty cell, not a cell of spaces.
    const nameCell = SALES_CSV_COLUMNS.indexOf('NOME');
    const named = salesCsvLines([{ _id: new ObjectId(), date: new Date('2026-05-01T10:00:00Z'), products: [{ name: '  Pane  ', qt: 1 }, { name: '   ', qt: 1 }, { name: { it: 'Latte' }, qt: 1 }] }], noNames, 'it');
    assert.deepEqual(named.split('\r\n').slice(1, -1).map((line) => line.split(';')[nameCell]), ['Pane', '', 'Latte']);
  });

  it('has the rows of the table: amounts and quantities as numbers, the texts as they are, as wide as the columns', () => {
    const rows = salesExportRows([{ _id: new ObjectId(), date: new Date('2026-05-01T10:00:00Z'), cashAmount: 12.5, products: [{ qt: 1.5, price: { taxed: 2 }, name: '=x' }] }], noNames, null);
    assert.ok(rows.every((row) => row.length === SALES_CSV_COLUMNS.length));
    assert.equal(rows[0]![SALES_CSV_COLUMNS.indexOf('CONTANTI')], 12.5);
    assert.deepEqual(rows[1]!.slice(SALES_CSV_COLUMNS.indexOf('QUANTITÀ')), [1.5, '=x', 2, 3, 0, '']);
  });

  it('collects the companies, places and categories of a batch, without repeats and without what is not an id', () => {
    const company = new ObjectId();
    const place = new ObjectId();
    const category = new ObjectId();
    const found = salesReferencedIds([
      { companyId: company, placeId: hex(place), products: [{ categories: [category, hex(category), 'x'] }, 'y', { categories: 'z' }], refund: [{ returnedGoods: [{ categories: [category] }] }, 'junk'] },
      { companyId: company, placeId: 'not an id', products: 'x', refund: 'x' },
      {},
    ]);
    assert.deepEqual([found.companies.map(hex), found.places.map(hex), found.categories.map(hex)], [[hex(company)], [hex(place)], [hex(category)]]);
  });
});

describe('the rules of the sales that a summary invoice can gather', () => {
  const fine: Document = { receiptType: 'receipt', sType: false, fiscalState: '', status: null, unpaid: 5 };
  it('says which stored sale is one, as the gathering of an invoice does', () => {
    assert.deepEqual(INVOICEABLE_RECEIPT_TYPES, ['receipt', 'charge']);
    assert.equal(invoiceableSale(fine), true);
    assert.equal(invoiceableSale({ ...fine, receiptType: 'charge', sType: null }), true);
    for (const change of [{ receiptType: 'invoice' }, { receiptType: 'partitioned' }, { receiptType: undefined }, { sType: true }, { fiscalState: 'canceled' }, { fiscalState: 'refunded' }, { status: 'invoiced' }, { unpaid: 0 }, { unpaid: '5' }, { unpaid: NaN }, { unpaid: undefined }]) {
      assert.equal(invoiceableSale({ ...fine, ...change }), false, JSON.stringify(change));
    }
  });

  it('turns the new filters into conditions on the fields the legacy sale has', () => {
    const conditions = salesConditions({ userId: new ObjectId(), payment: 'prepaid', reportNumber: 3, receiptNumber: 4, totalMin: 1, room: 'R', table: 'T', invoiceable: 'true' });
    const text = JSON.stringify(conditions);
    for (const part of ['paymentDiscountAmount', 'fiscalReceiptInfo.reportNumber', 'fiscalReceiptInfo.number', '"$gte":1', 'hotel.roomName', 'table.originalTable.name', '"$in":["receipt","charge"]']) {
      assert.ok(text.includes(part), part);
    }
    assert.ok(!JSON.stringify(salesConditions({ totalMax: 2 })).includes('$gte'));
  });
});

describe('the service of the sales: the export', () => {
  const principal = principalOf('SA', { groupId: new ObjectId() });
  const access = {} as never;
  const indexes = { ensure: async () => undefined };
  const users = { findById: async () => null };
  const sale = (n: number): Document => ({ _id: new ObjectId(), date: new Date(Date.UTC(2026, 4, 30 - n)), companyId: new ObjectId() });
  const repositoryOf = (all: Document[], counted = all.length): SalesRepository => ({
    find: async () => [], aggregate: async () => [],
    totals: async () => ({ count: 0, gross: 0, refunded: 0 }),
    findOne: async () => null,
    findInvoice: async () => null,
    operators: async () => new Map(),
    count: async () => counted,
    exportBatch: async (_principal, _access, filter, limit) => {
      // A batch is the sales after the cursor of the filter: the test repository finds it by the id the filter names.
      const after = JSON.stringify(filter).match(/"_id":\{"\$lt":"([0-9a-f]{24})"/)?.[1];
      const start = after === undefined ? 0 : all.findIndex((candidate) => hex(candidate['_id'] as ObjectId) === after) + 1;
      return all.slice(start, start + limit);
    },
    names: async () => ({ companies: new Map(), places: new Map(), categories: new Map([['a'.repeat(24), { name: { it: 'Bevande' } }], ['b'.repeat(24), { name: 5 }]]) }),
  });
  const all = (service: ReturnType<typeof createSalesService>) => service.export(principal, access, { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-06-01T00:00:00Z') });
  const read = async (exported: Awaited<ReturnType<typeof all>>) => {
    const parts: ExportRow[][] = [];
    for await (const part of exported.batches()) {
      parts.push(part);
    }
    return parts;
  };

  it('reads the sales a batch at a time, newest first, and stops at the end', async () => {
    const sales = [1, 2, 3, 4, 5].map(sale);
    const service = createSalesService({ repository: repositoryOf(sales), users, indexes, limits: { batchSales: 2 } });
    const exported = await all(service);
    assert.equal(exported.total, 5);
    const parts = await read(exported);
    assert.deepEqual(parts.map((part) => part.length), [2, 2, 1]);
    // A batch that is exactly full ends the file too.
    const exact = await read(await all(createSalesService({ repository: repositoryOf(sales.slice(0, 4)), users, indexes, limits: { batchSales: 2 } })));
    assert.deepEqual(exact.map((part) => part.length), [2, 2]);
    assert.deepEqual(await read(await all(createSalesService({ repository: repositoryOf([]), users, indexes }))), []);
  });

  it('refuses an export over its limit and never writes more than the limit, whatever was added since the count', async () => {
    const sales = [1, 2, 3, 4, 5].map(sale);
    await assert.rejects(all(createSalesService({ repository: repositoryOf(sales), users, indexes, limits: { maxExportSales: 4 } })), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    const grown = createSalesService({ repository: repositoryOf(sales, 3), users, indexes, limits: { maxExportSales: 3, batchSales: 2 } });
    assert.deepEqual((await read(await all(grown))).map((part) => part.length), [2, 1]);
    const exactly = createSalesService({ repository: repositoryOf(sales.slice(0, 3), 3), users, indexes, limits: { maxExportSales: 3, batchSales: 3 } });
    assert.deepEqual((await read(await all(exactly))).map((part) => part.length), [3]);
  });

  it('writes the names of the categories in the language of the user, and none for a name it cannot read', async () => {
    const withLanguage = createSalesService({ repository: repositoryOf([{ ...sale(1), products: [{ name: { it: 'Pizza' }, qt: 1, price: { taxed: 1 }, categories: [new ObjectId('a'.repeat(24)), new ObjectId('b'.repeat(24))] }] }]), users: { findById: async () => ({ user: { language: 'it' } }) as never }, indexes });
    assert.deepEqual((await read(await all(withLanguage))).flat().find((row) => row.includes('Pizza'))!.slice(-6), [1, 'Pizza', 1, 1, 0, 'Bevande']);
  });
});

describe('the reset of the invoiced state: the cases the real database does not make', () => {
  const principal = principalOf('SA', { groupId: new ObjectId() });
  const id = new ObjectId();
  const stored: Document = { _id: id, receiptType: 'receipt', status: 'invoiced', finalTotalCheckout: 3 };
  const client = { requestId: 'r1', ip: null } as never;
  const deps = (writes: boolean, record: (entry: unknown) => Promise<void>) => {
    const logs = memoryLogger();
    return {
      logs,
      service: createSalesInvoicingService({ repository: { findOne: async () => stored }, writer: { resetInvoiced: async () => writes }, activityLog: { record } as never, logger: logs.logger, now: () => Date.UTC(2026, 11, 4) }),
    };
  };

  it('answers 412 when the sale changed between the read and the write', async () => {
    const { service } = deps(false, async () => undefined);
    await assert.rejects(service.reset(principal, {} as never, id, versionOf(stored), client), (error: unknown) => error instanceof AppError && error.code === 'PRECONDITION_FAILED');
  });

  it('keeps the reset when the activity log cannot be written, and says so in the log of the server', async () => {
    const { service, logs } = deps(true, () => Promise.reject(new Error('log down')));
    const done = await service.reset(principal, {} as never, id, versionOf(stored), { requestId: 'r1', ip: '10.0.0.1' } as never);
    assert.equal(done.invoiced, false);
    assert.ok(logs.lines.some((line) => line.includes('recording the activity of a sale failed')));
  });

  it('gives a new version even when the reset falls in the same millisecond as the last write', async () => {
    const at = Date.UTC(2026, 11, 4);
    const same: Document = { ...stored, updateDate: new Date(at) };
    const stamps: unknown[] = [];
    const service = createSalesInvoicingService({
      repository: { findOne: async () => same },
      writer: { resetInvoiced: async (_c: unknown, _a: unknown, _p: unknown, _i: unknown, _s: unknown, written: Date) => (stamps.push(written.getTime()), true) },
      activityLog: { record: async () => undefined } as never,
      logger: memoryLogger().logger,
      now: () => at,
    } as never);
    const done = await service.reset(principal, {} as never, id, versionOf(same), client);
    assert.deepEqual(stamps, [at + 1]);
    assert.notEqual(done.version, versionOf(same));
    assert.equal(done.version, versionOf({ ...same, updateDate: new Date(at + 1) }));
  });

  it('writes the activity log with the address of the request when it has one, without it when it has none', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const { service } = deps(true, async (entry) => void seen.push(entry as Record<string, unknown>));
    await service.reset(principal, {} as never, id, versionOf(stored), { requestId: 'r1', ip: '10.0.0.1' } as never);
    await service.reset(principal, {} as never, id, versionOf(stored), client);
    assert.deepEqual(seen.map((entry) => entry['ip']), ['10.0.0.1', undefined]);
  });
});

describe('the repository of the sales: names and counts', () => {
  let ctx: TestDatabases;
  before(async () => {
    ctx = await openTestDatabases();
  });
  after(async () => ctx.cleanup());

  it('reads nothing for no ids, and the names of the companies, places and categories that are there', async () => {
    const group = new ObjectId();
    const owner = principalOf('SA', { groupId: group });
    const access = (await accessFor(owner, group))!;
    const repository = createSalesRepository(ctx.databases);
    const none = await repository.names(owner, access, { companies: [], places: [], categories: [] });
    assert.deepEqual([none.companies.size, none.places.size, none.categories.size], [0, 0, 0]);
    const [company, place, category, blank, nameless] = [new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId(), new ObjectId()];
    await ctx.databases.common().collection('companies').insertMany([{ _id: company, groupId: group, name: 'Bar Esempio' }, { _id: blank, groupId: group, name: '' }, { _id: nameless, groupId: group }]);
    await ctx.databases.common().collection('places').insertOne({ _id: place, groupId: group, name: 'Bar Centro' });
    await ctx.databases.group(group, 'cluster0').collection('products_categories').insertOne({ _id: category, name: { it: 'Bevande' } });
    const found = await repository.names(owner, access, { companies: [company, blank, nameless, new ObjectId()], places: [place], categories: [category, new ObjectId()] });
    assert.deepEqual([[...found.companies], [...found.places], [...found.categories].map(([key, value]) => [key, value['name']])], [[[hex(company), 'Bar Esempio']], [[hex(place), 'Bar Centro']], [[hex(category), { it: 'Bevande' }]]]);
    assert.equal(await repository.count(owner, access, {}, 5), 0);
  });
});
