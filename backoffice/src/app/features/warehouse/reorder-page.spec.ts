import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { signIn } from '../../../testing/session';
import { fakeApiError, fakeSetup } from '../../../testing/warehouse';
import { fakeReorderRow } from '../../../testing/warehouse-reorder';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { InventoryApi } from './inventory-api';
import { ReorderApi } from './reorder-api';
import { ReorderPage } from './reorder-page';
import { ReorderRow } from './reorder.types';
import { WarehouseApi } from './warehouse-api';
import { ListNavigation } from '../../shared/util/list-navigation';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PLACE = '665f1c2e9b1d4a0012ab3a01';
const STORAGE = '665f1c2e9b1d4a0012ab3b01';
const SUPPLIER = '665f1c2e9b1d4a0012ab3c01';
const CATEGORY = '665f1c2e9b1d4a0012ab3d01';

interface Options {
  rows?: ReorderRow[];
  next?: string | null;
  permissions?: string[];
  query?: Record<string, string>;
  fail?: Error;
  setupFail?: Error;
  currencyFails?: boolean;
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? ['warehouse:read', 'documents:read', 'documents:write', 'products:read'] });
  const api = TestBed.inject(ReorderApi);
  const proposals = vi.spyOn(api, 'proposals').mockImplementation(() => (options.fail === undefined ? Promise.resolve({ data: options.rows ?? [], page: { limit: 50, next: options.next ?? null } }) : Promise.reject(options.fail)));
  const createOrder = vi.spyOn(api, 'createOrder').mockResolvedValue({ id: 'd1', number: 7, displayNumber: null });
  vi.spyOn(TestBed.inject(InventoryApi), 'currency').mockImplementation(() => (options.currencyFails === true ? Promise.reject(new Error('x')) : Promise.resolve('EUR')));
  vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() => (options.setupFail === undefined ? Promise.resolve(fakeSetup()) : Promise.reject(options.setupFail)));
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({ data: [{ id: SUPPLIER, name: 'Fornitore Uno' }], page: { limit: 25, next: null } } as never);
  vi.spyOn(TestBed.inject(ReferenceApi), 'lookupNames').mockResolvedValue({ [SUPPLIER]: 'Fornitore Uno', [CATEGORY]: 'Bevande' });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(ReorderPage);
  fixture.componentRef.setInput('groupId', GROUP);
  const query = options.query ?? { placeId: PLACE, storageId: STORAGE };
  for (const [name, value] of Object.entries(query)) {
    fixture.componentRef.setInput(name, value);
  }
  const view = async () => {
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 0));
      fixture.detectChanges();
    }
  };
  fixture.detectChanges();
  await view();
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.includes(text));
  const page = fixture.componentInstance as unknown as Record<string, (...args: never[]) => unknown>;
  return { fixture, root, view, proposals, createOrder, navigate, lookup, button, page };
}

const two = () => [
  fakeReorderRow({ productId: 'a1', name: 'Birra', quantity: 22 }),
  fakeReorderRow({ productId: 'a2', name: 'Vino', quantity: 5, supplier: { ...fakeReorderRow().supplier!, price: null } }),
  fakeReorderRow({ productId: 'b1', name: 'Acqua', code: null, max: null, supplier: { ...fakeReorderRow().supplier!, contactId: 's2', name: null } }),
  fakeReorderRow({ productId: 'n1', name: null, code: 'X9', supplier: null }),
];

