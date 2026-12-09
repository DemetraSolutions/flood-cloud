import { FAMILIES } from '../../features/products/product.types';
import { IconName } from '../../shared/ui/icon/icons';
import { AccessConditions, AccessContext, isAllowed } from '../layout/menu';
import {
  PRODUCT_TABS_OFF,
  RECORD_TAB_PARAM,
  TAB_DEFINITIONS,
  TabbedType,
} from './data-search-tabs';
import { DataSearchItem, DataSearchSection, DataSearchType } from './data-search.types';

/** What a link of the data search is resolved against: the user and the working group. */
export interface DataLinkContext {
  /** Permissions, role, features and working group of the moment (the rule of the menu). */
  readonly access: AccessContext;
  /** The working group the search ran in, `null` for the search across groups. */
  readonly groupId: string | null;
}

/** An option of the data search ready to open. */
export interface DataLink {
  readonly link: string;
  readonly queryParams: Readonly<Record<string, string>>;
  /** Dictionary key of the name of the tab the link opens, when it opens one. */
  readonly tabKey?: string;
}

/** Dictionary key of the heading of the section of every type. */
export const DATA_SECTION_KEYS: Readonly<Record<DataSearchType, string>> = {
  products: 'SEARCH.BOX.SECTION.PRODUCTS',
  contacts: 'SEARCH.BOX.SECTION.CONTACTS',
  fidelityCards: 'SEARCH.BOX.SECTION.FIDELITY_CARDS',
  companies: 'SEARCH.BOX.SECTION.COMPANIES',
  places: 'SEARCH.BOX.SECTION.PLACES',
  users: 'SEARCH.BOX.SECTION.USERS',
  groups: 'SEARCH.BOX.SECTION.GROUPS',
  dealers: 'SEARCH.BOX.SECTION.DEALERS',
};

/** Icon of every type: the one of the menu entry of its page. */
export const DATA_ICONS: Readonly<Record<DataSearchType, IconName>> = {
  products: 'package',
  contacts: 'user',
  fidelityCards: 'card',
  companies: 'building',
  places: 'store',
  users: 'users',
  groups: 'building',
  dealers: 'building',
};

/** Icon of a product by family (the one of the menu entry of the family). */
const FAMILY_ICONS = {
  products: 'package',
  services: 'wrench',
  modifiers: 'layers',
  tgm: 'cigarette',
} as const satisfies Record<keyof typeof FAMILIES, IconName>;

/** The family of a product item when the backoffice knows it (the server may send another one). */
function knownFamily(item: DataSearchItem): keyof typeof FAMILIES | null {
  return item.family !== undefined && Object.hasOwn(FAMILIES, item.family) ? item.family : null;
}

/** Identifier of a record (and of a group): 24 hexadecimal characters, as the backend ids are. */
const OBJECT_ID = /^[0-9a-f]{24}$/;

/** Where a type leads: what the guards of its routes check and the paths. */
interface Target {
  /** What the guards of the detail route check. */
  readonly detail: AccessConditions;
  /** What the guards of the list route check. */
  readonly list: AccessConditions;
  /** Path of the record, `null` when the item has no valid place to go. */
  readonly record: (item: DataSearchItem, groupId: string | null) => string | null;
  /** Path of the list. */
  readonly all: (groupId: string | null) => string;
  /** Query parameters the list needs besides `q` to show every kind of result. */
  readonly listQuery?: Readonly<Record<string, string>>;
}

const IN_GROUP = { requiresGroup: true } as const;
const ACROSS = { withoutGroup: true, roles: ['PSA', 'D'] } as const;

/** The group of a record: the one of the item across groups, the working one otherwise. */
function groupOf(item: DataSearchItem, groupId: string | null): string | null {
  const group = groupId ?? item.groupId ?? null;
  return group !== null && OBJECT_ID.test(group) ? group : null;
}

