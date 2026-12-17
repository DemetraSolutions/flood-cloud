import { ErrorHandler, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FieldTree } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { backend, provideApiTesting, settle } from '../../../testing/api';
import { echoTranslations } from '../../../testing/document-editor';
import { signIn } from '../../../testing/session';
import { fakeApiError, fakeRule } from '../../../testing/warehouse';
import { ReferenceApi } from '../../core/reference/reference-api';
import { TextField } from '../../shared/ui/text-field/text-field';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { Select } from '../../shared/ui/select/select';
import { SearchCombobox } from '../../shared/ui/search-combobox/search-combobox';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { LoadImport } from './load-import';
import { LoadPreview, LoadPreviewLine } from './load-preview';
import { MovementLines } from './movement-lines';
import { emptyLine, LineModel } from './movement-model';
import { StockForm, StockModel } from './stock-form';
import { StorageSelect } from './storage-select';
import { TrackedPart } from './tracking.types';
import { WarehouseApi } from './warehouse-api';
import { MovementDetail, SetupPlace, SetupRule } from './warehouse.types';
import { fakeMovementDetail } from '../../../testing/warehouse';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const NEW_ID = '665f1c2e9b1d4a0012ab3599';
const PLACES: SetupPlace[] = [
  {
    id: BAR,
    name: 'Bar Centrale',
    companyId: 'c1',
    companyName: 'Uno',
    storages: [
      { id: 's1', name: 'Cantina', cash: false },
      { id: 's2', name: 'Cucina', cash: false },
    ],
  },
  { id: PUB, name: 'Pub Nord', companyId: 'c1', companyName: 'Uno', storages: [] },
];
const RULES = [
  fakeRule({ id: 'r-sup', name: 'Da fornitore', counterpart: 'suppliers' }),
  fakeRule({ id: 'r-cus', name: 'Reso cliente', counterpart: 'customers' }),
  fakeRule({ id: 'r-in', name: 'Interno', counterpart: null }),
  fakeRule({ id: 'r-un', name: 'Scarico cliente', type: 'D', counterpart: 'customers' }),
];
const ALL = ['products:read'];
const SERIAL: TrackedPart = { tracking: 'serial', mode: 'auto', lots: [], newLots: [], unassigned: '', serials: ['A1', 'A2'] };
const NEW_LOT: TrackedPart = { tracking: 'lot', mode: 'new', lots: [], newLots: [{ code: 'L1', expiry: '', quantity: '5' }], unassigned: '', serials: [] };

/** The members of the form the template does not reach by their public name. */
interface Page {
  model: WritableSignal<StockModel>;
  stockForm: FieldTree<StockModel>;
  ruleOptions(): { value: string; label: string }[];
  listOptions(): { value: string; label: string }[];
  needsSupplier(): boolean;
  allowsCustomer(): boolean;
  run: { failure(): string | null; problems(): readonly string[] };
  submitting(): boolean;
  supplierSearch(): ((text: string) => Promise<{ value: string; label: string }[]>) | null;
  customerSearch(): ((text: string) => Promise<{ value: string; label: string }[]>) | null;
  productSearch(): unknown;
  onSupplier(option: { value: string; label: string } | null): void;
  onCustomer(option: { value: string; label: string } | null): void;
  onRule(id: string): void;
  dirty(): boolean;
}

