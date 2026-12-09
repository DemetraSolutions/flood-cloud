import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Response } from 'express';
import { AppError } from '../../src/shared/http/errors.ts';
import { principalOf } from '../helpers/principal.ts';
import { closuresCsvFileName, createPosRecordsController } from '../../src/modules/pos-records/pos-records.controller.ts';
import { CLOSURES_CSV_COLUMNS, closuresCsvHeader, closuresCsvLines, closuresReferencedIds } from '../../src/modules/pos-records/pos-records.csv.ts';
import { createPosRecordsService } from '../../src/modules/pos-records/pos-records.service.ts';
import type { ClosuresExport, PosRecordsService } from '../../src/modules/pos-records/pos-records.service.ts';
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
  const serviceOf = (exportClosures: () => Promise<ClosuresExport>): PosRecordsService => ({ exportClosures, closures: {} as never, shifts: {} as never, workshifts: {} as never });
  const run = (handler: ReturnType<typeof createPosRecordsController>['closuresCsv'], res: Response) => handler({} as never, res, () => undefined) as Promise<void>;

  it('names the file after the day, stops quietly when the client goes away and lets any other failure through', async () => {
    assert.equal(closuresCsvFileName(new Date(Date.UTC(2026, 10, 17, 23, 0, 0))), 'closures_2026-11-17.csv');
    const leaving = createPosRecordsController(serviceOf(async () => ({ total: 2, batches: async function* () { yield 'a\r\n'; yield 'b\r\n'; } })), () => Date.UTC(2026, 10, 17));
    await run(leaving.closuresCsv, leavingResponse());
    const failing = createPosRecordsController(serviceOf(async () => ({ total: 1, batches: async function* () { throw new Error('database down'); } })), () => 0);
    await assert.rejects(run(failing.closuresCsv, sinkResponse()), /database down/);
  });

  it('allows one export at a time to a user and frees the place when it ends or fails', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createPosRecordsController(serviceOf(async () => ({ total: 1, batches: async function* () { await gate; yield 'x\r\n'; } })));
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
    const stuck = createPosRecordsController(serviceOf(async () => ({ total: 1, batches: async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); } })), () => 0, 20);
    await assert.rejects(run(stuck.closuresCsv, sinkResponse()), (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });
});

describe('the service of the closures: the export', () => {
  const principal = principalOf('SA', { groupId: new ObjectId() });
  const access = {} as never;
  const indexes = { ensure: async () => undefined };
  const closure = (n: number): Document => ({ _id: new ObjectId(), date: new Date(Date.UTC(2026, 4, 30 - n)), amount: n });
  const repositoryOf = (all: Document[], counted = all.length): PosRecordsRepository => ({
    find: async () => [],
    findOne: async () => null,
    operators: async () => new Map(),
    countClosures: async () => counted,
    names: async () => ({ companies: new Map(), places: new Map() }),
    exportClosures: async (_principal, _access, filter, limit) => {
      // A batch is the closures after the cursor of the filter: the test repository finds it by the id the filter names.
      const after = JSON.stringify(filter).match(/"_id":\{"\$lt":"([0-9a-f]{24})"/)?.[1];
      const start = after === undefined ? 0 : all.findIndex((candidate) => hex(candidate['_id'] as ObjectId) === after) + 1;
      return all.slice(start, start + limit);
    },
  });
  const all = (service: PosRecordsService) => service.exportClosures(principal, access, { from: new Date('2026-05-01T00:00:00Z'), to: new Date('2026-06-01T00:00:00Z') });
  const read = async (exported: ClosuresExport) => {
    const parts: string[] = [];
    for await (const part of exported.batches()) {
      parts.push(part);
    }
    return parts;
  };
  const lines = (parts: string[]) => parts.map((part) => part.split('\r\n').length - 1);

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
