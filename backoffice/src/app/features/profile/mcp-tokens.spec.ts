import { TestRequest } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  API,
  backend,
  errorBody,
  failRequest,
  provideApiTesting,
  settle,
} from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { typeInto } from '../../../testing/forms';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { McpTokens } from './mcp-tokens';
import { McpToken } from './mcp-tokens.types';

const LIST_URL = `${API}/v1/me/mcp-tokens`;
const FUTURE = '2099-01-01T00:00:00.000Z';
const ACTIVE: McpToken = {
  id: 't1',
  name: 'Claude Desktop',
  prefix: 'fc_mcp_AbCd',
  createdAt: '2026-11-04T09:00:00.000Z',
  expiresAt: FUTURE,
  lastUsedAt: '2026-11-20T09:00:00.000Z',
  customerTrends: false,
};
const UNUSED: McpToken = {
  ...ACTIVE,
  id: 't2',
  name: 'Cursor',
  lastUsedAt: null,
  customerTrends: true,
};
const EXPIRED: McpToken = {
  ...ACTIVE,
  id: 't3',
  name: 'Old',
  expiresAt: '2026-11-05T09:00:00.000Z',
};
const REVOKED: McpToken = {
  ...ACTIVE,
  id: 't4',
  name: 'Gone',
  revokedAt: '2026-11-06T09:00:00.000Z',
};
const SECRET_PASSWORD = 'Current-Pass-99'; // gitleaks:allow (fake test value)
const SECRET = 'fc_mcp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE'; // gitleaks:allow (fake test value)

