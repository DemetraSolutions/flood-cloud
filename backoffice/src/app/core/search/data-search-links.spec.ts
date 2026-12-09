import { Role } from '../session/session.types';
import {
  DATA_ICONS,
  DataLinkContext,
  dataIcon,
  DATA_SECTION_KEYS,
  resolveDataLink,
  seeAllLink,
} from './data-search-links';
import {
  DATA_SEARCH_TYPES,
  DataSearchFamily,
  DataSearchItem,
  DataSearchSection,
  DataSearchType,
} from './data-search.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const OTHER_GROUP = '665f1c2e9b1d4a0012ab34a2';
const ID = '665f1c2e9b1d4a0012ab34f1';

function context(
  options: {
    role?: Role;
    groupId?: string | null;
    permissions?: readonly string[];
    features?: readonly string[];
  } = {},
): DataLinkContext {
  const {
    role = 'PSA',
    groupId = GROUP,
    permissions,
    features = ['services', 'productsVariants', 'tobaccosGamesMonopoly'],
  } = options;
  return {
    groupId,
    access: {
      can: (permission) => permissions === undefined || permissions.includes(permission),
      hasFeature: (feature) => features.includes(feature),
      role,
      hasGroup: groupId !== null,
    },
  };
}

function item(extra: Partial<DataSearchItem> = {}): DataSearchItem {
  return { id: ID, title: 'Name', subtitle: null, match: 'name', ...extra };
}

describe('resolveDataLink', () => {
  it.each([
    ['products', 'products'],
    ['services', 'services'],
    ['modifiers', 'product-modifiers'],
    ['tgm', 'tobacco-products'],
  ] as const)('opens a product of the family %s on the page of that family', (family, segment) => {
    expect(resolveDataLink('products', item({ family }), context())).toEqual({
      link: `/groups/${GROUP}/${segment}/${ID}`,
      queryParams: {},
    });
  });

  it('hides a product of a family whose module is off, or without the read permission', () => {
    expect(
      resolveDataLink('products', item({ family: 'services' }), context({ features: [] })),
    ).toBeNull();
    expect(
      resolveDataLink('products', item({ family: 'products' }), context({ permissions: [] })),
    ).toBeNull();
    expect(
      resolveDataLink('products', item({ family: 'products' }), context({ features: [] })),
    ).not.toBeNull();
  });

  it('hides a product without a family', () => {
    expect(resolveDataLink('products', item(), context())).toBeNull();
  });

  it.each(['constructor', 'toString', 'unknown'])(
    'hides a product of the unknown family %s sent by the server',
    (family) => {
      const unknown = item({ family: family as DataSearchFamily });
      expect(resolveDataLink('products', unknown, context())).toBeNull();
      expect(dataIcon('products', unknown)).toBe(DATA_ICONS.products);
      expect(seeAllLink(section('products', true, [unknown]), 'bar', context())).toBeNull();
    },
  );

  it('gives the plain record link for the POS tab of a user (it depends on the role found)', () => {
    expect(resolveDataLink('users', item(), context({ features: ['cash'] }), 'pos')).toEqual({
      link: `/groups/${GROUP}/users/${ID}`,
      queryParams: {},
    });
  });

  it.each([
    ['contacts', `/groups/${GROUP}/contacts/${ID}`],
    ['fidelityCards', `/groups/${GROUP}/fidelity/cards/${ID}`],
    ['companies', `/groups/${GROUP}/companies/${ID}`],
    ['places', `/groups/${GROUP}/places/${ID}`],
    ['users', `/groups/${GROUP}/users/${ID}`],
  ] as const)('opens a %s record of the working group', (type, link) => {
    expect(resolveDataLink(type, item(), context())).toEqual({ link, queryParams: {} });
  });

  it.each([
    ['contacts', 'contacts:read'],
    ['fidelityCards', 'fidelity:read'],
    ['companies', 'companies:read'],
    ['places', 'places:read'],
    ['users', 'users:read'],
    ['groups', 'groups:read'],
    ['dealers', 'dealers:read'],
  ] as const)('hides a %s record without %s', (type, permission) => {
    const list = context({ groupId: type === 'groups' || type === 'dealers' ? null : GROUP });
    const all = (granted: boolean) => ({
      ...list,
      access: { ...list.access, can: (p: string) => granted || p !== permission },
    });
    expect(resolveDataLink(type, item({ groupId: GROUP }), all(false))).toBeNull();
    expect(resolveDataLink(type, item({ groupId: GROUP }), all(true))).not.toBeNull();
  });

  it('opens the records across groups with the group of the item', () => {
    const across = context({ groupId: null });
    expect(resolveDataLink('companies', item({ groupId: OTHER_GROUP }), across)?.link).toBe(
      `/groups/${OTHER_GROUP}/companies/${ID}`,
    );
    expect(resolveDataLink('places', item({ groupId: OTHER_GROUP }), across)?.link).toBe(
      `/groups/${OTHER_GROUP}/places/${ID}`,
    );
    expect(resolveDataLink('users', item({ groupId: OTHER_GROUP }), across)?.link).toBe(
      `/groups/${OTHER_GROUP}/users/${ID}`,
    );
    expect(resolveDataLink('groups', item(), across)?.link).toBe(`/groups/${ID}/settings`);
    expect(resolveDataLink('dealers', item(), across)?.link).toBe(`/dealers/${ID}`);
  });

  it('opens a platform user (no group) only for a PSA', () => {
    const platform = item({ groupId: null });
    expect(resolveDataLink('users', platform, context({ groupId: null }))?.link).toBe(
      `/platform/users/${ID}`,
    );
    expect(resolveDataLink('users', platform, context({ groupId: null, role: 'D' }))).toBeNull();
  });

  it('hides a record across groups that has no valid group', () => {
    const across = context({ groupId: null });
    expect(resolveDataLink('companies', item(), across)).toBeNull();
    expect(resolveDataLink('users', item(), across)).toBeNull();
    expect(resolveDataLink('places', item({ groupId: 'x/../y' }), across)).toBeNull();
  });

  it('shows the groups to a PSA or dealer only and the dealers to a PSA only', () => {
    const across = (role: Role) => context({ groupId: null, role });
    expect(resolveDataLink('groups', item(), across('D'))).not.toBeNull();
    expect(resolveDataLink('groups', item(), across('SA'))).toBeNull();
    expect(resolveDataLink('dealers', item(), across('D'))).toBeNull();
  });

  it('keeps each type to the scope that has its page', () => {
    // Group data need a working group; groups and dealers need none.
    expect(resolveDataLink('contacts', item(), context({ groupId: null }))).toBeNull();
    expect(resolveDataLink('groups', item(), context())).toBeNull();
    expect(resolveDataLink('dealers', item(), context())).toBeNull();
  });

  it('never builds a link from an id that is not a record id', () => {
    expect(resolveDataLink('contacts', item({ id: '../admin' }), context())).toBeNull();
  });
});

