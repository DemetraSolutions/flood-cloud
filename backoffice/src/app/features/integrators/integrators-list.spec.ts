import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeIntegrator, fakeKey } from '../../../testing/integrators';
import { signIn } from '../../../testing/session';
import { ApiPage } from '../../core/api/api.types';
import { apiBaseUrlInterceptor } from '../../core/api/api-base-url.interceptor';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { Integrator } from './integrator.types';
import { IntegratorsApi } from './integrators-api';
import { IntegratorsList } from './integrators-list';

const URL_LIST = `${API}/v1/integrators`;
const MANAGE = ['integrators:read', 'integrators:manage'];
const PAST = '2020-01-01T00:00:00.000Z';

const FLOOD = fakeIntegrator({
  keys: [
    fakeKey({ kid: 'a' }),
    fakeKey({ kid: 'b' }),
    fakeKey({ kid: 'c', expiresAt: PAST }),
    fakeKey({ kid: 'd', revokedAt: '2026-12-01T00:00:00.000Z' }),
  ],
});
const QODEUP = fakeIntegrator({
  id: '6650c0a1b2c3d4e5f6a7b8d0',
  name: 'Qodeup',
  legalName: 'Qodeup S.r.l.',
  maxPermissions: ['tablePayments:write'],
  status: 'suspended',
  keys: [],
});

@Component({ template: 'record' })
class RecordStub {}

function page(data: Integrator[], next: string | null = null): ApiPage<Integrator> {
  return { data, page: { limit: 25, next } };
}

