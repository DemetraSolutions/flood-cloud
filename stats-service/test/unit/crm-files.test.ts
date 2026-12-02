import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderCsv } from '../../src/export/csv.ts';
import { renderXlsx } from '../../src/export/xlsx/writer.ts';
import type { DirectoryRow } from '../../src/crm/directory.ts';
import { birthdaysReport, customersReport } from '../../src/crm/files.ts';
import type { FileEnvironment } from '../../src/crm/files.ts';
import { unzip } from '../helpers/unzip.ts';

const meta = (places: number): FileEnvironment['meta'] => ({
  timezone: 'Europe/Rome',
  places: Array.from({ length: places }, (_, index) => ({ id: String(index).padStart(24, '0'), name: `Place ${String(index)}`, timezone: 'Europe/Rome' })),
  period: { from: '2026-11-01', to: '2026-11-30' },
  window: { from: '2025-12-01', to: '2026-11-30', months: 12 },
  horizon: 'window',
  dataSince: '2026-01-10',
});

const row = (name: string | null): DirectoryRow => ({
  id: 'a1'.repeat(12), name, status: 'new', segment: 'champions', visits: 1, visitsInPeriod: 1, sales: 1, revenue: 10, revenueInPeriod: 10, averageTicket: 10, averagePerVisit: 10, firstVisit: '2026-11-01', lastVisit: '2026-11-01', daysSinceLastVisit: 29,
});

test('a name that a spreadsheet could read as a formula is neutralized in CSV and XLSX; the header never names more than ten places', () => {
  const dangerous = ['=HYPERLINK("http://evil")', '+1', '-2', '@SUM(A1)', '\tx', '\rx'];
  const document = customersReport(dangerous.map((name) => row(name)), { lang: 'en', now: () => Date.parse('2026-12-02T10:00:00Z'), meta: meta(12) });
  const csv = renderCsv(document).toString('utf8');
  for (const name of dangerous) {
    assert.ok(!csv.includes(`"${name}"`), name);
  }
  assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`) && csv.includes(`"'+1"`) && csv.includes(`"'@SUM(A1)"`));
  assert.ok(csv.includes('Place 9, and 2 more') || csv.includes('and 2 more'));
  assert.ok(!csv.includes('Place 10'));
  const sheet = unzip(renderXlsx(document)).get('xl/worksheets/sheet1.xml')?.toString('utf8') ?? '';
  assert.ok(sheet.includes('&apos;=HYPERLINK') && !sheet.includes('<t xml:space="preserve">=HYPERLINK'));
});

test('a birthday file has the name, day and month, and the days to go', () => {
  const document = birthdaysReport({ today: '2026-12-02', days: 7, items: [{ id: 'a1'.repeat(12), name: null, month: 12, day: 3, inDays: 1 }, { id: 'a2'.repeat(12), name: 'Bruno', month: 1, day: 9, inDays: 2 }] }, { lang: 'it', now: () => 0, meta: meta(1) });
  const csv = renderCsv(document).toString('utf8');
  assert.ok(csv.includes('"(senza nome)";"03/12";1') && csv.includes('"Bruno";"09/01";2'));
  assert.ok(!csv.includes('a1a1'));
});

test('without rows the file has the header and the titles only', () => {
  const csv = renderCsv(customersReport([], { lang: 'it', now: () => 0, meta: { ...meta(1), dataSince: null } })).toString('utf8');
  assert.ok(csv.includes('"Cliente";"Stato"') && !csv.includes('Dati dal'));
});
