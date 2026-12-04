import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AdvancedAnswer, DayBlock, ReportBlock, ReportItem } from '../../src/advanced/blocks.ts';
import { LOG_RETENTION_DAYS, MAX_PRODUCT_ROWS, OTHERS_KEY, buildAnswer } from '../../src/advanced/blocks.ts';
import { labelsOf } from '../../src/advanced/labels.ts';
import { LongWriter, buildAdvancedDocument } from '../../src/advanced/long.ts';
import { planQueries, queryId } from '../../src/advanced/plan.ts';
import type { PlanOptions } from '../../src/advanced/plan.ts';
import { parseAdvancedExport, parseAdvancedRequest } from '../../src/advanced/schema.ts';
import { ExportTooLargeError } from '../../src/export/model.ts';
import { unzip } from '../helpers/unzip.ts';
import { FileSender, sendFile } from '../../src/export/file-stream.ts';
import { ZipStreamWriter } from '../../src/export/xlsx/zip.ts';
import { ExportSlots } from '../../src/export/slots.ts';
import { roomsOf } from '../../src/semantic/scope.ts';
import { QueryMerge, createBudget, deriveGroups } from '../../src/semantic/merge.ts';
import type { QueryResponse } from '../../src/semantic/execute.ts';
import type { CompiledQuery } from '../../src/semantic/compile.ts';

const refused = (body: Record<string, unknown>, parse: (body: Record<string, unknown>) => unknown = (value) => parseAdvancedRequest(value, 'full')): unknown => {
  try {
    parse(body);
    return 'accepted';
  } catch (error) {
    return (error as { details: unknown }).details;
  }
};
const period = { from: '2026-05-04', to: '2026-05-05' };
const id1 = '1'.repeat(24);

test('the advanced request: the period, the places, the filters and the four switches, nothing else', () => {
  const parsed = parseAdvancedRequest({ ...period, places: [id1], filters: { operators: [id1], customers: [id1] }, days: true, logs: false }, 'full');
  assert.deepEqual([parsed.days, parsed.categories, parsed.products, parsed.logs], [true, false, false, false]);
  assert.deepEqual(parsed.query.filters, { categories: undefined, operators: [id1], customers: [id1], sentBy: undefined, freeProduct: undefined });
  assert.deepEqual(parseAdvancedRequest({ period: 'today' }).query.period, 'today');
  assert.deepEqual(refused({ ...period, queries: [], groupId: id1, days: 'yes', filters: { sentBy: [id1], customers: [] } }), [
    { field: 'queries', issue: 'unknown' },
    { field: 'groupId', issue: 'unknown' },
    { field: 'days', issue: 'type' },
    { field: 'filters.sentBy', issue: 'unknown' },
    { field: 'filters.customers', issue: 'size' },
  ]);
  assert.deepEqual(refused({ from: '2026-05-05', to: '2026-05-04' }), [{ field: 'to', issue: 'beforeFrom' }]);
  assert.deepEqual(refused({ ...period, logs: true, filters: { customers: [id1] } }), [{ field: 'filters.customers', issue: 'notForLogs' }]);
  assert.deepEqual(refused({ ...period, filters: 'x' }), [{ field: 'filters', issue: 'type' }]);
});

test('the export request: format, the report body as `query`, an optional report that is ignored', () => {
  const parsed = parseAdvancedExport({ format: 'pdf', query: { ...period, days: true }, report: { anything: [1] } });
  assert.deepEqual([parsed.format, parsed.request.days], ['pdf', true]);
  assert.deepEqual(refused({ format: 'doc', query: 'x', other: 1 }, parseAdvancedExport), [{ field: 'other', issue: 'unknown' }, { field: 'format', issue: 'unknown' }, { field: 'query', issue: 'type' }]);
  assert.deepEqual(refused({ format: 'csv', query: { from: 'x', days: 1 } }, parseAdvancedExport), [
    { field: 'query.days', issue: 'type' },
    { field: 'query.from', issue: 'format' },
    { field: 'query.to', issue: 'format' },
  ]);
});