async function render(
  body: McpToken[] | 'pending' = [ACTIVE, UNUSED, EXPIRED, REVOKED],
  base = true,
) {
  emulateNativeDialog();
  sessionStorage.clear();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter([]),
      ...(base ? [] : [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }]),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  signIn({ role: 'SA' });
  const fixture = TestBed.createComponent(McpTokens);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await settle();
  // Without the API base URL the request fails before it is sent: there is nothing to answer.
  const list = (base ? backend().expectOne(LIST_URL) : null) as TestRequest;
  if (base && body !== 'pending') {
    list.flush({ data: body });
    await fixture.whenStable();
  }
  const root = fixture.nativeElement as HTMLElement;
  const cells = (row: number) =>
    [...root.querySelectorAll('tbody tr')[row].querySelectorAll('th, td')].map((c) =>
      c.textContent?.trim(),
    );
  const button = (text: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
  const dialogs = () => [...root.querySelectorAll('dialog')];
  // Requests the test has not answered yet keep the fixture unstable: only let the view react.
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
  };
  return { fixture, root, list, cells, button, dialogs, view };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('McpTokens', () => {
  it('lists the tokens with their state and never shows a secret', async () => {
    const { root, cells } = await render();
    expect([...root.querySelectorAll('thead th')].map((h) => h.textContent?.trim())).toEqual([
      'MCP_TOKENS.NAME',
      'MCP_TOKENS.PREFIX',
      'MCP_TOKENS.CREATED',
      'MCP_TOKENS.EXPIRES',
      'MCP_TOKENS.LAST_USED',
      'MCP_TOKENS.ACCESS',
      'MCP_TOKENS.STATE',
      'COMMON.ACTIONS',
    ]);
    expect(cells(0).slice(0, 2)).toEqual(['Claude Desktop', 'fc_mcp_AbCd…']);
    expect(cells(0)[4]).toMatch(/2026/);
    expect(cells(1)[4]).toBe('MCP_TOKENS.NEVER');
    expect(cells(0)[5]).toBe('MCP_TOKENS.ACCESS_STATS');
    expect(cells(1)[5]).toBe('MCP_TOKENS.ACCESS_TRENDS');
    expect(cells(0)[6]).toContain('MCP_TOKENS.STATE_ACTIVE');
    expect(cells(2)[6]).toContain('MCP_TOKENS.STATE_EXPIRED');
    expect(cells(3)[6]).toContain('MCP_TOKENS.STATE_REVOKED');
  });

  it('offers to revoke active tokens only', async () => {
    const { root } = await render();
    const labels = [...root.querySelectorAll('tbody button')].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(labels).toEqual([
      'MCP_TOKENS.REVOKE_LABEL {"name":"Claude Desktop"}',
      'MCP_TOKENS.REVOKE_LABEL {"name":"Cursor"}',
    ]);
  });

  it('shows loading and empty states', async () => {
    const pending = await render('pending');
    expect(pending.root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
    pending.list.flush({ data: [] });
    await pending.fixture.whenStable();
    expect(pending.root.querySelector('fc-empty-state')?.textContent).toContain('MCP_TOKENS.EMPTY');
  });

  it('shows the endpoint (API base plus /mcp) with a copy button and links to the guide', async () => {
    const { root } = await render();
    const help = root.querySelector('.help')!;
    expect(help.querySelector('.code-block code')?.textContent).toBe('https://api.test/mcp');
    expect(help.querySelector('fc-copy-button .visually-hidden')?.textContent).toBe(
      ' MCP_GUIDE.ENDPOINT.COPY',
    );
    expect(help.querySelector('pre')?.getAttribute('aria-labelledby')).toBe('mcp-help-endpoint');
    expect(help.querySelector('#mcp-help-endpoint')?.textContent).toBe('MCP_TOKENS.HELP.ENDPOINT');
    expect(help.textContent).toContain('MCP_TOKENS.HELP.RULES');
    expect(help.textContent).toContain('MCP_TOKENS.HELP.GUIDE_TEXT');
    const guide = help.querySelector('a[fc-button]')!;
    expect(guide.getAttribute('href')).toBe('/profile/mcp-guide');
    expect(guide.textContent).toBe('MCP_TOKENS.HELP.GUIDE_LINK');
    expect(root.querySelector('pre code')?.textContent).toBe('https://api.test/mcp');
  });

  it('shows no endpoint to copy while the API base is unknown', async () => {
    const { fixture, root } = await render([], false);
    await fixture.whenStable();
    expect(root.querySelector('.help .code-block')).toBeNull();
    expect(root.querySelector('.help')?.textContent).toContain('MCP_TOKENS.HELP.RULES');
    // The list could not even be requested: the page says so generically.
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  describe('load failure', () => {
    it('shows the error with the request id and retries', async () => {
      const { fixture, root, list } = await render('pending');
      list.flush(errorBody('INTERNAL_ERROR'), {
        status: 500,
        statusText: 'x',
        headers: { 'X-Request-Id': 'req-9' },
      });
      await fixture.whenStable();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('MCP_TOKENS.LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(state.textContent).toContain('ERRORS.REQUEST_ID {"requestId":"req-9"}');
      state.querySelector('button')!.click();
      await settle();
      backend()
        .expectOne(LIST_URL)
        .flush({ data: [ACTIVE] });
      await fixture.whenStable();
      expect(root.querySelector('fc-error-state')).toBeNull();
    });

    it('falls back to the generic message for an error that is not from the API', async () => {
      const { fixture, root, list } = await render('pending');
      list.error(new ProgressEvent('error'));
      await fixture.whenStable();
      expect(root.querySelector('fc-error-state')?.textContent).toContain(
        'ERRORS.API.NETWORK_ERROR',
      );
    });
  });

  describe('creation', () => {
    async function create() {
      const ctx = await render();
      ctx.button('MCP_TOKENS.CREATE_ACTION').click();
      await ctx.view();
      await typeInto(ctx.fixture, 'MCP_TOKENS.CREATE.NAME', 'Claude');
      await typeInto(ctx.fixture, 'MCP_TOKENS.CREATE.PASSWORD', SECRET_PASSWORD);
      ctx.root
        .querySelector('#mcp-token-form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await ctx.view();
      return ctx;
    }

    it('closes the creation dialog with Cancel, sending nothing', async () => {
      const { button, view, dialogs } = await render();
      button('MCP_TOKENS.CREATE_ACTION').click();
      await view();
      expect(dialogs()[0].hasAttribute('open')).toBe(true);
      dialogs()[0].querySelector<HTMLButtonElement>('footer button')!.click();
      await view();
      expect(dialogs()[0].hasAttribute('open')).toBe(false);
    });

    it('shows the secret once in its own dialog and refreshes the list', async () => {
      const { root, view, dialogs } = await create();
      backend()
        .expectOne(LIST_URL)
        .flush(
          {
            data: {
              id: 't9',
              name: 'Claude',
              prefix: 'fc_mcp_ZzZz',
              expiresAt: FUTURE,
              token: SECRET,
            },
          },
          { status: 201, statusText: 'Created' },
        );
      await view();
      backend()
        .expectOne(LIST_URL)
        .flush({ data: [ACTIVE] });
      await view();
      expect(dialogs()[0].hasAttribute('open')).toBe(false);
      expect(dialogs()[1].hasAttribute('open')).toBe(true);
      expect(root.querySelector('code:not(.help code)')).not.toBeNull();
      expect(dialogs()[1].textContent).toContain(SECRET);
      expect(root.querySelector('tbody')?.textContent).not.toContain(SECRET);
    });

    it('replaces the create button with an explanation when the policy has MCP off', async () => {
      const { root, view, button } = await create();
      failRequest(backend(), '/v1/me/mcp-tokens', 'FEATURE_DISABLED');
      await view();
      expect(root.querySelector('fc-empty-state')?.textContent).toContain(
        'MCP_TOKENS.DISABLED_TITLE',
      );
      expect(button('MCP_TOKENS.CREATE_ACTION')).toBeUndefined();
      expect(root.querySelector('table')).not.toBeNull();
    });
  });

  describe('revocation', () => {
    async function ask() {
      const ctx = await render();
      ctx.root.querySelector<HTMLButtonElement>('tbody button')!.click();
      await ctx.view();
      return ctx;
    }

    it('asks for confirmation naming the token, and Cancel sends nothing', async () => {
      const { dialogs, view } = await ask();
      const confirm = dialogs()[2];
      expect(confirm.hasAttribute('open')).toBe(true);
      expect(confirm.textContent).toContain('MCP_TOKENS.CONFIRM_MESSAGE {"name":"Claude Desktop"}');
      confirm.querySelector<HTMLButtonElement>('footer button')!.click();
      await view();
      expect(confirm.hasAttribute('open')).toBe(false);
      backend().expectNone({ method: 'DELETE' });
    });

    it('revokes after the confirmation, reports and refreshes', async () => {
      const { dialogs, view } = await ask();
      dialogs()[2].querySelectorAll<HTMLButtonElement>('footer button')[1].click();
      await view();
      backend()
        .expectOne(`${API}/v1/me/mcp-tokens/t1`)
        .flush(null, { status: 204, statusText: 'No Content' });
      await view();
      expect(TestBed.inject(ToastService).toasts()[0].message).toBe('MCP_TOKENS.REVOKED');
      backend()
        .expectOne(LIST_URL)
        .flush({ data: [UNUSED] });
      await view();
      expect(dialogs()[2].hasAttribute('open')).toBe(false);
    });

    it('reports a failed revocation and closes the question', async () => {
      const { dialogs, view } = await ask();
      dialogs()[2].querySelectorAll<HTMLButtonElement>('footer button')[1].click();
      await view();
      failRequest(backend(), '/v1/me/mcp-tokens/t1', 'NOT_FOUND');
      await view();
      expect(TestBed.inject(ToastService).toasts()[0].message).toBe('ERRORS.API.NOT_FOUND');
      expect(dialogs()[2].hasAttribute('open')).toBe(false);
    });
  });
});
