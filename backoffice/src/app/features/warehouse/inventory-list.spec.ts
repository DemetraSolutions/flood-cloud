import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { fakeApiError, fakeSetup } from '../../../testing/warehouse';
import { fakeSession } from '../../../testing/warehouse-inventory';
import { ApiPage } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { InventoryApi } from './inventory-api';
import { InventoryList } from './inventory-list';
import { InventorySession } from './inventory.types';
import { WarehouseApi } from './warehouse-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const STORAGE = '665f1c2e9b1d4a0012ab3601';
const routes: Route[] = [
  { path: 'groups/:groupId/warehouse/inventories', component: InventoryList },
  { path: 'groups/:groupId/warehouse/inventories/new', children: [] },
  { path: 'groups/:groupId/warehouse/inventories/:inventoryId', children: [] },
];
const page = (data: InventorySession[], next: string | null = null): ApiPage<InventorySession> => ({ data, page: { limit: 25, next } });

interface Options {
  permissions?: string[];
  rows?: InventorySession[];
  next?: string | null;
  failList?: boolean | Error;
  failSetup?: boolean;
}

async function render(url = '', options: Options = {}) {
  TestBed.configureTestingModule({ providers: [provideRouter(routes, withComponentInputBinding())] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const list = vi
    .spyOn(TestBed.inject(InventoryApi), 'list')
    .mockImplementation(() => (options.failList !== undefined && options.failList !== false ? Promise.reject(options.failList === true ? fakeApiError(500, 'INTERNAL_ERROR') : options.failList) : Promise.resolve(page(options.rows ?? [fakeSession()], options.next ?? null))));
  vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() => (options.failSetup === true ? Promise.reject(fakeApiError(422, 'VALIDATION_ERROR')) : Promise.resolve(fakeSetup())));
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? ['warehouse:read'] });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/warehouse/inventories${url}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    for (let i = 0; i < 3; i++) {
      await settle();
      harness.detectChanges();
    }
  };
  await view();
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  return { harness, root, view, list, button, control, router: TestBed.inject(Router) };
}

