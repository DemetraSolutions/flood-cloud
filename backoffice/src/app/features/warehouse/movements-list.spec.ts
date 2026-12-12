import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import {
  dialogButton,
  dialogText,
  manyIds,
  pageButton,
  rowBoxes,
  selectAllBox,
  selectedText,
  setChecked,
  toastMessages,
} from '../../../testing/bulk-page';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { fakeMovementRow, fakeSetup } from '../../../testing/warehouse';
import { fakeSession } from '../../../testing/warehouse-inventory';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { MovementsList } from './movements-list';
import { WarehouseApi } from './warehouse-api';
import { MovementRow, WarehouseSetup } from './warehouse.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const COMPANY_2 = '665f1c2e9b1d4a0012ab34c2';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const SUPPLIER = '665f1c2e9b1d4a0012ab34f1';
const STORAGE = '665f1c2e9b1d4a0012ab3601';
const PRODUCT = '665f1c2e9b1d4a0012ab3701';
const BASE = `${API}/v1/groups/${GROUP}`;
const LIST = `${BASE}/warehouse/movements`;
const READ = ['warehouse:read'];

const routes: Route[] = [
  { path: 'groups/:groupId/warehouse/movements', component: MovementsList },
  { path: 'groups/:groupId/warehouse/movements/new', children: [] },
  { path: 'groups/:groupId/warehouse/movements/:movementId', children: [] },
];

const page = (data: MovementRow[], next: string | null = null) => ({ data, page: { limit: 25, next } });
const instant = (day: string) => new Date(`${day}T00:00:00`).toISOString();

interface Options {
  permissions?: string[];
  noApi?: boolean;
  names?: { id: string; name: string }[];
  /** What the read of the setup does (the fake setup by default). */
  setup?: WarehouseSetup | Error;
}

async function render(url = '', options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const setup = options.setup ?? fakeSetup();
  const setupRead = vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() => (setup instanceof Error ? Promise.reject(setup) : Promise.resolve(setup)));
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({
    data: options.names ?? [{ id: SUPPLIER, name: 'Fornitore Uno' }],
    page: { limit: 25, next: null },
  });
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(false) });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/warehouse/movements${url}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const listRead = () => backend().expectOne((r) => r.url === LIST);
  const params = (request: ReturnType<typeof listRead>) => Object.fromEntries(request.request.params.keys().map((key) => [key, request.request.params.get(key)]));
  const answer = async (rows: MovementRow[], next: string | null = null) => {
    await view();
    listRead().flush(page(rows, next));
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const rowsOf = () => [...root.querySelectorAll<HTMLTableRowElement>('tbody tr')];
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  return { harness, root, router, view, answer, listRead, params, button, rowsOf, control, lookup, setupRead };
}

