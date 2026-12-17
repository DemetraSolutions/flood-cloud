import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { emulateNativeDialog } from '../../../testing/dialog';
import { ActionOutcome } from '../../shared/ui/action-bar/action-outcome';
import { SecurityPolicyPage } from './security-policy-page';
import { POLICY } from '../../../testing/security-policy';
import { SecurityPolicy } from './security-policy.types';

const URL_ = `${API}/v1/settings/security-policy`;

async function render(withApi = true) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(withApi ? [] : [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }]),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'PSA', permissions: ['securityPolicy:manage'] });
  const fixture = TestBed.createComponent(SecurityPolicyPage);
  const root = fixture.nativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const load = async (policy: SecurityPolicy = POLICY, etag = '"v1"') => {
    await view();
    backend()
      .expectOne(URL_)
      .flush({ data: policy }, { headers: { ETag: etag } });
    await view();
  };
  const radio = (name: string, value: string) =>
    root.querySelector<HTMLInputElement>(`input[name="${name}"][value="${value}"]`)!;
  const choose = async (name: string, value: string) => {
    radio(name, value).click();
    await view();
  };
  const button = (text: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
  const save = async () => {
    root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await view();
  };
  const dialog = () => root.querySelector<HTMLDialogElement>('dialog[open]');
  return { fixture, root, view, load, radio, choose, button, save, dialog };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('SecurityPolicyPage: tabs', () => {
  const tabs = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[role=tab]')];
  const selected = (root: HTMLElement) =>
    tabs(root).find((t) => t.getAttribute('aria-selected') === 'true')?.id;
  const panel = (root: HTMLElement, id: string) =>
    root.querySelector<HTMLElement>(`#policy-panel-${id}`)!;

  it('has a tab per setting with its panel, the notices staying above them', async () => {
    const { root, load } = await render();
    await load({ ...POLICY, sources: { ...POLICY.sources, nonBrowserRequests: 'forced' } });
    expect(tabs(root).map((t) => t.textContent?.trim())).toEqual([
      'SECURITY_POLICY.SECTION.NON_BROWSER',
      'SECURITY_POLICY.SECTION.LIMITS',
      'SECURITY_POLICY.SECTION.MCP',
      'SECURITY_POLICY.SECTION.PARTNER',
    ]);
    expect(selected(root)).toBe('policy-tab-non-browser');
    for (const id of ['non-browser', 'limits', 'mcp', 'partner']) {
      expect(panel(root, id).getAttribute('role')).toBe('tabpanel');
      expect(panel(root, id).getAttribute('aria-labelledby')).toBe(`policy-tab-${id}`);
      expect(panel(root, id).hidden).toBe(id !== 'non-browser');
      expect(panel(root, id).closest('form')).not.toBeNull();
    }
    const notice = root.querySelector('.notice')!;
    expect(
      notice.compareDocumentPosition(tabs(root)[0]) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('shows the panel of the clicked tab and keeps the choices of the other ones', async () => {
    const { root, load, view, choose } = await render();
    await load();
    await choose('nonBrowserRequests', 'block');
    tabs(root)[2].click();
    await view();
    expect(selected(root)).toBe('policy-tab-mcp');
    expect(panel(root, 'mcp').hidden).toBe(false);
    expect(panel(root, 'non-browser').hidden).toBe(true);
    tabs(root)[0].click();
    await view();
    expect(
      root.querySelector<HTMLInputElement>('input[name=nonBrowserRequests][value=block]')!.checked,
    ).toBe(true);
  });
});

describe('SecurityPolicyPage: reading', () => {
  it('shows two legends, the choices, the sources and the thresholds read only', async () => {
    const { root, view, load, radio } = await render();
    await view();
    expect(root.textContent).toContain('COMMON.LOADING');
    await load({
      ...POLICY,
      sustainedLimits: 'enforce',
      sources: {
        nonBrowserRequests: 'default',
        sustainedLimits: 'database',
        mcpTokens: 'database',
        partnerApi: 'default',
      },
    });
    const legends = [...root.querySelectorAll('fieldset > legend')].map((l) => l.textContent);
    expect(legends).toEqual([
      'SECURITY_POLICY.NON_BROWSER.TITLE',
      'SECURITY_POLICY.LIMITS.TITLE',
      'SECURITY_POLICY.MCP.TITLE',
      'SECURITY_POLICY.PARTNER.TITLE',
    ]);
    expect(radio('partnerApi', 'enabled').checked).toBe(true);
    expect(radio('mcpTokens', 'disabled').checked).toBe(true);
    expect(root.querySelector('#policy-panel-mcp fieldset')?.getAttribute('aria-describedby')).toBe(
      'mcp-help',
    );
    expect(radio('nonBrowserRequests', 'report').checked).toBe(true);
    expect(radio('sustainedLimits', 'enforce').checked).toBe(true);
    const sources = [...root.querySelectorAll('.source')].map((p) => p.textContent?.trim());
    expect(sources).toEqual([
      'SECURITY_POLICY.SOURCE.DEFAULT',
      'SECURITY_POLICY.SOURCE.DATABASE',
      'SECURITY_POLICY.SOURCE.DATABASE',
      'SECURITY_POLICY.SOURCE.DEFAULT',
    ]);
    expect([...root.querySelectorAll('.thresholds dd')].map((d) => d.textContent)).toEqual([
      expect.stringMatching(/300/),
      expect.stringMatching(/2\D?000/),
      expect.stringMatching(/10\D?000/),
    ]);
    expect(root.querySelector('fieldset')?.getAttribute('aria-describedby')).toBe(
      'non-browser-help',
    );
    expect(root.querySelector('#non-browser-help')).not.toBeNull();
    expect(root.querySelectorAll('.thresholds input').length).toBe(0);
  });

  it('shows the failure of the read, and reads again on retry', async () => {
    const { root, view, button, load } = await render();
    await view();
    backend().expectOne(URL_).flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.API.FORBIDDEN');
    button('COMMON.RETRY').click();
    await load();
    expect(root.querySelector('form')).not.toBeNull();
  });

  it('reports an unexpected failure to read generically', async () => {
    const { root, view } = await render(false);
    await view();
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });
});

describe('SecurityPolicyPage: forced by the server', () => {
  it('warns at the top and says so under the choice, whichever field is forced', async () => {
    const { root, load } = await render();
    await load({
      ...POLICY,
      sources: {
        nonBrowserRequests: 'default',
        sustainedLimits: 'forced',
        mcpTokens: 'default',
        partnerApi: 'default',
      },
    });
    expect(root.querySelector('.forced')?.textContent).toContain('SECURITY_POLICY.FORCED_NOTICE');
    expect(root.querySelectorAll('.source')[1].textContent).toContain('SOURCE.FORCED');
    expect(root.querySelector<HTMLButtonElement>('button[type=submit]')).not.toBeNull();
  });

  it('warns for the other field too, and not when nothing is forced', async () => {
    const forced = await render();
    await forced.load({
      ...POLICY,
      sources: {
        nonBrowserRequests: 'forced',
        sustainedLimits: 'database',
        mcpTokens: 'default',
        partnerApi: 'default',
      },
    });
    expect(forced.root.querySelector('.forced')).not.toBeNull();
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const plain = await render();
    await plain.load();
    expect(plain.root.querySelector('.forced')).toBeNull();
  });
});

describe('SecurityPolicyPage: saving', () => {
  it('clears the outcome of the last save when the form is edited again', async () => {
    const { root, load } = await render();
    await load();
    const outcome = TestBed.inject(ActionOutcome);
    for (const type of ['input', 'change']) {
      outcome.success('x');
      root.querySelector('form')!.dispatchEvent(new Event(type, { bubbles: true }));
      expect(outcome.message()).toBeNull();
    }
  });

  it('keeps Save disabled until something changes, and does nothing on submit', async () => {
    const { root, load, save, choose } = await render();
    await load();
    const submit = root.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(submit.disabled).toBe(true);
    await save();
    backend().expectNone({ method: 'PUT', url: URL_ });
    await choose('sustainedLimits', 'enforce');
    expect(submit.disabled).toBe(false);
    await choose('sustainedLimits', 'report');
    expect(submit.disabled).toBe(true);
  });

  it('asks for confirmation to turn on a block, naming it, with Cancel sending nothing', async () => {
    const { load, save, choose, dialog, view } = await render();
    await load();
    await choose('nonBrowserRequests', 'block');
    await save();
    const open = dialog()!;
    expect(open.getAttribute('role')).toBe('alertdialog');
    expect(open.textContent).toContain('SECURITY_POLICY.CONFIRM.NON_BROWSER');
    expect(open.textContent).not.toContain('SECURITY_POLICY.CONFIRM.LIMITS');
    expect(open.textContent).toContain('SECURITY_POLICY.CONFIRM.LOGGED');
    (open.querySelector('footer button') as HTMLButtonElement).click();
    await view();
    expect(dialog()).toBeNull();
    backend().expectNone({ method: 'PUT', url: URL_ });
  });

  it('sends only what changed after the confirmation, and keeps the new version and sources', async () => {
    const { load, save, choose, dialog, view, root, radio } = await render();
    await load();
    await choose('nonBrowserRequests', 'block');
    await choose('sustainedLimits', 'enforce');
    await save();
    expect(dialog()?.textContent).toContain('SECURITY_POLICY.CONFIRM.LIMITS');
    (dialog()!.querySelectorAll('footer button')[1] as HTMLButtonElement).click();
    await view();
    const put = backend().expectOne({ method: 'PUT', url: URL_ });
    expect(put.request.headers.get('If-Match')).toBe('"v1"');
    expect(put.request.body).toEqual({ nonBrowserRequests: 'block', sustainedLimits: 'enforce' });
    put.flush(
      {
        data: {
          ...POLICY,
          nonBrowserRequests: 'block',
          sustainedLimits: 'enforce',
          sources: {
            nonBrowserRequests: 'database',
            sustainedLimits: 'database',
            mcpTokens: 'default',
            partnerApi: 'default',
          },
        },
      },
      { headers: { ETag: '"v2"' } },
    );
    await view();
    expect(dialog()).toBeNull();
    expect(radio('nonBrowserRequests', 'block').checked).toBe(true);
    expect(root.querySelectorAll('.source')[0].textContent).toContain('SOURCE.DATABASE');
    expect(root.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(true);
    expect(TestBed.inject(ActionOutcome).message()).toBe('SECURITY_POLICY.SAVED');
    expect(root.querySelector('fc-action-bar [role=status]')?.textContent).toContain('SECURITY_POLICY.SAVED');
    expect(root.querySelector('fc-action-bar button[type=submit]')).not.toBeNull();
  });

  it('goes back to report only without asking', async () => {
    const { load, save, choose, view, dialog } = await render();
    await load({ ...POLICY, nonBrowserRequests: 'block' });
    await choose('nonBrowserRequests', 'report');
    await save();
    expect(dialog()).toBeNull();
    const put = backend().expectOne({ method: 'PUT', url: URL_ });
    expect(put.request.body).toEqual({ nonBrowserRequests: 'report' });
    put.flush({ data: POLICY }, { headers: { ETag: '"v2"' } });
    await view();
  });

  it('turns MCP tokens on and off without asking, sending only that field', async () => {
    const { load, save, choose, view, dialog, radio, root } = await render();
    await load();
    await choose('mcpTokens', 'enabled');
    await save();
    expect(dialog()).toBeNull();
    const put = backend().expectOne({ method: 'PUT', url: URL_ });
    expect(put.request.body).toEqual({ mcpTokens: 'enabled' });
    put.flush(
      {
        data: {
          ...POLICY,
          mcpTokens: 'enabled',
          sources: { ...POLICY.sources, mcpTokens: 'database' },
        },
      },
      { headers: { ETag: '"v2"' } },
    );
    await view();
    expect(radio('mcpTokens', 'enabled').checked).toBe(true);
    expect(root.querySelectorAll('.source')[2].textContent).toContain('SOURCE.DATABASE');
    await choose('mcpTokens', 'disabled');
    expect(root.querySelector<HTMLButtonElement>('button[type=submit]')!.disabled).toBe(false);
  });

  it('asks for confirmation before switching the integrators API off, and not to switch it on', async () => {
    const { load, save, choose, view, dialog, radio, root } = await render();
    await load();
    await choose('partnerApi', 'disabled');
    await save();
    expect(dialog()?.textContent).toContain('SECURITY_POLICY.CONFIRM.PARTNER');
    expect(dialog()?.textContent).not.toContain('SECURITY_POLICY.CONFIRM.LIMITS');
    (dialog()!.querySelectorAll('footer button')[1] as HTMLButtonElement).click();
    await view();
    const put = backend().expectOne({ method: 'PUT', url: URL_ });
    expect(put.request.body).toEqual({ partnerApi: 'disabled' });
    put.flush(
      {
        data: {
          ...POLICY,
          partnerApi: 'disabled',
          sources: { ...POLICY.sources, partnerApi: 'database' },
        },
      },
      { headers: { ETag: '"v2"' } },
    );
    await view();
    expect(radio('partnerApi', 'disabled').checked).toBe(true);
    expect(root.querySelectorAll('.source')[3].textContent).toContain('SOURCE.DATABASE');
    await choose('partnerApi', 'enabled');
    await save();
    expect(dialog()).toBeNull();
    const back = backend().expectOne({ method: 'PUT', url: URL_ });
    expect(back.request.body).toEqual({ partnerApi: 'enabled' });
    back.flush({ data: POLICY }, { headers: { ETag: '"v3"' } });
    await view();
  });

  async function failSave(
    status: number,
    code: string,
    details?: { field: string; issue: string }[],
  ) {
    const ctx = await render();
    await ctx.load();
    await ctx.choose('nonBrowserRequests', 'block');
    await ctx.save();
    (ctx.dialog()!.querySelectorAll('footer button')[1] as HTMLButtonElement).click();
    await ctx.view();
    backend()
      .expectOne({ method: 'PUT', url: URL_ })
      .flush(errorBody(code, details), { status, statusText: 'x' });
    await ctx.view();
    return ctx;
  }

  it('explains that this browser did not pass the check, and closes the question', async () => {
    const { root, dialog } = await failSave(409, 'CONFLICT', [
      { field: 'nonBrowserRequests', issue: 'browserRequired' },
    ]);
    expect(dialog()).toBeNull();
    expect(root.querySelector('fc-form-error')?.textContent).toContain(
      'SECURITY_POLICY.BROWSER_REQUIRED',
    );
  });

  it('offers to reload after a stale version, and reads again', async () => {
    const { root, button, load } = await failSave(412, 'PRECONDITION_FAILED');
    expect(root.querySelector('[role=alert]')?.textContent).toContain('SECURITY_POLICY.STALE');
    button('SECURITY_POLICY.RELOAD').click();
    await load({ ...POLICY, sustainedLimits: 'enforce' });
    expect(root.querySelector('[role=alert]')).toBeNull();
  });

  it('shows the central message for any other failure (403, any other 409)', async () => {
    const forbidden = await failSave(403, 'FORBIDDEN');
    expect(forbidden.root.querySelector('fc-form-error')?.textContent).toContain(
      'ERRORS.API.FORBIDDEN',
    );
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const other = await failSave(409, 'CONFLICT', [{ field: 'x', issue: 'y' }]);
    expect(other.root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.CONFLICT');
  });
});
