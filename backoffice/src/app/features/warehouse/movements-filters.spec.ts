import { TestBed } from '@angular/core/testing';
import { settle } from '../../../testing/api';
import { fakeRule } from '../../../testing/warehouse';
import { I18nService } from '../../core/i18n/i18n.service';
import { MovementFilterChange, MovementsFilters } from './movements-filters';
import { MovementFilters } from './warehouse-query';

const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const PLACE = '665f1c2e9b1d4a0012ab34b3';
const STORAGE = '665f1c2e9b1d4a0012ab3601';

interface Inputs {
  values?: MovementFilters;
  rules?: ReturnType<typeof fakeRule>[] | null;
  companies?: { value: string; label: string }[] | null;
  supplierSearch?: ((text: string) => Promise<{ value: string; label: string }[]>) | null;
  productSearch?: ((text: string) => Promise<{ value: string; label: string }[]>) | null;
  periodError?: string | null;
}

function render(inputs: Inputs = {}) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(MovementsFilters);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('values', inputs.values ?? {});
  set('from', '2026-11-21');
  set('to', '2026-12-04');
  set('periodError', inputs.periodError ?? null);
  set('rules', inputs.rules === undefined ? [fakeRule(), fakeRule({ id: 'unload', name: 'Scarico', type: 'D' })] : inputs.rules);
  set('companyOptions', inputs.companies === undefined ? [{ value: COMPANY, label: 'Azienda Uno' }] : inputs.companies);
  set('placeOptions', [{ value: PLACE, label: 'Bar' }]);
  set('storageOptions', [{ value: STORAGE, label: 'Cucina' }]);
  set('supplierSearch', inputs.supplierSearch ?? null);
  set('productSearch', inputs.productSearch ?? null);
  set('supplierName', 'Fornitore Uno');
  set('productName', 'Birra');
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const changes: MovementFilterChange[] = [];
  fixture.componentInstance.filtersChange.subscribe((change) => changes.push(change));
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const choose = (label: string, value: string) => {
    const select = control(label) as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };
  return { fixture, root, changes, control, choose, set };
}