describe('InventoryList', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('lists the sessions with state, place, storage and progress', async () => {
    const { root, list } = await render();
    expect(list).toHaveBeenCalledWith(GROUP, { limit: 25 });
    const cells = [...root.querySelectorAll('tbody tr th, tbody tr td')].map((cell) => cell.textContent?.trim());
    expect(cells).toContain('Inventario di dicembre');
    expect(cells).toContain('WAREHOUSE.INVENTORY.STATE.OPEN');
    expect(cells).toContain('Bar Centrale');
    expect(cells).toContain('Cucina');
    expect(cells).toContain('3 / 10');
    expect(root.querySelector('tbody a')?.getAttribute('href')).toBe(`/groups/${GROUP}/warehouse/inventories/${fakeSession().id}`);
  });

  it('shows a dash for a progress without perimeter and for a place that is unknown, and marks a blind count', async () => {
    const { root } = await render('', { rows: [fakeSession({ placeId: 'x', blind: true, progress: { ...fakeSession().progress, perimeter: null } })] });
    const cells = [...root.querySelectorAll('tbody tr th, tbody tr td')].map((cell) => cell.textContent?.trim());
    expect(cells).toContain('3 / —');
    expect(cells.filter((cell) => cell === '—').length).toBe(2);
    expect(root.textContent).toContain('WAREHOUSE.INVENTORY.BLIND');
  });

  it('shows a dash, not a zero, for a count the list does not carry', async () => {
    const { root } = await render('', { rows: [fakeSession({ state: 'confirmed', progress: { ...fakeSession().progress, counted: null, withDifference: null } })] });
    const cells = [...root.querySelectorAll('tbody tr th, tbody tr td')].map((cell) => cell.textContent?.trim());
    expect(cells).toContain('— / 10');
  });

  it('never asks for a storage without its point of sale (the server answers 422)', async () => {
    const { list, control } = await render(`?storageId=${STORAGE}`);
    expect(list).toHaveBeenCalledWith(GROUP, { limit: 25 });
    expect(control('WAREHOUSE.INVENTORY.FILTER.STORAGE').disabled).toBe(true);
  });

  it('still lists when the setup cannot be read', async () => {
    const { root } = await render('', { failSetup: true });
    expect(root.querySelectorAll('tbody tr').length).toBe(1);
  });

  it('shows the empty state', async () => {
    const { root } = await render('', { rows: [] });
    expect(root.textContent).toContain('WAREHOUSE.INVENTORY.EMPTY');
  });

  it('shows the error and reads again on retry', async () => {
    const { root, list, view, button } = await render('', { failList: true });
    expect(root.textContent).toContain('WAREHOUSE.INVENTORY.LOAD_ERROR');
    list.mockClear();
    button('COMMON.RETRY').click();
    await view();
    expect(list).toHaveBeenCalled();
  });

  it('says the generic message for an error that is not the server\'s', async () => {
    const { root } = await render('', { failList: new Error('boom') });
    expect(root.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  it('filters by storage', async () => {
    const { control, view, router } = await render(`?placeId=${BAR}`);
    const storage = control('WAREHOUSE.INVENTORY.FILTER.STORAGE');
    storage.value = STORAGE;
    storage.dispatchEvent(new Event('change'));
    await view();
    expect(router.url).toContain(`storageId=${STORAGE}`);
  });

  it('shows the add button only to who may write', async () => {
    expect((await render()).root.querySelector('a[href$="/inventories/new"]')).toBeNull();
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    expect((await render('', { permissions: ['warehouse:read', 'warehouse:write'] })).root.querySelector('a[href$="/inventories/new"]')).not.toBeNull();
  });

  it('reads again on refresh', async () => {
    const { list, view, button } = await render();
    list.mockClear();
    button('WAREHOUSE.REFRESH').click();
    await view();
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('asks for the filters of the URL and drops the invalid ones', async () => {
    const { list, control } = await render(`?state=open&placeId=${BAR}&storageId=${STORAGE}&limit=50`);
    expect(list).toHaveBeenCalledWith(GROUP, { state: 'open', placeId: BAR, storageId: STORAGE, limit: 50 });
    expect(control('WAREHOUSE.INVENTORY.FILTER.STATE').value).toBe('open');
    expect([...control('WAREHOUSE.INVENTORY.FILTER.STORAGE').options].map((o) => o.textContent?.trim())).toEqual(['WAREHOUSE.INVENTORY.FILTER.ALL', 'Cucina', 'Cantina']);
    TestBed.resetTestingModule();
    document.body.replaceChildren();
    const other = await render('?state=bad&placeId=x&storageId=y&limit=7');
    expect(other.list).toHaveBeenCalledWith(GROUP, { limit: 25 });
    expect(other.control('WAREHOUSE.INVENTORY.FILTER.STORAGE').disabled).toBe(true);
  });

  it('puts the filters in the URL, clearing the storage with the place and the cursor', async () => {
    const { control, view, router } = await render(`?placeId=${BAR}&storageId=${STORAGE}&cursor=c1`);
    const state = control('WAREHOUSE.INVENTORY.FILTER.STATE');
    state.value = 'failed';
    state.dispatchEvent(new Event('change'));
    await view();
    expect(router.url).toBe(`/groups/${GROUP}/warehouse/inventories?placeId=${BAR}&storageId=${STORAGE}&state=failed`);
    const place = control('WAREHOUSE.INVENTORY.FILTER.PLACE');
    place.value = '';
    place.dispatchEvent(new Event('change'));
    await view();
    expect(router.url).toBe(`/groups/${GROUP}/warehouse/inventories?state=failed`);
  });

  it('pages forward and back with the cursor, and changes the page size', async () => {
    const { button, view, router, list } = await render('', { next: 'c2' });
    button('PAGINATION.NEXT').click();
    await view();
    expect(router.url).toContain('cursor=c2');
    expect(list).toHaveBeenLastCalledWith(GROUP, { limit: 25, cursor: 'c2' });
    button('PAGINATION.PREVIOUS').click();
    await view();
    expect(router.url).not.toContain('cursor');
    const size = document.querySelector<HTMLSelectElement>('fc-cursor-paginator select')!;
    size.value = '50';
    size.dispatchEvent(new Event('change'));
    await view();
    expect(router.url).toContain('limit=50');
  });
});
