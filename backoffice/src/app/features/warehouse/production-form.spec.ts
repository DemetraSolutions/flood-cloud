import { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FieldTree } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { provideApiTesting, settle } from '../../../testing/api';
import { echoTranslations } from '../../../testing/document-editor';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { fakeApiError, fakeMovementDetail } from '../../../testing/warehouse';
import { ReferenceApi } from '../../core/reference/reference-api';
import { SearchCombobox } from '../../shared/ui/search-combobox/search-combobox';
import { TextField } from '../../shared/ui/text-field/text-field';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { ProductionForm, ProductionModel } from './production-form';
import { StorageSelect } from './storage-select';
import { TrackingApi } from './tracking-api';
import { TrackedPart } from './tracking.types';
import { BillComponent, WarehouseApi } from './warehouse-api';
import { OperationResult, SetupPlace } from './warehouse.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const STORAGES = [
  { id: 's1', name: 'Cantina', cash: false },
  { id: 's2', name: 'Cucina', cash: false },
];
const PLACES: SetupPlace[] = [
  { id: BAR, name: 'Bar Centrale', companyId: 'c1', companyName: 'Uno', storages: STORAGES },
  { id: PUB, name: 'Pub Nord', companyId: 'c1', companyName: 'Uno', storages: STORAGES },
];
const COMPONENTS: BillComponent[] = [
  { productId: 'c1', quantity: 0.2, waste: 10 },
  { productId: 'c2', quantity: 3, waste: 0 },
];

/** The members of the form the template does not reach by their public name. */
interface Page {
  dirty(): boolean;
  model: WritableSignal<ProductionModel>;
  productionForm: FieldTree<ProductionModel>;
  run: { failure(): string | null; problems(): readonly string[] };
  submitting(): boolean;
  productSearch(): ((text: string) => Promise<{ value: string; label: string }[]>) | null;
  consumptions(): { productId: string; name: string; quantity: number }[] | null;
  billFailed(): boolean;
  serverIssue(): string | null;
  onTracked(tracked: TrackedPart): void;
  consumptionRows(): unknown[];
}

interface Options {
  permissions?: string[];
  components?: Promise<readonly BillComponent[]> | readonly BillComponent[];
  /** Turns the tracking of lots and serial numbers on, the finished product having this tracking. */
  tracking?: 'lot' | 'serial';
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  echoTranslations();
  signIn({
    role: 'SA',
    groupId: GROUP,
    permissions: options.permissions ?? ['products:read'],
    ...(options.tracking === undefined ? {} : { groupFeatures: fakeFeatureFlags(false, { stockTracking: true }) }),
  });
  if (options.tracking !== undefined) {
    vi.spyOn(TestBed.inject(TrackingApi), 'product').mockResolvedValue({ tracking: options.tracking, lots: [{ id: 'l1', code: 'L1', expiry: null }] });
  }
  const api = TestBed.inject(WarehouseApi);
  const products = vi.spyOn(api, 'products').mockResolvedValue([{ value: 'pc1', label: 'Pizza' }]);
  const components = vi.spyOn(api, 'components').mockImplementation(() => Promise.resolve(options.components ?? COMPONENTS));
  const lookupNames = vi.spyOn(TestBed.inject(ReferenceApi), 'lookupNames').mockResolvedValue({ c1: 'Farina' });
  const result: OperationResult = { operation: { id: 'op1' } as unknown as OperationResult['operation'], movements: [fakeMovementDetail({ id: 'm1' })], unchanged: false };
  const create = vi.spyOn(api, 'createOperation').mockResolvedValue(result);
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const success = vi.spyOn(TestBed.inject(ToastService), 'success');
  const fixture = TestBed.createComponent(ProductionForm);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('places', PLACES);
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  await view();
  const root = fixture.nativeElement as HTMLElement;
  const page = fixture.componentInstance as unknown as Page;
  const pickers = () => fixture.debugElement.queryAll(By.directive(StorageSelect)).map((p) => p.componentInstance as StorageSelect);
  const combobox = () => fixture.debugElement.query(By.directive(SearchCombobox))?.componentInstance as SearchCombobox | undefined;
  const patch = (changes: Partial<ProductionModel>) => page.model.update((model) => ({ ...model, ...changes }));
  const fill = (changes: Partial<ProductionModel> = {}) =>
    patch({ productId: 'pc1', productLabel: 'Pizza', quantity: '10', from: { placeId: BAR, storageId: 's1' }, to: { placeId: PUB, storageId: 's2' }, ...changes });
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const errorsOf = (field: unknown) => (field as () => { errors(): { kind: string }[] })().errors().map((error) => error.kind);
  return { fixture, root, page, view, pickers, combobox, patch, fill, submit, errorsOf, create, navigate, success, products, components, lookupNames };
}

