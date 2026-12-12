import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { routes } from '../../app.routes';
import { FEATURE_NAMES } from '../groups/feature-catalog';
import { GroupContext } from '../groups/group-context';
import { GroupFeatures } from '../groups/group-features';
import { ICONS } from '../../shared/ui/icon/icons';
import { AccessConditions, isAllowed, MENU, menuLink, MenuItem } from '../layout/menu';
import { SessionService } from '../session/session.service';
import {
  DELETE_PERMISSION,
  READ_PERMISSION,
  RESTORE_PERMISSION,
} from '../../features/trash/trash.types';
import { Role } from '../session/session.types';
import { GROUP_ID, IT } from '../../../testing/search';
import { ITALIAN_STOPWORDS } from './stopwords';
import { normalizeText } from './normalize';
import {
  inheritedConditions,
  MENU_KEYWORDS,
  PRIMARY_FOR,
  SEARCH_ENTRIES,
  SearchEntry,
} from './search-entries';
import { stemItalian } from './stemmer';
import { SYNONYM_LOOKUP } from './synonyms';

// ---- Integrity ------------------------------------------------------------------------------------

const ids_order = (id: string): number => SEARCH_ENTRIES.findIndex((entry) => entry.id === id);

/** Every key of `AccessConditions` (the compiler fails when one is missing from the record). */
const CONDITION_KEYS = Object.keys({
  permission: 0,
  permissions: 0,
  anyPermission: 0,
  roles: 0,
  exceptRoles: 0,
  feature: 0,
  featureUnlessRoles: 0,
  requiresGroup: 0,
  withoutGroup: 0,
  allRouteConditions: 0,
  managesPermissions: 0,
} satisfies Record<keyof AccessConditions, 0>) as (keyof AccessConditions)[];

/** The condition fields of a menu item. */
function leaf_conditions(item: MenuItem): AccessConditions {
  return Object.fromEntries(
    CONDITION_KEYS.filter((key) => item[key] !== undefined).map((key) => [key, item[key]]),
  );
}

function leaves(items: readonly MenuItem[]): MenuItem[] {
  return items.flatMap((item) => (item.children === undefined ? [item] : leaves(item.children)));
}

