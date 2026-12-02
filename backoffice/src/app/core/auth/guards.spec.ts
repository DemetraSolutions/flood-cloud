import { TestBed } from '@angular/core/testing';
import { CanMatchFn, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signIn } from '../../../testing/session';
import {
  anonymousOnly,
  anyPermission,
  authenticated,
  companiesLanding,
  feature,
  groupLanding,
  homeLanding,
  passwordChangeAllowed,
  permission,
  placesLanding,
  role,
  trashLanding,
  usersLanding,
} from './guards';
import { GroupContext } from '../groups/group-context';
import { fakeFeatureFlags } from '../../../testing/groups';
import { backend } from '../../../testing/api';

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
});
afterEach(() => vi.restoreAllMocks());

function run(guard: CanMatchFn, segments: UrlSegment[] = []) {
  return TestBed.runInInjectionContext(() => guard({} as Route, segments, {} as never)) as
    boolean | UrlTree;
}

function serialized(result: boolean | UrlTree): string {
  return TestBed.inject(Router).serializeUrl(result as UrlTree);
}

function navigatingTo(url: string) {
  const router = TestBed.inject(Router);
  vi.spyOn(router, 'getCurrentNavigation').mockReturnValue({
    extractedUrl: router.parseUrl(url),
  } as ReturnType<Router['getCurrentNavigation']>);
}

describe('authenticated', () => {
  it('lets a signed-in user through', () => {
    signIn();
    expect(run(authenticated)).toBe(true);
  });

  it('lets a user with a pending password change through (the next guard handles it)', () => {
    signIn({ passwordChangeRequired: true });
    expect(run(authenticated)).toBe(true);
  });

  it('sends an anonymous visitor to the login with the page being opened', () => {
    navigatingTo('/profile/sessions?x=1');
    expect(serialized(run(authenticated))).toBe('/login?returnUrl=%2Fprofile%2Fsessions%3Fx%3D1');
  });

  it('falls back to the matched segments outside a navigation', () => {
    const result = run(authenticated, [new UrlSegment('users', {}), new UrlSegment('42', {})]);
    expect(serialized(result)).toBe('/login?returnUrl=%2Fusers%2F42');
  });

  it.each(['/', '/login', '/login?returnUrl=%2Fx'])('sends %s to a plain login', (url) => {
    navigatingTo(url);
    expect(serialized(run(authenticated))).toBe('/login');
  });
});

describe('anonymousOnly', () => {
  it('lets an anonymous visitor see the login', () => {
    expect(run(anonymousOnly)).toBe(true);
  });

  it('sends a signed-in user to the home page', () => {
    signIn();
    expect(serialized(run(anonymousOnly))).toBe('/');
  });
});

describe('passwordChangeAllowed', () => {
  it('lets everyone through unless a password change is pending', () => {
    expect(run(passwordChangeAllowed)).toBe(true);
    signIn();
    expect(run(passwordChangeAllowed)).toBe(true);
  });

  it('sends a user with a temporary password to the change-password page', () => {
    signIn({ passwordChangeRequired: true });
    expect(serialized(run(passwordChangeAllowed))).toBe('/change-password');
  });
});

describe('permission', () => {
  it('lets a user with the permission through', () => {
    signIn({ permissions: ['users:read'] });
    expect(run(permission('users:read'))).toBe(true);
  });

  it('sends a user without the permission to /forbidden', () => {
    signIn({ permissions: ['profile:read'] });
    expect(serialized(run(permission('users:read')))).toBe('/forbidden');
  });

  it('sends an anonymous visitor to /forbidden', () => {
    expect(serialized(run(permission('users:read')))).toBe('/forbidden');
  });
});

describe('anyPermission', () => {
  it('lets a user with one of the permissions through', () => {
    signIn({ permissions: ['places:read'] });
    expect(run(anyPermission('companies:read', 'places:read'))).toBe(true);
  });

  it('sends a user with none of them to /forbidden', () => {
    signIn({ permissions: ['profile:read'] });
    expect(serialized(run(anyPermission('companies:read', 'places:read')))).toBe('/forbidden');
  });
});