describe('MovementsList', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));

  afterEach(() => {
    backend().match(() => true);
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('view states', () => {
    it('shows the loading state while the list is read', async () => {
      const { view, root, listRead } = await render();
      await view();
      expect(root.querySelector('table')?.getAttribute('aria-busy')).toBe('true');
      listRead().flush(page([]));
    });

    it('shows the empty state', async () => {
      const { answer, root } = await render();
      await answer([]);
      expect(root.textContent).toContain('WAREHOUSE.MOVEMENTS.EMPTY');
      expect(root.textContent).toContain('WAREHOUSE.MOVEMENTS.EMPTY_MESSAGE');
    });

    it('shows the error with the request identifier, and reads again on retry', async () => {
      const { view, root, listRead, button, rowsOf } = await render();
      await view();
      listRead().flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-9' } });
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('WAREHOUSE.MOVEMENTS.LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(state.textContent).toContain('req-9');
      expect(root.querySelector('table')).toBeNull();
      button('COMMON.RETRY').click();
      await view();
      listRead().flush(page([fakeMovementRow()]));
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(rowsOf()).toHaveLength(1);
    });

    it('reports a failure that is not the backend one generically', async () => {
      const { view, root } = await render('', { noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('reads again with the refresh button', async () => {
      const { answer, button, listRead, view } = await render();
      await answer([fakeMovementRow()]);
      button('WAREHOUSE.REFRESH').click();
      await view();
      listRead().flush(page([]));
      await view();
    });
  });

  describe('the request', () => {
    it('asks for the last 14 days, the last day made exclusive, 25 at a time', async () => {
      const { view, listRead, params } = await render();
      await view();
      const request = listRead();
      expect(request.request.method).toBe('GET');
      expect(params(request)).toEqual({ dateFrom: instant('2026-11-21'), dateTo: instant('2026-12-05'), limit: '25', sort: '-date' });
      request.flush(page([]));
    });

    it('sends the valid filters and drops the ones that are not valid', async () => {
      const { view, listRead, params } = await render(
        `?from=2026-10-01&to=2026-10-31&type=DT&ruleId=load&companyId=${COMPANY}&placeId=${BAR}&storageId=${STORAGE}&supplierId=${SUPPLIER}&productId=${PRODUCT}&origin=manual&limit=50&cursor=c1`,
      );
      await view();
      const request = listRead();
      expect(params(request)).toEqual({
        dateFrom: instant('2026-10-01'),
        dateTo: instant('2026-11-01'),
        type: 'DT',
        ruleId: 'load',
        companyId: COMPANY,
        placeId: BAR,
        storageId: STORAGE,
        supplierId: SUPPLIER,
        productId: PRODUCT,
        origin: 'manual',
        limit: '50',
        sort: '-date',
        cursor: 'c1',
      });
      request.flush(page([]));
    });

    it('drops an invalid value and an unknown page size', async () => {
      const { view, listRead, params } = await render('?type=ZZ&origin=nope&companyId=x&limit=7');
      await view();
      const request = listRead();
      expect(params(request)).toEqual({ dateFrom: instant('2026-11-21'), dateTo: instant('2026-12-05'), limit: '25', sort: '-date' });
      request.flush(page([]));
    });

    it('does not ask for a period in the wrong order, and says so', async () => {
      const { view, root } = await render('?from=2026-03-01&to=2026-01-01');
      await view();
      backend().expectNone((r) => r.url === LIST);
      expect(root.textContent).toContain('WAREHOUSE.PERIOD.ORDER');
      expect(root.querySelector('fc-error-state')).toBeNull();
    });
  });

  describe('the rows', () => {
    it('shows a movement with its date as a link, the badges and the columns', async () => {
      const { answer, rowsOf, root } = await render('', { permissions: [...READ, 'products:read'] });
      await answer([fakeMovementRow()]);
      expect([...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual([
        'WAREHOUSE.COLUMN.DATE',
        'WAREHOUSE.COLUMN.RULE',
        'WAREHOUSE.COLUMN.TYPE',
        'WAREHOUSE.COLUMN.PLACE',
        'WAREHOUSE.COLUMN.STORAGE',
        'WAREHOUSE.COLUMN.DOCUMENT',
        'WAREHOUSE.COLUMN.DOCUMENT_DATE',
        'WAREHOUSE.COLUMN.SUPPLIER',
        'WAREHOUSE.COLUMN.ORIGIN',
        'WAREHOUSE.COLUMN.STATUS',
        'WAREHOUSE.COLUMN.LINES',
      ]);
      const row = rowsOf()[0];
      const link = row.querySelector('a')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/warehouse/movements/${fakeMovementRow().id}`);
      expect(link.getAttribute('aria-label')).toContain('WAREHOUSE.MOVEMENTS.OPEN_LABEL {"rule":"Carico da fornitore"');
      expect(row.textContent).toContain('Carico da fornitore');
      expect(row.textContent).toContain('WAREHOUSE.TYPE.L');
      expect(row.textContent).toContain('WAREHOUSE.ORIGIN.MANUAL');
      expect(row.textContent).toContain('DDT 123');
      expect(row.textContent).not.toContain('DDT 123 ·');
      expect(row.textContent).toContain('Fornitore Uno');
      expect(row.querySelectorAll('.badges fc-status-badge')).toHaveLength(0);
    });

    it('labels all eight types', async () => {
      const types = ['L', 'D', 'LC', 'DC', 'LT', 'DT', 'LP', 'DP'];
      const { answer, rowsOf } = await render();
      await answer(types.map((type, index) => fakeMovementRow({ id: `m${index}`, type })));
      expect(rowsOf().map((row) => types.find((type) => row.textContent?.includes(`WAREHOUSE.TYPE.${type}`) && !row.textContent.includes(`WAREHOUSE.TYPE.${type}`.concat('X'))))).toHaveLength(8);
      types.forEach((type, index) => expect(rowsOf()[index].querySelector('fc-status-badge')?.textContent?.trim()).toBe(`WAREHOUSE.TYPE.${type}`));
    });

    it('labels the other type and the four origins, the canceled state and the reversal', async () => {
      const { answer, rowsOf } = await render();
      await answer([
        fakeMovementRow({ id: 'a', type: null, origin: { kind: 'sale', saleId: 's', documentId: null } }),
        fakeMovementRow({ id: 'b', origin: { kind: 'document', saleId: null, documentId: 'd' }, canceled: true }),
        fakeMovementRow({ id: 'c', origin: { kind: 'legacy', saleId: null, documentId: null }, reversalOf: 'm1' }),
      ]);
      const rows = rowsOf();
      expect(rows[0].textContent).toContain('WAREHOUSE.TYPE.OTHER');
      expect(rows[0].textContent).toContain('WAREHOUSE.ORIGIN.SALE');
      expect(rows[1].textContent).toContain('WAREHOUSE.ORIGIN.DOCUMENT');
      expect(rows[1].textContent).toContain('WAREHOUSE.STATUS.CANCELED');
      expect(rows[2].textContent).toContain('WAREHOUSE.ORIGIN.LEGACY');
      expect(rows[2].textContent).toContain('WAREHOUSE.STATUS.REVERSAL');
    });

    it('shows the kind of operation instead of the synthetic rule of a movement that belongs to one', async () => {
      const { answer, rowsOf } = await render('', { permissions: [...READ, 'places:read'] });
      await answer([fakeMovementRow({ rule: { id: 'x', name: 'Default T', type: 'L', quantity: '+' }, operation: { id: 'o1', kind: 'transfer' } })]);
      expect(rowsOf()[0].textContent).toContain('WAREHOUSE.OPERATION_RULE.TRANSFER');
      expect(rowsOf()[0].textContent).not.toContain('Default T');
    });

    it('shows dashes for what a movement lacks', async () => {
      const { answer, rowsOf } = await render('', { permissions: [...READ, 'places:read'] });
      await answer([fakeMovementRow({ rule: null, placeId: null, storageId: null, supplierId: null, date: null, documentType: null, documentNumber: null, documentDate: null })]);
      const cells = [...rowsOf()[0].querySelectorAll('td')].map((td) => td.textContent?.trim());
      expect(cells.filter((text) => text === '—').length).toBeGreaterThanOrEqual(5);
    });

    it('shows the place and the storage names from the setup, and a dash for a place or storage that is unknown', async () => {
      const { answer, rowsOf, setupRead } = await render();
      await answer([
        fakeMovementRow({ placeId: BAR, storageId: STORAGE }),
        fakeMovementRow({ id: 'm2', placeId: PUB, storageId: 'other' }),
        fakeMovementRow({ id: 'm3', placeId: '665f1c2e9b1d4a0012ab34b9', storageId: STORAGE }),
      ]);
      expect(setupRead).toHaveBeenCalledTimes(1);
      expect(setupRead).toHaveBeenCalledWith(GROUP);
      expect(rowsOf()[0].textContent).toContain('Bar Centrale');
      expect(rowsOf()[0].textContent).toContain('Cucina');
      expect(rowsOf()[1].textContent).toContain('Pub Nord');
      expect(rowsOf()[1].textContent).not.toContain('Cucina');
      expect(rowsOf()[2].textContent).not.toContain('Pub Nord');
    });

    it('shows dashes for the names when the setup cannot be read', async () => {
      const { answer, rowsOf } = await render('', { setup: new Error('boom') });
      await answer([fakeMovementRow()]);
      expect(rowsOf()[0].textContent).not.toContain('Bar Centrale');
    });

    it('offers the new movement to who may write only', async () => {
      const without = await render();
      await without.answer([]);
      expect(without.root.querySelector('a[href$="/warehouse/movements/new"]')).toBeNull();
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const withWrite = await render('', { permissions: [...READ, 'warehouse:write'] });
      await withWrite.answer([]);
      expect(withWrite.root.querySelector('a[href$="/warehouse/movements/new"]')?.textContent).toContain('WAREHOUSE.NEW.ACTION');
    });
  });

  describe('selectors', () => {
    it('offers the rules, the companies and the points of sale of the setup with warehouse:read only, and no search without products:read', async () => {
      const { answer, root, control } = await render();
      await answer([]);
      const labels = [...root.querySelectorAll('label')].map((l) => l.textContent?.trim());
      expect(labels).toContain('WAREHOUSE.FILTER.RULE');
      expect(labels).toContain('WAREHOUSE.FILTER.COMPANY');
      expect([...(control('WAREHOUSE.FILTER.COMPANY') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual(['WAREHOUSE.FILTER.ALL_COMPANIES', 'Azienda Uno', 'Azienda Due']);
      expect(root.querySelector('fc-search-combobox')).toBeNull();
    });

    it('offers the rules that go with the type, and the places of the company', async () => {
      const { answer, control } = await render(`?type=D&companyId=${COMPANY}`);
      await answer([]);
      expect([...(control('WAREHOUSE.FILTER.RULE') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual(['WAREHOUSE.FILTER.ALL_RULES', 'Scarico']);
      expect([...(control('WAREHOUSE.FILTER.PLACE') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual(['WAREHOUSE.FILTER.ALL_PLACES', 'Bar Centrale']);
    });

    it('offers every place without a company, and the storages of the place chosen', async () => {
      const { answer, control } = await render(`?placeId=${BAR}`);
      await answer([]);
      expect([...(control('WAREHOUSE.FILTER.PLACE') as HTMLSelectElement).options]).toHaveLength(3);
      expect([...(control('WAREHOUSE.FILTER.STORAGE') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual(['WAREHOUSE.FILTER.ALL_STORAGES', 'Cucina', 'Cantina']);
    });

    it('offers no storage for a place the setup does not know, and no rule or company when the setup cannot be read', async () => {
      const { answer, control, root } = await render(`?placeId=${PUB.replace('b4', 'b9')}`, { setup: new Error('boom') });
      await answer([]);
      expect([...(control('WAREHOUSE.FILTER.STORAGE') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual(['WAREHOUSE.FILTER.ALL_STORAGES']);
      const labels = [...root.querySelectorAll('label')].map((l) => l.textContent?.trim());
      expect(labels).not.toContain('WAREHOUSE.FILTER.RULE');
      expect(labels).not.toContain('WAREHOUSE.FILTER.COMPANY');
    });

    it('searches the suppliers and the products, and shows the names of the ones in the address', async () => {
      const { view, listRead, root, lookup, router } = await render(`?supplierId=${SUPPLIER}&productId=${PRODUCT}`, { permissions: [...READ, 'products:read'] });
      await view();
      listRead().flush(page([]));
      await view();
      expect(lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { ids: [SUPPLIER], limit: 100 });
      expect(lookup).toHaveBeenCalledWith(GROUP, 'products', { ids: [PRODUCT], limit: 100 });
      const boxes = root.querySelectorAll<HTMLInputElement>('input[role="combobox"]');
      expect(boxes).toHaveLength(2);
      boxes[0].click();
      await view();
      expect(lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { q: '', limit: 25 });
      root.querySelector<HTMLElement>('li[role="option"]')!.click();
      await view();
      expect(router.url).toContain(`supplierId=${SUPPLIER}`);
      root.querySelectorAll<HTMLInputElement>('input[role="combobox"]')[1].click();
      await view();
      expect(lookup).toHaveBeenCalledWith(GROUP, 'products', { q: '', limit: 25 });
    });

    it('shows no name for a supplier that is not found', async () => {
      const { view, listRead, root } = await render(`?supplierId=${SUPPLIER}`, { permissions: [...READ, 'products:read'], names: [] });
      await view();
      listRead().flush(page([]));
      await view();
      expect(root.querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('');
    });
  });

  describe('filters and pagination in the address', () => {
    it('puts a chosen type in the address and starts from the first page', async () => {
      const { answer, control, router, view, listRead, params } = await render('?cursor=c1&limit=50');
      await answer([fakeMovementRow()]);
      const select = control('WAREHOUSE.FILTER.TYPE') as HTMLSelectElement;
      select.value = 'LP';
      select.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain('type=LP');
      expect(router.url).not.toContain('cursor');
      const request = listRead();
      expect(params(request)['type']).toBe('LP');
      request.flush(page([]));
      await view();
    });

    it('puts a chosen day in the address', async () => {
      const { answer, control, router, view, listRead } = await render();
      await answer([]);
      const input = control('WAREHOUSE.FILTER.FROM');
      expect(input.value).toBe('2026-11-21');
      input.value = '2026-10-01';
      input.dispatchEvent(new Event('input'));
      await view();
      expect(router.url).toContain('from=2026-10-01');
      listRead().flush(page([]));
      await view();
    });

    it('goes forward with the cursor, back to the previous page and changes the page size', async () => {
      const { answer, button, router, view, listRead, params, control } = await render();
      await answer([fakeMovementRow()], 'c1');
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(true);
      button('PAGINATION.NEXT').click();
      await view();
      expect(router.url).toContain('cursor=c1');
      const second = listRead();
      expect(params(second)['cursor']).toBe('c1');
      second.flush(page([fakeMovementRow({ id: 'm2' })], 'c2'));
      await view();
      expect(button('PAGINATION.PREVIOUS').disabled).toBe(false);
      button('PAGINATION.NEXT').click();
      await view();
      const third = listRead();
      expect(params(third)['cursor']).toBe('c2');
      third.flush(page([fakeMovementRow({ id: 'm3' })]));
      await view();
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(router.url).toContain('cursor=c1');
      listRead().flush(page([fakeMovementRow({ id: 'm2' })], 'c2'));
      await view();
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(router.url).not.toContain('cursor');
      listRead().flush(page([fakeMovementRow()], 'c1'));
      await view();
      const size = control('PAGINATION.PER_PAGE') as HTMLSelectElement;
      size.value = '50';
      size.dispatchEvent(new Event('change'));
      await view();
      expect(router.url).toContain('limit=50');
      const resized = listRead();
      expect(params(resized)['limit']).toBe('50');
      resized.flush(page([]));
      await view();
    });
  });

  describe('bulk cancellation', () => {
    const WRITE = [...READ, 'warehouse:write'];
    const CANCEL = `${LIST}/cancellation`;
    const row = (index: number, overrides: Partial<MovementRow> = {}) =>
      fakeMovementRow({ id: `665f1c2e9b1d4a0012ab35${String(index).padStart(2, '0')}`, ...overrides });
    const MANUAL = row(1);
    const SECOND = row(2, { rule: { id: 'unload', name: 'Scarico', type: 'unload', quantity: '-' } });
    const CANCELED = row(3, { canceled: true });
    const REVERSAL = row(4, { reversalOf: MANUAL.id });
    const FROM_SALE = row(5, { origin: { kind: 'sale', saleId: '665f1c2e9b1d4a0012ab3801', documentId: null } });
    const ALL = [MANUAL, SECOND, CANCELED, REVERSAL, FROM_SALE];

    it('offers a box only on the manual movements that are not canceled or reversals', async () => {
      const { answer, root, rowsOf, view } = await render('', { permissions: WRITE });
      await answer(ALL);
      expect(rowBoxes(root)).toHaveLength(2);
      expect(rowsOf().map((r) => r.querySelector('input[type="checkbox"]') !== null)).toEqual([true, true, false, false, false]);
      expect(rowBoxes(root)[0].getAttribute('aria-label')).toContain('WAREHOUSE.MOVEMENTS.SELECT_ROW');
      expect(selectedText(root)).toBeUndefined();
      expect(pageButton(root, 'WAREHOUSE.BULK.CANCEL.LABEL')).toBeUndefined();
      setChecked(rowBoxes(root)[1]);
      await view();
      expect(selectedText(root)).toBe('BULK.SELECTED {"count":1}');
      expect(pageButton(root, 'WAREHOUSE.BULK.CANCEL.LABEL')).toBeDefined();
      setChecked(rowBoxes(root)[1], false);
      await view();
      expect(selectedText(root)).toBeUndefined();
      setChecked(selectAllBox(root)!);
      await view();
      expect(rowBoxes(root).map((box) => box.checked)).toEqual([true, true]);
      expect(selectedText(root)).toBe('BULK.SELECTED {"count":2}');
      setChecked(selectAllBox(root)!, false);
      await view();
      expect(rowBoxes(root).map((box) => box.checked)).toEqual([false, false]);
    });

    it('offers no selection without the permission to write', async () => {
      const { answer, root } = await render('', { permissions: READ });
      await answer(ALL);
      expect(rowBoxes(root)).toHaveLength(0);
      expect(selectAllBox(root)).toBeNull();
      expect([...root.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).not.toContain('WAREHOUSE.COLUMN.SELECT');
    });

    it('offers no selection when no movement can be canceled', async () => {
      const { answer, root } = await render('', { permissions: WRITE });
      await answer([CANCELED, REVERSAL, FROM_SALE]);
      expect(rowBoxes(root)).toHaveLength(0);
      expect(selectAllBox(root)).toBeNull();
    });

    it('confirms, cancels the selected movements, tells what it skipped and reads the list again', async () => {
      const { answer, root, view, listRead } = await render('', { permissions: WRITE });
      await answer(ALL);
      setChecked(selectAllBox(root)!);
      await view();
      pageButton(root, 'WAREHOUSE.BULK.CANCEL.LABEL')!.click();
      await view();
      expect(dialogText(root)).toContain('WAREHOUSE.BULK.CANCEL.CONFIRM {"count":2}');
      expect(dialogText(root)).toContain('WAREHOUSE.BULK.CANCEL.NOTE');
      dialogButton(root, 'WAREHOUSE.BULK.CANCEL.LABEL')!.click();
      await settle();
      const post = backend().expectOne(CANCEL);
      expect(post.request.method).toBe('POST');
      expect(post.request.body).toEqual({ ids: [MANUAL.id, SECOND.id] });
      post.flush({
        data: {
          results: [
            { id: MANUAL.id, outcome: 'canceled' },
            { id: SECOND.id, outcome: 'skipped', issue: 'impossible' },
          ],
        },
      });
      await view();
      const summary = dialogText(root);
      expect(summary).toContain('BULK.SUMMARY.SKIPPED {"count":1}');
      expect(summary).toContain('BULK.ISSUE.IMPOSSIBLE');
      expect(summary).toContain(' · ');
      listRead().flush(page([SECOND, CANCELED]));
      await view();
      expect(selectedText(root)).toBeUndefined();
      expect(rowBoxes(root).map((box) => box.checked)).toEqual([false]);
    });

    it.each([
      ['notManual', 'BULK.ISSUE.NOT_MANUAL'],
      ['alreadyCanceled', 'BULK.ISSUE.ALREADY_CANCELED'],
    ])('names the movements skipped as %s', async (issue, text) => {
      const { answer, root, view } = await render('', { permissions: WRITE });
      await answer([MANUAL]);
      setChecked(rowBoxes(root)[0]);
      await view();
      pageButton(root, 'WAREHOUSE.BULK.CANCEL.LABEL')!.click();
      await view();
      dialogButton(root, 'WAREHOUSE.BULK.CANCEL.LABEL')!.click();
      await settle();
      backend().expectOne(CANCEL).flush({ data: { results: [{ id: MANUAL.id, outcome: 'skipped', issue }] } });
      await view();
      expect(dialogText(root)).toContain(text);
      // Nothing was canceled: the list is not read again.
      backend().expectNone((r) => r.url === LIST);
    });

    it('shows a toast when everything was canceled, in blocks of 20 movements', async () => {
      const ids = manyIds(21);
      const many = ids.map((id, index) => row(index, { id }));
      const { answer, root, view, listRead } = await render('', { permissions: WRITE });
      await answer(many);
      setChecked(selectAllBox(root)!);
      await view();
      pageButton(root, 'WAREHOUSE.BULK.CANCEL.LABEL')!.click();
      await view();
      expect(dialogText(root)).toContain('BULK.BLOCKS {"count":21,"blocks":2,"limit":20}');
      dialogButton(root, 'WAREHOUSE.BULK.CANCEL.LABEL')!.click();
      await settle();
      const first = backend().expectOne(CANCEL);
      expect(first.request.body.ids).toEqual(ids.slice(0, 20));
      first.flush({ data: { results: ids.slice(0, 20).map((id) => ({ id, outcome: 'canceled' })) } });
      await settle();
      const second = backend().expectOne(CANCEL);
      expect(second.request.body.ids).toEqual(ids.slice(20));
      second.flush({ data: { results: [{ id: ids[20], outcome: 'canceled' }] } });
      await view();
      expect(toastMessages()).toEqual(['WAREHOUSE.BULK.CANCEL.DONE {"count":21}']);
      listRead().flush(page([]));
      await view();
    });
  });

  describe('sorting', () => {
    it('asks for the order of the URL when the backend has it', async () => {
      const first = await render('?sort=-lineCount');
      await first.view();
      const request = first.listRead();
      expect(first.params(request)['sort']).toBe('-lineCount');
      request.flush(page([]));
    });

    it('ignores an order the backend does not have', async () => {
      const ctx = await render('?sort=origin');
      await ctx.view();
      const request = ctx.listRead();
      expect(ctx.params(request)['sort']).toBe('-date');
      request.flush(page([]));
    });

    it('sorts by a column, reverses on the second click and starts again from the first page', async () => {
      const { answer, root, router, view, listRead } = await render('?cursor=c1');
      await answer([fakeMovementRow()], 'c2');
      const header = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('th button.sort')].find((b) => b.textContent?.includes(text))!;
      expect(root.querySelector('th[aria-sort=descending]')?.textContent).toContain('WAREHOUSE.COLUMN.DATE');
      header('WAREHOUSE.COLUMN.LINES').click();
      await view();
      expect(router.url).toContain('sort=lineCount');
      expect(router.url).not.toContain('cursor');
      const asc = listRead();
      expect(asc.request.params.get('sort')).toBe('lineCount');
      expect(asc.request.params.has('cursor')).toBe(false);
      asc.flush(page([fakeMovementRow()]));
      await view();
      header('WAREHOUSE.COLUMN.LINES').click();
      await view();
      expect(router.url).toContain('sort=-lineCount');
      listRead().flush(page([fakeMovementRow()]));
      await view();
      header('WAREHOUSE.COLUMN.DOCUMENT_DATE').click();
      await view();
      expect(router.url).toContain('sort=documentDate');
      listRead().flush(page([fakeMovementRow()]));
      await view();
      header('WAREHOUSE.COLUMN.DOCUMENT').click();
      await view();
      expect(router.url).toContain('sort=documentNumber');
      listRead().flush(page([fakeMovementRow()]));
      await view();
    });

    it('does not suggest a period while it is bounded or the order is the date', async () => {
      const { answer, root } = await render('?sort=lineCount');
      await answer([fakeMovementRow()]);
      expect(root.querySelector('.hint[role=note]')).toBeNull();
    });

    it('suggests to set the period when another order than the date has no period', async () => {
      const INVENTORY = fakeSession().id;
      const { view, root, listRead } = await render(`?inventoryId=${INVENTORY}&sort=documentNumber`);
      await view();
      listRead().flush(page([fakeMovementRow()]));
      backend().expectOne(`${BASE}/warehouse/inventories/${INVENTORY}`).flush({ data: fakeSession() });
      await view();
      expect(root.querySelector('.hint[role=note]')?.textContent).toContain('WAREHOUSE.MOVEMENTS.SORT_PERIOD_HINT');
    });

    it('does not suggest it for the date, even with no period', async () => {
      const INVENTORY = fakeSession().id;
      const { view, root, listRead } = await render(`?inventoryId=${INVENTORY}`);
      await view();
      listRead().flush(page([fakeMovementRow()]));
      backend().expectOne(`${BASE}/warehouse/inventories/${INVENTORY}`).flush({ data: fakeSession() });
      await view();
      expect(root.querySelector('.hint[role=note]')).toBeNull();
    });

    it('asks to narrow the filters or sort by date when the sort selects too many elements', async () => {
      const { view, root, listRead } = await render();
      await view();
      listRead().flush(errorBody('VALIDATION_ERROR', [{ field: 'sort', issue: 'tooMany' }]), { status: 422, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.SORT_TOO_MANY');
    });

    it('says to shorten the period when the server is too slow', async () => {
      const { view, root, listRead } = await render('?sort=lineCount');
      await view();
      listRead().flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('WAREHOUSE.MOVEMENTS.TOO_SLOW');
    });
  });

  describe('the movements of an inventory', () => {
    const INVENTORY = fakeSession().id;
    const DETAIL = `${BASE}/warehouse/inventories/${INVENTORY}`;

    it('lists them all, whatever their date, under a line that names the inventory', async () => {
      const { view, listRead, params, root } = await render(`?inventoryId=${INVENTORY}`);
      await view();
      const request = listRead();
      expect(params(request)).toEqual({ inventoryId: INVENTORY, limit: '25', sort: '-date' });
      request.flush(page([fakeMovementRow()]));
      backend().expectOne(DETAIL).flush({ data: fakeSession({ name: 'Inventario di dicembre' }) });
      await view();
      expect(root.querySelector('.active-filter')?.textContent).toContain('WAREHOUSE.MOVEMENTS.FILTER_INVENTORY {"name":"Inventario di dicembre"}');
      expect(root.querySelector('.active-filter')?.textContent).toContain('WAREHOUSE.MOVEMENTS.FILTER_INVENTORY_NOTE');
    });

    it('says only that it is an inventory when its name cannot be read', async () => {
      const { view, listRead, root } = await render(`?inventoryId=${INVENTORY}`);
      await view();
      listRead().flush(page([]));
      backend().expectOne(DETAIL).flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
      await view();
      expect(root.querySelector('.active-filter')?.textContent).toContain('WAREHOUSE.MOVEMENTS.FILTER_INVENTORY_UNNAMED');
      expect(root.querySelector('fc-error-state')).toBeNull();
    });

    it('keeps the days the user chooses', async () => {
      const { view, listRead, params } = await render(`?inventoryId=${INVENTORY}&from=2026-12-01&to=2026-12-03`);
      await view();
      const request = listRead();
      expect(params(request)['dateFrom']).toBe(instant('2026-12-01'));
      expect(params(request)['dateTo']).toBe(instant('2026-12-04'));
      request.flush(page([]));
    });

    it('takes the filter away and goes back to the last 14 days', async () => {
      const { view, listRead, params, root, button, router } = await render(`?inventoryId=${INVENTORY}&type=L`);
      await view();
      listRead().flush(page([]));
      backend().expectOne(DETAIL).flush({ data: fakeSession() });
      await view();
      button('WAREHOUSE.MOVEMENTS.FILTER_INVENTORY_REMOVE').click();
      await view();
      expect(router.url).not.toContain('inventoryId');
      expect(router.url).toContain('type=L');
      const request = listRead();
      expect(params(request)['inventoryId']).toBeUndefined();
      expect(params(request)['dateFrom']).toBe(instant('2026-11-21'));
      request.flush(page([]));
      await view();
      expect(root.querySelector('.active-filter')).toBeNull();
    });

    it('does not read an inventory, nor show the line, without the filter', async () => {
      const { answer, root } = await render();
      await answer([]);
      expect(root.querySelector('.active-filter')).toBeNull();
      backend().expectNone(DETAIL);
    });

    it('drops an inventory that is not an id, and a storage without its point of sale', async () => {
      const { view, listRead, params } = await render(`?inventoryId=x&storageId=${STORAGE}`);
      await view();
      const request = listRead();
      expect(params(request)['inventoryId']).toBeUndefined();
      expect(params(request)['storageId']).toBeUndefined();
      request.flush(page([]));
    });
  });
});
