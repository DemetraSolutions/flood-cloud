import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { csvHeaderOf, csvLinesOf, decimalFormat, exportContentType, exportFileName, sendExport } from '../../src/shared/export/export-table.ts';
import type { ExportSheet } from '../../src/shared/export/export-table.ts';
import { sheetsOf, sinkResponse } from '../helpers/export-file.ts';

const columns = [{ header: 'Nome' }, { header: 'Importo', format: decimalFormat(2) }, { header: 'Quantità' }];
const table = (name = 'Righe'): ExportSheet => ({
  name,
  columns,
  batches: async function* () {
    yield [['=Mario', 1234.5, 3]];
    yield [['a;b', -0.5, 0.25], ['', 0, 1_000_000]];
  },
});

describe('the common shape of the exports', () => {
  it('writes the CSV with the BOM, the header, text through csvCell and numbers with the format of their column', async () => {
    const out = sinkResponse();
    await sendExport(out.res, 'csv', 'things_2026-12-11', [table()], 1_000);
    assert.deepEqual([out.status, out.headers['Content-Type'], out.headers['Content-Disposition']], [[200], 'text/csv; charset=utf-8', 'attachment; filename="things_2026-12-11.csv"']);
    assert.equal(out.bytes().toString('utf8'), '﻿Nome;Importo;Quantità\r\n\'=Mario;1234,50;3\r\n"a;b";-0,50;0,25\r\n;0,00;1000000\r\n');
  });

  it('writes the XLSX with a worksheet for each table and the numbers as numbers', async () => {
    const out = sinkResponse();
    await sendExport(out.res, 'xlsx', 'things', [table('Prima'), table('Seconda')], 1_000);
    assert.equal(out.headers['Content-Type'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.equal(out.headers['Content-Disposition'], 'attachment; filename="things.xlsx"');
    const sheets = sheetsOf(out.bytes(), ['Prima', 'Seconda']);
    assert.deepEqual(sheets['Prima'], [['Nome', 'Importo', 'Quantità'], ["'=Mario", 1234.5, 3], ['a;b', -0.5, 0.25], [null, 0, 1_000_000]]);
    assert.deepEqual(sheets['Seconda'], sheets['Prima']);
  });

  it('refuses a CSV of more than one table and a number that is not finite', async () => {
    await assert.rejects(sendExport(sinkResponse().res, 'csv', 'x', [table(), table('Altra')], 1_000), RangeError);
    assert.throws(() => csvLinesOf(columns, [['a', Number.NaN, 1]]), RangeError);
  });

  it('has the file name, the content type, the header and the default number format of the CSV', () => {
    assert.deepEqual([exportFileName('a', 'csv'), exportFileName('a', 'xlsx')], ['a.csv', 'a.xlsx']);
    assert.deepEqual([exportContentType('csv'), exportContentType('xlsx')], ['text/csv; charset=utf-8', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
    assert.equal(csvHeaderOf([{ header: '-x' }, { header: 'A;B' }]), "'-x;\"A;B\"\r\n");
    assert.equal(csvLinesOf([{ header: 'n' }], [[12345.678901234], [3]]), '12345,678901\r\n3\r\n');
    assert.deepEqual([decimalFormat(0, 2)(1.5), decimalFormat(0, 2)(2)], ['1,5', '2']);
  });
});
