import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { fakeImage, GROUP } from '../../../testing/companies';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { Role } from '../../core/session/session.types';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { MediaPage } from './media-page';

const LIST = `${API}/v1/groups/${GROUP}/media/images`;
const C1 = '665f1c2e9b1d4a0012ab34b1';
const C2 = '665f1c2e9b1d4a0012ab34b2';
const COMPANIES = [
  { id: C1, name: 'Uno' },
  { id: C2, name: 'Due' },
];
const PAGE = (data: unknown[], next: string | null = null) => ({ data, page: { limit: 50, next } });
const img = (id: string, extra = {}) => fakeImage({ id, name: `Img ${id}`, ...extra });

async function render(
  url = `/groups/${GROUP}/media`,
  options: { role?: Role; permissions?: string[]; companies?: { id: string; name: string }[] } = {},
) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      {
        provide: ReferenceStore,
        useValue: {
          page: async () => ({ data: options.companies ?? COMPANIES, page: { limit: 100, next: null } }),
        },
      },
      provideRouter([{ path: 'groups/:groupId/media', component: MediaPage }, { path: '**', children: [] }], withComponentInputBinding()),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({
    role: options.role ?? 'SA',
    permissions: options.permissions ?? ['products:read', 'products:update', 'companies:read'],
  });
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
  await view();
  const list = (params: Record<string, string | null> = {}) =>
    backend().expectOne((r) => {
      if (r.method !== 'GET' || r.url !== LIST) {
        return false;
      }
      return Object.entries(params).every(([key, value]) =>
        value === null ? !r.params.has(key) : r.params.get(key) === value,
      );
    });
  const load = async (data: unknown[], next: string | null = null, params: Record<string, string | null> = {}) => {
    list(params).flush(PAGE(data, next));
    await view();
  };
  const router = TestBed.inject(Router);
  const go = async (url2: string) => {
    await router.navigateByUrl(url2);
    await view();
  };
  const choose = async (label: string, value: string) => {
    const select = [...root.querySelectorAll('fc-select')]
      .find((s) => s.querySelector('label')?.textContent?.includes(label))!
      .querySelector('select')!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await view();
  };
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>('input.pick')];
  return { root, view, list, load, go, choose, button, boxes, router };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  sessionStorage.clear();
});

