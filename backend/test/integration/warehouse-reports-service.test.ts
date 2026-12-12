import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import type { Response } from 'express';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { startWarehouseWorld } from '../helpers/warehouse-world.ts';
import type { WarehouseWorld } from '../helpers/warehouse-world.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { csvHeaderOf, csvLinesOf } from '../../src/shared/export/export-table.ts';
import type { ExportRow } from '../../src/shared/export/export-table.ts';
import { sheetsOf, sinkResponse as exportSink } from '../helpers/export-file.ts';
import { createDocumentsSourceRepository } from '../../src/modules/documents/documents.source.repository.ts';
import { createGroupDirectoryRepository } from '../../src/modules/users/group-directory.repository.ts';
import { createWarehouseReportsController, reportFileName } from '../../src/modules/warehouse/warehouse-reports.controller.ts';
import { createWarehouseReportsRepository, movedMatch } from '../../src/modules/warehouse/warehouse-reports.repository.ts';
import type { WarehouseReportsRepository } from '../../src/modules/warehouse/warehouse-reports.repository.ts';
import { createWarehouseReportsService } from '../../src/modules/warehouse/warehouse-reports.service.ts';
import type { ReportExport, WarehouseReportsService } from '../../src/modules/warehouse/warehouse-reports.service.ts';
import { createWarehouseIndexGuard, createWarehouseIndexes } from '../../src/modules/warehouse/warehouse.indexes.ts';
import { movementsFilter, movementsPerimeter } from '../../src/modules/warehouse/warehouse.filters.ts';

/** The service, the repository and the controller of the reports of the warehouse (step MG4) over a real MongoDB: the limits of the exports, their batches, the plans of the reads and the way a file is streamed. */
let w: WarehouseWorld;
let ctx: TestDatabases;
const hex = (id: ObjectId) => id.toHexString();
const products = Array.from({ length: 5 }, () => new ObjectId());

before(async () => {
  ctx = await openTestDatabases();
  w = await startWarehouseWorld(ctx);
});
after(async () => {
  await w.close();
  await ctx.cleanup();
});
beforeEach(async () => {
  await w.reset();
  const shared = { type: 'product', categories: [], availability: { pos: true, warehouse: true }, bundleProducts: [], barcode: [], measureLoad: 'cs', measureDownload: 'pz', measureConversionRatio: 1 };
  await w.db().collection('products').insertMany(products.map((_id, index) => ({ ...shared, _id, code: `P-${String(index)}`, name: { it: `Prodotto ${String(index)}` }, quantity: { [`__${hex(w.place)}`]: { [`__${hex(w.cashStorage)}`]: { value: index } } } })));
  const at = (day: number, extra: Document = {}): Document => ({ _id: new ObjectId(), date: new Date(Date.UTC(2026, 0, day, 10)), type: 'L', rule: { id: 'l2', name: 'Load', type: 'L', quantity: '+' }, companyId: w.company, placeId: w.place, storageId: w.cashStorage, records: [{ product: { _id: products[0], code: 'P-0', name: { it: 'Prodotto 0' } }, quantity: 1, value: 1 }], ...extra });
  await w.db().collection('warehouse').insertMany([at(1), at(2), at(3), at(4, { placeId: hex(w.place) }), at(5, { records: [] })]);
});