describe('role', () => {
  it('lets one of the allowed roles through', () => {
    signIn({ role: 'PSA' });
    expect(run(role('PSA', 'D'))).toBe(true);
  });

  it('sends other roles, and anonymous visitors, to /forbidden', () => {
    expect(serialized(run(role('PSA')))).toBe('/forbidden');
    signIn({ role: 'SA' });
    expect(serialized(run(role('PSA')))).toBe('/forbidden');
  });
});

describe('groupLanding', () => {
  it('redirects to the users of the working group', () => {
    signIn({ role: 'SA' });
    expect(serialized(run(groupLanding))).toBe('/groups/665f1c2e9b1d4a0012ab34a1/users');
  });

  it('stays on the page when a PSA has not chosen a group', () => {
    sessionStorage.clear();
    signIn({ role: 'PSA' });
    expect(run(groupLanding)).toBe(true);
  });

  it('uses the group chosen with the selector', () => {
    signIn({ role: 'D' });
    TestBed.inject(GroupContext).choose({ id: '665f1c2e9b1d4a0012ab34a2', name: 'Alfa' });
    expect(serialized(run(groupLanding))).toBe('/groups/665f1c2e9b1d4a0012ab34a2/users');
    sessionStorage.clear();
  });
});

describe('homeLanding', () => {
  const GROUP = '665f1c2e9b1d4a0012ab34a1';

  it.each(['SA', 'CA', 'PA'] as const)(
    'sends %s with the statistics permission to the dashboard of the group',
    (role) => {
      signIn({ role, permissions: ['stats:read'] });
      expect(serialized(run(homeLanding))).toBe(`/groups/${GROUP}/stats`);
    },
  );

  it('keeps the home page for a group administrator without the statistics permission', () => {
    signIn({ role: 'SA', permissions: ['profile:read'] });
    expect(run(homeLanding)).toBe(true);
  });

  it('keeps the home page for the other roles, even with the permission', () => {
    sessionStorage.clear();
    signIn({ role: 'PSA', permissions: ['stats:read'] });
    expect(run(homeLanding)).toBe(true);
    TestBed.inject(GroupContext).choose({ id: GROUP, name: 'Alfa' });
    expect(run(homeLanding)).toBe(true);
    sessionStorage.clear();
  });

  it('keeps the home page for a group administrator who has no group', () => {
    signIn({ role: 'SA', groupId: null, permissions: ['stats:read'] });
    expect(run(homeLanding)).toBe(true);
  });

  it('keeps the home page for an anonymous visitor', () => {
    expect(run(homeLanding)).toBe(true);
  });
});

describe('usersLanding', () => {
  const GROUP = '665f1c2e9b1d4a0012ab34a2';

  it('shows the cross-group list when no group is chosen', () => {
    sessionStorage.clear();
    signIn({ role: 'PSA', groupId: null, group: null });
    expect(run(usersLanding)).toBe(true);
  });

  it('redirects to the list of the chosen group keeping the filters but not the cursor', () => {
    signIn({ role: 'D' });
    TestBed.inject(GroupContext).choose({ id: GROUP, name: 'Alfa' });
    navigatingTo('/users?q=ann&role=SA&cursor=c1&groupId=x&dealerId=y');
    expect(serialized(run(usersLanding))).toBe(`/groups/${GROUP}/users?q=ann&role=SA`);
    sessionStorage.clear();
  });

  it('redirects without filters outside a navigation', () => {
    signIn({ role: 'PSA' });
    TestBed.inject(GroupContext).choose({ id: GROUP, name: 'Alfa' });
    expect(serialized(run(usersLanding))).toBe(`/groups/${GROUP}/users`);
    sessionStorage.clear();
  });
});

