import {
  CSV_BOM,
  csvKindOf,
  csvMeasure,
  csvOf,
  csvPercent,
  CsvNumber,
  fileNameOf,
} from './stats-export-csv';

/** The lines of a file, without the byte order mark and the last line end. */
function linesOf(text: string): string[] {
  expect(text.startsWith(CSV_BOM)).toBe(true);
  expect(text.endsWith('\r\n')).toBe(true);
  return text.slice(1, -2).split('\r\n');
}

/** A file with one table of one row of the given cells. */
function rowOf(...cells: (string | CsvNumber)[]): string {
  const text = csvOf(
    { title: 'T', header: [], tables: [{ title: 'S', columns: ['c'], rows: [cells] }] },
    ',',
  );
  return linesOf(text)[4]!;
}

describe('csvKindOf', () => {
  it('writes the quantity with decimals, the counts without and the rest as money', () => {
    expect(csvKindOf('quantity')).toBe('quantity');
    expect(csvKindOf('salesCount')).toBe('count');
    expect(csvKindOf('revenue')).toBe('amount');
    expect(csvMeasure('covers', 3)).toEqual({ kind: 'count', value: 3 });
  });

  it('writes a ratio as a percentage, and none as an empty cell', () => {
    expect(csvPercent(0.125)).toEqual({ kind: 'amount', value: 12.5 });
    expect(csvPercent(null)).toEqual({ kind: 'amount', value: null });
  });
});

describe('csvOf', () => {
  it('writes the title, the header, then each table with its totals, an empty line between tables', () => {
    const text = csvOf(
      {
        title: 'Venduto',
        header: [{ label: 'Periodo', value: '01/11 – 30/11' }],
        tables: [
          {
            title: 'Per giorno',
            columns: ['Giorno', 'Venduto'],
            rows: [['01/11', { kind: 'amount', value: 1830.5 }]],
            totals: ['Totale', { kind: 'amount', value: 1830.5 }],
          },
          { title: 'Classi', columns: ['Classe'], rows: [] },
        ],
      },
      ',',
    );
    expect(linesOf(text)).toEqual([
      '"Venduto"',
      '"Periodo";"01/11 – 30/11"',
      '',
      '"Per giorno"',
      '"Giorno";"Venduto"',
      '"01/11";1830,50',
      '"Totale";1830,50',
      '',
      '"Classi"',
      '"Classe"',
    ]);
  });

  it('writes the numbers plain, by kind, in the decimal separator, with no minus zero', () => {
    expect(
      rowOf(
        { kind: 'amount', value: 1234567.891 },
        { kind: 'count', value: 12.4 },
        { kind: 'quantity', value: 1.5 },
        { kind: 'quantity', value: 2 },
        { kind: 'quantity', value: 0.1234 },
        { kind: 'amount', value: -0.001 },
        { kind: 'count', value: -0.2 },
        { kind: 'amount', value: -3 },
        { kind: 'amount', value: null },
      ),
    ).toBe('1234567,89;12;1,5;2;0,123;0,00;0;-3,00;');
  });

  it('quotes the texts, doubles their quotes and neutralizes what reads as a formula', () => {
    expect(
      rowOf('Caffè "speciale"', '=SUM(A1)', '+39', '-5', '@x', ' =x', '\tx', "'=x", 'a-b'),
    ).toBe(`"Caffè ""speciale""";"'=SUM(A1)";"'+39";"'-5";"'@x";"' =x";"'\tx";"''=x";"a-b"`);
  });

  it('writes the decimals with the separator it is given', () => {
    const text = csvOf(
      {
        title: 'T',
        header: [],
        tables: [{ title: 'S', columns: [], rows: [[{ kind: 'amount', value: 1.5 }]] }],
      },
      '.',
    );
    expect(linesOf(text)[4]).toBe('1.50');
  });
});

describe('fileNameOf', () => {
  it('names the file after the title, with no accents, and the period when known', () => {
    expect(fileNameOf('Più venduti: città & più', 'csv')).toBe('piu-venduti-citta-piu.csv');
    expect(
      fileNameOf(' Venduto per giorno ', 'csv', { from: '2026-11-01', to: '2026-11-30' }),
    ).toBe('venduto-per-giorno-2026-11-01_2026-11-30.csv');
  });

  it('falls back to stats for a title with no letter or digit', () => {
    expect(fileNameOf('— ? —', 'pdf')).toBe('stats.pdf');
    expect(fileNameOf('', 'csv', null)).toBe('stats.csv');
  });
});
