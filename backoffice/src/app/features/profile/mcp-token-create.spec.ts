import { TestBed } from '@angular/core/testing';
import { API, backend, failRequest, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { errorOf, findControl, submitForm, typeInto } from '../../../testing/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import { signIn } from '../../../testing/session';
import { McpTokenCreate } from './mcp-token-create';
import { McpTokensApi } from './mcp-tokens-api';
import { CreatedMcpToken } from './mcp-tokens.types';

const NAME = 'MCP_TOKENS.CREATE.NAME';
const EXPIRY = 'MCP_TOKENS.CREATE.EXPIRY';
const PASSWORD = 'MCP_TOKENS.CREATE.PASSWORD';
const SECRET_PASSWORD = 'Current-Pass-99'; // gitleaks:allow (fake test value)
const URL_ = '/v1/me/mcp-tokens';
const CREATED: CreatedMcpToken = {
  id: 't1',
  name: 'Claude',
  prefix: 'fc_mcp_AbCd',
  expiresAt: '2027-01-01T00:00:00.000Z',
  token: 'fc_mcp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE', // gitleaks:allow (fake test value)
};

async function render(permissions: string[] = ['profile:read', 'crm:read']) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', permissions });
  const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(McpTokenCreate);
  const created: CreatedMcpToken[] = [];
  let disabled = 0;
  fixture.componentInstance.created.subscribe((token) => created.push(token));
  fixture.componentInstance.disabled.subscribe(() => disabled++);
  document.body.appendChild(fixture.nativeElement);
  fixture.componentRef.setInput('open', true);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const isOpen = () => root.querySelector('dialog')!.hasAttribute('open');
  const fill = async (name: string, password: string) => {
    await typeInto(fixture, NAME, name);
    await typeInto(fixture, PASSWORD, password);
  };
  const send = async () => {
    await submitForm(fixture);
    await settle();
  };
  return { fixture, root, isOpen, fill, send, created, disabled: () => disabled, logs };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('McpTokenCreate', () => {
  it('offers the 7, 30 and 90 day lifetimes with 30 selected', async () => {
    const { fixture } = await render();
    const select = findControl(fixture, EXPIRY) as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['7', '30', '90']);
    expect(select.value).toBe('30');
    expect(select.options[0].textContent?.trim()).toBe('MCP_TOKENS.CREATE.DAYS {"days":7}');
  });

  it('requires the name and the password before sending anything', async () => {
    const { fixture, send, isOpen } = await render();
    await send();
    expect(errorOf(fixture, NAME)).toBe('FORM.ISSUE.REQUIRED');
    expect(errorOf(fixture, PASSWORD)).toBe('FORM.ISSUE.REQUIRED');
    expect(isOpen()).toBe(true);
    backend().expectNone(`${API}${URL_}`);
  });

  it('refuses a name longer than 60 characters', async () => {
    const { fixture, fill, send } = await render();
    await fill('x'.repeat(61), SECRET_PASSWORD);
    await send();
    expect(errorOf(fixture, NAME)).toBe('FORM.ISSUE.MAX_LENGTH');
    backend().expectNone(`${API}${URL_}`);
  });

  it('creates the token with the chosen lifetime, closes and hands the secret out', async () => {
    const { fixture, fill, send, isOpen, created } = await render();
    await fill('  Claude  ', SECRET_PASSWORD);
    await typeInto(fixture, EXPIRY, '90');
    await send();
    const request = backend().expectOne(`${API}${URL_}`);
    expect(request.request.body).toEqual({
      name: 'Claude',
      expiresInDays: 90,
      password: SECRET_PASSWORD,
      customerTrends: false,
    });
    request.flush({ data: CREATED }, { status: 201, statusText: 'Created' });
    await settle();
    await fixture.whenStable();
    expect(created).toEqual([CREATED]);
    expect(isOpen()).toBe(false);
  });

  it('offers the customer trends only with crm:read, unticked, and sends the choice', async () => {
    const { fixture, fill, send } = await render();
    const box = findControl(fixture, 'MCP_TOKENS.CREATE.TRENDS') as HTMLInputElement;
    expect(box.checked).toBe(false);
    box.click();
    await fixture.whenStable();
    await fill('Claude', SECRET_PASSWORD);
    await send();
    const request = backend().expectOne(`${API}${URL_}`);
    expect(request.request.body).toMatchObject({ customerTrends: true });
    request.flush({ data: CREATED }, { status: 201, statusText: 'Created' });
    await settle();
  });

  it('hides the customer trends and sends false without crm:read', async () => {
    const { root, fixture, fill, send } = await render(['profile:read']);
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
    await fill('Claude', SECRET_PASSWORD);
    await send();
    const request = backend().expectOne(`${API}${URL_}`);
    expect(request.request.body).toMatchObject({ customerTrends: false });
    request.flush({ data: CREATED }, { status: 201, statusText: 'Created' });
    await settle();
    await fixture.whenStable();
  });

  it('clears the password and the name once closed', async () => {
    const { fixture, fill, root, isOpen } = await render();
    await fill('Claude', SECRET_PASSWORD);
    fixture.componentRef.setInput('open', false);
    await fixture.whenStable();
    expect(isOpen()).toBe(false);
    expect(root.querySelector('form')).toBeNull();
    fixture.componentRef.setInput('open', true);
    await fixture.whenStable();
    expect((findControl(fixture, PASSWORD) as HTMLInputElement).value).toBe('');
    expect((findControl(fixture, NAME) as HTMLInputElement).value).toBe('');
  });

  it('marks each field as touched when it loses the focus', async () => {
    const { fixture } = await render();
    for (const label of [NAME, EXPIRY, PASSWORD]) {
      findControl(fixture, label).dispatchEvent(new Event('blur'));
    }
    await fixture.whenStable();
    expect(errorOf(fixture, NAME)).toBe('FORM.ISSUE.REQUIRED');
    expect(errorOf(fixture, PASSWORD)).toBe('FORM.ISSUE.REQUIRED');
    expect(errorOf(fixture, EXPIRY)).toBe('');
  });

  it('closes with Esc without sending', async () => {
    const { root, fixture, isOpen } = await render();
    root.querySelector('dialog')!.close();
    await fixture.whenStable();
    expect(isOpen()).toBe(false);
    backend().expectNone(`${API}${URL_}`);
  });

  it('closes with Cancel without sending', async () => {
    const { root, fixture, isOpen } = await render();
    root.querySelector<HTMLButtonElement>('footer button')!.click();
    await fixture.whenStable();
    expect(isOpen()).toBe(false);
    backend().expectNone(`${API}${URL_}`);
  });

  describe('failures', () => {
    async function failWith(code: string, options: Parameters<typeof failRequest>[3] = {}) {
      const ctx = await render();
      await ctx.fill('Claude', SECRET_PASSWORD);
      await ctx.send();
      failRequest(backend(), URL_, code, options);
      await settle();
      await ctx.fixture.whenStable();
      return ctx;
    }

    it('puts a 422 on its fields and keeps the dialog open', async () => {
      const { fixture, isOpen, root } = await failWith('VALIDATION_ERROR', {
        details: [{ field: 'name', issue: 'maxLength' }],
      });
      expect(errorOf(fixture, NAME)).toBe('FORM.ISSUE.MAX_LENGTH');
      expect(root.querySelector('fc-form-error')).toBeNull();
      expect(isOpen()).toBe(true);
    });

    it('puts a 422 on the customer trends box', async () => {
      const { fixture, isOpen } = await failWith('VALIDATION_ERROR', {
        details: [{ field: 'customerTrends', issue: 'notAllowed' }],
      });
      expect(errorOf(fixture, 'MCP_TOKENS.CREATE.TRENDS')).toBe('FORM.ISSUE.NOT_ALLOWED');
      expect(isOpen()).toBe(true);
    });

    it('shows a general message for a 422 on an unknown field', async () => {
      const { root } = await failWith('VALIDATION_ERROR', {
        details: [{ field: 'other', issue: 'unknown' }],
      });
      expect(root.querySelector('fc-form-error')?.textContent).toContain(
        'ERRORS.API.VALIDATION_ERROR',
      );
    });

    it.each(['FORBIDDEN', 'INVALID_CREDENTIALS'])(
      'answers a refusal (%s) under the password field',
      async (code) => {
        const { fixture, isOpen, created } = await failWith(code);
        expect(errorOf(fixture, PASSWORD)).toBe('MCP_TOKENS.CREATE.PASSWORD_REFUSED');
        expect(isOpen()).toBe(true);
        expect(created).toEqual([]);
      },
    );

    it('closes and reports that the policy has MCP tokens off', async () => {
      const { isOpen, disabled } = await failWith('FEATURE_DISABLED');
      expect(isOpen()).toBe(false);
      expect(disabled()).toBe(1);
    });

    it('tells how long to wait when rate limited', async () => {
      const { root, isOpen } = await failWith('RATE_LIMITED', { headers: { 'Retry-After': '90' } });
      expect(root.querySelector('fc-form-error')?.textContent).toContain(
        'ERRORS.API.RATE_LIMITED_WAIT',
      );
      expect(isOpen()).toBe(true);
    });

    it('reports an unexpected error generically and logs it', async () => {
      const ctx = await render();
      await ctx.fill('Claude', SECRET_PASSWORD);
      vi.spyOn(TestBed.inject(McpTokensApi), 'create').mockRejectedValue(new Error('boom'));
      await ctx.send();
      expect(ctx.root.querySelector('fc-form-error')?.textContent).toContain(
        'ERRORS.GENERIC.MESSAGE',
      );
      expect(ctx.logs).toHaveBeenCalled();
    });
  });
});
