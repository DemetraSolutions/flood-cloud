import { fileProblemKey, hasPassiveExtension, matchesOf, PASSIVE_MAX_BYTES } from './passive.types';

describe('passive invoice types', () => {
  it('accepts the extensions of a FatturaPA file whatever their case', () => {
    expect(hasPassiveExtension('IT01.xml')).toBe(true);
    expect(hasPassiveExtension('IT01.XML.P7M')).toBe(true);
    expect(hasPassiveExtension('IT01.pdf')).toBe(false);
    expect(hasPassiveExtension('IT01.p7m')).toBe(false);
  });

  it('names what is wrong with a file, or nothing', () => {
    expect(fileProblemKey({ name: 'a.pdf', size: 10 })).toBe('DOCUMENTS.PASSIVE.FILE_EXTENSION');
    expect(fileProblemKey({ name: 'a.xml', size: 0 })).toBe('DOCUMENTS.PASSIVE.FILE_EMPTY');
    expect(fileProblemKey({ name: 'a.xml', size: PASSIVE_MAX_BYTES + 1 })).toBe('DOCUMENTS.PASSIVE.FILE_TOO_LARGE');
    expect(fileProblemKey({ name: 'a.xml', size: PASSIVE_MAX_BYTES })).toBeNull();
  });

  it('sends one match for each line decided, a line without a product as free', () => {
    expect(
      matchesOf(
        new Map<number, string | null>([
          [0, 'p1'],
          [3, null],
        ]),
      ),
    ).toEqual([
      { line: 0, productId: 'p1' },
      { line: 3, productId: null },
    ]);
    expect(matchesOf(new Map())).toEqual([]);
  });
});
