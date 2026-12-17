import { SetupState } from '../product-categories/category-place-setup';
import { placeIdsOf, storageText } from './product-lot-places';

const READY: SetupState = {
  status: 'ready',
  setup: { stations: [], centers: [], storages: [{ id: 's1', name: 'Cella' }] },
};

describe('storageText', () => {
  const names = new Map([['p1', 'Centro']]);

  it('names the store and the storage', () => {
    expect(storageText(names, new Map([['p1', READY]]), { placeId: 'p1', storageId: 's1' })).toBe('Centro › Cella');
  });

  it('falls back to the ids while the names are not known or cannot be read', () => {
    expect(storageText(names, new Map(), { placeId: 'p1', storageId: 's1' })).toBe('Centro › s1');
    expect(storageText(names, new Map([['p1', { status: 'error' }]]), { placeId: 'p1', storageId: 's1' })).toBe('Centro › s1');
    expect(storageText(names, new Map([['p1', READY]]), { placeId: 'p2', storageId: 's9' })).toBe('p2 › s9');
    expect(storageText(names, new Map([['p1', READY]]), { placeId: 'p1', storageId: 's9' })).toBe('Centro › s9');
  });
});

describe('placeIdsOf', () => {
  it('lists each store once', () => {
    expect(
      placeIdsOf([
        { placeId: 'a', storageId: '1' },
        { placeId: 'a', storageId: '2' },
        { placeId: 'b', storageId: '1' },
      ]),
    ).toEqual(['a', 'b']);
  });
});