describe('ProductionForm', () => {
  afterEach(() => vi.restoreAllMocks());

  it('searches only the products with a bill of materials', async () => {
    const { page, products, combobox } = await render();
    expect(await page.productSearch()!('piz')).toEqual([{ value: 'pc1', label: 'Pizza' }]);
    expect(products).toHaveBeenCalledWith(GROUP, 'piz', true);
    expect(combobox()?.label()).toBe('WAREHOUSE.NEW.PRODUCTION_PRODUCT');
  });

  it('cannot search the products without products:read, and shows no preview', async () => {
    const { page, root, components, patch, view } = await render({ permissions: [] });
    expect(page.productSearch()).toBeNull();
    expect(root.textContent).toContain('WAREHOUSE.NEW.NEEDS_PRODUCTS');
    patch({ productId: 'pc1' });
    await view();
    expect(components).not.toHaveBeenCalled();
    expect(page.consumptions()).toBeNull();
    expect(root.textContent).toContain('WAREHOUSE.NEW.PREVIEW_LOADING');
  });

  it('chooses and clears the product', async () => {
    const { page, combobox, view } = await render();
    combobox()!.choice.emit({ value: 'pc1', label: 'Pizza' });
    await view();
    expect(page.model()).toMatchObject({ productId: 'pc1', productLabel: 'Pizza' });
    combobox()!.choice.emit(null);
    expect(page.model()).toMatchObject({ productId: '', productLabel: '' });
  });

  describe('the preview of what is consumed', () => {
    it('shows nothing until a product is chosen', async () => {
      const { root, components, page } = await render();
      expect(page.consumptionRows()).toEqual([]);
      expect(root.querySelector('.preview')).toBeNull();
      expect(components).not.toHaveBeenCalled();
    });

    it('shows the components the production consumes, with the waste, and names the ones it cannot name by their id', async () => {
      const { page, root, patch, view, components, lookupNames } = await render();
      patch({ productId: 'pc1', quantity: '10' });
      await view();
      expect(components).toHaveBeenCalledWith(GROUP, 'pc1');
      expect(lookupNames).toHaveBeenCalledWith(GROUP, 'products', ['c1', 'c2']);
      expect(page.consumptions()).toEqual([
        { productId: 'c1', name: 'Farina', quantity: 2.2 },
        { productId: 'c2', name: 'c2', quantity: 30 },
      ]);
      const items = [...root.querySelectorAll('.preview li')].map((li) => li.textContent?.trim());
      expect(items).toHaveLength(2);
      expect(items[0]).toContain('WAREHOUSE.NEW.PREVIEW_ITEM');
      expect(items[0]).toContain('Farina');
      expect(root.textContent).toContain('WAREHOUSE.NEW.PREVIEW_HINT');
    });

    it('shows zero while the quantity is not a number', async () => {
      const { page, patch, view } = await render();
      patch({ productId: 'pc1', quantity: 'abc' });
      await view();
      expect(page.consumptions()?.map((c) => c.quantity)).toEqual([0, 0]);
    });

    it('says the product has no components', async () => {
      const { root, patch, view } = await render({ components: [] });
      patch({ productId: 'pc1' });
      await view();
      expect(root.textContent).toContain('WAREHOUSE.NEW.PREVIEW_EMPTY');
    });

    it('says it is reading the components', async () => {
      const { root, patch, view, page } = await render({ components: new Promise(() => undefined) });
      patch({ productId: 'pc1' });
      await view();
      expect(page.consumptions()).toBeNull();
      expect(root.querySelector('.preview [role="status"]')?.textContent).toContain('WAREHOUSE.NEW.PREVIEW_LOADING');
    });

    it('says the components could not be read, and the form still works', async () => {
      const { root, patch, view, page, components } = await render();
      components.mockRejectedValue(new Error('boom'));
      patch({ productId: 'pc1' });
      await view();
      expect(page.billFailed()).toBe(true);
      expect(root.querySelector('.preview [role="alert"]')?.textContent).toContain('WAREHOUSE.NEW.PREVIEW_ERROR');
    });
  });

  describe('the storages', () => {
    it('chooses the storage of the components and the one of the finished product', async () => {
      const { page, pickers, view } = await render();
      pickers()[0].placeId.set(BAR);
      await view();
      pickers()[0].storageId.set('s1');
      pickers()[1].placeId.set(PUB);
      await view();
      pickers()[1].storageId.set('s2');
      await view();
      expect(page.model()).toMatchObject({ from: { placeId: BAR, storageId: 's1' }, to: { placeId: PUB, storageId: 's2' } });
      pickers()[0].placeId.set(PUB);
      pickers()[1].placeId.set(BAR);
      await view();
      expect(page.model()).toMatchObject({ from: { placeId: PUB, storageId: '' }, to: { placeId: BAR, storageId: '' } });
    });
  });

  describe('saving', () => {
    it('marks the fields as touched when the user leaves them', async () => {
      const { fixture, page, view } = await render();
      fixture.debugElement.queryAll(By.directive(TextField)).forEach((field) => (field.componentInstance as TextField).blurred.emit());
      fixture.debugElement.queryAll(By.directive(Textarea)).forEach((field) => (field.componentInstance as Textarea).blurred.emit());
      await view();
      expect(page.productionForm.quantity().touched()).toBe(true);
      expect(page.productionForm.note().touched()).toBe(true);
    });

    it('does not send an incomplete form', async () => {
      const { page, submit, create, errorsOf, patch, root } = await render();
      await submit();
      expect(create).not.toHaveBeenCalled();
      for (const field of [page.productionForm.productId, page.productionForm.quantity, page.productionForm.from.placeId, page.productionForm.from.storageId, page.productionForm.to.placeId, page.productionForm.to.storageId]) {
        expect(errorsOf(field)).toEqual(['required']);
      }
      expect(root.textContent).toContain('FORM.ISSUE.REQUIRED');
      patch({ quantity: '0', dateTime: '' });
      expect(errorsOf(page.productionForm.quantity)).toEqual(['minimum']);
      expect(errorsOf(page.productionForm.dateTime)).toEqual(['required']);
      patch({ quantity: '1,1234567', dateTime: 'x' });
      expect(errorsOf(page.productionForm.quantity)).toEqual(['precision']);
      expect(errorsOf(page.productionForm.dateTime)).toEqual(['format']);
      patch({ quantity: '2', dateTime: '2026-12-04T10:30' });
      expect(errorsOf(page.productionForm.quantity)).toEqual([]);
      expect(errorsOf(page.productionForm.dateTime)).toEqual([]);
    });

    it('writes the production and opens the movement', async () => {
      const { page, fill, submit, create, navigate, success } = await render();
      fill({ dateTime: '2026-12-04T10:30', note: ' impasto ', quantity: '2,5' });
      await submit();
      const [group, path, body, key] = create.mock.calls[0];
      expect(group).toBe(GROUP);
      expect(path).toBe('productions');
      expect(body).toEqual({
        date: new Date('2026-12-04T10:30').toISOString(),
        productId: 'pc1',
        quantity: 2.5,
        from: { placeId: BAR, storageId: 's1' },
        to: { placeId: PUB, storageId: 's2' },
        note: 'impasto',
      });
      expect(key).toMatch(/^[0-9a-f-]{36}$/);
      expect(success).toHaveBeenCalledWith('WAREHOUSE.NEW.PRODUCTION_DONE');
      expect(navigate).toHaveBeenCalledWith(['/groups', GROUP, 'warehouse', 'movements', 'm1']);
      expect(page.submitting()).toBe(false);
    });

    it('sends no note when there is none', async () => {
      const { fill, submit, create } = await render();
      fill();
      await submit();
      expect(create.mock.calls[0][2]).not.toHaveProperty('note');
    });

    it('shows what the server refused under the fields and as problems, and keeps the form', async () => {
      const { page, fill, submit, create, navigate } = await render();
      create.mockRejectedValue(
        fakeApiError(422, 'VALIDATION_ERROR', [
          { field: 'quantity', issue: 'invalidStock' },
          { field: 'from.storageId', issue: 'invalid' },
          { field: 'components', issue: 'invalid' },
        ]),
      );
      fill();
      await submit();
      expect(page.productionForm.quantity().errors()[0].message).toBe('WAREHOUSE.ERROR.INVALID_STOCK');
      expect(page.productionForm.from.storageId().errors()).toHaveLength(1);
      expect(page.run.problems()).toEqual(['WAREHOUSE.ERROR.PROBLEM_FIELD {"field":"components","text":"FORM.ISSUE.INVALID"}']);
      expect(page.model().quantity).toBe('10');
      expect(navigate).not.toHaveBeenCalled();
    });

    it('explains a conflict, and keeps the key of a retry of the same body', async () => {
      const { page, fill, patch, submit, create } = await render();
      create.mockRejectedValue(fakeApiError(409, 'CONFLICT', [{ field: 'storageId', issue: 'inventoryOpen' }]));
      fill();
      await submit();
      expect(page.run.failure()).toBe('WAREHOUSE.ERROR.INVENTORY_OPEN');
      create.mockRejectedValue(fakeApiError(502, 'PROVIDER_ERROR'));
      await submit();
      expect(page.run.failure()).toBe('WAREHOUSE.ERROR.UNCERTAIN_CREATE');
      expect(create.mock.calls[1][3]).toBe(create.mock.calls[0][3]);
      patch({ quantity: '11' });
      await submit();
      expect(create.mock.calls[2][3]).not.toBe(create.mock.calls[0][3]);
    });
  });

  it('has work in it only while something is typed, and not any more once it is written', async () => {
    const { fixture, page, patch, fill, submit, view } = await render();
    await view();
    expect(page.dirty()).toBe(false);
    patch({ note: 'x' });
    expect(page.dirty()).toBe(true);
    patch({ note: '' });
    expect(page.dirty()).toBe(false);
    await view();
    fill();
    expect(page.dirty()).toBe(true);
    await view();
    await submit();
    expect(page.dirty()).toBe(false);
    await view();
  });

  describe('lots and serial numbers of the finished product', () => {
    it('shows no tracking without the feature of the group', async () => {
      const { fill, view, root } = await render();
      fill();
      await view();
      expect(root.querySelector('fc-line-tracking')).toBeNull();
    });

    it('takes the quantity from the serial numbers and sends them', async () => {
      const { fill, view, root, page, submit, create } = await render({ tracking: 'serial' });
      fill();
      await view();
      expect(root.querySelector('fc-line-tracking')).not.toBeNull();
      expect(root.querySelector('fc-text-field input[inputmode="decimal"]')).toBeNull();
      page.onTracked({ tracking: 'serial', mode: 'new', lots: [], newLots: [], unassigned: '', serials: ['S1', 'S2'] });
      await view();
      expect(root.querySelector('p.note[role="status"]')?.textContent).toContain('WAREHOUSE.LOTS.LINE.DERIVED');
      await submit();
      const body = create.mock.calls[0][2] as { quantity: number; serials: string[] };
      expect(body.quantity).toBe(2);
      expect(body.serials).toEqual(['S1', 'S2']);
    });

    it('does not send while the lots or serial numbers are missing, and shows what the server refused', async () => {
      const { fill, view, page, submit, create } = await render({ tracking: 'serial' });
      fill();
      await view();
      await submit();
      expect(create).not.toHaveBeenCalled();
      expect(page.serverIssue()).toBeNull();
      create.mockRejectedValue(fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'serials', issue: 'serialInStock' }]));
      page.onTracked({ tracking: 'serial', mode: 'new', lots: [], newLots: [], unassigned: '', serials: ['S1'] });
      await view();
      await submit();
      expect(page.serverIssue()).toBe('WAREHOUSE.LOTS.ERROR.SERIAL_IN_STOCK');
    });
  });
});