describe('search entries: integrity', () => {
  it('has unique ids', () => {
    const ids = SEARCH_ENTRIES.map((entry) => entry.id);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });

  it('has an entry for every leaf of the menu, and keywords for no other id', () => {
    const ids = new Set(SEARCH_ENTRIES.map((entry) => entry.id));
    const menuIds = leaves(MENU).map((item) => item.id);
    expect(menuIds.filter((id) => !ids.has(id))).toEqual([]);
    expect(Object.keys(MENU_KEYWORDS).sort()).toEqual([...menuIds].sort());
  });

  it('derives the menu entries from the menu: link, icon, conditions and group', () => {
    const accountGroup = SEARCH_ENTRIES.find((entry) => entry.id === 'account-group');
    expect(accountGroup).toMatchObject({
      groupPath: 'settings',
      permission: 'groups:read',
      roles: ['SA'],
      parentLabelKey: 'MENU.ACCOUNT',
      icon: 'settings',
    });
    // The leaves inherit what their group of the menu requires.
    expect(SEARCH_ENTRIES.find((entry) => entry.id === 'card-types')?.requiresGroup).toBe(true);
    expect(SEARCH_ENTRIES.find((entry) => entry.id === 'new-customer')?.kind).toBe('create');
    expect(SEARCH_ENTRIES.find((entry) => entry.id === 'cards-import-export')?.kind).toBe(
      'transfer',
    );
    expect(SEARCH_ENTRIES.find((entry) => entry.id === 'trash')?.allRouteConditions).toBeDefined();
  });

  it('the groups of the menu only carry conditions the entries inherit', () => {
    for (const parent of MENU.filter((item) => item.children !== undefined)) {
      expect(parent.permission).toBeUndefined();
      expect(parent.anyPermission).toBeUndefined();
      expect(parent.feature).toBeUndefined();
      expect(parent.featureUnlessRoles).toBeUndefined();
      expect(parent.allRouteConditions).toBeUndefined();
    }
  });

  it('carries every condition of a leaf and of its group into the entry', () => {
    const leafOf = (id: string): MenuItem => leaves(MENU).find((item) => item.id === id)!;
    // Whatever the menu says, the entry says (the leaf's own conditions, one by one).
    for (const item of leaves(MENU)) {
      const entry = SEARCH_ENTRIES.find((candidate) => candidate.id === item.id)!;
      for (const key of CONDITION_KEYS) {
        if (key === 'roles' || key === 'exceptRoles' || key === 'requiresGroup') {
          continue; // merged with the group's: checked below
        }
        expect(entry[key], `${item.id}.${key}`).toEqual(item[key]);
      }
    }
    for (const parent of MENU.filter((item) => item.children !== undefined)) {
      for (const child of parent.children ?? []) {
        const entry = SEARCH_ENTRIES.find((candidate) => candidate.id === child.id)!;
        expect(entry.requiresGroup, child.id).toBe(parent.requiresGroup ?? child.requiresGroup);
        for (const role of parent.exceptRoles ?? []) {
          expect(entry.exceptRoles, child.id).toContain(role);
        }
        for (const role of ROLES) {
          if (parent.roles?.includes(role) === false) {
            expect(entry.roles?.includes(role) ?? false, `${child.id} ${role}`).toBe(false);
          }
        }
      }
    }
    expect(leafOf('home')).toBeDefined();
  });

  it('merges every inheritable condition of a group into its leaf', () => {
    const group: MenuItem = {
      id: 'g',
      labelKey: 'G',
      icon: 'list',
      route: '/g',
      roles: ['PSA', 'D', 'SA'],
      exceptRoles: ['SA'],
      permissions: ['a:read'],
      requiresGroup: true,
      withoutGroup: true,
    };
    const leaf: MenuItem = {
      id: 'l',
      labelKey: 'L',
      icon: 'list',
      route: '/l',
      roles: ['PSA', 'CA'],
      exceptRoles: ['D'],
      permissions: ['b:read', 'a:read'],
      permission: 'c:read',
      feature: 'f',
    };
    expect(inheritedConditions(group, leaf)).toEqual({
      roles: ['PSA'],
      exceptRoles: ['SA', 'D'],
      permissions: ['a:read', 'b:read'],
      permission: 'c:read',
      feature: 'f',
      requiresGroup: true,
      withoutGroup: true,
    });
    // Without anything of its own, the leaf takes the group's conditions as they are.
    const bare: MenuItem = { id: 'b', labelKey: 'B', icon: 'list', route: '/b' };
    expect(inheritedConditions(group, bare)).toEqual({
      roles: ['PSA', 'D', 'SA'],
      exceptRoles: ['SA'],
      permissions: ['a:read'],
      requiresGroup: true,
      withoutGroup: true,
    });
    // A group with no conditions changes nothing.
    expect(inheritedConditions({ ...bare, id: 'p' }, leaf)).toEqual(leaf_conditions(leaf));
  });

  it('inherits the roles of a group of the menu, narrowing them with the ones of the leaf', () => {
    const account = MENU.find((item) => item.id === 'account') as MenuItem;
    expect(account.roles).toEqual(['SA', 'CA', 'PA']);
    // "Gruppo" is for SA, and "SA, CA, PA" is its group: the leaf's own roles win when narrower.
    expect(SEARCH_ENTRIES.find((entry) => entry.id === 'account-group')?.roles).toEqual(['SA']);
    // A leaf with no roles takes the ones of its group.
    expect(SEARCH_ENTRIES.find((entry) => entry.id === 'account-places')?.roles).toEqual([
      'SA',
      'CA',
      'PA',
    ]);
  });

  it('has at least two keywords for every searchable entry, none of them a stopword', () => {
    for (const entry of SEARCH_ENTRIES.filter((candidate) => candidate.manualOnly !== true)) {
      expect(entry.keywords.length, entry.id).toBeGreaterThanOrEqual(2);
      for (const keyword of entry.keywords) {
        expect(ITALIAN_STOPWORDS.has(normalizeText(keyword)), `${entry.id}: ${keyword}`).toBe(
          false,
        );
      }
    }
  });

  it('has the texts of every label, parent, hint and a known icon', () => {
    const keys = (entry: SearchEntry): string[] => [
      entry.labelKey,
      ...(entry.hintKey === undefined ? [] : [entry.hintKey]),
      ...(entry.parentLabelKey === undefined
        ? []
        : typeof entry.parentLabelKey === 'string'
          ? [entry.parentLabelKey]
          : entry.parentLabelKey),
    ];
    const missing = SEARCH_ENTRIES.flatMap((entry) => keys(entry).filter((key) => !IT.has(key)));
    expect(missing).toEqual([]);
    expect(SEARCH_ENTRIES.filter((entry) => !(entry.icon in ICONS))).toEqual([]);
  });

  it('gives a hint to the entries that cannot open the exact place', () => {
    const hinted = SEARCH_ENTRIES.filter((entry) => entry.hintKey !== undefined);
    expect(hinted.length).toBeGreaterThan(40);
    // Every record tab and dialog opens a list/page: the conditions of that page are declared.
    expect(hinted.filter((entry) => entry.opens === undefined)).toEqual([]);
  });

  it('opens the tab or kind that the entry stands for', () => {
    const tabs = SEARCH_ENTRIES.filter((entry) => entry.queryParams !== undefined);
    expect(tabs.length).toBeGreaterThan(40);
    expect(SEARCH_ENTRIES.find((entry) => entry.id === 'stats-sales-places')?.queryParams).toEqual({
      tab: 'places',
    });
    expect(
      SEARCH_ENTRIES.find((entry) => entry.id === 'contacts-kind-suppliers')?.queryParams,
    ).toEqual({
      kind: 'suppliers',
    });
  });

  it('gives each primary word to one entry only, and only to entries that exist', () => {
    const ids = new Set(SEARCH_ENTRIES.map((entry) => entry.id));
    expect(Object.keys(PRIMARY_FOR).filter((id) => !ids.has(id))).toEqual([]);
    expect(
      SEARCH_ENTRIES.filter((entry) => entry.primaryFor !== undefined).map((e) => e.id),
    ).toEqual(Object.keys(PRIMARY_FOR).sort((a, b) => ids_order(a) - ids_order(b)));
    // Two words that mean the same (same synonym group or same stem) are the same word.
    const owners = new Map<string, string[]>();
    for (const [id, words] of Object.entries(PRIMARY_FOR)) {
      for (const word of words) {
        const group = SYNONYM_LOOKUP.get(normalizeText(word));
        const key =
          group === undefined ? `stem:${stemItalian(normalizeText(word))}` : `group:${group}`;
        owners.set(key, [...(owners.get(key) ?? []), id]);
      }
    }
    expect([...owners.values()].filter((list) => list.length > 1)).toEqual([]);
  });

  it('uses only features of the catalog', () => {
    const features = SEARCH_ENTRIES.flatMap((entry) => [entry.feature, entry.opens?.feature]);
    expect(
      features.filter(
        (feature) => feature !== undefined && !FEATURE_NAMES.includes(feature as never),
      ),
    ).toEqual([]);
  });
});