test('the plan: the finest query of every item, the levels above derived from it', () => {
  const options: PlanOptions = { days: true, categories: true, products: true, logs: true, documents: true };
  const queries = planQueries(options);
  const byId = new Map(queries.map((query) => [query.id, query]));
  assert.deepEqual(byId.get('vat:f')?.dimensions, ['place', 'day', 'taxRate']);
  assert.deepEqual(byId.get('vat:p')?.derivedFrom, { query: 'vat:f', drop: ['day'], company: undefined });
  assert.deepEqual(byId.get('vat:c')?.derivedFrom, { query: 'vat:f', drop: ['place', 'day'], company: true });
  assert.deepEqual(byId.get('vat:g')?.dimensions, ['taxRate']);
  assert.deepEqual(byId.get('logs:f')?.dimensions, ['place']); // the logs have no days
  assert.equal(byId.has('logs:p'), false);
  assert.deepEqual(byId.get('products:f')?.dimensions, ['place', 'product']); // the tables of a place: no day, no company, no total
  assert.equal(byId.has('products:c'), false);
  const lean = planQueries({ days: false, categories: false, products: false, logs: false, documents: false });
  assert.equal(lean.some((query) => query.id.startsWith('logs') || query.id.startsWith('documents') || query.id.startsWith('categories') || query.id.endsWith(':p')), false);
  assert.deepEqual(lean.find((query) => query.id === 'summary:f')?.dimensions, ['place']);
  assert.equal(queryId('a', 'g'), 'a:g');
});

const places = [
  { id: id1, name: 'Uno', companyId: null },
  { id: '2'.repeat(24), name: null, companyId: 'c'.repeat(24) },
];
const options: PlanOptions = { days: false, categories: true, products: true, logs: true, documents: true };
const meta = (from = '2026-05-04'): QueryResponse['meta'] => ({ source: 'raw', timezone: 'Europe/Rome', places: [], period: { from, to: '2026-05-05' }, range: null, um: false });

test('the products of a place beyond the cap are summed in one row, in the order of the largest first', () => {
  const rows = Array.from({ length: MAX_PRODUCT_ROWS + 2 }, (_, position) => ({ place: id1, product: `p${String(position)}`, productCode: `C${String(position)}`, productName: null, lineRevenue: position, quantity: 1 }));
  const response: QueryResponse = { meta: meta(), results: { 'products:f': { rows, totals: {}, truncated: false } } };
  const answer = buildAnswer(response, places, options, Date.parse('2026-05-05T00:00:00Z'));
  const products = answer.blocks.places[0]?.products as ReportItem;
  assert.equal(products.rows.length, MAX_PRODUCT_ROWS + 1);
  assert.deepEqual(products.rows[0]?.values, { lineRevenue: MAX_PRODUCT_ROWS + 1, quantity: 1 });
  assert.deepEqual(products.rows[MAX_PRODUCT_ROWS], { key: OTHERS_KEY, label: null, values: { lineRevenue: 1, quantity: 2 } });
  assert.equal(answer.blocks.places[1]?.products?.rows.length, 0);
  assert.equal(answer.logs.retentionDays, LOG_RETENTION_DAYS);
});

/** A block with one item of each shape the writers name rows for. */
function sampleAnswer(): AdvancedAnswer {
  const item = (id: string, columns: string[], rows: Array<{ key: string | null; label?: string | null; hidden?: true; code?: string | null; name?: string | null; values: Record<string, number> }>): ReportItem => ({ id, columns, rows: rows.map((row) => ({ label: null, ...row })) });
  const block: ReportBlock = {
    items: [
      item('sales', ['revenue'], [{ key: null, values: { revenue: 1.5 } }]),
      item('channels', ['salesCount'], [{ key: 'counter', values: { salesCount: 2 } }, { key: 'odd', values: { salesCount: 1 } }, { key: null, values: { salesCount: 3 } }]),
      item('operatorsTakings', ['revenue'], [{ key: 'u', hidden: true, values: { revenue: 1 } }, { key: 'v', label: 'Anna', values: { revenue: 2 } }]),
      item('tgm', ['quantity'], [{ key: 'games', values: { quantity: 0.5 } }]),
      item('vat', ['lineTax'], [{ key: '22', values: { lineTax: 3 } }]),
      item('categories', ['quantity'], [{ key: 'c', label: null, values: { quantity: 1 } }]),
      item('products', ['quantity'], [{ key: 'p', code: 'C', name: 'N', values: { quantity: 1 } }, { key: 'q', code: 'C', name: null, values: { quantity: 1 } }, { key: 'r', code: null, name: null, values: { quantity: 1 } }, { key: OTHERS_KEY, values: { quantity: 1 } }]),
    ],
  };
  return {
    meta: { ...meta(), filters: { customers: 2 } },
    blocks: {
      grand: block,
      companies: [{ id: null, label: null, block }, { id: 'c'.repeat(24), label: 'Beta', block }],
      places: [{ id: id1, name: null, companyId: null, block }, { id: '2'.repeat(24), name: 'Due', companyId: 'c'.repeat(24), block, categories: block.items[5] as ReportItem, products: block.items[6] as ReportItem }],
      days: [{ place: '2'.repeat(24), day: '2026-05-04', block }],
    },
    logs: { included: true, retentionDays: 30, beyondRetention: true },
    omitted: ['creditNotes'],
  };
}

