import { InjectionToken } from '@angular/core';
import { IconName } from '../../shared/ui/icon/icons';
import { Role } from '../session/session.types';

/**
 * The conditions that make a page, a menu entry or a search entry available to the current user:
 * the one shared definition of "visible" (menu, search and the tabs of a page).
 */
export interface AccessConditions {
  /** Permission required to see the entry (checked against the session, see `isAllowed`). */
  readonly permission?: string;
  /** Further permissions, all required (a page that needs the read permission and a write one). */
  readonly permissions?: readonly string[];
  /** Permissions of which the user must hold at least one to see the entry (alternative to `permission`). */
  readonly anyPermission?: readonly string[];
  /** Roles that see the entry (any role when omitted). */
  readonly roles?: readonly Role[];
  /** Roles that do not see the entry (e.g. because they find it under another group of the menu). */
  readonly exceptRoles?: readonly Role[];
  /** Feature (company/store module) that must be enabled to see the entry. */
  readonly feature?: string;
  /**
   * Roles that see the entry whether or not `feature` is enabled (privileged roles configure what
   * the group does not use yet).
   */
  readonly featureUnlessRoles?: readonly Role[];
  /**
   * Whether the entry (and its children) is shown only while a working group is selected. PSA and
   * dealers must pick one; SA, CA and PA always have theirs.
   */
  readonly requiresGroup?: true;
  /** Whether the entry is shown only while NO working group is selected (cross-group pages). */
  readonly withoutGroup?: true;
  /**
   * Whether the entry needs the user to manage the permissions of other users (the flag of the
   * session, not a permission: PSA and dealers always have it, the others when their matrix says so).
   */
  readonly managesPermissions?: true;
  /**
   * Conditions evaluated INSTEAD of the ones above while no working group is selected, for an
   * entry whose link then resolves to its `allRoute` (a cross-group page guarded differently from
   * the group page). Ignored when a working group is selected.
   */
  readonly allRouteConditions?: AccessConditions;
}

/** What the conditions are checked against: the current user and working group. */
export interface AccessContext {
  /** Whether the current user holds a permission. */
  readonly can: (permission: string) => boolean;
  /** Whether a feature is enabled for the current context. */
  readonly hasFeature: (feature: string) => boolean;
  /** Role of the current user (if known), for entries limited to some roles. */
  readonly role?: Role;
  /** Whether a working group is selected (entries with `requiresGroup` need it). */
  readonly hasGroup: boolean;
  /** Whether the user manages the permissions of other users (entries with `managesPermissions` need it). */
  readonly managesPermissions?: boolean;
}

/**
 * Whether the conditions hold in the context: the single predicate behind the menu, the tabs of
 * the pages and the global search.
 *
 * @param given What the entry requires; no condition means always allowed (`allRouteConditions`
 * replace them while there is no working group).
 * @param context The current user, features and working group.
 * @returns `true` when every condition holds.
 */
export function isAllowed(given: AccessConditions, context: AccessContext): boolean {
  const { can, hasFeature, role, hasGroup, managesPermissions } = context;
  const conditions =
    !hasGroup && given.allRouteConditions !== undefined ? given.allRouteConditions : given;
  return (
    (conditions.permission === undefined || can(conditions.permission)) &&
    (conditions.permissions === undefined || conditions.permissions.every(can)) &&
    (conditions.anyPermission === undefined || conditions.anyPermission.some(can)) &&
    (conditions.roles === undefined || (role !== undefined && conditions.roles.includes(role))) &&
    (conditions.exceptRoles === undefined ||
      role === undefined ||
      !conditions.exceptRoles.includes(role)) &&
    (conditions.feature === undefined ||
      hasFeature(conditions.feature) ||
      (role !== undefined && conditions.featureUnlessRoles?.includes(role) === true)) &&
    (conditions.requiresGroup === undefined || hasGroup) &&
    (conditions.withoutGroup === undefined || !hasGroup) &&
    (conditions.managesPermissions === undefined || managesPermissions === true)
  );
}

/** A navigation entry of the side menu. */
export interface MenuItem extends AccessConditions {
  /** Stable identifier. */
  readonly id: string;
  /** Dictionary key of the label. */
  readonly labelKey: string;
  /** Icon shown before the label. */
  readonly icon: IconName;
  /** Router link of the entry. */
  readonly route: string;
  /**
   * Page of the working group (`/groups/{id}/<groupPath>`); `route` is the fallback while a
   * PSA or dealer has not chosen a group.
   */
  readonly groupPath?: string;
  /**
   * Cross-group list a PSA or dealer with no working group goes to, instead of the group chooser
   * that `route` is.
   */
  readonly allRoute?: string;
  /**
   * Extra path patterns (`*` stands for one segment) on which the entry is the active one, for
   * pages that belong to it without sitting under its own link.
   */
  readonly alsoActiveFor?: readonly string[];
  /**
   * Query parameters the link keeps from the current URL while the user is inside the same
   * section (the pages under `/groups/<id>/<first segment of groupPath>`), e.g. the shared filters.
   */
  readonly carriesQuery?: readonly string[];
  /** Counter shown next to the label: `securityAlerts` is the number of new security alerts of the activity log. */
  readonly badge?: 'securityAlerts';
  /**
   * Sub-entries; a group without any visible child is hidden. An entry with children is only a
   * collapsible group of the menu: it has no page of its own (its `route` is never linked).
   */
  readonly children?: readonly MenuItem[];
}