// ---- Coherence with the routes --------------------------------------------------------------------

interface Guarded {
  readonly guard: CanMatchFn;
  readonly segments: UrlSegment[];
}

/** The `canMatch` guards on the path of the route that matches a URL (`null` when none does). */
function resolve(
  url: string,
  tree: readonly Route[] = routes,
  collected: Guarded[] = [],
): Guarded[] | null {
  return walk(
    tree,
    url.split('/').filter((part) => part !== ''),
    collected,
  );
}

function walk(tree: readonly Route[], segments: string[], collected: Guarded[]): Guarded[] | null {
  for (const route of tree) {
    if (route.redirectTo !== undefined || route.path === '**') {
      continue;
    }
    const parts = route.path === undefined || route.path === '' ? [] : route.path.split('/');
    if (
      parts.length > segments.length ||
      !parts.every((part, i) => part.startsWith(':') || part === segments[i])
    ) {
      continue;
    }
    const here = (route.canMatch ?? []).map((guard) => ({
      guard: guard as CanMatchFn,
      segments: segments.map((path) => new UrlSegment(path, {})),
    }));
    const rest = segments.slice(parts.length);
    if (route.children !== undefined) {
      const inner = walk(route.children, rest, [...collected, ...here]);
      if (inner !== null) {
        return inner;
      }
    } else if (rest.length === 0) {
      return [...collected, ...here];
    }
  }
  return null;
}

