import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { echoTranslations } from '../../../testing/document-editor';
import { SearchCombobox } from '../../shared/ui/search-combobox/search-combobox';
import { StockFilterChange, StockFilterMode, StockFiltersForm } from './stock-filters';

async function render(values: Record<string, string> = {}, mode: StockFilterMode = 'stock', withCategories = true) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const fixture = TestBed.createComponent(StockFiltersForm);
  fixture.componentRef.setInput('values', values);
  fixture.componentRef.setInput('mode', mode);
  fixture.componentRef.setInput('categorySearch', withCategories ? async () => [{ value: 'c1', label: 'Bevande' }] : null);
  fixture.componentRef.setInput('categoryName', 'Bevande');
  fixture.componentRef.setInput('dateError', null);
  const changes: StockFilterChange[] = [];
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
  return { fixture, root, view, changes, control };
}

const type = (element: HTMLInputElement | HTMLSelectElement, value: string, event = 'input') => {
  element.value = value;
  element.dispatchEvent(new Event(event, { bubbles: true }));
};

describe('StockFiltersForm', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('offers the quantity and the valuation of the current stock, with the defaults shown', async () => {
    const { control, root } = await render();
    expect(control('WAREHOUSE.STOCK.QUANTITY_FILTER').value).toBe('all');
    expect(control('WAREHOUSE.STOCK.VALUATION_FILTER').value).toBe('weighted');
    expect(root.querySelector('input[type="date"]')).toBeNull();
    expect(root.querySelectorAll('select')[0].options.length).toBe(6);
  });

  it('says a choice at once, and the removal of a default as the value itself', async () => {
    const { control, changes, view } = await render({ quantity: 'negative', valuation: 'last' });
    expect(control('WAREHOUSE.STOCK.QUANTITY_FILTER').value).toBe('negative');
    type(control('WAREHOUSE.STOCK.QUANTITY_FILTER'), 'belowMin', 'change');
    type(control('WAREHOUSE.STOCK.VALUATION_FILTER'), 'none', 'change');
    await view();
    expect(changes).toEqual([{ quantity: 'belowMin' }, { valuation: 'none' }]);
  });

  it('applies the search text on submit, trimmed, and removes an empty one', async () => {
    const { control, root, changes, view } = await render({ q: 'birra' });
    expect(control('WAREHOUSE.STOCK.SEARCH').value).toBe('birra');
    type(control('WAREHOUSE.STOCK.SEARCH'), '  vino ');
    await view();
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    type(control('WAREHOUSE.STOCK.SEARCH'), '   ');
    await view();
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(changes).toEqual([{ q: 'vino' }, { q: null }]);
  });

  it('shows the date of the stock at a date, with its message, and no quantity or valuation', async () => {
    const { control, root, changes, fixture, view } = await render({ date: '2026-12-01' }, 'atDate');
    fixture.componentRef.setInput('dateError', 'Data errata');
    await view();
    expect(control('WAREHOUSE.AT_DATE.DATE').value).toBe('2026-12-01');
    expect(root.textContent).toContain('Data errata');
    expect(root.querySelectorAll('select').length).toBe(0);
    type(control('WAREHOUSE.AT_DATE.DATE'), '2026-11-30');
    type(control('WAREHOUSE.AT_DATE.DATE'), '');
    await view();
    expect(changes).toEqual([{ date: '2026-11-30' }, { date: null }]);
  });

  it('picks and clears a category', async () => {
    const { root, changes, fixture } = await render({ categoryId: 'c1' });
    expect(root.querySelector<HTMLInputElement>('fc-search-combobox input')?.value).toBe('Bevande');
    const combobox = fixture.debugElement.query(By.directive(SearchCombobox)).componentInstance as SearchCombobox;
    combobox.choice.emit({ value: 'c2', label: 'Vini' });
    combobox.choice.emit(null);
    expect(changes).toEqual([{ categoryId: 'c2' }, { categoryId: null }]);
  });

  it('leaves the category out for who cannot read the products', async () => {
    const { root } = await render({}, 'stock', false);
    expect(root.querySelector('fc-search-combobox')).toBeNull();
  });
});
