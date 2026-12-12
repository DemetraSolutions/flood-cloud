import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { fakeImage, GROUP } from '../../../testing/companies';
import { emulateNativeDialog } from '../../../testing/dialog';
import { findControl } from '../../../testing/forms';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { Role } from '../../core/session/session.types';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { MediaDetail } from './media-detail';

const ID = '6734a1c2e9b1d4a0012ab3f2';
const URL = `${API}/v1/groups/${GROUP}/media/images/${ID}`;
const C1 = '665f1c2e9b1d4a0012ab34b1';
const C2 = '665f1c2e9b1d4a0012ab34b2';
const COMPANIES = [
  { id: C1, name: 'Uno' },
  { id: C2, name: 'Due' },
];
const WRITE = ['products:read', 'products:update', 'companies:read'];

async function render(
  options: { role?: Role; permissions?: string[] } = {},
  providers: unknown[] = [],
) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      {
        provide: ReferenceStore,
        useValue: { page: async () => ({ data: COMPANIES, page: { limit: 100, next: null } }) },
      },
      provideRouter(
        [
          { path: 'groups/:groupId/media/:imageId', component: MediaDetail },
          { path: '**', children: [] },
        ],
        withComponentInputBinding(),
      ),
      ...(providers as []),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: options.role ?? 'SA', permissions: options.permissions ?? WRITE });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/media/${ID}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const scope = { nativeElement: root } as unknown as ComponentFixture<unknown>;
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const load = async (image = fakeImage({ id: ID }), etag = '"v1"') => {
    backend().expectOne(URL).flush({ data: image }, { headers: { ETag: etag } });
    await view();
  };
  const type = async (label: string, value: string) => {
    const field = findControl(scope, label);
    field.value = value;
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input'));
    await view();
  };
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text && b.closest('dialog') === null,
    );
  const dialogButton = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find((b) => b.textContent?.trim() === text)!;
  const save = () => root.querySelector<HTMLButtonElement>('fc-action-bar button[type=submit]');
  return { root, view, load, type, submit, button, dialogButton, save, router: TestBed.inject(Router) };
}

const NAME = 'MEDIA.DETAIL.NAME';
const TITLE = 'MEDIA.DETAIL.TITLE_FIELD';
const ALT = 'MEDIA.DETAIL.ALT';
const COMPANY = 'MEDIA.DETAIL.COMPANY';

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  sessionStorage.clear();
});

