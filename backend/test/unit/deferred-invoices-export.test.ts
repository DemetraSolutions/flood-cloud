import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Response } from 'express';
import { AppError } from '../../src/shared/http/errors.ts';
import { candidatesFileName, createDeferredInvoicesController } from '../../src/modules/deferred-invoices/deferred-invoices.controller.ts';
import { CANDIDATES_EXPORT_COLUMNS, candidateExportRow } from '../../src/modules/deferred-invoices/deferred-invoices.export.ts';
import type { CandidateRow, DeferredInvoicesRepository } from '../../src/modules/deferred-invoices/deferred-invoices.repository.ts';
import type { CandidatesExportQuery } from '../../src/modules/deferred-invoices/deferred-invoices.schemas.ts';
import { createDeferredInvoicesService } from '../../src/modules/deferred-invoices/deferred-invoices.service.ts';
import type { CandidatesExport, DeferredInvoicesService } from '../../src/modules/deferred-invoices/deferred-invoices.service.ts';
import { sheetsOf, sinkResponse } from '../helpers/export-file.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

/** The export of the candidates of the deferred invoices without a database: the rows, the two shapes of the file, the limits and the gate of the controller. */
const access = {} as never;
const query = { source: 'receipts', from: new Date('2026-11-01T00:00:00.000Z'), to: new Date('2026-12-01T00:00:00.000Z') } as CandidatesExportQuery;
const hex = (n: number): string => n.toString(16).padStart(24, '0');
const companyA = hex(1);
const placeA = hex(11);
const placeB = hex(12);

const row = (n: number, overrides: Partial<CandidateRow> = {}): CandidateRow => ({
  company: companyA,
  customer: hex(100 + n),
  count: n,
  total: n * 10.005,
  unpaid: n,
  placeIds: [placeB, placeA],
  firstDate: new Date('2026-10-31T23:30:00.000Z'),
  lastDate: new Date('2026-11-27T10:00:00.000Z'),
  ids: [new ObjectId()],
  customerCopy: { companyName: `Cliente ${String(n)}`, name: null, surname: null, type: 2 },
  ...overrides,
});

/** A repository that streams `groups` (at most the limit, in batches), gives `withoutCustomer` with any page, and counts `counted` (the whole list by default); it records every read. */
function repositoryOf(groups: CandidateRow[], withoutCustomer: CandidateRow[] = [], counted = groups.length): DeferredInvoicesRepository & { readonly limits: number[]; readonly streams: number[][] } {
  const limits: number[] = [];
  const streams: number[][] = [];
  return {
    limits,
    streams,
    candidates: async (_principal, _access, _source, _filter, _after, limit) => {
      limits.push(limit);
      return { groups: groups.slice(0, limit), withoutCustomer };
    },
    streamGroups: async function* (_principal, _access, _source, _filter, limit, batchSize) {
      streams.push([limit, batchSize]);
      const kept = groups.slice(0, limit);
      for (let start = 0; start < kept.length; start += batchSize) {
        yield kept.slice(start, start + batchSize);
      }
    },
    countGroups: async () => counted,
    heads: async () => [],
    selection: async () => [],
    paymentTerms: async () => null,
  };
}

const serviceOf = (repository: DeferredInvoicesRepository, limits?: { maxExportGroups?: number; batchGroups?: number }): DeferredInvoicesService =>
  createDeferredInvoicesService({
    repository,
    sales: {
      names: async (_principal, _access, ids) => ({
        companies: new Map(ids.companies.map((id) => [id.toHexString(), 'Bar Esempio'])),
        places: new Map(ids.places.flatMap((id) => (id.toHexString() === placeA ? [[placeA, 'Zeta']] : id.toHexString() === placeB ? [[placeB, 'Alfa']] : [])) as [string, string][]),
        categories: new Map(),
      }),
    },
    documents: { create: async () => assert.fail('nothing is made') },
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    now: () => 0,
    ...(limits === undefined ? {} : { limits }),
  });

async function read(exported: CandidatesExport, index = 0): Promise<unknown[][]> {
  const rows: unknown[][] = [];
  for await (const batch of exported.sheets[index]!.batches()) {
    rows.push(...batch.map((cells) => [...cells]));
  }
  return rows;
}