describe('MovementsFilters', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the period, with the error of a wrong one', () => {
    const { control, root } = render({ periodError: 'WAREHOUSE.PERIOD.ORDER' });
    expect(control('WAREHOUSE.FILTER.FROM').value).toBe('2026-11-21');
    expect(control('WAREHOUSE.FILTER.TO').value).toBe('2026-12-04');
    expect(root.textContent).toContain('WAREHOUSE.PERIOD.ORDER');
  });

  it('offers the eight types and the four origins', () => {
    const { control } = render();
    expect([...(control('WAREHOUSE.FILTER.TYPE') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual([
      'WAREHOUSE.FILTER.ALL_TYPES',
      ...['L', 'D', 'LC', 'DC', 'LT', 'DT', 'LP', 'DP'].map((type) => `WAREHOUSE.TYPE.${type}`),
    ]);
    expect([...(control('WAREHOUSE.FILTER.ORIGIN') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual([
      'WAREHOUSE.FILTER.ALL_ORIGINS',
      'WAREHOUSE.ORIGIN.SALE',
      'WAREHOUSE.ORIGIN.DOCUMENT',
      'WAREHOUSE.ORIGIN.MANUAL',
      'WAREHOUSE.ORIGIN.LEGACY',
    ]);
  });

  it('offers every rule without a type, and only the ones of the type chosen', () => {
    const all = render();
    expect([...(all.control('WAREHOUSE.FILTER.RULE') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual(['WAREHOUSE.FILTER.ALL_RULES', 'Carico da fornitore', 'Scarico']);
    const load = render({ values: { type: 'LT' } });
    expect([...(load.control('WAREHOUSE.FILTER.RULE') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual(['WAREHOUSE.FILTER.ALL_RULES', 'Carico da fornitore']);
    const unload = render({ values: { type: 'D' } });
    expect([...(unload.control('WAREHOUSE.FILTER.RULE') as HTMLSelectElement).options].map((o) => o.text.trim())).toEqual(['WAREHOUSE.FILTER.ALL_RULES', 'Scarico']);
  });

  it('hides the rule and the company when the user cannot read them', () => {
    const { root } = render({ rules: null, companies: null });
    const labels = [...root.querySelectorAll('label')].map((l) => l.textContent?.trim());
    expect(labels).not.toContain('WAREHOUSE.FILTER.RULE');
    expect(labels).not.toContain('WAREHOUSE.FILTER.COMPANY');
  });

  it('disables the storage with a hint until a point of sale is chosen', () => {
    const without = render();
    expect((without.control('WAREHOUSE.FILTER.STORAGE') as HTMLSelectElement).disabled).toBe(true);
    expect(without.root.textContent).toContain('WAREHOUSE.FILTER.STORAGE_HINT');
    const chosen = render({ values: { placeId: PLACE, storageId: STORAGE } });
    expect((chosen.control('WAREHOUSE.FILTER.STORAGE') as HTMLSelectElement).disabled).toBe(false);
    expect(chosen.root.textContent).not.toContain('WAREHOUSE.FILTER.STORAGE_HINT');
    expect((chosen.control('WAREHOUSE.FILTER.STORAGE') as HTMLSelectElement).value).toBe(STORAGE);
  });

  it('says what changed, removing the filter when it is cleared', () => {
    const { changes, choose, control } = render({ values: { origin: 'sale' } });
    choose('WAREHOUSE.FILTER.ORIGIN', '');
    expect(changes).toEqual([{ origin: null }]);
    choose('WAREHOUSE.FILTER.RULE', 'load');
    expect(changes[1]).toEqual({ ruleId: 'load' });
    const from = control('WAREHOUSE.FILTER.FROM');
    from.value = '2026-10-01';
    from.dispatchEvent(new Event('input'));
    expect(changes[2]).toEqual({ from: '2026-10-01' });
    const to = control('WAREHOUSE.FILTER.TO');
    to.value = '2026-10-31';
    to.dispatchEvent(new Event('input'));
    expect(changes[3]).toEqual({ to: '2026-10-31' });
  });

  it('clears the rule when the type changes, only if there was one', () => {
    const withRule = render({ values: { type: 'L', ruleId: 'load' } });
    withRule.choose('WAREHOUSE.FILTER.TYPE', 'D');
    expect(withRule.changes).toEqual([{ type: 'D', ruleId: null }]);
    const without = render();
    without.choose('WAREHOUSE.FILTER.TYPE', 'D');
    expect(without.changes).toEqual([{ type: 'D' }]);
  });

  it('clears the point of sale and the storage when the company changes, and the storage when the place does', () => {
    const company = render({ values: { companyId: COMPANY, placeId: PLACE, storageId: STORAGE } });
    company.choose('WAREHOUSE.FILTER.COMPANY', '');
    expect(company.changes).toEqual([{ companyId: null, placeId: null, storageId: null }]);
    const place = render({ values: { placeId: PLACE, storageId: STORAGE } });
    place.choose('WAREHOUSE.FILTER.PLACE', '');
    expect(place.changes).toEqual([{ placeId: null, storageId: null }]);
    place.choose('WAREHOUSE.FILTER.STORAGE', '');
    expect(place.changes[1]).toEqual({ storageId: null });
  });

  it('searches the suppliers and the products, and says the choice or its removal', async () => {
    const supplierSearch = vi.fn().mockResolvedValue([{ value: 'f1', label: 'Fornitore Uno' }]);
    const productSearch = vi.fn().mockResolvedValue([{ value: 'p1', label: 'Birra' }]);
    const { root, changes, fixture } = render({ values: { supplierId: 'f1', productId: 'p1' }, supplierSearch, productSearch });
    const boxes = root.querySelectorAll<HTMLInputElement>('input[role="combobox"]');
    expect([...boxes].map((box) => box.value)).toEqual(['Fornitore Uno', 'Birra']);
    boxes[0].click();
    await settle();
    fixture.detectChanges();
    expect(supplierSearch).toHaveBeenCalledWith('');
    root.querySelector<HTMLElement>('li[role="option"]')!.click();
    expect(changes).toEqual([{ supplierId: 'f1' }]);
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label') === 'WAREHOUSE.FILTER.CLEAR_PRODUCT')!.click();
    fixture.detectChanges();
    expect(changes[1]).toEqual({ productId: null });
  });

  it('does not show the searches without the permission', () => {
    expect(render().root.querySelector('fc-search-combobox')).toBeNull();
  });

  it('does not submit the form', () => {
    const { root } = render();
    const event = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});
