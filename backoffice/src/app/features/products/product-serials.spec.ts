import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { PlaceSetupReader, SetupState } from '../product-categories/category-place-setup';
import { ProductSerials } from './product-serials';

const URL = `${API}/v1/groups/g1/products/p1/serials`;
const READY: SetupState = {
  status: 'ready',
  setup: { stations: [], centers: [], storages: [{ id: 's1', name: 'Cella' }] },
};
const ROWS = [
  { number: 'SN-001', placeId: 'pl1', storageId: 's1', since: '2026-03-01T10:00:00Z' },
  { number: 'XY-777', placeId: 'pl1', storageId: 's1', since: null },
];

async function render(noApi = false) {
  const load = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(noApi ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      { provide: PlaceSetupReader, useValue: { states: signal(new Map([['pl1', READY]])), load } },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(ProductSerials);
  fixture.componentRef.setInput('groupId', 'g1');
  fixture.componentRef.setInput('productId', 'p1');
  fixture.componentRef.setInput('places', [{ id: 'pl1', name: 'Centro' }]);
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    await fixture.whenStable();
  };
  await settle();
  fixture.detectChanges();
  return { fixture, root, view, load };
}

describe('ProductSerials', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
  });

  it('shows the loading state, then the numbers with their place and date', async () => {
    const { root, view, load } = await render();
    expect(root.textContent).toContain('COMMON.LOADING');
    backend().expectOne(URL).flush({ data: ROWS });
    await view();
    const cells = [...root.querySelectorAll('tbody tr')].map((row) =>
      [...row.children].map((cell) => cell.textContent?.trim()),
    );
    expect(cells[0][0]).toBe('SN-001');
    expect(cells[0][1]).toBe('Centro › Cella');
    expect(cells[0][2]).toMatch(/2026/);
    expect(cells[1][2]).toBe('PRODUCT_SERIALS.UNKNOWN');
    expect(root.querySelector('p[role="status"]')?.textContent).toContain('PRODUCT_SERIALS.COUNT {"count":2}');
    expect(root.querySelector('tbody th')?.classList.contains('serial-number')).toBe(true);
    expect(root.textContent).not.toContain('PRODUCT_SERIALS.LIMIT_REACHED');
    expect(load).toHaveBeenCalledWith('g1', 'pl1');
  });

  it('filters by number, ignoring case, and says when nothing matches', async () => {
    const { root, view } = await render();
    backend().expectOne(URL).flush({ data: ROWS });
    await view();
    const input = root.querySelector<HTMLInputElement>('input[type=search]')!;
    input.value = 'xy-';
    input.dispatchEvent(new Event('input'));
    await view();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(root.querySelector('p[role="status"]')?.textContent).toContain('PRODUCT_SERIALS.FILTERED {"shown":1,"total":2}');
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));
    await view();
    expect(root.querySelector('table')).toBeNull();
    expect(root.textContent).toContain('PRODUCT_SERIALS.NO_MATCH');
  });

  it('says it in the singular when there is one number', async () => {
    const { root, view } = await render();
    backend().expectOne(URL).flush({ data: [ROWS[0]] });
    await view();
    expect(root.querySelector('p[role="status"]')?.textContent).toContain('PRODUCT_SERIALS.COUNT_ONE');
  });

  it('says when the list is as long as a product can hold', async () => {
    const { root, view } = await render();
    backend().expectOne(URL).flush({ data: Array.from({ length: 300 }, (_, at) => ({ number: `S${at}`, placeId: 'pl1', storageId: 's1', since: null })) });
    await view();
    expect(root.textContent).toContain('PRODUCT_SERIALS.LIMIT_REACHED {"max":300}');
  });

  it('shows an empty state when there are no numbers', async () => {
    const { root, view } = await render();
    backend().expectOne(URL).flush({ data: [] });
    await view();
    expect(root.textContent).toContain('PRODUCT_SERIALS.EMPTY');
  });

  it('explains a failed read and reads again on retry', async () => {
    const { root, view } = await render();
    backend().expectOne(URL).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', headers: { 'X-Request-Id': 'req-7' } });
    await view();
    expect(root.querySelector('fc-error-state')?.textContent).toContain('PRODUCT_SERIALS.LOAD_ERROR');
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.REQUEST_ID {"requestId":"req-7"}');
    root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
    await settle();
    backend().expectOne(URL).flush({ data: [] });
    await view();
    expect(root.textContent).toContain('PRODUCT_SERIALS.EMPTY');
  });

  it('uses the generic message for a failure that is not from the backend', async () => {
    const { root } = await render(true);
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });
});
