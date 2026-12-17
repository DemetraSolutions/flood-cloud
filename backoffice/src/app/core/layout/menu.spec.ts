import { Role } from '../session/session.types';
import {
  activeMenuIds,
  activeParentIds,
  AccessContext,
  chooserQuery,
  chooserTarget,
  GROUP_TARGETS,
  isAllowed,
  MENU,
  menuLink,
  MenuItem,
  visibleMenu,
} from './menu';

const allowAll = (): boolean => true;

const ITEMS: MenuItem[] = [
  { id: 'a', labelKey: 'A', icon: 'home', route: '/a' },
  { id: 'b', labelKey: 'B', icon: 'home', route: '/b', permission: 'b.read' },
  { id: 'c', labelKey: 'C', icon: 'home', route: '/c', feature: 'fiscal' },
  {
    id: 'g',
    labelKey: 'G',
    icon: 'home',
    route: '/g',
    children: [
      { id: 'g1', labelKey: 'G1', icon: 'home', route: '/g/1', permission: 'g.read' },
      { id: 'g2', labelKey: 'G2', icon: 'home', route: '/g/2' },
    ],
  },
  {
    id: 'h',
    labelKey: 'H',
    icon: 'home',
    route: '/h',
    children: [{ id: 'h1', labelKey: 'H1', icon: 'home', route: '/h/1', permission: 'h.read' }],
  },
];

const ids = (items: MenuItem[]) => items.map((i) => i.id);

