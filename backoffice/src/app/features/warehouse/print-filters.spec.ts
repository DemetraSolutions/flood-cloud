import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { echoTranslations } from '../../../testing/document-editor';
import { fakeSetup } from '../../../testing/warehouse';
import { SearchCombobox } from '../../shared/ui/search-combobox/search-combobox';
import { PrintFilterChange, PrintFilters } from './print-filters';

const SETUP = fakeSetup();
const BAR = SETUP.places[0];

async function render(values: Record<string, string> = {}, searches = true) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const fixture = TestBed.createComponent(PrintFilters);
  fixture.componentRef.setInput('values', values);
  fixture.componentRef.setInput('places', SETUP.places);
  fixture.componentRef.setInput('rules', SETUP.rules);
  fixture.componentRef.setInput('periodError', null);
  fixture.componentRef.setInput('supplierSearch', searches ? async () => [] : null);
  fixture.componentRef.setInput('productSearch', searches ? async () => [] : null);
  const changes: PrintFilterChange[] = [];
  fixture.componentInstance.filtersChange.subscribe((change) => changes.push(change));
  const view = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await view();
  const root = fixture.nativeElement as HTMLElement;
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.includes(label))!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const optionsOf = (label: string) => [...(control(label) as HTMLSelectElement).options].map((o) => o.textContent?.trim()).slice(1);
  return { fixture, root, view, changes, control, optionsOf };
}

const choose = (element: HTMLInputElement | HTMLSelectElement, value: string) => {
  element.value = value;
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
};

describe('PrintFilters', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows the period as required and the message about it', async () => {
    const { control, fixture, view, root } = await render({ from: '2026-12-01', to: '2026-12-31' });
    fixture.componentRef.setInput('periodError', 'Periodo troppo lungo');
    await view();
    expect(control('WAREHOUSE.FILTER.FROM').value).toBe('2026-12-01');
    expect(control('WAREHOUSE.FILTER.TO').required).toBe(true);
    expect(root.textContent).toContain('Periodo troppo lungo');
  });

  it('says dates and choices, a cleared one as removed', async () => {
    const { control, changes } = await render({ to: '2026-12-31' });
    choose(control('WAREHOUSE.FILTER.FROM'), '2026-12-01');
    choose(control('WAREHOUSE.FILTER.TO'), '');
    choose(control('WAREHOUSE.FILTER.ORIGIN'), 'sale');
    expect(changes).toEqual([{ from: '2026-12-01' }, { to: null }, { origin: 'sale' }]);
  });

  it('offers all the rules, or the ones of the type, and clears a rule that no longer fits', async () => {
    const all = await render({});
    expect(all.optionsOf('WAREHOUSE.FILTER.RULE')).toEqual(['Carico da fornitore', 'Scarico']);
    TestBed.resetTestingModule();
    const loads = await render({ type: 'L', ruleId: 'unload' });
    expect(loads.optionsOf('WAREHOUSE.FILTER.RULE')).toEqual(['Carico da fornitore']);
    choose(loads.control('WAREHOUSE.FILTER.TYPE'), 'D');
    expect(loads.changes).toEqual([{ type: 'D', ruleId: null }]);
  });

  it('says every other choice too', async () => {
    const { control, changes } = await render({ placeId: BAR.id });
    choose(control('WAREHOUSE.FILTER.RULE'), 'load');
    choose(control('WAREHOUSE.FILTER.STORAGE'), BAR.storages[1].id);
    expect(changes).toEqual([{ ruleId: 'load' }, { storageId: BAR.storages[1].id }]);
  });

  it('does not submit the form', async () => {
    const { root } = await render();
    const submit = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
  });

  it('does not clear a rule that is not chosen', async () => {
    const { control, changes } = await render({});
    choose(control('WAREHOUSE.FILTER.TYPE'), 'L');
    expect(changes).toEqual([{ type: 'L' }]);
  });

  it('offers the storages of the point of sale chosen, disabled without one', async () => {
    const none = await render({});
    expect((none.control('WAREHOUSE.FILTER.STORAGE') as HTMLSelectElement).disabled).toBe(true);
    expect(none.optionsOf('WAREHOUSE.FILTER.PLACE')).toEqual(['Bar Centrale', 'Pub Nord']);
    TestBed.resetTestingModule();
    const chosen = await render({ placeId: BAR.id, storageId: BAR.storages[0].id });
    expect(chosen.optionsOf('WAREHOUSE.FILTER.STORAGE')).toEqual(['Cucina', 'Cantina']);
    choose(chosen.control('WAREHOUSE.FILTER.PLACE'), SETUP.places[1].id);
    expect(chosen.changes).toEqual([{ placeId: SETUP.places[1].id, storageId: null }]);
  });

  it('picks and clears a supplier and a product', async () => {
    const { fixture, changes } = await render();
    const [suppliers, products] = fixture.debugElement.queryAll(By.directive(SearchCombobox)).map((c) => c.componentInstance as SearchCombobox);
    suppliers.choice.emit({ value: 's1', label: 'Fornitore' });
    products.choice.emit(null);
    expect(changes).toEqual([{ supplierId: 's1' }, { productId: null }]);
  });

  it('leaves the supplier and the product out for who cannot read the products', async () => {
    const { root } = await render({}, false);
    expect(root.querySelector('fc-search-combobox')).toBeNull();
  });
});
