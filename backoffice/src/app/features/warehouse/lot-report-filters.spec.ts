import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { echoTranslations } from '../../../testing/document-editor';
import { SearchCombobox } from '../../shared/ui/search-combobox/search-combobox';
import { LotReportChange, LotReportFiltersForm } from './lot-report-filters';
import { LotReport } from './lot-reports.types';

interface Options {
  products?: boolean;
  categories?: boolean;
  defaultBefore?: string;
}

async function render(report: LotReport, values: Record<string, string> = {}, options: Options = {}) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const fixture = TestBed.createComponent(LotReportFiltersForm);
  fixture.componentRef.setInput('report', report);
  fixture.componentRef.setInput('values', values);
  fixture.componentRef.setInput('defaultBefore', options.defaultBefore ?? '2027-01-08');
  fixture.componentRef.setInput('productSearch', options.products === false ? null : async () => [{ value: 'p1', label: 'Birra' }]);
  fixture.componentRef.setInput('productName', 'Birra');
  fixture.componentRef.setInput('categorySearch', options.categories === false ? null : async () => [{ value: 'c1', label: 'Bevande' }]);
  fixture.componentRef.setInput('categoryName', 'Bevande');
  const changes: LotReportChange[] = [];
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
  const comboboxes = () => fixture.debugElement.queryAll(By.directive(SearchCombobox)).map((d) => d.componentInstance as SearchCombobox);
  const submit = () => root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  return { fixture, root, view, changes, control, comboboxes, submit };
}

const type = (element: HTMLInputElement | HTMLSelectElement, value: string, event = 'input') => {
  element.value = value;
  element.dispatchEvent(new Event(event, { bubbles: true }));
};