interface Options {
  type?: 'L' | 'D';
  permissions?: string[];
  rules?: SetupRule[];
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  echoTranslations();
  const permissions = options.permissions ?? ALL;
  signIn({ role: 'SA', groupId: GROUP, permissions });
  const api = TestBed.inject(WarehouseApi);
  const products = vi.spyOn(api, 'products').mockResolvedValue([{ value: 'p1', label: 'Birra' }]);
  vi.spyOn(api, 'productInfo').mockResolvedValue({ stock: {}, costs: null, price: null });
  const create = vi.spyOn(api, 'createMovement').mockResolvedValue(fakeMovementDetail({ id: NEW_ID }) as MovementDetail);
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockImplementation((_group, kind) =>
    Promise.resolve({
      data: kind === 'suppliers' ? [{ id: 'sup1', name: 'Fornitore Uno', priceLists: [{ id: 'l1', name: 'Listino 1' }] }, { id: 'sup2', name: 'Fornitore Due' }] : [{ id: 'cus1', name: 'Cliente Uno' }],
      page: { limit: 25, next: null },
    }),
  );
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const success = vi.spyOn(TestBed.inject(ToastService), 'success');
  const fixture = TestBed.createComponent(StockForm);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('type', options.type ?? 'L');
  fixture.componentRef.setInput('places', PLACES);
  fixture.componentRef.setInput('rules', options.rules ?? RULES);
  fixture.componentRef.setInput('currency', 'EUR');
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  fixture.detectChanges();
  await view();
  const root = fixture.nativeElement as HTMLElement;
  const page = fixture.componentInstance as unknown as Page;
  const selects = () => fixture.debugElement.queryAll(By.directive(Select)).map((s) => s.componentInstance as Select);
  const selectOf = (label: string) => selects().find((s) => s.label() === label);
  const comboboxes = () => fixture.debugElement.queryAll(By.directive(SearchCombobox)).map((c) => c.componentInstance as SearchCombobox);
  const comboboxOf = (label: string) => comboboxes().find((c) => c.label() === label);
  const lines = () => fixture.debugElement.query(By.directive(MovementLines)).componentInstance as MovementLines;
  const picker = () => fixture.debugElement.query(By.directive(StorageSelect)).componentInstance as StorageSelect;
  const patch = (changes: Partial<StockModel>) => page.model.update((model) => ({ ...model, ...changes }));
  const line = (changes: Partial<LineModel> = {}): LineModel => ({ ...emptyLine(1), productId: 'p1', label: 'Birra', quantity: '2,5', ...changes });
  /** A model the form accepts. */
  const fill = (changes: Partial<StockModel> = {}) => patch({ placeId: BAR, storageId: 's1', ruleId: 'r-in', lines: [line()], ...changes });
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const errorsOf = (field: unknown) => (field as () => { errors(): { kind: string }[] })().errors().map((error) => error.kind);
  return { fixture, root, page, view, selects, selectOf, comboboxOf, lines, picker, patch, line, fill, submit, errorsOf, create, products, lookup, navigate, success };
}