describe('MediaPage', () => {
  it('lists the most recent images of the group with their thumbnails, owners and badges', async () => {
    const { root, load } = await render();
    await load(
      [
        img('a', { companyId: C1 }),
        img('b', { editable: false }),
        img('c', { urls: null, createdAt: null }),
        img('d', { companyId: '665f1c2e9b1d4a0012ab34ff' }),
      ],
      null,
      { limit: '50', sort: '-createdAt', q: null, cursor: null, companyId: null, trashed: null },
    );
    const cards = [...root.querySelectorAll('.card')];
    expect(cards).toHaveLength(4);
    expect(cards[0].querySelector<HTMLImageElement>('img')!.src).toBe('https://files.test/s/logo.png');
    expect(cards[0].textContent).toContain('Uno');
    expect(cards[1].textContent).toContain('MEDIA.SHARED');
    expect(cards[1].textContent).toContain('MEDIA.READ_ONLY');
    expect(cards[2].textContent).toContain('COMPANIES.MEDIA.NO_PREVIEW');
    expect(cards[3].textContent).not.toContain('Uno');
    expect(cards[0].querySelector('a.name')?.getAttribute('href')).toBe(`/groups/${GROUP}/media/a`);
    // The image the user does not manage cannot be selected.
    expect(cards.map((c) => c.querySelector('input.pick') !== null)).toEqual([true, false, true, true]);
  });

  it('offers no upload and no selection without the permission to change images', async () => {
    const { root, load, button } = await render(undefined, { permissions: ['products:read'] });
    await load([img('a')]);
    expect(button('MEDIA.UPLOAD.OPEN')).toBeUndefined();
    expect(root.querySelector('.bulk')).toBeNull();
    expect(root.querySelector('fc-media-upload-dialog')).toBeNull();
  });

  it('lets companies:update alone change images and hides the company filter without companies', async () => {
    const { root, load, button } = await render(undefined, {
      permissions: ['companies:read', 'companies:update'],
      companies: [{ id: C1, name: 'Uno' }],
    });
    await load([img('a')]);
    expect(button('MEDIA.UPLOAD.OPEN')).toBeDefined();
    expect(root.textContent).not.toContain('MEDIA.FILTER.COMPANY');
  });

  it('shows the company filter only to who sees several companies', async () => {
    const { root, load } = await render();
    await load([img('a')]);
    expect(root.textContent).toContain('MEDIA.FILTER.COMPANY');
  });

  it('says so when the library is empty and when the filters find nothing', async () => {
    const { root, load, go, view } = await render();
    await load([]);
    expect(root.textContent).toContain('MEDIA.EMPTY_MESSAGE');
    await go(`/groups/${GROUP}/media?q=zzz`);
    await load([], null, { q: 'zzz' });
    expect(root.textContent).toContain('MEDIA.EMPTY_FILTERED_MESSAGE');
    await view();
  });

  it('does not submit the form of the filters', async () => {
    const { root, load } = await render();
    await load([]);
    const submit = new Event('submit', { cancelable: true });
    root.querySelector('form.filters')!.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
  });

  it('shows a skeleton while it loads', async () => {
    const { root, load } = await render();
    expect(root.querySelector('fc-skeleton')).not.toBeNull();
    await load([]);
  });

  it('shows an error with a retry, and a generic one when the failure is not an API error', async () => {
    const { root, list, load, view } = await render();
    list().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    expect(root.textContent).toContain('MEDIA.LOAD_ERROR');
    expect(root.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
    root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
    await view();
    await load([]);
  });

  it('shows a generic message when the failure is not an API error', async () => {
    emulateNativeDialog();
    TestBed.configureTestingModule({
      providers: [
        ...provideApiTesting(),
        { provide: AppConfig, useValue: { apiBaseUrl: signal(null) } },
        { provide: ReferenceStore, useValue: { page: async () => ({ data: [], page: { limit: 1, next: null } }) } },
        provideRouter([{ path: 'groups/:groupId/media', component: MediaPage }], withComponentInputBinding()),
      ],
    });
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
    signIn({ role: 'SA', permissions: ['products:read'] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/groups/${GROUP}/media`);
    await settle();
    harness.detectChanges();
    expect((harness.routeNativeElement as HTMLElement).textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  it('reads the filters from the URL and ignores what is not valid', async () => {
    const { root, load } = await render(
      `/groups/${GROUP}/media?q=%20logo%20&sort=name&limit=24&cursor=c1&companyId=${C2}&trashed=true`,
    );
    await load([img('a', { trashed: true, trashedAt: '2026-11-20T10:00:00Z' }), img('b', { trashed: true })], null, {
      q: 'logo',
      sort: 'name',
      limit: '24',
      cursor: 'c1',
      companyId: C2,
      trashed: 'true',
    });
    expect(root.textContent).toContain('MEDIA.TRASH_HINT');
    expect(root.textContent).toContain('MEDIA.TRASHED_ON');
    expect(root.textContent).toContain('MEDIA.TRASHED_UNKNOWN');
    // An image in the trash is not selected.
    expect(root.querySelector('input.pick')).toBeNull();
  });

  it('falls back to the defaults for a sort, a size or a company that does not exist', async () => {
    const { load } = await render(`/groups/${GROUP}/media?sort=zz&limit=7&companyId=nope`);
    await load([], null, { sort: '-createdAt', limit: '50', companyId: null });
  });

  it('changes the sort, the company filter, the view and the page size in the URL, from the first page', async () => {
    const { load, choose, router, root, view } = await render(`/groups/${GROUP}/media?cursor=c1`);
    await load([img('a')], 'c2');
    await choose('MEDIA.FILTER.SORT', 'name');
    await load([img('a')], null, { sort: 'name', cursor: null });
    await choose('MEDIA.FILTER.SORT', '-createdAt');
    await load([img('a')], null, { sort: '-createdAt' });
    await choose('MEDIA.FILTER.COMPANY', C2);
    await load([img('a')], null, { companyId: C2 });
    await choose('MEDIA.FILTER.COMPANY', '');
    await load([img('a')], null, { companyId: null });
    await choose('MEDIA.FILTER.VIEW', 'trash');
    await load([], null, { trashed: 'true' });
    await choose('MEDIA.FILTER.VIEW', 'active');
    await load([img('a')], null, { trashed: null });
    const size = root.querySelector<HTMLSelectElement>('fc-cursor-paginator select')!;
    size.value = '24';
    size.dispatchEvent(new Event('change'));
    await view();
    await load([img('a')], null, { limit: '24' });
    expect(router.url).toContain('limit=24');
    const back = root.querySelector<HTMLSelectElement>('fc-cursor-paginator select')!;
    back.value = '50';
    back.dispatchEvent(new Event('change'));
    await view();
    await load([img('a')], null, { limit: '50' });
    expect(router.url).not.toContain('limit');
  });

  it('searches after the user stops typing, and clears the search', async () => {
    const { load, root, router, view } = await render();
    await load([img('a')]);
    const search = root.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = ' logo ';
    search.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 350));
    await view();
    await load([img('a')], null, { q: 'logo' });
    search.value = '';
    search.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 350));
    await view();
    await load([img('a')], null, { q: null });
    expect(router.url).not.toContain('q=');
  });

  it('pages forward and back with the cursor', async () => {
    const { load, root, view } = await render();
    await load([img('a')], 'c2');
    const [previous, next] = [...root.querySelectorAll<HTMLButtonElement>('fc-cursor-paginator button')];
    expect(previous.disabled).toBe(true);
    next.click();
    await view();
    await load([img('b')], null, { cursor: 'c2' });
    previous.click();
    await view();
    await load([img('a')], 'c2', { cursor: null });
  });

  it('selects images, all of them, and puts them in the trash, reporting what was skipped', async () => {
    const { load, boxes, root, button, view } = await render();
    await load([img('a'), img('b'), img('c', { editable: false })]);
    expect(button('MEDIA.TRASH')).toBeUndefined();
    boxes()[0].click();
    await view();
    expect(root.querySelector('.bulk [role=status]')?.textContent).toContain('"count":1');
    boxes()[0].click();
    await view();
    expect(button('MEDIA.TRASH')).toBeUndefined();
    const all = root.querySelector<HTMLInputElement>('.bulk fc-checkbox input')!;
    all.click();
    await view();
    expect(boxes().every((box) => box.checked)).toBe(true);
    button('MEDIA.TRASH')!.click();
    await view();
    const req = backend().expectOne(`${LIST}/trash`);
    expect(req.request.body).toEqual({ ids: ['a', 'b'] });
    req.flush({
      data: { results: [{ id: 'a', outcome: 'trashed' }, { id: 'b', outcome: 'skipped', issue: 'conflict' }] },
    });
    await view();
    expect(root.querySelector('dialog[open]')?.textContent).toContain('MEDIA.TRASH_ISSUE.CONFLICT');
    await load([img('b')]);
    all.click();
    await view();
    all.click();
    await view();
    expect(boxes().some((box) => box.checked)).toBe(false);
  });

  it('shows the failure of the bulk trash as a message', async () => {
    const { load, root, button, view } = await render();
    const toast = TestBed.inject(ToastService);
    await load([img('a')]);
    root.querySelector<HTMLInputElement>('.bulk fc-checkbox input')!.click();
    await view();
    button('MEDIA.TRASH')!.click();
    await view();
    backend().expectOne(`${LIST}/trash`).flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
    await view();
    expect(toast.toasts()).toHaveLength(1);
    expect(button('MEDIA.TRASH')!.disabled).toBe(false);
  });

  it('closes the upload dialog and the summary when they are dismissed', async () => {
    const { load, root, button, view } = await render();
    await load([img('a')]);
    button('MEDIA.UPLOAD.OPEN')!.click();
    await view();
    root.querySelector<HTMLDialogElement>('dialog[open]')!.close();
    await view();
    expect(root.querySelector('dialog[open]')).toBeNull();
    root.querySelector<HTMLInputElement>('.bulk fc-checkbox input')!.click();
    await view();
    button('MEDIA.TRASH')!.click();
    await view();
    backend()
      .expectOne(`${LIST}/trash`)
      .flush({ data: { results: [{ id: 'a', outcome: 'trashed' }] } });
    await view();
    root.querySelector<HTMLDialogElement>('dialog[open]')!.close();
    await view();
    expect(root.querySelector('dialog[open]')).toBeNull();
    await load([]);
  });

  describe('upload', () => {
    const upload = async (r: Awaited<ReturnType<typeof render>>) => {
      r.button('MEDIA.UPLOAD.OPEN')!.click();
      await r.view();
      const input = r.root.querySelector<HTMLInputElement>('input[type=file]')!;
      const file = new File(['x'], 'a.png', { type: 'image/png' });
      Object.defineProperty(input, 'files', { configurable: true, value: { item: () => file, length: 1 } });
      input.dispatchEvent(new Event('change'));
      await r.view();
      r.root.querySelector<HTMLButtonElement>('dialog footer button:last-of-type')!.click();
      await r.view();
      backend()
        .expectOne((req) => req.method === 'POST')
        .flush({ data: fakeImage() }, { status: 201, statusText: 'Created' });
      await r.view();
    };

    it('reads the first page again after an upload on the first page', async () => {
      const r = await render();
      await r.load([img('a')]);
      await upload(r);
      await r.load([img('z'), img('a')]);
      expect(r.root.querySelectorAll('.card')).toHaveLength(2);
    });

    it('goes back to the most recent images after an upload from another sort or page', async () => {
      const r = await render(`/groups/${GROUP}/media?sort=name&cursor=c1&trashed=true`);
      await r.load([img('a')]);
      await upload(r);
      await r.load([img('z')], null, { sort: '-createdAt', cursor: null, trashed: null });
      expect(r.router.url).toBe(`/groups/${GROUP}/media`);
    });
  });
});
