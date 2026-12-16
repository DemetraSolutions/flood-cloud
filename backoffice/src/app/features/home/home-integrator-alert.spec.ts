import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { fakeGrant } from '../../../testing/integrator-grants';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { HomeIntegratorAlert } from './home-integrator-alert';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL = `${API}/v1/groups/${GROUP}/integrator-grants`;
const isRead = (request: { url: string }) => request.url === URL;

async function render(profile: Partial<Profile> = {}) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  signIn({ role: 'SA', groupId: GROUP, permissions: ['integratorGrants:read'], ...profile });
  const fixture = TestBed.createComponent(HomeIntegratorAlert);
  fixture.detectChanges();
  await settle();
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  return { root, view };
}

describe('HomeIntegratorAlert', () => {
  afterEach(() => {
    sessionStorage.clear();
    backend().verify();
    vi.restoreAllMocks();
  });

  it('asks for the first change still to be seen and links to the section when there is one', async () => {
    const { root, view } = await render();
    const request = backend().expectOne(isRead);
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('pendingAcknowledgement')).toBe('true');
    expect(request.request.params.get('limit')).toBe('1');
    request.flush({ data: [fakeGrant()], page: { limit: 1, next: null } });
    await view();
    const alert = root.querySelector('section[role=status]')!;
    expect(alert.querySelector('h2')!.textContent).toBe('HOME.INTEGRATOR_ALERT.TITLE');
    expect(alert.textContent).toContain('HOME.INTEGRATOR_ALERT.MESSAGE');
    const link = alert.querySelector('a')!;
    expect(link.textContent).toBe('HOME.INTEGRATOR_ALERT.LINK');
    expect(link.getAttribute('href')).toBe(
      `/groups/${GROUP}/settings/integrator-grants?pendingAcknowledgement=true`,
    );
  });

  it('shows nothing when there is nothing to see', async () => {
    const { root, view } = await render();
    backend().expectOne(isRead).flush({ data: [], page: { limit: 1, next: null } });
    await view();
    expect(root.querySelector('section')).toBeNull();
  });

  it('shows nothing, and no error, when the check fails', async () => {
    const { root, view } = await render();
    backend()
      .expectOne(isRead)
      .flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    expect(root.querySelector('section')).toBeNull();
    expect(root.textContent?.trim()).toBe('');
  });

  it.each(['PSA', 'D', 'CA'] as const)('does not ask nor show anything to the role %s', async (role) => {
    const { root, view } = await render({ role, groupId: role === 'CA' ? GROUP : null });
    await view();
    backend().expectNone(isRead);
    expect(root.querySelector('section')).toBeNull();
  });

  it('does not ask nor show anything to an SA without the permission', async () => {
    const { root, view } = await render({ permissions: [] });
    await view();
    backend().expectNone(isRead);
    expect(root.querySelector('section')).toBeNull();
  });

  it('does not ask without a working group', async () => {
    const { root, view } = await render({ groupId: null });
    await view();
    backend().expectNone(isRead);
    expect(root.querySelector('section')).toBeNull();
  });
});