/** Record page under `/groups/{group}/{segment}/{id}`. */
function recordIn(segment: string) {
  return (item: DataSearchItem, groupId: string | null): string | null => {
    const group = groupOf(item, groupId);
    return group === null ? null : `/groups/${group}/${segment}/${item.id}`;
  };
}

/** The product types and the conditions of the pages of one family (the guards of its routes). */
function productConditions(family: keyof typeof FAMILIES): AccessConditions {
  const required = FAMILIES[family].feature;
  return {
    ...IN_GROUP,
    permission: 'products:read',
    ...(required === null ? {} : { feature: required }),
  };
}

const TARGETS: Readonly<Record<Exclude<DataSearchType, 'products'>, Target>> = {
  contacts: {
    detail: { ...IN_GROUP, permission: 'contacts:read' },
    list: { ...IN_GROUP, permission: 'contacts:read' },
    record: recordIn('contacts'),
    all: (groupId) => `/groups/${groupId}/contacts`,
    // The search spans every kind of contact; the list opens on customers otherwise.
    listQuery: { kind: 'all' },
  },
  fidelityCards: {
    detail: { ...IN_GROUP, permission: 'fidelity:read' },
    list: { ...IN_GROUP, permission: 'fidelity:read' },
    record: recordIn('fidelity/cards'),
    all: (groupId) => `/groups/${groupId}/fidelity/cards`,
  },
  companies: {
    detail: { permission: 'companies:read' },
    list: { permission: 'companies:read' },
    record: recordIn('companies'),
    all: (groupId) => (groupId === null ? '/companies' : `/groups/${groupId}/companies`),
  },
  places: {
    detail: { permission: 'places:read' },
    list: { permission: 'places:read' },
    record: recordIn('places'),
    all: (groupId) => (groupId === null ? '/places' : `/groups/${groupId}/places`),
  },
  users: {
    detail: { permission: 'users:read' },
    list: { permission: 'users:read' },
    record: (item, groupId) => {
      if (groupId === null && item.groupId === null) {
        return `/platform/users/${item.id}`;
      }
      const group = groupOf(item, groupId);
      return group === null ? null : `/groups/${group}/users/${item.id}`;
    },
    all: (groupId) => (groupId === null ? '/users' : `/groups/${groupId}/users`),
  },
  groups: {
    detail: { ...ACROSS, permission: 'groups:read' },
    list: { ...ACROSS, permission: 'groups:read' },
    record: (item) => `/groups/${item.id}/settings`,
    all: () => '/groups/list',
  },
  dealers: {
    detail: { ...ACROSS, roles: ['PSA'], permission: 'dealers:read' },
    list: { ...ACROSS, roles: ['PSA'], permission: 'dealers:read' },
    record: (item) => `/dealers/${item.id}`,
    all: () => '/dealers',
  },
};

/**
 * What the detail page of a record of a given type needs, when the guards also depend on the
 * working group of the search. Platform users (no group) are PSA-only, like their route.
 */
function detailConditions(
  type: DataSearchType,
  item: DataSearchItem,
  groupId: string | null,
): AccessConditions | null {
  if (type === 'products') {
    const family = knownFamily(item);
    return family === null ? null : productConditions(family);
  }
  if (type === 'users' && groupId === null && item.groupId === null) {
    return { permission: 'users:read', roles: ['PSA'] };
  }
  return TARGETS[type].detail;
}

/**
 * The page of a record found by the data search, when the user may open it. The visibility is
 * the one of the guards of the routes (permission, role, module of the group, working group): an
 * item whose page the user cannot reach has no link, so it is not shown and nothing is revealed.
 *
 * With a `tab` (the user typed "bar centrale depositi") the link opens that tab of the record,
 * but only when the user sees the tab on the record page (the rule table of the page: module of
 * the group, privileged roles, extra permission, family of a product). Otherwise the link is the
 * one of the record, as if no tab had been typed: nothing says the tab exists.
 *
 * @param type Type of the section the item belongs to.
 * @param item The record.
 * @param context The user and the working group of the search.
 * @param tab Identifier of the tab the typed text names for this type.
 * @returns The link, or `null` when the item must not be shown.
 */
