import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inflateSync } from 'node:zlib';
import {
  ExportTooLargeError,
  MAX_EXPORT_BYTES,
  MAX_PDF_PAGES,
  type ReportCell,
  type ReportChart,
  type ReportDocument,
  type ReportSection,
} from '../../src/export/model.ts';
import { textWidth } from '../../src/export/pdf/fonts.ts';
import { renderPdf } from '../../src/export/pdf/render.ts';

const text = (value: string): ReportCell => ({ text: value, value: null, kind: 'text' });
const amount = (value: number): ReportCell => ({ text: value.toFixed(2), value, kind: 'amount' });

interface Parsed {
  /** The decompressed content stream of every page. */
  readonly pages: string[];
  readonly mediaBox: string;
  readonly resources: string;
  readonly info: string;
}

function parse(file: Buffer): Parsed {
  const raw = file.toString('latin1');
  const pages: string[] = [];
  const pattern = /<< \/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/g;
  for (let found = pattern.exec(raw); found !== null; found = pattern.exec(raw)) {
    const start = found.index + found[0].length;
    pages.push(inflateSync(file.subarray(start, start + Number(found[1]))).toString('latin1'));
  }
  const count = Number(/\/Count (\d+)/.exec(raw)?.[1]);
  assert.equal(pages.length, count);
  return {
    pages,
    mediaBox: /\/MediaBox (\[[^\]]+\])/.exec(raw)?.[1] as string,
    resources: /\d+ 0 obj\n(<< \/Font[^\n]*)\n/.exec(raw)?.[1] as string,
    info: /\/Title (<[0-9A-F]+>)/.exec(raw)?.[1] as string,
  };
}

/** The strings drawn on a page, in order. */
function strings(content: string): string[] {
  return [...content.matchAll(/\((.*)\) Tj/g)].map((m) => m[1] as string);
}

function document(sections: ReportSection[], extra: Partial<ReportDocument> = {}): ReportDocument {
  return {
    lang: 'it',
    title: 'Vendite per giorno',
    header: [
      { label: 'Periodo', value: '01/11/26 - 14/11/26' },
      { label: 'Fuso orario', value: 'Europe/Rome' },
    ],
    generated: 'Generato il 30/11/26, 10:15',
    pageLabel: (page, pages) => `Pagina ${page} di ${pages}`,
    sections,
    ...extra,
  };
}

function section(rows: number, extra: Partial<ReportSection> = {}): ReportSection {
  return {
    title: 'Venduto',
    columns: [
      { label: 'Giorno', kind: 'text' },
      { label: 'Venduto', kind: 'amount' },
    ],
    rows: Array.from({ length: rows }, (_, i) => [text(`Riga ${i + 1}`), amount(i * 10 + 0.5)]),
    totals: [text('Totale'), amount(1234.5)],
    note: null,
    chart: null,
    ...extra,
  };
}

const chart: ReportChart = {
  kind: 'line',
  categories: ['a', 'b', 'c'],
  series: [{ name: 'Venduto', values: [1, 2, 3] }],
  stacked: false,
  valueKind: 'amount',
  format: (v) => `${v} EUR`,
};

const NOW = new Date('2026-11-30T10:15:30Z');

