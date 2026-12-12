import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Response } from 'express';
import { AppError } from '../../src/shared/http/errors.ts';
import { MAX_TIME_EXPIRED } from '../../src/shared/security/scope/bounded.ts';
import { readXlsxSheets } from '../../src/shared/xlsx/reader.ts';
import { createReceiptsInvoicesController } from '../../src/modules/receipts-invoices/receipts-invoices.controller.ts';
import { createReceiptsInvoicesRepository, repositoryOver } from '../../src/modules/receipts-invoices/receipts-invoices.repository.ts';
import { createReceiptsInvoicesService } from '../../src/modules/receipts-invoices/receipts-invoices.service.ts';
import { addUser } from '../helpers/backoffice.ts';
import { invoiceDocument } from '../helpers/documents.ts';
import { insertCopies } from '../helpers/mirror.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { startStoreWorld } from '../helpers/store-keys.ts';
import type { StoreWorld } from '../helpers/store-keys.ts';

/** The report "receipts and invoices" (step DOC11a) over a real MongoDB: the calculation of a month, the perimeter, the workbook and every refusal. */
let ctx: TestDatabases;
let world: StoreWorld;
const call = (...args: Parameters<StoreWorld['as']['call']>) => world.as.call(...args);
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const db = (index = 0) => ctx.databases.group(g(index).groupId, 'cluster0');
const base = () => `/groups/${hex(g().groupId)}/receipts-invoices`;
const rid = (n: number): ObjectId => ObjectId.createFromHexString(`0e${n.toString(16).padStart(22, '0')}`);
const [c1, c2] = [fixtureId('company', 1), fixtureId('company', 2)];
const [p1, p2, p3] = [fixtureId('place', 1), fixtureId('place', 2), fixtureId('place', 3)];
/** A place that has no name and keeps its days in Tokyo. */
const tokyo = rid(500);
const at = (text: string) => new Date(`2026-11-${text}Z`);
const taxes = (...lines: [number, number, number][]) => lines.map(([value, taxable, tax]) => ({ value, natura: '', taxable, tax }));
const M = '?month=2026-11';

const closure = (n: number, over: Document): Document => ({ _id: rid(n), companyId: c1, placeId: p1, settings: { serialNumber: 'S1' }, receiptsNumber: 5, canceledReceiptsNumber: 0, canceledReceiptsTotal: 0, refoundedReceiptsTotal: 0, ...over });
const sale = (n: number, over: Document): Document => ({ _id: rid(n), companyId: c1, placeId: p1, device: { settings: { serialNumber: 'E1' } }, receiptType: 'receipt', sType: false, fiscalState: 'printed', ...over });
const invoice = (n: number, over: Document): Document => invoiceDocument({ _id: rid(n), companyId: c1, placeId: p1, 'counterpart._id': fixtureId('user', 900), ...over });

