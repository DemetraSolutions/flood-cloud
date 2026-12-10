import { TestBed } from '@angular/core/testing';
import {
  ALL_PERMISSIONS,
  GROUP_ID,
  IT,
  searchWorld,
  SearchWorld,
  WorldOptions,
} from '../../../testing/search';
import { SEARCH_ENTRIES } from './search-entries';

afterEach(() => TestBed.resetTestingModule());

const ids = (world: SearchWorld, query: string) => world.service.search(query).map((r) => r.id);
const visible = (world: SearchWorld) => world.service.entries().map((entry) => entry.id);

describe('SearchIndexService', () => {
  it('returns translated results with the resolved link, icon and kind', () => {
    const world = searchWorld();
    const [first] = world.service.search('statistiche di ieri');
    expect(first).toEqual({
      id: 'stats-dashboard-yesterday',
      label: 'Ieri',
      parentLabel: 'Statistiche › Dashboard',
      kind: 'tab',
      icon: 'layers',
      link: `/groups/${GROUP_ID}/stats`,
      queryParams: { tab: 'yesterday' },
    });
  });

  it('says where the function is for the entries that cannot open the exact place', () => {
    const world = searchWorld();
    const result = world.service.search('dove imposto i depositi')[0];
    expect(result).toMatchObject({
      id: 'place-tab-storages',
      label: 'Depositi',
      parentLabel: 'Punti vendita',
      hint: 'Si trova nella scheda di un punto vendita',
      link: `/groups/${GROUP_ID}/places`,
      queryParams: {},
    });
    expect(world.service.search('nuovo listino')[0].hint).toBe(
      'Apri la pagina e usa il pulsante «Nuovo»',
    );
  });

  it('limits the results', () => {
    const world = searchWorld();
    expect(world.service.search('prodotti', 2)).toHaveLength(2);
    expect(world.service.search('')).toEqual([]);
    expect(world.service.search('zzzqqq')).toEqual([]);
  });

  it('shows the entries of a page without a group a PSA has not chosen yet as cross-group links', () => {
    const world = searchWorld({ groupId: null });
    const found = (query: string) => world.service.search(query)[0];
    expect(found('utenti')).toMatchObject({ id: 'users', link: '/users' });
    expect(found('aziende')).toMatchObject({
      id: 'companies',
      link: '/companies',
      queryParams: {},
    });
    expect(found('punti vendita')).toMatchObject({ id: 'places', link: '/places' });
    expect(found('cestino')).toMatchObject({ id: 'trash', link: '/trash' });
    expect(found('gruppi eliminati')).toMatchObject({
      id: 'trash-groups',
      link: '/trash',
      queryParams: { tab: 'groups' },
    });
  });

  it('hides every entry that needs a working group while a PSA has none', () => {
    const world = searchWorld({ groupId: null });
    const hidden = world.service.entries().filter((entry) => entry.requiresGroup === true);
    expect(hidden).toEqual([]);
    expect(ids(world, 'nuovo prodotto')).not.toContain('products-new');
    expect(ids(world, 'prodotti')).not.toContain('products-list');
    // Without a group the cross-group trash has the deleted groups, with one it has not.
    expect(visible(world)).toContain('trash-groups');
    world.groupId.set(GROUP_ID);
    expect(visible(world)).not.toContain('trash-groups');
    expect(visible(world)).toContain('trash-products');
  });

  it('sends the pages of the group to the chooser, keeping what the user wanted, while it has none', () => {
    const world = searchWorld({ role: 'SA', groupId: null });
    expect(world.service.search('impostazioni del gruppo')[0]).toMatchObject({
      id: 'account-group',
      link: '/groups',
      queryParams: { to: 'settings' },
    });
  });

  it('gives a CA without products:update no creation of products, categories or brands', () => {
    const world = searchWorld({
      role: 'CA',
      permissions: ALL_PERMISSIONS.filter((p) => p !== 'products:update'),
    });
    for (const id of [
      'products-new',
      'services-new',
      'product-categories-new',
      'product-brands-new',
      'promotions-new',
      'attribute-groups-new',
    ]) {
      expect(visible(world)).not.toContain(id);
    }
    expect(visible(world)).toContain('products-list');
    expect(ids(world, 'nuovo prodotto')).not.toContain('products-new');
  });

  it.each(['CA', 'PA'] as const)(
    'gives a %s the attribute groups to read but never their creation, as the page does',
    (role) => {
      const world = searchWorld({ role });
      expect(visible(world)).toContain('product-attribute-groups');
      expect(visible(world)).not.toContain('attribute-groups-new');
    },
  );

  it.each(['PSA', 'D', 'SA'] as const)('lets a %s create attribute groups', (role) => {
    expect(visible(searchWorld({ role }))).toContain('attribute-groups-new');
  });

  it('hides the pages and tabs of a module that is off', () => {
    const world = searchWorld({ features: ['cash'] });
    expect(visible(world)).not.toContain('product-tab-stock');
    expect(visible(world)).not.toContain('services-list');
    expect(visible(world)).not.toContain('stats-tgm-wins');
    expect(visible(world)).toContain('product-departments-new');
    world.features.set(new Set(['warehouse']));
    expect(visible(world)).toContain('product-tab-stock');
    expect(visible(world)).not.toContain('product-departments-new');
    // The cash module hides the devices tab to those who are not PSA or dealers.
    world.features.set(new Set());
    expect(visible(world)).toContain('place-tab-devices');
    world.role.set('SA');
    expect(visible(world)).not.toContain('place-tab-devices');
    expect(ids(world, 'depositi')).not.toContain('product-tab-stock');
  });

  it('shows the MCP pages to a store administrator only', () => {
    const sa = searchWorld({ role: 'SA' });
    expect(ids(sa, 'token mcp')).toContain('profile-mcp-tokens');
    TestBed.resetTestingModule();
    const ca = searchWorld({ role: 'CA' });
    expect(visible(ca)).not.toContain('profile-mcp-tokens');
    expect(visible(ca)).not.toContain('profile-mcp-guide');
    expect(visible(ca)).toContain('profile-mcp-grants');
    expect(ids(ca, 'token mcp')).not.toContain('profile-mcp-tokens');
  });

  it('never finds a hidden entry, not even by its exact label', () => {
    const sa = searchWorld({ role: 'SA' });
    expect(ids(sa, 'Listino Tabacchi')).not.toContain('tobaccos');
    expect(ids(sa, 'Nuovo dealer')).not.toContain('dealers-new');
    expect(ids(sa, 'Attivazioni')).not.toContain('activations');
    expect(ids(sa, 'Fatturazione elettronica')).not.toContain('e-invoicing');
  });

  describe('the entries the context hides', () => {
    const worlds: [string, WorldOptions][] = [
      ['PSA', { role: 'PSA' }],
      ['D', { role: 'D' }],
      ['SA', { role: 'SA' }],
      ['CA', { role: 'CA' }],
      ['PA', { role: 'PA' }],
      ['PSA without permissions', { role: 'PSA', permissions: [] }],
      ['SA without permissions', { role: 'SA', permissions: [] }],
      ['CA without features', { role: 'CA', features: [] }],
      ['PSA without features', { role: 'PSA', features: [] }],
      ['PSA without a group', { role: 'PSA', groupId: null }],
      ['D without a group', { role: 'D', groupId: null }],
    ];

    /** The texts (label and keywords) of the entries a context hides, each with the entries it is a text of. */
    function hiddenTexts(options: WorldOptions) {
      const world = searchWorld(options);
      const shown = new Set(visible(world));
      const texts = new Map<string, string[]>();
      let count = 0;
      for (const entry of SEARCH_ENTRIES.filter((candidate) => !shown.has(candidate.id))) {
        for (const text of [IT.get(entry.labelKey)!, ...entry.keywords]) {
          count++;
          texts.set(text, [...(texts.get(text) ?? []), entry.id]);
        }
      }
      return { world, shown, texts, count };
    }

    // One test per context: each runs a full search of the index for every distinct text (hundreds
    // to more than a thousand), so all the contexts in a single test took seconds and ran out of
    // the time of a test on a busy machine.
    it.each(worlds)(
      'are never found by their label or by any of their keywords: %s',
      (_name, options) => {
        const { world, shown, texts } = hiddenTexts(options);
        expect(texts.size).toBeGreaterThan(0);
        const leaks: string[] = [];
        // Each distinct text is searched once (many entries share their words), and NO hidden entry may be among its results.
        for (const [text, owners] of texts) {
          for (const result of world.service.search(text, 1000)) {
            if (!shown.has(result.id)) {
              leaks.push(`"${text}" finds ${result.id} (a text of ${owners.join(', ')})`);
            }
          }
        }
        expect(leaks).toEqual([]);
      },
    );

    it('are checked on thousands of texts over the contexts', () => {
      let checked = 0;
      for (const [, options] of worlds) {
        TestBed.resetTestingModule();
        checked += hiddenTexts(options).count;
      }
      expect(checked).toBeGreaterThan(5000);
    });
  });

  describe('the conditions of the manual only', () => {
    const manualOnly = SEARCH_ENTRIES.filter((entry) => entry.manualOnly === true);

    it('count for the manual while the user may use them, and never for the search', () => {
      const world = searchWorld({ role: 'SA' });
      expect(manualOnly.length).toBeGreaterThan(0);
      for (const entry of manualOnly) {
        expect(world.service.manualEntryIds().has(entry.id), entry.id).toBe(true);
        expect(visible(world), entry.id).not.toContain(entry.id);
        expect(world.service.resolve(entry.id), entry.id).toBeUndefined();
      }
      // The searchable entries count for the manual too.
      expect(world.service.manualEntryIds().has('companies')).toBe(false);
      expect(world.service.manualEntryIds().has('account-companies')).toBe(true);
    });

    it('follow the permissions and the management of the permissions of the session', () => {
      const world = searchWorld({ role: 'CA', permissions: ['users:read', 'users:update'] });
      expect(world.service.manualEntryIds().has('users-update')).toBe(true);
      expect(world.service.manualEntryIds().has('users-permissions')).toBe(true);
      expect(world.service.manualEntryIds().has('users-trash')).toBe(false);
      world.managesPermissions.set(false);
      expect(world.service.manualEntryIds().has('users-permissions')).toBe(false);
      expect(world.service.manualEntryIds().has('users-update')).toBe(true);
      world.permissions.set(new Set(['users:read']));
      expect(world.service.manualEntryIds().has('users-update')).toBe(false);
      world.role.set(null);
      expect(world.service.manualEntryIds().has('users-update')).toBe(false);
    });

    // One test per context, as for the hidden entries: each searches the whole index hundreds of times.
    it.each<[string, WorldOptions]>([
      ['PSA', { role: 'PSA' }],
      ['SA', { role: 'SA' }],
      ['PSA without a group', { role: 'PSA', groupId: null }],
    ])(
      'are never found, not even by their label or by the words of the page they stand for: %s',
      (_name, options) => {
        const world = searchWorld(options);
        const manualIds = new Set(manualOnly.map((entry) => entry.id));
        // The words of the manual-only entries and of the pages they stand for, each searched once: none of the entries may be found.
        const texts = new Set<string>();
        for (const entry of manualOnly) {
          texts.add(IT.get(entry.labelKey)!);
          for (const candidate of SEARCH_ENTRIES) {
            if (
              candidate.manualOnly !== true &&
              candidate.groupPath !== undefined &&
              candidate.groupPath === entry.groupPath
            ) {
              texts.add(IT.get(candidate.labelKey)!);
              candidate.keywords.forEach((keyword) => texts.add(keyword));
            }
          }
        }
        const leaks: string[] = [];
        for (const text of texts) {
          for (const result of world.service.search(text, 1000)) {
            if (manualIds.has(result.id)) {
              leaks.push(`"${text}" finds ${result.id}`);
            }
          }
        }
        expect(leaks).toEqual([]);
      },
    );
  });

  it('shows nothing to a user who is not signed in', () => {
    const world = searchWorld();
    world.role.set(null);
    world.permissions.set(new Set());
    const names = visible(world);
    // Only what needs no permission, role or feature: home.
    expect(names).toContain('home');
    expect(names).not.toContain('products-list');
    expect(names).not.toContain('profile');
  });

  it('reacts to changes of permissions, features, group and language without a reload', () => {
    const world = searchWorld({ role: 'CA', permissions: ['products:read'], features: [] });
    expect(ids(world, 'prodotti')).toContain('products-list');
    expect(ids(world, 'nuovo prodotto')).not.toContain('products-new');
    world.permissions.set(new Set(['products:read', 'products:update']));
    expect(ids(world, 'nuovo prodotto')[0]).toBe('products-new');
    world.permissions.set(new Set());
    expect(ids(world, 'prodotti')).not.toContain('products-list');
    world.permissions.set(new Set(['products:read']));
    expect(world.service.search('prodotti')[0].link).toBe(`/groups/${GROUP_ID}/products`);
    world.groupId.set('665f1c2e9b1d4a0012ab34ff');
    expect(world.service.search('prodotti')[0].link).toBe(
      '/groups/665f1c2e9b1d4a0012ab34ff/products',
    );
    world.language.update((value) => value + 1);
    expect(ids(world, 'prodotti')).toContain('products-list');
  });

  it('resolves an entry to its link for the working group, only while it is visible', () => {
    const world = searchWorld({ role: 'CA', permissions: ['products:read'], features: [] });
    expect(world.service.resolve('products-list')).toMatchObject({
      id: 'products-list',
      link: `/groups/${GROUP_ID}/products`,
    });
    world.groupId.set('665f1c2e9b1d4a0012ab34ff');
    expect(world.service.resolve('products-list')?.link).toBe(
      '/groups/665f1c2e9b1d4a0012ab34ff/products',
    );
    // A hidden entry and an unknown one look the same.
    expect(world.service.resolve('products-new')).toBeUndefined();
    expect(world.service.resolve('no-such-entry')).toBeUndefined();
  });
});