/** Shared filter parameters of the statistics pages: they follow the user from one page to another. */
const STATS_FILTERS = [
  'period',
  'from',
  'to',
  'fromTime',
  'toTime',
  'places',
  'vs',
  'grain',
] as const;

/** Menu configuration. Entries for each area are added by the steps that create their pages. */
export const MENU: readonly MenuItem[] = [
  { id: 'home', labelKey: 'MENU.HOME', icon: 'home', route: '/' },
  {
    id: 'profile',
    labelKey: 'MENU.PROFILE',
    icon: 'user',
    route: '/profile',
    permission: 'profile:read',
  },
  {
    id: 'users',
    labelKey: 'MENU.USERS',
    icon: 'users',
    route: '/users',
    groupPath: 'users',
    permission: 'users:read',
  },
  {
    id: 'dealers',
    labelKey: 'MENU.DEALERS',
    icon: 'building',
    route: '/dealers',
    permission: 'dealers:read',
    roles: ['PSA'],
  },
  {
    id: 'groups',
    // The record of a group is reached from the list, so the list stays the active entry.
    alsoActiveFor: ['/groups/*/settings'],
    labelKey: 'MENU.GROUPS',
    icon: 'building',
    route: '/groups/list',
    permission: 'groups:read',
    roles: ['PSA', 'D'],
  },
  {
    // The administrators of a single group (SA, CA, PA) find their group, companies and places together.
    id: 'account',
    labelKey: 'MENU.ACCOUNT',
    icon: 'briefcase',
    route: '/groups',
    roles: ['SA', 'CA', 'PA'],
    children: [
      {
        id: 'account-group',
        labelKey: 'MENU.ACCOUNT_GROUP',
        icon: 'settings',
        route: '/groups',
        groupPath: 'settings',
        permission: 'groups:read',
        roles: ['SA'],
      },
      {
        id: 'account-companies',
        labelKey: 'MENU.COMPANIES',
        icon: 'building',
        route: '/groups',
        groupPath: 'companies',
        allRoute: '/companies',
        alsoActiveFor: ['/companies'],
        permission: 'companies:read',
      },
      {
        id: 'account-places',
        labelKey: 'MENU.PLACES',
        icon: 'store',
        route: '/groups',
        groupPath: 'places',
        allRoute: '/places',
        alsoActiveFor: ['/places'],
        permission: 'places:read',
      },
    ],
  },
  {
    id: 'companies',
    labelKey: 'MENU.COMPANIES',
    icon: 'building',
    route: '/groups',
    groupPath: 'companies',
    allRoute: '/companies',
    alsoActiveFor: ['/companies'],
    permission: 'companies:read',
    exceptRoles: ['SA', 'CA', 'PA'],
  },
  {
    id: 'places',
    labelKey: 'MENU.PLACES',
    icon: 'store',
    route: '/groups',
    groupPath: 'places',
    allRoute: '/places',
    alsoActiveFor: ['/places'],
    permission: 'places:read',
    exceptRoles: ['SA', 'CA', 'PA'],
  },
  {
    id: 'fidelity',
    requiresGroup: true,
    labelKey: 'MENU.FIDELITY',
    icon: 'heart',
    route: '/groups',
    groupPath: 'fidelity/cards',
    children: [
      {
        id: 'fidelity-cards',
        labelKey: 'MENU.FIDELITY_CARDS',
        icon: 'card',
        route: '/groups',
        groupPath: 'fidelity/cards',
        permission: 'fidelity:read',
      },
      {
        id: 'card-types',
        labelKey: 'MENU.CARD_TYPES',
        icon: 'id-card',
        route: '/groups',
        groupPath: 'fidelity/card-types',
        permission: 'fidelity:read',
      },
      {
        id: 'points-collections',
        labelKey: 'MENU.POINTS_COLLECTIONS',
        icon: 'star',
        route: '/groups',
        groupPath: 'fidelity/points-collections',
        permission: 'fidelity:read',
      },
      {
        id: 'prize-catalogues',
        labelKey: 'MENU.PRIZE_CATALOGUES',
        icon: 'gift',
        route: '/groups',
        groupPath: 'fidelity/prize-catalogues',
        permission: 'fidelity:read',
      },
    ],
  },
  {
    id: 'products',
    requiresGroup: true,
    labelKey: 'MENU.CATALOG',
    icon: 'tag',
    route: '/groups',
    groupPath: 'product-favorites',
    children: [
      {
        id: 'product-favorites',
        labelKey: 'MENU.PRODUCT_FAVORITES',
        icon: 'star',
        route: '/groups',
        groupPath: 'product-favorites',
        permission: 'products:read',
      },
      {
        id: 'products-list',
        labelKey: 'MENU.PRODUCTS_LIST',
        icon: 'package',
        route: '/groups',
        groupPath: 'products',
        permission: 'products:read',
      },
      {
        id: 'services-list',
        labelKey: 'MENU.SERVICES_LIST',
        icon: 'wrench',
        route: '/groups',
        groupPath: 'services',
        permission: 'products:read',
        feature: 'services',
      },
      {
        id: 'modifiers-list',
        labelKey: 'MENU.MODIFIERS_LIST',
        icon: 'layers',
        route: '/groups',
        groupPath: 'product-modifiers',
        permission: 'products:read',
        feature: 'productsVariants',
      },
      {
        id: 'tobacco-products-list',
        labelKey: 'MENU.TOBACCO_PRODUCTS_LIST',
        icon: 'cigarette',
        route: '/groups',
        groupPath: 'tobacco-products',
        permission: 'products:read',
        feature: 'tobaccosGamesMonopoly',
      },
      {
        id: 'product-categories',
        labelKey: 'MENU.PRODUCT_CATEGORIES',
        icon: 'folder',
        route: '/groups',
        groupPath: 'product-categories',
        permission: 'products:read',
      },
      {
        id: 'product-departments',
        labelKey: 'MENU.PRODUCT_DEPARTMENTS',
        icon: 'grid',
        route: '/groups',
        groupPath: 'product-departments',
        permission: 'products:read',
        feature: 'cash',
      },
      {
        id: 'product-brands',
        labelKey: 'MENU.PRODUCT_BRANDS',
        icon: 'award',
        route: '/groups',
        groupPath: 'product-brands',
        permission: 'products:read',
      },
      {
        id: 'product-attribute-groups',
        labelKey: 'MENU.PRODUCT_ATTRIBUTES',
        icon: 'list',
        route: '/groups',
        groupPath: 'product-attribute-groups',
        permission: 'products:read',
      },
      {
        id: 'media',
        labelKey: 'MENU.MEDIA',
        icon: 'image',
        route: '/groups',
        groupPath: 'media',
        anyPermission: ['products:read', 'companies:read'],
      },
    ],
  },
  {
    id: 'contacts',
    requiresGroup: true,
    labelKey: 'MENU.CONTACTS',
    icon: 'contacts',
    route: '/groups',
    groupPath: 'contacts',
    children: [
      {
        id: 'contacts-list',
        labelKey: 'MENU.CONTACTS_LIST',
        icon: 'user',
        route: '/groups',
        groupPath: 'contacts',
        permission: 'contacts:read',
      },
      {
        id: 'contact-groups',
        labelKey: 'MENU.CONTACT_GROUPS',
        icon: 'users',
        route: '/groups',
        groupPath: 'contact-groups',
        permission: 'contacts:read',
      },
    ],
  },
  {
    id: 'documents',
    requiresGroup: true,
    labelKey: 'MENU.DOCUMENTS',
    icon: 'receipt',
    route: '/groups',
    groupPath: 'documents/invoices',
    children: [
      {
        id: 'documents-invoices',
        labelKey: 'MENU.DOCUMENTS_INVOICES',
        icon: 'log',
        route: '/groups',
        groupPath: 'documents/invoices',
        permission: 'documents:read',
      },
      {
        id: 'documents-credit-notes',
        labelKey: 'MENU.DOCUMENTS_CREDIT_NOTES',
        icon: 'refresh',
        route: '/groups',
        groupPath: 'documents/credit-notes',
        permission: 'documents:read',
      },
      {
        id: 'documents-delivery-notes',
        labelKey: 'MENU.DOCUMENTS_DELIVERY_NOTES',
        icon: 'package',
        route: '/groups',
        groupPath: 'documents/delivery-notes',
        permission: 'documents:read',
      },
      {
        id: 'documents-estimates',
        labelKey: 'MENU.DOCUMENTS_ESTIMATES',
        icon: 'book',
        route: '/groups',
        groupPath: 'documents/estimates',
        permission: 'documents:read',
      },
      {
        id: 'documents-proforma',
        labelKey: 'MENU.DOCUMENTS_PROFORMA',
        icon: 'tag',
        route: '/groups',
        groupPath: 'documents/proforma-invoices',
        permission: 'documents:read',
      },
      {
        id: 'documents-customer-orders',
        labelKey: 'MENU.DOCUMENTS_CUSTOMER_ORDERS',
        icon: 'cart',
        route: '/groups',
        groupPath: 'documents/customer-orders',
        permission: 'documents:read',
      },
      {
        id: 'documents-supplier-orders',
        labelKey: 'MENU.DOCUMENTS_SUPPLIER_ORDERS',
        icon: 'store',
        route: '/groups',
        groupPath: 'documents/supplier-orders',
        permission: 'documents:read',
      },
      {
        id: 'documents-passive-invoices',
        labelKey: 'MENU.DOCUMENTS_PASSIVE_INVOICES',
        icon: 'release',
        route: '/groups',
        groupPath: 'documents/passive-invoices',
        permission: 'documents:read',
      },
      {
        id: 'documents-receipts',
        labelKey: 'MENU.DOCUMENTS_RECEIPTS',
        icon: 'card',
        route: '/groups',
        groupPath: 'documents/receipts',
        permission: 'sales:read',
      },
      {
        id: 'documents-charges',
        labelKey: 'MENU.DOCUMENTS_CHARGES',
        icon: 'wallet',
        route: '/groups',
        groupPath: 'documents/charges',
        permission: 'sales:read',
      },
      {
        id: 'documents-closures',
        labelKey: 'MENU.DOCUMENTS_CLOSURES',
        icon: 'table',
        route: '/groups',
        groupPath: 'documents/closures',
        permission: 'documents:read',
      },
      {
        id: 'documents-shifts',
        labelKey: 'MENU.DOCUMENTS_SHIFTS',
        icon: 'clock',
        route: '/groups',
        groupPath: 'documents/shifts',
        permission: 'documents:read',
      },
      {
        id: 'documents-workshifts',
        labelKey: 'MENU.DOCUMENTS_WORKSHIFTS',
        icon: 'briefcase',
        route: '/groups',
        groupPath: 'documents/workshifts',
        permission: 'documents:read',
      },
      {
        id: 'documents-tickets',
        labelKey: 'MENU.DOCUMENTS_TICKETS',
        icon: 'gift',
        route: '/groups',
        groupPath: 'documents/tickets',
        permission: 'documents:read',
      },
      {
        id: 'documents-receipts-invoices',
        labelKey: 'MENU.DOCUMENTS_RECEIPTS_INVOICES',
        icon: 'columns',
        route: '/groups',
        groupPath: 'documents/receipts-invoices',
        permission: 'documents:read',
      },
    ],
  },
  {
    // The warehouse module of the group (MG9: movements, stock, inventories, reorder and tools).
    id: 'warehouse',
    requiresGroup: true,
    labelKey: 'MENU.WAREHOUSE',
    icon: 'package',
    route: '/groups',
    groupPath: 'warehouse/movements',
    children: [
      {
        id: 'warehouse-movements',
        labelKey: 'MENU.WAREHOUSE_MOVEMENTS',
        icon: 'list',
        route: '/groups',
        groupPath: 'warehouse/movements',
        permission: 'warehouse:read',
        feature: 'warehouse',
      },
      {
        id: 'warehouse-stock',
        labelKey: 'MENU.WAREHOUSE_STOCK',
        icon: 'layers',
        route: '/groups',
        groupPath: 'warehouse/stock',
        permission: 'warehouse:read',
        feature: 'warehouse',
      },
      {
        id: 'warehouse-stock-at-date',
        labelKey: 'MENU.WAREHOUSE_STOCK_AT_DATE',
        icon: 'clock',
        route: '/groups',
        groupPath: 'warehouse/stock-at-date',
        permission: 'warehouse:read',
        feature: 'warehouse',
      },
      {
        id: 'warehouse-inventories',
        labelKey: 'MENU.WAREHOUSE_INVENTORIES',
        icon: 'receipt',
        route: '/groups',
        groupPath: 'warehouse/inventories',
        permission: 'warehouse:read',
        feature: 'warehouse',
      },
      {
        id: 'warehouse-lots-stock',
        labelKey: 'MENU.WAREHOUSE_LOTS_STOCK',
        icon: 'tag',
        route: '/groups',
        groupPath: 'warehouse/lots-stock',
        permission: 'warehouse:read',
        feature: 'stockTracking',
      },
      {
        id: 'warehouse-lots-expiring',
        labelKey: 'MENU.WAREHOUSE_LOTS_EXPIRING',
        icon: 'alert',
        route: '/groups',
        groupPath: 'warehouse/lots-expiring',
        permission: 'warehouse:read',
        feature: 'stockTracking',
      },
      {
        id: 'warehouse-serials',
        labelKey: 'MENU.WAREHOUSE_SERIALS',
        icon: 'id-card',
        route: '/groups',
        groupPath: 'warehouse/serials',
        permission: 'warehouse:read',
        feature: 'stockTracking',
      },
      {
        id: 'warehouse-traceability',
        labelKey: 'MENU.WAREHOUSE_TRACEABILITY',
        icon: 'share',
        route: '/groups',
        groupPath: 'warehouse/traceability',
        permission: 'warehouse:read',
        feature: 'stockTracking',
      },
      {
        id: 'warehouse-movements-print',
        labelKey: 'MENU.WAREHOUSE_MOVEMENTS_PRINT',
        icon: 'log',
        route: '/groups',
        groupPath: 'warehouse/movements-print',
        permission: 'warehouse:read',
        feature: 'warehouse',
      },
      {
        id: 'warehouse-reorder',
        labelKey: 'MENU.WAREHOUSE_REORDER',
        icon: 'cart',
        route: '/groups',
        groupPath: 'warehouse/reorder',
        permission: 'warehouse:read',
        feature: 'warehouse',
      },
      {
        id: 'warehouse-tools',
        labelKey: 'MENU.WAREHOUSE_TOOLS',
        icon: 'wrench',
        route: '/groups',
        groupPath: 'warehouse/tools/reset',
        permission: 'warehouse:reset',
        permissions: ['warehouse:read'],
        feature: 'warehouse',
      },
    ],
  },
  {
    id: 'stats',
    requiresGroup: true,
    labelKey: 'MENU.STATS',
    icon: 'chart',
    route: '/groups',
    groupPath: 'stats',
    carriesQuery: STATS_FILTERS,
    children: [
      {
        id: 'stats-dashboard',
        labelKey: 'STATS.DASHBOARD.TITLE',
        icon: 'gauge',
        route: '/groups',
        groupPath: 'stats',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-sales',
        labelKey: 'STATS.SALES.TITLE',
        icon: 'cart',
        route: '/groups',
        groupPath: 'stats/sales',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-payments',
        labelKey: 'STATS.PAYMENTS.TITLE',
        icon: 'wallet',
        route: '/groups',
        groupPath: 'stats/payments',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-devices',
        labelKey: 'STATS.DEVICES.TITLE',
        icon: 'monitor',
        route: '/groups',
        groupPath: 'stats/devices',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-channels',
        labelKey: 'STATS.CHANNELS.TITLE',
        icon: 'share',
        route: '/groups',
        groupPath: 'stats/channels',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-time-slots',
        labelKey: 'STATS.TIME_SLOTS.TITLE',
        icon: 'clock',
        route: '/groups',
        groupPath: 'stats/time-slots',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-categories',
        labelKey: 'STATS.CATEGORIES.TITLE',
        icon: 'pie',
        route: '/groups',
        groupPath: 'stats/categories',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-operators',
        labelKey: 'STATS.OPERATORS.TITLE',
        icon: 'user-check',
        route: '/groups',
        groupPath: 'stats/operators',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-customers',
        labelKey: 'STATS.CUSTOMERS.TITLE',
        icon: 'users',
        route: '/groups',
        groupPath: 'stats/customers',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-advanced',
        labelKey: 'STATS.ADVANCED.TITLE',
        icon: 'table',
        route: '/groups',
        groupPath: 'stats/advanced-report',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-compare',
        labelKey: 'STATS.COMPARE.TITLE',
        icon: 'columns',
        route: '/groups',
        groupPath: 'stats/compare',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
      },
      {
        id: 'stats-tgm',
        labelKey: 'STATS.TGM.TITLE',
        icon: 'dice',
        route: '/groups',
        groupPath: 'stats/tgm',
        permission: 'stats:read',
        carriesQuery: STATS_FILTERS,
        feature: 'tobaccosGamesMonopoly',
      },
    ],
  },
  {
    // The open checks of the tables: only for the groups with the rooms module (PSA and dealers too).
    id: 'table-states',
    requiresGroup: true,
    labelKey: 'MENU.TABLE_STATES',
    icon: 'table',
    route: '/groups',
    groupPath: 'table-states',
    permission: 'tableStates:read',
    feature: 'rooms',
  },
  {
    // What the operators did at the tables: same module as the open checks, its own permission.
    id: 'rooms-log',
    requiresGroup: true,
    labelKey: 'MENU.ROOMS_LOG',
    icon: 'list',
    route: '/groups',
    groupPath: 'rooms-log',
    permission: 'roomsLog:read',
    feature: 'rooms',
  },
  {
    // The orders the integrations (self-ordering, delivery) sent to the points of sale, read only.
    id: 'integration-orders',
    requiresGroup: true,
    labelKey: 'MENU.INTEGRATION_ORDERS',
    icon: 'cart',
    route: '/groups',
    groupPath: 'integration-orders',
    permission: 'integrationOrders:read',
  },
  {
    // The table reservations, read only: the same module as the open checks.
    id: 'table-reservations',
    requiresGroup: true,
    labelKey: 'MENU.TABLE_RESERVATIONS',
    icon: 'clock',
    route: '/groups',
    groupPath: 'table-reservations',
    permission: 'tableReservations:read',
    feature: 'rooms',
  },
  {
    // The calendar and the appointments of a point of sale.
    id: 'calendar',
    requiresGroup: true,
    labelKey: 'MENU.CALENDAR',
    icon: 'calendar',
    route: '/groups',
    groupPath: 'calendar',
    permission: 'calendar:read',
    feature: 'appointments',
  },
  {
    id: 'crm',
    requiresGroup: true,
    labelKey: 'MENU.CRM',
    icon: 'users',
    route: '/groups',
    groupPath: 'crm',
    permission: 'crm:read',
  },
  {
    id: 'promotions',
    requiresGroup: true,
    labelKey: 'MENU.PROMOTIONS',
    icon: 'tag',
    route: '/groups',
    groupPath: 'promotions',
    permission: 'products:read',
  },
  {
    id: 'flite',
    labelKey: 'MENU.FLITE',
    icon: 'users',
    route: '/flite',
    permission: 'flite:read',
    roles: ['PSA', 'D'],
  },
  {
    id: 'activations',
    labelKey: 'MENU.ACTIVATIONS',
    icon: 'log',
    route: '/activations',
    permission: 'activations:read',
    roles: ['PSA', 'D'],
  },
  {
    id: 'activations-stats',
    labelKey: 'MENU.ACTIVATIONS_STATS',
    icon: 'chart',
    route: '/activations/stats',
    permission: 'activations:read',
    roles: ['PSA', 'D'],
  },
  {
    id: 'tools',
    labelKey: 'MENU.TOOLS',
    // Not 'settings': that icon belongs to the "Impostazioni" entry shown to the same role.
    icon: 'more',
    route: '/tools/new-customer',
    children: [
      {
        id: 'new-customer',
        labelKey: 'MENU.NEW_CUSTOMER',
        icon: 'plus',
        route: '/tools/new-customer',
        permission: 'groups:create',
        roles: ['PSA', 'D'],
      },
      {
        id: 'diagnostics',
        labelKey: 'MENU.DIAGNOSTICS',
        icon: 'pulse',
        route: '/tools/diagnostics',
        permission: 'places:read',
      },
      {
        id: 'error-documents',
        labelKey: 'MENU.ERROR_DOCUMENTS',
        icon: 'alert',
        route: '/tools/error-documents',
        permission: 'errorDocuments:read',
        roles: ['PSA', 'D'],
      },
      {
        id: 'tobaccos',
        labelKey: 'MENU.TOBACCOS',
        icon: 'cigarette',
        route: '/tools/tobaccos',
        permission: 'tobaccos:read',
        roles: ['PSA'],
      },
      {
        id: 'e-invoicing',
        labelKey: 'MENU.E_INVOICING',
        icon: 'receipt',
        route: '/tools/e-invoicing',
        permission: 'eInvoicingAccounts:manage',
        roles: ['PSA'],
      },
      {
        id: 'integrators',
        labelKey: 'MENU.INTEGRATORS',
        icon: 'share',
        route: '/tools/integrators',
        permission: 'integrators:read',
        roles: ['PSA'],
      },
      {
        id: 'catalog-import-export',
        labelKey: 'MENU.CATALOG_IMPORT_EXPORT',
        icon: 'package',
        route: '/groups',
        groupPath: 'tools/catalog-import-export',
        permission: 'products:read',
        requiresGroup: true,
      },
      {
        id: 'contacts-import-export',
        labelKey: 'MENU.CONTACTS_IMPORT_EXPORT',
        icon: 'contacts',
        route: '/groups',
        groupPath: 'tools/contacts-import-export',
        permission: 'contacts:export',
        requiresGroup: true,
      },
      {
        id: 'cards-import-export',
        labelKey: 'MENU.CARDS_IMPORT_EXPORT',
        icon: 'id-card',
        route: '/groups',
        groupPath: 'tools/fidelity-cards-import-export',
        permission: 'fidelityCards:export',
        requiresGroup: true,
      },
      {
        id: 'deferred-invoices',
        labelKey: 'MENU.DEFERRED_INVOICES',
        icon: 'layers',
        route: '/groups',
        groupPath: 'tools/deferred-invoices',
        permission: 'documents:read',
        requiresGroup: true,
      },
      {
        id: 'tobacco-sync',
        labelKey: 'MENU.TOBACCO_SYNC',
        icon: 'refresh',
        route: '/groups',
        groupPath: 'tools/tobacco-sync',
        permission: 'tobaccos:sync',
        feature: 'tobaccosGamesMonopoly',
        requiresGroup: true,
      },
      {
        id: 'email-templates',
        labelKey: 'MENU.EMAIL_TEMPLATES',
        icon: 'mail',
        route: '/groups',
        groupPath: 'email-templates',
        permission: 'places:read',
        feature: 'email',
        requiresGroup: true,
      },
    ],
  },
  {
    id: 'settings',
    labelKey: 'MENU.SETTINGS',
    icon: 'settings',
    route: '/settings/price-list',
    children: [
      {
        id: 'price-list',
        labelKey: 'MENU.PRICE_LIST',
        icon: 'tag',
        route: '/settings/price-list',
        permission: 'activations:manage',
        roles: ['PSA'],
      },
      {
        id: 'countries',
        labelKey: 'MENU.COUNTRIES',
        icon: 'globe',
        route: '/settings/countries',
        permission: 'countries:manage',
        roles: ['PSA'],
      },
      {
        id: 'security',
        labelKey: 'MENU.SECURITY',
        icon: 'shield',
        route: '/settings/security',
        permission: 'securityPolicy:manage',
        roles: ['PSA'],
      },
    ],
  },
  {
    id: 'releases',
    labelKey: 'MENU.RELEASES',
    icon: 'release',
    route: '/releases',
    roles: ['PSA', 'D'],
  },
  {
    id: 'trash',
    labelKey: 'MENU.TRASH',
    icon: 'trash',
    route: '/groups',
    groupPath: 'trash',
    allRoute: '/trash',
    alsoActiveFor: ['/trash'],
    // The pages of the group: the kinds of its trash (companies, places, users, products, contacts,
    // images; the images of the library are read with the products or the companies permission).
    anyPermission: [
      'companies:read',
      'places:read',
      'users:read',
      'products:read',
      'contacts:read',
    ],
    // The cross-group trash (`/trash`): PSA and dealers, with the kinds that page has.
    allRouteConditions: {
      roles: ['PSA', 'D'],
      anyPermission: ['companies:read', 'places:read', 'users:read', 'groups:trash'],
    },
  },
  {
    id: 'activity-log',
    labelKey: 'MENU.ACTIVITY_LOG',
    icon: 'log',
    route: '/activity-log',
    permission: 'activityLog:read',
    badge: 'securityAlerts',
  },
  { id: 'manual', labelKey: 'MENU.MANUAL', icon: 'book', route: '/manual' },
];