const queryOf = { from: '2026-05-04', to: '2026-05-05', filters: { customers: [id1] }, queries: [] as CompiledQuery[] };

/** Writes a whole file with a writer: the lines above the table, the answer, the days, the end. */
async function written(format: 'csv' | 'xlsx', lang: string, answer: AdvancedAnswer, days: Array<[string, string, readonly DayBlock[]]> = [], cap = Number.POSITIVE_INFINITY): Promise<Buffer> {
  const parts: Buffer[] = [];
  let total = 0;
  const writer = new LongWriter(format, lang, { query: queryOf }, () => 0, (chunk) => {
    total += chunk.length;
    if (total > cap) {
      throw new ExportTooLargeError();
    }
    parts.push(chunk);
  });
  try {
    await writer.start(answer.meta);
    await writer.addAnswer(answer);
    for (const [company, place, blocks] of days) {
      await writer.addDays(company, place, blocks);
    }
    await writer.finish(answer);
  } catch (error) {
    await writer.abort();
    throw error;
  }
  return Buffer.concat(parts);
}
const csvLines = (file: Buffer): string[] => file.toString('utf8').slice(1).split('\r\n');

test('the CSV and XLSX files: long format, names never raw ids, days after the places, in Italian and English', async () => {
  const answer = sampleAnswer();
  const lines = csvLines(await written('csv', 'it', answer, [['(sconosciuto)', 'Due', answer.blocks.days ?? []]]));
  assert.equal(lines[0], '"Report avanzato"');
  assert.ok(lines.includes('"Clienti";"2"') && lines.includes('"Periodo";"04/05/26–05/05/26"'));
  assert.ok(lines.includes('"Azienda";"Punto vendita";"Giorno";"Voce";"Valore";"Aliquota"'));
  const has = (text: string): boolean => lines.some((line) => line.startsWith(text));
  assert.ok(has('"Totale";"";"";"Venduto › Venduto";1,50;'));
  assert.ok(has('"Totale";"";"";"Canali › Banco › Scontrini";2;'));
  assert.ok(has('"Totale";"";"";"Canali › odd › Scontrini";1;')); // a closed list that does not know the value shows it
  assert.ok(has('"Totale";"";"";"Canali › (nessuno) › Scontrini";3;'));
  assert.ok(has('"Totale";"";"";"Operatori per incasso › (sconosciuto) › Venduto";1,00;'));
  assert.ok(has('"Totale";"";"";"Operatori per incasso › Anna › Venduto";2,00;'));
  assert.ok(has('"Totale";"";"";"Tabacchi, giochi e monopolio › Giochi › Quantità";0,5;'));
  assert.ok(has('"Totale";"";"";"Imponibile e IVA per aliquota › 22% › IVA";3,00;22'));
  assert.ok(has('"(sconosciuto)";"Totale"'));
  assert.ok(has('"Beta";"Totale"'));
  assert.ok(has('"Beta";"Due";"";"Categorie › (sconosciuto) › Quantità";1;'));
  assert.ok(has('"Beta";"Due";"";"Prodotti › C - N › Quantità"'));
  assert.ok(has('"Beta";"Due";"";"Prodotti › C › Quantità"'));
  assert.ok(has('"Beta";"Due";"";"Prodotti › (sconosciuto) › Quantità"'));
  assert.ok(has('"Beta";"Due";"";"Prodotti › Altri › Quantità"'));
  assert.ok(has('"(sconosciuto)";"(sconosciuto)";"";"Venduto › Venduto"'));
  // the rows of the days come after those of the places, the note last
  const day = lines.findIndex((line) => line.startsWith('"(sconosciuto)";"Due";"04/05/26";"Venduto › Venduto"'));
  assert.ok(day > lines.findIndex((line) => line.startsWith('"Beta";"Due";"";"Prodotti › Altri')));
  assert.equal(lines.at(-2), '"I log delle sale coprono circa gli ultimi 30 giorni. Note di credito e fatture differite non sono filtrabili per operatore o cliente e non sono incluse."');
  // XLSX: the same rows as numeric and text cells (the worksheet is a streamed entry), no note when nothing is left out
  const book = await written('xlsx', 'en', { ...answer, logs: { included: true, retentionDays: 30, beyondRetention: false }, omitted: [] }, [['Acme', 'Due', answer.blocks.days ?? []]]);
  const sheet = (unzip(book).get('xl/worksheets/sheet1.xml') as Buffer).toString();
  assert.ok(sheet.includes('Sales › Sales') && sheet.includes('Acme') && /<c r="E\d+" s="2"><v>1\.5<\/v><\/c>/.test(sheet));
  assert.ok(/<c r="F\d+" s="4"><v>22<\/v><\/c>/.test(sheet));
  assert.ok(!sheet.includes('cover about') && sheet.endsWith('</sheetData></worksheet>'));
  const noted = (unzip(await written('xlsx', 'it', answer)).get('xl/worksheets/sheet1.xml') as Buffer).toString();
  assert.ok(noted.includes('non sono filtrabili'));
});