export function resolveDataLink(
  type: DataSearchType,
  item: DataSearchItem,
  context: DataLinkContext,
  tab?: string,
): DataLink | null {
  if (!OBJECT_ID.test(item.id)) {
    return null;
  }
  const conditions = detailConditions(type, item, context.groupId);
  if (conditions === null || !isAllowed(conditions, context.access)) {
    return null;
  }
  const path =
    type === 'products'
      ? recordIn(FAMILIES[knownFamily(item)!].segment)(item, context.groupId)
      : TARGETS[type].record(item, context.groupId);
  if (path === null) {
    return null;
  }
  const record: DataLink = { link: path, queryParams: {} };
  return (tab === undefined ? null : tabLink(type, item, record, tab, context)) ?? record;
}

/** Whether a type has tabs the search can open. */
function isTabbed(type: DataSearchType): type is TabbedType {
  return type in TAB_DEFINITIONS;
}

/**
 * The link to a tab of a record, or `null` when the user does not see that tab on the record
 * page. Places and companies have a route per tab; contacts, products and users read the tab from
 * the `tab` query parameter (a product always in the full view, the quick one lacks many tabs).
 */
function tabLink(
  type: DataSearchType,
  item: DataSearchItem,
  record: DataLink,
  tab: string,
  context: DataLinkContext,
): DataLink | null {
  const definition = isTabbed(type)
    ? TAB_DEFINITIONS[type].find((candidate) => candidate.id === tab)
    : undefined;
  if (
    definition === undefined ||
    !isAllowed(definition.conditions, context.access) ||
    // Platform users have no group: no modules, no tabs to open.
    !record.link.startsWith('/groups/') ||
    // The POS tab of a user depends on the role of the user found, which the search does not know.
    (type === 'users' && tab === 'pos') ||
    (type === 'products' && PRODUCT_TABS_OFF[knownFamily(item)!].includes(tab))
  ) {
    return null;
  }
  const base = { tabKey: definition.labelKey };
  return definition.path === undefined
    ? {
        ...base,
        link: record.link,
        queryParams: {
          [RECORD_TAB_PARAM]: tab,
          ...(type === 'products' ? { view: 'full' } : {}),
        },
      }
    : { ...base, link: `${record.link}/${definition.path}`, queryParams: {} };
}

/** Icon of an item: the type's, or the family's for a product. */
export function dataIcon(type: DataSearchType, item: DataSearchItem): IconName {
  const family = type === 'products' ? knownFamily(item) : null;
  return family === null ? DATA_ICONS[type] : FAMILY_ICONS[family];
}

/**
 * The list page of a type with the text in its search filter ("Vedi tutti"). Offered only when
 * the section has more results and the user may open the list (same guards as its route). Every
 * list page reads `q`. The products have one list per family and no list holds them all: the link
 * is offered only when every product shown is of the same family, and goes to that family's list.
 *
 * @param section The section of the answer.
 * @param text The text searched (already between 2 and 64 characters).
 * @param context The user and the working group of the search.
 * @returns The link, or `null` when there is nothing to offer.
 */
export function seeAllLink(
  section: DataSearchSection,
  text: string,
  context: DataLinkContext,
): DataLink | null {
  if (!section.more) {
    return null;
  }
  if (section.type === 'products') {
    const family = section.items[0] === undefined ? null : knownFamily(section.items[0]);
    if (
      family === null ||
      context.groupId === null ||
      section.items.some((item) => item.family !== family)
    ) {
      return null;
    }
    return isAllowed(productConditions(family), context.access)
      ? { link: `/groups/${context.groupId}/${FAMILIES[family].segment}`, queryParams: { q: text } }
      : null;
  }
  const target = TARGETS[section.type];
  return isAllowed(target.list, context.access)
    ? { link: target.all(context.groupId), queryParams: { ...target.listQuery, q: text } }
    : null;
}
