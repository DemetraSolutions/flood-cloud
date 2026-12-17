import { TestBed } from '@angular/core/testing';
import { settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { fakeApiError } from '../../../testing/warehouse';
import { fakeDifference } from '../../../testing/warehouse-inventory';
import { ApiPage } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { InventoryApi } from './inventory-api';
import { InventoryDifferences } from './inventory-differences';
import { InventoryDifference } from './inventory.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const ID = '665f1c2e9b1d4a0012ab3801';
const page = (data: InventoryDifference[], next: string | null = null): ApiPage<InventoryDifference> => ({ data, page: { limit: 50, next } });

interface Options {
  rows?: InventoryDifference[];
  next?: string | null;
  fail?: boolean | Error;
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({ role: 'SA', groupId: GROUP, permissions: ['warehouse:read'] });
  const differences = vi.spyOn(TestBed.inject(InventoryApi), 'differences').mockImplementation(() =>
    options.fail !== undefined && options.fail !== false ? Promise.reject(options.fail === true ? fakeApiError(500, 'INTERNAL_ERROR') : options.fail) : Promise.resolve(page(options.rows ?? [fakeDifference()], options.next ?? null)),
  );
  const fixture = TestBed.createComponent(InventoryDifferences);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('inventoryId', ID);
  fixture.componentRef.setInput('currency', 'EUR');
  const view = async () => {
    for (let i = 0; i < 3; i++) {
      await settle();
      fixture.detectChanges();
    }
  };
  fixture.detectChanges();
  await view();
  const root = fixture.nativeElement as HTMLElement;
  document.body.appendChild(root);
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim().includes(text))!;
  return { fixture, root, view, differences, button };
}

describe('InventoryDifferences', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows the differences with the sign and the value', async () => {
    const { root, differences } = await render({ rows: [fakeDifference(), fakeDifference({ productId: 'p2', code: null, name: null, measureLoad: null, difference: -1.5, value: -3 })] });
    expect(differences).toHaveBeenCalledWith(GROUP, ID, { limit: 50 });
    const rows = [...root.querySelectorAll('tbody tr')].map((row) => row.textContent);
    expect(rows[0]).toContain('Birra chiara');
    expect(rows[0]).toContain('+2');
    expect(rows[0]).toContain('4,00');
    expect(rows[1]).toContain('-1,5');
    expect(root.textContent).not.toContain('WAREHOUSE.INVENTORY.DIFFERENCES.SKIPPED');
  });

  it('says what the count says by lot and by serial number under the name, in a blind session too', async () => {
    const { root } = await render({
      rows: [
        fakeDifference({ tracked: { tracking: 'lot', lots: [{ lotId: 'l1', code: 'A1', expiry: null, expected: 5, counted: 7, difference: 2 }] } }),
        fakeDifference({ productId: 'p2', tracked: { tracking: 'serial', serials: { counted: ['a'] } } }),
        fakeDifference({ productId: 'p3' }),
      ],
    });
    const rows = [...root.querySelectorAll('tbody tr')];
    expect(rows[0].querySelector('fc-inventory-tracked')?.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.ROW');
    expect(rows[1].querySelector('fc-inventory-tracked')?.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.SERIALS_COUNTED');
    expect(rows[2].querySelector('fc-inventory-tracked')).toBeNull();
  });

  it('flags the products with a stock that is not a number, left out of the confirmation', async () => {
    const { root } = await render({ rows: [fakeDifference({ currentStock: null, difference: null, value: null })] });
    expect(root.textContent).toContain('WAREHOUSE.INVENTORY.DIFFERENCES.SKIPPED {"count":1}');
    expect(root.querySelector('tbody tr')?.textContent).toContain('—');
  });

  it('shows the empty state, the error with a retry, and the generic message', async () => {
    expect((await render({ rows: [] })).root.textContent).toContain('WAREHOUSE.INVENTORY.DIFFERENCES.EMPTY');
    TestBed.resetTestingModule();
    const failed = await render({ fail: true });
    expect(failed.root.textContent).toContain('WAREHOUSE.INVENTORY.DIFFERENCES.LOAD_ERROR');
    failed.differences.mockClear();
    failed.button('COMMON.RETRY').click();
    await failed.view();
    expect(failed.differences).toHaveBeenCalled();
    TestBed.resetTestingModule();
    expect((await render({ fail: new Error('x') })).root.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  it('pages with the cursor, changes the size and reads again when the counts changed', async () => {
    const { button, view, differences, root, fixture } = await render({ next: 'c2' });
    button('PAGINATION.NEXT').click();
    await view();
    expect(differences).toHaveBeenLastCalledWith(GROUP, ID, { limit: 50, cursor: 'c2' });
    button('PAGINATION.PREVIOUS').click();
    await view();
    expect(differences).toHaveBeenLastCalledWith(GROUP, ID, { limit: 50 });
    const size = root.querySelector<HTMLSelectElement>('fc-cursor-paginator select')!;
    size.value = '100';
    size.dispatchEvent(new Event('change'));
    await view();
    expect(differences).toHaveBeenLastCalledWith(GROUP, ID, { limit: 100 });
    differences.mockClear();
    fixture.componentRef.setInput('refresh', 1);
    await view();
    expect(differences).toHaveBeenCalledTimes(1);
  });
});