/** A service over the real databases, with the repository and the users a test replaces. */
function build(overrides: { readonly repository?: (repository: WarehouseReportsRepository) => WarehouseReportsRepository; readonly language?: string | null; readonly limits?: { maxExportRows?: number; batchRows?: number } } = {}) {
  const repository = createWarehouseReportsRepository(ctx.databases);
  const owner = principalOf('SA', { groupId: w.world.group(0).groupId });
  const service = createWarehouseReportsService({
    repository: overrides.repository === undefined ? repository : overrides.repository(repository),
    directory: createGroupDirectoryRepository(ctx.databases),
    source: createDocumentsSourceRepository(ctx.databases),
    users: { findById: async () => (overrides.language === null ? null : ({ user: { language: overrides.language ?? 'it' } } as never)) },
    lastReset: async () => null,
    indexes: createWarehouseIndexGuard(ctx.databases, memoryLogger().logger),
    ...(overrides.limits === undefined ? {} : { limits: overrides.limits }),
  });
  return { service, owner, access: () => accessFor(owner, w.world.group(0).groupId) as Promise<NonNullable<Awaited<ReturnType<typeof accessFor>>>> };
}
const filters = (extra: Document = {}) => ({ placeId: w.place, storageId: w.cashStorage, ...extra }) as never;
const collect = async (exported: ReportExport): Promise<string[]> => {
  const batches: string[] = [];
  for await (const batch of exported.sheet.batches()) {
    batches.push(csvLinesOf(exported.sheet.columns, batch));
  }
  return batches;
};
const linesIn = (batches: readonly string[]): string[] => batches.flatMap((batch) => batch.split('\r\n').filter((line) => line !== ''));

