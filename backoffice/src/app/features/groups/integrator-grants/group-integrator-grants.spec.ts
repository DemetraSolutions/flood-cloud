import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../../testing/api';
import { emulateNativeDialog } from '../../../../testing/dialog';
import { fakeSettingsState } from '../../../../testing/group-settings';
import { fakeGroup } from '../../../../testing/groups';
import { fakeAvailable, fakeGrant, fakeGrantActor } from '../../../../testing/integrator-grants';
import { signIn } from '../../../../testing/session';
import { ApiPage } from '../../../core/api/api.types';
import { apiBaseUrlInterceptor } from '../../../core/api/api-base-url.interceptor';
import { AppConfig } from '../../../core/config/app-config';
import { I18nService } from '../../../core/i18n/i18n.service';
import { ReferenceApi } from '../../../core/reference/reference-api';
import { Profile } from '../../../core/session/session.types';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { GroupSettingsState } from '../group-settings-state';
import { GroupIntegratorGrants } from './group-integrator-grants';
import { AvailableIntegrator, IntegratorGrant } from './integrator-grant.types';

const GROUP = fakeGroup().id;
const URL = `${API}/v1/groups/${GROUP}/integrator-grants`;
const AVAILABLE_URL = `${API}/v1/groups/${GROUP}/available-integrators`;
const MANAGE = ['integratorGrants:read', 'integratorGrants:manage'];
const PSA_ACTOR = fakeGrantActor({ role: 'PSA', onBehalf: true });

const ACTIVE = fakeGrant({ id: 'g1', integratorName: 'Tavoli Facili' });
const PENDING = fakeGrant({
  id: 'g2',
  integratorName: 'Solo Conti',
  permissions: ['tableBills:read'],
  placeIds: ['p1', 'p2'],
  grantedBy: PSA_ACTOR,
  updatedBy: PSA_ACTOR,
});
const REVOKED = fakeGrant({
  id: 'g3',
  integratorName: 'Vecchio',
  status: 'revoked',
  revokedAt: '2026-11-20T10:00:00.000Z',
  revokedBy: fakeGrantActor({ role: 'SA' }),
});

function page<T>(data: T[], next: string | null = null): ApiPage<T> {
  return { data, page: { limit: 25, next } };
}

async function render(
  profile: Partial<Profile> = {},
  options: { raw?: boolean; pending?: string } = {},
) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...(options.raw
        ? [
            provideHttpClient(withInterceptors([apiBaseUrlInterceptor])),
            provideHttpClientTesting(),
            { provide: AppConfig, useValue: { apiBaseUrl: signal(API).asReadonly() } },
          ]
        : provideApiTesting()),
      provideRouter([]),
      { provide: GroupSettingsState, useValue: fakeSettingsState(fakeGroup()) },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  vi.spyOn(ReferenceApi.prototype, 'places').mockImplementation(async () => ({
    data: [{ id: 'p1', name: 'Centro' }],
    page: { limit: 25, next: null },
  }));
  vi.spyOn(ReferenceApi.prototype, 'placeNames').mockImplementation(async () => ({ p1: 'Centro' }));
  signIn({ role: 'SA', groupId: GROUP, permissions: MANAGE, ...profile });
  const fixture = TestBed.createComponent(GroupIntegratorGrants);
  if (options.pending !== undefined) {
    fixture.componentRef.setInput('pendingAcknowledgement', options.pending);
  }
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const reads = () => backend().match((r) => r.method === 'GET' && r.url === URL);
  const load = async (grants: IntegratorGrant[], next: string | null = null) => {
    const [request] = reads();
    request.flush(page(grants, next));
    await view();
    return request;
  };
  const rows = () =>
    [...root.querySelectorAll('tbody tr')].map((row) =>
      [...row.querySelectorAll('th, td')].map((cell) => cell.textContent?.replace(/\s+/g, ' ').trim()),
    );
  const button = (name: string, scope: ParentNode = root) =>
    [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  const byLabel = (prefix: string, name: string) =>
    root.querySelector<HTMLButtonElement>(`button[aria-label='${prefix} {"name":"${name}"}']`);
  const dialog = (heading: string) =>
    [...root.querySelectorAll('dialog')].find(
      (d) => d.querySelector('h2')?.textContent?.trim() === heading,
    )!;
  const click = async (element: Element | null | undefined) => {
    (element as HTMLElement).click();
    await view();
  };
  const field = (scope: ParentNode, label: string) => {
    const element = [...scope.querySelectorAll('label')].find(
      (l) => l.textContent?.trim() === label,
    ) as HTMLLabelElement;
    return scope.querySelector<HTMLInputElement>(`#${element.htmlFor}`)!;
  };
  const toasts = () =>
    TestBed.inject(ToastService)
      .toasts()
      .map((t) => [t.kind, t.message]);
  return { fixture, root, view, reads, load, rows, button, byLabel, dialog, click, field, toasts };
}

