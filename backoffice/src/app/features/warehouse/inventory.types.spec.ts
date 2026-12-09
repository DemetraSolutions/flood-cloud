import {
  chunks,
  COUNT_FILTERS,
  INVENTORY_STATES,
  inventoryRoute,
  isInventoryState,
  isWorking,
  parseCount,
  productName,
  stateKey,
  stateTone,
} from './inventory.types';

describe('inventory types', () => {
  it('recognizes the states and names them', () => {
    expect(INVENTORY_STATES.every((state) => isInventoryState(state))).toBe(true);
    expect(isInventoryState('toString')).toBe(false);
    expect(stateKey('failed')).toBe('WAREHOUSE.INVENTORY.STATE.FAILED');
    expect(COUNT_FILTERS).toEqual(['all', 'counted', 'uncounted']);
  });

  it('gives each state a tone and says which one is working', () => {
    expect(INVENTORY_STATES.map((state) => stateTone(state))).toEqual(['info', 'warning', 'success', 'neutral', 'danger']);
    expect(isWorking('confirming')).toBe(true);
    expect(isWorking('open')).toBe(false);
  });

  it('names a product in the language, else the first one, else nothing', () => {
    expect(productName('Birra', 'it')).toBe('Birra');
    expect(productName(null, 'it')).toBeNull();
    expect(productName({ it: 'Birra', en: 'Beer' }, 'en')).toBe('Beer');
    expect(productName({ it: 'Birra', en: 'Beer' }, 'de')).toBe('Birra');
    expect(productName({ it: 'Birra' }, null)).toBe('Birra');
    expect(productName({}, 'it')).toBeNull();
  });

  it('builds the path of a page', () => {
    expect(inventoryRoute('g1')).toEqual(['/groups', 'g1', 'warehouse', 'inventories']);
    expect(inventoryRoute('g1', 'new')).toEqual(['/groups', 'g1', 'warehouse', 'inventories', 'new']);
  });

  it('reads the quantity typed', () => {
    expect(parseCount('')).toBeNull();
    expect(parseCount('  ')).toBeNull();
    expect(parseCount('12')).toBe(12);
    expect(parseCount('1,5')).toBe(1.5);
    expect(parseCount('0.000001')).toBe(0.000001);
    expect(parseCount('-1')).toBeUndefined();
    expect(parseCount('1.1234567')).toBeUndefined();
    expect(parseCount('abc')).toBeUndefined();
  });

  it('cuts a list in blocks', () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 2)).toEqual([]);
  });
});
