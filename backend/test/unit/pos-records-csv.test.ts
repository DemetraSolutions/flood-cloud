import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Response } from 'express';
import { AppError } from '../../src/shared/http/errors.ts';
import { principalOf } from '../helpers/principal.ts';
import { closuresCsvFileName, createPosRecordsController, shiftsBaseName } from '../../src/modules/pos-records/pos-records.controller.ts';
import { CLOSURES_CSV_COLUMNS, closuresCsvHeader, closuresCsvLines, closuresReferencedIds } from '../../src/modules/pos-records/pos-records.csv.ts';
import { createPosRecordsService } from '../../src/modules/pos-records/pos-records.service.ts';
import type { ClosuresExport, PosRecordsService, ShiftsExport } from '../../src/modules/pos-records/pos-records.service.ts';
import type { ExportRow, ExportSheet } from '../../src/shared/export/export-table.ts';
import { sheetsOf, sinkResponse as exportSink } from '../helpers/export-file.ts';
import { shiftMovementsRows, shiftsRows } from '../../src/modules/pos-records/pos-records.export.ts';
import type { PosRecordsRepository } from '../../src/modules/pos-records/pos-records.repository.ts';

const hex = (id: ObjectId) => id.toHexString();

describe('the CSV of the closures', () => {
  const company = new ObjectId();
  const place = new ObjectId();
  const user = new ObjectId();
  const names = { companies: new Map([[hex(company), 'Acme; "Srl"']]), places: new Map([[hex(place), '=Shop']]), operators: new Map([[hex(user), 'Mario Rossi']]) };

  it('has the header of the legacy file and as many cells in every line', () => {
    assert.equal(closuresCsvHeader(), 'ID;DATA;IMPORTO;AZIENDA;PUNTO VENDITA;DISPOSITIVO;UTENTE\r\n');
    const lines = closuresCsvLines(
      [
        { _id: new ObjectId('0d0000000000000000000001'), date: new Date('2026-05-10T18:00:00.000Z'), companyId: company, placeId: place, userId: user, settings: { name: '@Cassa 1' }, amount: 1234.565 },
        { _id: 'junk', date: 'x', companyId: 'nope', userId: null, settings: 'junk', amount: 'abc' },
        { _id: new ObjectId(), date: new Date(Number.NaN), settings: null, amount: -0.001 },
        { _id: new ObjectId(), date: new Date('2026-01-01T00:00:00.000Z'), amount: 0.1 + 0.2 },
      ],
      names,
    );
    const rows = lines.split('\r\n').slice(0, -1);
    assert.ok(rows.every((row) => (row.match(/;/g) ?? []).length >= CLOSURES_CSV_COLUMNS.length - 1));
    assert.equal(rows[0], '0d0000000000000000000001;10-05-2026 20:00:00;1234,57;"Acme; ""Srl""";\'=Shop;\'@Cassa 1;Mario Rossi');
    assert.equal(rows[1], ';;0,00;;;;');
    assert.equal(rows[2]!.split(';').slice(1).join(';'), ';0,00;;;;');
    assert.ok(rows[3]!.includes(';01-01-2026 01:00:00;0,30;'));
  });

  it('lists the companies and places of a batch once', () => {
    const ids = closuresReferencedIds([{ companyId: company, placeId: place }, { companyId: hex(company), placeId: place }, { companyId: 5 }, {}]);
    assert.deepEqual([ids.companies.map(hex), ids.places.map(hex)], [[hex(company)], [hex(place)]]);
  });
});