/** What the guards see. */
interface World {
  role: Role;
  permissions: ReadonlySet<string>;
  features: ReadonlySet<string>;
  groupId: string | null;
}

function configure(world: () => World): void {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: SessionService,
        useValue: {
          isAuthenticated: () => true,
          status: () => 'authenticated',
          me: () => ({ role: world().role }),
          can: (permission: string) => world().permissions.has(permission),
        },
      },
      {
        provide: GroupFeatures,
        useValue: {
          isEnabledFor: async (_group: string | null, name: string) => world().features.has(name),
        },
      },
      { provide: GroupContext, useValue: { groupId: () => world().groupId } },
    ],
  });
}

/** Whether every guard lets the URL through. */
async function opens(url: string, current: World): Promise<boolean> {
  const guards = resolve(url);
  expect(guards, `no route for ${url}`).not.toBeNull();
  let state = current;
  TestBed.resetTestingModule();
  configure(() => state);
  for (const { guard, segments } of guards as Guarded[]) {
    const result = await TestBed.runInInjectionContext(() =>
      guard({} as Route, segments, {} as never),
    );
    if (result !== true) {
      expect(result instanceof UrlTree || result === false).toBe(true);
      return false;
    }
  }
  state = current;
  return true;
}

const ROLES: readonly Role[] = ['PSA', 'D', 'SA', 'CA', 'PA'];

/** The permissions an entry's conditions name. */
function permissionsOf(conditions: AccessConditions): string[] {
  return [conditions.permission, ...(conditions.permissions ?? [])].filter(
    (p): p is string => p !== undefined,
  );
}

/** The roles the conditions admit, among the ones that can be in this situation. */
function admittedRoles(conditions: AccessConditions, hasGroup: boolean): Role[] {
  // Only PSA and dealers can be without a working group.
  return (hasGroup ? ROLES : (['PSA', 'D'] as const)).filter(
    (role) =>
      (conditions.roles?.includes(role) ?? true) &&
      !(conditions.exceptRoles?.includes(role) ?? false),
  );
}

/**
 * The worlds that satisfy exactly the conditions: one per admitted role, and one per element of
 * `anyPermission` on its own. Only what the conditions name is granted.
 */
function satisfyingWorlds(conditions: AccessConditions, hasGroup: boolean): World[] {
  const alternatives = conditions.anyPermission ?? [undefined];
  return admittedRoles(conditions, hasGroup).flatMap((role) =>
    alternatives.map((alternative) => ({
      role,
      permissions: new Set([
        ...permissionsOf(conditions),
        ...(alternative === undefined ? [] : [alternative]),
      ]),
      features: new Set(conditions.feature === undefined ? [] : [conditions.feature]),
      groupId: hasGroup ? GROUP_ID : null,
    })),
  );
}

/** A world that satisfies exactly the conditions (the first role and permission they admit). */
function satisfying(conditions: AccessConditions, hasGroup: boolean): World {
  return satisfyingWorlds(conditions, hasGroup)[0];
}

/**
 * Menu-only role filters: the route behind them checks the permission and the server decides,
 * so a role the menu hides still reaches the page by URL. Listed so that the day a route starts
 * to check the role the test makes this list shrink.
 */