describe('the row of the export of the candidates', () => {
  it('has the eight columns, the dates of the Italian day, the places by name and money with two decimals', () => {
    assert.deepEqual(CANDIDATES_EXPORT_COLUMNS.map((column) => column.header), ['Cliente', 'Azienda', 'Numero documenti', 'Totale', 'Non riscosso', 'Primo documento', 'Ultimo documento', 'Punti vendita']);
    const names = { companies: new Map([[companyA, 'Bar Esempio']]), places: new Map([[placeA, 'Zeta'], [placeB, 'alfa']]) };
    assert.deepEqual(candidateExportRow(row(3), 'receipts', 'Acme', names), ['Acme', 'Bar Esempio', 3, 30.02, 3, '01-11-2026', '27-11-2026', 'alfa, Zeta']);
  });

  it('leaves empty the name that is missing and the amount to collect of a delivery note, and ignores a place with no name', () => {
    const names = { companies: new Map<string, string>(), places: new Map<string, string>() };
    assert.deepEqual(candidateExportRow(row(1), 'deliveries', null, names), ['', '', 1, 10.01, '', '01-11-2026', '27-11-2026', '']);
  });
});

describe('the query of the export', () => {
  it('names the file after the source and the period', () => {
    assert.equal(candidatesFileName(query), 'fatture-differite-receipts_2026-11-01_2026-12-01');
  });
});

