import { ErrorHandler, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { applyEach, form, validate } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';
import { echoTranslations } from '../../../testing/document-editor';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { SERVER_ERROR_KIND } from '../../shared/forms/form-errors';
import { SearchCombobox } from '../../shared/ui/search-combobox/search-combobox';
import { TextField } from '../../shared/ui/text-field/text-field';
import { emptyLine, LineModel, MAX_LINES } from './movement-model';
import { LineTracking } from './line-tracking';
import { TrackedKind, TrackedPart, Tracking } from './tracking.types';
import { TrackingApi } from './tracking-api';
import { WarehouseApi } from './warehouse-api';
import { LineMerge, LinePick, LineTrackedChange, MovementLines } from './movement-lines';

const line = (key: number, overrides: Partial<LineModel> = {}): LineModel => ({ ...emptyLine(key), ...overrides });

interface Options {
  lines?: LineModel[];
  search?: ((text: string) => Promise<never[]>) | null;
  pricing?: boolean;
  counting?: boolean;
  groupId?: string;
  /** Turns on the stock tracking of the group (default off). */
  stockTracking?: boolean;
  /** The permissions of the user (default: the products can be read). */
  permissions?: string[];
  /** How the product read by the tracking of a line is tracked. */
  tracking?: Tracking;
  kind?: TrackedKind;
  showInfo?: boolean;
}

const part = (overrides: Partial<TrackedPart> = {}): TrackedPart => ({ tracking: 'serial', mode: 'auto', lots: [], newLots: [], unassigned: '', serials: [], ...overrides });

function render(options: Options = {}) {
  const product = vi.fn(async () => ({ tracking: options.tracking ?? 'none', lots: [] }));
  TestBed.configureTestingModule({
    providers: [
      { provide: WarehouseApi, useValue: { productInfo: () => new Promise(() => undefined) } },
      { provide: TrackingApi, useValue: { product } },
    ],
  });
  echoTranslations();
  signIn({ role: 'SA', permissions: options.permissions ?? ['products:read'], groupFeatures: fakeFeatureFlags(false, { stockTracking: options.stockTracking === true }) });
  const lines = signal(options.lines ?? [line(1)]);
  const fields = TestBed.runInInjectionContext(() =>
    form(lines, (path) => {
      applyEach(path, (item) => {
        validate(item.quantity, ({ value }) => (value() === 'bad' ? { kind: 'format' } : undefined));
        validate(item.tracked, ({ value }) => (value().serials.includes('refused') ? { kind: SERVER_ERROR_KIND, message: 'Matricola già in giacenza' } : undefined));
      });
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
  fixture.componentRef.setInput('kind', options.kind ?? 'load');
  fixture.componentRef.setInput('showInfo', options.showInfo ?? true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const emitted = {
    add: vi.fn<() => void>(),
    remove: vi.fn<(index: number) => void>(),
    pick: vi.fn<(pick: LinePick) => void>(),
    merge: vi.fn<(merge: LineMerge) => void>(),
    tracked: vi.fn<(change: LineTrackedChange) => void>(),
  };
  fixture.componentInstance.add.subscribe(emitted.add);
  fixture.componentInstance.remove.subscribe(emitted.remove);
  fixture.componentInstance.pick.subscribe(emitted.pick);
  fixture.componentInstance.merge.subscribe(emitted.merge);
  fixture.componentInstance.tracked.subscribe(emitted.tracked);
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);
  const labels = () => [...root.querySelectorAll('label')].map((l) => l.textContent?.trim());
  const set = (next: LineModel[]) => {
    fixture.componentRef.setInput('values', next);
    fixture.detectChanges();
  };
  return { fixture, root, fields, product, emitted, button, labels, set, lines, page: fixture.componentInstance as unknown as Record<string, (...args: unknown[]) => unknown> };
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

  describe('lots and serial numbers', () => {
    const tracking = (fixture: { debugElement: { queryAll: (predicate: ReturnType<typeof By.directive>) => unknown[] } }) => fixture.debugElement.queryAll(By.directive(LineTracking)) as { componentInstance: LineTracking }[];

    it('asks nothing about lots in a group without stock tracking', () => {
      const { root, product } = render({ lines: [line(1, { productId: 'p1' })], tracking: 'lot' });
      expect(root.querySelector('fc-line-tracking')).toBeNull();
      expect(product).not.toHaveBeenCalled();
    });

    it('asks nothing about lots to who cannot read the products', () => {
      expect(render({ lines: [line(1, { productId: 'p1' })], stockTracking: true, permissions: [] }).root.querySelector('fc-line-tracking')).toBeNull();
    });

    it('asks about lots only under a line with a product, and passes it the group, the kind and the storage', () => {
      const { fixture, root, product } = render({ lines: [line(1, { productId: 'p1' }), line(2)], stockTracking: true, groupId: 'g1', kind: 'unload' });
      expect(root.querySelectorAll('fc-line-tracking')).toHaveLength(1);
      const component = tracking(fixture)[0].componentInstance;
      expect(component.groupId()).toBe('g1');
      expect(component.productId()).toBe('p1');
      expect(component.kind()).toBe('unload');
      expect(component.showIssue()).toBe(false);
      expect(component.serverError()).toBeNull();
      expect(product).toHaveBeenCalledWith('g1', 'p1');
    });

    it('says how the line starts once the tracking of its product is known', async () => {
      const { fixture, emitted } = render({ lines: [line(1, { productId: 'p1' }), line(2, { productId: 'p2' })], stockTracking: true, tracking: 'serial' });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(emitted.tracked).toHaveBeenCalledWith({ index: 0, value: part() });
      expect(emitted.tracked).toHaveBeenCalledWith({ index: 1, value: part() });
    });

    it('says nothing for a product that is not tracked', async () => {
      const { fixture, emitted } = render({ lines: [line(1, { productId: 'p1' })], stockTracking: true, tracking: 'none' });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(emitted.tracked).not.toHaveBeenCalled();
    });

    it('passes the changes of the lots up with the position of the line', () => {
      const { fixture, emitted } = render({ lines: [line(1), line(2, { productId: 'p2', tracked: part() })], stockTracking: true });
      const next = part({ serials: ['A1'] });
      tracking(fixture)[0].componentInstance.valueChange.emit(next);
      expect(emitted.tracked).toHaveBeenCalledWith({ index: 1, value: next });
    });

    it('shows no quantity field for a line whose quantity comes from its serial numbers, and says the quantity', () => {
      const { root, labels } = render({ lines: [line(1, { productId: 'p1', tracked: part({ serials: ['A1', 'A2'] }) })], stockTracking: true });
      expect(labels()).not.toContain('Quantità');
      expect(root.querySelector('.derived')?.textContent).toContain('WAREHOUSE.LOTS.LINE.DERIVED {"quantity":"2"}');
    });

    it('asks the quantity of a line with lots that are not named one by one', () => {
      const { labels, root } = render({ lines: [line(1, { productId: 'p1', tracked: part({ tracking: 'lot', mode: 'auto' }) })], stockTracking: true });
      expect(labels()).toContain('Quantità');
      expect(root.querySelector('.derived')).toBeNull();
    });

    it('takes the quantity of a line with named lots from the lots', () => {
      const { root } = render({ lines: [line(1, { productId: 'p1', tracked: part({ tracking: 'lot', mode: 'existing', lots: [{ lotId: 'l1', quantity: '1,5' }, { lotId: 'l2', quantity: '2' }] }) })], stockTracking: true });
      expect(root.querySelector('.derived')?.textContent).toContain('WAREHOUSE.LOTS.LINE.DERIVED');
    });

    it('does not offer to add up two lines when the second is of a tracked product', () => {
      const { root, button } = render({ lines: [line(1, { productId: 'p1' }), line(2, { productId: 'p1', tracked: part({ tracking: 'lot' }) })], stockTracking: true });
      expect(root.querySelector('.duplicate')).not.toBeNull();
      expect(button('WAREHOUSE.LINES.MERGE')).toBeUndefined();
      expect(button('WAREHOUSE.LINES.CLEAR_PRODUCT')).toBeDefined();
    });

    it('does not offer to add up two lines when the first is of a tracked product', () => {
      const { button } = render({ lines: [line(1, { productId: 'p1', tracked: part({ tracking: 'lot' }) }), line(2, { productId: 'p1' })], stockTracking: true });
      expect(button('WAREHOUSE.LINES.MERGE')).toBeUndefined();
    });

    it('offers to add up two lines of a product that is not tracked', () => {
      expect(render({ lines: [line(1, { productId: 'p1' }), line(2, { productId: 'p1' })], stockTracking: true }).button('WAREHOUSE.LINES.MERGE')).toBeDefined();
    });

    it('shows the refusal of the server under the lots of the line, and the problem once the line was touched', () => {
      const { fixture, fields } = render({ lines: [line(1, { productId: 'p1', tracked: part({ serials: ['refused'] }) })], stockTracking: true });
      const component = tracking(fixture)[0].componentInstance;
      expect(component.serverError()).toBe('Matricola già in giacenza');
      expect(component.showIssue()).toBe(false);
      fields[0].tracked().markAsTouched();
      fixture.detectChanges();
      expect(component.showIssue()).toBe(true);
    });

    it('moves the focus to the first quantity that is typed when the neighbour has none', () => {
      const derived = part({ serials: ['A1'] });
      const { root, fixture } = render({ lines: [line(1, { tracked: derived }), line(2, { tracked: derived }), line(3)] });
      document.body.appendChild(root);
      const removes = () => [...root.querySelectorAll<HTMLButtonElement>('article .head button')];
      removes()[0].click();
      expect(document.activeElement).toBe(root.querySelector('input[inputmode="decimal"]'));
      removes()[2].click();
      expect(document.activeElement).toBe(root.querySelector('input[inputmode="decimal"]'));
      root.remove();
      fixture.destroy();
    });

    it('moves no focus when no line has a quantity to type', () => {
      const derived = part({ serials: ['A1'] });
      const { root, fixture, emitted } = render({ lines: [line(1, { tracked: derived }), line(2, { tracked: derived })] });
      document.body.appendChild(root);
      root.querySelectorAll<HTMLButtonElement>('article .head button')[0].click();
      expect(emitted.remove).toHaveBeenCalledWith(0);
      root.remove();
      fixture.destroy();
    });

    it('shows no box of information when it is turned off', () => {
      expect(render({ lines: [line(1, { productId: 'p1' })], groupId: 'g1', showInfo: false }).root.querySelector('fc-product-info')).toBeNull();
    });
  });
});