/** Menu entries used by the shell; tests (or future steps) can provide a different set. */
export const MENU_ITEMS = new InjectionToken<readonly MenuItem[]>('MENU_ITEMS', {
  providedIn: 'root',
  factory: () => MENU,
});

/**
 * Filters the menu by permission, role, enabled feature and working group. Pure: the predicates come from the caller.
 * A group whose children are all hidden is hidden too.
 *
 * @param items Menu configuration.
 * @param can Whether the current user holds a permission.
 * @param hasFeature Whether a feature is enabled for the current context.
 * @param role Role of the current user (if known), for entries limited to some roles.
 * @param hasGroup Whether a working group is selected (entries with `requiresGroup` need it).
 * @returns The visible entries (new objects where children were filtered).
 */
export function visibleMenu(
  items: readonly MenuItem[],
  can: (permission: string) => boolean,
  hasFeature: (feature: string) => boolean,
  role?: Role,
  hasGroup = true,
): MenuItem[] {
  const context: AccessContext = { can, hasFeature, role, hasGroup };
  const result: MenuItem[] = [];
  for (const item of items) {
    const allowed = isAllowed(item, context);
    if (!allowed) {
      continue;
    }
    if (item.children === undefined) {
      result.push(item);
      continue;
    }
    const children = visibleMenu(item.children, can, hasFeature, role, hasGroup);
    if (children.length > 0) {
      result.push({ ...item, children });
    }
  }
  return result;
}

