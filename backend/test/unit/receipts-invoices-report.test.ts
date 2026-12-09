import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import { parseClosure } from '../../src/modules/receipts-invoices/receipts-invoices.closures.ts';
import { MAX_ANOMALIES, computeReport } from '../../src/modules/receipts-invoices/receipts-invoices.compute.ts';
import type { PlaceInfo, Report } from '../../src/modules/receipts-invoices/receipts-invoices.compute.ts';
import { parseDocument } from '../../src/modules/receipts-invoices/receipts-invoices.documents.ts';
import { addSaleReceipt, addSaleRefunds } from '../../src/modules/receipts-invoices/receipts-invoices.sales.ts';
import type { ZStore } from '../../src/modules/receipts-invoices/receipts-invoices.sales.ts';
import type { XlsxSheet } from '../../src/shared/xlsx/writer.ts';
import { EMPTY_SHEET, NO_PLACE_SHEET, reportSheets, sheetName, vatLabel } from '../../src/modules/receipts-invoices/receipts-invoices.xlsx.ts';
import { createReceiptsInvoicesService, DEFAULT_LIMITS } from '../../src/modules/receipts-invoices/receipts-invoices.service.ts';
import type { ReceiptsInvoicesRepository } from '../../src/modules/receipts-invoices/receipts-invoices.repository.ts';
import { principalOf } from '../helpers/principal.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';

const oid = (n: number): ObjectId => ObjectId.createFromHexString(n.toString(16).padStart(24, '0'));
const hex = (n: number): string => oid(n).toHexString();
const tax = (value: number | null, taxable: number, taxAmount: number, natura = '') => ({ value, taxable, tax: taxAmount, natura });
const closure = (over: Record<string, unknown> = {}) => parseClosure({ _id: oid(1), placeId: oid(2), companyId: oid(3), date: new Date('2026-11-10T20:00:00Z'), settings: { serialNumber: 'S1' }, amount: 122, receiptsNumber: 3, canceledReceiptsNumber: 1, canceledReceiptsTotal: 0, refoundedReceiptsTotal: 0, taxDetails: [tax(22, 100, 22)], ...over })!;
const doc = (over: Record<string, unknown> = {}) => parseDocument({ _id: oid(50), type: 'invoice', tipo: 'TD01', number: 1, ps: 'A', date: new Date('2026-11-10T10:00:00Z'), placeId: oid(2), total: 122, taxable: 100, tax: 22, ...over })!;
const places = new Map<string, PlaceInfo>([[hex(2), { id: hex(2), name: 'Bar', timeZone: 'Europe/Rome' }], [hex(4), { id: hex(4), name: null, timeZone: 'Europe/Rome' }]]);

