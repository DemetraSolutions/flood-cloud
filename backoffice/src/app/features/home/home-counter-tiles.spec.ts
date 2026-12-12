import { COUNTER_CAP, GROUP_TILES, groupTiles, platformTiles, TileContext } from './home-counter-tiles';
import { GroupCounters, PlatformCounters } from './home.types';

const t = (key: string, params?: Record<string, string | number>) =>
  params === undefined ? key : `${key} ${JSON.stringify(params)}`;

function context(can: readonly string[]): TileContext {
  return { can: (permission) => can.includes(permission), t, language: 'it' };
}

const PLATFORM: PlatformCounters = {
  groups: 1234,
  demoGroups: 12,
  companies: 20,
  places: 30,
  users: 40,
  fliteAccounts: 5,
  dealers: 3,
};

describe('platformTiles', () => {
  it('lists the counters in order, with the demo groups under the groups', () => {
    const tiles = platformTiles(
      PLATFORM,
      context(['groups:read', 'companies:read', 'places:read', 'users:read', 'flite:read', 'dealers:read']),
    );
    expect(tiles.map((tile) => [tile.id, tile.value, tile.link])).toEqual([
      ['groups', '1234', '/groups/list'],
      ['companies', '20', '/companies'],
      ['places', '30', '/places'],
      ['users', '40', '/users'],
      ['fliteAccounts', '5', '/flite'],
      ['dealers', '3', '/dealers'],
    ]);
    expect(tiles[0].note).toBe('HOME.COUNTERS.DEMO {"count":"12"}');
    expect(tiles[1].note).toBeNull();
  });

  it('gives no note without demo groups and no counter for a dealer, and links only what can be opened', () => {
    const tiles = platformTiles(
      { ...PLATFORM, demoGroups: 0, dealers: null },
      context(['groups:read']),
    );
    expect(tiles.map((tile) => tile.id)).not.toContain('dealers');
    expect(tiles[0].note).toBeNull();
    expect(tiles.map((tile) => tile.link)).toEqual(['/groups/list', null, null, null, null]);
  });
});

describe('groupTiles', () => {
  const counters: GroupCounters = {
    companies: 2,
    places: null,
    users: 3,
    products: COUNTER_CAP,
    contacts: null,
    capped: ['products'],
  };

  it('skips the counters that are null and shows a capped one as "over"', () => {
    const tiles = groupTiles(counters, 'g1', context(['companies:read', 'products:read']));
    expect(tiles.map((tile) => [tile.id, tile.value, tile.link])).toEqual([
      ['companies', '2', '/groups/g1/companies'],
      ['users', '3', null],
      ['products', 'HOME.COUNTERS.OVER {"value":"100.000"}', '/groups/g1/products'],
    ]);
  });

  it('has one tile for each list a group counts', () => {
    expect(GROUP_TILES.map((tile) => tile.id)).toEqual([
      'companies',
      'places',
      'users',
      'products',
      'contacts',
    ]);
  });
});