function section(
  type: DataSearchType,
  more: boolean,
  items: DataSearchItem[] = [item()],
): DataSearchSection {
  return { type, more, items };
}

describe('seeAllLink', () => {
  it('offers nothing unless the section has more results', () => {
    expect(seeAllLink(section('places', false), 'bar', context())).toBeNull();
  });

  it.each([
    ['contacts', `/groups/${GROUP}/contacts`, { kind: 'all', q: 'bar' }],
    ['fidelityCards', `/groups/${GROUP}/fidelity/cards`, { q: 'bar' }],
    ['companies', `/groups/${GROUP}/companies`, { q: 'bar' }],
    ['places', `/groups/${GROUP}/places`, { q: 'bar' }],
    ['users', `/groups/${GROUP}/users`, { q: 'bar' }],
  ] as const)('opens the list of %s with the text in its search', (type, link, queryParams) => {
    expect(seeAllLink(section(type, true), 'bar', context())).toEqual({ link, queryParams });
  });

  it('opens the lists across groups when no group is working', () => {
    const across = context({ groupId: null });
    expect(seeAllLink(section('companies', true), 'bar', across)?.link).toBe('/companies');
    expect(seeAllLink(section('places', true), 'bar', across)?.link).toBe('/places');
    expect(seeAllLink(section('users', true), 'bar', across)?.link).toBe('/users');
    expect(seeAllLink(section('groups', true), 'bar', across)?.link).toBe('/groups/list');
    expect(seeAllLink(section('dealers', true), 'bar', across)?.link).toBe('/dealers');
  });

  it('offers the list of the family when every product shown is of that family', () => {
    const services = section('products', true, [
      item({ family: 'services' }),
      item({ family: 'services' }),
    ]);
    expect(seeAllLink(services, 'caffè', context())).toEqual({
      link: `/groups/${GROUP}/services`,
      queryParams: { q: 'caffè' },
    });
  });

  it('offers no list of products when the products shown are of different families', () => {
    const mixed = section('products', true, [
      item({ family: 'services' }),
      item({ family: 'products' }),
    ]);
    expect(seeAllLink(mixed, 'caffè', context())).toBeNull();
  });

  it('offers no list of products without a family, a group or the right to open it', () => {
    expect(seeAllLink(section('products', true, [item()]), 'bar', context())).toBeNull();
    expect(seeAllLink(section('products', true, []), 'bar', context())).toBeNull();
    expect(
      seeAllLink(
        section('products', true, [item({ family: 'products' })]),
        'bar',
        context({ groupId: null }),
      ),
    ).toBeNull();
    expect(
      seeAllLink(
        section('products', true, [item({ family: 'services' })]),
        'bar',
        context({ features: [] }),
      ),
    ).toBeNull();
  });

  it('offers no list the user cannot open', () => {
    expect(seeAllLink(section('places', true), 'bar', context({ permissions: [] }))).toBeNull();
    expect(
      seeAllLink(section('groups', true), 'bar', context({ groupId: null, role: 'SA' })),
    ).toBeNull();
  });
});