before(async () => {
  ctx = await openTestDatabases();
  world = await startStoreWorld(ctx, { env: { RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER: '40' } });
  await db().collection('pos_clousures').insertMany([
    closure(1, { date: at('10T20:00:00.000'), amount: 122, taxDetails: taxes([22, 100, 22]), canceledReceiptsNumber: 1, canceledReceiptsTotal: 12.2, canceledTaxDetails: taxes([22, 10, 2.2]) }),
    closure(2, { date: at('10T20:03:00.000'), amount: 122, taxDetails: taxes([22, 100, 22]), canceledReceiptsTotal: 12.2, canceledTaxDetails: taxes([22, 10, 2.2]) }),
    closure(3, { date: at('11T20:00:00.000'), amount: 100, taxDetails: [], settings: { serialNumber: 'E1' } }),
    closure(4, { date: at('12T20:00:00.000'), companyId: c2, placeId: p2, settings: { serialNumber: 'S2' }, amount: 61, taxDetails: taxes([22, 50, 11]) }),
    closure(6, { date: at('20T20:00:00.000'), companyId: c2, placeId: tokyo, settings: { serialNumber: 'T1' }, amount: 30, taxDetails: taxes([22, 24.59, 5.41]) }),
    closure(5, { date: new Date('2026-10-01T10:00:00.000Z'), amount: 5, taxDetails: taxes([22, 4.1, 0.9]) }),
  ]);
  await insertCopies(ctx.databases, 'places', [{ _id: tokyo, groupId: g().groupId, companyId: c2, name: '', timezone: 'Asia/Tokyo' }]);
  await db().collection('sales').insertMany([
    sale(11, { date: at('11T10:00:00.000'), fiscalReceiptInfo: { number: 1, reportNumber: 9, amount: 100 }, products: [{ qt: 1, price: { taxed: 60, taxData: { value: 22 } } }, { qt: 1, price: { taxed: 40, taxData: { value: 10 } } }], refund: [{ fiscalReceiptInfo: { number: 2, reportNumber: 9, date: at('11T11:00:00.000'), amount: 10 }, returnedGoods: [{ returnedQt: 1, price: { taxed: 10, taxData: { value: 10 } } }] }] }),
    sale(13, { date: at('11T09:00:00.000'), fiscalReceiptInfo: { number: 3, reportNumber: 8, amount: 5 }, products: [{ qt: 1, price: { taxed: 5, taxData: { value: 22 } } }] }),
    sale(12, { date: at('11T10:30:00.000'), device: { settings: { serialNumber: 'OTHER' } }, fiscalReceiptInfo: { number: 1, reportNumber: 1, amount: 999 }, products: [] }),
  ]);
  await db().collection('documents').insertMany([
    invoice(21, { date: at('10T10:00:00.000'), number: 1, total: 50, totalTaxable: 40, totalTax: 10 }),
    invoice(22, { date: at('10T11:00:00.000'), type: 'credit-note', 'fattura_elettronica.tipo': 'TD04', number: 1, total: 10, totalTaxable: 8, totalTax: 2 }),
    invoice(23, { date: at('10T12:00:00.000'), 'fattura_elettronica.tipo': 'TD24', number: 2, total: 20, totalTaxable: 20, totalTax: 0, records: [{ qt: 1, price: { taxed: 20 }, XML: { AltriDatiGestionali: [{ TipoDato: 'SCONTRINO', RiferimentoData: '2026-11-10' }] } }] }),
  ]);
  // Another group: never mixed in.
  await db(1).collection('pos_clousures').insertOne({ _id: rid(90), date: at('10T20:00:00.000'), companyId: fixtureId('company', 3), placeId: p3, amount: 999, taxDetails: taxes([22, 818.85, 180.15]) });
  await db(1).collection('documents').insertOne(invoice(91, { date: at('10T10:00:00.000'), companyId: fixtureId('company', 3), placeId: p3, total: 777 }));
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});

describe('access', () => {
  it('follows documents.r, needs a session and is closed to a store key', async () => {
    const reader = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: false } } }) })).id;
    const blind = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: true, modules: { documents: { r: false, w: true } } }) })).id;
    const key = await world.activate(g().ownPlaceId);
    // The body is read to its end: a user has one report or workbook at a time, and the next one would be refused (429) while a file is still being sent.
    const status = async (actor: ObjectId, path: string): Promise<number> => {
      const response = await world.office.call('GET', path, await world.as.tokenOf(actor));
      await response.arrayBuffer();
      return response.status;
    };
    for (const path of [`${base()}${M}`, `${base()}.xlsx${M}`]) {
      for (const actor of [world.office.cluster.psa, g().sa, g().ca, g().pa, reader]) {
        assert.equal(await status(actor, path), 200, path);
      }
      assert.equal(await status(blind, path), 403, path);
      assert.equal((await world.office.call('GET', path, undefined)).status, 401);
      assert.equal((await world.asStore(key.key, 'GET', path)).status, 403);
    }
    assert.equal((await call(g(1).sa, 'GET', `${base()}${M}`)).status, 404, 'another group');
  });
  it('refuses a malformed query with 422 and unknown parameters too', async () => {
    for (const query of ['', '?month=2026-13', '?month=1999-01', '?month=2026-1', '?month=2026-11&x=1', `?month=2026-11&companyId=zz`, `?month=2026-11&placeId=${hex(p1)}&placeId=${hex(p2)}`, '?month[$ne]=1']) {
      const reply = await call(g().sa, 'GET', `${base()}${query}`);
      assert.equal(reply.status, 422, query);
      assert.equal(reply.body.error.code, 'VALIDATION_ERROR');
    }
  });
});