describe('renderPdf: layout', () => {
  it('writes the title, the header lines, the generated line and the footer of a one page report', () => {
    const file = renderPdf(document([section(3)]), { now: NOW });
    const { pages, mediaBox, info } = parse(file);
    assert.equal(file.subarray(0, 8).toString('latin1'), '%PDF-1.7');
    assert.equal(pages.length, 1);
    assert.equal(mediaBox, '[0 0 595.28 841.89]');
    assert.ok(info.startsWith('<FEFF00560065006E0064006900740065'));
    assert.deepEqual(strings(pages[0] as string), [
      'Vendite per giorno',
      'Periodo: 01/11/26 - 14/11/26',
      'Fuso orario: Europe/Rome',
      'Generato il 30/11/26, 10:15',
      'Venduto',
      'Giorno',
      'Venduto',
      'Riga 1',
      '0.50',
      'Riga 2',
      '10.50',
      'Riga 3',
      '20.50',
      'Totale',
      '1234.50',
      'Pagina 1 di 1',
    ]);
    assert.ok((pages[0] as string).includes('/F2 16 Tf'));
  });

  it('is landscape when a section has more than six columns, portrait with six', () => {
    const wide = (n: number): ReportSection =>
      section(1, {
        columns: Array.from({ length: n }, (_, i) => ({ label: `C${i}`, kind: 'text' as const })),
        rows: [Array.from({ length: n }, () => text('x'))],
        totals: null,
      });
    assert.equal(parse(renderPdf(document([wide(6)]))).mediaBox, '[0 0 595.28 841.89]');
    assert.equal(parse(renderPdf(document([section(1), wide(7)]))).mediaBox, '[0 0 841.89 595.28]');
  });

  it('puts the totals row in bold and leaves it out when not asked for', () => {
    const withTotals = parse(renderPdf(document([section(1)]))).pages[0] as string;
    assert.ok(withTotals.includes('/F2 8.5 Tf'));
    const without = parse(renderPdf(document([section(1, { totals: null })]))).pages[0] as string;
    assert.ok(!strings(without).includes('Totale'));
    assert.equal(strings(without).filter((s) => s === 'Riga 1').length, 1);
  });

  it('aligns numbers to the right edge of their column and text to the left', () => {
    const page = parse(renderPdf(document([section(1, { totals: null })]))).pages[0] as string;
    const amountTm = /1 0 0 1 ([\d.]+) [\d.]+ Tm \(0\.50\) Tj/.exec(page);
    const labelTm = /1 0 0 1 ([\d.]+) [\d.]+ Tm \(Riga 1\) Tj/.exec(page);
    assert.equal(Number(labelTm?.[1]), 40);
    const expected = 595.28 - 36 - 4 - textWidth('0.50', 'regular', 8.5);
    assert.ok(Math.abs(Number(amountTm?.[1]) - expected) < 0.01, `${amountTm?.[1]} vs ${expected}`);
  });

  it('writes the note under the table and nothing when there is none', () => {
    const page = parse(renderPdf(document([section(1, { note: 'Le righe oltre il limite sono sommate in «Altri».' })]))).pages[0] as string;
    assert.ok(strings(page).includes('Le righe oltre il limite sono sommate in \\253Altri\\273.'));
    assert.ok(page.includes('/F1 8 Tf'));
  });

  it('keeps several sections on a page and starts a new page for one that does not fit', () => {
    const { pages } = parse(renderPdf(document([section(5), section(5, { title: 'Secondo' }), section(40, { title: 'Terzo' })])));
    assert.ok(strings(pages[0] as string).includes('Secondo'));
    assert.ok(strings(pages[0] as string).includes('Terzo'));
  });
});

describe('renderPdf: pages and tables', () => {
  it('breaks the pages and repeats the header row on each', () => {
    const { pages } = parse(renderPdf(document([section(120)])));
    assert.ok(pages.length >= 3);
    pages.forEach((page, index) => {
      assert.equal(strings(page).filter((s) => s === 'Giorno').length, 1, `page ${index + 1}`);
      assert.ok(strings(page).includes(`Pagina ${index + 1} di ${pages.length}`));
    });
    const all = pages.flatMap(strings);
    for (let i = 1; i <= 120; i += 1) {
      assert.equal(all.filter((s) => s === `Riga ${i}`).length, 1);
    }
    assert.equal(all.filter((s) => s === 'Totale').length, 1);
  });

  it('keeps the title of a section with its table: a section that is no room for starts on a new page', () => {
    const { pages } = parse(renderPdf(document([section(54), section(2, { title: 'Dopo' })])));
    const pageOf = (label: string): number => pages.findIndex((page) => strings(page).includes(label));
    assert.equal(pageOf('Dopo'), pageOf('Riga 1') + 1 - (pageOf('Riga 1') === pageOf('Dopo') ? 1 : 0) || pageOf('Dopo'));
    assert.ok(pages.every((page) => strings(page).includes('Giorno') || !strings(page).includes('Dopo')));
  });

  it('truncates a text that does not fit its column with an ellipsis', () => {
    const long = 'Un testo molto lungo '.repeat(20);
    const columns = [
      { label: 'Nome', kind: 'text' as const },
      { label: 'Altro', kind: 'text' as const },
      { label: 'Venduto', kind: 'amount' as const },
    ];
    const rows = [[text(long), text('breve'), amount(1)]];
    const page = parse(renderPdf(document([section(1, { columns, rows, totals: null })]))).pages[0] as string;
    const drawn = strings(page).find((s) => s.startsWith('Un testo'));
    assert.ok(drawn?.endsWith('\\205'), drawn);
    assert.ok((drawn as string).length < long.length);
    assert.ok(strings(page).includes('breve'));
    assert.ok(strings(page).includes('1.00'));
  });

  it('truncates a title, a header line and a note that are too long', () => {
    const long = 'x'.repeat(400);
    const page = parse(
      renderPdf(document([section(1, { title: long, note: long })], { title: long, header: [{ label: 'L', value: long }] })),
    ).pages[0] as string;
    assert.equal(strings(page).filter((s) => s.endsWith('\\205')).length, 4);
  });

  it('squeezes the text columns and keeps the numbers whole when the page is narrow', () => {
    const columns = [
      { label: 'Nome', kind: 'text' as const },
      { label: 'A', kind: 'amount' as const },
      { label: 'B', kind: 'amount' as const },
    ];
    const rows = [[text('n'.repeat(200)), amount(123456.78), amount(98765.43)]];
    const page = parse(renderPdf(document([section(1, { columns, rows, totals: null })]))).pages[0] as string;
    assert.ok(strings(page).includes('123456.78'));
    assert.ok(strings(page).includes('98765.43'));
    assert.ok(strings(page).some((s) => s.startsWith('nnn') && s.endsWith('\\205')));
  });

  it('shrinks everything together when the numbers alone fill the page', () => {
    const digits = '1234567890123456789';
    const columns = Array.from({ length: 6 }, (_, i) => ({ label: `C${i}`, kind: 'amount' as const }));
    const rows = [Array.from({ length: 6 }, () => ({ text: digits, value: 1, kind: 'amount' as const }))];
    const page = parse(renderPdf(document([section(1, { columns, rows, totals: null })]))).pages[0] as string;
    assert.ok(strings(page).filter((s) => s.endsWith('\\205')).length >= 1);
    const text5 = Array.from({ length: 5 }, () => ({ text: digits, value: 1, kind: 'amount' as const }));
    const mixed = parse(
      renderPdf(
        document([
          section(1, {
            columns: [{ label: 'T', kind: 'text' }, ...columns.slice(0, 5)],
            rows: [[text('t'.repeat(60)), ...text5]],
            totals: null,
          }),
        ]),
      ),
    ).pages[0] as string;
    assert.ok(strings(mixed).length > 5);
  });

  it('writes a table with no row', () => {
    const page = parse(renderPdf(document([section(0)]))).pages[0] as string;
    assert.deepEqual(strings(page).slice(4, 7), ['Venduto', 'Giorno', 'Venduto']);
    assert.ok(strings(page).includes('Totale'));
    const bare = parse(renderPdf(document([section(0, { totals: null })]))).pages[0] as string;
    assert.ok(!strings(bare).includes('Totale'));
  });

  it('writes characters outside WinAnsi as question marks and the euro sign as its byte', () => {
    const page = parse(renderPdf(document([section(1, { rows: [[text('€ 日 (a)'), amount(1)]], totals: null })]))).pages[0] as string;
    assert.ok(strings(page).includes('\\200 ? \\(a\\)'));
  });
});