test('a file larger than its cap stops as it is written, in both formats; a failure of the sink leaves nothing open', async () => {
  const answer = sampleAnswer();
  const days: Array<[string, string, readonly DayBlock[]]> = [['a', 'b', Array.from({ length: 300 }, () => answer.blocks.days?.[0] as DayBlock)]];
  await assert.rejects(written('csv', 'it', answer, days, 20_000), ExportTooLargeError);
  await assert.rejects(written('csv', 'it', answer, [], 10), ExportTooLargeError);
  await assert.rejects(written('xlsx', 'it', answer, days, 3000), ExportTooLargeError);
  await assert.rejects(written('xlsx', 'it', answer, [], 100), ExportTooLargeError);
});

test('a long file goes out in pieces: more than a batch of rows, given to the sink as they are added', async () => {
  const answer = sampleAnswer();
  const pieces: Buffer[] = [];
  const writer = new LongWriter('csv', 'it', { query: queryOf }, () => 0, (chunk) => void pieces.push(chunk));
  await writer.start(answer.meta);
  const before = pieces.length;
  await writer.addDays('a', 'b', Array.from({ length: 3000 }, () => answer.blocks.days?.[0] as DayBlock));
  assert.ok(pieces.length > before + 1);
  await writer.finish(answer);
  assert.ok(csvLines(Buffer.concat(pieces)).filter((line) => line.startsWith('"a";"b"')).length > 20_000);
});

test('the PDF: one section per subject, no days', () => {
  const prepared = { query: queryOf };
  const pdf = buildAdvancedDocument(prepared, { ...sampleAnswer(), meta: meta(), logs: { included: false, retentionDays: 30, beyondRetention: false }, omitted: [] }, 'en', () => 0);
  assert.deepEqual(pdf.sections.map((one) => one.title), ['Total', '(unknown)', 'Beta', '(unknown)', 'Due']);
  assert.equal(pdf.sections.some((one) => one.note !== null), false);
  assert.deepEqual(pdf.sections[0]?.columns.map((column) => column.label), ['Item', 'Value', 'Rate']);
  assert.ok(pdf.sections[0]?.rows.some((cells) => cells[0]?.text === 'Channels › Counter › Receipts'));
  assert.equal(buildAdvancedDocument(prepared, { ...sampleAnswer(), omitted: ['x'], logs: { included: false, retentionDays: 30, beyondRetention: false } }, 'it', () => 0).sections[0]?.note, labelsOf('it').omittedNotice);
});

