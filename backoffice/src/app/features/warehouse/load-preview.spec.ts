import { NO_TRACKED } from './tracking.types';
import { LoadPreview, LoadPreviewLine, previewDateTime, previewLines, productLabel } from './load-preview';

const line = (overrides: Partial<LoadPreviewLine> = {}): LoadPreviewLine => ({
  index: 0,
  description: 'Birra chiara 33cl',
  quantity: 24,
  unit: 'PZ',
  price: 1.2,
  tax: 22,
  discount1: 10,
  supplierCode: 'BC33',
  supplierName: 'Birra chiara 33cl',
  barcode: null,
  productId: 'p1',
  product: { code: 'P1', name: 'Birra' },
  matchedBy: 'supplierCode',
  ambiguous: false,
  ...overrides,
});

describe('load preview', () => {
  it('gives the date and time field noon of the day of the invoice', () => {
    expect(previewDateTime({ date: '2026-12-03' } as LoadPreview)).toBe('2026-12-03T12:00');
    expect(previewDateTime({ date: '2026-12-03T00:00:00.000Z' } as LoadPreview)).toBe('2026-12-03T12:00');
  });

  it('labels a product with its name and code, or with what it has', () => {
    expect(productLabel(line())).toBe('Birra (P1)');
    expect(productLabel(line({ product: { code: null, name: 'Birra' } }))).toBe('Birra');
    expect(productLabel(line({ product: { code: '', name: 'Birra' } }))).toBe('Birra');
    expect(productLabel(line({ product: { code: 'P1', name: null } }))).toBe('P1');
    expect(productLabel(line({ product: null }))).toBe('');
  });

  it('turns the matched lines into lines of the form, with numbers as text', () => {
    expect(previewLines([line()], 5)).toEqual([
      {
        key: 5,
        productId: 'p1',
        label: 'Birra (P1)',
        quantity: '24',
        price: '1.2',
        tax: '22',
        discount1: '10',
        discount2: '',
        discount3: '',
        supplierCode: 'BC33',
        supplierName: 'Birra chiara 33cl',
        tracked: NO_TRACKED,
      },
    ]);
  });

  it('leaves the product of an unmatched line to the user, and keeps what the supplier wrote', () => {
    const [first, second] = previewLines([line({ productId: null, product: null, discount1: 0, supplierCode: null, supplierName: null, description: 'x'.repeat(250) }), line({ index: 1 })], 1);
    expect(first).toMatchObject({ key: 1, productId: '', label: '', discount1: '', supplierCode: '', supplierName: 'x'.repeat(200) });
    expect(second.key).toBe(2);
  });
});