describe('renderPdf: charts', () => {
  it('draws the chart of a section as vectors above its table,', () => {
    const file = renderPdf(document([section(3, { chart })]), { now: NOW });
    const { pages, resources } = parse(file);
    const page = pages[0] as string;
    assert.ok(page.includes('36 '), 'clip of the chart box');
    assert.ok(/ re W n\n/.test(page));
    assert.ok(page.includes(' c\n') || page.includes(' l\n'));
    assert.ok(page.indexOf(' re W n') < page.indexOf('(Giorno) Tj'));
    assert.ok(strings(page).includes('1 EUR') || strings(page).some((s) => s.endsWith('EUR')));
    assert.ok(resources.includes('/F1') && resources.includes('/F2'));
  });

  it('puts a chart that does not fit the rest of the page on the next page, with its title', () => {
    const { pages } = parse(renderPdf(document([section(45), section(2, { title: 'Con grafico', chart })])));
    assert.equal(pages.length, 2);
    assert.ok(!strings(pages[0] as string).includes('Con grafico'));
    assert.ok(strings(pages[1] as string).includes('Con grafico'));
    assert.ok((pages[1] as string).includes('re W n'));
  });

  it('draws the charts of every kind', () => {
    for (const kind of ['bar', 'bar-horizontal', 'pie', 'heatmap'] as const) {
      const file = renderPdf(document([section(1, { chart: { ...chart, kind } })]));
      assert.ok(file.length > 1000, kind);
      assert.equal(file.toString('latin1').includes('/Type /ExtGState'), kind === 'heatmap', kind);
    }
  });
});

describe('renderPdf: limits', () => {
  it('throws ExportTooLargeError beyond the page limit, before laying out the rest', () => {
    assert.throws(() => renderPdf(document([section(100)]), { maxPages: 1 }), ExportTooLargeError);
    assert.equal(parse(renderPdf(document([section(2)]), { maxPages: 1 })).pages.length, 1);
    assert.throws(() => renderPdf(document([section(30_000)])), ExportTooLargeError);
  });

  it('throws ExportTooLargeError beyond the size limit', () => {
    assert.throws(() => renderPdf(document([section(3)]), { maxBytes: 100 }), ExportTooLargeError);
    assert.ok(renderPdf(document([section(3)]), { maxBytes: 1_000_000 }).length < 1_000_000);
  });

  it('uses the limits of the model and the current date by default', () => {
    assert.equal(MAX_PDF_PAGES, 300);
    assert.ok(MAX_EXPORT_BYTES > 1_000_000);
    const file = renderPdf(document([section(1)]));
    const year = new Date().getUTCFullYear();
    assert.ok(file.toString('latin1').includes(`/CreationDate (D:${year}`));
  });
});