describe('StockForm', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
  });

  describe('the rule', () => {
    it('offers the rules of the kind of the movement', async () => {
      const { page, selectOf } = await render();
      expect(page.ruleOptions().map((o) => o.value)).toEqual(['r-sup', 'r-cus', 'r-in']);
      expect(selectOf('WAREHOUSE.NEW.RULE')).toBeDefined();
    });

    it('offers the unload rules to an unload, and names the form after the kind', async () => {
      const { page, root } = await render({ type: 'D' });
      expect(page.ruleOptions().map((o) => o.value)).toEqual(['r-un']);
      expect(root.querySelector('form')?.id).toBe('movement-form-D');
      expect(root.querySelector('button[type="submit"]')?.textContent).toContain('WAREHOUSE.NEW.UNLOAD_SUBMIT');
    });

    it('has no rule to offer when the group has none, and needs no supplier', async () => {
      const { page } = await render({ rules: [] });
      expect(page.ruleOptions()).toEqual([]);
      expect(page.needsSupplier()).toBe(false);
    });

    it('asks for a supplier and for prices when the rule has suppliers', async () => {
      const { selectOf, comboboxOf, lines, page, view } = await render();
      expect(comboboxOf('WAREHOUSE.NEW.SUPPLIER')).toBeUndefined();
      selectOf('WAREHOUSE.NEW.RULE')!.value.set('r-sup');
      expect(page.model().ruleId).toBe('r-sup');
      expect(page.needsSupplier()).toBe(true);
      expect(page.allowsCustomer()).toBe(false);
      await view();
      expect(lines().pricing()).toBe(true);
    });

    it('offers a customer when the rule has customers, and none when it is internal', async () => {
      const { selectOf, comboboxOf, view } = await render();
      selectOf('WAREHOUSE.NEW.RULE')!.value.set('r-cus');
      await view();
      expect(comboboxOf('WAREHOUSE.NEW.CUSTOMER')).toBeDefined();
      expect(comboboxOf('WAREHOUSE.NEW.SUPPLIER')).toBeUndefined();
      selectOf('WAREHOUSE.NEW.RULE')!.value.set('r-in');
      await view();
      expect(comboboxOf('WAREHOUSE.NEW.CUSTOMER')).toBeUndefined();
    });

    it('drops the supplier and the list when the new rule has none, and the customer when it is not for customers', async () => {
      const { page, patch, selectOf } = await render();
      patch({ ruleId: 'r-sup', supplierId: 'sup1', supplierLabel: 'Uno', listId: 'l1', customerId: 'cus1', customerLabel: 'Cli' });
      page.onRule('r-sup');
      expect(page.model()).toMatchObject({ supplierId: 'sup1', supplierLabel: 'Uno', listId: 'l1', customerId: '', customerLabel: '' });
      selectOf('WAREHOUSE.NEW.RULE')!.value.set('r-cus');
      patch({ customerId: 'cus1', customerLabel: 'Cli' });
      page.onRule('r-cus');
      expect(page.model()).toMatchObject({ supplierId: '', supplierLabel: '', listId: '', customerId: 'cus1', customerLabel: 'Cli' });
      page.onRule('unknown');
      expect(page.model()).toMatchObject({ ruleId: 'unknown', supplierId: '', customerId: '' });
    });
  });

  describe('supplier and customer', () => {
    it('searches the suppliers and learns their price lists', async () => {
      const { page, selectOf, comboboxOf, lookup, view } = await render();
      selectOf('WAREHOUSE.NEW.RULE')!.value.set('r-sup');
      await view();
      const box = comboboxOf('WAREHOUSE.NEW.SUPPLIER')!;
      const found = await box.search()('forn');
      expect(lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { q: 'forn', limit: 25 });
      expect(found).toEqual([{ value: 'sup1', label: 'Fornitore Uno' }, { value: 'sup2', label: 'Fornitore Due' }]);
      expect(page.listOptions()).toEqual([]);
      box.choice.emit(found[0]);
      await view();
      expect(page.model()).toMatchObject({ supplierId: 'sup1', supplierLabel: 'Fornitore Uno', listId: '' });
      expect(page.listOptions()).toEqual([{ value: 'l1', label: 'Listino 1' }]);
      expect(selectOf('WAREHOUSE.NEW.SUPPLIER_LIST')).toBeDefined();
      box.choice.emit(found[1]);
      await view();
      expect(page.listOptions()).toEqual([]);
      expect(selectOf('WAREHOUSE.NEW.SUPPLIER_LIST')).toBeUndefined();
      box.choice.emit(null);
      expect(page.model().supplierId).toBe('');
    });

    it('searches the customers and clears the choice', async () => {
      const { page, selectOf, comboboxOf, lookup, view } = await render();
      selectOf('WAREHOUSE.NEW.RULE')!.value.set('r-cus');
      await view();
      const box = comboboxOf('WAREHOUSE.NEW.CUSTOMER')!;
      const found = await box.search()('cli');
      expect(lookup).toHaveBeenCalledWith(GROUP, 'customers', { q: 'cli', limit: 25 });
      box.choice.emit(found[0]);
      expect(page.model()).toMatchObject({ customerId: 'cus1', customerLabel: 'Cliente Uno' });
      box.choice.emit(null);
      expect(page.model()).toMatchObject({ customerId: '', customerLabel: '' });
    });

    it('cannot search suppliers, customers or products without products:read', async () => {
      const { page, selectOf, view, root } = await render({ permissions: [] });
      expect(page.supplierSearch()).toBeNull();
      expect(page.customerSearch()).toBeNull();
      expect(page.productSearch()).toBeNull();
      selectOf('WAREHOUSE.NEW.RULE')!.value.set('r-sup');
      await view();
      expect(root.textContent).toContain('WAREHOUSE.NEW.NEEDS_PRODUCTS');
      selectOf('WAREHOUSE.NEW.RULE')!.value.set('r-cus');
      await view();
      expect(root.querySelector('fc-search-combobox[ng-reflect-label]')).toBeNull();
    });

    it('searches the products of the warehouse for the lines', async () => {
      const { lines, products } = await render();
      expect(await lines().search()!('bir')).toEqual([{ value: 'p1', label: 'Birra' }]);
      expect(products).toHaveBeenCalledWith(GROUP, 'bir', false);
    });
  });

  describe('the lines and the storage', () => {
    it('adds, removes, picks and merges lines', async () => {
      const { page, lines, view } = await render();
      lines().add.emit();
      lines().add.emit();
      await view();
      expect(page.model().lines.map((l) => l.key)).toEqual([1, 2, 3]);
      lines().pick.emit({ index: 0, option: { value: 'p1', label: 'Birra' } });
      lines().pick.emit({ index: 1, option: { value: 'p1', label: 'Birra' } });
      await view();
      expect(page.model().lines.map((l) => l.productId)).toEqual(['p1', 'p1', '']);
      lines().merge.emit({ from: 1, into: 0 });
      await view();
      expect(page.model().lines.map((l) => l.key)).toEqual([1, 3]);
      lines().remove.emit(1);
      await view();
      expect(page.model().lines.map((l) => l.key)).toEqual([1]);
      lines().pick.emit({ index: 0, option: null });
      expect(page.model().lines[0].productId).toBe('');
    });

    it('removes the line holding the focus after a failed submit without touching an orphan field', async () => {
      const { fixture, page, fill, submit, view, root, lines } = await render();
      document.body.appendChild(root);
      fill();
      lines().add.emit();
      await view();
      await submit();
      const inputs = () => [...root.querySelectorAll<HTMLInputElement>('article.line')].map((a) => a.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!);
      expect(inputs()).toHaveLength(2);
      inputs()[1].focus();
      expect(document.activeElement).toBe(inputs()[1]);
      // Browsers fire blur on the focused element while it is detached (jsdom does not).
      const detach = Element.prototype.remove;
      const errors: unknown[] = [];
      vi.spyOn(TestBed.inject(ErrorHandler), 'handleError').mockImplementation((error) => void errors.push(error));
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
      root.querySelectorAll<HTMLButtonElement>('article.line')[1].querySelector<HTMLButtonElement>('.head button')!.click();
      await view();
      expect(errors).toEqual([]);
      expect(page.model().lines.map((l) => l.key)).toEqual([1]);
      expect(document.activeElement?.closest('article')?.getAttribute('aria-label')).toBe('WAREHOUSE.LINES.TITLE {"position":1}');
      root.remove();
      fixture.destroy();
    });

    it('chooses the storage and clears it when the point of sale changes', async () => {
      const { page, picker, view } = await render();
      picker().placeId.set(BAR);
      await view();
      picker().storageId.set('s2');
      await view();
      expect(page.model()).toMatchObject({ placeId: BAR, storageId: 's2' });
      picker().placeId.set(PUB);
      await view();
      expect(page.model()).toMatchObject({ placeId: PUB, storageId: '' });
    });
  });

  describe('lots and serial numbers', () => {
    it('keeps what a line says about its lots or serial numbers', async () => {
      const { page, lines, view } = await render();
      lines().tracked.emit({ index: 0, value: SERIAL });
      await view();
      expect(page.model().lines[0].tracked).toEqual(SERIAL);
    });

    it('asks the lots of a load as a load and those of an unload as an unload', async () => {
      expect((await render()).lines().kind()).toBe('load');
      TestBed.resetTestingModule();
      expect((await render({ type: 'D' })).lines().kind()).toBe('unload');
    });

    it('writes a load of serial numbers with the numbers and a load with a new lot, the quantity coming from the numbers', async () => {
      const { page, fill, line, submit, create, errorsOf } = await render();
      fill({ lines: [line({ quantity: '', tracked: SERIAL }), line({ key: 2, productId: 'p2', quantity: '5', tracked: NEW_LOT })] });
      await submit();
      expect(errorsOf(page.stockForm.lines[0].quantity)).toEqual([]);
      expect(create.mock.calls[0][1]).toMatchObject({
        lines: [
          { productId: 'p1', quantity: 2, serials: ['A1', 'A2'] },
          { productId: 'p2', quantity: 5, newLot: { code: 'L1' } },
        ],
      });
    });

    it('does not send a line whose lot or serial numbers are missing', async () => {
      const { page, fill, line, submit, create, errorsOf } = await render();
      fill({ lines: [line({ quantity: '', tracked: { ...SERIAL, serials: [] } })] });
      await submit();
      expect(errorsOf(page.stockForm.lines[0].tracked)).toEqual(['incorrect']);
      expect(create).not.toHaveBeenCalled();
    });

    it('shows a 422 for the serial numbers of a line under that line', async () => {
      const { page, fill, line, submit, create } = await render();
      create.mockRejectedValue(fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'lines.0.serials', issue: 'serialsRequired' }]));
      fill({ lines: [line({ quantity: '', tracked: SERIAL })] });
      await submit();
      expect(page.stockForm.lines[0].tracked().errors()[0].message).toBe('WAREHOUSE.LOTS.ERROR.SERIALS_REQUIRED');
      expect(page.run.problems()).toEqual([]);
    });

    it('shows a 409 of the state of the lots or serial numbers under the line too', async () => {
      const { page, fill, line, submit, create } = await render({ type: 'D' });
      create.mockRejectedValue(fakeApiError(409, 'CONFLICT', [{ field: 'lines.0.lots', issue: 'lotInsufficient' }]));
      fill({ ruleId: 'r-un', lines: [line({ quantity: '', tracked: SERIAL })] });
      await submit();
      expect(page.stockForm.lines[0].tracked().errors()[0].message).toBe('WAREHOUSE.LOTS.ERROR.LOT_INSUFFICIENT');
    });
  });

  describe('unsaved work', () => {
    it('has work in it as soon as a line, the note, the document number or the supplier is filled, until it is written', async () => {
      const { fixture, page, patch, fill, submit, line, view } = await render();
      await view();
      expect(page.dirty()).toBe(false);
      for (const changes of [{ note: 'x' }, { documentNumber: '1' }, { supplierId: 'sup1' }, { lines: [line()] }]) {
        patch(changes);
        expect(page.dirty()).toBe(true);
        patch({ note: '', documentNumber: '', supplierId: '', lines: [emptyLine(1)] });
        expect(page.dirty()).toBe(false);
      }
      fill();
      await view();
      await submit();
      expect(page.dirty()).toBe(false);
      await view();
    });
  });

  describe('validation', () => {
    it('does not send an empty form and shows what is missing', async () => {
      const { page, create, submit, root } = await render();
      await submit();
      expect(create).not.toHaveBeenCalled();
      expect(page.stockForm.placeId().errors().map((e) => e.kind)).toEqual(['required']);
      expect(root.textContent).toContain('FORM.ISSUE.REQUIRED');
    });

    it('asks for a supplier only when the rule has suppliers', async () => {
      const { page, fill, errorsOf } = await render();
      fill({ ruleId: 'r-in' });
      expect(errorsOf(page.stockForm.supplierId)).toEqual([]);
      fill({ ruleId: 'r-sup' });
      expect(errorsOf(page.stockForm.supplierId)).toEqual(['required']);
      fill({ ruleId: 'r-sup', supplierId: 'sup1' });
      expect(errorsOf(page.stockForm.supplierId)).toEqual([]);
    });

    it('checks the date and time, the document and the texts', async () => {
      const { page, patch, errorsOf, line } = await render();
      patch({ dateTime: '' });
      expect(errorsOf(page.stockForm.dateTime)).toEqual(['required']);
      patch({ dateTime: '2026-13-45T99:99' });
      expect(errorsOf(page.stockForm.dateTime)).toEqual(['format']);
      patch({ dateTime: '2026-12-04T10:30' });
      expect(errorsOf(page.stockForm.dateTime)).toEqual([]);
      patch({ documentType: 'x'.repeat(41), documentNumber: 'x'.repeat(41), documentDate: '04/12/2026' });
      expect(errorsOf(page.stockForm.documentType)).toEqual(['maxLength']);
      expect(errorsOf(page.stockForm.documentNumber)).toEqual(['maxLength']);
      expect(errorsOf(page.stockForm.documentDate)).toEqual(['format']);
      patch({ documentType: 'DDT', documentNumber: '12', documentDate: '2026-12-03' });
      expect(errorsOf(page.stockForm.documentType)).toEqual([]);
      expect(errorsOf(page.stockForm.documentDate)).toEqual([]);
      patch({ documentDate: '' });
      expect(errorsOf(page.stockForm.documentDate)).toEqual([]);
      patch({ lines: [line({ supplierCode: 'x'.repeat(65), supplierName: 'x'.repeat(201), price: 'x', tax: '101', discount1: '-1', discount2: '101', discount3: 'z', quantity: '0' })] });
      const first = page.stockForm.lines[0];
      expect(errorsOf(first.supplierCode)).toEqual(['maxLength']);
      expect(errorsOf(first.supplierName)).toEqual(['maxLength']);
      expect(errorsOf(first.price)).toEqual(['format']);
      expect(errorsOf(first.tax)).toEqual(['maximum']);
      expect(errorsOf(first.discount1)).toEqual(['format']);
      expect(errorsOf(first.discount2)).toEqual(['maximum']);
      expect(errorsOf(first.discount3)).toEqual(['format']);
      expect(errorsOf(first.quantity)).toEqual(['minimum']);
    });

    it('marks a field as touched when the user leaves it', async () => {
      const { fixture, page, selectOf, view } = await render();
      fixture.debugElement.queryAll(By.directive(TextField)).forEach((field) => (field.componentInstance as TextField).blurred.emit());
      fixture.debugElement.queryAll(By.directive(Textarea)).forEach((field) => (field.componentInstance as Textarea).blurred.emit());
      selectOf('WAREHOUSE.NEW.RULE')!.blurred.emit();
      await view();
      expect(page.stockForm.ruleId().touched()).toBe(true);
      expect(page.stockForm.documentDate().touched()).toBe(true);
      expect(page.stockForm.note().touched()).toBe(true);
    });

    it('asks for a product on each line, and for a different one', async () => {
      const { page, patch, line, errorsOf } = await render();
      patch({ lines: [line({ productId: '' }), line({ key: 2, productId: 'p1' }), line({ key: 3, productId: 'p1' })] });
      expect(errorsOf(page.stockForm.lines[0].productId)).toEqual(['required']);
      expect(errorsOf(page.stockForm.lines[1].productId)).toEqual(['duplicate']);
      patch({ lines: [line(), line({ key: 2, productId: 'p2' })] });
      expect(errorsOf(page.stockForm.lines[1].productId)).toEqual([]);
    });
  });

  describe('saving', () => {
    it('writes a load from a supplier with its prices and opens the movement', async () => {
      const { page, fill, line, submit, create, navigate, success } = await render();
      fill({
        ruleId: 'r-sup',
        supplierId: 'sup1',
        supplierLabel: 'Fornitore Uno',
        listId: 'l1',
        dateTime: '2026-12-04T10:30',
        documentType: ' DDT ',
        documentNumber: '12',
        documentDate: '2026-12-03',
        note: ' prima consegna ',
        lines: [line({ price: '10', discount1: '10', supplierCode: 'A1' })],
      });
      await submit();
      expect(create).toHaveBeenCalledTimes(1);
      const [group, body, key] = create.mock.calls[0];
      expect(group).toBe(GROUP);
      expect(body).toEqual({
        type: 'L',
        date: new Date('2026-12-04T10:30').toISOString(),
        placeId: BAR,
        storageId: 's1',
        ruleId: 'r-sup',
        supplierId: 'sup1',
        documentType: 'DDT',
        documentNumber: '12',
        documentDate: '2026-12-03',
        note: 'prima consegna',
        lines: [{ productId: 'p1', quantity: 2.5, price: 10, discount1: 10, supplierCode: 'A1', supplierListId: 'l1' }],
      });
      expect(key).toMatch(/^[0-9a-f-]{36}$/);
      expect(success).toHaveBeenCalledWith('WAREHOUSE.NEW.LOAD_DONE');
      expect(navigate).toHaveBeenCalledWith(['/groups', GROUP, 'warehouse', 'movements', NEW_ID]);
      expect(page.submitting()).toBe(false);
    });

    it('writes an unload for a customer, without supplier fields', async () => {
      const { fill, patch, submit, create, success } = await render({ type: 'D' });
      fill({ ruleId: 'r-un' });
      patch({ customerId: 'cus1', supplierId: 'sup1' });
      await submit();
      expect(create.mock.calls[0][1]).toEqual({
        type: 'D',
        date: expect.any(String),
        placeId: BAR,
        storageId: 's1',
        ruleId: 'r-un',
        customerId: 'cus1',
        lines: [{ productId: 'p1', quantity: 2.5 }],
      });
      expect(success).toHaveBeenCalledWith('WAREHOUSE.NEW.UNLOAD_DONE');
    });

    it('shows what the server refused under the fields and in the list of problems, and keeps the form', async () => {
      const { page, fill, submit, create, navigate, root } = await render();
      create.mockRejectedValue(
        fakeApiError(422, 'VALIDATION_ERROR', [
          { field: 'lines.0.quantity', issue: 'invalidStock' },
          { field: 'storageId', issue: 'invalid' },
          { field: 'nothing.here', issue: 'invalid' },
        ]),
      );
      fill();
      await submit();
      expect(page.stockForm.lines[0].quantity().errors()[0].message).toBe('WAREHOUSE.ERROR.INVALID_STOCK');
      expect(page.stockForm.storageId().errors()).toHaveLength(1);
      expect(page.run.problems()).toEqual(['WAREHOUSE.ERROR.PROBLEM_FIELD {"field":"nothing.here","text":"FORM.ISSUE.INVALID"}']);
      expect(root.querySelector('.problems li')?.textContent).toContain('nothing.here');
      expect(page.model().lines[0].quantity).toBe('2,5');
      expect(navigate).not.toHaveBeenCalled();
      expect(page.submitting()).toBe(false);
    });

    it('explains a storage being reset', async () => {
      const { page, fill, submit, create, root } = await render();
      create.mockRejectedValue(fakeApiError(409, 'CONFLICT', [{ field: 'storageId', issue: 'resetInProgress' }]));
      fill();
      await submit();
      expect(page.run.failure()).toBe('WAREHOUSE.ERROR.RESET_IN_PROGRESS');
      expect(root.textContent).toContain('WAREHOUSE.ERROR.RESET_IN_PROGRESS');
    });

    it('says the outcome is not known after a server failure, and retries with the same key until the body changes', async () => {
      const { page, fill, patch, submit, create } = await render();
      create.mockRejectedValue(fakeApiError(503, 'SERVICE_UNAVAILABLE'));
      fill();
      await submit();
      expect(page.run.failure()).toBe('WAREHOUSE.ERROR.UNCERTAIN_CREATE');
      await submit();
      expect(create.mock.calls[1][2]).toBe(create.mock.calls[0][2]);
      patch({ note: 'cambiata' });
      await submit();
      expect(create.mock.calls[2][2]).not.toBe(create.mock.calls[0][2]);
      create.mockResolvedValue(fakeMovementDetail({ id: NEW_ID }));
      await submit();
      expect(page.run.failure()).toBeNull();
      await submit();
      expect(create.mock.calls[4][2]).not.toBe(create.mock.calls[3][2]);
    });

    it('shows any other failure with the common message', async () => {
      const { page, fill, submit, create } = await render();
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      create.mockRejectedValue(new Error('boom'));
      fill();
      await submit();
      expect(page.run.failure()).toBe('ERRORS.GENERIC.MESSAGE');
    });

    it('shows a 422 without details as a message', async () => {
      const { page, fill, submit, create } = await render();
      create.mockRejectedValue(fakeApiError(422, 'VALIDATION_ERROR'));
      fill();
      await submit();
      expect(page.run.failure()).not.toBeNull();
    });
  });
});


