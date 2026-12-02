import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExportTooLargeError } from '../../src/export/model.ts';
import { renderXlsx, sheetNames, STYLE, XLSX_CONTENT_TYPE } from '../../src/export/xlsx/writer.ts';
import { neutralizeFormula } from '../../src/export/xlsx/formula.ts';
import { columnLetters, escapeXml, stripInvalid } from '../../src/export/xlsx/xml.ts';
import { zipEntries } from '../../src/export/xlsx/zip.ts';
import { sampleDocument } from '../helpers/report.ts';
import { unzip } from '../helpers/unzip.ts';

const files = (doc = sampleDocument()): Map<string, string> => new Map([...unzip(renderXlsx(doc))].map(([name, data]) => [name, data.toString('utf8')]));

test('the package: content types, relationships, workbook and styles', () => {
  const parts = files();
  assert.deepEqual([...parts.keys()], ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']);
  assert.ok(parts.get('[Content_Types].xml')?.includes('/xl/worksheets/sheet1.xml'));
  assert.ok(parts.get('xl/workbook.xml')?.includes('<sheet name="Venduto" sheetId="1" r:id="rId1"/>'));
  assert.ok(parts.get('xl/_rels/workbook.xml.rels')?.includes('Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"'));
  const styles = parts.get('xl/styles.xml') as string;
  assert.ok(styles.includes('<numFmt numFmtId="164" formatCode="#,##0.###"/>'));
  assert.ok(styles.includes('<cellXfs count="8">'));
  assert.equal(styles.match(/<xf numFmtId="4" fontId="0"/g)?.length, 1);
  assert.ok(XLSX_CONTENT_TYPE.endsWith('spreadsheetml.sheet'));
});

test('a worksheet: title in A1, header lines, generated line, empty row, bold header, numeric cells with styles, bold totals, note', () => {
  const sheet = files().get('xl/worksheets/sheet1.xml') as string;
  const cell = (reference: string): string => (sheet.match(new RegExp(`<c r="${reference}"[^>]*?(?:/>|>.*?</c>)`)) as RegExpMatchArray)[0];
  const text = (reference: string, style: string, value: string): string => `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`;
  assert.equal(cell('A1'), text('A1', ` s="${String(STYLE.bold)}"`, 'Vendite'));
  assert.equal(cell('A2'), text('A2', '', 'Periodo'));
  assert.equal(cell('B3'), text('B3', '', 'Roma; Milano'));
  assert.equal(cell('A4'), text('A4', '', 'Generato il 30/11/26, 15:04'));
  assert.ok(sheet.includes('<row r="5"/>'));
  // table header, bold
  assert.equal(cell('A6'), text('A6', ' s="1"', 'Giorno'));
  assert.equal(cell('D6'), text('D6', ' s="1"', 'Quantità'));
  // rows: text, then numbers as <v> with their style
  assert.equal(cell('A7'), text('A7', '', '04/05/26'));
  assert.equal(cell('B7'), '<c r="B7" s="2"><v>1234.5</v></c>');
  assert.equal(cell('C7'), '<c r="C7" s="3"><v>10</v></c>');
  assert.equal(cell('D7'), '<c r="D7" s="4"><v>2.5</v></c>');
  // a formula-looking text is an inline string with an apostrophe, a negative number is a number
  assert.equal(cell('A8'), text('A8', '', '&apos;=cmd'));
  assert.equal(cell('B8'), '<c r="B8" s="2"><v>-3</v></c>');
  // a missing number is no cell
  assert.ok(!sheet.includes('r="C8"'));
  assert.equal(cell('A9'), text('A9', '', 'di &quot;Mario&quot;; figlio'));
  // totals: bold text and bold numbers
  assert.equal(cell('A10'), text('A10', ' s="1"', 'Totale'));
  assert.equal(cell('B10'), '<c r="B10" s="5"><v>1232</v></c>');
  assert.equal(cell('C10'), '<c r="C10" s="6"><v>11</v></c>');
  assert.equal(cell('D10'), '<c r="D10" s="7"><v>3.833</v></c>');
  assert.equal(cell('A11'), text('A11', '', 'Nota'));
  assert.ok(!sheet.includes('<f>'));
  assert.ok(sheet.includes('<cols><col min="1" max="1" width="'));
});

test('empty texts are no cells, no totals and no note leave no row, text is cleaned for XML', () => {
  const [first] = sampleDocument().sections;
  const doc = sampleDocument({
    title: 'a<b>&"\u0001\tc',
    sections: [{ ...first!, totals: null, note: null, rows: [[{ text: '', value: null, kind: 'text' }, { text: 'x', value: null, kind: 'amount' }, { text: '', value: null, kind: 'count' }, { text: '', value: 1, kind: 'text' }]] }],
  });
  const sheet = files(doc).get('xl/worksheets/sheet1.xml') as string;
  assert.ok(sheet.includes('a&lt;b&gt;&amp;&quot;&#9;c'));
  assert.ok(sheet.includes('<row r="7"><c r="B7" t="inlineStr">'));
  assert.ok(!sheet.includes('r="A7"') && !sheet.includes('r="D7"'));
  assert.ok(!sheet.includes('<row r="8">'));
});

test('one worksheet per section, in order, with valid unique names', () => {
  const [first] = sampleDocument().sections;
  const doc = sampleDocument({ sections: [{ ...first!, title: 'Vendite [giorno]' }, { ...first!, title: 'VENDITE [giorno]' }, { ...first!, title: '' }] });
  const parts = files(doc);
  const workbook = parts.get('xl/workbook.xml') as string;
  assert.ok(workbook.includes('name="Vendite _giorno_" sheetId="1"'));
  assert.ok(workbook.includes('name="VENDITE _giorno_ (2)" sheetId="2"'));
  assert.ok(workbook.includes('name="Sheet 3" sheetId="3"'));
  assert.ok(parts.has('xl/worksheets/sheet3.xml'));
});

test('sheet names: forbidden characters, 31 characters, apostrophes at the ends, fallback, uniqueness', () => {
  assert.deepEqual(sheetNames(['a[b]c:d*e?f/g\\h']), ['a_b_c_d_e_f_g_h']);
  assert.deepEqual(sheetNames(['x'.repeat(40)]), ['x'.repeat(31)]);
  assert.deepEqual(sheetNames(["'quoted'", "''", '\u0001']), ['quoted', 'Sheet 2', 'Sheet 3']);
  assert.deepEqual(sheetNames(["ab'", `${'y'.repeat(30)}'z`]), ['ab', 'y'.repeat(30)]);
  assert.deepEqual(sheetNames(['same', 'SAME', 'Same']), ['same', 'SAME (2)', 'Same (3)']);
  const long = 'z'.repeat(31);
  const names = sheetNames([long, long, long]);
  assert.deepEqual(names, [long, `${'z'.repeat(27)} (2)`, `${'z'.repeat(27)} (3)`]);
  assert.ok(names.every((name) => name.length <= 31));
  assert.deepEqual(sheetNames([`${'q'.repeat(30)}😀`]), [`${'q'.repeat(30)}�`]);
});

test('a file above the cap is refused', () => {
  const doc = sampleDocument();
  const size = renderXlsx(doc).length;
  assert.equal(renderXlsx(doc, size).length, size);
  assert.throws(() => renderXlsx(doc, size - 1), ExportTooLargeError);
  assert.throws(() => renderXlsx(doc, 10), ExportTooLargeError);
});

test('the helpers: formula neutralization, XML cleaning and escaping, column letters, ZIP', () => {
  for (const text of ['=1+1', '+1', '-1', '@x', '\tx', '\rx', ' =x', "'=x", '＝x']) {
    assert.equal(neutralizeFormula(text), `'${text}`, text);
  }
  for (const text of ['x', '', 'a=b', "'x", '1-2']) {
    assert.equal(neutralizeFormula(text), text, text);
  }
  assert.equal(stripInvalid('a\u0000b\u000bc\ud800d\u0009'), 'abc�d\t');
  assert.equal(escapeXml(`<a href="x">'&'\n\r</a>`), '&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&#10;&#13;&lt;/a&gt;');
  assert.deepEqual([0, 25, 26, 27, 701, 702].map(columnLetters), ['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  const zip = zipEntries([{ name: 'a.txt', data: Buffer.from('hello hello hello') }, { name: 'é/b.txt', data: Buffer.alloc(0) }], 1000);
  assert.deepEqual([...unzip(zip)].map(([name, data]) => [name, data.toString()]), [['a.txt', 'hello hello hello'], ['é/b.txt', '']]);
  assert.throws(() => zipEntries([{ name: 'a', data: Buffer.from('x') }], 20), ExportTooLargeError);
  const exact = zipEntries([{ name: 'a', data: Buffer.from('x') }], 1000).length;
  assert.throws(() => zipEntries([{ name: 'a', data: Buffer.from('x') }], exact - 1), ExportTooLargeError);
});
