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
import { MovementLines } from './movement-lines';
import { emptyLine, LineModel } from './movement-model';
import { StorageSelect } from './storage-select';
import { TransferForm, TransferModel } from './transfer-form';
import { TrackedPart } from './tracking.types';
import { WarehouseApi } from './warehouse-api';
import { OperationResult, SetupPlace } from './warehouse.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const C1 = '665f1c2e9b1d4a0012ab34c1';
const C2 = '665f1c2e9b1d4a0012ab34c2';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const FAR = '665f1c2e9b1d4a0012ab34b5';
const STORAGES = [
  { id: 's1', name: 'Cantina', cash: false },
  { id: 's2', name: 'Cucina', cash: false },
];
const PLACES: SetupPlace[] = [
  { id: BAR, name: 'Bar Centrale', companyId: C1, companyName: 'Uno', storages: STORAGES },
  { id: PUB, name: 'Pub Nord', companyId: C1, companyName: 'Uno', storages: STORAGES },
  { id: FAR, name: 'Lido', companyId: C2, companyName: 'Due', storages: STORAGES },
];

const SERIAL: TrackedPart = { tracking: 'serial', mode: 'auto', lots: [], newLots: [], unassigned: '', serials: ['A1', 'A2'] };

/** The members of the form the template does not reach by their public name. */
interface Page {
  dirty(): boolean;
  model: WritableSignal<TransferModel>;
  transferForm: FieldTree<TransferModel>;
  run: { failure(): string | null; problems(): readonly string[] };
  submitting(): boolean;
  toPlaces(): { id: string }[];
  productSearch(): unknown;
  onFromPlace(id: string): void;
}

async function render(permissions = ['products:read']) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  echoTranslations();
  signIn({ role: 'SA', groupId: GROUP, permissions });
  const api = TestBed.inject(WarehouseApi);
  const products = vi.spyOn(api, 'products').mockResolvedValue([{ value: 'p1', label: 'Birra' }]);
  const result: OperationResult = { operation: { id: 'op1' } as unknown as OperationResult['operation'], movements: [fakeMovementDetail({ id: 'm1' }), fakeMovementDetail({ id: 'm2' })], unchanged: false };
  const create = vi.spyOn(api, 'createOperation').mockResolvedValue(result);
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const success = vi.spyOn(TestBed.inject(ToastService), 'success');
  const fixture = TestBed.createComponent(TransferForm);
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
  const pickers = () => fixture.debugElement.queryAll(By.directive(StorageSelect)).map((p) => p.componentInstance as StorageSelect);
  const line = (changes: Partial<LineModel> = {}): LineModel => ({ ...emptyLine(1), productId: 'p1', label: 'Birra', quantity: '4', ...changes });
  const patch = (changes: Partial<TransferModel>) => page.model.update((model) => ({ ...model, ...changes }));
  const fill = (changes: Partial<TransferModel> = {}) =>
    patch({ from: { placeId: BAR, storageId: 's1' }, to: { placeId: PUB, storageId: 's2' }, lines: [line()], ...changes });
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const errorsOf = (field: unknown) => (field as () => { errors(): { kind: string }[] })().errors().map((error) => error.kind);
  return { fixture, root, page, view, lines, pickers, line, patch, fill, submit, errorsOf, create, navigate, success, products };
}