describe('icons and headings', () => {
  it('has a heading and an icon for every type', () => {
    for (const type of DATA_SEARCH_TYPES) {
      expect(DATA_SECTION_KEYS[type]).toMatch(/^SEARCH\.BOX\.SECTION\./);
      expect(dataIcon(type, item())).toBe(DATA_ICONS[type]);
    }
  });

  it('draws a product with the icon of its family', () => {
    const icons = (['products', 'services', 'modifiers', 'tgm'] as DataSearchFamily[]).map(
      (family) => dataIcon('products', item({ family })),
    );
    expect(new Set(icons).size).toBe(4);
  });
});

describe('resolveDataLink with a tab', () => {
  const place = (extra: Partial<DataSearchItem> = {}) => item(extra);

  it.each([
    ['places', 'storages', 'depositi', 'PLACES.SECTION.STORAGES'],
    ['places', 'openingHours', 'hours', 'PLACES.SECTION.OPENING_HOURS'],
    ['places', 'printStations', 'print-stations', 'PLACES.SECTION.PRINT_STATIONS'],
    ['companies', 'eInvoicing', 'e-invoicing', 'COMPANIES.SECTION.E_INVOICING'],
    ['companies', 'mealVoucherIssuers', 'meal-vouchers', 'COMPANIES.SECTION.MEAL_VOUCHERS'],
  ] as const)('opens the %s tab %s on its route', (type, tab, path, tabKey) => {
    const segment = type === 'places' ? 'places' : 'companies';
    const expectedPath = path === 'depositi' ? 'storages' : path;
    expect(resolveDataLink(type, place(), context(), tab)).toEqual({
      link: `/groups/${GROUP}/${segment}/${ID}/${expectedPath}`,
      queryParams: {},
      tabKey,
    });
  });

  it.each([
    ['contacts', 'fidelity', 'CONTACTS.SECTION.FIDELITY'],
    ['users', 'shifts', 'USERS.SECTION.SHIFTS'],
  ] as const)('opens the %s tab %s with the tab query parameter', (type, tab, tabKey) => {
    expect(resolveDataLink(type, item(), context(), tab)).toEqual({
      link: `/groups/${GROUP}/${type}/${ID}`,
      queryParams: { tab },
      tabKey,
    });
  });

  it('opens a tab of a product of its family, in the full view', () => {
    expect(resolveDataLink('products', item({ family: 'tgm' }), context(), 'prices')).toEqual({
      link: `/groups/${GROUP}/tobacco-products/${ID}`,
      queryParams: { tab: 'prices', view: 'full' },
      tabKey: 'PRODUCTS.SECTION.PRICES',
    });
  });

  it('gives the record link when the family does not have the tab', () => {
    const record = { link: `/groups/${GROUP}/services/${ID}`, queryParams: {} };
    expect(resolveDataLink('products', item({ family: 'services' }), context(), 'stock')).toEqual(
      record,
    );
    expect(
      resolveDataLink('products', item({ family: 'modifiers' }), context(), 'variants'),
    ).toEqual({ link: `/groups/${GROUP}/product-modifiers/${ID}`, queryParams: {} });
    expect(
      resolveDataLink('products', item({ family: 'modifiers' }), context(), 'barcodes'),
    ).toMatchObject({ queryParams: { tab: 'barcodes' } });
  });

  it('gives the record link when the module of the tab is off for the group', () => {
    const record = { link: `/groups/${GROUP}/places/${ID}`, queryParams: {} };
    expect(
      resolveDataLink('places', place(), context({ role: 'SA', features: [] }), 'rooms'),
    ).toEqual(record);
    expect(
      resolveDataLink('places', place(), context({ role: 'SA', features: ['rooms'] }), 'rooms'),
    ).toMatchObject({ link: `${record.link}/rooms` });
    expect(
      resolveDataLink('products', item({ family: 'products' }), context({ features: [] }), 'stock'),
    ).toEqual({ link: `/groups/${GROUP}/products/${ID}`, queryParams: {} });
  });

  it.each(['PSA', 'D'] as const)(
    'opens a tab the module of which is off to the role %s',
    (role) => {
      expect(
        resolveDataLink('places', place(), context({ role, features: [] }), 'devices'),
      ).toMatchObject({ link: `/groups/${GROUP}/places/${ID}/devices` });
      // A tab that is not skipped by the privileged roles keeps its module.
      expect(
        resolveDataLink('companies', place(), context({ role, features: [] }), 'media'),
      ).toEqual({ link: `/groups/${GROUP}/companies/${ID}`, queryParams: {} });
    },
  );

  it('gives the record link when the user lacks the permission of the tab', () => {
    const permissions = ['contacts:read'];
    expect(resolveDataLink('contacts', item(), context({ permissions }), 'purchases')).toEqual({
      link: `/groups/${GROUP}/contacts/${ID}`,
      queryParams: {},
    });
    expect(
      resolveDataLink(
        'contacts',
        item(),
        context({ permissions: [...permissions, 'sales:read'] }),
        'purchases',
      ),
    ).toMatchObject({ queryParams: { tab: 'purchases' } });
  });

  it('gives the record link for a tab the type does not have, or for a type without tabs', () => {
    expect(resolveDataLink('places', place(), context(), 'nothing')).toEqual({
      link: `/groups/${GROUP}/places/${ID}`,
      queryParams: {},
    });
    expect(resolveDataLink('groups', item(), context({ groupId: null }), 'settings')).toEqual({
      link: `/groups/${ID}/settings`,
      queryParams: {},
    });
    expect(resolveDataLink('fidelityCards', item(), context(), 'storages')).toEqual({
      link: `/groups/${GROUP}/fidelity/cards/${ID}`,
      queryParams: {},
    });
  });

  it('opens the tab of a record found across groups in the group of the record', () => {
    expect(
      resolveDataLink(
        'places',
        place({ groupId: OTHER_GROUP }),
        context({ groupId: null }),
        'storages',
      ),
    ).toMatchObject({ link: `/groups/${OTHER_GROUP}/places/${ID}/storages` });
    // Across groups the modules are not those of the record's group: only what the role skips.
    expect(
      resolveDataLink(
        'places',
        place({ groupId: OTHER_GROUP }),
        context({ groupId: null, features: [] }),
        'rooms',
      ),
    ).toMatchObject({ link: `/groups/${OTHER_GROUP}/places/${ID}/rooms` });
  });

  it('never opens a tab of a platform user', () => {
    expect(
      resolveDataLink('users', item({ groupId: null }), context({ groupId: null }), 'access'),
    ).toEqual({ link: `/platform/users/${ID}`, queryParams: {} });
  });

  it('shows nothing for a record whose page the user cannot open, whatever the tab', () => {
    expect(resolveDataLink('places', place(), context({ permissions: [] }), 'storages')).toBeNull();
  });
});
