import { ErrorHandler, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { applyEach, form, validate } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';
import { echoTranslations } from '../../../testing/document-editor';
import { SearchCombobox } from '../../shared/ui/search-combobox/search-combobox';
import { TextField } from '../../shared/ui/text-field/text-field';
import { emptyLine, LineModel, MAX_LINES } from './movement-model';
import { WarehouseApi } from './warehouse-api';
import { LineMerge, LinePick, MovementLines } from './movement-lines';

const line = (key: number, overrides: Partial<LineModel> = {}): LineModel => ({ ...emptyLine(key), ...overrides });

interface Options {
  lines?: LineModel[];
  search?: ((text: string) => Promise<never[]>) | null;
  pricing?: boolean;
  counting?: boolean;
  groupId?: string;
}

function render(options: Options = {}) {
  TestBed.configureTestingModule({ providers: [{ provide: WarehouseApi, useValue: { productInfo: () => new Promise(() => undefined) } }] });
  echoTranslations();
  const lines = signal(options.lines ?? [line(1)]);
  const fields = TestBed.runInInjectionContext(() =>
    form(lines, (path) => {
      applyEach(path, (item) => validate(item.quantity, ({ value }) => (value() === 'bad' ? { kind: 'format' } : undefined)));
    }),
  );
  const fixture = TestBed.createComponent(MovementLines);
  fixture.componentRef.setInput('fields', fields);
  fixture.componentRef.setInput('values', lines());
  fixture.componentRef.setInput('search', options.search === undefined ? async () => [] : options.search);
  fixture.componentRef.setInput('pricing', options.pricing ?? false);
  fixture.componentRef.setInput('counting', options.counting ?? false);
  fixture.componentRef.setInput('quantityLabel', 'Quantità');
  fixture.componentRef.setInput('currency', 'EUR');
  fixture.componentRef.setInput('groupId', options.groupId ?? '');
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const emitted = {
    add: vi.fn<() => void>(),
    remove: vi.fn<(index: number) => void>(),
    pick: vi.fn<(pick: LinePick) => void>(),
    merge: vi.fn<(merge: LineMerge) => void>(),
  };
  fixture.componentInstance.add.subscribe(emitted.add);
  fixture.componentInstance.remove.subscribe(emitted.remove);
  fixture.componentInstance.pick.subscribe(emitted.pick);
  fixture.componentInstance.merge.subscribe(emitted.merge);
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);
  const labels = () => [...root.querySelectorAll('label')].map((l) => l.textContent?.trim());
  const set = (next: LineModel[]) => {
    fixture.componentRef.setInput('values', next);
    fixture.detectChanges();
  };
  return { fixture, root, emitted, button, labels, set, lines, page: fixture.componentInstance as unknown as Record<string, (...args: unknown[]) => unknown> };
}