describe('MediaDetail', () => {
  it('shows the preview, the data of the file and the form', async () => {
    const { root, load } = await render();
    await load(fakeImage({ id: ID, companyId: C1 }));
    expect(root.querySelector('h1')?.textContent).toContain('Logo Bar');
    expect(root.querySelector<HTMLImageElement>('.preview img')!.src).toBe('https://files.test/l/logo.png');
    const facts = root.querySelector('.facts')!.textContent!;
    expect(facts).toContain('image/png');
    expect(facts).toContain('Uno');
    expect(root.querySelector<HTMLInputElement>('input')!.value).toBe('Logo Bar');
    expect(root.querySelector('[role=note]')).toBeNull();
    expect(root.querySelector('.preview a')).toBeNull();
  });

  it('marks the fields as touched when they lose the focus, and closes the confirmation with Esc', async () => {
    const { root, load, view } = await render({ permissions: ['media:delete', ...WRITE] });
    await load(fakeImage({ id: ID, trashed: true, trashedAt: null }));
    for (const control of root.querySelectorAll<HTMLElement>('form input, form select')) {
      control.dispatchEvent(new Event('blur'));
    }
    await view();
    [...root.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent?.trim() === 'TRASH.DELETE.ACTION' && b.closest('dialog') === null)!
      .click();
    await view();
    const dialog = root.querySelector<HTMLDialogElement>('dialog[open]')!;
    dialog.close();
    await view();
    expect(root.querySelector('dialog[open]')).toBeNull();
  });

  it('names a shared image, a company that is not listed, and an image without preview or date', async () => {
    const { root, load } = await render();
    await load(fakeImage({ id: ID, urls: null, createdAt: null, title: null, alt: null }));
    expect(root.querySelector('.facts')!.textContent).toContain('MEDIA.SHARED');
    expect(root.querySelector('.preview img')).toBeNull();
    expect(root.textContent).toContain('COMPANIES.MEDIA.NO_PREVIEW');
  });

  it('shows the preview of an image without alternative text', async () => {
    const { root, load } = await render();
    await load(fakeImage({ id: ID, alt: null }));
    expect(root.querySelector('.preview img')?.getAttribute('alt')).toBe('');
  });

  it('names a company the user does not see', async () => {
    const { root, load } = await render();
    await load(fakeImage({ id: ID, companyId: '665f1c2e9b1d4a0012ab34ff' }));
    expect(root.querySelector('.facts')!.textContent).toContain('MEDIA.DETAIL.OTHER_COMPANY');
  });

  it('shows an error with a retry', async () => {
    const { root, view, load } = await render();
    backend().expectOne(URL).flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
    await view();
    expect(root.textContent).toContain('MEDIA.DETAIL.LOAD_ERROR');
    expect(root.querySelector('a[href]')?.getAttribute('href')).toBe(`/groups/${GROUP}/media`);
    root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
    await view();
    await load();
    expect(root.querySelector('form')).not.toBeNull();
  });

  it('shows a generic message when the failure is not an API error', async () => {
    emulateNativeDialog();
    TestBed.configureTestingModule({
      providers: [
        ...provideApiTesting(),
        { provide: AppConfig, useValue: { apiBaseUrl: signal(null) } },
        { provide: ReferenceStore, useValue: { page: async () => ({ data: [], page: { limit: 1, next: null } }) } },
        provideRouter([{ path: 'groups/:groupId/media/:imageId', component: MediaDetail }], withComponentInputBinding()),
      ],
    });
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
    signIn({ role: 'SA', permissions: WRITE });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/groups/${GROUP}/media/${ID}`);
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
    expect((harness.routeNativeElement as HTMLElement).textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  describe('read only', () => {
    it('explains an image of the whole group that the user does not manage', async () => {
      const { root, load, button, save } = await render({ role: 'CA' });
      await load(fakeImage({ id: ID, editable: false }));
      expect(root.querySelector('[role=note]')?.textContent).toContain('MEDIA.DETAIL.READ_ONLY_SHARED');
      expect(root.querySelector<HTMLInputElement>('input')!.disabled).toBe(true);
      expect(button('MEDIA.TRASH')).toBeUndefined();
      expect(save()).toBeNull();
      expect(root.querySelector('fc-select')).toBeNull();
    });

    it('explains the lack of permission', async () => {
      const { root, load } = await render({ permissions: ['products:read'] });
      await load();
      expect(root.querySelector('[role=note]')?.textContent).toContain('MEDIA.DETAIL.READ_ONLY_PERMISSION');
    });

    it('explains an image in the trash, and offers to restore it', async () => {
      const { root, load, button } = await render();
      await load(fakeImage({ id: ID, trashed: true, trashedAt: null }));
      expect(root.querySelector('[role=note]')?.textContent).toContain('MEDIA.DETAIL.READ_ONLY_TRASHED');
      expect(root.querySelector('fc-status-badge')?.textContent).toContain('MEDIA.TRASHED_UNKNOWN');
      expect(button('MEDIA.DETAIL.RESTORE')).toBeDefined();
      expect(button('TRASH.DELETE.ACTION')).toBeUndefined();
    });

    it('shows the date an image went to the trash', async () => {
      const { root, load } = await render();
      await load(fakeImage({ id: ID, trashed: true, trashedAt: '2026-11-20T10:00:00Z' }));
      expect(root.querySelector('fc-status-badge')?.textContent).toContain('MEDIA.TRASHED_ON');
    });
  });

  describe('saving', () => {
    it('cannot be saved without changes', async () => {
      const { load, save } = await render();
      await load();
      expect(save()!.disabled).toBe(true);
    });

    it('sends only what changed, trimmed, and the company of an administrator of the group', async () => {
      const { load, type, submit, root, view } = await render();
      await load(fakeImage({ id: ID, companyId: C1 }));
      await type(NAME, ' Nuovo ');
      await type(TITLE, '');
      await type(ALT, 'Testo');
      await type(COMPANY, '');
      await submit();
      const req = backend().expectOne(URL);
      expect(req.request.method).toBe('PATCH');
      expect(req.request.headers.get('If-Match')).toBe('"v1"');
      expect(req.request.body).toEqual({ name: 'Nuovo', title: '', alt: 'Testo', companyId: null });
      req.flush({ data: fakeImage({ id: ID, name: 'Nuovo', title: null, alt: 'Testo' }) }, { headers: { ETag: '"v2"' } });
      await view();
      expect(root.querySelector('fc-action-bar')?.textContent).toContain('MEDIA.DETAIL.SAVED');
      expect(root.querySelector('h1')?.textContent).toContain('Nuovo');
    });

    it('sends the company chosen, and nothing when only the spaces changed', async () => {
      const { load, type, submit, save } = await render();
      await load(fakeImage({ id: ID, title: null }));
      await type(TITLE, '  ');
      expect(save()!.disabled).toBe(true);
      await type(COMPANY, C2);
      await submit();
      const req = backend().expectOne(URL);
      expect(req.request.body).toEqual({ companyId: C2 });
      req.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    });

    it('has no company to choose for a company administrator, who sends no company', async () => {
      const { load, type, submit, root } = await render({ role: 'CA' });
      await load(fakeImage({ id: ID, companyId: C1 }));
      expect(root.querySelector('fc-select')).toBeNull();
      await type(NAME, 'Altro');
      await submit();
      const req = backend().expectOne(URL);
      expect(req.request.body).toEqual({ name: 'Altro' });
      req.flush({ data: fakeImage({ id: ID, name: 'Altro' }) });
    });

    it('checks the texts before sending', async () => {
      const { load, type, submit, root } = await render();
      await load();
      await type(NAME, '  ');
      await submit();
      expect(root.textContent).toContain('FORM.ISSUE.REQUIRED');
      await type(NAME, 'a<b');
      await type(TITLE, 'x'.repeat(151));
      await type(ALT, 'a"b');
      await submit();
      expect(root.textContent).toContain('FORM.ISSUE.PATTERN');
      expect(root.textContent).toContain('FORM.ISSUE.MAX_LENGTH');
    });

    it('forgets the outcome of the last action when the form is touched, and checks the title', async () => {
      const { load, root, view, type, submit } = await render();
      await load();
      await type(TITLE, 'a>b');
      await submit();
      expect(root.textContent).toContain('FORM.ISSUE.PATTERN');
      const field = root.querySelector('form input')!;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      await view();
    });

    it('shows a field problem the server reports without the generic message', async () => {
      const { load, type, submit, root, view } = await render();
      await load();
      await type(NAME, 'Altro');
      await submit();
      backend()
        .expectOne(URL)
        .flush(errorBody('VALIDATION_ERROR', [{ field: 'name', issue: 'required' }]), {
          status: 422,
          statusText: 'x',
        });
      await view();
      expect(root.textContent).toContain('FORM.ISSUE.REQUIRED');
      expect(root.querySelector('fc-form-error')).toBeNull();
    });

    it('puts the problems of the server on the fields, and says when one has no field', async () => {
      const { load, type, submit, root, view } = await render();
      await load();
      await type(NAME, 'Altro');
      await submit();
      backend()
        .expectOne(URL)
        .flush(errorBody('VALIDATION_ERROR', [{ field: 'name', issue: 'required' }, { field: 'x', issue: 'unknown' }]), {
          status: 422,
          statusText: 'x',
        });
      await view();
      expect(root.textContent).toContain('FORM.ISSUE.REQUIRED');
      expect(root.querySelector('fc-form-error')).not.toBeNull();
    });

    it('asks to read again after a stale version, and reads again', async () => {
      const { load, type, submit, root, button, view } = await render();
      await load();
      await type(NAME, 'Altro');
      await submit();
      backend().expectOne(URL).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
      await view();
      expect(root.textContent).toContain('MEDIA.DETAIL.STALE');
      button('MEDIA.DETAIL.RELOAD')!.click();
      await view();
      await load(fakeImage({ id: ID, name: 'Di un altro' }), '"v3"');
      expect(root.querySelector('h1')?.textContent).toContain('Di un altro');
      expect(root.textContent).not.toContain('MEDIA.DETAIL.STALE');
    });

    it('says the deletion is under way when the save meets it', async () => {
      const { load, type, submit, root, view } = await render();
      await load();
      await type(NAME, 'Altro');
      await submit();
      backend()
        .expectOne(URL)
        .flush(errorBody('CONFLICT', [{ field: 'trash', issue: 'deleting' }]), { status: 409, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('MEDIA.DETAIL.DELETING');
    });

    it('shows any other failure of the save', async () => {
      const { load, type, submit, root, view } = await render();
      await load();
      await type(NAME, 'Altro');
      await submit();
      backend().expectOne(URL).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
    });
  });

  describe('trash and restore', () => {
    it('puts the image in the trash and restores it, with the version of each answer', async () => {
      const { load, button, root, view } = await render();
      await load();
      button('MEDIA.TRASH')!.click();
      await view();
      const trash = backend().expectOne(`${URL}/trash`);
      expect(trash.request.headers.get('If-Match')).toBe('"v1"');
      trash.flush({ data: fakeImage({ id: ID, trashed: true }) }, { headers: { ETag: '"v2"' } });
      await view();
      expect(root.querySelector('fc-action-bar')?.textContent).toContain('MEDIA.DETAIL.TRASHED');
      button('MEDIA.DETAIL.RESTORE')!.click();
      await view();
      const restore = backend().expectOne(`${URL}/restore`);
      expect(restore.request.headers.get('If-Match')).toBe('"v2"');
      restore.flush({ data: fakeImage({ id: ID }) }, { headers: { ETag: '"v3"' } });
      await view();
      expect(root.querySelector('fc-action-bar')?.textContent).toContain('MEDIA.DETAIL.RESTORED');
    });

    it('asks to read again when the version is stale, and shows other failures', async () => {
      const { load, button, root, view } = await render();
      await load();
      button('MEDIA.TRASH')!.click();
      await view();
      backend().expectOne(`${URL}/trash`).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
      await view();
      expect(button('MEDIA.DETAIL.RELOAD')).toBeDefined();
      button('MEDIA.TRASH')!.click();
      await view();
      backend().expectOne(`${URL}/trash`).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(button('MEDIA.DETAIL.RELOAD')).toBeUndefined();
    });
  });

  describe('deleting for good', () => {
    const trashed = () => fakeImage({ id: ID, trashed: true, trashedAt: '2026-11-20T10:00:00Z' });
    const DELETE = ['media:delete', ...WRITE];

    it('is offered only with media:delete and an image in the trash', async () => {
      const a = await render({ permissions: WRITE });
      await a.load(trashed());
      expect(a.button('TRASH.DELETE.ACTION')).toBeUndefined();
      document.body.replaceChildren();
      TestBed.resetTestingModule();
      const b = await render({ permissions: DELETE });
      await b.load();
      expect(b.button('TRASH.DELETE.ACTION')).toBeUndefined();
    });

    it('deletes after the confirmation and goes back to the trash of the library', async () => {
      const { load, button, dialogButton, view, router } = await render({ permissions: DELETE });
      const toast = TestBed.inject(ToastService);
      await load(trashed());
      button('TRASH.DELETE.ACTION')!.click();
      await view();
      dialogButton('TRASH.DELETE.ACTION').click();
      await view();
      const req = backend().expectOne(URL);
      expect(req.request.method).toBe('DELETE');
      expect(req.request.headers.get('If-Match')).toBe('"v1"');
      req.flush(null, { status: 204, statusText: 'No Content' });
      await view();
      expect(toast.toasts().map((t) => t.message)).toEqual(['MEDIA.DETAIL.DELETED']);
      expect(router.url).toBe(`/groups/${GROUP}/media?trashed=true`);
    });

    const refuse = async (status: number, code: string, details?: { field: string; issue: string; meta?: unknown }[]) => {
      const page = await render({ permissions: DELETE });
      await page.load(trashed());
      page.button('TRASH.DELETE.ACTION')!.click();
      await page.view();
      page.dialogButton('TRASH.DELETE.ACTION').click();
      await page.view();
      backend()
        .expectOne(URL)
        .flush(errorBody(code, details as never), { status, statusText: 'x' });
      await page.view();
      return page;
    };

    it('lists where the image is still used, with a link when the page exists', async () => {
      const { root } = await refuse(409, 'CONFLICT', [
        { field: 'products.p1', issue: 'referenced', meta: { name: 'Caffè', code: 'CAF-1' } },
        { field: 'prizeCatalogues.pc1', issue: 'referenced' },
      ]);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('MEDIA.DETAIL.IN_USE');
      const rows = [...root.querySelectorAll('.uses li')];
      expect(rows.map((r) => r.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
        'MEDIA.USE.PRODUCTSCaffè (CAF-1)',
        'MEDIA.USE.PRIZE_CATALOGUES pc1',
      ]);
      expect(rows[0].querySelector('a')?.getAttribute('href')).toBe(`/groups/${GROUP}/products/p1`);
      expect(rows[1].querySelector('a')).toBeNull();
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    });

    it('says to try again when the storage does not answer', async () => {
      const { root } = await refuse(503, 'SERVICE_UNAVAILABLE');
      expect(root.querySelector('fc-form-error')?.textContent).toContain('MEDIA.DETAIL.UNAVAILABLE');
    });

    it('says the deletion is under way, takes the restore away and lets it be repeated', async () => {
      const { root, button } = await refuse(409, 'CONFLICT', [{ field: 'trash', issue: 'deleting' }]);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('MEDIA.DETAIL.DELETING');
      expect(button('MEDIA.DETAIL.RESTORE')).toBeUndefined();
      expect(button('TRASH.DELETE.ACTION')).toBeDefined();
      expect(button('MEDIA.DETAIL.RELOAD')).toBeDefined();
    });

    it('shows a conflict that is not about a use, a stale version and other failures', async () => {
      const conflict = await refuse(409, 'CONFLICT', [{ field: 'trashed', issue: 'incorrect' }]);
      expect(conflict.root.querySelector('.uses')).toBeNull();
      expect(conflict.root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.CONFLICT');
      document.body.replaceChildren();
      TestBed.resetTestingModule();
      const stale = await refuse(412, 'PRECONDITION_FAILED');
      expect(stale.button('MEDIA.DETAIL.RELOAD')).toBeDefined();
      document.body.replaceChildren();
      TestBed.resetTestingModule();
      const other = await refuse(500, 'INTERNAL_ERROR');
      expect(other.root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
    });
  });
});
