import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderCsv } from '../../src/export/csv.ts';
import { ExportTooLargeError } from '../../src/export/model.ts';
import type { ReportChart } from '../../src/export/model.ts';
import { renderInWorker, WORKER_LIMITS } from '../../src/export/render-in-worker.ts';
import { runRenderTask } from '../../src/export/render-task.ts';
import { reviveReport, serializeReport } from '../../src/export/serialize.ts';
import { renderXlsx } from '../../src/export/xlsx/writer.ts';
import { HttpError } from '../../src/http/errors.ts';
import { sampleDocument } from '../helpers/report.ts';

const NOW = Date.UTC(2026, 10, 30, 10, 0);
const fixture = (name: string) => ({ url: new URL(`../helpers/workers/${name}.ts`, import.meta.url), limits: { maxOldGenerationSizeMb: 16, maxYoungGenerationSizeMb: 8, stackSizeMb: 4 } });
const live = new AbortController().signal;

/** The sample report with a chart on its first section (its formatter is a function). */
function withChart() {
  const doc = sampleDocument();
  const chart: ReportChart = { kind: 'bar', categories: ['a', 'b'], series: [{ name: 'Venduto', values: [1234.5, null] }], stacked: false, valueKind: 'amount', format: (value) => `€ ${value.toFixed(2)}` };
  return sampleDocument({ sections: [{ ...doc.sections[0]!, chart }] });
}

test('the limits of the worker are the decided ones', () => {
  assert.deepEqual(WORKER_LIMITS, { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 });
});

test('serialization: plain data out, the page label and the chart formatter rebuilt from the language', () => {
  const doc = withChart();
  const data = serializeReport(doc);
  assert.doesNotThrow(() => structuredClone(data));
  assert.equal('pageLabel' in data, false);
  assert.equal(data.sections[0]?.chart && 'format' in data.sections[0].chart, false);
  assert.equal(structuredClone(data).sections[0]?.chart?.valueKind, 'amount');
  const revived = reviveReport(structuredClone(data));
  assert.equal(revived.pageLabel(2, 5), 'Pagina 2 di 5');
  assert.equal(revived.sections[0]?.chart?.format(1234.5), '1234,50');
  assert.equal(reviveReport(serializeReport(sampleDocument())).sections[0]?.chart, null);
  assert.equal(reviveReport(serializeReport(sampleDocument({ lang: 'en' }))).pageLabel(1, 2), 'Page 1 of 2');
});

test('a render task writes the three formats and reports a file that is too large', () => {
  const doc = sampleDocument();
  const task = (format: 'csv' | 'xlsx' | 'pdf', report = serializeReport(doc)) => runRenderTask({ format, report, nowMs: NOW });
  const csv = task('csv');
  assert.equal(csv.kind === 'file' && Buffer.from(csv.bytes).equals(renderCsv(doc)), true);
  const xlsx = task('xlsx');
  assert.equal(xlsx.kind === 'file' && Buffer.from(xlsx.bytes).equals(renderXlsx(doc)), true);
  const pdf = task('pdf');
  assert.equal(pdf.kind === 'file' && Buffer.from(pdf.bytes).subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual(task('csv', serializeReport(sampleDocument({ title: 'x'.repeat(16 * 1024 * 1024) }))), { kind: 'tooLarge' });
  // any other failure of a writer is not hidden
  assert.throws(() => task('csv', { ...serializeReport(doc), sections: [null as never] }), TypeError);
});

test('in a worker thread: the same bytes as the main thread, the chart formatter works', async () => {
  const doc = sampleDocument();
  assert.ok((await renderInWorker('csv', doc, NOW, live)).equals(renderCsv(doc)));
  assert.ok((await renderInWorker('xlsx', doc, NOW, live)).equals(renderXlsx(doc)));
  const pdf = await renderInWorker('pdf', withChart(), NOW, live);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.match(pdf.subarray(-8).toString('latin1'), /%%EOF\s*$/);
});

test('a file that is too large in the worker is an ExportTooLargeError', async () => {
  await assert.rejects(renderInWorker('csv', sampleDocument({ title: 'x'.repeat(16 * 1024 * 1024) }), NOW, live), ExportTooLargeError);
});

test('a worker that passes its heap limit is 503 STATS_TOO_HEAVY, the process lives', async () => {
  await assert.rejects(renderInWorker('csv', sampleDocument(), NOW, live, fixture('oom')), (error: unknown) => {
    assert.ok(error instanceof HttpError);
    assert.equal(error.status, 503);
    assert.equal(error.code, 'STATS_TOO_HEAVY');
    return true;
  });
});

test('a worker that crashes or ends without a file rejects with a plain error', async () => {
  await assert.rejects(renderInWorker('csv', sampleDocument(), NOW, live, fixture('crash')), (error: unknown) => {
    assert.ok(error instanceof Error && !(error instanceof HttpError));
    return true;
  });
  await assert.rejects(renderInWorker('csv', sampleDocument(), NOW, live, fixture('exit')), /ended without a file/);
});

test('an abort terminates the worker and rejects with the reason; an aborted signal never starts one', async () => {
  const abort = new AbortController();
  const pending = renderInWorker('csv', sampleDocument(), NOW, abort.signal, fixture('hang'));
  setTimeout(() => abort.abort(new Error('client left')), 100);
  await assert.rejects(pending, /client left/);
  await assert.rejects(renderInWorker('csv', sampleDocument(), NOW, abort.signal), /client left/);
});