describe('MovementLines', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows a line with its product and quantity only, and the totals', () => {
    const { root, labels, button } = render({ lines: [line(1, { quantity: '2,5' }), line(2, { quantity: '1' })].slice(0, 1) });
    expect(labels()).toEqual(expect.arrayContaining(['WAREHOUSE.LINES.PRODUCT', 'Quantità']));
    expect(labels()).not.toContain('WAREHOUSE.LINES.PRICE');
    expect(root.querySelector('article')?.getAttribute('aria-label')).toBe('WAREHOUSE.LINES.TITLE {"position":1}');
    expect(button('WAREHOUSE.LINES.REMOVE')).toBeUndefined();
    expect(root.querySelector('.totals')?.textContent).toContain('WAREHOUSE.LINES.TOTAL_QUANTITY');
    expect(root.querySelector('.totals')?.textContent).not.toContain('TOTAL_VALUE');
    expect(root.querySelector('.calculated')).toBeNull();
  });

  it('shows the information of the product under a line that has one, when the group is known and the products can be read', () => {
    expect(render({ lines: [line(1, { productId: 'p1' }), line(2)], groupId: 'g1' }).root.querySelectorAll('fc-product-info')).toHaveLength(1);
  });

  it('shows no information of the product without a group', () => {
    expect(render({ lines: [line(1, { productId: 'p1' })] }).root.querySelector('fc-product-info')).toBeNull();
  });

  it('shows no information of the product to who cannot read the products', () => {
    expect(render({ lines: [line(1, { productId: 'p1' })], groupId: 'g1', search: null }).root.querySelector('fc-product-info')).toBeNull();
  });

  it('offers no search to who cannot read the products', () => {
    const { root } = render({ search: null });
    expect(root.querySelector('fc-search-combobox')).toBeNull();
    expect(root.querySelector('.note')?.textContent).toContain('WAREHOUSE.LINES.NEEDS_PRODUCTS');
  });

  it('asks for price, tax, discounts and supplier codes when it has prices, and shows the discounted price', () => {
    const { root, labels } = render({ pricing: true, lines: [line(1, { quantity: '2', price: '10', discount1: '10' })] });
    expect(labels()).toEqual(
      expect.arrayContaining(['WAREHOUSE.LINES.PRICE', 'WAREHOUSE.LINES.TAX', 'WAREHOUSE.LINES.SUPPLIER_CODE', 'WAREHOUSE.LINES.SUPPLIER_NAME']),
    );
    expect(labels().filter((l) => l?.startsWith('WAREHOUSE.LINES.DISCOUNT_N'))).toHaveLength(3);
    expect(root.querySelector('.calculated')?.textContent).toContain('WAREHOUSE.LINES.DISCOUNTED');
    expect(root.querySelector('.calculated')?.textContent).not.toContain('"value":"—"');
    expect(root.querySelector('.totals')?.textContent).toContain('WAREHOUSE.LINES.TOTAL_VALUE');
    expect(root.querySelector('.totals')?.textContent).toContain('WAREHOUSE.LINES.TOTAL_VALUE_WITH_TAX');
  });

  it('shows the total with the tax added', () => {
    const { root } = render({ pricing: true, lines: [line(1, { quantity: '2', price: '10', tax: '22' })] });
    expect(root.querySelector('.totals')?.textContent?.replace(/\u00a0/g, ' ')).toContain('"value":"24,40');
  });

  it('shows a dash for the value while the quantity is missing, and nothing while there is no price', () => {
    const { root, set } = render({ pricing: true, lines: [line(1, { price: '10' })] });
    expect(root.querySelector('.calculated')?.textContent).toContain('"value":"—"');
    set([line(1, { quantity: '1' })]);
    expect(root.querySelector('.calculated')).toBeNull();
  });

  it('adds a line', () => {
    const { button, emitted } = render();
    button('WAREHOUSE.LINES.ADD')!.click();
    expect(emitted.add).toHaveBeenCalledTimes(1);
    expect(button('WAREHOUSE.LINES.ADD')!.disabled).toBe(false);
  });

  it('does not let the user add a line past the most lines', () => {
    const { button } = render({ lines: Array.from({ length: MAX_LINES }, (_, i) => line(i + 1)) });
    expect(button('WAREHOUSE.LINES.ADD')!.disabled).toBe(true);
  });

  it('removes a line when there are two or more', () => {
    const { root, emitted, set } = render({ lines: [line(1), line(2)] });
    const remove = root.querySelectorAll<HTMLButtonElement>('article button')[1];
    expect(remove.getAttribute('aria-label')).toBe('WAREHOUSE.LINES.REMOVE_NAMED {"position":2}');
    remove.click();
    expect(emitted.remove).toHaveBeenCalledWith(1);
    set([line(1)]);
    expect(root.querySelector('article button')).toBeNull();
  });

  describe('focus when a line goes away', () => {
    const quantities = (root: HTMLElement) => [...root.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')].filter((_, at, all) => at % (all.length / root.querySelectorAll('article').length) === 0);

    it('moves the focus to the previous line before removing the last one, and to the next one before removing the first', () => {
      const { root, fixture, button } = render({ lines: [line(1), line(2)] });
      document.body.appendChild(root);
      const removes = () => [...root.querySelectorAll<HTMLButtonElement>('article .head button')];
      removes()[1].click();
      expect(document.activeElement).toBe(quantities(root)[0]);
      removes()[0].click();
      expect(document.activeElement).toBe(quantities(root)[1]);
      expect(button('WAREHOUSE.LINES.ADD')).toBeDefined();
      root.remove();
      fixture.destroy();
    });

    it('moves the focus to the line that keeps the quantities before merging', () => {
      const { root, fixture, button } = render({ lines: [line(1, { productId: 'p1' }), line(2, { productId: 'p1' })] });
      document.body.appendChild(root);
      button('WAREHOUSE.LINES.MERGE')!.click();
      expect(document.activeElement).toBe(quantities(root)[0]);
      root.remove();
      fixture.destroy();
    });

    it('does not read a field of a line that has gone while the browser blurs its focused input', () => {
      const { root, fixture, lines, set } = render({ pricing: true, lines: [line(1), line(2)] });
      document.body.appendChild(root);
      const errors: unknown[] = [];
      const detach = Element.prototype.remove;
      vi.spyOn(Element.prototype, 'remove').mockImplementation(function (this: Element) {
        const focused = document.activeElement;
        if (focused && this.contains(focused)) {
          try {
            focused.dispatchEvent(new FocusEvent('blur'));
          } catch (error) {
            errors.push(error);
          }
        }
        detach.call(this);
      });
      const handler = TestBed.inject(ErrorHandler);
      vi.spyOn(handler, 'handleError').mockImplementation((error) => void errors.push(error));
      const both = lines();
      const count = root.querySelectorAll('article')[1].querySelectorAll('input').length;
      expect(count).toBeGreaterThan(5);
      for (let at = 0; at < count; at++) {
        root.querySelectorAll('article')[1].querySelectorAll('input')[at].focus();
        lines.set([both[0]]);
        set(lines());
        expect(errors).toEqual([]);
        lines.set(both);
        set(both);
      }
      root.remove();
      fixture.destroy();
    });
  });

  it('says which product was chosen or cleared', () => {
    const { fixture, emitted } = render({ lines: [line(1), line(2)] });
    const boxes = fixture.debugElement.queryAll(By.directive(SearchCombobox));
    const option = { value: 'p1', label: 'Birra' };
    (boxes[1].componentInstance as SearchCombobox).choice.emit(option);
    expect(emitted.pick).toHaveBeenCalledWith({ index: 1, option });
  });

  it('points out a product written twice and lets the user add the quantities', () => {
    const { root, button, emitted } = render({ lines: [line(1, { productId: 'p1' }), line(2, { productId: 'p1' })] });
    expect(root.querySelector('.duplicate')?.textContent).toContain('WAREHOUSE.LINES.DUPLICATE {"position":2,"existing":1}');
    button('WAREHOUSE.LINES.MERGE')!.click();
    expect(emitted.merge).toHaveBeenCalledWith({ from: 1, into: 0 });
  });

  it('lets the user take the repeated product off', () => {
    const { button, emitted } = render({ lines: [line(1, { productId: 'p1' }), line(2, { productId: 'p1' })] });
    button('WAREHOUSE.LINES.CLEAR_PRODUCT')!.click();
    expect(emitted.pick).toHaveBeenCalledWith({ index: 1, option: null });
  });

  it('does not add up the quantities of a correction', () => {
    const { root, button } = render({ counting: true, lines: [line(1, { productId: 'p1' }), line(2, { productId: 'p1' })] });
    expect(root.querySelector('.duplicate')?.textContent).toContain('WAREHOUSE.LINES.DUPLICATE_COUNT');
    expect(button('WAREHOUSE.LINES.MERGE')).toBeUndefined();
  });

  it('does nothing about a duplicate that is not there', () => {
    const { page, emitted } = render();
    expect(page['duplicateText']()).toBe('');
    page['mergeDuplicate']();
    page['clearDuplicate']();
    expect(emitted.merge).not.toHaveBeenCalled();
    expect(emitted.pick).not.toHaveBeenCalled();
  });

  it('shows the error of a field the user touched and marks the fields as touched on blur', () => {
    const { fixture, root } = render({ pricing: true, lines: [line(1, { quantity: 'bad' })] });
    const fields = fixture.debugElement.queryAll(By.directive(TextField));
    expect(fields).toHaveLength(8);
    expect(root.textContent).not.toContain('FORM.ISSUE.FORMAT');
    fields.forEach((field) => (field.componentInstance as TextField).blurred.emit());
    fixture.detectChanges();
    expect(root.textContent).toContain('FORM.ISSUE.FORMAT');
  });
});