describe('ReorderPage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('asks to choose a storage first and does not read', async () => {
    const { root, proposals } = await render({ query: {} });
    expect(root.textContent).toContain('WAREHOUSE.REORDER.CHOOSE_STORAGE');
    expect(proposals).not.toHaveBeenCalled();
  });

  it('ignores malformed ids in the URL', async () => {
    const { proposals } = await render({ query: { placeId: 'x', storageId: STORAGE, supplierId: 'y', categoryId: 'z' } });
    expect(proposals).not.toHaveBeenCalled();
  });

  it('reads with the filters and the page size', async () => {
    const { proposals } = await render({ query: { placeId: PLACE, storageId: STORAGE, supplierId: SUPPLIER, categoryId: CATEGORY, limit: '100', cursor: 'c1' } });
    expect(proposals).toHaveBeenCalledWith(GROUP, { placeId: PLACE, storageId: STORAGE, supplierId: SUPPLIER, categoryId: CATEGORY, limit: 100, cursor: 'c1' });
  });

  it('uses the default size for an unknown one', async () => {
    const { proposals } = await render({ query: { placeId: PLACE, storageId: STORAGE, limit: '7' } });
    expect(proposals).toHaveBeenCalledWith(GROUP, { placeId: PLACE, storageId: STORAGE, limit: 50 });
  });

  it('says there is nothing to order', async () => {
    const { root } = await render();
    expect(root.textContent).toContain('WAREHOUSE.REORDER.EMPTY');
  });

  it('groups by supplier with the products with no supplier last and without action', async () => {
    const { root } = await render({ rows: two() });
    const headings = [...root.querySelectorAll('h2')].map((h) => h.textContent?.trim());
    expect(headings).toEqual(['Fornitore Uno', 'WAREHOUSE.REORDER.UNNAMED_SUPPLIER', 'WAREHOUSE.REORDER.NO_SUPPLIER']);
    const groups = root.querySelectorAll('section.group');
    expect(groups[2].querySelector('button')).toBeNull();
    expect(groups[2].querySelector('input')).toBeNull();
    expect(groups[2].textContent).toContain('WAREHOUSE.REORDER.NO_SUPPLIER_NOTE');
    expect(groups[2].textContent).toContain('X9');
    expect(groups[0].querySelectorAll('input.quantity').length).toBe(2);
  });

  it('only reads without documents:write', async () => {
    const { root } = await render({ rows: two(), permissions: ['warehouse:read'] });
    expect(root.querySelector('input')).toBeNull();
    expect(root.querySelector('section.group button')).toBeNull();
    expect(root.textContent).toContain('22');
    expect(root.textContent).toContain('WAREHOUSE.REORDER.NEEDS_PRODUCTS');
    expect(root.querySelector('fc-search-combobox')).toBeNull();
  });

  it('makes an order of the rows chosen, with the quantity typed, and links it', async () => {
    const { root, view, createOrder, button } = await render({ rows: two() });
    const checks = root.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]');
    expect(button('WAREHOUSE.REORDER.MAKE_ORDER')!.disabled).toBe(true);
    checks[0].click();
    const quantity = root.querySelector<HTMLInputElement>('input.quantity')!;
    quantity.value = '3,5';
    quantity.dispatchEvent(new Event('input'));
    await view();
    expect(button('MAKE_ORDER {"count":1}')!.disabled).toBe(false);
    button('MAKE_ORDER')!.click();
    await view();
    expect(createOrder).toHaveBeenCalledWith(GROUP, { placeId: PLACE, supplierId: 's1', lines: [{ productId: 'a1', quantity: 3.5 }] }, expect.any(String));
    const link = root.querySelector<HTMLAnchorElement>('ul.made a')!;
    expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/documents/supplier-orders/d1`);
    expect(link.textContent).toContain('ORDER_LINK_NUMBER');
    expect(root.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!.checked).toBe(false);
  });

  it('links an order that has a display number or none', async () => {
    const { root, view, createOrder, button } = await render({ rows: two() });
    createOrder.mockResolvedValueOnce({ id: 'd2', number: null, displayNumber: null });
    root.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!.click();
    await view();
    button('MAKE_ORDER')!.click();
    await view();
    createOrder.mockResolvedValueOnce({ id: 'd3', number: 3, displayNumber: 'A/3' });
    root.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!.click();
    await view();
    button('MAKE_ORDER')!.click();
    await view();
    const texts = [...root.querySelectorAll('ul.made a')].map((a) => a.textContent);
    expect(texts[0]).toContain('WAREHOUSE.REORDER.ORDER_LINK {');
    expect(texts[1]).toContain('"number":"A/3"');
  });

  it('shows the order made as plain text without documents:read', async () => {
    const { root, view, button } = await render({ rows: two(), permissions: ['warehouse:read', 'documents:write'] });
    root.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!.click();
    await view();
    button('MAKE_ORDER')!.click();
    await view();
    expect(root.querySelector('ul.made a')).toBeNull();
    expect(root.querySelector('ul.made li')?.textContent).toContain('ORDER_LINK_NUMBER');
  });

  it('names the products an order was refused for, keeps the choice and the quantities, and tries again with the same key', async () => {
    const { root, view, createOrder, button } = await render({ rows: two() });
    const checks = root.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]');
    checks[0].click();
    checks[1].click();
    await view();
    const quantity = root.querySelector<HTMLInputElement>('input.quantity')!;
    quantity.value = '7';
    quantity.dispatchEvent(new Event('input'));
    await view();
    createOrder.mockRejectedValueOnce(
      fakeApiError(422, 'VALIDATION_ERROR', [
        { field: 'lines.0.price', issue: 'taxMissing' },
        { field: 'lines.1.price', issue: 'priceMissing' },
      ]),
    );
    button('MAKE_ORDER {"count":2}')!.click();
    await view();
    const problems = [...root.querySelectorAll('p.problem')].map((p) => p.textContent);
    expect(problems).toEqual(['WAREHOUSE.REORDER.ERROR.TAX_MISSING {"name":"Birra"}', 'WAREHOUSE.REORDER.ERROR.PRICE_MISSING {"name":"Vino"}']);
    expect(root.querySelector<HTMLInputElement>('input.quantity')!.value).toBe('7');
    expect(root.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]')[0].checked).toBe(true);
    createOrder.mockRejectedValueOnce(fakeApiError(429, 'RATE_LIMITED', [], 40));
    button('MAKE_ORDER {"count":2}')!.click();
    await view();
    expect(root.querySelector('p.problem')?.textContent).toContain('WAREHOUSE.ERROR.RATE_LIMITED_WAIT');
    expect(createOrder.mock.calls[1][2]).toBe(createOrder.mock.calls[0][2]);
  });

  it('selects a whole supplier with the header box', async () => {
    const { root, view, button } = await render({ rows: two() });
    const all = root.querySelector<HTMLInputElement>('thead input[type="checkbox"]')!;
    all.click();
    await view();
    expect(button('MAKE_ORDER {"count":2}')).toBeDefined();
    expect(root.querySelector<HTMLInputElement>('thead input[type="checkbox"]')!.checked).toBe(true);
    root.querySelector<HTMLInputElement>('thead input[type="checkbox"]')!.click();
    await view();
    expect(button('MAKE_ORDER {"count":0}')!.disabled).toBe(true);
  });

  it('flags a quantity that is not acceptable and does not make the order', async () => {
    const { root, view, createOrder, button, page } = await render({ rows: two() });
    root.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!.click();
    const quantity = root.querySelector<HTMLInputElement>('input.quantity')!;
    quantity.value = '0';
    quantity.dispatchEvent(new Event('input'));
    await view();
    expect(quantity.getAttribute('aria-invalid')).toBe('true');
    expect(root.textContent).toContain('WAREHOUSE.REORDER.INVALID');
    expect(button('MAKE_ORDER')!.disabled).toBe(true);
    await (page['makeOrder'] as (g: unknown) => Promise<void>)({ supplierId: 's1', name: null, rows: [] });
    expect(createOrder).not.toHaveBeenCalled();
    await (page['makeOrder'] as (g: unknown) => Promise<void>)({ supplierId: null, name: null, rows: [] });
    expect(createOrder).not.toHaveBeenCalled();
  });

  it('keeps the choice across pages and shows why an order failed', async () => {
    const { root, view, createOrder, button, proposals, fixture } = await render({ rows: two(), next: 'n1' });
    root.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!.click();
    await view();
    proposals.mockResolvedValue({ data: [fakeReorderRow({ productId: 'a9', name: 'Gin' })], page: { limit: 50, next: null } });
    fixture.componentRef.setInput('cursor', 'n1');
    await view();
    root.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!.click();
    await view();
    createOrder.mockRejectedValueOnce(fakeApiError(502, 'PROVIDER_ERROR'));
    button('MAKE_ORDER {"count":2}')!.click();
    await view();
    expect(root.querySelector('p.problem')?.textContent).toContain('WAREHOUSE.REORDER.ERROR.UNCERTAIN');
    createOrder.mockResolvedValueOnce({ id: 'd1', number: 1, displayNumber: null });
    button('MAKE_ORDER {"count":2}')!.click();
    await view();
    expect(createOrder).toHaveBeenCalledTimes(2);
    expect(createOrder.mock.calls[0][2]).toBe(createOrder.mock.calls[1][2]);
    expect(root.querySelector('p.problem')).toBeNull();
  });

  it('does not make two orders at once', async () => {
    const { root, view, createOrder, button } = await render({ rows: two() });
    createOrder.mockReturnValue(new Promise(() => undefined));
    root.querySelector<HTMLInputElement>('tbody input[type="checkbox"]')!.click();
    await view();
    button('MAKE_ORDER')!.click();
    button('MAKE_ORDER')!.click();
    await view();
    expect(createOrder).toHaveBeenCalledTimes(1);
  });

  it('shows the setup error, with a message for too many places', async () => {
    const { root, fixture, view } = await render({ setupFail: fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'places', issue: 'tooMany' }]) });
    expect(root.textContent).toContain('WAREHOUSE.REORDER.TOO_MANY_PLACES');
    expect(root.querySelector('fc-storage-select')).toBeNull();
    const retry = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('COMMON.RETRY'))!;
    retry.click();
    await view();
    expect(fixture.componentInstance).toBeDefined();
  });

  it('shows the error of the proposals with a retry', async () => {
    const { root, view, proposals } = await render({ fail: fakeApiError(500, 'INTERNAL_ERROR') });
    expect(root.textContent).toContain('WAREHOUSE.REORDER.LOAD_ERROR');
    proposals.mockClear();
    [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('COMMON.RETRY'))!.click();
    await view();
    expect(proposals).toHaveBeenCalledTimes(1);
  });

  it('uses the generic message for an error that is not the server\'s', async () => {
    const { root } = await render({ fail: new Error('x'), currencyFails: true });
    expect(root.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  it('shows loading first', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
    signIn({ role: 'SA', groupId: GROUP, permissions: ['warehouse:read'] });
    vi.spyOn(TestBed.inject(ReorderApi), 'proposals').mockReturnValue(new Promise(() => undefined));
    vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockResolvedValue(fakeSetup());
    vi.spyOn(TestBed.inject(InventoryApi), 'currency').mockResolvedValue('EUR');
    const fixture = TestBed.createComponent(ReorderPage);
    fixture.componentRef.setInput('groupId', GROUP);
    fixture.componentRef.setInput('placeId', PLACE);
    fixture.componentRef.setInput('storageId', STORAGE);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('WAREHOUSE.REORDER.LOADING');
  });

  describe('the choices in the URL', () => {
    it('changes place, storage, supplier, category, size and page', async () => {
      const { page, navigate } = await render({ rows: two(), next: 'n2' });
      const call = (name: string, ...args: unknown[]) => (page[name] as (...a: unknown[]) => void)(...args);
      call('onPlace', 'p2');
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { placeId: 'p2', storageId: null, cursor: null } }));
      call('onPlace', '');
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { placeId: null, storageId: null, cursor: null } }));
      call('onStorage', 's2');
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { storageId: 's2', cursor: null } }));
      call('onStorage', '');
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { storageId: null, cursor: null } }));
      call('onSupplier', { value: 'x', label: 'X' });
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { supplierId: 'x', cursor: null } }));
      call('onSupplier', null);
      call('onCategory', { value: 'y', label: 'Y' });
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { categoryId: 'y', cursor: null } }));
      call('onCategory', null);
      call('onLimit', 100);
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { limit: '100', cursor: null } }));
      const listNav = page['listNav'] as unknown as ListNavigation;
      listNav.next('n2');
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { cursor: 'n2' } }));
      listNav.previous();
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { cursor: null } }));
    });

    it('searches suppliers and categories and names the filters chosen', async () => {
      const { page, lookup, root } = await render({ query: { placeId: PLACE, storageId: STORAGE, supplierId: SUPPLIER, categoryId: CATEGORY } });
      expect(await (page['supplierSearch'] as (t: string) => Promise<unknown>)('for')).toEqual([{ value: SUPPLIER, label: 'Fornitore Uno' }]);
      expect(await (page['categorySearch'] as (t: string) => Promise<unknown>)('bev')).toEqual([{ value: SUPPLIER, label: 'Fornitore Uno' }]);
      expect(lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { q: 'for', limit: 25 });
      expect(lookup).toHaveBeenCalledWith(GROUP, 'product-categories', { q: 'bev', limit: 25 });
      expect(root.querySelectorAll('fc-search-combobox').length).toBe(2);
    });

    it('reacts to the outputs of the components in the page', async () => {
      const { fixture, navigate, view } = await render({ rows: two(), next: 'n2' });
      const fire = (selector: string, event: string, value?: unknown) => fixture.debugElement.query(By.css(selector)).triggerEventHandler(event, value);
      fire('fc-storage-select', 'placeIdChange', 'p2');
      fire('fc-storage-select', 'storageIdChange', 's2');
      fire('fc-search-combobox', 'choice', null);
      fire('fc-cursor-paginator', 'limitChange', 25);
      fire('fc-cursor-paginator', 'nextPage', 'n2');
      fire('fc-cursor-paginator', 'previousPage');
      await view();
      expect(navigate).toHaveBeenCalledTimes(6);
      const combos = fixture.debugElement.queryAll(By.css('fc-search-combobox'));
      combos[1].triggerEventHandler('choice', null);
      expect(navigate).toHaveBeenCalledTimes(7);
    });

    it('answers for groups and rows that have nothing to choose', async () => {
      const { page } = await render();
      const none = { supplierId: null, name: null, rows: [] };
      expect((page['chosenCount'] as (g: unknown) => number)(none)).toBe(0);
      expect((page['canMake'] as (g: unknown) => boolean)(none)).toBe(false);
      expect((page['nameOf'] as (r: unknown) => string)(fakeReorderRow({ name: null, code: null }))).toBe('—');
    });

    it('uses the euro while the currency is not known', async () => {
      const { root } = await render({ rows: two(), currencyFails: true });
      expect(root.textContent).toContain('1,20');
    });

    it('reads again on refresh', async () => {
      const { button, proposals, view } = await render();
      proposals.mockClear();
      button('WAREHOUSE.REFRESH')!.click();
      await view();
      expect(proposals).toHaveBeenCalledTimes(1);
    });
  });
});