afterEach(() => {
  sessionStorage.clear();
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('GroupIntegratorGrants: reading', () => {
  it('lists the grants with what, for which places, who granted them and the status', async () => {
    const { rows, load } = await render();
    const request = await load([ACTIVE, PENDING, REVOKED]);
    expect(request.request.params.get('limit')).toBe('25');
    expect(request.request.params.has('status')).toBe(false);
    expect(request.request.params.has('pendingAcknowledgement')).toBe(false);
    expect(request.request.params.has('cursor')).toBe(false);
    const [active, pending, revoked] = rows();
    expect(active.slice(0, 3)).toEqual([
      'Tavoli Facili',
      'INTEGRATORS.PERMISSION.TABLEBILLS_READ.LABEL, INTEGRATORS.PERMISSION.TABLEPAYMENTS_READ.LABEL',
      'INTEGRATOR_GRANTS.ALL_PLACES',
    ]);
    expect(active[3]).toBe('ROLE.SA');
    expect(active[4]).toBe('INTEGRATOR_GRANTS.STATUS.ACTIVE');
    expect(active[5]).toContain('2026');
    expect(active[6]).toContain('2026');
    expect(pending[2]).toBe('INTEGRATOR_GRANTS.PLACES_COUNT {"count":2}');
    expect(pending[3]).toBe('ROLE.PSA INTEGRATOR_GRANTS.ON_BEHALF');
    expect(pending[4]).toContain('INTEGRATOR_GRANTS.STATUS.ACTIVE');
    expect(pending[4]).toContain('INTEGRATOR_GRANTS.PENDING');
    expect(active[4]).not.toContain('INTEGRATOR_GRANTS.PENDING');
    expect(revoked[4]).toBe('INTEGRATOR_GRANTS.STATUS.REVOKED');
    expect(revoked[6]).toContain('INTEGRATOR_GRANTS.REVOKED_ON');
    expect(revoked[6]).toContain('2026');
  });

  it('tells the administrator how many changes made on its behalf are still to be seen', async () => {
    const { root, load } = await render();
    await load([ACTIVE, PENDING]);
    expect(root.querySelector('p.notice[role=status]')!.textContent).toContain(
      'INTEGRATOR_GRANTS.PENDING_NOTICE {"count":1}',
    );
  });

  it('shows no notice to the administrator when nothing is pending', async () => {
    const { root, load } = await render();
    await load([ACTIVE]);
    expect(root.querySelector('p.notice')).toBeNull();
  });

  it.each(['PSA', 'D'] as const)('shows %s no pending badge, notice or filter', async (role) => {
    const { root, load, rows, field } = await render({ role, groupId: null });
    await load([PENDING]);
    expect(root.querySelector('p.notice')).toBeNull();
    expect(rows()[0][3]).toBe('ROLE.PSA INTEGRATOR_GRANTS.ON_BEHALF');
    expect(rows()[0][4]).toBe('INTEGRATOR_GRANTS.STATUS.ACTIVE');
    expect(rows()[0][4]).not.toContain('PENDING');
    expect(() => field(root, 'INTEGRATOR_GRANTS.FILTER.ONLY_PENDING')).toThrow();
  });

  it('shows the empty state', async () => {
    const { root, load } = await render();
    await load([]);
    expect(root.textContent).toContain('INTEGRATOR_GRANTS.EMPTY');
  });

  it('shows a failure and reads again on retry', async () => {
    const { root, view, reads, click, rows } = await render();
    reads()[0].flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.API.FORBIDDEN');
    expect(root.querySelector('fc-data-table')).toBeNull();
    await click(root.querySelector('fc-error-state button'));
    reads()[0].flush(page([ACTIVE]));
    await view();
    expect(rows()).toHaveLength(1);
  });

  it('reports a failure that is not from the API generically', async () => {
    const { root, view, reads } = await render({}, { raw: true });
    reads()[0].flush('x', { status: 500, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });
});

describe('GroupIntegratorGrants: filters and paging', () => {
  it('filters by status and forgets the filter when cleared or unknown', async () => {
    const { root, field, load, reads, view } = await render();
    await load([ACTIVE]);
    const select = field(root, 'INTEGRATOR_GRANTS.FILTER.STATUS') as unknown as HTMLSelectElement;
    select.value = 'revoked';
    select.dispatchEvent(new Event('change'));
    await view();
    let [request] = reads();
    expect(request.request.params.get('status')).toBe('revoked');
    request.flush(page([REVOKED]));
    await view();
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await view();
    [request] = reads();
    expect(request.request.params.has('status')).toBe(false);
    request.flush(page([ACTIVE]));
    await view();
  });

  it('shows only the changes still to be seen on request of the administrator', async () => {
    const { root, field, load, reads, view } = await render();
    await load([ACTIVE, PENDING]);
    const box = field(root, 'INTEGRATOR_GRANTS.FILTER.ONLY_PENDING');
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await view();
    const [request] = reads();
    expect(request.request.params.get('pendingAcknowledgement')).toBe('true');
    request.flush(page([PENDING]));
    await view();
  });

  it('opens on the changes still to be seen when the page is asked so, for the administrator only', async () => {
    const { root, field, load } = await render({}, { pending: 'true' });
    const request = await load([PENDING]);
    expect(request.request.params.get('pendingAcknowledgement')).toBe('true');
    expect(field(root, 'INTEGRATOR_GRANTS.FILTER.ONLY_PENDING').checked).toBe(true);
  });

  it('ignores the request to open on the pending changes for who cannot see them', async () => {
    const { load } = await render({ role: 'PSA', groupId: null }, { pending: 'true' });
    const request = await load([ACTIVE]);
    expect(request.request.params.has('pendingAcknowledgement')).toBe(false);
  });

  it('ignores any other value of the page parameter', async () => {
    const { load } = await render({}, { pending: 'no' });
    const request = await load([ACTIVE]);
    expect(request.request.params.has('pendingAcknowledgement')).toBe(false);
  });

  it('pages with the cursor, back and with another page size', async () => {
    const { root, load, reads, click, button, view, field } = await render();
    await load([ACTIVE], 'c2');
    await click(button('PAGINATION.NEXT'));
    let [request] = reads();
    expect(request.request.params.get('cursor')).toBe('c2');
    request.flush(page([PENDING], 'c3'));
    await view();
    await click(button('PAGINATION.NEXT'));
    [request] = reads();
    expect(request.request.params.get('cursor')).toBe('c3');
    request.flush(page([REVOKED]));
    await view();
    await click(button('PAGINATION.PREVIOUS'));
    [request] = reads();
    expect(request.request.params.get('cursor')).toBe('c2');
    request.flush(page([PENDING], 'c3'));
    await view();
    await click(button('PAGINATION.PREVIOUS'));
    [request] = reads();
    expect(request.request.params.has('cursor')).toBe(false);
    request.flush(page([ACTIVE], 'c2'));
    await view();
    const size = field(root, 'PAGINATION.PER_PAGE') as unknown as HTMLSelectElement;
    size.value = '50';
    size.dispatchEvent(new Event('change'));
    await view();
    [request] = reads();
    expect(request.request.params.get('limit')).toBe('50');
    expect(request.request.params.has('cursor')).toBe(false);
    request.flush(page([ACTIVE]));
    await view();
  });
});

describe('GroupIntegratorGrants: dismissing', () => {
  it('does not submit the filters form', async () => {
    const { root, load, view } = await render();
    await load([ACTIVE]);
    const event = new Event('submit', { cancelable: true, bubbles: true });
    root.querySelector('form.filters')!.dispatchEvent(event);
    await view();
    expect(event.defaultPrevented).toBe(true);
  });

  it('follows the native dialogs when the user dismisses them', async () => {
    const { root, load, view, click, button, byLabel, dialog } = await render();
    await load([ACTIVE]);
    await click(button('INTEGRATOR_GRANTS.NEW'));
    backend()
      .expectOne((r) => r.url === AVAILABLE_URL)
      .flush(page([fakeAvailable()]));
    await view();
    const editor = dialog('INTEGRATOR_GRANTS.FORM.NEW_TITLE');
    expect(editor.hasAttribute('open')).toBe(true);
    editor.dispatchEvent(new Event('close'));
    await view();
    expect(editor.hasAttribute('open')).toBe(false);
    await click(byLabel('INTEGRATOR_GRANTS.REVOKE_LABEL', 'Tavoli Facili'));
    const revoke = dialog('INTEGRATOR_GRANTS.REVOKE_TITLE');
    expect(revoke.hasAttribute('open')).toBe(true);
    revoke.dispatchEvent(new Event('close'));
    await view();
    expect(root.querySelectorAll('dialog[open]')).toHaveLength(0);
  });

  it('closes the editor with the Cancel of the form', async () => {
    const { load, view, click, button, dialog } = await render();
    await load([ACTIVE]);
    await click(button('INTEGRATOR_GRANTS.NEW'));
    backend()
      .expectOne((r) => r.url === AVAILABLE_URL)
      .flush(page([fakeAvailable()]));
    await view();
    const editor = dialog('INTEGRATOR_GRANTS.FORM.NEW_TITLE');
    await click(button('COMMON.CANCEL', editor));
    expect(editor.hasAttribute('open')).toBe(false);
  });
});

describe('GroupIntegratorGrants: actions of a row', () => {
  const labels = ['EDIT_LABEL', 'REVOKE_LABEL', 'ACKNOWLEDGE_LABEL'].map(
    (name) => `INTEGRATOR_GRANTS.${name}`,
  );

  it('lets who manages edit and revoke an active grant, and the administrator acknowledge a pending one', async () => {
    const { byLabel, load, root } = await render();
    await load([ACTIVE, PENDING, REVOKED]);
    const [edit, revoke, acknowledge] = labels;
    expect(byLabel(edit, 'Tavoli Facili')).not.toBeNull();
    expect(byLabel(revoke, 'Tavoli Facili')).not.toBeNull();
    expect(byLabel(acknowledge, 'Tavoli Facili')).toBeNull();
    expect(byLabel(edit, 'Solo Conti')).not.toBeNull();
    expect(byLabel(acknowledge, 'Solo Conti')).not.toBeNull();
    expect(byLabel(edit, 'Vecchio')).toBeNull();
    expect(byLabel(revoke, 'Vecchio')).toBeNull();
    expect(byLabel(acknowledge, 'Vecchio')).toBeNull();
    expect(root.querySelectorAll('fc-actions-menu')).toHaveLength(2);
    expect(root.textContent).toContain('INTEGRATOR_GRANTS.NEW');
  });

  it('offers only the acknowledgement to who reads but cannot manage', async () => {
    const { byLabel, load, button } = await render({ permissions: ['integratorGrants:read'] });
    await load([ACTIVE, PENDING]);
    const [edit, revoke, acknowledge] = labels;
    expect(button('INTEGRATOR_GRANTS.NEW')).toBeUndefined();
    expect(byLabel(edit, 'Solo Conti')).toBeNull();
    expect(byLabel(revoke, 'Solo Conti')).toBeNull();
    expect(byLabel(acknowledge, 'Solo Conti')).not.toBeNull();
    expect(byLabel(edit, 'Tavoli Facili')).toBeNull();
  });

  it('offers nothing to a dealer who reads only', async () => {
    const { root, load } = await render({
      role: 'D',
      groupId: null,
      permissions: ['integratorGrants:read'],
    });
    await load([ACTIVE, PENDING]);
    expect(root.querySelector('fc-actions-menu')).toBeNull();
  });

  it('lets PSA and dealers edit and revoke but never acknowledge', async () => {
    const { byLabel, load } = await render({ role: 'PSA', groupId: null });
    await load([PENDING]);
    expect(byLabel(labels[0], 'Solo Conti')).not.toBeNull();
    expect(byLabel(labels[1], 'Solo Conti')).not.toBeNull();
    expect(byLabel(labels[2], 'Solo Conti')).toBeNull();
  });
});

describe('GroupIntegratorGrants: acknowledgement', () => {
  const ACK = `${URL}/g2/acknowledgement`;

  it('confirms the change and reads the list again', async () => {
    const { byLabel, load, click, view, reads, toasts } = await render();
    await load([PENDING]);
    await click(byLabel('INTEGRATOR_GRANTS.ACKNOWLEDGE_LABEL', 'Solo Conti'));
    const request = backend().expectOne(ACK);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({});
    request.flush({ data: fakeGrant({ ...PENDING, acknowledgedAt: '2026-11-21T10:00:00.000Z' }) });
    await view();
    expect(toasts()).toEqual([['success', 'INTEGRATOR_GRANTS.ACKNOWLEDGED']]);
    reads()[0].flush(page([]));
    await view();
  });

  it('shows the failure and reads the list again anyway', async () => {
    const { byLabel, load, click, view, reads, toasts } = await render();
    await load([PENDING]);
    await click(byLabel('INTEGRATOR_GRANTS.ACKNOWLEDGE_LABEL', 'Solo Conti'));
    backend()
      .expectOne(ACK)
      .flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await view();
    expect(toasts()).toEqual([['error', 'INTEGRATORS.ERROR.FORBIDDEN']]);
    reads()[0].flush(page([PENDING]));
    await view();
  });
});

describe('GroupIntegratorGrants: creation and modification', () => {
  const FULL: AvailableIntegrator = fakeAvailable();
  const posts = () => backend().match((r) => r.method === 'POST' && r.url === URL);

  async function open(profile: Partial<Profile> = {}, raw = false) {
    const view = await render(profile, { raw });
    await view.load([ACTIVE]);
    return view;
  }
  const answerAvailable = async (
    view: { view: () => Promise<void> },
    items: AvailableIntegrator[] = [FULL],
  ) => {
    backend()
      .expectOne((r) => r.url === AVAILABLE_URL)
      .flush(page(items));
    await view.view();
  };

  it('reads the integrators on offer only when the dialog is opened', async () => {
    const view = await open();
    backend().expectNone((r) => r.url === AVAILABLE_URL);
    await view.click(view.button('INTEGRATOR_GRANTS.NEW'));
    const request = backend().expectOne((r) => r.url === AVAILABLE_URL);
    expect(request.request.params.get('limit')).toBe('100');
    expect(view.dialog('INTEGRATOR_GRANTS.FORM.NEW_TITLE').textContent).toContain('COMMON.LOADING');
    request.flush(page([FULL]));
    await view.view();
    expect(view.dialog('INTEGRATOR_GRANTS.FORM.NEW_TITLE').querySelector('form')).not.toBeNull();
  });

  it('says so when the integrators cannot be read', async () => {
    const view = await open();
    await view.click(view.button('INTEGRATOR_GRANTS.NEW'));
    backend()
      .expectOne((r) => r.url === AVAILABLE_URL)
      .flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view.view();
    const dialog = view.dialog('INTEGRATOR_GRANTS.FORM.NEW_TITLE');
    expect(dialog.querySelector('[role=alert]')!.textContent).toContain(
      'INTEGRATOR_GRANTS.AVAILABLE_ERROR',
    );
    expect(dialog.querySelector('form')).toBeNull();
    expect((view.fixture.componentInstance as unknown as { available(): unknown[] }).available()).toEqual([]);
  });

  async function fillAndSubmit(view: Awaited<ReturnType<typeof open>>) {
    const dialog = view.dialog('INTEGRATOR_GRANTS.FORM.NEW_TITLE');
    const select = view.field(dialog, 'INTEGRATOR_GRANTS.FORM.INTEGRATOR') as unknown as HTMLSelectElement;
    select.value = FULL.id;
    select.dispatchEvent(new Event('change'));
    await view.view();
    const box = view.field(dialog, 'INTEGRATORS.PERMISSION.TABLEBILLS_READ.LABEL');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await view.view();
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view.view();
    return dialog;
  }

  it('creates a grant, closes the dialog, tells the user and reads the list again', async () => {
    const view = await open();
    await view.click(view.button('INTEGRATOR_GRANTS.NEW'));
    await answerAvailable(view);
    const dialog = await fillAndSubmit(view);
    const [post] = posts();
    expect(post.request.body).toEqual({
      integratorId: FULL.id,
      permissions: ['tableBills:read'],
      placeIds: null,
    });
    post.flush({ data: ACTIVE }, { status: 201, statusText: 'Created' });
    await view.view();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(view.toasts()).toEqual([['success', 'INTEGRATOR_GRANTS.SAVED']]);
    await view.load([ACTIVE]);
  });

  it('sends the password of PSA and dealers, who act on behalf of the customer', async () => {
    const view = await open({ role: 'D', groupId: null });
    await view.click(view.button('INTEGRATOR_GRANTS.NEW'));
    await answerAvailable(view);
    const dialog = view.dialog('INTEGRATOR_GRANTS.FORM.NEW_TITLE');
    expect(dialog.textContent).toContain('INTEGRATOR_GRANTS.FORM.ON_BEHALF');
    const password = view.field(dialog, 'INTEGRATORS.FORM.PASSWORD');
    password.value = 'Secret-1234';
    password.dispatchEvent(new Event('input'));
    await view.view();
    await fillAndSubmit(view);
    const [post] = posts();
    expect(post.request.body).toEqual({
      integratorId: FULL.id,
      permissions: ['tableBills:read'],
      placeIds: null,
      password: 'Secret-1234',
    });
    post.flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await view.view();
    expect(view.dialog('INTEGRATOR_GRANTS.FORM.NEW_TITLE').textContent).toContain(
      'INTEGRATORS.ERROR.FORBIDDEN',
    );
    expect(view.toasts()).toEqual([]);
  });

  it('keeps the dialog open and shows the errors of the server in the form', async () => {
    const view = await open();
    await view.click(view.button('INTEGRATOR_GRANTS.NEW'));
    await answerAvailable(view);
    const dialog = await fillAndSubmit(view);
    posts()[0].flush(errorBody('VALIDATION_ERROR', [{ field: 'integratorId', issue: 'taken' }]), {
      status: 422,
      statusText: 'x',
    });
    await view.view();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('INTEGRATOR_GRANTS.ERROR.TAKEN');
    expect(view.toasts()).toEqual([]);
    // Reopening starts without the previous error.
    dialog.close();
    await view.view();
    await view.click(view.button('INTEGRATOR_GRANTS.NEW'));
    await answerAvailable(view);
    expect(view.dialog('INTEGRATOR_GRANTS.FORM.NEW_TITLE').textContent).not.toContain(
      'INTEGRATOR_GRANTS.ERROR.TAKEN',
    );
  });

  it('shows a failure that is not from the API as an unexpected error', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = await open({}, true);
    await view.click(view.button('INTEGRATOR_GRANTS.NEW'));
    await answerAvailable(view);
    const dialog = await fillAndSubmit(view);
    posts()[0].flush('x', { status: 500, statusText: 'x' });
    await view.view();
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(dialog.querySelector('fc-form-error')).not.toBeNull();
    expect(dialog.hasAttribute('open')).toBe(true);
  });

  it('does nothing on a page that is gone when the creation ends', async () => {
    const view = await open();
    await view.click(view.button('INTEGRATOR_GRANTS.NEW'));
    await answerAvailable(view);
    await fillAndSubmit(view);
    const [post] = posts();
    view.fixture.destroy();
    post.flush({ data: ACTIVE }, { status: 201, statusText: 'Created' });
    await settle();
    expect(view.toasts()).toEqual([]);
  });

  describe('modification', () => {
    async function openEdit(profile: Partial<Profile> = {}) {
      const view = await open(profile);
      await view.click(view.byLabel('INTEGRATOR_GRANTS.EDIT_LABEL', 'Tavoli Facili'));
      await answerAvailable(view);
      const dialog = view.dialog('INTEGRATOR_GRANTS.FORM.EDIT_TITLE');
      const tick = async () => {
        const box = view.field(dialog, 'INTEGRATORS.PERMISSION.TABLEPAYMENTS_WRITE.LABEL');
        box.checked = true;
        box.dispatchEvent(new Event('change'));
        await view.view();
        dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
        await view.view();
      };
      return { ...view, dialog, tick };
    }
    const patch = () => backend().match((r) => r.method === 'PATCH' && r.url === `${URL}/g1`);

    it('opens the grant with its integrator fixed and sends only the changes', async () => {
      const { dialog, tick, view, toasts, load } = await openEdit();
      expect(dialog.querySelector('strong')!.textContent).toBe('Tavoli Facili');
      await tick();
      const [request] = patch();
      expect(request.request.body).toEqual({
        permissions: ['tableBills:read', 'tablePayments:read', 'tablePayments:write'],
      });
      request.flush({ data: ACTIVE });
      await view();
      expect(dialog.hasAttribute('open')).toBe(false);
      expect(toasts()).toEqual([['success', 'INTEGRATOR_GRANTS.SAVED']]);
      await load([ACTIVE]);
    });

    it.each(['CONFLICT', 'NOT_FOUND'])(
      'reads the list again when the grant changed under the user (%s)',
      async (code) => {
        const { dialog, tick, view, reads } = await openEdit();
        await tick();
        patch()[0].flush(errorBody(code), { status: code === 'CONFLICT' ? 409 : 404, statusText: 'x' });
        await view();
        expect(dialog.hasAttribute('open')).toBe(true);
        reads()[0].flush(page([ACTIVE]));
        await view();
      },
    );

    it('does not read the list again for a plain validation error', async () => {
      const { dialog, tick, view, reads } = await openEdit();
      await tick();
      patch()[0].flush(
        errorBody('VALIDATION_ERROR', [{ field: 'permissions.2', issue: 'notAllowed' }]),
        { status: 422, statusText: 'x' },
      );
      await view();
      expect(reads()).toHaveLength(0);
      expect(dialog.textContent).toContain('INTEGRATOR_GRANTS.ERROR.NOT_ALLOWED');
    });
  });
});

describe('GroupIntegratorGrants: revocation', () => {
  const REVOKE = `${URL}/g1/revoke`;
  const TITLE = 'INTEGRATOR_GRANTS.REVOKE_TITLE';

  async function ask(profile: Partial<Profile> = {}) {
    const view = await render(profile);
    await view.load([ACTIVE]);
    await view.click(view.byLabel('INTEGRATOR_GRANTS.REVOKE_LABEL', 'Tavoli Facili'));
    const dialog = view.dialog(TITLE);
    const confirm = async () => {
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await view.view();
    };
    return { ...view, dialog, confirm };
  }

  it('asks the administrator to confirm, with no password, and revokes with an empty body', async () => {
    const { dialog, confirm, view, toasts, reads } = await ask();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('INTEGRATOR_GRANTS.REVOKE_MESSAGE {"name":"Tavoli Facili"}');
    expect(dialog.querySelector('input[type=password]')).toBeNull();
    await confirm();
    const request = backend().expectOne(REVOKE);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({});
    request.flush({ data: fakeGrant({ status: 'revoked' }) });
    await view();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(toasts()).toEqual([['success', 'INTEGRATOR_GRANTS.REVOKED']]);
    reads()[0].flush(page([REVOKED]));
    await view();
  });

  it.each(['PSA', 'D'] as const)('asks %s for the password and sends it', async (role) => {
    const { dialog, confirm, view, field, reads } = await ask({ role, groupId: null });
    expect(dialog.textContent).toContain(
      'INTEGRATOR_GRANTS.REVOKE_MESSAGE_ON_BEHALF {"name":"Tavoli Facili"}',
    );
    await confirm();
    backend().expectNone(REVOKE);
    const password = field(dialog, 'PASSWORD_DIALOG.PASSWORD');
    password.value = 'Secret-1234';
    password.dispatchEvent(new Event('input'));
    await view();
    await confirm();
    const request = backend().expectOne(REVOKE);
    expect(request.request.body).toEqual({ password: 'Secret-1234' });
    request.flush({ data: fakeGrant({ status: 'revoked' }) });
    await view();
    reads()[0].flush(page([]));
    await view();
  });

  it('shows a refused password under the field and keeps the dialog open', async () => {
    const { dialog, confirm, view, field, toasts } = await ask({ role: 'PSA', groupId: null });
    const password = field(dialog, 'PASSWORD_DIALOG.PASSWORD');
    password.value = 'Wrong-1234';
    password.dispatchEvent(new Event('input'));
    await view();
    await confirm();
    backend().expectOne(REVOKE).flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await view();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.querySelector('fc-form-error')).toBeNull();
    expect(dialog.textContent).toContain('INTEGRATORS.ERROR.FORBIDDEN');
    expect(toasts()).toEqual([]);
  });

  it('shows any other failure in the dialog as a failure of the operation', async () => {
    const { dialog, confirm, view, reads } = await ask();
    await confirm();
    backend().expectOne(REVOKE).flush(errorBody('CONFLICT'), { status: 409, statusText: 'x' });
    await view();
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.querySelector('fc-form-error')!.textContent).toContain(
      'INTEGRATORS.ERROR.CONFLICT',
    );
    // The next attempt starts clean.
    await confirm();
    backend().expectOne(REVOKE).flush({ data: fakeGrant({ status: 'revoked' }) });
    await view();
    expect(dialog.hasAttribute('open')).toBe(false);
    reads()[0].flush(page([]));
    await view();
  });
});
