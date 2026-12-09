import { fakeMovementDetail, fakeMovementLine } from '../../../testing/warehouse';
import {
  canCancel,
  isLoadType,
  isMovementOrigin,
  isMovementType,
  lineName,
  MOVEMENT_TYPES,
  originKey,
  ruleTypeOf,
  typeKey,
  typeTone,
  warehouseRoute,
} from './warehouse.types';

describe('movement types and origins', () => {
  it('recognizes the eight types and the four origins', () => {
    for (const type of MOVEMENT_TYPES) {
      expect(isMovementType(type)).toBe(true);
    }
    expect(isMovementType('X')).toBe(false);
    expect(isMovementOrigin('sale')).toBe(true);
    expect(isMovementOrigin('legacy')).toBe(true);
    expect(isMovementOrigin('other')).toBe(false);
  });

  it('gives each type its label key, and "other" to the unknown', () => {
    expect(typeKey('LP')).toBe('WAREHOUSE.TYPE.LP');
    expect(typeKey('X')).toBe('WAREHOUSE.TYPE.OTHER');
    expect(typeKey(null)).toBe('WAREHOUSE.TYPE.OTHER');
  });

  it('tones loads as success, unloads as warning, the rest as neutral', () => {
    expect(typeTone('L')).toBe('success');
    expect(typeTone('DT')).toBe('warning');
    expect(typeTone('X')).toBe('neutral');
    expect(typeTone(null)).toBe('neutral');
  });

  it('tells the load types and the kind of rule they go with', () => {
    expect(isLoadType('LC')).toBe(true);
    expect(isLoadType('DC')).toBe(false);
    expect(isLoadType(null)).toBe(false);
    expect(ruleTypeOf('LT')).toBe('L');
    expect(ruleTypeOf('D')).toBe('D');
  });

  it('builds the origin key and the route', () => {
    expect(originKey('document')).toBe('WAREHOUSE.ORIGIN.DOCUMENT');
    expect(warehouseRoute('g1', 'movements', 'x')).toEqual(['/groups', 'g1', 'warehouse', 'movements', 'x']);
    expect(warehouseRoute('g1')).toEqual(['/groups', 'g1', 'warehouse']);
  });
});

describe('lineName', () => {
  const product = (name: string | Record<string, string> | null) => ({ ...fakeMovementLine().product, name });

  it('prefers the name the line was written with', () => {
    expect(lineName(fakeMovementLine({ name: 'Mio' }), 'it')).toBe('Mio');
  });

  it('uses a plain or missing product name', () => {
    expect(lineName(fakeMovementLine({ product: product('Birra') }), 'it')).toBe('Birra');
    expect(lineName(fakeMovementLine({ product: product(null) }), 'it')).toBeNull();
  });

  it('picks the language of the user, else the first language', () => {
    const line = fakeMovementLine({ product: product({ it: 'Birra', en: 'Beer' }) });
    expect(lineName(line, 'en')).toBe('Beer');
    expect(lineName(line, 'fr')).toBe('Birra');
    expect(lineName(line, null)).toBe('Birra');
    expect(lineName(fakeMovementLine({ product: product({}) }), 'it')).toBeNull();
  });
});

describe('canCancel', () => {
  it('allows only a manual, live, non-reversal movement to a writer', () => {
    expect(canCancel(fakeMovementDetail(), true)).toBe(true);
    expect(canCancel(fakeMovementDetail(), false)).toBe(false);
    expect(canCancel(fakeMovementDetail({ origin: { kind: 'sale', saleId: 's', documentId: null } }), true)).toBe(false);
    expect(canCancel(fakeMovementDetail({ canceled: true }), true)).toBe(false);
    expect(canCancel(fakeMovementDetail({ reversalOf: 'm' }), true)).toBe(false);
  });
});