describe('the exports of the reports', () => {
  it('are refused above their limit before the first byte, and are read batch by batch after the cursor of the products', async () => {
    const small = build({ limits: { maxExportRows: 4, batchRows: 2 } });
    const access = await small.access();
    await assert.rejects(small.service.stockExport(small.owner, access, filters()), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    await assert.rejects(small.service.stockAtDateExport(small.owner, access, filters({ date: new Date('2026-12-31') })), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    const exported = await small.service.stockExport(small.owner, access, filters({ q: 'Prodotto' , quantity: 'positive' }));
    assert.equal(exported.total, 4);
    const batches = await collect(exported);
    assert.deepEqual([batches.length, linesIn(batches).length], [2, 4]);
    assert.ok(csvHeaderOf(exported.sheet.columns).startsWith('NOME;CODICE;'));
    const nothing = await small.service.stockExport(small.owner, access, filters({ q: 'zzz' }));
    assert.deepEqual([nothing.total, await collect(nothing)], [0, []]);
  });

  it('stop at their limit even when more is there than was counted, and never read past it', async () => {
    const lying = build({ limits: { maxExportRows: 3, batchRows: 2 }, repository: (repository) => ({ ...repository, countProducts: async () => 1, countMovements: async () => 1 }) });
    const access = await lying.access();
    assert.deepEqual([linesIn(await collect(await lying.service.stockExport(lying.owner, access, filters()))).length], [3]);
    assert.deepEqual([linesIn(await collect(await lying.service.stockAtDateExport(lying.owner, access, filters({ date: new Date('2026-12-31') })))).length], [3]);
    const movements = await lying.service.movementLinesExport(lying.owner, access, { dateFrom: new Date('2026-01-01'), dateTo: new Date('2026-02-01') } as never);
    // Three movements are read, the newest of which has no line.
    assert.equal(linesIn(await collect(movements)).length, 2);
  });

  it('write a line for each line of each movement, a movement with no line none, and the name of the point of sale also for one written as text', async () => {
    const batched = build({ limits: { batchRows: 2 } });
    const access = await batched.access();
    const exported = await batched.service.movementLinesExport(batched.owner, access, { dateFrom: new Date('2026-01-01'), dateTo: new Date('2026-02-01') } as never);
    assert.equal(exported.total, 5);
    const batches = await collect(exported);
    assert.equal(batches.length, 3);
    // Four movements have one line each (one of them has the point of sale written as text), the fifth has none.
    assert.deepEqual(linesIn(batches).map((line) => line.split(';')[4]), ['place-001', 'place-001', 'place-001', 'place-001']);
    const empty = await batched.service.movementLinesExport(batched.owner, access, { dateFrom: new Date('2030-01-01'), dateTo: new Date('2030-02-01') } as never);
    assert.deepEqual(await collect(empty), []);
    const refused = build({ limits: { maxExportRows: 2 } });
    await assert.rejects(refused.service.movementLinesExport(refused.owner, access, { dateFrom: new Date('2026-01-01'), dateTo: new Date('2026-02-01') } as never), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
  });

  it('write a movement that has no point of sale with its line and an empty point of sale, and read the storages of no place for it', async () => {
    const plain = build();
    const access = await plain.access();
    const record = { product: { _id: products[0], code: 'P-0', name: { it: 'Prodotto 0' } }, quantity: 1, value: 1 };
    await w.db().collection('warehouse').insertOne({ _id: new ObjectId(), date: new Date(Date.UTC(2026, 2, 1, 10)), type: 'L', rule: { id: 'l2', name: 'Load', type: 'L', quantity: '+' }, companyId: w.company, placeId: null, storageId: null, records: [record] });
    const exported = await plain.service.movementLinesExport(plain.owner, access, { dateFrom: new Date('2026-03-01'), dateTo: new Date('2026-04-01') } as never);
    assert.equal(exported.total, 1);
    const lines = linesIn(await collect(exported));
    assert.deepEqual(lines.map((line) => line.split(';')[4]), ['']);
    assert.ok(lines[0]!.includes('P-0'));
  });

  it('write a point of sale that has no name as an empty cell, and ask for no name when there is no point of sale to name', async () => {
    const plain = build();
    const access = await plain.access();
    const places = ctx.databases.common().collection('places');
    const name = (await places.findOne({ _id: w.place }))!['name'] as string;
    await places.updateOne({ _id: w.place }, { $set: { name: '' } });
    try {
      const exported = await plain.service.stockExport(plain.owner, access, filters({ q: 'Prodotto 1' }));
      assert.equal(linesIn(await collect(exported))[0]!.split(';')[6], '');
    } finally {
      await places.updateOne({ _id: w.place }, { $set: { name } });
    }
    assert.deepEqual([...(await createWarehouseReportsRepository(ctx.databases).placeNames(plain.owner, access, [])).entries()], []);
    // The names of the storages: the ones the copy has a name for, nothing for a point of sale that is not found, and an empty cell for a storage with no name.
    const repository = createWarehouseReportsRepository(ctx.databases);
    assert.deepEqual([...(await repository.storageNames(plain.owner, access, w.place)).entries()], [[hex(w.cashStorage), 'Shop'], [hex(w.secondStorage), 'Back']]);
    assert.deepEqual([...(await repository.storageNames(plain.owner, access, new ObjectId())).entries()], []);
    await places.updateOne({ _id: w.place }, { $set: { storages: [{ id: w.cashStorage, cash: true }, { id: w.secondStorage, name: 'Back' }] } });
    try {
      assert.deepEqual([...(await repository.storageNames(plain.owner, access, w.place)).entries()], [[hex(w.secondStorage), 'Back']]);
      assert.equal(linesIn(await collect(await plain.service.stockExport(plain.owner, access, filters({ q: 'Prodotto 1' }))))[0]!.split(';')[7], '');
    } finally {
      await places.updateOne({ _id: w.place }, { $set: { storages: [{ id: w.cashStorage, name: 'Shop', cash: true }, { id: w.secondStorage, name: 'Back', cash: false }] } });
    }
  });

  it('read the names in a default language for a user who has none stored', async () => {
    const lonely = build({ language: null });
    const access = await lonely.access();
    const page = await lonely.service.stock(lonely.owner, access, filters({ limit: 2 }));
    assert.deepEqual(page.items.map((row) => row.name), ['Prodotto 0', 'Prodotto 1']);
    assert.notEqual(page.page.next, null);
  });
});

describe('the reads of the reports', () => {
  /** The stages of the winning plan, `IXSCAN:<index>` for an index scan. */
  async function stagesOf(filter: Document): Promise<string[]> {
    const plan = (await w.db().collection('warehouse').find(filter).sort({ date: -1, _id: -1 }).limit(51).explain('queryPlanner')).queryPlanner.winningPlan as Document;
    const stages: string[] = [];
    const walk = (stage: Document | undefined): void => {
      if (stage === undefined) {
        return;
      }
      stages.push(stage['stage'] === 'IXSCAN' ? `IXSCAN:${stage['indexName'] as string}` : (stage['stage'] as string));
      walk(stage['inputStage'] as Document | undefined);
      ((stage['inputStages'] as Document[] | undefined) ?? []).forEach(walk);
    };
    walk(plan);
    return stages;
  }

  it('use an index of the movements, never the whole collection: the printed movements, for every role, and the movements of a storage up to a date', async () => {
    await w.db().collection('warehouse').insertMany(Array.from({ length: 60 }, (_, day) => ({ _id: new ObjectId(), date: new Date(Date.UTC(2026, 1, 1 + (day % 28), day)), type: 'L', companyId: w.company, placeId: day % 2 === 0 ? w.place : w.sisterPlace, storageId: day % 3 === 0 ? w.cashStorage : w.secondStorage, supplierId: w.supplier, records: [{ product: { _id: products[day % 5] }, value: 1 }] })));
    await createWarehouseIndexes(w.db(), w.world.group(0).groupId, memoryLogger().logger);
    const period = { dateFrom: new Date('2026-02-01'), dateTo: new Date('2026-02-20') };
    const groupId = w.world.group(0).groupId;
    const scopes = [principalOf('SA', { groupId }).scope, principalOf('CA', { groupId, companyIds: [w.company] }).scope, principalOf('PA', { groupId, placeIds: [w.place] }).scope];
    for (const scope of scopes) {
      for (const extra of [{}, { placeId: w.place }, { storageId: w.cashStorage }, { supplierId: w.supplier }, { productId: products[1] }, { origin: 'manual' as const }]) {
        const stages = await stagesOf(movementsFilter(scope, { ...period, ...extra } as never, null));
        assert.ok(stages.some((stage) => stage.startsWith('IXSCAN:')), JSON.stringify([scope.kind, extra, stages]));
        assert.ok(!stages.includes('COLLSCAN'), JSON.stringify([scope.kind, extra, stages]));
      }
    }
    const request = { placeId: w.place, storageId: w.cashStorage, date: new Date('2026-12-31'), productIds: products.map(hex) };
    for (const scope of [scopes[0]!, scopes[2]!]) {
      const stages = await stagesOf(movedMatch(request, movementsPerimeter(scope)));
      assert.ok(stages.some((stage) => stage.startsWith('IXSCAN:')) && !stages.includes('COLLSCAN'), JSON.stringify(stages));
    }
  });
});

describe('the controller of the CSV of the reports', () => {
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
  const table = (batches: () => AsyncGenerator<ExportRow[]>) => ({ name: 'Tabella', columns: [{ header: 'H' }], batches });
  const nothing = {
    stock: async () => ({ items: [], page: { limit: 1, next: null } }),
    stockSummary: async () => ({ products: 0, anomalies: 0, quantityLoad: 0, quantitySale: 0, value: 0, belowMin: 0, negative: 0 }),
    stockAtDate: async () => ({ items: [], page: { limit: 1, next: null }, complete: true, resetAt: null }),
    movementLines: async () => ({ items: [], page: { limit: 1, next: null } }),
    stockExport: async () => ({ total: 0, sheet: table(async function* () {}) }),
    stockAtDateExport: async () => ({ total: 0, sheet: table(async function* () {}) }),
    movementLinesExport: async () => ({ total: 0, sheet: table(async function* () {}) }),
  } satisfies WarehouseReportsService;
  const exporting = (batches: () => AsyncGenerator<ExportRow[]>): WarehouseReportsService => ({ ...nothing, stockExport: async () => ({ total: 1, sheet: table(batches) }) });

  it('names the file after the report and the day, writes the header and the batches, and stops quietly when the client goes away', async () => {
    assert.equal(reportFileName('warehouse_stock', new Date(Date.UTC(2026, 10, 17, 23, 0, 0))), 'warehouse_stock_2026-11-17.csv');
    const controller = createWarehouseReportsController(exporting(async function* () { yield [['a']]; yield [['b']]; }), () => Date.UTC(2026, 10, 17));
    await controller.stockCsv({} as never, leavingResponse(), () => undefined);
    const chunks: string[] = [];
    const sink = new Writable({ write(chunk, _encoding, callback) { chunks.push(String(chunk)); callback(); } });
    await controller.stockCsv({} as never, Object.assign(sink, { ...body, status: () => sink, setHeader: () => sink }) as unknown as Response, () => undefined);
    assert.equal(chunks.join(''), '﻿H\r\na\r\nb\r\n');
    for (const [name, report] of [['stockAtDateCsv', 'stockAtDateExport'], ['movementLinesCsv', 'movementLinesExport']] as const) {
      const other = createWarehouseReportsController({ ...nothing, [report]: async () => ({ total: 1, sheet: table(async function* () { yield [['y']]; }) }) });
      await (other[name]({} as never, sinkResponse(), () => undefined) as Promise<void>);
    }
  });

  it('writes the same table as an XLSX named after the report and the day, with the three reports, and shares the one-at-a-time gate of the CSV', async () => {
    const table2 = (rows: ExportRow[][]) => table(async function* () { yield* rows; });
    const service: WarehouseReportsService = {
      ...nothing,
      stockExport: async () => ({ total: 1, sheet: table2([[['a', 1.5]], [['b', 2]]].map((rows) => rows.map((row) => row as ExportRow)) as ExportRow[][]) }),
      stockAtDateExport: async () => ({ total: 1, sheet: table2([[['d']]]) }),
      movementLinesExport: async () => ({ total: 1, sheet: table2([[['m']]]) }),
    };
    const controller = createWarehouseReportsController(service, () => Date.UTC(2026, 10, 17));
    const names: Record<string, string> = { stockXlsx: 'warehouse_stock', stockAtDateXlsx: 'warehouse_stock_at_date', movementLinesXlsx: 'warehouse_movements' };
    for (const handler of ['stockXlsx', 'stockAtDateXlsx', 'movementLinesXlsx'] as const) {
      const out = exportSink(body.locals);
      await (controller[handler]({} as never, out.res, () => undefined) as Promise<void>);
      assert.equal(out.headers['Content-Disposition'], `attachment; filename="${names[handler]}_2026-11-17.xlsx"`);
      assert.match(out.headers['Content-Type']!, /spreadsheetml\.sheet/);
      assert.equal(sheetsOf(out.bytes(), ['Tabella'])['Tabella']![0]![0], 'H');
    }
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createWarehouseReportsController(exporting(async function* () { await gate; yield [['x']]; }));
    const first = slow.stockCsv({} as never, sinkResponse(), () => undefined) as Promise<void>;
    await assert.rejects(slow.stockXlsx({} as never, exportSink(body.locals).res, () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
  });

  it('lets any other failure through, allows one export at a time to a user, frees the place when it ends or fails, and stops one that takes too long', async () => {
    const failing = createWarehouseReportsController(exporting(async function* () { throw new Error('database down'); }), () => 0);
    await assert.rejects(failing.stockCsv({} as never, sinkResponse(), () => undefined) as Promise<void>, /database down/);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createWarehouseReportsController(exporting(async function* () { await gate; yield [['x']]; }));
    const first = slow.stockCsv({} as never, sinkResponse(), () => undefined) as Promise<void>;
    await assert.rejects(slow.stockCsv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    await (slow.stockCsv({} as never, sinkResponse(), () => undefined) as Promise<void>);
    const refused = createWarehouseReportsController({ ...nothing, stockExport: async () => { throw new AppError('PAYLOAD_TOO_LARGE'); } });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(refused.stockCsv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    }
    const stuck = createWarehouseReportsController(exporting(async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); }), () => 0, 20);
    await assert.rejects(stuck.stockCsv({} as never, sinkResponse(), () => undefined) as Promise<void>, (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });
});