describe('visibleMenu', () => {
  it('shows everything that needs no permission or feature when nothing is granted', () => {
    const result = visibleMenu(
      ITEMS,
      () => false,
      () => false,
    );
    expect(ids(result)).toEqual(['a', 'g']);
    expect(ids([...(result[1].children ?? [])])).toEqual(['g2']);
  });

  it('shows entries whose permission and feature are satisfied, and hides empty groups', () => {
    const can = (p: string) => p === 'b.read' || p === 'g.read';
    const result = visibleMenu(ITEMS, can, (f) => f === 'fiscal');
    expect(ids(result)).toEqual(['a', 'b', 'c', 'g']);
    expect(ids([...(result[3].children ?? [])])).toEqual(['g1', 'g2']);
  });

  it('keeps a group whose only child becomes visible and drops it otherwise', () => {
    expect(
      ids(
        visibleMenu(
          ITEMS,
          (p) => p === 'h.read',
          () => false,
        ),
      ),
    ).toEqual(['a', 'g', 'h']);
  });

  it('does not mutate the configuration', () => {
    visibleMenu(
      ITEMS,
      () => false,
      () => false,
    );
    expect(ITEMS[3].children?.length).toBe(2);
  });

  it('the menu has the entries open to every role when all permissions are held', () => {
    expect(ids(visibleMenu(MENU, allowAll, allowAll))).toEqual([
      'home',
      'profile',
      'users',
      'companies',
      'places',
      'fidelity',
      'products',
      'contacts',
      'documents',
      'warehouse',
      'stats',
      'table-states',
      'rooms-log',
      'integration-orders',
      'table-reservations',
      'calendar',
      'crm',
      'promotions',
      'tools',
      'trash',
      'activity-log',
      'manual',
    ]);
  });

  it('shows the warehouse only with warehouse:read, the warehouse feature and a working group', () => {
    const group = MENU.find((i) => i.id === 'warehouse');
    expect(group).toMatchObject({ labelKey: 'MENU.WAREHOUSE', requiresGroup: true, groupPath: 'warehouse/movements' });
    expect(group?.children).toEqual([
      expect.objectContaining({ id: 'warehouse-movements', groupPath: 'warehouse/movements', permission: 'warehouse:read', feature: 'warehouse' }),
      expect.objectContaining({ id: 'warehouse-stock', groupPath: 'warehouse/stock', permission: 'warehouse:read', feature: 'warehouse' }),
      expect.objectContaining({ id: 'warehouse-stock-at-date', groupPath: 'warehouse/stock-at-date', permission: 'warehouse:read', feature: 'warehouse' }),
      expect.objectContaining({ id: 'warehouse-inventories', groupPath: 'warehouse/inventories', permission: 'warehouse:read', feature: 'warehouse' }),
      expect.objectContaining({ id: 'warehouse-lots-stock', groupPath: 'warehouse/lots-stock', permission: 'warehouse:read', feature: 'stockTracking' }),
      expect.objectContaining({ id: 'warehouse-lots-expiring', groupPath: 'warehouse/lots-expiring', permission: 'warehouse:read', feature: 'stockTracking' }),
      expect.objectContaining({ id: 'warehouse-serials', groupPath: 'warehouse/serials', permission: 'warehouse:read', feature: 'stockTracking' }),
      expect.objectContaining({ id: 'warehouse-traceability', groupPath: 'warehouse/traceability', permission: 'warehouse:read', feature: 'stockTracking' }),
      expect.objectContaining({ id: 'warehouse-movements-print', groupPath: 'warehouse/movements-print', permission: 'warehouse:read', feature: 'warehouse' }),
      expect.objectContaining({ id: 'warehouse-reorder', groupPath: 'warehouse/reorder', permission: 'warehouse:read', feature: 'warehouse' }),
      expect.objectContaining({ id: 'warehouse-tools', groupPath: 'warehouse/tools/reset', permission: 'warehouse:reset', permissions: ['warehouse:read'], feature: 'warehouse' }),
    ]);
    // The tools (reset) are for who holds the reset permission only.
    const leaves = (can: (p: string) => boolean) => visibleMenu(MENU, can, allowAll, undefined, true).find((i) => i.id === 'warehouse')?.children?.map((c) => c.id);
    expect(leaves((p) => p !== 'warehouse:reset')).toEqual(['warehouse-movements', 'warehouse-stock', 'warehouse-stock-at-date', 'warehouse-inventories', 'warehouse-lots-stock', 'warehouse-lots-expiring', 'warehouse-serials', 'warehouse-traceability', 'warehouse-movements-print', 'warehouse-reorder']);
    // The four lot and serial reports need the tracking feature of the group.
    const withoutTracking = visibleMenu(MENU, allowAll, (f) => f !== 'stockTracking', undefined, true).find((i) => i.id === 'warehouse')?.children?.map((c) => c.id);
    expect(withoutTracking).toEqual(['warehouse-movements', 'warehouse-stock', 'warehouse-stock-at-date', 'warehouse-inventories', 'warehouse-movements-print', 'warehouse-reorder', 'warehouse-tools']);
    expect(leaves(allowAll)).toContain('warehouse-tools');
    const idsFor = (can: (p: string) => boolean, hasFeature: (f: string) => boolean, hasGroup: boolean) =>
      ids(visibleMenu(MENU, can, hasFeature, undefined, hasGroup));
    expect(idsFor((p) => p === 'warehouse:read', allowAll, true)).toContain('warehouse');
    expect(idsFor((p) => p !== 'warehouse:read', allowAll, true)).not.toContain('warehouse');
    // The tracking of lots and serial numbers needs the warehouse module: without it neither is on.
    expect(idsFor(allowAll, (f) => f !== 'warehouse' && f !== 'stockTracking', true)).not.toContain('warehouse');
    expect(idsFor(allowAll, allowAll, false)).not.toContain('warehouse');
    expect(GROUP_TARGETS.has('warehouse/movements')).toBe(true);
  });

  it('shows the CRM only with crm:read and a working group', () => {
    expect(MENU.find((i) => i.id === 'crm')).toMatchObject({
      labelKey: 'MENU.CRM',
      route: '/groups',
      groupPath: 'crm',
      permission: 'crm:read',
      requiresGroup: true,
    });
    const idsFor = (can: (p: string) => boolean, hasGroup: boolean) =>
      ids(visibleMenu(MENU, can, allowAll, undefined, hasGroup));
    expect(idsFor((p) => p === 'crm:read', true)).toContain('crm');
    expect(idsFor((p) => p !== 'crm:read', true)).not.toContain('crm');
    expect(idsFor(allowAll, false)).not.toContain('crm');
    expect(GROUP_TARGETS.has('crm')).toBe(true);
  });

  it('shows the documents only with documents:read and a working group, with a child per type', () => {
    const group = MENU.find((i) => i.id === 'documents');
    expect(group).toMatchObject({ labelKey: 'MENU.DOCUMENTS', requiresGroup: true, groupPath: 'documents/invoices' });
    expect(group?.children?.map((child) => child.groupPath)).toEqual([
      'documents/invoices',
      'documents/credit-notes',
      'documents/delivery-notes',
      'documents/estimates',
      'documents/proforma-invoices',
      'documents/customer-orders',
      'documents/supplier-orders',
      'documents/passive-invoices',
      'documents/receipts',
      'documents/charges',
      'documents/closures',
      'documents/shifts',
      'documents/workshifts',
      'documents/tickets',
      'documents/receipts-invoices',
    ]);
    expect(group?.children?.filter((child) => child.permission === 'documents:read')).toHaveLength(13);
    expect(group?.children?.filter((child) => child.permission === 'sales:read').map((child) => child.id)).toEqual(['documents-receipts', 'documents-charges']);
    const idsFor = (can: (p: string) => boolean, hasGroup: boolean) =>
      ids(visibleMenu(MENU, can, allowAll, undefined, hasGroup));
    expect(idsFor((p) => p === 'documents:read', true)).toContain('documents');
    expect(idsFor((p) => p !== 'documents:read' && p !== 'sales:read', true)).not.toContain('documents');
    expect(idsFor(allowAll, false)).not.toContain('documents');
    expect(GROUP_TARGETS.has('documents/passive-invoices')).toBe(true);
    expect(GROUP_TARGETS.has('documents/receipts')).toBe(true);
    expect(GROUP_TARGETS.has('documents/charges')).toBe(true);
    // A user who reads the sales but not the documents sees the group with the two sales lists only.
    const salesOnly = visibleMenu(MENU, (p) => p === 'sales:read', allowAll, undefined, true).find((item) => item.id === 'documents');
    expect(salesOnly?.children?.map((child) => child.id)).toEqual(['documents-receipts', 'documents-charges']);
  });

  it('shows the state of the tables only with tableStates:read, the rooms feature and a working group', () => {
    expect(MENU.find((i) => i.id === 'table-states')).toMatchObject({
      labelKey: 'MENU.TABLE_STATES',
      route: '/groups',
      groupPath: 'table-states',
      permission: 'tableStates:read',
      feature: 'rooms',
      requiresGroup: true,
    });
    const idsFor = (
      can: (p: string) => boolean,
      feature: (f: string) => boolean,
      hasGroup: boolean,
    ) => ids(visibleMenu(MENU, can, feature, undefined, hasGroup));
    expect(idsFor((p) => p === 'tableStates:read', allowAll, true)).toContain('table-states');
    expect(idsFor((p) => p !== 'tableStates:read', allowAll, true)).not.toContain('table-states');
    expect(idsFor(allowAll, (f) => f !== 'rooms', true)).not.toContain('table-states');
    expect(idsFor(allowAll, allowAll, false)).not.toContain('table-states');
    expect(GROUP_TARGETS.has('table-states')).toBe(true);
  });

  it('shows the rooms log only with roomsLog:read, the rooms feature and a working group, after the state of the tables', () => {
    expect(MENU.find((i) => i.id === 'rooms-log')).toMatchObject({
      labelKey: 'MENU.ROOMS_LOG',
      route: '/groups',
      groupPath: 'rooms-log',
      permission: 'roomsLog:read',
      feature: 'rooms',
      requiresGroup: true,
    });
    const idsFor = (
      can: (p: string) => boolean,
      feature: (f: string) => boolean,
      hasGroup: boolean,
    ) => ids(visibleMenu(MENU, can, feature, undefined, hasGroup));
    const all = idsFor(allowAll, allowAll, true);
    expect(all.indexOf('rooms-log')).toBe(all.indexOf('table-states') + 1);
    expect(idsFor((p) => p === 'roomsLog:read', allowAll, true)).toContain('rooms-log');
    expect(idsFor((p) => p !== 'roomsLog:read', allowAll, true)).not.toContain('rooms-log');
    expect(idsFor((p) => p === 'tableStates:read', allowAll, true)).not.toContain('rooms-log');
    expect(idsFor(allowAll, (f) => f !== 'rooms', true)).not.toContain('rooms-log');
    expect(idsFor(allowAll, allowAll, false)).not.toContain('rooms-log');
    expect(GROUP_TARGETS.has('rooms-log')).toBe(true);
  });

  it('shows the orders of the integrations only with integrationOrders:read and a working group', () => {
    expect(MENU.find((i) => i.id === 'integration-orders')).toMatchObject({
      labelKey: 'MENU.INTEGRATION_ORDERS',
      route: '/groups',
      groupPath: 'integration-orders',
      permission: 'integrationOrders:read',
      requiresGroup: true,
    });
    expect(MENU.find((i) => i.id === 'integration-orders')?.feature).toBeUndefined();
    const idsFor = (
      can: (p: string) => boolean,
      feature: (f: string) => boolean,
      hasGroup: boolean,
    ) => ids(visibleMenu(MENU, can, feature, undefined, hasGroup));
    expect(
      idsFor(
        (p) => p === 'integrationOrders:read',
        () => false,
        true,
      ),
    ).toContain('integration-orders');
    expect(idsFor((p) => p !== 'integrationOrders:read', allowAll, true)).not.toContain(
      'integration-orders',
    );
    expect(idsFor(allowAll, allowAll, false)).not.toContain('integration-orders');
    expect(GROUP_TARGETS.has('integration-orders')).toBe(true);
  });

  it('shows the table reservations only with tableReservations:read, the rooms feature and a working group', () => {
    expect(MENU.find((i) => i.id === 'table-reservations')).toMatchObject({
      labelKey: 'MENU.TABLE_RESERVATIONS',
      route: '/groups',
      groupPath: 'table-reservations',
      permission: 'tableReservations:read',
      feature: 'rooms',
      requiresGroup: true,
    });
    const idsFor = (
      can: (p: string) => boolean,
      feature: (f: string) => boolean,
      hasGroup: boolean,
    ) => ids(visibleMenu(MENU, can, feature, undefined, hasGroup));
    expect(idsFor((p) => p === 'tableReservations:read', allowAll, true)).toContain(
      'table-reservations',
    );
    expect(idsFor((p) => p !== 'tableReservations:read', allowAll, true)).not.toContain(
      'table-reservations',
    );
    expect(idsFor(allowAll, (f) => f !== 'rooms', true)).not.toContain('table-reservations');
    expect(idsFor(allowAll, allowAll, false)).not.toContain('table-reservations');
    expect(GROUP_TARGETS.has('table-reservations')).toBe(true);
  });

  it('shows the calendar only with calendar:read, the appointments feature and a working group', () => {
    const idsFor = (
      can: (p: string) => boolean,
      feature: (f: string) => boolean,
      hasGroup: boolean,
    ) => ids(visibleMenu(MENU, can, feature, undefined, hasGroup));
    expect(MENU.find((i) => i.id === 'calendar')).toMatchObject({
      groupPath: 'calendar',
      permission: 'calendar:read',
      feature: 'appointments',
    });
    expect(idsFor((p) => p === 'calendar:read', allowAll, true)).toContain('calendar');
    expect(idsFor((p) => p !== 'calendar:read', allowAll, true)).not.toContain('calendar');
    expect(idsFor(allowAll, (f) => f !== 'appointments', true)).not.toContain('calendar');
    expect(idsFor(allowAll, allowAll, false)).not.toContain('calendar');
    expect(GROUP_TARGETS.has('calendar')).toBe(true);
  });

  it('shows the statistics only with stats:read and a working group, with a child per page', () => {
    const stats = MENU.find((i) => i.id === 'stats')!;
    expect(stats).toMatchObject({
      labelKey: 'MENU.STATS',
      route: '/groups',
      groupPath: 'stats',
      requiresGroup: true,
    });
    expect(stats.children!.map((c) => [c.labelKey, c.groupPath])).toEqual([
      ['STATS.DASHBOARD.TITLE', 'stats'],
      ['STATS.SALES.TITLE', 'stats/sales'],
      ['STATS.PAYMENTS.TITLE', 'stats/payments'],
      ['STATS.DEVICES.TITLE', 'stats/devices'],
      ['STATS.CHANNELS.TITLE', 'stats/channels'],
      ['STATS.TIME_SLOTS.TITLE', 'stats/time-slots'],
      ['STATS.CATEGORIES.TITLE', 'stats/categories'],
      ['STATS.OPERATORS.TITLE', 'stats/operators'],
      ['STATS.CUSTOMERS.TITLE', 'stats/customers'],
      ['STATS.ADVANCED.TITLE', 'stats/advanced-report'],
      ['STATS.COMPARE.TITLE', 'stats/compare'],
      ['STATS.TGM.TITLE', 'stats/tgm'],
    ]);
    expect(stats.children!.every((c) => c.permission === 'stats:read')).toBe(true);
    expect(stats.children!.filter((c) => c.feature !== undefined).map((c) => c.id)).toEqual([
      'stats-tgm',
    ]);
    const idsFor = (can: (p: string) => boolean, hasGroup: boolean) =>
      ids(visibleMenu(MENU, can, allowAll, undefined, hasGroup));
    expect(idsFor((p) => p === 'stats:read', true)).toContain('stats');
    expect(idsFor((p) => p !== 'stats:read', true)).not.toContain('stats');
    expect(idsFor(allowAll, false)).not.toContain('stats');
    expect(GROUP_TARGETS.has('stats')).toBe(true);
    expect(GROUP_TARGETS.has('stats/tgm')).toBe(true);
  });

  it('carries the comparison and the granularity with the filters from one statistics page to another', () => {
    const stats = MENU.find((item) => item.id === 'stats')!;
    expect(stats.carriesQuery).toEqual(expect.arrayContaining(['period', 'places', 'vs', 'grain']));
    for (const child of stats.children!.filter((item) => item.id.startsWith('stats-'))) {
      expect(child.carriesQuery ?? stats.carriesQuery).toEqual(
        expect.arrayContaining(['vs', 'grain']),
      );
    }
  });

  it('shows the tobaccos, games and monopoly statistics only with that module', () => {
    const childrenOf = (hasFeature: boolean) =>
      visibleMenu(MENU, allowAll, () => hasFeature, undefined, true)
        .find((i) => i.id === 'stats')!
        .children!.map((c) => c.id);
    expect(childrenOf(true)).toContain('stats-tgm');
    expect(childrenOf(false)).not.toContain('stats-tgm');
    expect(childrenOf(false)).toHaveLength(11);
  });

  it('marks the dashboard only on its own page and each statistics page on its own', () => {
    const stats = visibleMenu(MENU, allowAll, allowAll, undefined, true).filter(
      (i) => i.id === 'stats',
    );
    const link = (item: MenuItem) => `/groups/g1/${item.groupPath}`;
    expect([...activeMenuIds(stats, link, '/groups/g1/stats?tab=today')]).toEqual([
      'stats-dashboard',
    ]);
    expect([...activeMenuIds(stats, link, '/groups/g1/stats/sales?period=today')]).toEqual([
      'stats-sales',
    ]);
  });

  it('puts the contacts after the catalog, with the contacts and their groups, open with contacts:read', () => {
    const menu = visibleMenu(MENU, allowAll, allowAll);
    expect(ids(menu).indexOf('contacts')).toBe(ids(menu).indexOf('products') + 1);
    expect(ids([...(menu.find((i) => i.id === 'contacts')?.children ?? [])])).toEqual([
      'contacts-list',
      'contact-groups',
    ]);
    expect(MENU.find((i) => i.id === 'contacts')).toMatchObject({
      labelKey: 'MENU.CONTACTS',
      requiresGroup: true,
    });
    expect(MENU.find((i) => i.id === 'contacts')?.children).toMatchObject([
      { labelKey: 'MENU.CONTACTS_LIST', groupPath: 'contacts', permission: 'contacts:read' },
      { labelKey: 'MENU.CONTACT_GROUPS', groupPath: 'contact-groups', permission: 'contacts:read' },
    ]);
    const only = (permission: string) => ids(visibleMenu(MENU, (p) => p === permission, allowAll));
    expect(only('contacts:read')).toContain('contacts');
    expect(only('products:read')).not.toContain('contacts');
  });

  it('puts the security alerts counter on the activity log entry only', () => {
    expect(MENU.filter((item) => item.badge !== undefined).map((item) => item.id)).toEqual([
      'activity-log',
    ]);
  });

  it('groups fidelity pages under one entry and the favorites under products', () => {
    const menu = visibleMenu(MENU, allowAll, allowAll);
    const children = (id: string) => ids([...(menu.find((i) => i.id === id)?.children ?? [])]);
    expect(children('fidelity')).toEqual([
      'fidelity-cards',
      'card-types',
      'points-collections',
      'prize-catalogues',
    ]);
    expect(children('products')).toEqual([
      'product-favorites',
      'products-list',
      'services-list',
      'modifiers-list',
      'tobacco-products-list',
      'product-categories',
      'product-departments',
      'product-brands',
      'product-attribute-groups',
      'media',
    ]);
  });

  it('puts the four lists of products, services, variants and tobacco products before the categories, each with its feature', () => {
    const children = MENU.find((i) => i.id === 'products')?.children ?? [];
    const lists = children.slice(1, 5);
    expect(lists.map((i) => i.id)).toEqual([
      'products-list',
      'services-list',
      'modifiers-list',
      'tobacco-products-list',
    ]);
    expect(children[5].id).toBe('product-categories');
    expect(lists).toMatchObject([
      { labelKey: 'MENU.PRODUCTS_LIST', groupPath: 'products', permission: 'products:read' },
      {
        labelKey: 'MENU.SERVICES_LIST',
        groupPath: 'services',
        permission: 'products:read',
        feature: 'services',
      },
      {
        labelKey: 'MENU.MODIFIERS_LIST',
        groupPath: 'product-modifiers',
        permission: 'products:read',
        feature: 'productsVariants',
      },
      {
        labelKey: 'MENU.TOBACCO_PRODUCTS_LIST',
        groupPath: 'tobacco-products',
        permission: 'products:read',
        feature: 'tobaccosGamesMonopoly',
      },
    ]);
    expect(lists[0].feature).toBeUndefined();
  });

  it('shows each list of products only when the group has its feature', () => {
    const shown = (hasFeature: (f: string) => boolean) =>
      visibleMenu(MENU, (p) => p === 'products:read', hasFeature)
        .find((i) => i.id === 'products')
        ?.children?.map((i) => i.id)
        .filter((id) => id.endsWith('-list'));
    expect(shown(() => false)).toEqual(['products-list']);
    expect(shown((f) => f === 'services')).toEqual(['products-list', 'services-list']);
    expect(shown((f) => f === 'productsVariants')).toEqual(['products-list', 'modifiers-list']);
    expect(shown((f) => f === 'tobaccosGamesMonopoly')).toEqual([
      'products-list',
      'tobacco-products-list',
    ]);
    expect(shown(() => true)).toEqual([
      'products-list',
      'services-list',
      'modifiers-list',
      'tobacco-products-list',
    ]);
  });

  it('shows departments, brands and attribute groups with products:read, the departments only with the cash feature', () => {
    const productChildren = (can: (p: string) => boolean, hasFeature: (f: string) => boolean) =>
      visibleMenu(MENU, can, hasFeature)
        .find((i) => i.id === 'products')
        ?.children?.map((i) => i.id);
    expect(productChildren((p) => p === 'products:read', allowAll)).toEqual([
      'product-favorites',
      'products-list',
      'services-list',
      'modifiers-list',
      'tobacco-products-list',
      'product-categories',
      'product-departments',
      'product-brands',
      'product-attribute-groups',
      'media',
    ]);
    expect(productChildren(allowAll, (f) => f !== 'cash')).toEqual([
      'product-favorites',
      'products-list',
      'services-list',
      'modifiers-list',
      'tobacco-products-list',
      'product-categories',
      'product-brands',
      'product-attribute-groups',
      'media',
    ]);
    expect(productChildren((p) => p === 'places:read', allowAll)).toBeUndefined();
    expect(
      MENU.find((i) => i.id === 'products')?.children?.find((i) => i.id === 'product-categories')
        ?.feature,
    ).toBeUndefined();
    expect(
      MENU.find((i) => i.id === 'products')?.children?.filter(
        (i) =>
          ![
            'product-favorites',
            'products-list',
            'services-list',
            'modifiers-list',
            'tobacco-products-list',
          ].includes(i.id),
      ),
    ).toMatchObject([
      { id: 'product-categories', groupPath: 'product-categories', permission: 'products:read' },
      { id: 'product-departments', groupPath: 'product-departments', feature: 'cash' },
      { id: 'product-brands', groupPath: 'product-brands' },
      { id: 'product-attribute-groups', groupPath: 'product-attribute-groups' },
      { id: 'media', groupPath: 'media' },
    ]);
  });

  it('shows companies with companies:read in the group area', () => {
    const only = (permission: string) => ids(visibleMenu(MENU, (p) => p === permission, allowAll));
    expect(only('companies:read')).toContain('companies');
    expect(only('users:read')).not.toContain('companies');
    expect(MENU.find((item) => item.id === 'companies')).toMatchObject({
      groupPath: 'companies',
      labelKey: 'MENU.COMPANIES',
    });
  });

  it('shows the trash of the group with the read permission of any of its kinds', () => {
    const only = (permission: string) => ids(visibleMenu(MENU, (p) => p === permission, allowAll));
    for (const permission of [
      'companies:read',
      'places:read',
      'users:read',
      'products:read',
      'contacts:read',
    ]) {
      expect(only(permission)).toContain('trash');
    }
    expect(only('groups:trash')).not.toContain('trash');
    expect(MENU.find((item) => item.id === 'trash')).toMatchObject({
      groupPath: 'trash',
      labelKey: 'MENU.TRASH',
    });
  });

  it('shows the cross-group trash (no working group) to PSA and dealers with a kind of that page', () => {
    const trash = (role: Role | undefined, permission: string, hasGroup = false) =>
      ids(visibleMenu(MENU, (p) => p === permission, allowAll, role, hasGroup)).includes('trash');
    expect(trash('PSA', 'groups:trash')).toBe(true);
    expect(trash('D', 'companies:read')).toBe(true);
    expect(trash('PSA', 'contacts:read')).toBe(false);
    expect(trash('PSA', 'products:read')).toBe(false);
    expect(trash('SA', 'companies:read')).toBe(false);
    expect(trash(undefined, 'companies:read')).toBe(false);
    // With a working group the group page decides.
    expect(trash('SA', 'contacts:read', true)).toBe(true);
    expect(trash('PSA', 'groups:trash', true)).toBe(false);
  });

  it('shows places with places:read in the group area', () => {
    const only = (permission: string) => ids(visibleMenu(MENU, (p) => p === permission, allowAll));
    expect(only('places:read')).toContain('places');
    expect(only('companies:read')).not.toContain('places');
    expect(MENU.find((item) => item.id === 'places')).toMatchObject({
      groupPath: 'places',
      labelKey: 'MENU.PLACES',
    });
  });

  it('opens fidelity on the cards, the first entry, which needs fidelity:read', () => {
    expect(MENU.find((item) => item.id === 'fidelity')).toMatchObject({
      groupPath: 'fidelity/cards',
    });
    expect(MENU.find((item) => item.id === 'fidelity')?.children?.[0]).toMatchObject({
      id: 'fidelity-cards',
      labelKey: 'MENU.FIDELITY_CARDS',
      groupPath: 'fidelity/cards',
      permission: 'fidelity:read',
    });
    const only = (permission: string) => ids(visibleMenu(MENU, (p) => p === permission, allowAll));
    const menu = visibleMenu(MENU, (p) => p === 'fidelity:read', allowAll);
    expect(ids([...(menu.find((i) => i.id === 'fidelity')?.children ?? [])])[0]).toBe(
      'fidelity-cards',
    );
    expect(only('products:read')).not.toContain('fidelity');
  });

  it('shows fidelity with fidelity:read, and favorites and promotions with products:read', () => {
    const only = (permission: string) => ids(visibleMenu(MENU, (p) => p === permission, allowAll));
    expect(only('fidelity:read')).toContain('fidelity');
    expect(only('fidelity:read')).not.toContain('products');
    expect(only('fidelity:read')).not.toContain('promotions');
    expect(only('products:read')).toEqual(expect.arrayContaining(['products', 'promotions']));
    expect(only('products:read')).not.toContain('fidelity');
  });

  it('shows "Strumenti › Template e-mail" in the pages of the group only when the group has the email feature and the user reads places', () => {
    const children = (
      hasFeature: (feature: string) => boolean,
      can: (p: string) => boolean = allowAll,
    ) =>
      visibleMenu(MENU, can, hasFeature, 'SA')
        .find((i) => i.id === 'tools')
        ?.children?.map((i) => i.id);
    expect(children(allowAll)).toEqual([
      'diagnostics',
      'catalog-import-export',
      'contacts-import-export',
      'cards-import-export',
      'deferred-invoices',
      'tobacco-sync',
      'email-templates',
    ]);
    expect(children((feature) => feature !== 'email')).toEqual([
      'diagnostics',
      'catalog-import-export',
      'contacts-import-export',
      'cards-import-export',
      'deferred-invoices',
      'tobacco-sync',
    ]);
    expect(
      children(
        allowAll,
        (p) =>
          p !== 'places:read' &&
          p !== 'products:read' &&
          p !== 'contacts:export' &&
          p !== 'fidelityCards:export' &&
          p !== 'documents:read' &&
          p !== 'tobaccos:sync',
      ),
    ).toBeUndefined();
    expect(
      MENU.find((i) => i.id === 'tools')?.children?.find((i) => i.id === 'email-templates'),
    ).toMatchObject({
      route: '/groups',
      groupPath: 'email-templates',
      feature: 'email',
      permission: 'places:read',
    });
  });

  it('shows "Strumenti › Import / Export" only with a working group and products:read', () => {
    const children = (can: (p: string) => boolean, hasGroup: boolean, role: Role = 'SA') =>
      visibleMenu(MENU, can, allowAll, role, hasGroup)
        .find((i) => i.id === 'tools')
        ?.children?.map((i) => i.id);
    expect(children((p) => p === 'products:read', true)).toEqual(['catalog-import-export']);
    expect(children((p) => p === 'products:read', false, 'PSA')).toBeUndefined();
    expect(children((p) => p === 'places:read', true)).not.toContain('catalog-import-export');
    expect(
      MENU.find((i) => i.id === 'tools')?.children?.find((i) => i.id === 'catalog-import-export'),
    ).toMatchObject({
      route: '/groups',
      groupPath: 'tools/catalog-import-export',
      permission: 'products:read',
      requiresGroup: true,
    });
  });

  it.each([
    ['contacts-import-export', 'contacts:export', 'tools/contacts-import-export'],
    ['cards-import-export', 'fidelityCards:export', 'tools/fidelity-cards-import-export'],
  ])('shows "Strumenti › %s" only with a working group and %s', (id, permission, groupPath) => {
    const children = (can: (p: string) => boolean, hasGroup: boolean, role: Role = 'SA') =>
      visibleMenu(MENU, can, allowAll, role, hasGroup)
        .find((i) => i.id === 'tools')
        ?.children?.map((i) => i.id);
    expect(children((p) => p === permission, true)).toEqual([id]);
    expect(children((p) => p === permission, false, 'PSA')).toBeUndefined();
    expect(children((p) => p === 'places:read', true)).not.toContain(id);
    expect(MENU.find((i) => i.id === 'tools')?.children?.find((i) => i.id === id)).toMatchObject({
      route: '/groups',
      groupPath,
      permission,
      requiresGroup: true,
    });
    expect(chooserTarget(`/groups?to=${groupPath}`)).toBe(groupPath);
  });

  it('shows "Strumenti › Fatture differite" only with a working group and documents:read', () => {
    const children = (can: (p: string) => boolean, hasGroup: boolean, role: Role = 'SA') =>
      visibleMenu(MENU, can, allowAll, role, hasGroup)
        .find((i) => i.id === 'tools')
        ?.children?.map((i) => i.id);
    expect(children((p) => p === 'documents:read', true)).toEqual(['deferred-invoices']);
    expect(children((p) => p === 'documents:read', false, 'PSA')).toBeUndefined();
    expect(children((p) => p === 'places:read', true)).not.toContain('deferred-invoices');
    expect(MENU.find((i) => i.id === 'tools')?.children?.find((i) => i.id === 'deferred-invoices')).toMatchObject({
      route: '/groups',
      groupPath: 'tools/deferred-invoices',
      permission: 'documents:read',
      requiresGroup: true,
    });
    expect(chooserTarget('/groups?to=tools/deferred-invoices')).toBe('tools/deferred-invoices');
  });

  it('shows "Strumenti › Sincronizza tabacchi" only with a working group, tobaccos:sync and the tobaccos function', () => {
    const children = (
      can: (p: string) => boolean,
      hasGroup: boolean,
      hasFeature: (feature: string) => boolean = allowAll,
      role: Role = 'SA',
    ) =>
      visibleMenu(MENU, can, hasFeature, role, hasGroup)
        .find((i) => i.id === 'tools')
        ?.children?.map((i) => i.id);
    const sync = (p: string) => p === 'tobaccos:sync';
    expect(children(sync, true)).toEqual(['tobacco-sync']);
    expect(children(sync, false, allowAll, 'PSA')).toBeUndefined();
    expect(children(sync, true, (feature) => feature !== 'tobaccosGamesMonopoly')).toBeUndefined();
    expect(children((p) => p === 'products:read', true)).not.toContain('tobacco-sync');
    expect(
      MENU.find((i) => i.id === 'tools')?.children?.find((i) => i.id === 'tobacco-sync'),
    ).toMatchObject({
      route: '/groups',
      groupPath: 'tools/tobacco-sync',
      permission: 'tobaccos:sync',
      feature: 'tobaccosGamesMonopoly',
      requiresGroup: true,
    });
  });

  it('sends the group chooser to the page of "Strumenti › Import / Export"', () => {
    expect(chooserTarget('/groups?to=tools/catalog-import-export')).toBe(
      'tools/catalog-import-export',
    );
  });

  it('shows "Strumenti › Nuovo cliente" to platform administrators and dealers with groups:create', () => {
    const tools = (role: Role | undefined, permission: string) =>
      visibleMenu(MENU, (p) => p === permission, allowAll, role).find((i) => i.id === 'tools');
    expect(ids([...(tools('PSA', 'groups:create')?.children ?? [])])).toEqual(['new-customer']);
    expect(tools('D', 'groups:create')).toBeDefined();
    expect(tools('SA', 'groups:create')).toBeUndefined();
    expect(tools('PSA', 'groups:read')).toBeUndefined();
    expect(tools('SA', 'places:read')?.children?.map((i) => i.id)).toEqual([
      'diagnostics',
      'email-templates',
    ]);
    expect(tools('CA', 'places:read')).toBeDefined();
    expect(ids([...(tools('PSA', 'places:read')?.children ?? [])])).toEqual([
      'diagnostics',
      'email-templates',
    ]);
    expect(MENU.find((i) => i.id === 'tools')?.children?.[1]).toMatchObject({
      route: '/tools/diagnostics',
      labelKey: 'MENU.DIAGNOSTICS',
      permission: 'places:read',
    });
    expect(MENU.find((i) => i.id === 'tools')?.children?.[0]).toMatchObject({
      route: '/tools/new-customer',
      labelKey: 'MENU.NEW_CUSTOMER',
    });
  });

  it('shows "Strumenti › Documenti in errore" to platform administrators and dealers with errorDocuments:read', () => {
    const children = (role: Role | undefined, permission: string) =>
      visibleMenu(MENU, (p) => p === permission, allowAll, role)
        .find((i) => i.id === 'tools')
        ?.children?.map((i) => i.id);
    expect(children('PSA', 'errorDocuments:read')).toEqual(['error-documents']);
    expect(children('D', 'errorDocuments:read')).toEqual(['error-documents']);
    for (const role of ['SA', 'CA', 'PA', 'E', undefined] as const) {
      expect(children(role, 'errorDocuments:read')).toBeUndefined();
    }
    expect(
      MENU.find((i) => i.id === 'tools')?.children?.find((i) => i.id === 'error-documents'),
    ).toMatchObject({
      route: '/tools/error-documents',
      labelKey: 'MENU.ERROR_DOCUMENTS',
      permission: 'errorDocuments:read',
      roles: ['PSA', 'D'],
    });
  });

  it('shows "Account fLite" to platform administrators and dealers that read the accounts', () => {
    const top = (role: Role | undefined, permission: string) =>
      visibleMenu(MENU, (p) => p === permission, allowAll, role).map((i) => i.id);
    expect(top('PSA', 'flite:read')).toContain('flite');
    expect(top('D', 'flite:read')).toContain('flite');
    expect(top('PSA', 'dealers:read')).not.toContain('flite');
    for (const role of ['SA', 'CA', 'PA', 'E', undefined] as const) {
      expect(top(role, 'flite:read')).not.toContain('flite');
    }
  });

  it('shows "Attivazioni" before "Strumenti" to platform administrators and dealers, and "Listino" under Strumenti to platform administrators only', () => {
    const top = (role: Role | undefined, permission: string) =>
      visibleMenu(MENU, (p) => p === permission, allowAll, role).map((i) => i.id);
    const children = (role: Role | undefined, permission: string) =>
      visibleMenu(MENU, (p) => p === permission, allowAll, role)
        .find((i) => i.id === 'tools')
        ?.children?.map((i) => i.id);
    const both = ['home', 'activations', 'activations-stats', 'releases', 'manual'];
    expect(top('PSA', 'activations:read')).toEqual(both);
    expect(top('D', 'activations:read')).toEqual(both);
    for (const role of ['SA', 'CA', 'PA', 'E', undefined] as const) {
      expect(top(role, 'activations:read')).not.toContain('activations');
      expect(top(role, 'activations:read')).not.toContain('activations-stats');
    }
    expect(children('PSA', 'activations:read')).toBeUndefined();
    expect(children('PSA', 'activations:manage')).toBeUndefined();
    const order = MENU.map((i) => i.id);
    expect(order.indexOf('activations')).toBe(order.indexOf('tools') - 2);
    expect(order.indexOf('activations-stats')).toBe(order.indexOf('tools') - 1);
    expect(MENU.find((i) => i.id === 'activations')).toMatchObject({
      route: '/activations',
      labelKey: 'MENU.ACTIVATIONS',
      permission: 'activations:read',
      roles: ['PSA', 'D'],
    });
    expect(MENU.find((i) => i.id === 'activations-stats')).toMatchObject({
      route: '/activations/stats',
      labelKey: 'MENU.ACTIVATIONS_STATS',
      permission: 'activations:read',
      roles: ['PSA', 'D'],
    });
    const tools = MENU.find((i) => i.id === 'settings')?.children;
    expect(tools?.find((i) => i.id === 'price-list')).toMatchObject({
      route: '/settings/price-list',
      labelKey: 'MENU.PRICE_LIST',
      permission: 'activations:manage',
      roles: ['PSA'],
    });
  });

  it('shows "Strumenti › Listino Tabacchi" only to platform administrators with tobaccos:read', () => {
    const children = (role: Role | undefined, permission: string) =>
      visibleMenu(MENU, (p) => p === permission, allowAll, role)
        .find((i) => i.id === 'tools')
        ?.children?.map((i) => i.id);
    expect(children('PSA', 'tobaccos:read')).toEqual(['tobaccos']);
    for (const role of ['D', 'SA', 'CA', 'PA', 'E', undefined] as const) {
      expect(children(role, 'tobaccos:read')).toBeUndefined();
    }
    expect(children('PSA', 'places:read')).toEqual(['diagnostics', 'email-templates']);
    expect(
      MENU.find((i) => i.id === 'tools')?.children?.find((i) => i.id === 'tobaccos'),
    ).toMatchObject({
      route: '/tools/tobaccos',
      labelKey: 'MENU.TOBACCOS',
      permission: 'tobaccos:read',
      roles: ['PSA'],
    });
  });

  it('shows "Strumenti › Fatturazione elettronica" only to platform administrators with eInvoicingAccounts:manage', () => {
    const children = (role: Role | undefined, permission: string) =>
      visibleMenu(MENU, (p) => p === permission, allowAll, role)
        .find((i) => i.id === 'tools')
        ?.children?.map((i) => i.id);
    expect(children('PSA', 'eInvoicingAccounts:manage')).toEqual(['e-invoicing']);
    for (const role of ['D', 'SA', 'CA', 'PA', 'E', undefined] as const) {
      expect(children(role, 'eInvoicingAccounts:manage')).toBeUndefined();
    }
    expect(
      MENU.find((i) => i.id === 'tools')?.children?.find((i) => i.id === 'e-invoicing'),
    ).toMatchObject({
      route: '/tools/e-invoicing',
      labelKey: 'MENU.E_INVOICING',
      permission: 'eInvoicingAccounts:manage',
      roles: ['PSA'],
    });
  });

  it('shows "Impostazioni" right after "Strumenti", with "Listino" and "Gestione stati" for platform administrators only', () => {
    const settings = (role: Role | undefined, permission: string) =>
      visibleMenu(MENU, (p) => p === permission, allowAll, role).find((i) => i.id === 'settings');
    expect(settings('PSA', 'activations:manage')?.children?.map((i) => i.id)).toEqual([
      'price-list',
    ]);
    expect(settings('PSA', 'countries:manage')?.children?.map((i) => i.id)).toEqual(['countries']);
    expect(settings('PSA', 'places:read')).toBeUndefined();
    for (const role of ['D', 'SA', 'CA', 'PA', 'E', undefined] as const) {
      expect(settings(role, 'countries:manage')).toBeUndefined();
      expect(settings(role, 'activations:manage')).toBeUndefined();
    }
    const order = MENU.map((i) => i.id);
    expect(order.indexOf('settings')).toBe(order.indexOf('tools') + 1);
    expect(MENU.find((i) => i.id === 'settings')).toMatchObject({
      labelKey: 'MENU.SETTINGS',
      icon: 'settings',
    });
    expect(MENU.find((i) => i.id === 'tools')?.icon).not.toBe('settings');
    expect(
      MENU.find((i) => i.id === 'settings')?.children?.find((i) => i.id === 'countries'),
    ).toMatchObject({
      route: '/settings/countries',
      labelKey: 'MENU.COUNTRIES',
      permission: 'countries:manage',
      roles: ['PSA'],
    });
  });

  it('shows "Release" after the settings and only to platform administrators and dealers', () => {
    const idsOf = (role: Role | undefined) => ids(visibleMenu(MENU, allowAll, allowAll, role));
    expect(idsOf('PSA')).toContain('releases');
    expect(idsOf('D')).toContain('releases');
    for (const role of ['SA', 'CA', 'PA', 'E', undefined] as const) {
      expect(idsOf(role)).not.toContain('releases');
    }
    const order = MENU.map((item) => item.id);
    expect(order.indexOf('releases')).toBe(order.indexOf('settings') + 1);
    expect(MENU.find((i) => i.id === 'releases')).toMatchObject({
      route: '/releases',
      labelKey: 'MENU.RELEASES',
    });
  });

  it('shows entries limited to some roles only to those roles', () => {
    const items: MenuItem[] = [
      { id: 'p', labelKey: 'P', icon: 'home', route: '/p', roles: ['PSA'] },
    ];
    expect(ids(visibleMenu(items, allowAll, allowAll, 'PSA'))).toEqual(['p']);
    expect(ids(visibleMenu(items, allowAll, allowAll, 'D'))).toEqual([]);
    expect(ids(visibleMenu(items, allowAll, allowAll))).toEqual([]);
    // One single "Utenti" entry for every role: no separate entry for the platform users.
    expect(
      ids(visibleMenu(MENU, allowAll, allowAll, 'PSA')).filter((id) => id.includes('users')),
    ).toEqual(['users']);
    expect(ids(visibleMenu(MENU, allowAll, allowAll, 'PSA'))).toContain('dealers');
    expect(ids(visibleMenu(MENU, allowAll, allowAll, 'D'))).not.toContain('dealers');
    expect(ids(visibleMenu(MENU, (p) => p !== 'dealers:read', allowAll, 'PSA'))).not.toContain(
      'dealers',
    );
  });

  it('offers the groups to PSA and dealers and the group record to the SA only, with their own labels', () => {
    const labelOf = (role: 'PSA' | 'D' | 'SA' | 'CA') =>
      Object.fromEntries(
        visibleMenu(MENU, allowAll, allowAll, role).map((i) => [i.id, i.labelKey]),
      );
    expect(labelOf('PSA')).toMatchObject({ groups: 'MENU.GROUPS' });
    expect(labelOf('D')).toMatchObject({ groups: 'MENU.GROUPS' });
    expect(labelOf('PSA')).not.toHaveProperty('group-settings');
    expect(labelOf('D')).not.toHaveProperty('group-settings');
    expect(labelOf('SA')).toMatchObject({ account: 'MENU.ACCOUNT' });
    expect(labelOf('SA')).not.toHaveProperty('groups');
    expect(labelOf('CA')).toMatchObject({ account: 'MENU.ACCOUNT' });
  });

  describe('Account group of the administrators of a single group', () => {
    const entriesOf = (role: Role) => {
      const menu = visibleMenu(MENU, allowAll, allowAll, role);
      return {
        top: ids(menu),
        account: menu.find((i) => i.id === 'account')?.children?.map((c) => [c.id, c.labelKey]),
      };
    };

    it('gathers Gruppo, Aziende and Punti vendita under Account for the SA', () => {
      const { top, account } = entriesOf('SA');
      expect(account).toEqual([
        ['account-group', 'MENU.ACCOUNT_GROUP'],
        ['account-companies', 'MENU.COMPANIES'],
        ['account-places', 'MENU.PLACES'],
      ]);
      expect(top).not.toContain('companies');
      expect(top).not.toContain('places');
      expect(top).not.toContain('groups');
    });

    it.each(['CA', 'PA'] as const)(
      'gathers Aziende and Punti vendita under Account for %s',
      (role) => {
        const { top, account } = entriesOf(role);
        expect(account).toEqual([
          ['account-companies', 'MENU.COMPANIES'],
          ['account-places', 'MENU.PLACES'],
        ]);
        expect(top).not.toContain('companies');
        expect(top).not.toContain('places');
      },
    );

    it.each(['PSA', 'D'] as const)(
      'leaves Gruppi, Aziende and Punti vendita on top for %s',
      (role) => {
        const { top } = entriesOf(role);
        expect(top).toEqual(expect.arrayContaining(['groups', 'companies', 'places']));
        expect(top).not.toContain('account');
      },
    );

    it('keeps the permission of each child and hides Account when none is held', () => {
      const only = (permission: string) =>
        visibleMenu(MENU, (p) => p === permission, allowAll, 'CA')
          .find((i) => i.id === 'account')
          ?.children?.map((c) => c.id);
      expect(only('companies:read')).toEqual(['account-companies']);
      expect(only('places:read')).toEqual(['account-places']);
      expect(only('groups:read')).toBeUndefined();
      expect(
        visibleMenu(MENU, (p) => p === 'groups:read', allowAll, 'SA')
          .find((i) => i.id === 'account')
          ?.children?.map((c) => c.id),
      ).toEqual(['account-group']);
    });

    it('makes the pages of the children the active ones and the group the active parent', () => {
      const GROUP = '665f1c2e9b1d4a0012ab34a2';
      const menu = visibleMenu(MENU, allowAll, allowAll, 'CA');
      const linkOf = (item: MenuItem) =>
        item.groupPath === undefined ? item.route : `/groups/${GROUP}/${item.groupPath}`;
      const active = activeMenuIds(menu, linkOf, `/groups/${GROUP}/places`);
      expect([...active]).toEqual(['account-places']);
      expect([...activeParentIds(menu, active)]).toEqual(['account']);
    });
  });

  it('gives every child entry its own icon, different from its group and from its siblings', () => {
    const groups = MENU.filter((item) => item.children !== undefined);
    expect(groups.length).toBeGreaterThan(5);
    for (const group of groups) {
      const icons = group.children!.map((child) => child.icon);
      expect(icons, group.id).not.toContain(group.icon);
      expect(new Set(icons).size, group.id).toBe(icons.length);
    }
  });

  describe('entries that need a working group', () => {
    const GROUP_ONLY = [
      'fidelity',
      'products',
      'contacts',
      'documents',
      'warehouse',
      'stats',
      'table-states',
      'rooms-log',
      'integration-orders',
      'table-reservations',
      'calendar',
      'crm',
      'promotions',
    ];
    const idsFor = (role: Role, hasGroup: boolean) =>
      ids(visibleMenu(MENU, allowAll, allowAll, role, hasGroup));

    it('flags exactly Fidelity, Catalogo, Contatti, Statistiche and Promozioni', () => {
      expect(MENU.filter((i) => i.requiresGroup).map((i) => i.id)).toEqual(GROUP_ONLY);
    });

    it.each(['PSA', 'D'] as const)('hides them from %s without a working group', (role) => {
      for (const id of GROUP_ONLY) {
        expect(idsFor(role, false)).not.toContain(id);
        expect(idsFor(role, true)).toContain(id);
      }
      // The group-scoped entries that are not flagged stay as they were.
      expect(idsFor(role, false)).toEqual(expect.arrayContaining(['users', 'companies', 'trash']));
    });

    it.each(['SA', 'CA', 'PA'] as const)('shows them to %s, who always has a group', (role) => {
      for (const id of GROUP_ONLY) {
        expect(idsFor(role, true)).toContain(id);
      }
    });

    it('hides the children together with their parent', () => {
      const all = visibleMenu(MENU, allowAll, allowAll, 'PSA', false).flatMap((i) => [
        i.id,
        ...(i.children ?? []).map((c) => c.id),
      ]);
      expect(all).not.toContain('card-types');
      expect(all).not.toContain('product-favorites');
    });

    it('shows everything when the group is not specified (default)', () => {
      expect(ids(visibleMenu(MENU, allowAll, allowAll, 'PSA'))).toContain('fidelity');
    });
  });

  describe('active entry', () => {
    const GROUP = '665f1c2e9b1d4a0012ab34a2';
    const linkFor = (hasGroup: boolean) => (item: MenuItem) => {
      if (item.groupPath === undefined) {
        return item.route;
      }
      return hasGroup ? `/groups/${GROUP}/${item.groupPath}` : (item.allRoute ?? item.route);
    };
    const activeFor = (role: Role, hasGroup: boolean, url: string) => {
      const menu = visibleMenu(MENU, allowAll, allowAll, role, hasGroup);
      return [...activeMenuIds(menu, linkFor(hasGroup), url)];
    };

    it('highlights only the groups list on /groups/list without a working group', () => {
      expect(activeFor('PSA', false, '/groups/list')).toEqual(['groups']);
      expect(activeFor('D', false, '/groups/list?q=a')).toEqual(['groups']);
    });

    it('keeps the group record with the list for PSA and dealers, and with the account entry for SA', () => {
      expect(activeFor('PSA', true, `/groups/${GROUP}/settings`)).toEqual(['groups']);
      expect(activeFor('D', true, `/groups/${GROUP}/settings/taxes`)).toEqual(['groups']);
      expect(activeFor('SA', true, `/groups/${GROUP}/settings`)).toEqual(['account-group']);
    });

    it('on the chooser only the entry that sent the user there is active', () => {
      expect(activeFor('PSA', false, '/groups?to=fidelity/card-types').sort()).toEqual([]);
      expect(activeFor('SA', false, '/groups?to=settings')).toEqual(['account-group']);
    });

    it('without a group Aziende and Punti vendita are the cross-group lists, not the chooser', () => {
      expect(activeFor('PSA', false, '/companies')).toEqual(['companies']);
      expect(activeFor('D', false, '/places?groupId=x')).toEqual(['places']);
      expect(activeFor('PSA', false, '/groups?to=companies')).toEqual([]);
      expect(activeFor('PSA', false, '/groups?to=places')).toEqual([]);
      expect(MENU.find((i) => i.id === 'companies')).toMatchObject({ allRoute: '/companies' });
      expect(MENU.find((i) => i.id === 'places')).toMatchObject({ allRoute: '/places' });
    });

    it.each([
      ['companies', 'companies'],
      ['companies/c1', 'companies'],
      ['places/p1/devices', 'places'],
      ['users', 'users'],
      ['users/u1', 'users'],
      ['trash', 'trash'],
    ])('a page /groups/:id/%s of a group other than the working one highlights %s', (path, id) => {
      const OTHER = '665f1c2e9b1d4a0012ab34ff';
      expect(activeFor('PSA', false, `/groups/${OTHER}/${path}`)).toEqual([id]);
      expect(activeFor('PSA', true, `/groups/${OTHER}/${path}`)).toEqual([id]);
    });

    it('an e-mail template of a group other than the working one highlights the templates', () => {
      const OTHER = '665f1c2e9b1d4a0012ab34ff';
      expect(activeFor('PSA', true, `/groups/${OTHER}/email-templates/t1`)).toEqual([
        'email-templates',
      ]);
    });

    it('the record of a group (settings) of another group highlights Gruppi', () => {
      expect(activeFor('PSA', false, '/groups/665f1c2e9b1d4a0012ab34ff/settings/taxes')).toEqual([
        'groups',
      ]);
    });

    it('without a group the trash is the cross-group trash, not the chooser', () => {
      expect(activeFor('PSA', false, '/trash')).toEqual(['trash']);
      expect(activeFor('D', false, '/trash?tab=users')).toEqual(['trash']);
      expect(activeFor('PSA', false, '/groups?to=trash')).toEqual([]);
      expect(activeFor('PSA', true, '/trash')).toEqual(['trash']);
      expect(MENU.find((i) => i.id === 'trash')).toMatchObject({ allRoute: '/trash' });
    });

    it('with a group the cross-group lists still belong to Aziende and Punti vendita', () => {
      expect(activeFor('PSA', true, '/companies')).toEqual(['companies']);
      expect(activeFor('PSA', true, '/places')).toEqual(['places']);
    });

    it('on the chooser nothing is active without a valid destination', () => {
      for (const url of ['/groups', '/groups?to=evil', '/groups?to=//x', '/groups?to=']) {
        expect(activeFor('PSA', false, url)).toEqual([]);
      }
      expect(activeFor('PSA', false, `/groups/${GROUP}/companies`)).toEqual(['companies']);
    });

    it('accepts as destination only the page paths of the menu', () => {
      expect([...GROUP_TARGETS]).toEqual(
        expect.arrayContaining(['users', 'companies', 'places', 'trash', 'promotions']),
      );
      expect(chooserTarget('/groups?to=companies')).toBe('companies');
      expect(chooserTarget('/groups/?to=places#x')).toBe('places');
      for (const url of [
        '/groups',
        '/groups?to=evil',
        '/groups?to=companies/..',
        '/groups?to=%2F%2Fevil',
        '/groups?to=x&to=companies',
        '/groups/list?to=companies',
        '/users?to=companies',
        '/?to=companies',
      ]) {
        expect(chooserTarget(url), url).toBeNull();
      }
    });

    it.each([
      ['companies', 'companies'],
      ['places', 'places'],
      ['places/abc', 'places'],
      ['users', 'users'],
      ['trash', 'trash'],
      ['promotions', 'promotions'],
      ['fidelity/cards', 'fidelity-cards'],
      ['fidelity/points-collections', 'points-collections'],
      ['email-templates', 'email-templates'],
      ['tools/catalog-import-export', 'catalog-import-export'],
      ['tools/contacts-import-export', 'contacts-import-export'],
      ['tools/fidelity-cards-import-export', 'cards-import-export'],
      ['tools/deferred-invoices', 'deferred-invoices'],
      ['tools/tobacco-sync', 'tobacco-sync'],
    ])('with a group, /groups/:id/%s highlights only %s', (path, id) => {
      expect(activeFor('PSA', true, `/groups/${GROUP}/${path}`)).toEqual([id]);
    });

    it('never makes a parent the current page, even when it shares the link of its first child', () => {
      expect(activeFor('PSA', true, `/groups/${GROUP}/product-favorites`)).toEqual([
        'product-favorites',
      ]);
      expect(activeFor('PSA', true, `/groups/${GROUP}/fidelity/card-types`)).toEqual([
        'card-types',
      ]);
      expect(activeFor('PSA', true, `/groups/${GROUP}/fidelity/prize-catalogues`)).toEqual([
        'prize-catalogues',
      ]);
    });

    it('marks the parent the same way for every one of its children', () => {
      for (const role of ['PSA', 'D', 'SA', 'CA', 'PA'] as const) {
        for (const hasGroup of [false, true]) {
          const menu = visibleMenu(MENU, allowAll, allowAll, role, hasGroup);
          const link = linkFor(hasGroup);
          for (const parent of menu.filter((item) => item.children !== undefined)) {
            for (const child of parent.children!) {
              const active = activeMenuIds(menu, link, `${link(child)}/x`);
              const parents = activeParentIds(menu, active);
              const label = `${role} ${hasGroup} ${parent.id} > ${child.id}`;
              // Skip children that cannot be told apart from a sibling sharing their link.
              if (active.has(child.id)) {
                expect([...parents], label).toEqual([parent.id]);
                expect(active.has(parent.id), label).toBe(false);
              }
            }
          }
        }
      }
    });

    it('marks no parent when nothing inside it is current', () => {
      const menu = visibleMenu(MENU, allowAll, allowAll, 'PSA', true);
      const active = activeMenuIds(menu, linkFor(true), '/profile');
      expect([...activeParentIds(menu, active)]).toEqual([]);
    });

    it('matches whole segments, the home link only on the home page, and tolerates the fragment', () => {
      expect(activeFor('PSA', false, '/')).toEqual(['home']);
      expect(activeFor('PSA', false, '/profile#top')).toEqual(['profile']);
      expect(activeFor('PSA', false, '/profiles')).toEqual([]);
      expect(activeFor('PSA', false, '/unknown')).toEqual([]);
    });

    it('never highlights two leaf entries together, on any page of the menu', () => {
      const roles: Role[] = ['PSA', 'D', 'SA', 'CA', 'PA', 'E'];
      const known = [
        '/groups',
        '/groups/list',
        `/groups/${GROUP}/settings`,
        `/groups/${GROUP}/settings/features`,
        '/users/new',
        '/platform/users/new',
        '/activations/abc',
      ];
      for (const role of roles) {
        for (const hasGroup of [false, true]) {
          const menu = visibleMenu(MENU, allowAll, allowAll, role, hasGroup);
          const link = linkFor(hasGroup);
          const flat = menu.flatMap((item) => [item, ...(item.children ?? [])]);
          const urls = [...known, ...flat.flatMap((item) => [link(item), `${link(item)}/x/y`])];
          for (const url of urls) {
            const active = activeMenuIds(menu, link, url);
            const leaves = flat.filter(
              (item) => item.children === undefined && active.has(item.id),
            );
            const links = new Set(leaves.map((item) => link(item)));
            expect(links.size, `${role} ${hasGroup} ${url}`).toBeLessThanOrEqual(1);
          }
        }
      }
    });
  });
});