test('the groups of a merge can be added to another merge with a changed key', async () => {
  const query: CompiledQuery = { id: 'q', measures: ['revenue', 'customersCount'], dimensions: ['place', 'day'], limit: 10, sort: undefined };
  const budget = createBudget();
  const source = new QueryMerge(query, budget);
  await source.add([
    { _id: { place: id1, day: '2026-05-04' }, a_revenue: '1050E-2', a_customers: ['a', 'b'] },
    { _id: { place: id1, day: '2026-05-05' }, a_revenue: '5E-1', a_customers: ['b'] },
    { _id: { place: 'f'.repeat(24), day: '2026-05-05' }, a_revenue: '-100E-2', a_customers: [] },
  ]);
  const target = new QueryMerge({ ...query, dimensions: ['company'] }, budget);
  await target.add(deriveGroups(source.groups(), { query: 'q', drop: ['place', 'day'], company: true }, new Map([[id1, 'c'.repeat(24)]])));
  const done = await target.finish();
  // two companies: the one of the place (10.50 + 0.50 and the customers a and b once) and none (-1.00, no customer)
  assert.deepEqual(done?.rows.map((row) => [row['company'], row['revenue'], row['customersCount']]), [['c'.repeat(24), 11, 2], [null, -1, 0]]);
});

test('the copied fields of a dimension (the code and name of a product) travel with the groups', async () => {
  const query: CompiledQuery = { id: 'q', measures: ['lineRevenue'], dimensions: ['product'], limit: 10, sort: undefined };
  const source = new QueryMerge(query, createBudget());
  await source.add([{ _id: { product: 'p1' }, l_product: 'C - N', x_productCode: 'C', x_productName: 'N', a_lineRevenue: '3E0' }]);
  assert.deepEqual(source.groups(), [{ _id: { product: 'p1' }, l_product: 'C - N', x_productCode: 'C', x_productName: 'N', a_lineRevenue: '3E0' }]);
});

test('the rooms of a place: only an id (text or ObjectId) with a name, nothing else of the room', () => {
  assert.deepEqual(roomsOf([{ id: 'r1', name: ' Sala\u0001 ', tables: [1] }, { id: 5, name: 'x' }, { id: 'r2' }, 'bad', null]), [{ id: 'r1', name: 'Sala' }]);
  assert.deepEqual(roomsOf('x'), []);
});

test('the export slots: a further export is refused while they are taken; giving back twice counts once', () => {
  const slots = new ExportSlots(1);
  const release = slots.reserve();
  assert.throws(() => slots.reserve(), { code: 'BUSY' });
  release();
  release();
  const again = slots.reserve();
  assert.throws(() => slots.reserve(), { code: 'BUSY' });
  again();
});

test('the labels: Italian for it, English for any other language', () => {
  assert.equal(labelsOf('it').title, 'Report avanzato');
  assert.equal(labelsOf('fr').title, 'Advanced report');
});

const never = new AbortController().signal;
const collector = (into: Array<Record<string, unknown>>) => async (line: Record<string, unknown>): Promise<void> => void into.push(line);