describe('the controller of the CSV of the closures', () => {
  const body = { locals: { auth: principalOf('PSA'), groupAccess: {}, input: { query: {}, params: {} } } };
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
  const sheetOf = (batches: () => AsyncGenerator<ExportRow[]>): ExportSheet => ({ name: 'Chiusure', columns: [{ header: 'A' }], batches });
  const closuresOf = (total: number, batches: () => AsyncGenerator<ExportRow[]>): ClosuresExport => ({ total, sheet: sheetOf(batches) });
  const serviceOf = (exportClosures: () => Promise<ClosuresExport>, exportShifts: () => Promise<ShiftsExport> = async () => { throw new Error('no shifts'); }): PosRecordsService => ({ exportClosures, exportShifts, closures: {} as never, shifts: {} as never, workshifts: {} as never });
  const run = (handler: ReturnType<typeof createPosRecordsController>['closuresCsv'], res: Response) => handler({} as never, res, () => undefined) as Promise<void>;

  it('names the file after the day, stops quietly when the client goes away and lets any other failure through', async () => {
    assert.equal(closuresCsvFileName(new Date(Date.UTC(2026, 10, 17, 23, 0, 0))), 'closures_2026-11-17.csv');
    const leaving = createPosRecordsController(serviceOf(async () => closuresOf(2, async function* () { yield [['a']]; yield [['b']]; })), () => Date.UTC(2026, 10, 17));
    await run(leaving.closuresCsv, leavingResponse());
    const failing = createPosRecordsController(serviceOf(async () => closuresOf(1, async function* () { throw new Error('database down'); })), () => 0);
    await assert.rejects(run(failing.closuresCsv, sinkResponse()), /database down/);
  });

  it('allows one export at a time to a user and frees the place when it ends or fails', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createPosRecordsController(serviceOf(async () => closuresOf(1, async function* () { await gate; yield [['x']]; })));
    const first = run(slow.closuresCsv, sinkResponse());
    await assert.rejects(run(slow.closuresCsv, sinkResponse()), (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    await run(slow.closuresCsv, sinkResponse());
    const refused = createPosRecordsController(serviceOf(async () => { throw new AppError('PAYLOAD_TOO_LARGE'); }));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(run(refused.closuresCsv, sinkResponse()), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    }
  });

  it('stops an export that takes longer than its limit', async () => {
    const stuck = createPosRecordsController(serviceOf(async () => closuresOf(1, async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); })), () => 0, 20);
    await assert.rejects(run(stuck.closuresCsv, sinkResponse()), (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });
});

describe('the service of the closures: the export', () => {
  const principal = principalOf('SA', { groupId: new ObjectId() });
  const access = {} as never;
  const indexes = { ensure: async () => undefined };
  const closure = (n: number): Document => ({ _id: new ObjectId(), date: new Date(Date.UTC(2026, 4, 30 - n)), amount: n });
  const repositoryOf = (all: Document[], counted = all.length): PosRecordsRepository => ({
    findOne: async () => null,
    aggregate: async () => [],
    operators: async () => new Map(),
    countRecords: async () => counted,
    names: async () => ({ companies: new Map(), places: new Map() }),
    find: async (_principal, _access, _spec, filter, _projection, limit) => {
      // A batch is the closures after the cursor of the filter: the test repository finds it by the id the filter names.
      const after = JSON.stringify(filter).match(/"_id":\{"\$lt":"([0-9a-f]{24})"/)?.[1];
      const start = after === undefined ? 0 : all.findIndex((candidate) => hex(candidate['_id'] as ObjectId) === after) + 1;
      return all.slice(start, start + limit);
    },
  });
  const all = (service: PosRecordsService) => service.exportClosures(principal, access, { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-06-01T00:00:00Z') });
  const read = async (exported: ClosuresExport) => {
    const parts: ExportRow[][] = [];
    for await (const part of exported.sheet.batches()) {
      parts.push([...part]);
    }
    return parts;
  };
  const lines = (parts: ExportRow[][]) => parts.map((part) => part.length);

  it('reads the closures a batch at a time, newest first, and stops at the end', async () => {
    const closures = [1, 2, 3, 4, 5].map(closure);
    const exported = await all(createPosRecordsService({ repository: repositoryOf(closures), indexes: indexes as never, limits: { batchClosures: 2 } }));
    assert.equal(exported.total, 5);
    assert.deepEqual(lines(await read(exported)), [2, 2, 1]);
    const exact = await read(await all(createPosRecordsService({ repository: repositoryOf(closures.slice(0, 4)), indexes: indexes as never, limits: { batchClosures: 2 } })));
    assert.deepEqual(lines(exact), [2, 2]);
    assert.deepEqual(await read(await all(createPosRecordsService({ repository: repositoryOf([]), indexes: indexes as never }))), []);
  });

  it('refuses an export over its limit and never writes more than the limit, whatever was added since the count', async () => {
    const closures = [1, 2, 3, 4, 5].map(closure);
    await assert.rejects(all(createPosRecordsService({ repository: repositoryOf(closures), indexes: indexes as never, limits: { maxExportClosures: 4 } })), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    const grown = createPosRecordsService({ repository: repositoryOf(closures, 3), indexes: indexes as never, limits: { maxExportClosures: 3, batchClosures: 2 } });
    assert.deepEqual(lines(await read(await all(grown))), [2, 1]);
    const exactly = createPosRecordsService({ repository: repositoryOf(closures.slice(0, 3), 3), indexes: indexes as never, limits: { maxExportClosures: 3, batchClosures: 3 } });
    assert.deepEqual(lines(await read(await all(exactly))), [3]);
  });
});

describe('the tables of the export of the shifts', () => {
  const user = new ObjectId();
  const names = { companies: new Map([[hex(user), 'Acme']]), places: new Map(), operators: new Map([[hex(user), 'Mario']]) };

  it('writes the movements of a shift one by one, with the type the till wrote and "Altro" for anything else', () => {
    const rows = shiftMovementsRows(
      [
        { _id: new ObjectId('0d0000000000000000000001'), start: new Date('2026-05-10T08:00:00.000Z'), userId: user, details: [{ date: new Date('2026-05-10T09:00:00.000Z'), description: '=Cash', type: 'exit', value: 1.005 }, 'junk', { type: 'weird', value: 'x' }] },
        { _id: new ObjectId(), start: new Date('2026-05-09T08:00:00.000Z'), details: 'junk' },
      ],
      names,
    );
    assert.deepEqual(rows, [
      ['0d0000000000000000000001', '10-05-2026 10:00:00', '', 'Mario', '10-05-2026 11:00:00', '=Cash', 'Uscita', 1],
      ['0d0000000000000000000001', '10-05-2026 10:00:00', '', 'Mario', '', '', 'Altro', 0],
      ['0d0000000000000000000001', '10-05-2026 10:00:00', '', 'Mario', '', '', 'Altro', 0],
    ]);
  });

  it('writes a shift with the pieces counted, or without a count when it has none, and names the files after the period', () => {
    const [counted, open] = shiftsRows([{ _id: new ObjectId(), start: new Date('2026-05-10T08:00:00.000Z'), companyId: user, cashDetails: { '500': 1.4, '0.5': -3, '20': 'x' }, details: [] }, { _id: new ObjectId(), cashDetails: [] }], names);
    assert.deepEqual([counted!.slice(8, 9), counted!.slice(12)], [['Acme'], [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]);
    assert.deepEqual(open!.slice(12), Array(15).fill(''));
    assert.deepEqual([shiftsBaseName('distinte', { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-06-01T00:00:00Z') }), shiftsBaseName('movimenti', {})], ['distinte-turni-2026-05-01_2026-06-01', 'movimenti-turni-inizio_inizio']);
  });
});

describe('the service and the controller of the export of the shifts', () => {
  const principal = principalOf('SA', { groupId: new ObjectId() });
  const query = { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-06-01T00:00:00Z') };
  const shift = (n: number): Document => ({ _id: new ObjectId(), start: new Date(Date.UTC(2026, 4, 30 - n)), details: [{ type: 'entry', value: n }] });
  const repositoryOf = (all: Document[], counted = all.length): PosRecordsRepository => ({
    findOne: async () => null,
    aggregate: async () => [],
    operators: async () => new Map(),
    countRecords: async () => counted,
    names: async () => ({ companies: new Map(), places: new Map() }),
    find: async (_principal, _access, spec, filter, _projection, limit) => {
      assert.equal(spec.collection, 'pos_shift');
      const after = JSON.stringify(filter).match(/"_id":\{"\$lt":"([0-9a-f]{24})"/)?.[1];
      const start = after === undefined ? 0 : all.findIndex((candidate) => hex(candidate['_id'] as ObjectId) === after) + 1;
      return all.slice(start, start + limit);
    },
  });
  const read = async (sheet: ExportSheet) => {
    const batches: number[] = [];
    for await (const batch of sheet.batches()) {
      batches.push(batch.length);
    }
    return batches;
  };

  it('reads the shifts a batch at a time for each table, refuses what is over the limit and never writes more than it', async () => {
    const shifts = [1, 2, 3].map(shift);
    const exported = await createPosRecordsService({ repository: repositoryOf(shifts), indexes: { ensure: async () => undefined } as never, limits: { batchClosures: 2 } }).exportShifts(principal, {} as never, query);
    assert.equal(exported.total, 3);
    assert.deepEqual([await read(exported.shifts), await read(exported.movements), exported.shifts.name, exported.movements.name], [[2, 1], [2, 1], 'Distinte', 'Movimenti']);
    await assert.rejects(createPosRecordsService({ repository: repositoryOf(shifts), indexes: { ensure: async () => undefined } as never, limits: { maxExportClosures: 2 } }).exportShifts(principal, {} as never, query), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    const grown = await createPosRecordsService({ repository: repositoryOf(shifts, 2), indexes: { ensure: async () => undefined } as never, limits: { maxExportClosures: 2, batchClosures: 2 } }).exportShifts(principal, {} as never, query);
    assert.deepEqual(await read(grown.shifts), [2]);
  });

  it('sends the tables in the format asked for, with one export at a time for a user whatever the file', async () => {
    const locals = { auth: principalOf('PSA'), groupAccess: {}, input: { query, params: {} } };
    const table = (name: string): ExportSheet => ({ name, columns: [{ header: 'A' }, { header: 'B' }], batches: async function* () { yield [['x', 1.5]]; } });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow: ExportSheet = { name: 'Distinte', columns: [{ header: 'A' }], batches: async function* () { await gate; yield [['y']]; } };
    const service = { exportShifts: async () => ({ total: 1, shifts: table('Distinte'), movements: table('Movimenti') }), exportClosures: async () => ({ total: 1, sheet: slow }) } as unknown as PosRecordsService;
    const controller = createPosRecordsController(service, () => Date.UTC(2026, 4, 1));
    const call = (handler: ReturnType<typeof createPosRecordsController>['shiftsCsv']) => {
      const out = exportSink(locals);
      return { out, done: (handler({} as never, out.res, () => undefined) as Promise<void>) };
    };
    const csvOfShifts = call(controller.shiftsCsv);
    await csvOfShifts.done;
    assert.deepEqual([csvOfShifts.out.headers['Content-Disposition'], csvOfShifts.out.bytes().toString('utf8')], ['attachment; filename="distinte-turni-2026-05-01_2026-06-01.csv"', '﻿A;B\r\nx;1,5\r\n']);
    const movements = call(controller.shiftMovementsCsv);
    await movements.done;
    assert.equal(movements.out.headers['Content-Disposition'], 'attachment; filename="movimenti-turni-2026-05-01_2026-06-01.csv"');
    const both = call(controller.shiftsXlsx);
    await both.done;
    assert.deepEqual(Object.keys(sheetsOf(both.out.bytes(), ['Distinte', 'Movimenti'])), ['Distinte', 'Movimenti']);
    // A closures file in progress keeps the shifts files of the same user waiting out.
    const running = call(controller.closuresXlsx);
    await assert.rejects(call(controller.shiftsXlsx).done, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await running.done;
  });
});
