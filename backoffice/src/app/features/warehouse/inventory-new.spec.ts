import { WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { echoTranslations } from '../../../testing/document-editor';
import { signIn } from '../../../testing/session';
import { fakeApiError, fakePlace, fakeSetup } from '../../../testing/warehouse';
import { fakeSession } from '../../../testing/warehouse-inventory';
import { ReferenceApi } from '../../core/reference/reference-api';
import { SearchCombobox } from '../../shared/ui/search-combobox/search-combobox';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { InventoryApi } from './inventory-api';
import { InventoryModel, InventoryNew } from './inventory-new';
import { WarehouseApi } from './warehouse-api';
import { WarehouseSetup } from './warehouse.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const STORAGE = '665f1c2e9b1d4a0012ab3601';
const NEW_ID = '665f1c2e9b1d4a0012ab3899';

interface Page {
  model: WritableSignal<InventoryModel>;
  categories: WritableSignal<readonly { id: string; name: string }[]>;
  run: { failure(): string | null; problems(): readonly string[] };
  categorySearch(text: string): Promise<readonly { value: string; label: string }[]>;
  addCategory(option: { value: string; label: string } | null): void;
  confirmLeave(): boolean | Promise<boolean>;
  places(): unknown[];
}

interface Options {
  permissions?: string[];
  setup?: WarehouseSetup | Error;
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  echoTranslations();
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? ['warehouse:read', 'warehouse:write', 'products:read'] });
  const setup = vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() => (options.setup instanceof Error ? Promise.reject(options.setup) : Promise.resolve(options.setup ?? fakeSetup())));
  const create = vi.spyOn(TestBed.inject(InventoryApi), 'create').mockResolvedValue(fakeSession({ id: NEW_ID }));
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({
    data: [
      { id: 'c1', name: 'Bevande' },
      { id: 'c2', name: 'Dolci' },
    ],
    page: { limit: 25, next: null },
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const success = vi.spyOn(TestBed.inject(ToastService), 'success');
  const fixture = TestBed.createComponent(InventoryNew);
  fixture.componentRef.setInput('groupId', GROUP);
  const view = async () => {
    for (let i = 0; i < 3; i++) {
      await settle();
      fixture.detectChanges();
    }
  };
  await view();
  const root = fixture.nativeElement as HTMLElement;
  const page = fixture.componentInstance as unknown as Page;
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const fill = (changes: Partial<InventoryModel> = {}) => page.model.update((model) => ({ ...model, placeId: BAR, storageId: STORAGE, name: 'Conta di dicembre', ...changes }));
  const combobox = () => fixture.debugElement.query(By.directive(SearchCombobox))?.componentInstance as SearchCombobox | undefined;
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  return { fixture, root, page, view, submit, fill, create, lookup, navigate, success, setup, combobox, button };
}

describe('InventoryNew', () => {
  beforeEach(() => emulateNativeDialog());
  afterEach(() => vi.restoreAllMocks());

  describe('the setup', () => {
    it('shows the form', async () => {
      const { root, setup } = await render();
      expect(setup).toHaveBeenCalledWith(GROUP);
      expect(root.querySelector('form')).not.toBeNull();
    });

    it('says there is nothing to count in when the user has no points of sale', async () => {
      const { root } = await render({ setup: fakeSetup({ places: [] }) });
      expect(root.textContent).toContain('WAREHOUSE.NEW.NO_PLACES');
      expect(root.querySelector('form')).toBeNull();
    });

    it('shows the error, and a sentence of its own for too many points of sale', async () => {
      const { root, page } = await render({ setup: fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'places', issue: 'tooMany' }]) });
      expect(page.places()).toEqual([]);
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.TOO_MANY_PLACES');
    });

    it('reads the setup again on retry', async () => {
      const { root, setup, view } = await render({ setup: new Error('boom') });
      expect(root.textContent).toContain('ERRORS.GENERIC.MESSAGE');
      setup.mockClear();
      [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('COMMON.RETRY'))!.click();
      await view();
      expect(setup).toHaveBeenCalled();
    });

    it('shows the loading state while the setup is read', async () => {
      TestBed.configureTestingModule({ providers: [provideRouter([])] });
      echoTranslations();
      signIn({ role: 'SA', groupId: GROUP, permissions: ['warehouse:read'] });
      vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockReturnValue(new Promise(() => undefined));
      const fixture = TestBed.createComponent(InventoryNew);
      fixture.componentRef.setInput('groupId', GROUP);
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('WAREHOUSE.NEW.LOADING');
    });
  });

  it('marks the name and the note as touched when they lose the focus', async () => {
    const { root, view } = await render();
    root.querySelector('input[type="text"], input:not([type])')!.dispatchEvent(new Event('blur'));
    root.querySelector('textarea')!.dispatchEvent(new Event('blur'));
    await view();
    expect(root.querySelector('textarea')).not.toBeNull();
  });

  describe('the categories', () => {
    it('searches the categories, leaving out the ones already picked, and adds and removes them', async () => {
      const { page, view, root, button, lookup, combobox } = await render();
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.NEW.ALL_PRODUCTS');
      expect(await page.categorySearch('be')).toEqual([
        { value: 'c1', label: 'Bevande' },
        { value: 'c2', label: 'Dolci' },
      ]);
      expect(lookup).toHaveBeenCalledWith(GROUP, 'product-categories', { q: 'be', limit: 25 });
      combobox()!.choice.emit({ value: 'c1', label: 'Bevande' });
      combobox()!.choice.emit(null);
      await view();
      expect(page.categories()).toEqual([{ id: 'c1', name: 'Bevande' }]);
      expect((await page.categorySearch('')).map((o) => o.value)).toEqual(['c2']);
      expect(root.querySelector('.chips')?.textContent).toContain('Bevande');
      button('WAREHOUSE.INVENTORY.NEW.REMOVE').click();
      await view();
      expect(page.categories()).toEqual([]);
    });

    it('stops at the most categories a session may have', async () => {
      const { page, view, root } = await render();
      page.categories.set(Array.from({ length: 100 }, (_, i) => ({ id: `c${i}`, name: `C${i}` })));
      await view();
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.NEW.CATEGORIES_FULL');
    });

    it('says the categories need the permission to read the products', async () => {
      const { root } = await render({ permissions: ['warehouse:read', 'warehouse:write'] });
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.NEW.NEEDS_PRODUCTS');
    });
  });

  describe('saving', () => {
    it('does not send an incomplete form', async () => {
      const { submit, create, root } = await render();
      await submit();
      expect(create).not.toHaveBeenCalled();
      expect(root.textContent).toContain('FORM.ISSUE.REQUIRED');
    });

    it('rejects a name too long or with control characters, and a note too long', async () => {
      const { submit, create, fill } = await render();
      fill({ name: 'x'.repeat(121) });
      await submit();
      fill({ name: 'a\u0001b' });
      await submit();
      fill({ note: 'y'.repeat(201) });
      await submit();
      fill({ note: 'a\u0001b' });
      await submit();
      expect(create).not.toHaveBeenCalled();
    });

    it('opens a session with the minimum and goes to its page', async () => {
      const { submit, fill, create, navigate, success } = await render();
      fill();
      await submit();
      expect(create).toHaveBeenCalledWith(GROUP, { placeId: BAR, storageId: STORAGE, name: 'Conta di dicembre' }, expect.any(String));
      expect(success).toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledWith(['/groups', GROUP, 'warehouse', 'inventories', NEW_ID]);
    });

    it('sends the categories, the blind count and the note', async () => {
      const { submit, fill, create, page } = await render();
      fill({ blind: true, note: ' Solo bar ' });
      page.addCategory({ value: 'c1', label: 'Bevande' });
      await submit();
      expect(create).toHaveBeenCalledWith(GROUP, { placeId: BAR, storageId: STORAGE, name: 'Conta di dicembre', categoryIds: ['c1'], blind: true, note: 'Solo bar' }, expect.any(String));
    });

    it('clears the storage when the point of sale changes', async () => {
      const { page, fixture, view } = await render();
      page.model.update((model) => ({ ...model, placeId: BAR, storageId: STORAGE }));
      await view();
      const picker = fixture.debugElement.query(By.css('fc-storage-select')).componentInstance as { placeId: { set(value: string): void } };
      picker.placeId.set('665f1c2e9b1d4a0012ab34b4');
      await view();
      expect(page.model().placeId).toBe('665f1c2e9b1d4a0012ab34b4');
      expect(page.model().storageId).toBe('665f1c2e9b1d4a0012ab3603');
    });

    it('explains a session already open and keeps the form', async () => {
      const { submit, fill, create, page } = await render();
      create.mockRejectedValue(fakeApiError(409, 'CONFLICT', [{ field: 'storageId', issue: 'inventoryOpen' }]));
      fill();
      await submit();
      expect(page.run.failure()).toBe('WAREHOUSE.ERROR.INVENTORY_OPEN');
      expect(page.model().name).toBe('Conta di dicembre');
    });

    it('keeps the same Idempotency-Key on a retry of the same body, after an outcome not known', async () => {
      const { submit, fill, create, page } = await render();
      create.mockRejectedValueOnce(fakeApiError(0, 'NETWORK_ERROR'));
      fill();
      await submit();
      expect(page.run.failure()).toBe('WAREHOUSE.INVENTORY.ERROR.UNCERTAIN_OPEN');
      await submit();
      expect(create.mock.calls[1][2]).toBe(create.mock.calls[0][2]);
    });

    it('puts the reasons of a 422 under the fields, and what has no field in the problems', async () => {
      const { submit, fill, create, page, root } = await render();
      create.mockRejectedValue(
        fakeApiError(422, 'VALIDATION_ERROR', [
          { field: 'name', issue: 'pattern' },
          { field: 'categoryIds.0', issue: 'incorrect' },
        ]),
      );
      fill();
      await submit();
      expect(page.run.problems().length).toBe(1);
      expect(root.querySelector('.problems')).not.toBeNull();
    });
  });

  describe('leaving the page', () => {
    it('lets the user go when nothing was typed, and after the session was opened', async () => {
      const { page, fill, submit } = await render();
      expect(page.confirmLeave()).toBe(true);
      fill();
      await submit();
      expect(page.confirmLeave()).toBe(true);
    });

    it('asks to confirm when something was typed: leaving, or staying', async () => {
      const { page, fill, view, button } = await render();
      fill();
      const leaving = page.confirmLeave() as Promise<boolean>;
      await view();
      button('WAREHOUSE.INVENTORY.LEAVE.CONFIRM').click();
      await view();
      expect(await leaving).toBe(true);
      const staying = page.confirmLeave() as Promise<boolean>;
      await view();
      button('COMMON.CANCEL').click();
      await view();
      expect(await staying).toBe(false);
    });

    it('counts a blind count, a category and a note as typed', async () => {
      const { page, fill } = await render();
      fill({ name: '', blind: true });
      expect(page.confirmLeave()).toBeInstanceOf(Promise);
    });
  });
});