/** The fields of an entry that decide its router link. */
export interface LinkTarget {
  /** Router link of the entry (the fallback of a group page while no group is selected). */
  readonly route: string;
  /** Page of the working group (`/groups/{id}/<groupPath>`). */
  readonly groupPath?: string;
  /** Cross-group page a PSA or dealer with no working group goes to instead of the chooser. */
  readonly allRoute?: string;
}

/**
 * Router link of an entry: group pages point to the working group once there is one.
 *
 * @param item The entry.
 * @param groupId Id of the working group, `null` when none is selected.
 */
export function menuLink(item: LinkTarget, groupId: string | null): string {
  if (item.groupPath === undefined) {
    return item.route;
  }
  return groupId === null ? (item.allRoute ?? item.route) : `/groups/${groupId}/${item.groupPath}`;
}

/**
 * Query of the link while no working group is selected: a group page that points to the
 * chooser carries the page it stands for (`?to=`), so that the choice leads there.
 *
 * @param item The entry.
 * @param groupId Id of the working group, `null` when none is selected.
 * @returns The query, or `null` when the link needs none.
 */
export function chooserQuery(
  item: LinkTarget,
  groupId: string | null,
): Record<string, string> | null {
  return item.groupPath !== undefined &&
    menuLink(item, groupId) === item.route &&
    item.route === '/groups'
    ? { to: item.groupPath }
    : null;
}