describe('the report', () => {
  const placeOf = (reply: Awaited<ReturnType<typeof call>>, id: ObjectId) => reply.body.data.places.find((place: { placeId: string }) => place.placeId === hex(id));

  it('calculates the month by place and day', async () => {
    const reply = await call(g().sa, 'GET', `${base()}${M}`);
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    const { data } = reply.body;
    assert.equal(data.month, '2026-11');
    assert.deepEqual(data.places.map((place: { placeId: string }) => place.placeId).sort(), [hex(p1), hex(p2), hex(tokyo)].sort());
    const one = placeOf(reply, p1);
    const tenth = one.days.find((day: { date: string }) => day.date === '2026-11-10');
    assert.deepEqual([tenth.rt.grossCents, tenth.rt.canceledCents, tenth.rt.netCents, tenth.rt.closures], [12200, 1220, 10980, 1]);
    assert.equal(tenth.invoices.totalCents, 7000);
    assert.equal(tenth.invoices.byType.TD01.count, 1);
    assert.equal(tenth.invoices.byType['TD24-receipts'].totalCents, 2000);
    assert.equal(tenth.invoices.creditNotes.totalCents, 1000);
    assert.equal(tenth.rt.invoicedReceiptsCents, 2000);
    assert.equal(tenth.combinedCents, 10980 + 7000 - 1000 - 2000);
    const eleventh = one.days.find((day: { date: string }) => day.date === '2026-11-11');
    assert.deepEqual([eleventh.rt.rebuilt, eleventh.rt.grossCents, eleventh.rt.refundedCents, eleventh.rt.netCents, eleventh.rt.unallocatedCents], [true, 10000, 1000, 9000, 0]);
    assert.deepEqual(eleventh.rt.vat.map((line: { rate: number; taxableCents: number; taxCents: number }) => [line.rate, line.taxableCents + line.taxCents]), [[22, 6000], [10, 3000]]);
    assert.equal(one.totals.rt.netCents, 19980);
    assert.equal(one.numbering.length, 2);
    assert.equal(data.totals.rt.netCents, 19980 + 6100 + 3000, 'the other group and the other month are not in');
    const far = data.places.find((place: { placeId: string }) => place.placeId === hex(tokyo));
    assert.deepEqual([far.name, far.timeZone, far.days.map((day: { date: string }) => day.date)], [null, 'Asia/Tokyo', ['2026-11-21']]);
    assert.equal(data.anomalyCount, 1);
    assert.deepEqual([data.anomalies[0].kind, data.anomalies[0].excluded, data.anomalies[0].duplicateOf], ['duplicate', true, hex(rid(1))]);
    assert.equal(JSON.stringify(data).includes('777'), false);
  });
  it('keeps to the perimeter of the role and only narrows it with the filters', async () => {
    for (const actor of [g().ca, g().pa]) {
      const reply = await call(actor, 'GET', `${base()}${M}`);
      assert.deepEqual(reply.body.data.places.map((place: { placeId: string }) => place.placeId), [hex(p1)]);
      assert.equal(reply.body.data.totals.rt.netCents, 19980);
      assert.equal((await call(actor, 'GET', `${base()}${M}&companyId=${hex(c2)}`)).body.data.places.length, 0);
      assert.equal((await call(actor, 'GET', `${base()}${M}&placeId=${hex(p2)}`)).body.data.places.length, 0);
    }
    const narrowed = await call(g().sa, 'GET', `${base()}${M}&placeId=${hex(p2)}`);
    assert.deepEqual(narrowed.body.data.places.map((place: { placeId: string }) => place.placeId), [hex(p2)]);
    assert.equal(narrowed.body.data.totals.rt.netCents, 6100);
    assert.equal((await call(g().sa, 'GET', `${base()}${M}&companyId=${hex(c2)}`)).body.data.totals.rt.netCents, 6100 + 3000);
    const empty = await call(g().sa, 'GET', `${base()}?month=2026-02`);
    assert.deepEqual([empty.status, empty.body.data.places, empty.body.data.anomalyCount], [200, [], 0]);
  });
});

describe('the workbook', () => {
  const book = async (query: string, actor = g().sa) => {
    const response = await world.office.call('GET', `${base()}.xlsx${query}`, await world.as.tokenOf(actor));
    return { response, bytes: Buffer.from(await response.arrayBuffer()) };
  };
  it('sends one worksheet per place with numeric amounts', async () => {
    const json = await call(g().sa, 'GET', `${base()}${M}`);
    const names: string[] = json.body.data.places.map((place: { name: string | null; placeId: string }) => place.name ?? place.placeId);
    const { response, bytes } = await book(M);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.equal(response.headers.get('content-disposition'), 'attachment; filename="receipts-invoices_2026-11.xlsx"');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const sheets = readXlsxSheets(bytes, names);
    assert.equal(sheets.size, 3);
    const one = json.body.data.places.find((place: { placeId: string }) => place.placeId === hex(p1));
    const sheet = sheets.get(one.name ?? one.placeId)!;
    const total = sheet.rows.find((row) => row.cells[0] === 'Totale')!;
    assert.equal(total.cells[4], 199.8);
    assert.equal(typeof total.cells[1], 'number');
    assert.equal((await book('?month=2026-02')).response.status, 200);
    assert.equal((await book('?month=zz')).response.status, 422);
  });
  it('has the rate limit of the exports of the documents, per user', async () => {
    const user = (await addUser(ctx, world.office, { permissions: legacyPermissions({ status: false, modules: { documents: { r: true, w: false } } }) })).id;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      assert.equal((await book('?month=2026-02', user)).response.status, 200, String(attempt));
    }
    assert.equal((await book('?month=2026-02', user)).response.status, 429);
    assert.equal((await call(user, 'GET', `${base()}${M}`)).status, 200, 'the report has no such limit');
  });
});