test('a streamed file: start, chunks of at most the size, end with the total; empty file; cap; a client that left', async () => {
  const lines: Array<Record<string, unknown>> = [];
  const sender = new FileSender(collector(lines), never, 'text/csv', 100, 4);
  await sender.write(Buffer.from('ab'));
  assert.deepEqual(lines, []); // less than a chunk: nothing yet
  await sender.write(Buffer.from('cdefghij'));
  await sender.write(Buffer.from('k'));
  await sender.end();
  assert.deepEqual(lines, [
    { type: 'fileStart', contentType: 'text/csv' },
    { type: 'fileChunk', base64: Buffer.from('abcd').toString('base64') },
    { type: 'fileChunk', base64: Buffer.from('efgh').toString('base64') },
    { type: 'fileChunk', base64: Buffer.from('ijk').toString('base64') },
    { type: 'fileEnd', bytes: 11 },
  ]);
  const empty: Array<Record<string, unknown>> = [];
  await new FileSender(collector(empty), never, 'x').end();
  assert.deepEqual(empty, [{ type: 'fileStart', contentType: 'x' }, { type: 'fileEnd', bytes: 0 }]);
  const whole: Array<Record<string, unknown>> = [];
  await sendFile(collector(whole), never, 'application/pdf', Buffer.from('%PDF'));
  assert.deepEqual(whole.map((line) => line['type']), ['fileStart', 'fileChunk', 'fileEnd']);
  await assert.rejects(new FileSender(collector([]), never, 'x', 3).write(Buffer.from('abcd')), ExportTooLargeError);
  // each line is awaited: the writing does not run ahead of the connection
  let released: () => void = () => undefined;
  let waiting = 0;
  const slow = new FileSender(() => new Promise<void>((resolve) => { waiting += 1; released = resolve; }), never, 'x', 100, 2);
  const writing = slow.write(Buffer.from('abcd'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(waiting, 1); // the start line is not written yet, so nothing else was sent
  released();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(waiting, 2);
  released();
  await new Promise((resolve) => setImmediate(resolve));
  released();
  await writing;
  const gone = new AbortController();
  gone.abort(new Error('client left'));
  await assert.rejects(new FileSender(collector([]), gone.signal, 'x').write(Buffer.from('a')), { message: 'client left' });
});

test('the zip writer: whole entries, a streamed entry with a data descriptor, a slow sink, a failure of the sink or of the producer, the size of an entry', async () => {
  const parts: Buffer[] = [];
  const big = Buffer.from(Array.from({ length: 600_000 }, (_, i) => (i * 7919 + (i >> 3)) % 251));
  let concurrent = 0;
  let overlapped = false;
  const slowZip = new ZipStreamWriter(async (chunk) => {
    concurrent += 1;
    overlapped = overlapped || concurrent > 1;
    await new Promise((resolve) => setImmediate(resolve));
    concurrent -= 1;
    parts.push(chunk);
  });
  parts.length = 0;
  await slowZip.addEntry({ name: 'a.txt', data: Buffer.from('small') });
  await slowZip.addStreamed('big.txt', async (push) => {
    for (let at = 0; at < big.length; at += 50_000) {
      await push(big.subarray(at, at + 50_000));
    }
  });
  await slowZip.finish();
  assert.equal(overlapped, false); // the sink gets one piece at a time, in order
  const files = unzip(Buffer.concat(parts));
  assert.equal(files.get('a.txt')?.toString(), 'small');
  assert.ok((files.get('big.txt') as Buffer).equals(big));
  // the sink refuses while the compressor runs: the failure comes out of the call that follows, and the writer stays stopped
  let taken = 0;
  const limited = new ZipStreamWriter((chunk) => {
    taken += chunk.length;
    if (taken > 100) {
      throw new ExportTooLargeError();
    }
  });
  await assert.rejects(
    limited.addStreamed('x', async (push) => {
      for (let step = 0; step < 20; step += 1) {
        await push(Buffer.from(Array.from({ length: 50_000 }, (_, i) => (i * 7919 + step) % 251)));
      }
    }),
    ExportTooLargeError,
  );
  await assert.rejects(limited.addEntry({ name: 'y', data: Buffer.from('y') }), ExportTooLargeError);
  await assert.rejects(limited.finish(), ExportTooLargeError);
  await assert.rejects(limited.addStreamed('z', async () => undefined), ExportTooLargeError);
  // a header that the sink refuses
  await assert.rejects(new ZipStreamWriter(() => { throw new ExportTooLargeError(); }).addStreamed('h', async () => undefined), ExportTooLargeError);
  // a producer that fails: the error comes out and the compressor is closed
  await assert.rejects(new ZipStreamWriter(() => undefined).addStreamed('w', async () => Promise.reject(new Error('producer'))), { message: 'producer' });
  // an entry over what ZIP holds without ZIP64 (here a small limit)
  await assert.rejects(new ZipStreamWriter(() => undefined, 10).addStreamed('s', async (push) => push(Buffer.alloc(11))), ExportTooLargeError);
});

test('a worksheet holds at most the rows of Excel: the file is refused beyond, CSV has no such limit', async () => {
  const answer = sampleAnswer();
  const writer = new LongWriter('xlsx', 'it', { query: queryOf }, () => 0, () => undefined, 20);
  await writer.start(answer.meta);
  await assert.rejects(writer.addAnswer(answer), ExportTooLargeError);
  await writer.abort();
});
