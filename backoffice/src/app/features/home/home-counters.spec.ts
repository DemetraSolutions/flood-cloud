import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { fakeGroupCounters, fakePlatformCounters } from '../../../testing/home';
import { signIn } from '../../../testing/session';
import { GroupContext } from '../../core/groups/group-context';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { HomeCounters } from './home-counters';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PLATFORM_URL = `${API}/v1/home/counters`;
const GROUP_URL = `${API}/v1/groups/${GROUP}/counters`;

async function render(profile: Partial<Profile>, workingGroup?: { id: string; name: string }) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn(profile);
  if (workingGroup !== undefined) {
    TestBed.inject(GroupContext).choose(workingGroup);
  }
  const fixture = TestBed.createComponent(HomeCounters);
  fixture.detectChanges();
  await settle();
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const tiles = (card = 0) =>
    [...root.querySelectorAll('fc-widget-card')[card].querySelectorAll('li')].map((li) => ({
      text: [...li.querySelectorAll('span')].map((span) => span.textContent).join(' '),
      href: li.querySelector('a')?.getAttribute('href') ?? null,
    }));
  return { root, view, tiles };
}

const PSA: Partial<Profile> = {
  role: 'PSA',
  groupId: null,
  group: null,
  permissions: ['groups:read', 'companies:read', 'places:read', 'users:read', 'flite:read', 'dealers:read'],
};