describe('the limits', () => {
  const sa = principalOf('SA', { groupId: g0() });
  function g0(): ObjectId {
    return fixtureId('group', 1);
  }
  it('answers 413 when a read holds more than it may, for each read', async () => {
    const access = (await accessFor(sa, g0()))!;
    const repository = createReceiptsInvoicesRepository(ctx.databases);
    const query = { month: '2026-11' } as never;
    for (const [limits, what] of [[{ closures: 2 }, 'closures'], [{ documents: 2 }, 'invoices'], [{ sales: 1 }, 'sales']] as const) {
      await assert.rejects(createReceiptsInvoicesService({ repository, limits }).report(sa, access, query), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE' && error.message.includes(what), what);
    }
    const refsOnly = await createReceiptsInvoicesService({ repository, limits: { documents: 3 } }).report(sa, access, query);
    assert.equal(refsOnly.totals.invoices.totalCents, 7000);
  });
  it('turns the time limit of a streamed read into 503 and lets other failures through', async () => {
    const failing = (error: Error) => repositoryOver(() => ({ collection: () => ({ aggregate: () => ({ async *[Symbol.asyncIterator]() { throw error; } }) }) }) as never, async () => new Map());
    const run = (error: Error) => Array.fromAsync(failing(error).sales(sa, {} as never, {}, 10));
    await assert.rejects(run(new MongoServerError({ message: 'time', code: MAX_TIME_EXPIRED })), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    await assert.rejects(run(new MongoServerError({ message: 'other', code: 1 })), /other/);
    await assert.rejects(run(new Error('down')), /down/);
  });
});

describe('the controller', () => {
  const locals = { auth: principalOf('SA'), groupAccess: {}, input: { query: { month: '2026-11' } } };
  const response = (out: Writable): Response => Object.assign(out, { locals, status: () => out, setHeader: () => out }) as unknown as Response;
  const sink = (): Response => {
    const out = new PassThrough();
    out.resume();
    return response(out);
  };
  const leaving = (): Response => response(new Writable({ write(_chunk, _encoding, callback) { callback(); this.destroy(); } }));
  const file = (chunks: () => AsyncGenerator<Buffer>) => ({ report: async () => ({}) as never, workbook: async () => ({ fileName: 'a.xlsx', chunks: chunks() }) });
  const run = (controller: ReturnType<typeof createReceiptsInvoicesController>, res: Response) => controller.workbook({} as never, res, () => undefined) as Promise<void>;

  it('stops quietly when the client goes away and lets any other failure through', async () => {
    await run(createReceiptsInvoicesController(file(async function* () { yield Buffer.alloc(10); yield Buffer.alloc(10); })), leaving());
    await assert.rejects(run(createReceiptsInvoicesController(file(async function* () { throw new Error('database down'); })), sink()), /database down/);
  });
  it('allows one workbook at a time to a user, and frees the place when it ends', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createReceiptsInvoicesController(file(async function* () { await gate; yield Buffer.alloc(1); }));
    const first = run(slow, sink());
    await assert.rejects(run(slow, sink()), (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    await run(slow, sink());
  });
  it('allows one report or workbook at a time to a user, whichever the route', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const calls: unknown[] = [];
    const out = new PassThrough();
    out.resume();
    const res = Object.assign(out, { locals, status: () => res, setHeader: () => res, json: (body: unknown) => calls.push(body), type: () => res }) as unknown as Response;
    const slow = createReceiptsInvoicesController({ report: async () => { await gate; return { month: '2026-11' } as never; }, workbook: async () => ({ fileName: 'a.xlsx', chunks: (async function* () { yield Buffer.alloc(1); })() }) });
    const first = slow.report({} as never, res, () => undefined) as Promise<void>;
    await assert.rejects(slow.report({} as never, res, () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    await assert.rejects(run(slow, sink()), (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    assert.equal(calls.length, 1);
    await run(slow, sink());
  });
  it('stops a workbook that takes longer than its limit', async () => {
    const stuck = createReceiptsInvoicesController(file(async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); }), 20);
    await assert.rejects(run(stuck, sink()), (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });
});