describe('TransferForm', () => {
  afterEach(() => vi.restoreAllMocks());

  it('offers every point of sale and, once the origin is chosen, the ones of its company as destination', async () => {
    const { page } = await render();
    expect(page.toPlaces().map((o) => o.id)).toEqual([BAR, PUB, FAR]);
    page.model.update((model) => ({ ...model, from: { placeId: FAR, storageId: '' } }));
    expect(page.toPlaces().map((o) => o.id)).toEqual([FAR]);
    page.model.update((model) => ({ ...model, from: { placeId: BAR, storageId: '' } }));
    expect(page.toPlaces().map((o) => o.id)).toEqual([BAR, PUB]);
  });

  it('keeps the destination when the new origin is of the same company, and clears it when it is not', async () => {
    const { pickers, view, page } = await render();
    pickers()[0].placeId.set(BAR);
    await view();
    pickers()[0].storageId.set('s1');
    await view();
    pickers()[1].placeId.set(PUB);
    await view();
    pickers()[1].storageId.set('s2');
    await view();
    expect(page.model()).toMatchObject({ from: { placeId: BAR, storageId: 's1' }, to: { placeId: PUB, storageId: 's2' } });
    pickers()[0].placeId.set(BAR);
    page.onFromPlace(BAR);
    expect(page.model().to).toEqual({ placeId: PUB, storageId: 's2' });
    expect(page.model().from.storageId).toBe('');
    pickers()[0].placeId.set(FAR);
    await view();
    expect(page.model().from).toEqual({ placeId: FAR, storageId: '' });
    // the destination had to be cleared, and the only point of sale left of that company is chosen at once
    expect(page.model().to).toEqual({ placeId: FAR, storageId: '' });
    page.onFromPlace('');
    expect(page.model().to).toEqual({ placeId: '', storageId: '' });
    page.onFromPlace('');
    expect(page.model().to).toEqual({ placeId: '', storageId: '' });
  });

  it('changes the lines', async () => {
    const { page, lines, view } = await render();
    lines().add.emit();
    lines().pick.emit({ index: 0, option: { value: 'p1', label: 'Birra' } });
    lines().pick.emit({ index: 1, option: { value: 'p1', label: 'Birra' } });
    await view();
    lines().merge.emit({ from: 1, into: 0 });
    await view();
    expect(page.model().lines).toHaveLength(1);
    lines().add.emit();
    await view();
    lines().remove.emit(1);
    await view();
    expect(page.model().lines).toHaveLength(1);
  });

  it('searches the products of the warehouse, or none without products:read', async () => {
    const { lines, products, page, fixture } = await render();
    expect(await lines().search()!('bir')).toEqual([{ value: 'p1', label: 'Birra' }]);
    expect(products).toHaveBeenCalledWith(GROUP, 'bir', false);
    fixture.destroy();
    TestBed.resetTestingModule();
    expect(page.productSearch()).not.toBeNull();
    const without = await render([]);
    expect(without.page.productSearch()).toBeNull();
  });

  it('marks the fields as touched when the user leaves them', async () => {
    const { fixture, page, view } = await render();
    fixture.debugElement.queryAll(By.directive(TextField)).forEach((field) => (field.componentInstance as TextField).blurred.emit());
    fixture.debugElement.queryAll(By.directive(Textarea)).forEach((field) => (field.componentInstance as Textarea).blurred.emit());
    await view();
    expect(page.transferForm.dateTime().touched()).toBe(true);
    expect(page.transferForm.note().touched()).toBe(true);
  });

  it('checks the form: the two storages are given and are not the same one', async () => {
    const { page, patch, fill, errorsOf, line, submit, create, root } = await render();
    await submit();
    expect(create).not.toHaveBeenCalled();
    expect(errorsOf(page.transferForm.from.placeId)).toEqual(['required']);
    expect(errorsOf(page.transferForm.from.storageId)).toEqual(['required']);
    expect(errorsOf(page.transferForm.to.placeId)).toEqual(['required']);
    expect(errorsOf(page.transferForm.to.storageId)).toEqual(['required']);
    expect(root.textContent).toContain('FORM.ISSUE.REQUIRED');
    fill({ to: { placeId: BAR, storageId: 's1' } });
    expect(errorsOf(page.transferForm.to.storageId)).toEqual(['incorrect']);
    fill({ to: { placeId: PUB, storageId: 's1' } });
    expect(errorsOf(page.transferForm.to.storageId)).toEqual([]);
    fill({ to: { placeId: BAR, storageId: 's2' } });
    expect(errorsOf(page.transferForm.to.storageId)).toEqual([]);
    patch({ dateTime: '', lines: [line({ quantity: '0' }), line({ key: 2 }), line({ key: 3, productId: '' })] });
    expect(errorsOf(page.transferForm.dateTime)).toEqual(['required']);
    expect(errorsOf(page.transferForm.lines[0].quantity)).toEqual(['minimum']);
    expect(errorsOf(page.transferForm.lines[1].productId)).toEqual(['duplicate']);
    expect(errorsOf(page.transferForm.lines[2].productId)).toEqual(['required']);
    patch({ dateTime: 'x' });
    expect(errorsOf(page.transferForm.dateTime)).toEqual(['format']);
  });

  it('writes the transfer and opens the movement', async () => {
    const { page, fill, line, submit, create, navigate, success } = await render();
    fill({ dateTime: '2026-12-04T10:30', note: ' riassortimento ', lines: [line({ quantity: '2,5' })] });
    await submit();
    const [group, path, body, key] = create.mock.calls[0];
    expect(group).toBe(GROUP);
    expect(path).toBe('transfers');
    expect(body).toEqual({
      date: new Date('2026-12-04T10:30').toISOString(),
      from: { placeId: BAR, storageId: 's1' },
      to: { placeId: PUB, storageId: 's2' },
      note: 'riassortimento',
      lines: [{ productId: 'p1', quantity: 2.5 }],
    });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(success).toHaveBeenCalledWith('WAREHOUSE.NEW.TRANSFER_DONE');
    expect(navigate).toHaveBeenCalledWith(['/groups', GROUP, 'warehouse', 'movements', 'm1']);
    expect(page.submitting()).toBe(false);
  });

  it('sends no note when there is none', async () => {
    const { fill, submit, create } = await render();
    fill();
    await submit();
    expect(create.mock.calls[0][2]).not.toHaveProperty('note');
  });

  it('shows what the server refused under the fields, and keeps the form', async () => {
    const { page, fill, submit, create, navigate } = await render();
    create.mockRejectedValue(
      fakeApiError(422, 'VALIDATION_ERROR', [
        { field: 'to.storageId', issue: 'invalid' },
        { field: 'lines.0.quantity', issue: 'invalidStock' },
        { field: 'lines', issue: 'invalid' },
      ]),
    );
    fill();
    await submit();
    expect(page.transferForm.to.storageId().errors()).toHaveLength(1);
    expect(page.transferForm.lines[0].quantity().errors()[0].message).toBe('WAREHOUSE.ERROR.INVALID_STOCK');
    expect(page.run.problems()).toEqual([]);
    expect(page.model().from.storageId).toBe('s1');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('lists what the server refused that has no field of its own', async () => {
    const { page, fill, submit, create, root } = await render();
    create.mockRejectedValue(fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'lines.5.productId', issue: 'invalid' }]));
    fill();
    await submit();
    expect(page.run.problems()).toHaveLength(1);
    expect(root.querySelector('.problems li')?.textContent).toContain('WAREHOUSE.ERROR.PROBLEM_LINE');
  });

  it('explains a conflict, and keeps the key of a retry of the same body', async () => {
    const { page, fill, patch, submit, create } = await render();
    create.mockRejectedValue(fakeApiError(409, 'CONFLICT', [{ field: 'storageId', issue: 'resetInProgress' }]));
    fill();
    await submit();
    expect(page.run.failure()).toBe('WAREHOUSE.ERROR.RESET_IN_PROGRESS');
    create.mockRejectedValue(fakeApiError(0, 'NETWORK_ERROR'));
    await submit();
    expect(page.run.failure()).toBe('WAREHOUSE.ERROR.UNCERTAIN_CREATE');
    expect(create.mock.calls[1][3]).toBe(create.mock.calls[0][3]);
    patch({ note: 'altro' });
    await submit();
    expect(create.mock.calls[2][3]).not.toBe(create.mock.calls[0][3]);
  });

  describe('lots and serial numbers', () => {
    it('keeps what a line says about its lots or serial numbers, and merges two lines', async () => {
      const { page, lines, view } = await render();
      lines().tracked.emit({ index: 0, value: SERIAL });
      lines().add.emit();
      await view();
      expect(page.model().lines[0].tracked).toEqual(SERIAL);
      lines().merge.emit({ from: 1, into: 0 });
      await view();
      expect(page.model().lines).toHaveLength(1);
    });

    it('moves a product with serial numbers by the numbers, the quantity being their count', async () => {
      const { page, fill, line, submit, create, errorsOf } = await render();
      fill({ lines: [line({ quantity: '', tracked: SERIAL }), line({ key: 2, productId: 'p2', quantity: '3' })] });
      await submit();
      expect(errorsOf(page.transferForm.lines[0].quantity)).toEqual([]);
      expect(create.mock.calls[0][2]).toMatchObject({
        lines: [{ productId: 'p1', quantity: 2, serials: ['A1', 'A2'] }, { productId: 'p2', quantity: 3 }],
      });
    });

    it('does not send a line whose lots are not complete', async () => {
      const { page, fill, line, submit, create, errorsOf } = await render();
      fill({ lines: [line({ quantity: '', tracked: { ...SERIAL, serials: [] } })] });
      await submit();
      expect(errorsOf(page.transferForm.lines[0].tracked)).toEqual(['incorrect']);
      expect(create).not.toHaveBeenCalled();
    });

    it('shows a 422 for the lots of a line under that line', async () => {
      const { page, fill, line, submit, create } = await render();
      fill({ lines: [line({ quantity: '', tracked: SERIAL })] });
      create.mockRejectedValue(fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'lines.0.serials', issue: 'serialNotInStock' }]));
      await submit();
      expect(page.transferForm.lines[0].tracked().errors()[0].message).toBe('WAREHOUSE.LOTS.ERROR.SERIAL_NOT_IN_STOCK');
    });

    it('shows a 409 of the state of the lots under that line', async () => {
      const { page, fill, line, submit, create } = await render();
      fill({ lines: [line({ quantity: '', tracked: SERIAL })] });
      create.mockRejectedValue(fakeApiError(409, 'CONFLICT', [{ field: 'lines.0.lots', issue: 'lotInsufficient' }]));
      await submit();
      expect(page.transferForm.lines[0].tracked().errors()[0].message).toBe('WAREHOUSE.LOTS.ERROR.LOT_INSUFFICIENT');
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
});
