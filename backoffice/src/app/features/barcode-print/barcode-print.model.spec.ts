import { Product } from '../products/product.types';
import {
  formatLabelAmount,
  gs1LabelWidth,
  LABEL_FORMATS,
  labelFormatOf,
  labelName,
  labelPrices,
  MAX_COPIES,
  parseCopies,
  PRINT_KINDS,
} from './barcode-print.model';

function product(overrides: Partial<Product> = {}): Product {
  return {
    name: { it: 'Pizza <b>Margherita</b>', en: 'Margherita' },
    code: 'PZ-1',
    prices: [
      { id: 'p1', priceListId: 'l1', currency: 'EUR', gross: 12.5, discount: null },
      { id: 'p2', priceListId: 'l2', currency: 'EUR', gross: 10, discount: 10 },
      { id: 'p3', priceListId: 'l3', currency: 'EUR', gross: null, discount: null },
      { id: 'p4', priceListId: null, currency: null, gross: 3, discount: 0 },
    ],
    ...overrides,
  } as unknown as Product;
}

describe('formats', () => {
  it('has the sizes of the three prints of the legacy backoffice', () => {
    expect(PRINT_KINDS).toEqual(['product-code', 'product-label', 'user-code', 'lot-code', 'lot-gs1']);
    expect(LABEL_FORMATS['product-code']).toMatchObject({ width: 62, height: 30 });
    expect(LABEL_FORMATS['product-label']).toMatchObject({ width: 124, height: 30 });
    expect(LABEL_FORMATS['user-code']).toMatchObject({ width: 90, height: 36 });
  });

  it('has the sizes of the two labels of a lot', () => {
    expect(LABEL_FORMATS['lot-code']).toMatchObject({ width: 62, height: 30 });
    expect(LABEL_FORMATS['lot-gs1']).toMatchObject({ width: 100, height: 30, moduleWidth: 0.25 });
  });

  it('keeps the format of a kind, or changes only its width', () => {
    expect(labelFormatOf('lot-gs1', null)).toBe(LABEL_FORMATS['lot-gs1']);
    expect(labelFormatOf('lot-gs1', 62)).toEqual({ ...LABEL_FORMATS['lot-gs1'], width: 62 });
  });
});

describe('gs1LabelWidth', () => {
  it('picks the narrowest paper the symbol fits, with 2 mm of margin on each side', () => {
    // 58 mm of content at 0.25 mm per module: 232 modules fit on 62 mm, 233 do not.
    expect(gs1LabelWidth(232)).toBe(62);
    expect(gs1LabelWidth(233)).toBe(100);
    // 96 mm of content: 384 modules fit on 100 mm, 385 do not.
    expect(gs1LabelWidth(384)).toBe(100);
    expect(gs1LabelWidth(385)).toBeNull();
  });
});

describe('parseCopies', () => {
  it('accepts the whole numbers from 1 to 100', () => {
    expect(parseCopies('1')).toBe(1);
    expect(parseCopies(' 25 ')).toBe(25);
    expect(parseCopies(String(MAX_COPIES))).toBe(100);
    expect(parseCopies('007')).toBe(7);
  });

  it('refuses anything else', () => {
    for (const text of ['', ' ', '0', '101', '1000', '-1', '1.5', '2,5', 'tre', '1e2', '+3']) {
      expect(parseCopies(text)).toBeNull();
    }
  });
});

describe('formatLabelAmount', () => {
  it('formats the amount in the currency', () => {
    expect(formatLabelAmount(12.5, 'EUR', 'it').replace(/\s/g, ' ')).toBe('12,50 €');
  });

  it('prints an unknown currency after the number instead of failing', () => {
    expect(formatLabelAmount(12.5, 'EU', 'it')).toBe('12.50 EU');
  });
});

describe('labelPrices', () => {
  it('lists the prices with tax, taking the discount off, with the name of the price list', () => {
    const names = new Map([['l1', 'Listino base']]);
    const prices = labelPrices(product(), names, 'it').map((price) => ({
      ...price,
      amount: price.amount.replace(/\s/g, ' '),
    }));
    expect(prices).toEqual([
      { value: '0', list: 'Listino base', amount: '12,50 €' },
      { value: '1', list: null, amount: '9,00 €' },
      { value: '3', list: null, amount: '3,00 €' },
    ]);
  });

  it('is empty for a product without prices', () => {
    expect(labelPrices(product({ prices: [] }), new Map(), 'it')).toEqual([]);
  });
});

describe('labelName', () => {
  it('uses the name in the language, then the first one, then the code', () => {
    expect(labelName(product(), 'it')).toBe('Pizza <b>Margherita</b>');
    expect(labelName(product({ name: { en: 'Margherita' } }), 'it')).toBe('Margherita');
    expect(labelName(product({ name: {} }), 'it')).toBe('PZ-1');
    expect(labelName(product({ name: {}, code: null }), 'it')).toBe('');
  });
});