describe('LotReportFiltersForm', () => {
  afterEach(() => TestBed.resetTestingModule());

  describe('the stock by lot', () => {
    it('offers the product, the category, the day, the expired and the zero stock, with the values shown', async () => {
      const { control, comboboxes, root } = await render('lots-stock', { expiringBefore: '2027-02-01', expired: 'true', includeZero: 'true' });
      expect(comboboxes()).toHaveLength(2);
      expect(root.querySelector<HTMLInputElement>('fc-search-combobox input')?.value).toBe('Birra');
      expect(control('WAREHOUSE.LOTS.REPORT.EXPIRING_BEFORE').value).toBe('2027-02-01');
      expect(control('WAREHOUSE.LOTS.REPORT.EXPIRED').value).toBe('true');
      expect(control('WAREHOUSE.LOTS.REPORT.ZERO').value).toBe('true');
      expect(root.querySelectorAll('select')).toHaveLength(2);
    });

    it('shows the defaults when nothing is chosen', async () => {
      const { control } = await render('lots-stock');
      expect(control('WAREHOUSE.LOTS.REPORT.EXPIRING_BEFORE').value).toBe('');
      expect(control('WAREHOUSE.LOTS.REPORT.EXPIRED').value).toBe('');
      expect(control('WAREHOUSE.LOTS.REPORT.ZERO').value).toBe('');
    });

    it('says a choice at once, and removes the default as null', async () => {
      const { control, changes, view } = await render('lots-stock');
      type(control('WAREHOUSE.LOTS.REPORT.EXPIRED'), 'false', 'change');
      type(control('WAREHOUSE.LOTS.REPORT.EXPIRED'), '', 'change');
      type(control('WAREHOUSE.LOTS.REPORT.ZERO'), 'true', 'change');
      await view();
      expect(changes).toEqual([{ expired: 'false' }, { expired: null }, { includeZero: 'true' }]);
    });

    it('applies the day on submit, trimmed, and removes an empty one', async () => {
      const { control, changes, view, submit } = await render('lots-stock');
      type(control('WAREHOUSE.LOTS.REPORT.EXPIRING_BEFORE'), '2027-05-31');
      await view();
      submit();
      type(control('WAREHOUSE.LOTS.REPORT.EXPIRING_BEFORE'), '');
      await view();
      submit();
      expect(changes).toEqual([{ expiringBefore: '2027-05-31' }, { expiringBefore: null }]);
    });
  });

  describe('the expiring lots', () => {
    it('shows the day of the URL, or the default one', async () => {
      const first = await render('lots-expiring', { before: '2027-03-01' });
      expect(first.control('WAREHOUSE.LOTS.REPORT.BEFORE').value).toBe('2027-03-01');
      TestBed.resetTestingModule();
      const second = await render('lots-expiring');
      expect(second.control('WAREHOUSE.LOTS.REPORT.BEFORE').value).toBe('2027-01-08');
      expect(second.root.querySelectorAll('select')).toHaveLength(0);
    });

    it('applies the day on submit', async () => {
      const { control, changes, view, submit } = await render('lots-expiring');
      type(control('WAREHOUSE.LOTS.REPORT.BEFORE'), '  ');
      await view();
      submit();
      type(control('WAREHOUSE.LOTS.REPORT.BEFORE'), '2027-02-01');
      await view();
      submit();
      expect(changes).toEqual([{ before: null }, { before: '2027-02-01' }]);
    });
  });

  describe('the serial numbers', () => {
    it('applies the number on submit, trimmed', async () => {
      const { control, changes, view, submit } = await render('serials', { number: 'SN1' });
      expect(control('WAREHOUSE.LOTS.REPORT.NUMBER').value).toBe('SN1');
      type(control('WAREHOUSE.LOTS.REPORT.NUMBER'), '  SN2 ');
      await view();
      submit();
      type(control('WAREHOUSE.LOTS.REPORT.NUMBER'), '');
      await view();
      submit();
      expect(changes).toEqual([{ number: 'SN2' }, { number: null }]);
    });
  });

  describe('the traceability', () => {
    it('offers the product and the two ways to search, and no category', async () => {
      const { comboboxes, control, root } = await render('traceability', { lotCode: 'L1', serial: 'S1' });
      expect(comboboxes()).toHaveLength(1);
      expect(control('WAREHOUSE.LOTS.REPORT.LOT_CODE').value).toBe('L1');
      expect(control('WAREHOUSE.LOTS.REPORT.SERIAL').value).toBe('S1');
      expect(root.querySelector('select')).toBeNull();
    });

    it('applies the lot code and the serial number on submit, and drops the lot id', async () => {
      const { control, changes, view, submit } = await render('traceability');
      type(control('WAREHOUSE.LOTS.REPORT.LOT_CODE'), ' L9 ');
      type(control('WAREHOUSE.LOTS.REPORT.SERIAL'), ' S9 ');
      await view();
      submit();
      type(control('WAREHOUSE.LOTS.REPORT.SERIAL'), '');
      await view();
      submit();
      expect(changes).toEqual([
        { lotCode: 'L9', lotId: null, serial: 'S9' },
        { lotCode: 'L9', lotId: null, serial: null },
      ]);
    });
  });

  describe('an unknown report', () => {
    it('shows only the product and the category, and says nothing on submit', async () => {
      const { comboboxes, changes, submit, root } = await render('nothing' as LotReport);
      expect(comboboxes()).toHaveLength(2);
      expect(root.querySelector('input[type="date"]')).toBeNull();
      submit();
      expect(changes).toEqual([]);
    });
  });

  describe('the product and the category', () => {
    it('picks and clears a product', async () => {
      const { comboboxes, changes } = await render('lots-stock', { productId: 'p1' });
      comboboxes()[0].choice.emit({ value: 'p2', label: 'Vino' });
      comboboxes()[0].choice.emit(null);
      expect(changes).toEqual([{ productId: 'p2' }, { productId: null }]);
    });

    it('picks and clears a category', async () => {
      const { comboboxes, changes } = await render('lots-expiring', { categoryId: 'c1' });
      comboboxes()[1].choice.emit({ value: 'c2', label: 'Vini' });
      comboboxes()[1].choice.emit(null);
      expect(changes).toEqual([{ categoryId: 'c2' }, { categoryId: null }]);
    });

    it('leaves out what the user cannot read', async () => {
      const { comboboxes } = await render('serials', {}, { products: false, categories: false });
      expect(comboboxes()).toHaveLength(0);
    });

    it('leaves out the category alone', async () => {
      const { comboboxes } = await render('serials', {}, { categories: false });
      expect(comboboxes()).toHaveLength(1);
    });
  });
});