describe('StockForm: the load read from an electronic invoice', () => {
  afterEach(() => {
    backend().match(() => true);
    vi.restoreAllMocks();
  });

  const row = (overrides: Partial<LoadPreviewLine> = {}): LoadPreviewLine => ({
    index: 0,
    description: 'Birra chiara',
    quantity: 24,
    unit: 'PZ',
    price: 1.2,
    tax: 22,
    discount1: 10,
    supplierCode: 'BC',
    supplierName: 'Birra chiara',
    barcode: null,
    productId: 'p1',
    product: { code: 'P1', name: 'Birra' },
    matchedBy: 'supplierCode',
    ambiguous: false,
    ...overrides,
  });
  const preview = (overrides: Partial<LoadPreview> = {}): LoadPreview => ({
    file: { kind: 'xml', signature: 'none' },
    company: { id: 'c1', name: 'Uno' },
    type: 'L',
    suggestedRuleId: 'r-sup',
    date: '2026-12-03',
    document: { type: 'TD01', number: '17', date: '2026-12-03', currency: 'EUR' },
    supplier: { name: 'Fornitore Uno', vatNumber: '1', taxCode: null, match: { kind: 'existing', contactId: 'sup1', displayName: 'Fornitore Uno', isSupplier: true, ambiguous: false } },
    lines: [row(), row({ index: 1, productId: null, product: null })],
    unmatched: 1,
    duplicate: null,
    issues: [],
    ...overrides,
  });
  const importer = (ui: Awaited<ReturnType<typeof render>>) => ui.fixture.debugElement.query(By.directive(LoadImport)).componentInstance as LoadImport;

  it('offers the import in the load tab only', async () => {
    expect((await render()).root.querySelector('fc-load-import')).not.toBeNull();
    TestBed.resetTestingModule();
    expect((await render({ type: 'D' })).root.querySelector('fc-load-import')).toBeNull();
  });

  it('fills the day, the rule, the supplier, the document and the lines, and leaves the unmatched lines without product', async () => {
    const ui = await render();
    importer(ui).imported.emit(preview());
    await ui.view();
    const model = ui.page.model();
    expect(model).toMatchObject({
      dateTime: '2026-12-03T12:00',
      ruleId: 'r-sup',
      supplierId: 'sup1',
      supplierLabel: 'Fornitore Uno',
      listId: '',
      documentType: 'TD01',
      documentNumber: '17',
      documentDate: '2026-12-03',
    });
    expect(model.lines.map((item) => [item.productId, item.quantity, item.price, item.discount1])).toEqual([
      ['p1', '24', '1.2', '10'],
      ['', '24', '1.2', '10'],
    ]);
    expect(model.lines[0].key).not.toBe(model.lines[1].key);
    expect(ui.page.dirty()).toBe(true);
  });

  it('keeps the rule chosen when the group has no proposal, leaves the supplier to the user when not found, and keeps the lines when the file has none', async () => {
    const ui = await render();
    ui.patch({ ruleId: 'r-in' });
    const before = ui.page.model().lines;
    importer(ui).imported.emit(preview({ suggestedRuleId: null, supplier: { name: 'X', vatNumber: null, taxCode: null, match: { kind: 'missing' } }, lines: [] }));
    await ui.view();
    expect(ui.page.model()).toMatchObject({ ruleId: 'r-in', supplierId: '', supplierLabel: '' });
    expect(ui.page.model().lines).toBe(before);
  });

  it('keeps the rule chosen when the proposal is not among the rules of the form, and an existing supplier without a name has no label', async () => {
    const ui = await render();
    ui.patch({ ruleId: 'r-in' });
    importer(ui).imported.emit(preview({ suggestedRuleId: 'unknown', supplier: { name: null, vatNumber: null, taxCode: null, match: { kind: 'existing', contactId: 'sup2', displayName: null, isSupplier: true, ambiguous: false } } }));
    await ui.view();
    expect(ui.page.model()).toMatchObject({ ruleId: 'r-in', supplierId: 'sup2', supplierLabel: '' });
  });
});
