import { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FieldTree } from '@angular/forms/signals';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { provideApiTesting, settle } from '../../../testing/api';
import { echoTranslations } from '../../../testing/document-editor';
import { signIn } from '../../../testing/session';
import { fakeApiError, fakeMovementDetail } from '../../../testing/warehouse';
import { TextField } from '../../shared/ui/text-field/text-field';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { AdjustForm, AdjustModel } from './adjust-form';
import { MovementLines } from './movement-lines';
import { emptyLine, LineModel } from './movement-model';
import { StorageSelect } from './storage-select';
import { TrackedPart } from './tracking.types';
import { WarehouseApi } from './warehouse-api';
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

/** The members of the form the template does not reach by their public name. */
interface Page {
  dirty(): boolean;
  model: WritableSignal<AdjustModel>;
  adjustForm: FieldTree<AdjustModel>;
  run: { failure(): string | null; problems(): readonly string[] };
  unchanged(): boolean;
  submitting(): boolean;
  productSearch(): unknown;
}

const SERIAL: TrackedPart = { tracking: 'serial', mode: 'auto', lots: [], newLots: [], unassigned: '', serials: ['A1', 'A2'] };

const result = (overrides: Partial<OperationResult> = {}): OperationResult => ({
  operation: { id: 'op1', type: 'adjustment' } as unknown as OperationResult['operation'],
  movements: [fakeMovementDetail({ id: 'm1' }), fakeMovementDetail({ id: 'm2' })],
  unchanged: false,
  ...overrides,
});

async function render(permissions = ['products:read']) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  echoTranslations();
  signIn({ role: 'SA', groupId: GROUP, permissions });
  const api = TestBed.inject(WarehouseApi);
  const products = vi.spyOn(api, 'products').mockResolvedValue([{ value: 'p1', label: 'Birra' }]);
  vi.spyOn(api, 'productInfo').mockResolvedValue({ stock: {}, costs: null, price: null });
  const create = vi.spyOn(api, 'createOperation').mockResolvedValue(result());
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const success = vi.spyOn(TestBed.inject(ToastService), 'success');
  const fixture = TestBed.createComponent(AdjustForm);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('places', PLACES);
  fixture.componentRef.setInput('currency', 'EUR');
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  await view();
  const root = fixture.nativeElement as HTMLElement;
  const page = fixture.componentInstance as unknown as Page;
  const lines = () => fixture.debugElement.query(By.directive(MovementLines)).componentInstance as MovementLines;
  const picker = () => fixture.debugElement.query(By.directive(StorageSelect)).componentInstance as StorageSelect;
  const line = (changes: Partial<LineModel> = {}): LineModel => ({ ...emptyLine(1), productId: 'p1', label: 'Birra', quantity: '4', ...changes });
  const patch = (changes: Partial<AdjustModel>) => page.model.update((model) => ({ ...model, ...changes }));
  const fill = (changes: Partial<AdjustModel> = {}) => patch({ placeId: BAR, storageId: 's1', lines: [line()], ...changes });
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const errorsOf = (field: unknown) => (field as () => { errors(): { kind: string }[] })().errors().map((error) => error.kind);
  return { fixture, root, page, view, lines, picker, line, patch, fill, submit, errorsOf, create, navigate, success, products };
}

