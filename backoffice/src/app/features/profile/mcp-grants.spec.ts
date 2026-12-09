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
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { McpGrants } from './mcp-grants';
import { McpGrant } from './mcp-grants.types';

const LIST_URL = `${API}/v1/me/mcp-oauth-grants`;
const WEB: McpGrant = {
  id: 'g1',
  clientName: 'Totally Claude',
  redirect: { kind: 'web', host: 'claude.ai' },
  createdAt: '2026-11-04T09:00:00.000Z',
  lastUsedAt: '2026-11-20T09:00:00.000Z',
  expiresAt: '2026-12-04T09:00:00.000Z',
  customerTrends: false,
};
const LOCAL: McpGrant = {
  ...WEB,
  id: 'g2',
  clientName: 'Claude Code',
  redirect: { kind: 'local', host: '127.0.0.1' },
  lastUsedAt: null,
  customerTrends: true,
};

async function render(body: McpGrant[] | 'pending' = [WEB, LOCAL]) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  signIn({ role: 'CA' });
  const fixture = TestBed.createComponent(McpGrants);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await settle();
  const list = backend().expectOne(LIST_URL);
  if (body !== 'pending') {
    list.flush({ data: body });
    await fixture.whenStable();
  }
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
  };
  return { fixture, root, list, view };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('McpGrants', () => {
  it('lists the apps with a title derived from the redirect and the declared name apart', async () => {
    const { root } = await render();
    const rows = [...root.querySelectorAll('tbody tr')].map((r) => r.textContent);
    expect(rows[0]).toContain('OAUTH_CONSENT.APP_WEB {"host":"claude.ai"}');
    expect(rows[0]).toContain('MCP_GRANTS.DECLARED Totally Claude');
    expect(rows[0]).toContain('claude.ai');
    expect(rows[0]).toMatch(/2026/);
    expect(rows[0]).toContain('MCP_GRANTS.ACCESS_STATS');
    expect(rows[1]).toContain('OAUTH_CONSENT.APP_LOCAL');
    expect(rows[1]).toContain('MCP_GRANTS.NEVER');
    expect(rows[1]).toContain('MCP_GRANTS.ACCESS_TRENDS');
    expect(root.querySelector('tbody button')?.getAttribute('aria-label')).toBe(
      'MCP_GRANTS.REVOKE_LABEL {"name":"OAUTH_CONSENT.APP_WEB {\\"host\\":\\"claude.ai\\"}"}',
    );
  });

  it('shows loading and empty states', async () => {
    const pending = await render('pending');
    expect(pending.root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
    pending.list.flush({ data: [] });
    await pending.fixture.whenStable();
    expect(pending.root.querySelector('fc-empty-state')?.textContent).toContain('MCP_GRANTS.EMPTY');
  });

  it('shows a load failure with the request id and retries', async () => {
    const { root, list, view } = await render('pending');
    list.flush(errorBody('INTERNAL_ERROR'), {
      status: 500,
      statusText: 'x',
      headers: { 'X-Request-Id': 'req-1' },
    });
    await view();
    expect(root.textContent).toContain('MCP_GRANTS.LOAD_ERROR');
    expect(root.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
    expect(root.textContent).toContain('req-1');
    root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
    await view();
    backend().expectOne(LIST_URL).flush({ data: [] });
  });

  it('shows a load failure without a request id', async () => {
    const { root, list, view } = await render('pending');
    list.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    expect(root.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
  });

  describe('revoking', () => {
    async function ask() {
      const ctx = await render();
      ctx.root.querySelector<HTMLButtonElement>('tbody button')!.click();
      await ctx.view();
      return ctx;
    }

    it('asks for confirmation naming the app, and Cancel sends nothing', async () => {
      const { root, view } = await ask();
      const confirm = root.querySelector('dialog')!;
      expect(confirm.hasAttribute('open')).toBe(true);
      expect(confirm.textContent).toContain('MCP_GRANTS.CONFIRM_MESSAGE');
      confirm.querySelector<HTMLButtonElement>('footer button')!.click();
      await view();
      expect(confirm.hasAttribute('open')).toBe(false);
      backend().expectNone({ method: 'DELETE' });
    });

    it('revokes after the confirmation, reports and refreshes', async () => {
      const { root, view } = await ask();
      root.querySelectorAll<HTMLButtonElement>('dialog footer button')[1].click();
      await view();
      backend()
        .expectOne(`${API}/v1/me/mcp-oauth-grants/g1`)
        .flush(null, { status: 204, statusText: 'No Content' });
      await view();
      expect(TestBed.inject(ToastService).toasts()[0].message).toBe('MCP_GRANTS.REVOKED');
      backend()
        .expectOne(LIST_URL)
        .flush({ data: [LOCAL] });
      await view();
    });

    it('reports a failed revocation and closes the question', async () => {
      const { root, view } = await ask();
      root.querySelectorAll<HTMLButtonElement>('dialog footer button')[1].click();
      await view();
      failRequest(backend(), '/v1/me/mcp-oauth-grants/g1', 'NOT_FOUND');
      await view();
      expect(TestBed.inject(ToastService).toasts()[0].message).toBe('ERRORS.API.NOT_FOUND');
      expect(root.querySelector('dialog')!.hasAttribute('open')).toBe(false);
    });
  });
});