describe('isAllowed', () => {
  const context = (over: Partial<AccessContext> = {}): AccessContext => ({
    can: () => true,
    hasFeature: () => true,
    role: 'SA',
    hasGroup: true,
    ...over,
  });

  it('allows an entry with no conditions to everyone, even without a role', () => {
    expect(isAllowed({}, context({ role: undefined }))).toBe(true);
  });

  it('checks the permission, all the further permissions and any of the alternatives', () => {
    const can = (permission: string) => ['a', 'b'].includes(permission);
    expect(isAllowed({ permission: 'a' }, context({ can }))).toBe(true);
    expect(isAllowed({ permission: 'z' }, context({ can }))).toBe(false);
    expect(isAllowed({ permission: 'a', permissions: ['b'] }, context({ can }))).toBe(true);
    expect(isAllowed({ permission: 'a', permissions: ['b', 'z'] }, context({ can }))).toBe(false);
    expect(isAllowed({ anyPermission: ['z', 'b'] }, context({ can }))).toBe(true);
    expect(isAllowed({ anyPermission: ['z', 'y'] }, context({ can }))).toBe(false);
  });

  it('checks the management of the permissions of other users, missing by default', () => {
    expect(isAllowed({ managesPermissions: true }, context({ managesPermissions: true }))).toBe(
      true,
    );
    expect(isAllowed({ managesPermissions: true }, context({ managesPermissions: false }))).toBe(
      false,
    );
    expect(isAllowed({ managesPermissions: true }, context())).toBe(false);
    expect(isAllowed({}, context({ managesPermissions: false }))).toBe(true);
  });

  it('checks the roles and the excluded roles; an unknown role fails the first, passes the second', () => {
    expect(isAllowed({ roles: ['PSA', 'SA'] }, context())).toBe(true);
    expect(isAllowed({ roles: ['PSA'] }, context())).toBe(false);
    expect(isAllowed({ roles: ['PSA'] }, context({ role: undefined }))).toBe(false);
    expect(isAllowed({ exceptRoles: ['SA'] }, context())).toBe(false);
    expect(isAllowed({ exceptRoles: ['PSA'] }, context())).toBe(true);
    expect(isAllowed({ exceptRoles: ['SA'] }, context({ role: undefined }))).toBe(true);
  });

  it('checks the feature, unless the role is one that does not need it', () => {
    const off = { hasFeature: () => false };
    expect(isAllowed({ feature: 'x' }, context())).toBe(true);
    expect(isAllowed({ feature: 'x' }, context(off))).toBe(false);
    expect(isAllowed({ feature: 'x', featureUnlessRoles: ['SA'] }, context(off))).toBe(true);
    expect(isAllowed({ feature: 'x', featureUnlessRoles: ['PSA'] }, context(off))).toBe(false);
    expect(
      isAllowed(
        { feature: 'x', featureUnlessRoles: ['PSA'] },
        context({ ...off, role: undefined }),
      ),
    ).toBe(false);
  });

  it('checks the working group, in both directions', () => {
    expect(isAllowed({ requiresGroup: true }, context())).toBe(true);
    expect(isAllowed({ requiresGroup: true }, context({ hasGroup: false }))).toBe(false);
    expect(isAllowed({ withoutGroup: true }, context())).toBe(false);
    expect(isAllowed({ withoutGroup: true }, context({ hasGroup: false }))).toBe(true);
  });

  it('uses the conditions of the cross-group page instead of its own while there is no group', () => {
    const conditions = {
      permission: 'group.read',
      allRouteConditions: { roles: ['PSA'] as Role[], permission: 'all.read' },
    };
    const can = (permission: string) => permission === 'all.read';
    expect(isAllowed(conditions, context({ can, hasGroup: false, role: 'PSA' }))).toBe(true);
    expect(isAllowed(conditions, context({ can, hasGroup: false, role: 'SA' }))).toBe(false);
    // With a working group the page of the group decides.
    expect(isAllowed(conditions, context({ can, role: 'PSA' }))).toBe(false);
  });
});

describe('menuLink and chooserQuery', () => {
  const group = { route: '/groups', groupPath: 'users' };

  it('links the page of the working group, the cross-group page or the fallback route', () => {
    expect(menuLink({ route: '/profile' }, 'g1')).toBe('/profile');
    expect(menuLink(group, 'g1')).toBe('/groups/g1/users');
    expect(menuLink(group, null)).toBe('/groups');
    expect(menuLink({ ...group, allRoute: '/users' }, null)).toBe('/users');
    expect(menuLink({ ...group, allRoute: '/users' }, 'g1')).toBe('/groups/g1/users');
  });

  it('asks the chooser for the page the user wanted, only while it is the chooser that is linked', () => {
    expect(chooserQuery(group, null)).toEqual({ to: 'users' });
    expect(chooserQuery(group, 'g1')).toBeNull();
    expect(chooserQuery({ ...group, allRoute: '/users' }, null)).toBeNull();
    expect(chooserQuery({ route: '/profile' }, null)).toBeNull();
    expect(chooserQuery({ route: '/tools/x', groupPath: 'x' }, null)).toBeNull();
  });
});