describe('computeReport', () => {
  it('sums a month by place and day, with both blocks and the combined total', () => {
    const report = computeReport({
      month: '2026-11',
      places,
      closures: [
        closure({ canceledReceiptsTotal: 12.2, canceledTaxDetails: [tax(22, 10, 2.2)] }),
        closure({ _id: oid(2), date: new Date('2026-11-10T21:30:00Z'), settings: { serialNumber: 'S2' }, amount: 61, taxDetails: [tax(22, 50, 11)], refoundedReceiptsTotal: 6.1, refoundedTaxDetails: [tax(22, 5, 1.1)] }),
        closure({ _id: oid(3), date: new Date('2026-11-30T23:30:00Z'), amount: 110, taxDetails: [tax(10, 100, 10)] }),
        closure({ _id: oid(4), date: new Date('2026-12-31T23:30:00Z') }),
        closure({ _id: oid(5), date: new Date('2026-11-11T20:00:00Z'), amount: 0, taxDetails: [] }),
        closure({ _id: oid(6), placeId: oid(4), date: new Date('2026-11-12T20:00:00Z'), amount: 80, taxDetails: [] }),
        closure({ _id: oid(7), date: new Date('2026-11-13T20:00:00Z'), amount: 5, taxDetails: [tax(22, 100, 50)] }),
        closure({ _id: oid(8), date: new Date('2026-11-14T20:00:00Z'), amount: 'x' }),
      ],
      zStore: new Map(),
      gathered: [{ placeId: hex(2), day: '2026-11-10', cents: 1000 }, { placeId: hex(2), day: '2026-10-31', cents: 5 }, { placeId: null, day: '2026-11-02', cents: 70 }],
      documents: [doc(), doc({ _id: oid(51), number: 2, tipo: 'TD24', receipts: true, total: 10, taxable: 10, tax: 0 }), doc({ _id: oid(52), type: 'credit-note', number: 1, total: 20, taxable: 20, tax: 0 }), doc({ _id: oid(53), placeId: null, total: 30, taxable: 30, tax: 0 }), doc({ _id: oid(54), date: new Date('2027-02-01T00:00:00Z') }), doc({ _id: oid(55), placeId: oid(9) })],
    });
    assert.equal(report.places.length, 4);
    assert.equal(report.places.at(-1)!.placeId, null);
    const bar = report.places.find((place) => place.placeId === hex(2))!;
    assert.equal(bar.name, 'Bar');
    const tenth = bar.days.find((day) => day.date === '2026-11-10')!;
    assert.equal(tenth.rt.grossCents, 12200 + 6100);
    assert.equal(tenth.rt.canceledCents, 1220);
    assert.equal(tenth.rt.refundedCents, 610);
    assert.equal(tenth.rt.netCents, 18300 - 1220 - 610);
    assert.equal(tenth.rt.closures, 2);
    assert.equal(tenth.rt.receipts, 6);
    assert.equal(tenth.rt.invoicedReceiptsCents, 1000);
    assert.equal(tenth.invoices.totalCents, 12200 + 1000);
    assert.equal(tenth.invoices.creditNotes.totalCents, 2000);
    assert.equal(tenth.invoices.byType['TD24-receipts'].count, 1);
    assert.equal(tenth.combinedCents, tenth.rt.netCents + 13200 - 2000 - 1000);
    assert.equal(tenth.rt.unallocatedCents, 0);
    assert.equal(bar.days.some((day) => day.date === '2026-12-01' || day.date === '2026-11-30'), false, 'a closure at 00:30 Rome of 1 December is not of November');
    assert.equal(bar.numbering.length, 2);
    const none = report.places.find((place) => place.placeId === null)!;
    assert.equal(none.name, null);
    assert.equal(none.timeZone, 'Europe/Rome');
    assert.equal(report.totals.combinedCents, report.places.reduce((sum, place) => sum + place.totals.combinedCents, 0));
    assert.deepEqual(report.anomalies.map((a) => a.kind).sort(), ['amountFromDetails', 'noReceipts', 'unreliable']);
    assert.equal(report.anomalyCount, 3);
    assert.equal(report.anomalies.find((a) => a.kind === 'unreliable')!.excluded, true);
    assert.equal(report.anomalies.find((a) => a.kind === 'noReceipts')!.countedCents, 8000);
  });
  it('rebuilds an amount-only closure from its receipts', () => {
    const zStore: ZStore = new Map();
    const period = { from: new Date('2026-10-01T00:00:00Z'), to: new Date('2026-12-01T00:00:00Z') };
    const sale = (num: number, a: number, over: Record<string, unknown> = {}) => ({ p: hex(2), s: 'S1', d: new Date('2026-11-10T10:00:00Z'), num, r: 7, a, lines: [{ q: 1, t: a / 2, v: 22 }, { q: 1, t: a / 2, v: 10 }], refunds: [], ...over }) as never;
    addSaleReceipt(zStore, sale(1, 100), period.from);
    addSaleReceipt(zStore, sale(2, 50), period.from);
    addSaleRefunds(zStore, sale(2, 50, { refunds: [{ num: 3, r: 7, d: new Date('2026-11-10T11:00:00Z'), a: 10, lines: [{ q: 1, t: 10, v: 10 }] }, { num: 4, r: 7, d: new Date('2026-11-10T11:00:00Z'), a: 20, c: true, lines: [{ q: 1, t: 20, v: 22 }] }] }), period);
    const report = computeReport({ month: '2026-11', places, closures: [closure({ amount: 150, taxDetails: [] })], zStore, gathered: [], documents: [] });
    const day = report.places[0]!.days[0]!;
    assert.equal(day.rt.rebuilt, true);
    assert.equal(day.rt.grossCents, 15000);
    assert.equal(day.rt.canceledCents, 2000);
    assert.equal(day.rt.refundedCents, 1000);
    assert.equal(day.rt.netCents, 12000);
    assert.equal(day.rt.receipts, 2);
    assert.equal(day.rt.canceledReceipts, 1);
    assert.equal(Math.abs(day.rt.unallocatedCents), 0);
    assert.equal(report.anomalyCount, 0);
  });
  it('caps the list of anomalies but counts them all and handles an empty month', () => {
    const closures = Array.from({ length: MAX_ANOMALIES + 5 }, (_, n) => closure({ _id: oid(100 + n), settings: { serialNumber: `D${String(n)}` }, amount: 0 === n ? 1 : 5, taxDetails: [tax(22, 100, 50)] }));
    const report = computeReport({ month: '2026-11', places, closures, zStore: new Map(), gathered: [], documents: [] });
    assert.equal(report.anomalies.length, MAX_ANOMALIES);
    assert.equal(report.anomalyCount, MAX_ANOMALIES + 5);
    assert.equal(report.places.length, 0);
    assert.equal(report.totals.combinedCents, 0);
    assert.equal(computeReport({ month: '2026-11', places, closures: [closure({ _id: oid(1) }), closure({ _id: oid(2), date: new Date('2026-11-10T20:00:00Z'), settings: { serialNumber: 'S3' } })], zStore: new Map(), gathered: [], documents: [] }).anomalyCount, 0);
  });
  it('orders places by name, then id, the one without a place last', () => {
    const named = new Map<string, PlaceInfo>([[hex(2), { id: hex(2), name: 'Zeta', timeZone: 'Nope/Zone' }], [hex(4), { id: hex(4), name: 'Alfa', timeZone: 'Europe/Rome' }]]);
    const report = computeReport({ month: '2026-11', places: named, closures: [closure(), closure({ _id: oid(2), placeId: oid(4) }), closure({ _id: oid(3), placeId: oid(5) }), closure({ _id: oid(4), placeId: oid(6) })], zStore: new Map(), gathered: [], documents: [doc({ placeId: null })] });
    assert.deepEqual(report.places.map((place) => place.name), ['Alfa', 'Zeta', null, null, null]);
    assert.equal(report.places[4]!.placeId, null);
    assert.ok(report.places[2]!.placeId! < report.places[3]!.placeId!);
    assert.equal(report.places[1]!.timeZone, 'Europe/Rome');
  });
});

