import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeIntegrator, fakeKey } from '../../../testing/integrators';
import { signIn } from '../../../testing/session';
import { apiBaseUrlInterceptor } from '../../core/api/api-base-url.interceptor';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { Integrator } from './integrator.types';
import { IntegratorsApi } from './integrators-api';
import { IntegratorPage } from './integrator-page';

const ID = '6650c0a1b2c3d4e5f6a7b8c9';
const URL_ONE = `${API}/v1/integrators/${ID}`;
const MANAGE = ['integrators:read', 'integrators:manage'];
const PAST = '2020-01-01T00:00:00.000Z';
const X = 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU';
const Y = 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0';

const ACTIVE_KEY = fakeKey({ kid: 'kActive' });
const EXPIRED_KEY = fakeKey({ kid: 'kExpired', expiresAt: PAST });
const REVOKED_KEY = fakeKey({ kid: 'kRevoked', revokedAt: '2026-12-01T00:00:00.000Z' });
const ONE = fakeIntegrator({ keys: [ACTIVE_KEY, EXPIRED_KEY, REVOKED_KEY] });

@Component({ template: 'list' })
class ListStub {}

async function render(profile: Partial<Profile> = {}, raw = false) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...(raw
        ? [
            provideHttpClient(withInterceptors([apiBaseUrlInterceptor])),
            provideHttpClientTesting(),
            { provide: AppConfig, useValue: { apiBaseUrl: signal(API).asReadonly() } },
          ]
        : provideApiTesting()),
      provideRouter(
        [
          { path: 'tools/integrators', component: ListStub },
          { path: 'tools/integrators/:integratorId', component: IntegratorPage },
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'PSA', groupId: null, permissions: MANAGE, ...profile });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/tools/integrators/${ID}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const reads = () => backend().match((r) => r.method === 'GET' && r.url === URL_ONE);
  const load = async (item: Integrator = ONE) => {
    const [request] = reads();
    request.flush({ data: item });
    await view();
  };
  const writes = (method: string, path = '') =>
    backend().match((r) => r.method === method && r.url === `${URL_ONE}${path}`);
  const toasts = () =>
    TestBed.inject(ToastService)
      .toasts()
      .map((t) => [t.kind, t.message]);
  const actions = () =>
    [...root.querySelectorAll<HTMLButtonElement>(':scope > .actions button')].map((b) =>
      b.textContent?.trim(),
    );
  const actionButton = (name: string) =>
    [...root.querySelectorAll<HTMLButtonElement>(':scope > .actions button')].find(
      (b) => b.textContent?.trim() === name,
    )!;
  const button = (name: string, scope: ParentNode = root) =>
    [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
  const dialog = (heading: string) =>
    [...root.querySelectorAll('dialog')].find(
      (d) => d.querySelector('h2')?.textContent?.trim() === heading,
    )!;
  const click = async (element: Element | null | undefined) => {
    (element as HTMLElement).click();
    await view();
  };
  const keyButton = (kid: string) =>
    root.querySelector<HTMLButtonElement>(
      `button[aria-label='INTEGRATORS.KEYS.REVOKE_LABEL {"kid":"${kid}"}']`,
    );
  const fieldIn = (scope: ParentNode, label: string) => {
    const element = [...scope.querySelectorAll('label')].find(
      (l) => l.textContent?.trim() === label,
    ) as HTMLLabelElement;
    return scope.querySelector<HTMLInputElement>(`#${element.htmlFor}`)!;
  };
  const fill = async (scope: ParentNode, label: string, value: string) => {
    const input = fieldIn(scope, label);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await view();
  };
  const submit = async (scope: ParentNode) => {
    scope.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const component = () => harness.routeDebugElement!.componentInstance as Record<string, () => unknown>;
  return {
    harness,
    root,
    view,
    reads,
    load,
    writes,
    toasts,
    actions,
    actionButton,
    button,
    dialog,
    click,
    keyButton,
    fieldIn,
    fill,
    submit,
    component,
  };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('IntegratorPage: reading', () => {
  it('shows a loading state, with the empty views of what is not there yet', async () => {
    const { root, component, load } = await render();
    expect(root.textContent).toContain('COMMON.LOADING');
    expect(component()['rows']()).toEqual([]);
    expect(component()['permissions']()).toEqual([]);
    expect(component()['activeKeys']()).toBe(0);
    await load();
    expect(root.textContent).not.toContain('COMMON.LOADING');
  });

  it('shows the data of the integrator', async () => {
    const { root, load } = await render();
    await load();
    expect(root.querySelector('h1')?.textContent).toContain('Flood Pay');
    const text = root.textContent!;
    expect(text).toContain('Flood S.r.l.');
    expect(text).toContain('sicurezza@example.com');
    expect(text).toContain('INTEGRATORS.DETAIL.TERMS_VALUE {"version":"2026-12"');
    expect(text).toContain('INTEGRATORS.PERMISSION.TABLEBILLS_READ.LABEL');
    expect(text).toContain('INTEGRATORS.PERMISSION.TABLEPAYMENTS_READ.LABEL');
    expect(text).not.toContain('INTEGRATORS.PERMISSION.TABLEPAYMENTS_WRITE.LABEL');
    expect(root.querySelector('ul.code')?.textContent).toContain('203.0.113.0/24');
    expect(text).toContain('INTEGRATORS.DETAIL.LIMITS_VALUE {"minute":120,"day":50000}');
    expect(text).toContain('INTEGRATORS.STATUS.ACTIVE');
    expect(text).not.toContain('INTEGRATORS.DETAIL.STATUS_CHANGED');
    expect(root.querySelector('p.notice')).toBeNull();
    expect(root.querySelector('a[href="/tools/integrators"]')).not.toBeNull();
  });

  it('says when there is no allowlist and no own limits', async () => {
    const { root, load } = await render();
    await load(fakeIntegrator({ ipAllowlist: null, limits: null }));
    expect(root.textContent).toContain('INTEGRATORS.DETAIL.NO_ADDRESSES');
    expect(root.textContent).toContain('INTEGRATORS.DETAIL.DEFAULT_LIMITS');
    expect(root.querySelector('ul.code')).toBeNull();
  });

  it('says when it is suspended, and when the status changed', async () => {
    const { root, load } = await render();
    await load(
      fakeIntegrator({
        status: 'suspended',
        statusChangedAt: '2026-12-10T08:00:00.000Z',
        statusChangedBy: { id: 'u1', role: 'PSA' },
      }),
    );
    expect(root.querySelector('p.notice')?.textContent).toContain('INTEGRATORS.SUSPENDED_NOTICE');
    expect(root.textContent).toContain('INTEGRATORS.DETAIL.STATUS_CHANGED');
  });

  it('says when it is revoked for good', async () => {
    const { root, load } = await render();
    await load(fakeIntegrator({ status: 'revoked' }));
    expect(root.querySelector('p.notice')?.textContent).toContain('INTEGRATORS.REVOKED_NOTICE');
  });

  it('shows the keys with their state', async () => {
    const { root, load } = await render();
    await load();
    const rows = [...root.querySelectorAll('section[aria-labelledby=integrator-keys] tbody tr')].map(
      (row) => [...row.querySelectorAll('th, td')].map((c) => c.textContent?.replace(/\s+/g, ' ').trim()),
    );
    expect(rows.map((r) => [r[0], r[1], r[4]])).toEqual([
      ['kActive', 'thumb-1', 'INTEGRATORS.KEYS.ACTIVE'],
      ['kExpired', 'thumb-1', 'INTEGRATORS.KEYS.EXPIRED'],
      ['kRevoked', 'thumb-1', 'INTEGRATORS.KEYS.REVOKED'],
    ]);
    expect(rows[0][2]).toMatch(/2026/);
    expect(rows[0][3]).toMatch(/2999/);
  });

  it('shows an integrator without keys', async () => {
    const { root, load } = await render();
    await load(fakeIntegrator({ keys: [] }));
    expect(root.textContent).toContain('INTEGRATORS.KEYS.EMPTY');
  });

  it('shows the error state with the request id and reads again on retry', async () => {
    const { reads, view, root, load } = await render();
    reads()[0].flush(errorBody('NOT_FOUND'), {
      status: 404,
      statusText: 'x',
      headers: { 'X-Request-Id': 'req-5' },
    });
    await view();
    const state = root.querySelector('fc-error-state')!;
    expect(state.textContent).toContain('INTEGRATORS.RECORD_LOAD_ERROR');
    expect(state.textContent).toContain('ERRORS.API.NOT_FOUND');
    expect(state.textContent).toContain('req-5');
    state.querySelector('button')!.click();
    await view();
    await load();
    expect(root.querySelector('fc-error-state')).toBeNull();
    expect(root.querySelector('h1')?.textContent).toContain('Flood Pay');
  });

  it('answers generically to a failure that does not come from the API', async () => {
    const { reads, view, root } = await render({}, true);
    reads()[0].flush('x', { status: 500, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });
});

describe('IntegratorPage: what each role can do', () => {
  it('offers every operation to whoever can manage an active integrator', async () => {
    const { actions, load, button, keyButton } = await render();
    await load();
    expect(actions()).toEqual([
      'INTEGRATORS.EDIT',
      'INTEGRATORS.TRANSITION.SUSPEND.ACTION',
      'INTEGRATORS.TRANSITION.REVOKE.ACTION',
    ]);
    expect(button('INTEGRATORS.KEY.ADD')!.disabled).toBe(false);
    expect(keyButton('kActive')).not.toBeNull();
    // Only a key that is active can be revoked.
    expect(keyButton('kExpired')).toBeNull();
    expect(keyButton('kRevoked')).toBeNull();
  });

  it('offers reactivation, not suspension, to a suspended integrator', async () => {
    const { actions, load } = await render();
    await load(fakeIntegrator({ status: 'suspended' }));
    expect(actions()).toEqual([
      'INTEGRATORS.EDIT',
      'INTEGRATORS.TRANSITION.REACTIVATE.ACTION',
      'INTEGRATORS.TRANSITION.REVOKE.ACTION',
    ]);
  });

  it('offers nothing on a revoked integrator', async () => {
    const { actions, load, root, keyButton, button } = await render();
    await load(fakeIntegrator({ status: 'revoked', keys: [ACTIVE_KEY] }));
    expect(actions()).toEqual([]);
    expect(root.querySelector(':scope > .actions')).toBeNull();
    expect(button('INTEGRATORS.KEY.ADD')).toBeUndefined();
    expect(keyButton('kActive')).toBeNull();
  });

  it('offers nothing to whoever can only read', async () => {
    const { actions, load, root, keyButton, button } = await render({
      permissions: ['integrators:read'],
    });
    await load();
    expect(actions()).toEqual([]);
    expect(button('INTEGRATORS.KEY.ADD')).toBeUndefined();
    expect(keyButton('kActive')).toBeNull();
    expect(root.querySelectorAll('section[aria-labelledby=integrator-keys] tbody tr')).toHaveLength(3);
  });

  it('disables adding a key when two are active, and says why', async () => {
    const { load, button, root } = await render();
    await load(fakeIntegrator({ keys: [ACTIVE_KEY, fakeKey({ kid: 'kTwo' }), EXPIRED_KEY] }));
    expect(button('INTEGRATORS.KEY.ADD')!.disabled).toBe(true);
    expect(root.textContent).toContain('INTEGRATORS.KEYS.FULL');
  });

  it('does not say the keys are full to whoever cannot add one', async () => {
    const { load, root } = await render({ permissions: ['integrators:read'] });
    await load(fakeIntegrator({ keys: [ACTIVE_KEY, fakeKey({ kid: 'kTwo' })] }));
    expect(root.textContent).not.toContain('INTEGRATORS.KEYS.FULL');
  });
});

describe('IntegratorPage: modification', () => {
  const L = 'INTEGRATORS.FORM';

  async function open() {
    const view = await render();
    await view.load();
    await view.click(view.actionButton('INTEGRATORS.EDIT'));
    const dialog = view.dialog(`${L}.EDIT_TITLE`);
    return { ...view, edit: dialog };
  }

  it('shows the integrator in the form and replaces the record with the answer', async () => {
    const { edit, fill, fieldIn, submit, view, writes, toasts, root } = await open();
    expect(edit.hasAttribute('open')).toBe(true);
    expect(fieldIn(edit, `${L}.NAME`).value).toBe('Flood Pay');
    await fill(edit, `${L}.NAME`, 'Flood Pay 2');
    await submit(edit);
    const [patch] = writes('PATCH');
    expect(patch.request.body).toEqual({ name: 'Flood Pay 2' });
    patch.flush({ data: { ...ONE, name: 'Flood Pay 2' } });
    await view();
    expect(edit.hasAttribute('open')).toBe(false);
    expect(root.querySelector('h1')?.textContent).toContain('Flood Pay 2');
    expect(toasts()).toEqual([['success', 'INTEGRATORS.SAVED']]);
  });

  it('asks the password for a change of the access and sends it', async () => {
    const { edit, fill, submit, writes, fieldIn } = await open();
    await fill(edit, `${L}.ADDRESSES`, '');
    await fill(edit, `${L}.PASSWORD`, 'Secret-1234');
    expect(fieldIn(edit, `${L}.PASSWORD`).type).toBe('password');
    await submit(edit);
    expect(writes('PATCH')[0].request.body).toEqual({ ipAllowlist: null, password: 'Secret-1234' });
  });

  it('keeps the dialog open and shows a refusal on the field', async () => {
    const { edit, fill, submit, writes, view, toasts } = await open();
    await fill(edit, `${L}.NAME`, 'Taken');
    await submit(edit);
    writes('PATCH')[0].flush(errorBody('CONFLICT', [{ field: 'name', issue: 'taken' }]), {
      status: 409,
      statusText: 'x',
    });
    await view();
    expect(edit.hasAttribute('open')).toBe(true);
    expect(edit.textContent).toContain('INTEGRATORS.FORM.NAME_TAKEN');
    expect(toasts()).toEqual([]);
  });

  it('shows a refusal that has no field for the whole form, and forgets it on reopening', async () => {
    const { edit, fill, submit, writes, view, button, click, actionButton } = await open();
    await fill(edit, `${L}.NAME`, 'Other');
    await submit(edit);
    writes('PATCH')[0].flush(errorBody('CONFLICT'), { status: 409, statusText: 'x' });
    await view();
    expect(edit.querySelector('fc-form-error')?.textContent).toContain('INTEGRATORS.ERROR.CONFLICT');
    await click(button('COMMON.CANCEL', edit));
    await click(actionButton('INTEGRATORS.EDIT'));
    expect(edit.querySelector('fc-form-error')).toBeNull();
  });

  it('reports a failure that is not an API error, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(IntegratorsApi.prototype, 'update').mockRejectedValue(new Error('boom'));
    const { edit, fill, submit, view } = await open();
    await fill(edit, `${L}.NAME`, 'Other');
    await submit(edit);
    await view();
    expect(edit.hasAttribute('open')).toBe(true);
    expect(edit.querySelector('fc-form-error')).not.toBeNull();
    expect(log).toHaveBeenCalled();
  });

  it('closes with the close button of the dialog', async () => {
    const { edit, click, root } = await open();
    await click(edit.querySelector('header button'));
    expect(edit.hasAttribute('open')).toBe(false);
    expect(root.querySelector('fc-integrator-form')).toBeNull();
  });
});

describe('IntegratorPage: keys', () => {
  const K = 'INTEGRATORS.KEY';
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  async function open() {
    const view = await render();
    await view.load();
    await view.click(view.button('INTEGRATORS.KEY.ADD'));
    const dialog = view.dialog(`${K}.ADD_TITLE`);
    const fillAll = async () => {
      await view.fill(dialog, `${K}.JWK`, JSON.stringify({ kty: 'EC', crv: 'P-256', x: X, y: Y }));
      await view.fill(dialog, `${K}.EXPIRES`, day);
      await view.fill(dialog, 'INTEGRATORS.FORM.PASSWORD', 'Secret-1234');
    };
    return { ...view, keyDialog: dialog, fillAll };
  }

  it('adds a key and reads the integrator again', async () => {
    const { keyDialog, fillAll, submit, writes, view, toasts, reads, root } = await open();
    expect(keyDialog.hasAttribute('open')).toBe(true);
    await fillAll();
    await submit(keyDialog);
    const [post] = writes('POST', '/keys');
    expect(post.request.body).toEqual({
      jwk: { kty: 'EC', crv: 'P-256', x: X, y: Y },
      expiresAt: `${day}T23:59:59.000Z`,
      password: 'Secret-1234',
    });
    post.flush({ data: fakeKey({ kid: 'kNew' }) }, { status: 201, statusText: 'Created' });
    await view();
    expect(keyDialog.hasAttribute('open')).toBe(false);
    expect(toasts()).toEqual([['success', 'INTEGRATORS.KEY.ADDED']]);
    const [reload] = reads();
    reload.flush({ data: fakeIntegrator({ keys: [ACTIVE_KEY, fakeKey({ kid: 'kNew' })] }) });
    await view();
    expect(root.textContent).toContain('kNew');
  });

  it('never sends a private key', async () => {
    const { keyDialog, view, fill, submit, writes } = await open();
    await fill(
      keyDialog,
      `${K}.JWK`,
      JSON.stringify({ kty: 'EC', crv: 'P-256', x: X, y: Y, d: 'SECRET' }),
    );
    await fill(keyDialog, `${K}.EXPIRES`, day);
    await fill(keyDialog, 'INTEGRATORS.FORM.PASSWORD', 'Secret-1234');
    await submit(keyDialog);
    await view();
    expect(writes('POST', '/keys')).toHaveLength(0);
    expect(keyDialog.hasAttribute('open')).toBe(true);
    expect(keyDialog.querySelector('textarea')!.value).toBe('');
    expect(keyDialog.textContent).toContain('INTEGRATORS.KEY.PRIVATE_WARNING');
  });

  it('keeps the dialog open and shows the refusals of the server', async () => {
    const { keyDialog, fillAll, submit, writes, view } = await open();
    await fillAll();
    await submit(keyDialog);
    writes('POST', '/keys')[0].flush(
      errorBody('VALIDATION_ERROR', [{ field: 'jwk', issue: 'taken' }]),
      { status: 422, statusText: 'x' },
    );
    await view();
    expect(keyDialog.hasAttribute('open')).toBe(true);
    expect(keyDialog.textContent).toContain('INTEGRATORS.KEY.ERROR.TAKEN');
    await submit(keyDialog);
    writes('POST', '/keys')[0].flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await view();
    expect(keyDialog.textContent).toContain('INTEGRATORS.ERROR.FORBIDDEN');
  });

  it('reports a failure that is not an API error, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(IntegratorsApi.prototype, 'addKey').mockRejectedValue(new Error('boom'));
    const { keyDialog, fillAll, submit, view } = await open();
    await fillAll();
    await submit(keyDialog);
    await view();
    expect(keyDialog.hasAttribute('open')).toBe(true);
    expect(keyDialog.querySelector('fc-form-error')).not.toBeNull();
    expect(log).toHaveBeenCalled();
  });

  it('closes with Cancel and with the close button', async () => {
    const { keyDialog, click, button, root, actionButton } = await open();
    await click(button('COMMON.CANCEL', keyDialog));
    expect(keyDialog.hasAttribute('open')).toBe(false);
    expect(root.querySelector('fc-integrator-key-form')).toBeNull();
    expect(actionButton).toBeDefined();
    await click(button('INTEGRATORS.KEY.ADD'));
    await click(keyDialog.querySelector('header button'));
    expect(keyDialog.hasAttribute('open')).toBe(false);
  });
});

describe('IntegratorPage: revoking a key', () => {
  async function open() {
    const view = await render();
    await view.load();
    await view.click(view.keyButton('kActive'));
    const confirm = view.dialog('INTEGRATORS.KEYS.REVOKE_TITLE');
    const confirmButton = () =>
      [...confirm.querySelectorAll<HTMLButtonElement>('footer button')].at(-1)!;
    return { ...view, confirm, confirmButton };
  }

  it('asks for confirmation naming the key, without a password', async () => {
    const { confirm } = await open();
    expect(confirm.hasAttribute('open')).toBe(true);
    expect(confirm.textContent).toContain('INTEGRATORS.KEYS.REVOKE_MESSAGE {"kid":"kActive"}');
    expect(confirm.querySelector('input')).toBeNull();
  });

  it('revokes the key at once and shows the integrator the server answers', async () => {
    const { confirm, confirmButton, click, writes, view, toasts, root, keyButton } = await open();
    await click(confirmButton());
    const [request] = writes('DELETE', '/keys/kActive');
    expect(request.request.body).toBeNull();
    request.flush({ data: fakeIntegrator({ keys: [{ ...ACTIVE_KEY, revokedAt: PAST }] }) });
    await view();
    expect(confirm.hasAttribute('open')).toBe(false);
    expect(toasts()).toEqual([['success', 'INTEGRATORS.KEY.REVOKED']]);
    expect(keyButton('kActive')).toBeNull();
    expect(root.textContent).toContain('INTEGRATORS.KEYS.REVOKED');
  });

  it('says why when it fails and reads the integrator again', async () => {
    const { confirm, confirmButton, click, writes, view, toasts, reads } = await open();
    await click(confirmButton());
    writes('DELETE', '/keys/kActive')[0].flush(errorBody('NOT_FOUND'), {
      status: 404,
      statusText: 'x',
    });
    await view();
    expect(confirm.hasAttribute('open')).toBe(false);
    expect(toasts()).toEqual([['error', 'ERRORS.API.NOT_FOUND']]);
    reads()[0].flush({ data: fakeIntegrator({ keys: [] }) });
    await view();
  });

  it('closes with Cancel without calling the server', async () => {
    const { confirm, click, button, writes } = await open();
    await click(button('COMMON.CANCEL', confirm));
    expect(confirm.hasAttribute('open')).toBe(false);
    expect(writes('DELETE', '/keys/kActive')).toHaveLength(0);
  });
});

describe('IntegratorPage: suspension, reactivation, revocation', () => {
  async function open(action: 'SUSPEND' | 'REACTIVATE' | 'REVOKE', item?: Integrator) {
    const view = await render();
    await view.load(item ?? fakeIntegrator({ status: action === 'REACTIVATE' ? 'suspended' : 'active' }));
    await view.click(view.actionButton(`INTEGRATORS.TRANSITION.${action}.ACTION`));
    const dialog = view.dialog(`INTEGRATORS.TRANSITION.${action}.TITLE`);
    const type = (password: string) => view.fill(dialog, 'PASSWORD_DIALOG.PASSWORD', password);
    const confirm = () => view.submit(dialog);
    return { ...view, dialog, type, confirm };
  }

  it.each([
    ['SUSPEND', 'suspend', 'primary'],
    ['REACTIVATE', 'reactivate', 'primary'],
    ['REVOKE', 'revoke', 'danger'],
  ] as const)('%s asks the password, calls the API and shows the new status', async (action, path, variant) => {
    const { dialog, type, confirm, writes, view, toasts, root } = await open(action);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain(`INTEGRATORS.TRANSITION.${action}.MESSAGE {"name":"Flood Pay"}`);
    expect(dialog.querySelector('footer button:last-child')?.getAttribute('data-variant')).toBe(variant);
    // Without the password nothing is sent.
    await confirm();
    expect(writes('POST', `/${path}`)).toHaveLength(0);
    await type('Secret-1234');
    await confirm();
    const [request] = writes('POST', `/${path}`);
    expect(request.request.body).toEqual({ password: 'Secret-1234' });
    request.flush({ data: fakeIntegrator({ status: action === 'REVOKE' ? 'revoked' : 'active' }) });
    await view();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(toasts()).toEqual([['success', `INTEGRATORS.TRANSITION.${action}.DONE`]]);
    expect(root.querySelector('fc-integrator-status-badge')).not.toBeNull();
  });

  it('can revoke a suspended integrator', async () => {
    const { dialog } = await open('REVOKE', fakeIntegrator({ status: 'suspended' }));
    expect(dialog.hasAttribute('open')).toBe(true);
  });

  it('shows a wrong password under the password and keeps the dialog open', async () => {
    const { dialog, type, confirm, writes, view, toasts, reads } = await open('SUSPEND');
    await type('wrong');
    await confirm();
    writes('POST', '/suspend')[0].flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await view();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('INTEGRATORS.ERROR.FORBIDDEN');
    expect(dialog.querySelector('fc-form-error')).toBeNull();
    expect(toasts()).toEqual([]);
    expect(reads()).toHaveLength(0);
  });

  it('shows a state that does not allow it for the whole dialog and reads the integrator again', async () => {
    const { dialog, type, confirm, writes, view, reads } = await open('SUSPEND');
    await type('Secret-1234');
    await confirm();
    writes('POST', '/suspend')[0].flush(errorBody('CONFLICT'), { status: 409, statusText: 'x' });
    await view();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.querySelector('fc-form-error')?.textContent).toContain('INTEGRATORS.ERROR.CONFLICT');
    const [reload] = reads();
    reload.flush({ data: fakeIntegrator({ status: 'suspended' }) });
    await view();
  });

  it('shows any other failure for the whole dialog without reading again', async () => {
    const { dialog, type, confirm, writes, view, reads } = await open('REVOKE');
    await type('Secret-1234');
    await confirm();
    writes('POST', '/revoke')[0].flush(errorBody('INTERNAL_ERROR'), {
      status: 500,
      statusText: 'x',
    });
    await view();
    expect(dialog.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
    expect(reads()).toHaveLength(0);
  });

  it('shows a failure that is not an API error generically, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(IntegratorsApi.prototype, 'transition').mockRejectedValue(new Error('boom'));
    const { dialog, type, confirm, view, reads } = await open('SUSPEND');
    await type('Secret-1234');
    await confirm();
    await view();
    expect(dialog.querySelector('fc-form-error')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    expect(log).toHaveBeenCalled();
    expect(reads()).toHaveLength(0);
  });

  it('forgets the last refusal and the password when it is opened again', async () => {
    const { dialog, type, confirm, writes, view, button, click, actionButton } = await open('SUSPEND');
    await type('wrong');
    await confirm();
    writes('POST', '/suspend')[0].flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await view();
    await click(button('COMMON.CANCEL', dialog));
    await click(actionButton('INTEGRATORS.TRANSITION.SUSPEND.ACTION'));
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).not.toContain('INTEGRATORS.ERROR.FORBIDDEN');
    expect(dialog.querySelector<HTMLInputElement>('input[type=password]')!.value).toBe('');
  });
});
