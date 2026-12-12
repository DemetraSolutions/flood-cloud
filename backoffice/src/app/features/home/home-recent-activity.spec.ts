import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { fakeEntry } from '../../../testing/activity';
import { signIn } from '../../../testing/session';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { HomeRecentActivity } from './home-recent-activity';

const isUrl = (request: { url: string }) => request.url === `${API}/v1/activity-log`;

async function render(profile: Partial<Profile> = {}) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ permissions: ['activityLog:read'], ...profile });
  const fixture = TestBed.createComponent(HomeRecentActivity);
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

describe('HomeRecentActivity', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
  });

  it('shows the latest ten entries with what, who, when and the outcome, and a link to the whole log', async () => {
    const { root, view } = await render();
    const request = backend().expectOne(isUrl);
    expect(request.request.params.get('limit')).toBe('10');
    request.flush({
      data: [
        fakeEntry(),
        fakeEntry({
          id: '2',
          action: 'auth.loginFailed',
          outcome: 'failure',
          actor: { kind: 'user', id: null, role: 'PSA', username: null },
        }),
        fakeEntry({ id: '3', action: 'odd.thing', outcome: 'denied', actor: { kind: 'system', id: null, role: null, username: null } }),
      ],
      page: { limit: 10, next: null },
    });
    await view();
    expect(root.querySelector('h2')!.textContent).toBe('HOME.RECENT.TITLE');
    const items = [...root.querySelectorAll('li')];
    expect(items).toHaveLength(3);
    expect(items[0].querySelector('.action')!.textContent).toBe('ACTIVITY.ACTION.USER_UPDATED');
    expect(items[0].querySelector('.meta span')!.textContent).toBe('mario');
    // The time is in the time zone of the browser: the expected text is built in the one of the test run.
    expect(items[0].querySelector('time')!.textContent).toBe(
      formatDate(fakeEntry().at, 'it', { dateStyle: 'short', timeStyle: 'medium' }),
    );
    expect(items[0].querySelector('fc-status-badge')!.textContent!.trim()).toBe('ACTIVITY.OUTCOME.SUCCESS');
    expect(items[0].querySelector('fc-status-badge')!.getAttribute('data-tone')).toBe('success');
    // A hidden actor is only a role, an unknown action is shown as it is.
    expect(items[1].querySelector('.meta span')!.textContent).toBe('ROLE.PSA');
    expect(items[1].querySelector('fc-status-badge')!.getAttribute('data-tone')).toBe('danger');
    expect(items[2].querySelector('.action')!.textContent).toBe('odd.thing');
    expect(items[2].querySelector('.meta span')!.textContent).toBe('ACTIVITY.ACTOR.SYSTEM');
    expect(root.querySelector('a[href="/activity-log"]')!.textContent).toBe('HOME.RECENT.ALL');
  });

  it('is empty when there is no activity', async () => {
    const { root, view } = await render();
    backend().expectOne(isUrl).flush({ data: [], page: { limit: 10, next: null } });
    await view();
    expect(root.textContent).toContain('ACTIVITY.EMPTY');
    expect(root.querySelector('li')).toBeNull();
  });

  it('fails with a retry that reads it again', async () => {
    const { root, view } = await render();
    expect(root.textContent).toContain('COMMON.LOADING');
    backend().expectOne(isUrl).flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'FORBIDDEN' });
    await view();
    expect(root.textContent).toContain('ERRORS.API.FORBIDDEN');
    root.querySelector<HTMLButtonElement>('fc-widget-card button')!.click();
    await view();
    backend().expectOne(isUrl).flush({ data: [fakeEntry()], page: { limit: 10, next: null } });
    await view();
    expect(root.querySelectorAll('li')).toHaveLength(1);
  });

  it('is not shown, and requests nothing, without the permission to read the log', async () => {
    const { root } = await render({ permissions: ['profile:read'] });
    backend().expectNone(isUrl);
    expect(root.querySelector('fc-widget-card')).toBeNull();
  });
});