async function render(url = '/tools/integrators', profile: Partial<Profile> = {}, raw = false) {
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
          { path: 'tools/integrators', component: IntegratorsList },
          { path: 'tools/integrators/:id', component: RecordStub },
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
  await harness.navigateByUrl(url);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const reads = () => backend().match((r) => r.method === 'GET' && r.url === URL_LIST);
  const request = () => backend().expectOne((r) => r.method === 'GET' && r.url === URL_LIST);
  const flush = async (data: Integrator[], next: string | null = null) => {
    const req = request();
    req.flush(page(data, next));
    await view();
    return req;
  };
  const cells = (row: number) =>
    [...root.querySelectorAll('tbody tr')[row].querySelectorAll('th, td')].map((c) =>
      c.textContent?.replace(/\s+/g, ' ').trim(),
    );
  const search = () => new URL(TestBed.inject(Router).url, 'http://x').searchParams;
  const button = (name: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  const toasts = () =>
    TestBed.inject(ToastService)
      .toasts()
      .map((t) => [t.kind, t.message]);
  return { harness, root, view, reads, request, flush, cells, search, button, toasts };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('IntegratorsList: reading', () => {
  it('asks the first page, the newest first', async () => {
    const { request, view } = await render();
    const req = request();
    expect(req.request.params.get('limit')).toBe('25');
    expect(req.request.params.get('sort')).toBe('-createdAt');
    expect(req.request.params.keys().sort()).toEqual(['limit', 'sort']);
    req.flush(page([]));
    await view();
  });

  it('shows the columns of each integrator, counting only the active keys', async () => {
    const { flush, cells, root } = await render();
    await flush([FLOOD, QODEUP]);
    expect(cells(0)).toEqual([
      'Flood Pay',
      'Flood S.r.l.',
      'INTEGRATORS.PERMISSION.TABLEBILLS_READ.LABEL, INTEGRATORS.PERMISSION.TABLEPAYMENTS_READ.LABEL',
      '2',
      'INTEGRATORS.STATUS.ACTIVE',
      expect.stringMatching(/2026/),
    ]);
    expect(cells(1).slice(0, 5)).toEqual([
      'Qodeup',
      'Qodeup S.r.l.',
      'INTEGRATORS.PERMISSION.TABLEPAYMENTS_WRITE.LABEL',
      '0',
      'INTEGRATORS.STATUS.SUSPENDED',
    ]);
    const links = [...root.querySelectorAll('tbody a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([`/tools/integrators/${FLOOD.id}`, `/tools/integrators/${QODEUP.id}`]);
  });

  it('shows the empty state', async () => {
    const { flush, root } = await render();
    await flush([]);
    expect(root.textContent).toContain('INTEGRATORS.EMPTY');
  });

  it('reads the filters, the sort, the size and the cursor of the URL', async () => {
    const { request, view } = await render(
      '/tools/integrators?q=%20flood%20&status=suspended&sort=name&limit=50&cursor=c1',
    );
    const req = request();
    expect(req.request.params.get('q')).toBe('flood');
    expect(req.request.params.get('status')).toBe('suspended');
    expect(req.request.params.get('sort')).toBe('name');
    expect(req.request.params.get('limit')).toBe('50');
    expect(req.request.params.get('cursor')).toBe('c1');
    req.flush(page([]));
    await view();
  });

  it('ignores a status, a sort and a size that are not valid, and a blank search', async () => {
    const { request, view } = await render('/tools/integrators?q=%20&status=x&sort=status&limit=7');
    const req = request();
    expect(req.request.params.keys().sort()).toEqual(['limit', 'sort']);
    expect(req.request.params.get('limit')).toBe('25');
    expect(req.request.params.get('sort')).toBe('-createdAt');
    req.flush(page([]));
    await view();
  });

  it('shows the error state with the request id and retries', async () => {
    const { request, view, root, flush } = await render();
    request().flush(errorBody('INTERNAL_ERROR'), {
      status: 500,
      statusText: 'x',
      headers: { 'X-Request-Id': 'req-9' },
    });
    await view();
    const state = root.querySelector('fc-error-state')!;
    expect(state.textContent).toContain('INTEGRATORS.LOAD_ERROR');
    expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
    expect(state.textContent).toContain('req-9');
    state.querySelector('button')!.click();
    await view();
    await flush([FLOOD]);
    expect(root.querySelector('fc-error-state')).toBeNull();
  });

  it('answers generically to a failure that does not come from the API', async () => {
    const { request, view, root } = await render('/tools/integrators', {}, true);
    request().flush('x', { status: 500, statusText: 'x' });
    await view();
    const state = root.querySelector('fc-error-state')!;
    expect(state.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });
});

describe('IntegratorsList: URL', () => {
  it('puts the search in the URL once typing pauses, and clears it', async () => {
    const { flush, root, view, search } = await render();
    await flush([]);
    const input = root.querySelector<HTMLInputElement>('input[type=search]')!;
    input.value = 'fl';
    input.dispatchEvent(new Event('input'));
    input.value = 'flood ';
    input.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 350));
    await view();
    expect(search().get('q')).toBe('flood');
    await flush([]);
    input.value = ' ';
    input.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 350));
    await view();
    expect(search().has('q')).toBe(false);
    await flush([]);
  });

  it('changes the status filter, going back to the first page, and clears it', async () => {
    const { flush, root, view, search } = await render('/tools/integrators?cursor=abc');
    await flush([FLOOD]);
    const select = root.querySelector<HTMLSelectElement>('form select')!;
    expect([...select.options].map((o) => o.value)).toEqual(['', 'active', 'suspended', 'revoked']);
    select.value = 'revoked';
    select.dispatchEvent(new Event('change'));
    await view();
    expect(search().get('status')).toBe('revoked');
    expect(search().has('cursor')).toBe(false);
    await flush([]);
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await view();
    expect(search().has('status')).toBe(false);
    await flush([]);
  });

  it('does not reload the page on submit', async () => {
    const { flush, root } = await render();
    await flush([]);
    const event = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('sorts both ways, changes the page size and walks the pages', async () => {
    const { flush, root, view, search } = await render();
    await flush([FLOOD], 'c1');
    const sorts = () => root.querySelectorAll<HTMLButtonElement>('th button.sort');
    sorts()[0].click();
    await view();
    expect(search().get('sort')).toBe('name');
    await flush([FLOOD], 'c1');
    sorts()[0].click();
    await view();
    expect(search().get('sort')).toBe('-name');
    await flush([FLOOD], 'c1');
    sorts()[1].click();
    await view();
    expect(search().get('sort')).toBe('createdAt');
    await flush([FLOOD], 'c1');
    const [previous, next] = [
      ...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator .buttons button'),
    ];
    expect(previous.disabled).toBe(true);
    next.click();
    await view();
    expect(search().get('cursor')).toBe('c1');
    const second = request2();
    second.flush(page([QODEUP]));
    await view();
    previous.click();
    await view();
    expect(search().has('cursor')).toBe(false);
    await flush([FLOOD], 'c1');
    const size = root.querySelector<HTMLSelectElement>('fc-cursor-paginator select')!;
    size.value = '50';
    size.dispatchEvent(new Event('change'));
    await view();
    expect(search().get('limit')).toBe('50');
    await flush([FLOOD]);

    function request2() {
      return backend().expectOne(
        (r) => r.method === 'GET' && r.url === URL_LIST && r.params.get('cursor') === 'c1',
      );
    }
  });
});

describe('IntegratorsList: creation', () => {
  const L = 'INTEGRATORS.FORM';
  const posts = () => backend().match((r) => r.method === 'POST' && r.url === URL_LIST);

  async function open() {
    const view = await render();
    await view.flush([FLOOD]);
    view.button('INTEGRATORS.NEW')!.click();
    await view.view();
    const dialog = [...view.root.querySelectorAll('dialog')].find(
      (d) => d.querySelector('h2')?.textContent?.trim() === `${L}.NEW_TITLE`,
    )!;
    const field = (label: string) => {
      const element = [...dialog.querySelectorAll('label')].find(
        (l) => l.textContent?.trim() === label,
      ) as HTMLLabelElement;
      return dialog.querySelector<HTMLInputElement>(`#${element.htmlFor}`)!;
    };
    const fill = async (label: string, value: string) => {
      const input = field(label);
      input.value = value;
      input.dispatchEvent(new Event('input'));
      await view.view();
    };
    const fillAll = async () => {
      await fill(`${L}.NAME`, 'Qodeup');
      await fill(`${L}.LEGAL_NAME`, 'Qodeup S.r.l.');
      await fill(`${L}.SECURITY_CONTACT`, 'sec@example.com');
      await fill(`${L}.TERMS_VERSION`, '2026-12');
      const box = field('INTEGRATORS.PERMISSION.TABLEBILLS_READ.LABEL');
      box.checked = true;
      box.dispatchEvent(new Event('change'));
      await fill(`${L}.PASSWORD`, 'Secret-1234');
    };
    const submit = async () => {
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await view.view();
    };
    return { ...view, dialog, field, fill, fillAll, submit };
  }

  it('creates the integrator and opens its record', async () => {
    const { fillAll, submit, view, dialog, toasts } = await open();
    expect(dialog.hasAttribute('open')).toBe(true);
    await fillAll();
    await submit();
    const [post] = posts();
    expect(post.request.body).toEqual({
      name: 'Qodeup',
      legalName: 'Qodeup S.r.l.',
      securityContact: 'sec@example.com',
      termsVersion: '2026-12',
      maxPermissions: ['tableBills:read'],
      password: 'Secret-1234',
    });
    post.flush({ data: fakeIntegrator({ id: 'new1' }) }, { status: 201, statusText: 'Created' });
    await view();
    expect(toasts()).toEqual([['success', 'INTEGRATORS.CREATED']]);
    expect(TestBed.inject(Router).url).toBe('/tools/integrators/new1');
  });

  it('gives up with Cancel', async () => {
    const { root, view, dialog } = await open();
    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'COMMON.CANCEL')!
      .click();
    await view();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(root.querySelector('fc-integrator-form')).toBeNull();
  });

  it('closes with the close button of the dialog', async () => {
    const { view, dialog, root } = await open();
    dialog.querySelector<HTMLButtonElement>('header button')!.click();
    await view();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(root.querySelector('fc-integrator-form')).toBeNull();
  });

  it('sends nothing while the form is incomplete', async () => {
    const { submit, dialog } = await open();
    await submit();
    expect(posts()).toHaveLength(0);
    expect(dialog.textContent).toContain('FORM.ISSUE.REQUIRED');
  });

  it('keeps the dialog open and shows a name already taken on the field, then forgets it', async () => {
    const { fillAll, submit, view, dialog, toasts, button } = await open();
    await fillAll();
    await submit();
    posts()[0].flush(errorBody('CONFLICT', [{ field: 'name', issue: 'taken' }]), {
      status: 409,
      statusText: 'x',
    });
    await view();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('INTEGRATORS.FORM.NAME_TAKEN');
    expect(toasts()).toEqual([]);
    // A new attempt starts without the old error.
    [...dialog.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'COMMON.CANCEL')!
      .click();
    await view();
    button('INTEGRATORS.NEW')!.click();
    await view();
    expect(dialog.textContent).not.toContain('INTEGRATORS.FORM.NAME_TAKEN');
  });

  it('shows a wrong password under the password', async () => {
    const { fillAll, submit, view, dialog } = await open();
    await fillAll();
    await submit();
    posts()[0].flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await view();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('INTEGRATORS.ERROR.FORBIDDEN');
  });

  it('reports a failure that is not an API error, and says so in the console', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const create = vi.spyOn(IntegratorsApi.prototype, 'create').mockRejectedValue(new Error('boom'));
    const { fillAll, submit, view, dialog } = await open();
    await fillAll();
    await submit();
    await view();
    expect(create).toHaveBeenCalledTimes(1);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.querySelector('fc-form-error')).not.toBeNull();
    expect(log).toHaveBeenCalled();
  });
});

describe('IntegratorsList: roles', () => {
  it('offers the creation to whoever can manage', async () => {
    const { flush, button } = await render();
    await flush([FLOOD]);
    expect(button('INTEGRATORS.NEW')).toBeDefined();
  });

  it('does not offer the creation to whoever can only read', async () => {
    const { flush, button, root } = await render('/tools/integrators', {
      permissions: ['integrators:read'],
    });
    await flush([FLOOD]);
    expect(button('INTEGRATORS.NEW')).toBeUndefined();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
  });
});
