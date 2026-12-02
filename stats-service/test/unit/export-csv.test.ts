import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderCsv } from '../../src/export/csv.ts';
import { ExportTooLargeError } from '../../src/export/model.ts';
import { sampleDocument } from '../helpers/report.ts';

test('the sample report, byte for byte: BOM, semicolons, CRLF, quoting, neutralization, plain numbers', () => {
  const expected = [
    '"Vendite"',
    '"Periodo";"04/05/26–05/05/26"',
    '"Punti vendita";"Roma; Milano"',
    '"Generato il 30/11/26, 15:04"',
    '',
    '"Venduto"',
    '"Giorno";"Venduto";"Scontrini";"Quantità"',
    '"04/05/26";1234,50;10;2,5',
    '"\'=cmd";-3,00;;1',
    '"di ""Mario""; figlio";0,50;1;0,333',
    '"Totale";1232,00;11;3,833',
    '"Nota"',
    '',
  ].join('\r\n');
  assert.equal(renderCsv(sampleDocument()).toString('utf8'), `﻿${expected}`);
  assert.deepEqual([...renderCsv(sampleDocument()).subarray(0, 3)], [0xef, 0xbb, 0xbf]);
});

test('English numbers use the point; amounts have 2 decimals, counts none, quantities up to 3; no grouping', () => {
  const number = (kind: 'amount' | 'count' | 'quantity', value: number) => ({ text: '', value, kind });
  const doc = sampleDocument({
    lang: 'en',
    sections: [
      {
        title: 'S',
        columns: [{ label: 'a', kind: 'amount' }, { label: 'b', kind: 'count' }, { label: 'c', kind: 'quantity' }],
        rows: [
          [number('amount', 1234567.891), number('count', 12345), number('quantity', 1000.1234)],
          [number('amount', -0.001), number('count', -0), number('quantity', -0.0004)],
          [number('amount', 5), number('count', 0), number('quantity', 10)],
          [number('amount', -12.5), number('count', 1), number('quantity', 100)],
        ],
        totals: null,
        note: null,
        chart: null,
      },
    ],
  });
  const lines = renderCsv(doc).toString('utf8').split('\r\n');
  assert.deepEqual(lines.slice(7, 11), ['1234567.89;12345;1000.123', '0.00;0;0', '5.00;0;10', '-12.50;1;100']);
});

test('several sections: an empty line between them, no totals and no note when absent, and texts that need quoting', () => {
  const [first] = sampleDocument().sections;
  const doc = sampleDocument({
    title: '=SUM(A1)',
    header: [{ label: '@x', value: 'a\nb' }],
    sections: [{ ...first!, title: 'One', totals: null, note: null, rows: [] }, { ...first!, title: '+Two', totals: null, note: 'a\rb', rows: [] }],
  });
  const text = renderCsv(doc).toString('utf8');
  assert.equal(
    text,
    ['\uFEFF"\'=SUM(A1)"', '"\'@x";"a\nb"', '"Generato il 30/11/26, 15:04"', '', '"One"', '"Giorno";"Venduto";"Scontrini";"Quantità"', '', '"\'+Two"', '"Giorno";"Venduto";"Scontrini";"Quantità"', '"a\rb"', ''].join('\r\n'),
  );
  assert.ok(text.includes('\r\n\r\n"\'+Two"\r\n'));
  assert.ok(text.includes('"a\nb"'));
  assert.ok(text.endsWith('\r\n'));
});

test('a file above the cap is refused', () => {
  const doc = sampleDocument();
  const size = renderCsv(doc).length;
  assert.equal(renderCsv(doc, size).length, size);
  assert.throws(() => renderCsv(doc, size - 1), ExportTooLargeError);
});

test('every text is quoted, numbers are not: a comma, a formula and a tab stay inside their cell', () => {
  const text = (value: string) => ({ text: value, value: null, kind: 'text' as const });
  const [first] = sampleDocument().sections;
  const doc = sampleDocument({
    sections: [{ ...first!, totals: null, note: null, rows: [[text('Pizza,=1+1'), { text: '', value: 2, kind: 'amount' }, text(''), text('a\tb')], [text('\t=1'), text('x'), text('y'), text('z')]] }],
  });
  const lines = renderCsv(doc).toString('utf8').split('\r\n');
  assert.equal(lines[7], '"Pizza,=1+1";2,00;"";"a\tb"');
  assert.equal(lines[8], '"\'\t=1";"x";"y";"z"');
});