describe('feature', () => {
  const GROUP = '665f1c2e9b1d4a0012ab34a2';
  const segments = (...paths: string[]) => paths.map((path) => new UrlSegment(path, {}));
  const runAsync = (guard: CanMatchFn, parts: UrlSegment[]) =>
    TestBed.runInInjectionContext(() => guard({} as Route, parts, {} as never)) as Promise<
      boolean | UrlTree
    >;

  it('lets through a user whose group has the feature', async () => {
    signIn({ role: 'SA', groupFeatures: fakeFeatureFlags(false, { cash: true }) });
    expect(await runAsync(feature('cash'), segments('groups', GROUP, 'cash'))).toBe(true);
  });

  it('sends to the feature-disabled page when the module is off', async () => {
    signIn({ role: 'SA', groupFeatures: fakeFeatureFlags(false) });
    expect(serialized(await runAsync(feature('cash'), segments('groups', GROUP, 'cash')))).toBe(
      '/feature-disabled',
    );
    expect(serialized(await runAsync(feature('cash'), segments('other')))).toBe(
      '/feature-disabled',
    );
    expect(serialized(await runAsync(feature('cash'), segments('groups', 'list')))).toBe(
      '/feature-disabled',
    );
  });

  it('reads the features of the group in the URL for a PSA', async () => {
    sessionStorage.clear();
    signIn({ role: 'PSA', groupId: null, group: null });
    const result = runAsync(feature('rooms'), segments('groups', GROUP, 'rooms'));
    const req = backend().expectOne(`/v1/groups/${GROUP}`);
    req.flush({ data: { features: fakeFeatureFlags(false, { rooms: true }) } });
    expect(await result).toBe(true);
    sessionStorage.clear();
  });
});

describe('companiesLanding and placesLanding', () => {
  const GROUP = '665f1c2e9b1d4a0012ab34a2';

  it.each([companiesLanding, placesLanding])(
    'show the cross-group list when no group is chosen',
    (guard) => {
      sessionStorage.clear();
      signIn({ role: 'PSA', groupId: null, group: null });
      expect(run(guard)).toBe(true);
    },
  );

  it.each([
    [
      companiesLanding,
      'companies',
      '/companies?q=ann&status=active&country=IT&plan=x&cursor=c1&groupId=x&dealerId=y&companyId=z',
      'q=ann&status=active&country=IT',
    ],
    [
      placesLanding,
      'places',
      '/places?q=bar&plan=advanced&sort=-name&cursor=c1&groupId=x&dealerId=y&companyId=z',
      'q=bar&sort=-name&plan=advanced',
    ],
  ])(
    'redirect to the list of the chosen group keeping its filters (%#)',
    (guard, page, url, query) => {
      signIn({ role: 'D' });
      TestBed.inject(GroupContext).choose({ id: GROUP, name: 'Alfa' });
      navigatingTo(url);
      expect(serialized(run(guard))).toBe(`/groups/${GROUP}/${page}?${query}`);
      sessionStorage.clear();
    },
  );

  it('redirect without filters outside a navigation', () => {
    signIn({ role: 'PSA' });
    TestBed.inject(GroupContext).choose({ id: GROUP, name: 'Alfa' });
    expect(serialized(run(placesLanding))).toBe(`/groups/${GROUP}/places`);
    sessionStorage.clear();
  });
});

describe('trashLanding', () => {
  const GROUP = '665f1c2e9b1d4a0012ab34a2';

  it('shows the cross-group trash when no group is chosen', () => {
    sessionStorage.clear();
    signIn({ role: 'PSA', groupId: null, group: null });
    expect(run(trashLanding)).toBe(true);
  });

  it('redirects to the trash of the chosen group keeping tab, search and page size only', () => {
    signIn({ role: 'D' });
    TestBed.inject(GroupContext).choose({ id: GROUP, name: 'Alfa' });
    navigatingTo('/trash?tab=places&q=bar&limit=50&cursor=c1&groupId=x&dealerId=y');
    expect(serialized(run(trashLanding))).toBe(`/groups/${GROUP}/trash?tab=places&q=bar&limit=50`);
    sessionStorage.clear();
  });
});