const ROLE_NOT_ENFORCED_BY_ROUTE: ReadonlySet<string> = new Set([
  'account-group',
  'account-companies',
  'account-places',
  'companies',
  'places',
  'activations',
  'activations-stats',
  'error-documents',
  'activations-invoices',
  'activations-detail',
]);

/**
 * The boxes of the Home: the page is open to every signed-in user and each box checks what the
 * user may read (permission and role, the server decides what it returns), so the route has no
 * guard that could refuse the entry.
 */
const ENFORCED_BY_THE_PAGE: ReadonlySet<string> = new Set([
  'home-counters',
  'home-activations-overview',
  'home-recent-activity',
]);

interface Form {
  readonly hasGroup: boolean;
  readonly url: string;
  readonly access: AccessConditions;
}

/** The ways an entry is opened: with a working group, and without one for cross-group pages. */
function formsOf(entry: SearchEntry): Form[] {
  if (entry.groupPath === undefined) {
    return [{ hasGroup: entry.withoutGroup !== true, url: entry.route, access: entry }];
  }
  const forms: Form[] = [];
  if (entry.withoutGroup !== true) {
    forms.push({ hasGroup: true, url: menuLink(entry, GROUP_ID), access: entry });
  }
  const cross = menuLink(entry, null);
  const access = entry.allRouteConditions ?? entry;
  if (
    entry.requiresGroup !== true &&
    cross !== '/groups' &&
    admittedRoles(access, false).length > 0
  ) {
    forms.push({ hasGroup: false, url: cross, access });
  }
  return forms;
}