/** The rows of a sheet as an array (the writer takes any iterable). */
const rowsOf = (sheet: XlsxSheet): (readonly (string | number)[])[] => [...(sheet.rows as Iterable<readonly (string | number)[]>)];

const report = (): Report =>
  computeReport({
    month: '2026-11',
    places,
    closures: [closure({ taxDetails: [tax(22, 100, 22), tax(10, 10, 1), tax(null, 5, 0), tax(0, 7, 0, 'N6')], amount: 122 + 11 + 5 + 7 }), closure({ _id: oid(2), placeId: oid(4), amount: 61, taxDetails: [tax(22, 50, 11)] })],
    zStore: new Map(),
    gathered: [],
    documents: [doc(), doc({ _id: oid(51), type: 'credit-note', tipo: 'TD04', placeId: null, total: 5, taxable: 5, tax: 0 }), doc({ _id: oid(52), type: 'credit-note', ps: null, placeId: oid(2), total: 1, taxable: 1, tax: 0 })],
  });

describe('workbook', () => {
  it('labels, names and lays out the sheets', () => {
    assert.equal(vatLabel({ rate: 22, nature: null }), '22%');
    assert.equal(vatLabel({ rate: null, nature: 'N6' }), 'N6');
    assert.equal(vatLabel({ rate: null, nature: null }), 'senza aliquota');
    const used = new Set<string>();
    assert.equal(sheetName('Bar: [Centro]/?', used), 'Bar Centro');
    assert.equal(sheetName('bar centro', used), 'bar centro (2)');
    assert.equal(sheetName("'''", used), 'Punto vendita');
    assert.equal(sheetName('', used), 'Punto vendita (2)');
    assert.equal(sheetName('x'.repeat(40), used).length, 31);
    assert.equal(sheetName('x'.repeat(40), used).length, 31);
    // A name stored by a user never makes the workbook fail: an apostrophe or a space left at the end by the cut, half an emoji, lone surrogates and control characters.
    assert.equal(sheetName(`${'a'.repeat(30)}'s Bar`, used), 'a'.repeat(30));
    assert.equal(sheetName(`${'b'.repeat(26)} ' ' x`, used), 'b'.repeat(26));
    assert.equal(sheetName(`${'c'.repeat(30)}\u{1F600}`, used), 'c'.repeat(30));
    assert.equal(sheetName(`${'c'.repeat(30)}\u{1F600}`, used), `${'c'.repeat(27)} (2)`);
    assert.equal(sheetName("'\uD800 Bar\u007F'\uDC00", used), 'Bar');
    assert.equal(sheetName(`${'d'.repeat(29)}'\u{1F600}`, used), 'd'.repeat(29));
    const sheets = reportSheets(report());
    assert.equal(sheets.length, 3);
    assert.deepEqual(sheets.map((sheet) => sheet.name).slice(0, 2), ['Bar', hex(4)]);
    assert.equal(sheets[2]!.name, NO_PLACE_SHEET);
    const bar = sheets[0]!;
    assert.ok(bar.columns.includes('Imponibile N6') && bar.columns.includes('Imposta 22%') && bar.columns.includes('Totale combinato'));
    assert.ok(rowsOf(bar).every((row) => row.length === 0 || row.length === bar.columns.length || row.length === 5));
    assert.ok(rowsOf(bar).some((row) => row[0] === 'Numerazione'));
    assert.ok(rowsOf(bar).some((row) => row[0] === 'Fatture' && row[1] === 'A' && row[4] === 1));
    const total = rowsOf(bar).find((row) => row[0] === 'Totale')!;
    assert.equal(total[1], 145);
    assert.equal(total.at(-1), (14500 + 12200 - 100) / 100);
    assert.ok(rowsOf(sheets[2]!).some((row) => row[0] === 'Note di credito'));
    assert.ok(rowsOf(bar).some((row) => row[0] === 'Note di credito' && row[1] === ''));
    const zStore: ZStore = new Map();
    addSaleReceipt(zStore, { p: hex(2), s: 'S1', d: new Date('2026-11-10T10:00:00Z'), num: 1, r: 7, a: 10, lines: [{ q: 1, t: 10, v: 22 }] } as never, new Date('2026-10-01'));
    const rebuilt = reportSheets(computeReport({ month: '2026-11', places, closures: [closure({ amount: 10, taxDetails: [] })], zStore, gathered: [], documents: [] }));
    assert.ok(rowsOf(rebuilt[0]!).some((row) => row.includes('sì')));
    const empty = reportSheets(computeReport({ month: '2026-11', places, closures: [], zStore: new Map(), gathered: [], documents: [] }));
    assert.deepEqual(empty.map((sheet) => sheet.name), [EMPTY_SHEET]);
    assert.equal(rowsOf(empty[0]!).length, 1);
  });
});

