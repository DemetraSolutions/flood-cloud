import { alertTone, productLabel, stockAlert, StockRow } from './stock.types';

const row = (overrides: Partial<StockRow> = {}): StockRow => ({
  id: 'p1',
  name: 'Birra',
  code: 'B1',
  barcode: null,
  loadUnit: 'cs',
  saleUnit: 'pz',
  ratio: 24,
  min: 5,
  max: 50,
  quantityLoad: 10,
  quantitySale: 240,
  unitCost: 2,
  value: 20,
  anomaly: false,
  ...overrides,
});

describe('stockAlert', () => {
  it('marks a stock that is not a number, whatever else the row says', () => {
    expect(stockAlert(row({ anomaly: true, quantityLoad: null, quantitySale: null, value: null }))).toBe('anomaly');
    expect(stockAlert(row({ quantityLoad: null }))).toBe('anomaly');
  });

  it('marks a negative stock', () => {
    expect(stockAlert(row({ quantityLoad: -1 }))).toBe('negative');
  });

  it('marks a stock below the minimum, but never one without a minimum', () => {
    expect(stockAlert(row({ quantityLoad: 4 }))).toBe('belowMin');
    expect(stockAlert(row({ quantityLoad: 4, min: null }))).toBeNull();
  });

  it('leaves an ordinary row unmarked, the minimum itself being fine', () => {
    expect(stockAlert(row())).toBeNull();
    expect(stockAlert(row({ quantityLoad: 5 }))).toBeNull();
  });
});

describe('alertTone', () => {
  it('warns for the minimum and is dangerous for the other alerts', () => {
    expect(alertTone('belowMin')).toBe('warning');
    expect(alertTone('negative')).toBe('danger');
    expect(alertTone('anomaly')).toBe('danger');
  });
});

describe('productLabel', () => {
  it('takes the name, else the code, else nothing', () => {
    expect(productLabel({ name: 'Birra', code: 'B1' })).toBe('Birra');
    expect(productLabel({ name: null, code: 'B1' })).toBe('B1');
    expect(productLabel({ name: null, code: null })).toBeNull();
  });
});