describe('search entries: coherence with the route guards', () => {
  it('every entry resolves to a route', () => {
    for (const entry of SEARCH_ENTRIES) {
      for (const form of formsOf(entry)) {
        expect(resolve(form.url), `${entry.id} -> ${form.url}`).not.toBeNull();
      }
    }
  });

  it('the guards open every entry for every role and permission its conditions admit', async () => {
    const failures: string[] = [];
    for (const entry of SEARCH_ENTRIES) {
      for (const form of formsOf(entry)) {
        const worlds = satisfyingWorlds(form.access, form.hasGroup);
        expect(worlds.length, `${entry.id}: no role admitted`).toBeGreaterThan(0);
        for (const world of worlds) {
          const who = `${world.role} [${[...world.permissions].join(',')}]`;
          if (!(await opens(form.url, world))) {
            failures.push(`${entry.id} as ${who} -> ${form.url}`);
          }
          const unless = form.access.featureUnlessRoles?.[0];
          if (unless !== undefined && form.access.feature !== undefined) {
            // The privileged roles do not need the feature.
            if (!(await opens(form.url, { ...world, role: unless, features: new Set() }))) {
              failures.push(`${entry.id} (without the feature, as ${unless}) -> ${form.url}`);
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('never sends a user without a working group to the group chooser', () => {
    const chooser: string[] = [];
    for (const entry of SEARCH_ENTRIES) {
      const access = entry.allRouteConditions ?? entry;
      const worlds = satisfyingWorlds(access, false);
      const visible = worlds.some((world) =>
        isAllowed(entry, {
          can: (permission) => world.permissions.has(permission),
          hasFeature: (feature) => world.features.has(feature),
          role: world.role,
          hasGroup: false,
        }),
      );
      if (visible && menuLink(entry, null) === '/groups') {
        chooser.push(entry.id);
      }
    }
    expect(chooser).toEqual([]);
  });

  it('the guards refuse every entry when one of the conditions of its route is missing', async () => {
    const failures: string[] = [];
    const lenient: string[] = [];
    for (const entry of SEARCH_ENTRIES.filter((e) => !ENFORCED_BY_THE_PAGE.has(e.id))) {
      for (const form of formsOf(entry)) {
        // What the route checks: the conditions of the page the entry opens (without a working
        // group, the ones that page has without it).
        const opened =
          entry.opens === undefined || form.access === entry
            ? entry.opens
            : (entry.opens.allRouteConditions ?? entry.opens);
        const page = opened ?? form.access;
        const base = satisfying({ ...form.access }, form.hasGroup);
        for (const permission of permissionsOf(page)) {
          const permissions = new Set([...base.permissions].filter((p) => p !== permission));
          if (await opens(form.url, { ...base, permissions })) {
            failures.push(`${entry.id}: ${permission} not checked by ${form.url}`);
          }
        }
        if (page.anyPermission !== undefined) {
          const permissions = new Set(
            [...base.permissions].filter((p) => !page.anyPermission?.includes(p)),
          );
          if (await opens(form.url, { ...base, permissions })) {
            failures.push(`${entry.id}: anyPermission not checked by ${form.url}`);
          }
        }
        if (page.feature !== undefined) {
          const role = ROLES.find(
            (r) => !page.featureUnlessRoles?.includes(r) && (page.roles?.includes(r) ?? true),
          );
          if (await opens(form.url, { ...base, role: role ?? base.role, features: new Set() })) {
            failures.push(`${entry.id}: feature ${page.feature} not checked by ${form.url}`);
          }
        }
        const wrong =
          page.roles !== undefined
            ? ROLES.find((r) => !page.roles?.includes(r))
            : page.exceptRoles?.[0];
        if (wrong !== undefined && form.hasGroup) {
          const opened = await opens(form.url, { ...base, role: wrong });
          if (opened && !ROLE_NOT_ENFORCED_BY_ROUTE.has(entry.id)) {
            failures.push(`${entry.id}: role ${wrong} gets through ${form.url}`);
          }
          if (!opened) {
            lenient.push(entry.id);
          }
        }
      }
    }
    expect(failures).toEqual([]);
    // The exceptions list only holds entries whose route really lets the role through.
    expect([...ROLE_NOT_ENFORCED_BY_ROUTE].filter((id) => lenient.includes(id))).toEqual([]);
  });

  it('sends a user who is not signed in or has to change the password away from every entry', async () => {
    const guards = resolve(`/groups/${GROUP_ID}/products`) as Guarded[];
    let status = 'anonymous';
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: SessionService,
          useValue: {
            isAuthenticated: () => status !== 'anonymous',
            status: () => status,
            can: () => true,
            me: () => null,
          },
        },
        { provide: GroupFeatures, useValue: { isEnabledFor: async () => true } },
        { provide: GroupContext, useValue: { groupId: () => GROUP_ID } },
      ],
    });
    const run = async () => {
      const results = [];
      for (const { guard, segments } of guards) {
        results.push(
          await TestBed.runInInjectionContext(() => guard({} as Route, segments, {} as never)),
        );
      }
      return results.every((result) => result === true);
    };
    expect(await run()).toBe(false);
    status = 'passwordChangeRequired';
    expect(await run()).toBe(false);
    status = 'authenticated';
    expect(await run()).toBe(true);
  });
});

// ---- Completeness ---------------------------------------------------------------------------------

/** The full path of every page route, with the parameters as `:name`. */
function pagePaths(tree: readonly Route[], prefix: string[] = []): string[] {
  return tree.flatMap((route) => {
    if (route.redirectTo !== undefined || route.path === '**') {
      return [];
    }
    const own = route.path === undefined || route.path === '' ? [] : route.path.split('/');
    const path = [...prefix, ...own];
    return route.children === undefined ? ['/' + path.join('/')] : pagePaths(route.children, path);
  });
}

/** Pages that are not a function to search for, with the reason. */
const NOT_INDEXED: Readonly<Record<string, string>> = {
  '/login': 'sign-in page',
  '/change-password': 'forced password change, not a function to look for',
  '/groups': 'group chooser, reached by the group selector',
  '/forbidden': 'error page',
  '/feature-disabled': 'error page',
  '/error': 'error page',
  '/oauth/consent': 'consent screen of an external app',
  '/groups/:groupId/print/product-code':
    'print opened by the barcode rows of a product, with the code in the query (products-print-barcode)',
};

const normalize = (path: string): string => path.replace(GROUP_ID, ':groupId');

describe('search entries: completeness', () => {
  it('has an entry for every page route, except the ones listed with a reason', () => {
    const targets = new Set(
      SEARCH_ENTRIES.flatMap((entry) => formsOf(entry).map((form) => normalize(form.url))).concat([
        '/',
      ]),
    );
    const records = (path: string) =>
      path.split('/').some((part) => part.startsWith(':') && part !== ':groupId');
    const pages = pagePaths(routes).filter((path) => !records(path));
    const missing = pages.filter((path) => !targets.has(path) && !(path in NOT_INDEXED));
    expect(missing).toEqual([]);
    // The list of exceptions only names routes that exist.
    expect(Object.keys(NOT_INDEXED).filter((path) => !pages.includes(path))).toEqual([]);
  });

  it('does not point to a route that is a record page', () => {
    const records = pagePaths(routes).filter((path) =>
      path.split('/').some((part) => part.startsWith(':') && part !== ':groupId'),
    );
    const targets = SEARCH_ENTRIES.flatMap((entry) =>
      formsOf(entry).map((form) => normalize(form.url)),
    );
    expect(targets.filter((path) => records.includes(path))).toEqual([]);
  });

  it('keeps the tabs of the records in step with the constants they come from', () => {
    const count = (prefix: string) =>
      SEARCH_ENTRIES.filter((entry) => entry.id.startsWith(prefix)).length;
    expect(count('product-tab-')).toBe(13);
    expect(count('category-tab-')).toBe(4);
    expect(count('contact-tab-')).toBe(6);
    expect(count('user-tab-')).toBe(5);
    expect(count('company-tab-')).toBe(6);
    expect(count('place-tab-')).toBe(8);
    expect(count('place-settings-')).toBe(14);
  });
});

// ---- Stand-in entries of the manual ------------------------------------------------------------

describe('search entries: the stand-ins of the manual', () => {
  /**
   * The manual marks what only the platform administrator does with `dealers` and what only the
   * platform administrator and the dealers do with `groups` (D-10: they always hold their whole
   * ceiling). Whatever the permissions, the role alone must decide.
   */
  const visibleTo = (id: string): Role[] => {
    const entry = SEARCH_ENTRIES.find((candidate) => candidate.id === id)!;
    return ROLES.filter((role) =>
      [true, false].some((hasGroup) =>
        isAllowed(entry, { can: () => true, hasFeature: () => true, role, hasGroup }),
      ),
    );
  };

  it('shows `dealers` to the platform administrator only', () => {
    expect(visibleTo('dealers')).toEqual(['PSA']);
  });

  it('shows the fLite accounts to the platform administrator and the dealers only, and the creation with the write permission', () => {
    expect(visibleTo('flite')).toEqual(['PSA', 'D']);
    const creation = SEARCH_ENTRIES.find((candidate) => candidate.id === 'flite-new')!;
    const sees = (role: Role, permissions: string[]) =>
      isAllowed(creation, {
        can: (permission) => permissions.includes(permission),
        hasFeature: () => true,
        role,
        hasGroup: false,
      });
    expect(sees('PSA', ['flite:read', 'flite:write'])).toBe(true);
    expect(sees('D', ['flite:read', 'flite:write'])).toBe(true);
    expect(sees('D', ['flite:read'])).toBe(false);
    expect(sees('SA', ['flite:read', 'flite:write'])).toBe(false);
  });

  it('shows `groups` to the platform administrator and the dealers only', () => {
    expect(visibleTo('groups')).toEqual(['PSA', 'D']);
  });

  it('shows them with and without a working group', () => {
    for (const id of ['dealers', 'groups']) {
      const entry = SEARCH_ENTRIES.find((candidate) => candidate.id === id)!;
      for (const hasGroup of [true, false]) {
        expect(
          isAllowed(entry, { can: () => true, hasFeature: () => false, role: 'PSA', hasGroup }),
          `${id} ${hasGroup}`,
        ).toBe(true);
      }
    }
  });
});

// ---- Conditions of the manual only -------------------------------------------------------------

describe('search entries: the conditions of the manual only', () => {
  const manualOnly = SEARCH_ENTRIES.filter((entry) => entry.manualOnly === true);
  const byId = (id: string): SearchEntry => SEARCH_ENTRIES.find((entry) => entry.id === id)!;
  const allowed = (id: string, context: Partial<Parameters<typeof isAllowed>[1]> = {}) =>
    isAllowed(byId(id), {
      can: () => true,
      hasFeature: () => true,
      role: 'SA',
      hasGroup: true,
      managesPermissions: true,
      ...context,
    });

  it('are the write conditions of the pages the manual explains', () => {
    expect(manualOnly.map((entry) => entry.id)).toEqual([
      'media-write',
      'media-delete',
      'documents-write',
      'receipts-write',
      'companies-update',
      'places-update',
      'users-update',
      'users-trash',
      'users-permissions',
      'trash-restore-companies',
      'trash-delete-companies',
      'trash-restore-places',
      'trash-delete-places',
      'trash-restore-users',
      'trash-delete-users',
      'trash-restore-products',
      'trash-delete-products',
      'trash-restore-contacts',
      'trash-delete-contacts',
      'trash-restore-images',
      'trash-delete-images',
    ]);
  });

  it('carry no words for the search and open the page they stand for', () => {
    for (const entry of manualOnly) {
      expect(entry.keywords, entry.id).toEqual([]);
      expect(entry.primaryFor, entry.id).toBeUndefined();
      expect(entry.opens, entry.id).toBeDefined();
    }
  });

  it('need the write permission of the page on top of what opens it', () => {
    const cases: [string, string, string][] = [
      ['documents-write', 'documents:read', 'documents:write'],
      ['receipts-write', 'sales:read', 'documents:write'],
      ['companies-update', 'companies:read', 'companies:update'],
      ['places-update', 'places:read', 'places:update'],
      ['users-update', 'users:read', 'users:update'],
      ['users-trash', 'users:read', 'users:trash'],
      ['users-permissions', 'users:read', 'users:update'],
    ];
    for (const [id, read, write] of cases) {
      const can = (held: readonly string[]) => (permission: string) => held.includes(permission);
      expect(allowed(id, { can: can([read, write]) }), id).toBe(true);
      expect(allowed(id, { can: can([read]) }), id).toBe(false);
      expect(allowed(id, { can: can([write]) }), id).toBe(false);
      expect(allowed(id, { hasGroup: false }), id).toBe(false);
    }
  });

  it('give the steps on the permissions only to who manages them', () => {
    expect(allowed('users-permissions')).toBe(true);
    expect(allowed('users-permissions', { managesPermissions: false })).toBe(false);
    expect(allowed('users-update', { managesPermissions: false })).toBe(true);
  });

  it('give the restore and the deletion of a kind of the trash with the permission of the tab', () => {
    for (const kind of ['companies', 'places', 'users', 'products', 'contacts'] as const) {
      for (const [action, permission] of [
        ['restore', RESTORE_PERMISSION[kind][0]],
        ['delete', DELETE_PERMISSION[kind][0]],
      ] as const) {
        const id = `trash-${action}-${kind}`;
        const held = (list: readonly string[]) => (p: string) => list.includes(p);
        expect(allowed(id, { can: held([READ_PERMISSION[kind][0], permission]) }), id).toBe(true);
        expect(allowed(id, { can: held([READ_PERMISSION[kind][0]]) }), id).toBe(false);
        // Without a working group, the platform administrator needs the same permission.
        const cross = { role: 'PSA' as const, hasGroup: false };
        const crossGroup = kind !== 'products' && kind !== 'contacts';
        expect(allowed(id, { ...cross, can: held([READ_PERMISSION[kind][0], permission]) }), id).toBe(
          crossGroup,
        );
        expect(allowed(id, { ...cross, can: held([READ_PERMISSION[kind][0]]) }), id).toBe(false);
      }
    }
  });
});