describe('the service of the export of the candidates', () => {
  it('reads the customers a batch at a time and ends the CSV table with the sales without a customer', async () => {
    const repository = repositoryOf([1, 2, 3, 4, 5].map((n) => row(n)), [row(9, { customer: null })]);
    const exported = await serviceOf(repository, { batchGroups: 2 }).exportCandidates(principalOf('SA'), access, query, 'csv');
    assert.equal(exported.total, 5);
    assert.equal(exported.sheets.length, 1);
    const rows = await read(exported);
    assert.deepEqual(rows.map((cells) => cells[0]), ['Cliente 1', 'Cliente 2', 'Cliente 3', 'Cliente 4', 'Cliente 5', 'Senza cliente']);
    assert.deepEqual(rows.at(-1), ['Senza cliente', 'Bar Esempio', 9, 90.05, 9, '01-11-2026', '27-11-2026', 'Alfa, Zeta']);
    // One streamed read of the customers (the limit of the export, batches of 2), and one page for the sales without a customer.
    assert.deepEqual(repository.streams, [[20_000, 2]]);
    assert.deepEqual(repository.limits, [1]);
  });

  it('gives the XLSX two tables with the same columns: the customers, and the sales without a customer', async () => {
    const exported = await serviceOf(repositoryOf([row(1)], [row(9, { customer: null })])).exportCandidates(principalOf('SA'), access, query, 'xlsx');
    assert.deepEqual(exported.sheets.map((sheet) => sheet.name), ['Clienti', 'Senza cliente']);
    assert.equal(exported.sheets[0]!.columns, exported.sheets[1]!.columns);
    assert.deepEqual((await read(exported, 0)).map((cells) => cells[0]), ['Cliente 1']);
    assert.deepEqual((await read(exported, 1)).map((cells) => cells[0]), ['Senza cliente']);
  });

  it('writes no row for the sales without a customer when there are none, and nothing at all for an empty period', async () => {
    assert.deepEqual((await read(await serviceOf(repositoryOf([row(1)])).exportCandidates(principalOf('SA'), access, query, 'csv'))).map((cells) => cells[0]), ['Cliente 1']);
    const empty = await serviceOf(repositoryOf([])).exportCandidates(principalOf('SA'), access, query, 'xlsx');
    assert.deepEqual([await read(empty, 0), await read(empty, 1)], [[], []]);
  });

  it('refuses an export over its limit and never writes more than the limit, whatever was added since the count', async () => {
    const groups = [1, 2, 3, 4, 5].map((n) => row(n));
    await assert.rejects(serviceOf(repositoryOf(groups), { maxExportGroups: 4 }).exportCandidates(principalOf('SA'), access, query, 'csv'), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    const grown = await serviceOf(repositoryOf(groups, [], 3), { maxExportGroups: 3, batchGroups: 2 }).exportCandidates(principalOf('SA'), access, query, 'csv');
    assert.equal((await read(grown)).length, 3);
    const exactly = await serviceOf(repositoryOf(groups.slice(0, 3), [], 3), { maxExportGroups: 3, batchGroups: 3 }).exportCandidates(principalOf('SA'), access, query, 'csv');
    assert.equal((await read(exactly)).length, 3);
  });
});

describe('the controller of the export of the candidates', () => {
  const locals = { auth: principalOf('PSA'), groupAccess: {}, input: { query: {}, params: {} } };
  const sink = () => sinkResponse({ ...locals, input: { ...locals.input, query } });
  const serviceWith = (exportCandidates: DeferredInvoicesService['exportCandidates']): DeferredInvoicesService => ({ exportCandidates, candidates: async () => assert.fail('no'), create: async () => assert.fail('no'), createFromSales: async () => assert.fail('no') });
  const run = (handler: ReturnType<typeof createDeferredInvoicesController>['candidatesCsv'], res: Response) => handler({} as never, res, () => undefined) as Promise<void>;
  const done = async (res: ReturnType<typeof sinkResponse>): Promise<void> => {
    res.res.end();
  };

  it('writes the two formats from the same table, with the headers of a download', async () => {
    const service = serviceOf(repositoryOf([row(1)], [row(9, { customer: null })]));
    const controller = createDeferredInvoicesController(service);
    const csv = sink();
    await run(controller.candidatesCsv, csv.res);
    await done(csv);
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csv.bytes());
    assert.equal(csv.headers['Content-Disposition'], 'attachment; filename="fatture-differite-receipts_2026-11-01_2026-12-01.csv"');
    assert.equal(text, '﻿Cliente;Azienda;Numero documenti;Totale;Non riscosso;Primo documento;Ultimo documento;Punti vendita\r\nCliente 1;Bar Esempio;1;10,01;1,00;01-11-2026;27-11-2026;Alfa, Zeta\r\nSenza cliente;Bar Esempio;9;90,05;9,00;01-11-2026;27-11-2026;Alfa, Zeta\r\n');
    const xlsx = sink();
    await run(controller.candidatesXlsx, xlsx.res);
    await done(xlsx);
    assert.equal(xlsx.headers['Content-Disposition'], 'attachment; filename="fatture-differite-receipts_2026-11-01_2026-12-01.xlsx"');
    const sheets = sheetsOf(xlsx.bytes(), ['Clienti', 'Senza cliente']);
    assert.deepEqual(sheets['Clienti']![1], ['Cliente 1', 'Bar Esempio', 1, 10.01, 1, '01-11-2026', '27-11-2026', 'Alfa, Zeta']);
    assert.deepEqual(sheets['Senza cliente']![0], CANDIDATES_EXPORT_COLUMNS.map((column) => column.header));
    assert.deepEqual(sheets['Senza cliente']![1]![0], 'Senza cliente');
  });

  it('allows one export at a time to a user, whatever the format, and frees the place when it ends or fails', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createDeferredInvoicesController(serviceWith(async () => ({ total: 1, sheets: [{ name: 'Clienti', columns: CANDIDATES_EXPORT_COLUMNS, batches: async function* () { await gate; yield [['x']]; } }] })));
    const first = run(slow.candidatesCsv, sink().res);
    await assert.rejects(run(slow.candidatesXlsx, sink().res), (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    await assert.rejects(run(slow.candidatesCsv, sink().res), (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    const refused = createDeferredInvoicesController(serviceWith(async () => { throw new AppError('PAYLOAD_TOO_LARGE'); }));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(run(refused.candidatesXlsx, sink().res), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    }
  });

  it('stops an export that takes longer than its limit', async () => {
    const stuck = createDeferredInvoicesController(serviceWith(async () => ({ total: 1, sheets: [{ name: 'Clienti', columns: CANDIDATES_EXPORT_COLUMNS, batches: async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); } }] })), 20);
    await assert.rejects(run(stuck.candidatesCsv, sink().res), (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });
});

void fixtureId;
