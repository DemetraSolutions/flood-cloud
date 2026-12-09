import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ConsentRequestHolder } from './consent-request-holder';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { BROWSER_LOCATION } from './browser-location';
import { OAuthConsent } from './oauth-consent';
import { ConsentRequest } from './oauth-consent.types';

const ID = 'fc_mrq_AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-aBcDe';
const URL = `${API}/v1/oauth/consent/${ID}`;
const PASSWORD = 'Current-Pass-99'; // gitleaks:allow (fake test value)
const NOW = new Date('2026-12-01T10:00:00.000Z');

function detail(overrides: Partial<ConsentRequest> = {}): ConsentRequest {
  return {
    clientName: '<b>Totally Claude</b>',
    redirect: { kind: 'web', host: 'claude.ai' },
    scope: 'mcp:stats',
    customerTrendsRequested: false,
    customerTrendsAvailable: false,
    grantDays: 30,
    startedAt: '2026-12-01T09:58:00.000Z',
    expiresAt: '2026-12-01T10:08:05.000Z',
    ...overrides,
  };
}

async function render(
  request: string | null = ID,
  body: ConsentRequest | 'pending' = detail(),
  address = '/oauth/consent',
) {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
  const assign = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter([]),
      { provide: BROWSER_LOCATION, useValue: { assign } },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  signIn({ role: 'SA' });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue(address);
  if (request !== null) {
    TestBed.inject(ConsentRequestHolder).hold(request);
  }
  const fixture = TestBed.createComponent(OAuthConsent);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await settle();
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
  };
  if (request === ID && body !== 'pending') {
    backend().expectOne(URL).flush({ data: body });
    await fixture.whenStable();
    fixture.detectChanges();
  }
  const button = (text: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
  const password = () => root.querySelector<HTMLInputElement>('input[type="password"]')!;
  const type = (value: string) => {
    password().value = value;
    password().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  return { fixture, root, view, assign, button, password, type, navigate };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('OAuthConsent', () => {
  it('shows the derived title, the declared name as plain text, the host, the countdown and the warning', async () => {
    const { root, password } = await render();
    const text = root.textContent!;
    expect(root.querySelector('h2')?.textContent).toContain(
      'OAUTH_CONSENT.APP_WEB {"host":"claude.ai"}',
    );
    expect(text).toContain('<b>Totally Claude</b>');
    expect(root.querySelector('.unverified b')).toBeNull();
    expect(root.querySelector('code')?.textContent).toBe('claude.ai');
    expect(text).toContain('8:05');
    expect(text).toContain('OAUTH_CONSENT.DURATION_VALUE {"days":30}');
    expect(text).toContain('OAUTH_CONSENT.SCOPE');
    expect(text).toContain('OAUTH_CONSENT.WARNING');
    expect(password().getAttribute('autocomplete')).toBe('current-password');
    expect(password().required).toBe(true);
  });

  it('titles a loopback redirect as a program on this computer', async () => {
    const { root } = await render(ID, detail({ redirect: { kind: 'local', host: '127.0.0.1' } }));
    expect(root.querySelector('h2')?.textContent).toContain('OAUTH_CONSENT.APP_LOCAL');
  });

  it('counts down and, once expired, disables both buttons', async () => {
    const { root, fixture, button, password } = await render();
    vi.advanceTimersByTime(60_000);
    fixture.detectChanges();
    expect(root.textContent).toContain('7:05');
    vi.advanceTimersByTime(8 * 60_000);
    fixture.detectChanges();
    expect(root.textContent).toContain('OAUTH_CONSENT.EXPIRED');
    expect(button('OAUTH_CONSENT.APPROVE').disabled).toBe(true);
    expect(button('OAUTH_CONSENT.DENY').disabled).toBe(true);
    expect(password().disabled).toBe(true);
  });

  it('shows loading while the request is read', async () => {
    const { root, fixture } = await render(ID, 'pending');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('COMMON.LOADING');
    const state = fixture.componentInstance as unknown as {
      remainingMs(): number;
      appTitle(): string;
      startedText(): string;
    };
    expect([state.remainingMs(), state.appTitle(), state.startedText()]).toEqual([0, '', '']);
    backend().expectOne(URL).flush({ data: detail() });
    await fixture.whenStable();
  });

  it('a malformed link shows the not-found message without calling the server', async () => {
    const { root } = await render('short-id');
    expect(root.textContent).toContain('OAUTH_CONSENT.ERRORS.NOT_FOUND');
  });

  it('a missing link parameter shows the not-found message too', async () => {
    const { root } = await render(null);
    expect(root.textContent).toContain('OAUTH_CONSENT.ERRORS.NOT_FOUND_TITLE');
  });

  it.each([
    ['FEATURE_DISABLED', 403],
    ['FORBIDDEN', 403],
    ['PASSWORD_CHANGE_REQUIRED', 403],
    ['NOT_FOUND', 404],
  ])('load refusal %s has its own message', async (code, status) => {
    const { root, fixture } = await render(ID, 'pending');
    backend().expectOne(URL).flush(errorBody(code), { status, statusText: code });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.textContent).toContain(`OAUTH_CONSENT.ERRORS.${code}_TITLE`);
    expect(root.textContent).toContain(`OAUTH_CONSENT.ERRORS.${code} `.trim());
    expect(root.querySelector('form')).toBeNull();
  });

  it('other load failures show the generic code message', async () => {
    const { root, fixture } = await render(ID, 'pending');
    backend().expectOne(URL).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.textContent).toContain('OAUTH_CONSENT.ERRORS.LOAD_TITLE');
    expect(root.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
  });

  it('a failure that is not an API error shows the generic message', async () => {
    const { root, fixture } = await render(ID, 'pending');
    backend().expectOne(URL).error(new ProgressEvent('error'));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(root.textContent).toContain('OAUTH_CONSENT.ERRORS.LOAD_TITLE');
  });

  describe('customer trends', () => {
    const TRENDS = 'OAUTH_CONSENT.TRENDS';

    it('shows nothing when the app did not ask for them', async () => {
      const { root } = await render(ID, detail({ customerTrendsAvailable: true }));
      expect(root.querySelector('input[type="checkbox"]')).toBeNull();
      expect(root.querySelector('.note')).toBeNull();
    });

    it('explains that only the statistics are granted when the user cannot read customers', async () => {
      const { root } = await render(ID, detail({ customerTrendsRequested: true }));
      expect(root.querySelector('input[type="checkbox"]')).toBeNull();
      expect(root.querySelector('.note')?.textContent).toContain(
        'OAUTH_CONSENT.TRENDS_UNAVAILABLE',
      );
    });

    it('offers an unticked box and sends it only when the user ticks it', async () => {
      const { root, button, view, type } = await render(
        ID,
        detail({ customerTrendsRequested: true, customerTrendsAvailable: true }),
      );
      const box = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      expect(box.checked).toBe(false);
      expect(root.textContent).toContain(TRENDS);
      box.click();
      await view();
      type(PASSWORD);
      button('OAUTH_CONSENT.APPROVE').click();
      await view();
      const post = backend().expectOne(URL);
      expect(post.request.body).toEqual({
        decision: 'approve',
        password: PASSWORD,
        customerTrends: true,
      });
      post.flush({ data: { redirectUrl: 'https://claude.ai/api/mcp/auth_callback?code=c' } });
      await view();
    });
  });

  describe('approving', () => {
    it('needs a password and sends nothing without it', async () => {
      const { root, button, view } = await render();
      button('OAUTH_CONSENT.APPROVE').click();
      await view();
      expect(root.textContent).toContain('OAUTH_CONSENT.PASSWORD_REQUIRED');
      backend().expectNone({ method: 'POST' });
    });

    it('sends the password, clears it, and follows the returned URL', async () => {
      const { button, view, assign, password, type } = await render();
      type(PASSWORD);
      button('OAUTH_CONSENT.APPROVE').click();
      await view();
      expect(password().value).toBe('');
      const post = backend().expectOne(URL);
      expect(post.request.method).toBe('POST');
      expect(post.request.body).toEqual({
        decision: 'approve',
        password: PASSWORD,
        customerTrends: false,
      });
      post.flush({
        data: { redirectUrl: 'https://claude.ai/api/mcp/auth_callback?code=c&state=s' },
      });
      await view();
      expect(assign).toHaveBeenCalledExactlyOnceWith(
        'https://claude.ai/api/mcp/auth_callback?code=c&state=s',
      );
      expect(button('OAUTH_CONSENT.APPROVE').disabled).toBe(true);
      expect(button('OAUTH_CONSENT.DENY').disabled).toBe(true);
    });

    it('follows a loopback http URL for a local program, only on its host', async () => {
      const { button, view, assign, type } = await render(
        ID,
        detail({ redirect: { kind: 'local', host: '127.0.0.1' } }),
      );
      type(PASSWORD);
      button('OAUTH_CONSENT.APPROVE').click();
      await view();
      backend()
        .expectOne(URL)
        .flush({ data: { redirectUrl: 'http://127.0.0.1:5000/callback?code=c' } });
      await view();
      expect(assign).toHaveBeenCalledOnce();
    });

    it('never navigates to an unsafe URL', async () => {
      const { root, button, view, assign, type } = await render();
      type(PASSWORD);
      button('OAUTH_CONSENT.APPROVE').click();
      await view();
      backend()
        .expectOne(URL)
        .flush({ data: { redirectUrl: 'javascript:alert(1)' } });
      await view();
      expect(assign).not.toHaveBeenCalled();
      expect(root.textContent).toContain('OAUTH_CONSENT.ERRORS.UNSAFE_REDIRECT');
      expect(button('OAUTH_CONSENT.APPROVE').disabled).toBe(false);
    });

    async function refuse(
      code: string,
      status: number,
      headers?: Record<string, string>,
      details?: { field: string; issue: string }[],
    ) {
      const ctx = await render();
      ctx.type(PASSWORD);
      ctx.button('OAUTH_CONSENT.APPROVE').click();
      await ctx.view();
      backend()
        .expectOne(URL)
        .flush(errorBody(code, details), { status, statusText: code, headers });
      await ctx.view();
      return ctx;
    }

    it('a refused password (or role) is reported on the password and can be retried', async () => {
      const { root, button } = await refuse('FORBIDDEN', 403);
      expect(root.textContent).toContain('OAUTH_CONSENT.ERRORS.PASSWORD_REFUSED');
      expect(button('OAUTH_CONSENT.APPROVE').disabled).toBe(false);
    });

    it('a 422 on the customer trends explains it and keeps the approval possible', async () => {
      const { root, button } = await refuse('VALIDATION_ERROR', 422, undefined, [
        { field: 'customerTrends', issue: 'notAllowed' },
      ]);
      expect(root.textContent).toContain('OAUTH_CONSENT.ERRORS.TRENDS_NOT_ALLOWED');
      expect(root.textContent).not.toContain('OAUTH_CONSENT.PASSWORD_REQUIRED');
      expect(button('OAUTH_CONSENT.APPROVE').disabled).toBe(false);
    });

    it('a 422 asks for the password', async () => {
      const { root } = await refuse('VALIDATION_ERROR', 422);
      expect(root.textContent).toContain('OAUTH_CONSENT.PASSWORD_REQUIRED');
    });

    it('the limit of ten apps is explained', async () => {
      const { root } = await refuse('CONFLICT', 409);
      expect(root.textContent).toContain('OAUTH_CONSENT.ERRORS.TOO_MANY_APPS');
    });

    it('the rate limit is reported with the wait', async () => {
      const { root } = await refuse('RATE_LIMITED', 429, { 'Retry-After': '30' });
      expect(root.textContent).toContain('ERRORS.API.RATE_LIMITED_WAIT');
    });

    it('a request that vanished replaces the page', async () => {
      const gone = await refuse('NOT_FOUND', 404);
      expect(gone.root.textContent).toContain('OAUTH_CONSENT.ERRORS.NOT_FOUND_TITLE');
      expect(gone.root.querySelector('form')).toBeNull();
    });

    it('a policy turned off replaces the page', async () => {
      const off = await refuse('FEATURE_DISABLED', 403);
      expect(off.root.textContent).toContain('OAUTH_CONSENT.ERRORS.FEATURE_DISABLED_TITLE');
    });

    it('an unexpected failure is logged and reported generically', async () => {
      const { root, button, view, type } = await render();
      type(PASSWORD);
      button('OAUTH_CONSENT.APPROVE').click();
      await view();
      backend().expectOne(URL).error(new ProgressEvent('error'));
      await view();
      expect(root.querySelector('fc-form-error')).not.toBeNull();
    });
  });

  describe('denying', () => {
    it('needs no password and follows the returned URL', async () => {
      const { button, view, assign, password, type } = await render();
      type('typed-but-not-sent');
      button('OAUTH_CONSENT.DENY').click();
      await view();
      expect(password().value).toBe('');
      const post = backend().expectOne(URL);
      expect(post.request.body).toEqual({ decision: 'deny' });
      post.flush({ data: { redirectUrl: 'https://claude.ai/cb?error=access_denied&state=s' } });
      await view();
      expect(assign).toHaveBeenCalledOnce();
    });
  });

  it('removes the fragment with the id from the address bar and the history entry', async () => {
    const { navigate } = await render(ID, detail(), `/oauth/consent#request=${ID}`);
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/oauth/consent', { replaceUrl: true });
  });

  it('does not navigate when the address has no fragment', async () => {
    const { navigate } = await render();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('forgets the password and stops the clock when destroyed', async () => {
    const { fixture, type } = await render();
    type(PASSWORD);
    fixture.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