describe('HomeCounters', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it('shows a platform administrator the counters of the platform, each one a link to its list', async () => {
    const { root, view, tiles } = await render(PSA);
    backend().expectNone(GROUP_URL);
    expect(root.textContent).toContain('COMMON.LOADING');
    backend().expectOne(PLATFORM_URL).flush({ data: fakePlatformCounters() });
    await view();
    expect(root.querySelector('h2')!.textContent).toBe('HOME.COUNTERS.PLATFORM');
    expect(tiles()).toEqual([
      { text: 'HOME.COUNTERS.GROUPS 12 HOME.COUNTERS.DEMO {"count":"2"}', href: '/groups/list' },
      { text: 'HOME.COUNTERS.COMPANIES 20', href: '/companies' },
      { text: 'HOME.COUNTERS.PLACES 30', href: '/places' },
      { text: 'HOME.COUNTERS.USERS 40', href: '/users' },
      { text: 'HOME.COUNTERS.FLITE 5', href: '/flite' },
      { text: 'HOME.COUNTERS.DEALERS 3', href: '/dealers' },
    ]);
  });

  it('shows a dealer his own title and no dealers counter, and a tile without a link when the list is not his', async () => {
    const { root, view, tiles } = await render({
      role: 'D',
      groupId: null,
      group: null,
      permissions: ['groups:read'],
    });
    backend()
      .expectOne(PLATFORM_URL)
      .flush({ data: fakePlatformCounters({ dealers: null, demoGroups: 0 }) });
    await view();
    expect(root.querySelector('h2')!.textContent).toBe('HOME.COUNTERS.PORTFOLIO');
    expect(tiles().map((tile) => tile.href)).toEqual(['/groups/list', null, null, null, null]);
  });

  it('shows the counters of the group under its name, besides the platform ones for a platform administrator', async () => {
    const { root, view, tiles } = await render(PSA, { id: GROUP, name: 'Gruppo Bar' });
    backend().expectOne(PLATFORM_URL).flush({ data: fakePlatformCounters() });
    backend()
      .expectOne(GROUP_URL)
      .flush({ data: fakeGroupCounters({ products: 100000, capped: ['products'], contacts: null }) });
    await view();
    const titles = [...root.querySelectorAll('h2')].map((h) => h.textContent);
    expect(titles).toEqual(['HOME.COUNTERS.PLATFORM', 'Gruppo Bar']);
    expect(tiles(1)).toEqual([
      { text: 'HOME.COUNTERS.COMPANIES 2', href: `/groups/${GROUP}/companies` },
      { text: 'HOME.COUNTERS.PLACES 3', href: `/groups/${GROUP}/places` },
      { text: 'HOME.COUNTERS.USERS 4', href: `/groups/${GROUP}/users` },
      {
        text: 'HOME.COUNTERS.PRODUCTS HOME.COUNTERS.OVER {"value":"100.000"}',
        href: null,
      },
    ]);
  });

  it('shows a user of a group only the counters of the group, and none of the platform', async () => {
    const { root, view } = await render({
      role: 'SA',
      groupId: GROUP,
      permissions: ['companies:read', 'contacts:read'],
    });
    backend().expectNone(PLATFORM_URL);
    backend()
      .expectOne(GROUP_URL)
      .flush({ data: fakeGroupCounters({ places: null, users: null, products: null }) });
    await view();
    expect(root.querySelectorAll('fc-widget-card')).toHaveLength(1);
    expect(root.querySelector('h2')!.textContent).toBe('Gruppo Esempio');
    expect(root.querySelectorAll('li')).toHaveLength(2);
  });

  it('falls back to a generic title while the name of the group is not known', async () => {
    const { root, view } = await render({
      role: 'SA',
      groupId: GROUP,
      group: null,
      permissions: ['companies:read'],
    });
    backend().expectOne(GROUP_URL).flush({ data: fakeGroupCounters() });
    await view();
    expect(root.querySelector('h2')!.textContent).toBe('HOME.COUNTERS.GROUP');
  });

  it('says so when a group has no counter to show', async () => {
    const { root, view } = await render({
      role: 'SA',
      groupId: GROUP,
      permissions: ['companies:read'],
    });
    backend()
      .expectOne(GROUP_URL)
      .flush({
        data: fakeGroupCounters({ companies: null, places: null, users: null, products: null, contacts: null }),
      });
    await view();
    expect(root.textContent).toContain('HOME.COUNTERS.EMPTY');
  });

  it('requests nothing for counters nobody would see', async () => {
    const { root, view } = await render({ role: 'SA', groupId: GROUP, permissions: ['profile:read'] });
    await view();
    backend().expectNone(PLATFORM_URL);
    backend().expectNone(GROUP_URL);
    expect(root.querySelector('fc-widget-card')).toBeNull();
  });

  it('requests nothing for a platform administrator who cannot read the groups, or has no group chosen', async () => {
    const { root } = await render({ ...PSA, permissions: ['companies:read'] });
    backend().expectNone(PLATFORM_URL);
    backend().expectNone(GROUP_URL);
    expect(root.querySelector('fc-widget-card')).toBeNull();
  });

  it('fails on its own, with a retry, and the other row keeps working', async () => {
    const { root, view, tiles } = await render(PSA, { id: GROUP, name: 'Gruppo Bar' });
    backend().expectOne(PLATFORM_URL).flush(errorBody('INTERNAL_ERROR'), {
      status: 500,
      statusText: 'INTERNAL_ERROR',
      headers: { 'X-Request-Id': 'req-9' },
    });
    backend().expectOne(GROUP_URL).flush({ data: fakeGroupCounters() });
    await view();
    const first = root.querySelectorAll('fc-widget-card')[0];
    expect(first.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
    expect(first.textContent).toContain('ERRORS.REQUEST_ID');
    expect(tiles(1)).toHaveLength(5);
    first.querySelector<HTMLButtonElement>('button')!.click();
    await view();
    backend().expectOne(PLATFORM_URL).flush({ data: fakePlatformCounters() });
    await view();
    expect(tiles(0)).toHaveLength(6);
  });

  it('retries a group row that failed', async () => {
    const { root, view, tiles } = await render(
      { role: 'PSA', groupId: null, group: null, permissions: ['companies:read'] },
      { id: GROUP, name: 'Gruppo Bar' },
    );
    backend().expectNone(PLATFORM_URL);
    backend().expectOne(GROUP_URL).flush(errorBody('INTERNAL_ERROR'), {
      status: 500,
      statusText: 'INTERNAL_ERROR',
    });
    await view();
    root.querySelector<HTMLButtonElement>('fc-widget-card button')!.click();
    await view();
    backend().expectOne(GROUP_URL).flush({ data: fakeGroupCounters() });
    await view();
    expect(tiles()).toHaveLength(5);
  });

  it('requests no group counters of a chosen group when no list of it can be read', async () => {
    const { root } = await render(
      { role: 'PSA', groupId: null, group: null, permissions: ['groups:read'] },
      { id: GROUP, name: 'Gruppo Bar' },
    );
    backend().expectOne(PLATFORM_URL).flush({ data: fakePlatformCounters() });
    backend().expectNone(GROUP_URL);
    expect(root.querySelectorAll('fc-widget-card')).toHaveLength(1);
  });

  it('shows the message of a failure that never reached the server', async () => {
    const { root, view } = await render(PSA);
    backend().expectOne(PLATFORM_URL).error(new ProgressEvent('error'));
    await view();
    expect(root.textContent).toContain('ERRORS.API.NETWORK_ERROR');
  });
});