/** Path of the group chooser, the fallback link of the group pages while no group is selected. */
const CHOOSER_PATH = '/groups';

/** Pages of a working group the menu can point to (`groupPath` values): the only valid `to`. */
export const GROUP_TARGETS: ReadonlySet<string> = new Set(
  MENU.flatMap((item) => [item, ...(item.children ?? [])]).flatMap((item) =>
    item.groupPath === undefined ? [] : [item.groupPath],
  ),
);

/**
 * Page the user wanted when they landed on the group chooser (`/groups?to=companies`), or `null`
 * when the URL is not the chooser or `to` is not exactly one of {@link GROUP_TARGETS}.
 */
export function chooserTarget(url: string): string | null {
  const [location = '', query = ''] = url.split('#')[0]!.split('?');
  if (segmentsOf(location).join('/') !== 'groups') {
    return null;
  }
  const to = new URLSearchParams(query).get('to');
  return to !== null && GROUP_TARGETS.has(to) ? to : null;
}

/** Segments of a path without query string, fragment or empty parts. */
function segmentsOf(path: string): string[] {
  return path
    .split(/[?#]/)[0]!
    .split('/')
    .filter((part) => part !== '');
}

/**
 * Length (in segments) of the pattern when it matches the start of the path, `-1` otherwise. A
 * `*` segment matches any one segment. With `exact` the whole path must match.
 */
function matchLength(pattern: string, path: string[], exact: boolean): number {
  const parts = segmentsOf(pattern);
  const fits =
    parts.length <= path.length &&
    (!exact || parts.length === path.length) &&
    parts.every((part, index) => part === '*' || part === path[index]);
  return fits ? parts.length : -1;
}

/**
 * Ids of the leaf entries to show as the current page for a URL: the entries whose link (or
 * `alsoActiveFor` pattern) matches the longest start of the path. The most specific match wins,
 * so two unrelated entries are never active together. Entries with children never are (see
 * {@link activeParentIds}). The home link and the `/groups` chooser, which is also the fallback of
 * every group page while no group is selected, match only their own page.
 *
 * @param items Visible entries (children included are looked at).
 * @param linkOf Router link of an entry, as rendered.
 * @param url Current URL.
 */
export function activeMenuIds(
  items: readonly MenuItem[],
  linkOf: (item: MenuItem) => string,
  url: string,
): Set<string> {
  const path = segmentsOf(url);
  const chooser = chooserTarget(url);
  const matches: { id: string; length: number }[] = [];
  const visit = (entries: readonly MenuItem[]): void => {
    for (const item of entries) {
      if (item.children !== undefined) {
        // A parent is never the current page, even when it links to its first child.
        visit(item.children);
        continue;
      }
      const link = linkOf(item);
      const exact = link === '/' || link === CHOOSER_PATH;
      // On the chooser the entry that sent the user there is the only active one.
      const onChooser = link === CHOOSER_PATH ? chooser === item.groupPath : true;
      const lengths = [
        onChooser ? matchLength(link, path, exact) : -1,
        // The pages of a group of the menu (`/groups/:id/<groupPath>`) belong to the entry
        // whichever the working group is: a record of another group is opened without
        // selecting its group.
        ...(item.alsoActiveFor ?? []).map((pattern) => matchLength(pattern, path, false)),
        ...(item.groupPath === undefined
          ? []
          : [matchLength(`/groups/*/${item.groupPath}`, path, false)]),
      ];
      matches.push({ id: item.id, length: Math.max(...lengths) });
    }
  };
  visit(items);
  const best = Math.max(0, ...matches.map((match) => match.length));
  return new Set(
    matches.filter((match) => match.length >= 0 && match.length === best).map((m) => m.id),
  );
}

/**
 * Ids of the entries with children that contain an active entry: shown with a lighter "has an
 * active child" state, the same whichever child is the active one.
 *
 * @param items Visible entries.
 * @param active Ids returned by {@link activeMenuIds}.
 */
export function activeParentIds(
  items: readonly MenuItem[],
  active: ReadonlySet<string>,
): Set<string> {
  return new Set(
    items
      .filter((item) => item.children?.some((child) => active.has(child.id)))
      .map((item) => item.id),
  );
}
