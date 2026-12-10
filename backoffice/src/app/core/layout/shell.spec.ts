import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { DeferBlockBehavior, DeferBlockState, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeSecurityAlerts } from '../../../testing/alerts';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { GroupContext } from '../groups/group-context';
import { I18nService } from '../i18n/i18n.service';
import { UmMode } from '../um/um-mode';
import { activateUm } from '../../../testing/um';
import { SessionService } from '../session/session.service';
import { Profile } from '../session/session.types';
import { PageAnnouncer } from './page-announcer';
import { MENU_ITEMS, MenuItem } from './menu';
import { SEARCH_APPLE_PLATFORM, SearchLauncher } from '../search/search-launcher';
import { Shell } from './shell';

/**
 * The page inside the shell: a stand-in with a heading and nothing else. A real page (the home
 * with its statistics dashboard) would start work of its own, such as loading the chart library,
 * that outlives the test and fails in jsdom after it.
 */
@Component({ template: '<h1>Page</h1>' })
class StubPage {}

async function render(
  menu?: readonly MenuItem[],
  profile: Partial<Profile> | null = {},
  apple = false,
) {
  const alerts = fakeSecurityAlerts();
  TestBed.configureTestingModule({
    // The search panel is lazy: tests load it on purpose.
    deferBlockBehavior: DeferBlockBehavior.Manual,
    imports: [Shell],
    providers: [
      { provide: SEARCH_APPLE_PLATFORM, useValue: apple },
      alerts.provider,
      provideHttpClient(),
      provideHttpClientTesting(),
      ...(menu ? [{ provide: MENU_ITEMS, useValue: menu }] : []),
      provideRouter([
        {
          path: '',
          component: Shell,
          children: [
            { path: 'groups/:groupId/stats/sales', loadComponent: async () => StubPage },
            { path: 'page', loadComponent: async () => StubPage },
          ],
        },
      ]),
    ],
  });
  // Resolves the metadata of the components behind the `@defer` of the shell.
  await TestBed.compileComponents();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => `[${key}]`);
  if (profile !== null) {
    signIn(profile);
  }
  const harness = await RouterTestingHarness.create('/page');
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  return { harness, root, alerts, announcer: TestBed.inject(PageAnnouncer) };
}

afterEach(() => vi.restoreAllMocks());