describe('AdjustForm', () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks for the quantity counted, and does not add the same product up', async () => {
    const { lines, root } = await render();
    expect(lines().counting()).toBe(true);
    expect(lines().quantityLabel()).toBe('WAREHOUSE.LINES.COUNTED');
    expect(root.querySelector('form')?.id).toBe('movement-form-adjust');
    expect(root.textContent).toContain('WAREHOUSE.NEW.ADJUST_HINT');
  });

  it('searches the products of the warehouse, or none without products:read', async () => {
    const { lines, products, page, fixture } = await render();
    expect(await lines().search()!('bir')).toEqual([{ value: 'p1', label: 'Birra' }]);
    expect(products).toHaveBeenCalledWith(GROUP, 'bir', false);
    expect(page.productSearch()).not.toBeNull();
    fixture.destroy();
    TestBed.resetTestingModule();
    const without = await render([]);
    expect(without.page.productSearch()).toBeNull();
  });

  it('changes the storage and the lines', async () => {
    const { page, lines, picker, view } = await render();
    picker().placeId.set(BAR);
    await view();
    picker().storageId.set('s2');
    await view();
    expect(page.model()).toMatchObject({ placeId: BAR, storageId: 's2' });
    picker().placeId.set(PUB);
    await view();
    expect(page.model().storageId).toBe('');
    lines().add.emit();
    lines().pick.emit({ index: 0, option: { value: 'p1', label: 'Birra' } });
    await view();
    expect(page.model().lines).toHaveLength(2);
    expect(page.model().lines[0].productId).toBe('p1');
    lines().remove.emit(1);
    await view();
    expect(page.model().lines).toHaveLength(1);
  });

  it('marks the fields as touched when the user leaves them', async () => {
    const { fixture, page, view } = await render();
    fixture.debugElement.queryAll(By.directive(TextField)).forEach((field) => (field.componentInstance as TextField).blurred.emit());
    fixture.debugElement.queryAll(By.directive(Textarea)).forEach((field) => (field.componentInstance as Textarea).blurred.emit());
    await view();
    expect(page.adjustForm.dateTime().touched()).toBe(true);
    expect(page.adjustForm.note().touched()).toBe(true);
  });

  it('checks the date, the storage, the product and the quantity counted (zero is a count)', async () => {
    const { page, patch, line, errorsOf, submit, create } = await render();
    patch({ dateTime: '' });
    expect(errorsOf(page.adjustForm.dateTime)).toEqual(['required']);
    patch({ dateTime: 'x' });
    expect(errorsOf(page.adjustForm.dateTime)).toEqual(['format']);
    patch({ dateTime: '2026-12-04T10:30', lines: [line({ quantity: '0' }), line({ key: 2, quantity: '-1' }), line({ key: 3, productId: '' }), line({ key: 4 })] });
    expect(errorsOf(page.adjustForm.lines[0].quantity)).toEqual([]);
    expect(errorsOf(page.adjustForm.lines[1].quantity)).toEqual(['format']);
    expect(errorsOf(page.adjustForm.lines[2].productId)).toEqual(['required']);
    expect(errorsOf(page.adjustForm.lines[3].productId)).toEqual(['duplicate']);
    await submit();
    expect(create).not.toHaveBeenCalled();
    expect(errorsOf(page.adjustForm.placeId)).toEqual(['required']);
    expect(errorsOf(page.adjustForm.storageId)).toEqual(['required']);
  });

  it('writes the correction and opens the first movement', async () => {
    const { page, fill, line, submit, create, navigate, success } = await render();
    fill({ dateTime: '2026-12-04T10:30', note: ' inventario ', lines: [line({ quantity: '0' }), line({ key: 2, productId: 'p2', quantity: '3,5' })] });
    await submit();
    const [group, path, body, key] = create.mock.calls[0];
    expect(group).toBe(GROUP);
    expect(path).toBe('adjustments');
    expect(body).toEqual({
      date: new Date('2026-12-04T10:30').toISOString(),
      placeId: BAR,
      storageId: 's1',
      note: 'inventario',
      lines: [
        { productId: 'p1', countedQuantity: 0 },
        { productId: 'p2', countedQuantity: 3.5 },
      ],
    });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(success).toHaveBeenCalledWith('WAREHOUSE.NEW.ADJUST_DONE {"count":2}');
    expect(navigate).toHaveBeenCalledWith(['/groups', GROUP, 'warehouse', 'movements', 'm1']);
    expect(page.unchanged()).toBe(false);
  });

  it('sends no note when there is none', async () => {
    const { fill, submit, create } = await render();
    fill();
    await submit();
    expect(create.mock.calls[0][2]).not.toHaveProperty('note');
  });

  it.each([
    ['says there is no difference when the server found none', { unchanged: true }],
    ['says there is no difference when nothing was written', { movements: [] }],
  ])('%s', async (_name, overrides) => {
    const { page, fill, submit, create, navigate, success, root } = await render();
    create.mockResolvedValue(result(overrides));
    fill();
    await submit();
    expect(page.unchanged()).toBe(true);
    expect(root.textContent).toContain('WAREHOUSE.NEW.ADJUST_UNCHANGED');
    expect(navigate).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
    create.mockResolvedValue(result());
    await submit();
    expect(page.unchanged()).toBe(false);
  });

  it('shows what the server refused: the quantity counted goes under the quantity of its line', async () => {
    const { page, fill, submit, create, navigate } = await render();
    create.mockRejectedValue(
      fakeApiError(422, 'VALIDATION_ERROR', [
        { field: 'lines.0.countedQuantity', issue: 'invalidStock' },
        { field: 'lines.5.productId', issue: 'invalid' },
      ]),
    );
    fill();
    await submit();
    expect(page.adjustForm.lines[0].quantity().errors()[0].message).toBe('WAREHOUSE.ERROR.INVALID_STOCK');
    expect(page.run.problems()).toEqual(['WAREHOUSE.ERROR.PROBLEM_LINE {"position":6,"text":"FORM.ISSUE.INVALID"}']);
    expect(page.model().lines[0].quantity).toBe('4');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('explains a conflict, keeps the key on a retry and changes it with the body', async () => {
    const { page, fill, patch, submit, create } = await render();
    create.mockRejectedValue(fakeApiError(409, 'CONFLICT', [{ field: 'storageId', issue: 'inventoryOpen' }]));
    fill();
    await submit();
    expect(page.run.failure()).toBe('WAREHOUSE.ERROR.INVENTORY_OPEN');
    create.mockRejectedValue(fakeApiError(500, 'INTERNAL_ERROR'));
    await submit();
    expect(page.run.failure()).toBe('WAREHOUSE.ERROR.UNCERTAIN_CREATE');
    expect(create.mock.calls[1][3]).toBe(create.mock.calls[0][3]);
    patch({ note: 'altro' });
    await submit();
    expect(create.mock.calls[2][3]).not.toBe(create.mock.calls[0][3]);
    expect(page.submitting()).toBe(false);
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

  describe('lots and serial numbers', () => {
    it('keeps what a line says about its lots or serial numbers', async () => {
      const { page, lines, view } = await render();
      lines().tracked.emit({ index: 0, value: SERIAL });
      await view();
      expect(page.model().lines[0].tracked).toEqual(SERIAL);
    });

    it('counts a product with serial numbers by the numbers, with no quantity typed', async () => {
      const { page, fill, line, submit, create, errorsOf } = await render();
      fill({ lines: [line({ quantity: '', tracked: SERIAL }), line({ key: 2, productId: 'p2', quantity: '2' })] });
      await submit();
      expect(errorsOf(page.adjustForm.lines[0].quantity)).toEqual([]);
      expect(create.mock.calls[0][2]).toMatchObject({
        lines: [{ productId: 'p1', serials: ['A1', 'A2'] }, { productId: 'p2', countedQuantity: 2 }],
      });
      expect((create.mock.calls[0][2] as { lines: object[] }).lines[0]).not.toHaveProperty('countedQuantity');
    });

    it('does not send a count whose lots or serial numbers are not complete', async () => {
      const { page, fill, line, submit, create, errorsOf } = await render();
      fill({ lines: [line({ quantity: '', tracked: { ...SERIAL, tracking: 'lot', mode: 'existing', serials: [] } })] });
      await submit();
      expect(errorsOf(page.adjustForm.lines[0].tracked)).toEqual(['incorrect']);
      expect(create).not.toHaveBeenCalled();
    });

    it('shows the refusal for the lots of a line under that line', async () => {
      const { page, fill, line, submit, create } = await render();
      create.mockRejectedValue(fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'lines.0.serials', issue: 'serialsRequired' }]));
      fill({ lines: [line({ quantity: '', tracked: SERIAL })] });
      await submit();
      expect(page.adjustForm.lines[0].tracked().errors()[0].message).toBe('WAREHOUSE.LOTS.ERROR.SERIALS_REQUIRED');
    });
  });
});