const raw = (over: Record<string, unknown> = {}): Document => ({ _id: oid(1), placeId: oid(2), companyId: oid(3), date: new Date('2026-11-10T20:00:00Z'), amount: 122, taxDetails: [tax(22, 100, 22)], ...over });
const fake = (over: Partial<ReceiptsInvoicesRepository> = {}): { repository: ReceiptsInvoicesRepository; calls: string[] } => {
  const calls: string[] = [];
  const repository: ReceiptsInvoicesRepository = {
    closures: async () => (calls.push('closures'), [raw(), { _id: oid(99) }]),
    documents: async () => (calls.push('documents'), [{ _id: oid(50), type: 'invoice', date: new Date('2026-11-10T10:00:00Z'), total: 1 }, { _id: oid(51), date: 'x' }]),
    places: async (_p, _a, ids) => (calls.push(`places:${String(ids.length)}`), new Map([[hex(2), { name: 'Bar', timezone: 'Europe/Rome' }]])),
    sales: async function* () {
      calls.push('sales');
    },
    receiptReferences: async () => (calls.push('refs'), [{ placeId: oid(2), lines: [{ q: 1, t: 2, refs: [{ TipoDato: 'SCONTRINO', RiferimentoData: '2026-11-10' }] }] }]),
    ...over,
  };
  return { repository, calls };
};
const principal = principalOf('SA');
const access = { groupId: fixtureId('group', 1), tenantName: 'x' } as never;
const query = { month: '2026-11' };