describe('Shell', () => {
  it('has a skip link first, a banner header, a named nav and the main content', async () => {
    const { root } = await render();
    const first = root.querySelector('a')!;
    expect(first.className).toContain('skip-link');
    expect(first.textContent).toBe('[LAYOUT.SKIP_TO_CONTENT]');
    expect(root.querySelector('header')?.textContent).toContain('[APP.NAME]');
    expect(root.querySelector('nav')?.getAttribute('aria-label')).toBe('[LAYOUT.MAIN_NAV]');
    expect(root.querySelector('main')?.id).toBe('main');
    expect(root.querySelector('main h1')).not.toBeNull();
    expect(root.querySelector('fc-theme-selector')).toBeNull();
  });

  it('moves the focus to the main content from the skip link without navigating', async () => {
    const { root } = await render();
    const link = root.querySelector<HTMLAnchorElement>('.skip-link')!;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(root.querySelector('main'));
  });

  it('sends the clicks on the name of the application to the UM mode', async () => {
    const { root } = await render(undefined, { permissions: ['stats:read'] });
    const mode = TestBed.inject(UmMode);
    const brand = root.querySelector<HTMLElement>('header .brand')!;
    for (let click = 0; click < 7; click++) {
      brand.click();
    }
    expect(mode.pinOpen()).toBe(true);
    expect(mode.offOpen()).toBe(false);
  });

  it('shows a discreet indicator, with a neutral name, only while the UM mode is on', async () => {
    const { root, harness } = await render(undefined, { permissions: ['stats:read'] });
    expect(root.querySelector('.um-indicator')).toBeNull();
    activateUm();
    harness.detectChanges();
    const indicator = root.querySelector('.um-indicator')!;
    expect(indicator.getAttribute('role')).toBe('img');
    expect(indicator.getAttribute('aria-label')).toBe('[UM.INDICATOR]');
    root.querySelector<HTMLElement>('header .brand')!.click();
    expect(TestBed.inject(UmMode).offOpen()).toBe(true);
  });

  it('lists the visible menu entries with the current page marked', async () => {
    const { root } = await render();
    const links = root.querySelectorAll<HTMLAnchorElement>('nav a');
    // Home, the profile and the manual (which every signed-in user has).
    expect(links.length).toBe(3);
    expect(links[0].textContent).toContain('[MENU.HOME]');
    expect(links[0].getAttribute('href')).toBe('/');
    expect(links[0].hasAttribute('aria-current')).toBe(false);
    expect(links[1].textContent).toContain('[MENU.PROFILE]');
    expect(links[2].textContent).toContain('[MENU.MANUAL]');
    expect(links[2].getAttribute('href')).toBe('/manual');
  });

  it('hides the entries whose permission the user lacks', async () => {
    const { root } = await render(undefined, { permissions: [] });
    const links = root.querySelectorAll<HTMLAnchorElement>('nav a');
    expect([...links].map((l) => l.getAttribute('href'))).toEqual(['/', '/manual']);
  });

  it('follows the permissions of the session when they change', async () => {
    const { harness, root } = await render(undefined, { permissions: [] });
    signIn({ permissions: ['profile:read'] });
    harness.detectChanges();
    expect(root.querySelectorAll('nav a').length).toBe(3);
  });

  it('offers no side menu while a temporary password must be changed', async () => {
    const { root } = await render(undefined, { passwordChangeRequired: true });
    expect(root.querySelector('nav')).toBeNull();
    expect(root.querySelector('.menu-toggle')).toBeNull();
    expect(root.querySelector('fc-user-menu')).not.toBeNull();
    expect(TestBed.inject(SessionService).status()).toBe('passwordChangeRequired');
  });

  it('shows the user menu in the header', async () => {
    const { root } = await render();
    expect(root.querySelector('header fc-user-menu .trigger')?.textContent).toContain(
      'mario.rossi',
    );
  });

  it('renders groups with their sub-entries and marks the current page', async () => {
    const { root } = await render([
      {
        id: 'g',
        labelKey: 'G',
        icon: 'home',
        route: '/g',
        children: [{ id: 'c', labelKey: 'C', icon: 'home', route: '/page' }],
      },
    ]);
    const links = root.querySelectorAll<HTMLAnchorElement>('nav a');
    const group = root.querySelector<HTMLButtonElement>('nav button.menu-link')!;
    // The group is a button, not a link; the group of the current page is open.
    expect([...links].map((l) => l.getAttribute('href'))).toEqual(['/page']);
    expect(links[0].getAttribute('aria-current')).toBe('page');
    expect(links[0].classList.contains('active')).toBe(true);
    // The parent is never the current page: it only shows that a child is.
    expect(group.classList.contains('active')).toBe(false);
    expect(group.hasAttribute('aria-current')).toBe(false);
    expect(group.classList.contains('has-active')).toBe(true);
    expect(group.getAttribute('aria-expanded')).toBe('true');
    expect(group.getAttribute('aria-controls')).toBe('submenu-g');
    expect(root.querySelector('#submenu-g a')).toBe(links[0]);
    expect(group.querySelector('.expand-icon')?.classList.contains('expanded')).toBe(true);
  });

  it('marks the parent the same way when the current page is not its first child', async () => {
    const { root } = await render([
      {
        id: 'g',
        labelKey: 'G',
        icon: 'home',
        route: '/other',
        children: [
          { id: 'a', labelKey: 'A', icon: 'home', route: '/other' },
          { id: 'c', labelKey: 'C', icon: 'home', route: '/page' },
        ],
      },
    ]);
    const links = root.querySelectorAll<HTMLAnchorElement>('nav a');
    const group = root.querySelector('nav button.menu-link')!;
    expect(group.classList.contains('has-active')).toBe(true);
    expect(group.classList.contains('active')).toBe(false);
    expect(links[0].classList.contains('active')).toBe(false);
    expect(links[1].classList.contains('active')).toBe(true);
    expect(root.querySelectorAll('nav [aria-current]').length).toBe(1);
  });

  it('hides the entries whose feature the working group does not have', async () => {
    const { root } = await render(
      [
        { id: 'a', labelKey: 'A', icon: 'home', route: '/a' },
        { id: 'w', labelKey: 'W', icon: 'home', route: '/w', feature: 'warehouse' },
        { id: 'r', labelKey: 'R', icon: 'home', route: '/r', feature: 'rooms' },
      ],
      { role: 'SA', groupFeatures: fakeFeatureFlags(false, { warehouse: true }) },
    );
    expect([...root.querySelectorAll('nav a')].map((l) => l.getAttribute('href'))).toEqual([
      '/a',
      '/w',
    ]);
  });

  describe('carried query', () => {
    const GROUP = '665f1c2e9b1d4a0012ab34a1';
    const menu: MenuItem[] = [
      {
        id: 'stats',
        labelKey: 'STATS',
        icon: 'chart',
        route: '/groups',
        groupPath: 'stats',
        carriesQuery: ['period', 'places'],
        children: [
          {
            id: 'sales',
            labelKey: 'SALES',
            icon: 'chart',
            route: '/groups',
            groupPath: 'stats/sales',
            carriesQuery: ['period', 'places'],
          },
        ],
      },
      { id: 'users', labelKey: 'USERS', icon: 'users', route: '/groups', groupPath: 'users' },
    ];
    const hrefs = (root: HTMLElement) =>
      [...root.querySelectorAll('nav a')].map((a) => a.getAttribute('href'));

    it('keeps the shared filters, not the other parameters, inside the section', async () => {
      const { root, harness } = await render(menu, { role: 'SA', permissions: [] });
      await harness.navigateByUrl(
        `/groups/${GROUP}/stats/sales?period=today&tab=x&places=a&from=1`,
      );
      harness.detectChanges();
      const base = `/groups/${GROUP}`;
      expect(hrefs(root)).toEqual([`${base}/stats/sales?period=today&places=a`, `${base}/users`]);
    });

    it('carries nothing outside the section or when there is no filter', async () => {
      const { root, harness } = await render(menu, { role: 'SA', permissions: [] });
      // Outside the section the group is closed; opened by hand, its link carries nothing.
      expect(hrefs(root)).toEqual([`/groups/${GROUP}/users`]);
      root.querySelector<HTMLButtonElement>('nav button.menu-link')!.click();
      harness.detectChanges();
      expect(hrefs(root)[0]).toBe(`/groups/${GROUP}/stats/sales`);
      await harness.navigateByUrl(`/groups/${GROUP}/stats/sales?tab=x`);
      harness.detectChanges();
      expect(hrefs(root)[0]).toBe(`/groups/${GROUP}/stats/sales`);
      await harness.navigateByUrl('/page?period=today');
      harness.detectChanges();
      expect(hrefs(root)).toEqual([`/groups/${GROUP}/users`]);
    });
  });

  describe('working group', () => {
    const usersMenu: MenuItem[] = [
      { id: 'home', labelKey: 'HOME', icon: 'home', route: '/' },
      {
        id: 'users',
        labelKey: 'USERS',
        icon: 'users',
        route: '/groups',
        groupPath: 'users',
        permission: 'users:read',
      },
    ];
    const hrefs = (root: HTMLElement) =>
      [...root.querySelectorAll('nav a')].map((a) => a.getAttribute('href'));

    it('links group pages to the group of the profile and offers no selector', async () => {
      const { root } = await render(usersMenu, { role: 'SA', permissions: ['users:read'] });
      expect(hrefs(root)).toEqual(['/', '/groups/665f1c2e9b1d4a0012ab34a1/users']);
      expect(root.querySelector('fc-group-selector')).toBeNull();
    });

    it('links an entry with a cross-group list to it, instead of the chooser, until a group is chosen', async () => {
      sessionStorage.clear();
      const { root, harness } = await render(
        [
          {
            id: 'c',
            labelKey: 'C',
            icon: 'building',
            route: '/groups',
            groupPath: 'companies',
            allRoute: '/companies',
            permission: 'users:read',
          },
        ],
        { role: 'PSA', groupId: null, group: null, permissions: ['users:read'] },
      );
      expect(hrefs(root)).toEqual(['/companies']);
      TestBed.inject(GroupContext).choose({ id: '665f1c2e9b1d4a0012ab34a2', name: 'Alfa' });
      harness.detectChanges();
      expect(hrefs(root)).toEqual(['/groups/665f1c2e9b1d4a0012ab34a2/companies']);
      sessionStorage.clear();
    });

    it('offers the selector to a PSA and links to the chooser until a group is chosen', async () => {
      sessionStorage.clear();
      const { root, harness } = await render(usersMenu, {
        role: 'PSA',
        groupId: null,
        group: null,
        permissions: ['users:read'],
      });
      expect(root.querySelector('header fc-group-selector')).not.toBeNull();
      expect(hrefs(root)).toEqual(['/', '/groups?to=users']);
      TestBed.inject(GroupContext).choose({ id: '665f1c2e9b1d4a0012ab34a2', name: 'Alfa' });
      harness.detectChanges();
      expect(hrefs(root)).toEqual(['/', '/groups/665f1c2e9b1d4a0012ab34a2/users']);
      sessionStorage.clear();
    });

    it('shows the entries that need a group only while a group is selected, for PSA and dealers', async () => {
      sessionStorage.clear();
      const needsGroup: readonly MenuItem[] = [
        { id: 'home', labelKey: 'H', icon: 'home', route: '/' },
        {
          id: 'promotions',
          labelKey: 'P',
          icon: 'tag',
          route: '/groups',
          groupPath: 'promotions',
          requiresGroup: true,
        },
      ];
      const { root, harness } = await render(needsGroup, {
        role: 'D',
        groupId: null,
        group: null,
        permissions: [],
      });
      expect(hrefs(root)).toEqual(['/']);
      const context = TestBed.inject(GroupContext);
      context.choose({ id: '665f1c2e9b1d4a0012ab34a2', name: 'Alfa' });
      harness.detectChanges();
      expect(hrefs(root)).toEqual(['/', '/groups/665f1c2e9b1d4a0012ab34a2/promotions']);
      context.clear();
      harness.detectChanges();
      expect(hrefs(root)).toEqual(['/']);
      sessionStorage.clear();
    });

    it('always shows them to a user who has a group of their own', async () => {
      const { root } = await render(
        [
          {
            id: 'f',
            labelKey: 'F',
            icon: 'card',
            route: '/groups',
            groupPath: 'x',
            requiresGroup: true,
          },
        ],
        { role: 'CA' },
      );
      expect(hrefs(root)).toEqual(['/groups/665f1c2e9b1d4a0012ab34a1/x']);
    });

    it('links children of a group entry as well', async () => {
      const { root, harness } = await render(
        [
          {
            id: 'g',
            labelKey: 'G',
            icon: 'home',
            route: '/g',
            children: [
              { id: 'c', labelKey: 'C', icon: 'users', route: '/groups', groupPath: 'users' },
            ],
          },
        ],
        { role: 'SA' },
      );
      expect(hrefs(root)).toEqual([]);
      root.querySelector<HTMLButtonElement>('nav button.menu-link')!.click();
      harness.detectChanges();
      expect(hrefs(root)).toEqual(['/groups/665f1c2e9b1d4a0012ab34a1/users']);
    });
  });

  describe('expandable groups', () => {
    const GROUP = '665f1c2e9b1d4a0012ab34a1';
    const menu: MenuItem[] = [
      {
        id: 'stats',
        labelKey: 'STATS',
        icon: 'chart',
        route: '/groups',
        children: [
          {
            id: 'sales',
            labelKey: 'SALES',
            icon: 'cart',
            route: '/groups',
            groupPath: 'stats/sales',
          },
        ],
      },
      {
        id: 'other',
        labelKey: 'OTHER',
        icon: 'folder',
        route: '/groups',
        children: [{ id: 'page', labelKey: 'PAGE', icon: 'list', route: '/page' }],
      },
    ];
    const buttons = (root: HTMLElement) => [
      ...root.querySelectorAll<HTMLButtonElement>('nav button.menu-link'),
    ];
    const hrefs = (root: HTMLElement) =>
      [...root.querySelectorAll('nav a')].map((a) => a.getAttribute('href'));

    it('opens by itself only the group that contains the current page', async () => {
      const { root } = await render(menu, { role: 'SA', groupId: GROUP });
      const [stats, other] = buttons(root);
      expect(stats.getAttribute('aria-expanded')).toBe('false');
      expect(stats.hasAttribute('aria-controls')).toBe(false);
      expect(other.getAttribute('aria-expanded')).toBe('true');
      expect(hrefs(root)).toEqual(['/page']);
      // Collapsed groups have no children in the page, and their chevron is not turned.
      expect(root.querySelector('#submenu-stats')).toBeNull();
      expect(stats.querySelector('.expand-icon')?.classList.contains('expanded')).toBe(false);
    });

    it('is a real button of type button with the icon of the entry and a chevron', async () => {
      const { root } = await render(menu, { role: 'SA', groupId: GROUP });
      const stats = buttons(root)[0];
      expect(stats.type).toBe('button');
      expect(stats.textContent).toContain('[STATS]');
      expect(stats.querySelectorAll('svg').length).toBe(2);
    });

    it('opens and closes on click and remembers the choice while the user stays on the page', async () => {
      const { root, harness } = await render(menu, { role: 'SA', groupId: GROUP });
      buttons(root)[0].click();
      harness.detectChanges();
      expect(buttons(root)[0].getAttribute('aria-expanded')).toBe('true');
      expect(buttons(root)[0].getAttribute('aria-controls')).toBe('submenu-stats');
      expect(hrefs(root)).toEqual([`/groups/${GROUP}/stats/sales`, '/page']);
      // The group of the current page can be closed by hand too, and stays closed.
      buttons(root)[1].click();
      harness.detectChanges();
      expect(buttons(root)[1].getAttribute('aria-expanded')).toBe('false');
      expect(hrefs(root)).toEqual([`/groups/${GROUP}/stats/sales`]);
      // A closed group still shows that it contains the current page.
      expect(buttons(root)[1].classList.contains('has-active')).toBe(true);
      expect(buttons(root)[0].classList.contains('has-active')).toBe(false);
      buttons(root)[0].click();
      harness.detectChanges();
      expect(buttons(root)[0].getAttribute('aria-expanded')).toBe('false');
    });

    it('opens the group of the page the user navigates to, even if they had closed it', async () => {
      const { root, harness } = await render(menu, { role: 'SA', groupId: GROUP });
      buttons(root)[1].click();
      harness.detectChanges();
      expect(buttons(root)[1].getAttribute('aria-expanded')).toBe('false');
      await harness.navigateByUrl(`/groups/${GROUP}/stats/sales`);
      harness.detectChanges();
      expect(buttons(root)[0].getAttribute('aria-expanded')).toBe('true');
      expect(buttons(root)[0].classList.contains('has-active')).toBe(true);
      // The group the user left stays as they chose (closed).
      expect(buttons(root)[1].getAttribute('aria-expanded')).toBe('false');
      await harness.navigateByUrl('/page');
      harness.detectChanges();
      expect(buttons(root)[1].getAttribute('aria-expanded')).toBe('true');
      // The group opened by the previous navigation closes again: it no longer holds the page.
      expect(buttons(root)[0].getAttribute('aria-expanded')).toBe('false');
    });

    it('does not close the mobile drawer when a group is toggled, but does when a page is chosen', async () => {
      const { root, harness } = await render(menu, { role: 'SA', groupId: GROUP });
      const toggle = root.querySelector<HTMLButtonElement>('.menu-toggle')!;
      toggle.click();
      harness.detectChanges();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      buttons(root)[0].click();
      harness.detectChanges();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(root.querySelector('nav')!.classList.contains('open')).toBe(true);
      root.querySelector<HTMLAnchorElement>('nav a')!.click();
      harness.detectChanges();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
    });

    it('gives the child entries their own icon, different from the group', async () => {
      const { root } = await render(menu, { role: 'SA', groupId: GROUP });
      const paths = (el: Element) =>
        [...el.querySelectorAll('path')].map((p) => p.getAttribute('d'));
      const [groupIcon] = paths(buttons(root)[1]);
      const [childIcon] = paths(root.querySelector('nav a')!);
      expect(childIcon).not.toBe(groupIcon);
    });
  });

  describe('mobile drawer', () => {
    // jsdom ignores media queries: show the mobile-only controls, as on a phone.
    let style: HTMLStyleElement;
    beforeEach(() => {
      style = document.createElement('style');
      style.textContent =
        '.menu-toggle, .drawer-close { display: inline-flex !important; } .backdrop.open { display: block !important; }';
      document.head.appendChild(style);
    });
    afterEach(() => style.remove());

    async function open() {
      const ctx = await render();
      const q = <T extends Element>(selector: string) => ctx.root.querySelector<T>(selector)!;
      const toggle = q<HTMLButtonElement>('.menu-toggle');
      toggle.click();
      await ctx.harness.fixture.whenStable();
      return { ...ctx, q, toggle };
    }

    it('has an accessible toggle that opens the drawer and focuses its close button', async () => {
      const { harness, q, toggle } = await render().then(async (ctx) => ({
        ...ctx,
        q: <T extends Element>(selector: string) => ctx.root.querySelector<T>(selector)!,
        toggle: ctx.root.querySelector<HTMLButtonElement>('.menu-toggle')!,
      }));
      expect(toggle.getAttribute('aria-label')).toBe('[LAYOUT.MENU]');
      expect(toggle.getAttribute('aria-controls')).toBe(q('nav').id);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(q('main').hasAttribute('inert')).toBe(false);

      toggle.click();
      await harness.fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(q('nav').classList.contains('open')).toBe(true);
      expect(q('.drawer-close').getAttribute('aria-label')).toBe('[LAYOUT.CLOSE_MENU]');
      expect(document.activeElement).toBe(q('.drawer-close'));
    });

    it('makes the page behind the drawer inert while it is open', async () => {
      const { harness, q, toggle } = await open();
      for (const selector of ['header', 'main', '.skip-link']) {
        expect(q(selector).hasAttribute('inert')).toBe(true);
      }
      expect(q('nav').hasAttribute('inert')).toBe(false);
      q<HTMLButtonElement>('.drawer-close').click();
      await harness.fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
    });

    it('closes with the close button and returns the focus to the menu button', async () => {
      const { harness, q, toggle } = await open();
      q<HTMLButtonElement>('.drawer-close').click();
      await harness.fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(q('main').hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(toggle);
    });

    it('closes by clicking the backdrop', async () => {
      const { harness, q, toggle } = await open();
      q<HTMLElement>('.backdrop').click();
      await harness.fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(toggle);
    });

    it('closes when a menu entry is chosen', async () => {
      const { harness, q, toggle } = await open();
      q('nav a').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await harness.fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
    });

    it('closes with Escape', async () => {
      const { harness, q, toggle } = await open();
      q('nav a').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await harness.fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(toggle);
    });

    it('toggles closed when the menu button is pressed again', async () => {
      const { harness, toggle } = await open();
      toggle.focus();
      toggle.removeAttribute('inert');
      toggle.click();
      await harness.fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
    });

    it('ignores Escape and nav clicks when the drawer is closed', async () => {
      const { harness, root } = await render();
      root.querySelector('nav a')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await harness.fixture.whenStable();
      expect(document.activeElement).not.toBe(root.querySelector('.menu-toggle'));
    });
  });

  it('announces page changes in a status region', async () => {
    const { harness, root, announcer } = await render();
    announcer.announce('Home');
    harness.detectChanges();
    const status = root.querySelector('[role="status"]')!;
    expect(status.textContent).toBe('Home');
    expect(status.classList.contains('visually-hidden')).toBe(true);
  });

  describe('security alerts badge', () => {
    const MENU: readonly MenuItem[] = [
      { id: 'home', labelKey: 'MENU.HOME', icon: 'home', route: '/' },
      {
        id: 'activity-log',
        labelKey: 'MENU.ACTIVITY_LOG',
        icon: 'log',
        route: '/activity-log',
        badge: 'securityAlerts',
      },
    ];
    const badges = (root: HTMLElement) => root.querySelectorAll('nav fc-count-badge');

    it('shows no counter at zero', async () => {
      const { root } = await render(MENU);
      expect(badges(root)).toHaveLength(0);
    });

    it('shows the counter on the entry only, with a text for screen readers', async () => {
      const { root, alerts, harness } = await render(MENU);
      alerts.count.set(3);
      harness.detectChanges();
      expect(badges(root)).toHaveLength(1);
      const link = root.querySelectorAll('nav a')[1];
      expect(link.querySelector('fc-count-badge .count')?.textContent).toBe('3');
      expect(link.querySelector('.visually-hidden')?.textContent).toBe('[LAYOUT.ALERTS_OTHER]');
    });

    it('uses the singular for one alert and 99+ when capped', async () => {
      const { root, alerts, harness } = await render(MENU);
      alerts.count.set(1);
      harness.detectChanges();
      expect(root.querySelector('fc-count-badge .visually-hidden')?.textContent).toBe(
        '[LAYOUT.ALERTS_ONE]',
      );
      alerts.count.set(100);
      alerts.capped.set(true);
      harness.detectChanges();
      expect(root.querySelector('fc-count-badge .count')?.textContent).toBe('99+');
    });
  });

  describe('global search', () => {
    beforeAll(() => emulateNativeDialog());

    const ctrlK = (init: KeyboardEventInit = {}) =>
      new KeyboardEvent('keydown', {
        key: 'k',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
        ...init,
      });

    it('offers a trigger before the group selector only to a fully signed-in user', async () => {
      const { root } = await render();
      const trigger = root.querySelector<HTMLButtonElement>('header .tools .search-trigger')!;
      expect(trigger.getAttribute('aria-label')).toBe('[SEARCH.BOX.OPEN]');
      expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
      expect(trigger.getAttribute('aria-keyshortcuts')).toBe('Control+K');
      expect(trigger.querySelector('.search-text')?.textContent).toBe('[SEARCH.BOX.PLACEHOLDER]');
      expect(trigger.querySelector('.search-hint')?.textContent).toBe('Ctrl K');
      expect(trigger.querySelector('.search-hint')?.getAttribute('aria-hidden')).toBe('true');
      TestBed.resetTestingModule();
      const pending = await render(undefined, { passwordChangeRequired: true });
      expect(pending.root.querySelector('.search-trigger')).toBeNull();
      TestBed.resetTestingModule();
      const signedOut = await render(undefined, null);
      expect(signedOut.root.querySelector('.search-trigger')).toBeNull();
    });

    it('shows the Cmd hint on Apple platforms', async () => {
      const { root } = await render(undefined, {}, true);
      const trigger = root.querySelector('.search-trigger')!;
      expect(trigger.querySelector('.search-hint')?.textContent).toBe('⌘ K');
      expect(trigger.getAttribute('aria-keyshortcuts')).toBe('Meta+K');
    });

    it('opens the search from the trigger', async () => {
      const { root } = await render();
      root.querySelector<HTMLButtonElement>('.search-trigger')!.click();
      expect(TestBed.inject(SearchLauncher).isOpen()).toBe(true);
    });

    it('opens the search with Ctrl+K from anywhere, form fields included', async () => {
      const { root } = await render();
      const field = document.createElement('input');
      document.body.appendChild(field);
      field.focus();
      const event = ctrlK();
      field.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(TestBed.inject(SearchLauncher).isOpen()).toBe(true);
      expect(root.querySelector('.search-trigger')).not.toBeNull();
      field.remove();
    });

    it('leaves other keys alone and ignores the shortcut without a full session', async () => {
      await render();
      const other = ctrlK({ key: 'j' });
      document.dispatchEvent(other);
      expect(other.defaultPrevented).toBe(false);
      expect(TestBed.inject(SearchLauncher).isOpen()).toBe(false);
      TestBed.resetTestingModule();
      await render(undefined, { passwordChangeRequired: true });
      const ignored = ctrlK();
      document.dispatchEvent(ignored);
      expect(ignored.defaultPrevented).toBe(false);
      expect(TestBed.inject(SearchLauncher).isOpen()).toBe(false);
    });

    it('loads the panel lazily: nothing before the block loads, the panel after', async () => {
      const { harness, root } = await render();
      expect(root.querySelector('fc-global-search')).toBeNull();
      const [block] = await harness.fixture.getDeferBlocks();
      await block.render(DeferBlockState.Complete);
      harness.detectChanges();
      expect(root.querySelector('fc-global-search')).not.toBeNull();
    });

    it('opens the panel requested before it loaded once it is there', async () => {
      const { harness, root } = await render();
      document.dispatchEvent(ctrlK());
      const [block] = await harness.fixture.getDeferBlocks();
      await block.render(DeferBlockState.Complete);
      harness.detectChanges();
      TestBed.tick();
      harness.detectChanges();
      expect(root.querySelector('fc-global-search dialog')).not.toBeNull();
    });
  });
});