describe('service', () => {
  it('reads, calculates and builds the workbook', async () => {
    const { repository, calls } = fake();
    const service = createReceiptsInvoicesService({ repository });
    const result = await service.report(principal, access, query as never);
    assert.equal(result.places[0]!.name, 'Bar');
    assert.equal(result.places[0]!.days[0]!.rt.invoicedReceiptsCents, 200);
    assert.ok(!calls.includes('sales'));
    const file = await service.workbook(principal, access, query as never);
    assert.equal(file.fileName, 'receipts-invoices_2026-11.xlsx');
    const chunks: Buffer[] = [];
    for await (const chunk of file.chunks) {
      chunks.push(chunk);
    }
    assert.equal(Buffer.concat(chunks).subarray(0, 2).toString(), 'PK');
    assert.ok(DEFAULT_LIMITS.closures > 0);
  });
  it('narrows by company and place and does not look places up when there is no data', async () => {
    const seen: unknown[] = [];
    const { repository, calls } = fake({ closures: async () => [], documents: async (_p, _a, filter) => (seen.push(filter), []), receiptReferences: async () => [] });
    const result = await createReceiptsInvoicesService({ repository }).report(principal, access, { month: '2026-11', companyId: oid(3), placeId: oid(2) } as never);
    assert.equal(result.places.length, 0);
    assert.ok(!calls.some((call) => call.startsWith('places')));
    assert.equal(JSON.stringify(seen).includes('companyId'), true);
  });
  it('reads the sales only of the printers that carry the amount alone', async () => {
    const asked: unknown[] = [];
    const sale = (p: string, s: string, num: number) => ({ p, s, d: new Date('2026-11-10T10:00:00Z'), num, r: 3, a: 122, lines: [{ q: 1, t: 122, v: 22 }], refunds: [] });
    const { repository } = fake({
      closures: async () => [raw({ amount: 122, taxDetails: [], settings: { serialNumber: 'S1' } }), raw({ _id: oid(2), placeId: oid(4), amount: 5, taxDetails: [], settings: {} })],
      sales: async function* (_p, _a, condition) {
        asked.push(condition);
        yield sale(hex(2), 'S1', 1);
        yield sale(hex(2), 'OTHER', 2);
      },
    });
    const result = await createReceiptsInvoicesService({ repository }).report(principal, access, query as never);
    assert.equal(asked.length, 1);
    assert.equal(result.places.find((place) => place.placeId === hex(2))!.days[0]!.rt.rebuilt, true);
    assert.match(JSON.stringify(asked[0]), /serialNumber/);
    assert.match(JSON.stringify(asked[0]), /"S1",null,""/);
  });
  it('refuses a read that holds more than its limit with 413', async () => {
    const full = <T>(count: number, row: T): T[] => Array.from({ length: count }, () => row);
    const cases: [string, Partial<ReceiptsInvoicesRepository>, Record<string, number>][] = [
      ['closures', { closures: async () => full(3, raw()) }, { closures: 2 }],
      ['invoices', { documents: async () => full(3, raw()) }, { documents: 2 }],
      ['invoices', { receiptReferences: async () => full(3, raw()) }, { documents: 2 }],
      [
        'sales',
        {
          closures: async () => [raw({ taxDetails: [], settings: { serialNumber: 'S1' } })],
          sales: async function* () {
            for (let n = 0; n < 5; n += 1) {
              yield { p: hex(2), s: 'S1', d: new Date('2026-11-10T10:00:00Z'), num: n, r: 1, a: 1 } as never;
            }
          },
        },
        { sales: 2 },
      ],
    ];
    for (const [what, over, limits] of cases) {
      await assert.rejects(createReceiptsInvoicesService({ repository: fake(over).repository, limits }).report(principal, access, query as never), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE' && error.message.includes(what), what);
    }
  });
});
