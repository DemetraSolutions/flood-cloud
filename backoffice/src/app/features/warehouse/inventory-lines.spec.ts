import { TestBed } from '@angular/core/testing';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { fakeApiError } from '../../../testing/warehouse';
import { fakeLine } from '../../../testing/warehouse-inventory';
import { ApiPage } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { InventoryApi } from './inventory-api';
import { CountSaver } from './inventory-counts';
import { InventoryLines } from './inventory-lines';
import { InventoryLine } from './inventory.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const ID = '665f1c2e9b1d4a0012ab3801';

const page = (data: InventoryLine[], next: string | null = null): ApiPage<InventoryLine> => ({ data, page: { limit: 50, next } });
const L1 = fakeLine();
const L2 = fakeLine({ productId: 'p2', code: 'P2', name: { it: 'Acqua' }, currentStock: null });
const L3 = fakeLine({ productId: 'p3', code: null, name: null, measureLoad: null, countedQuantity: 4.5, currentStock: 4 });

interface Options {
  blind?: boolean;
  confirmed?: boolean;
  editable?: boolean;
  rows?: InventoryLine[];
  next?: string | null;
  fail?: boolean | Error;
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({});
  emulateNativeDialog();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({ role: 'SA', groupId: GROUP, permissions: ['warehouse:read', 'warehouse:write'] });
  const lines = vi.spyOn(TestBed.inject(InventoryApi), 'lines').mockImplementation(() =>
    options.fail !== undefined && options.fail !== false ? Promise.reject(options.fail === true ? fakeApiError(500, 'INTERNAL_ERROR') : options.fail) : Promise.resolve(page(options.rows ?? [L1, L2, L3], options.next ?? null)),
  );
  const save = vi.fn().mockResolvedValue({});
  const saver = TestBed.runInInjectionContext(() => new CountSaver({ save, describe: (error) => `failed: ${String(error)}`, saved: () => undefined }));
  const fixture = TestBed.createComponent(InventoryLines);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('inventoryId', ID);
  fixture.componentRef.setInput('blind', options.blind ?? false);
  fixture.componentRef.setInput('confirmed', options.confirmed ?? false);
  fixture.componentRef.setInput('editable', options.editable ?? true);
  fixture.componentRef.setInput('saver', saver);
  const view = async () => {
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
    }
  };
  fixture.detectChanges();
  await view();
  const root = fixture.nativeElement as HTMLElement;
  document.body.appendChild(root);
  const fields = () => [...root.querySelectorAll<HTMLInputElement>('input.count')];
  const type = (index: number, text: string) => {
    const field = fields()[index];
    field.value = text;
    field.dispatchEvent(new Event('input'));
  };
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim().includes(text))!;
  return { fixture, root, view, lines, save, saver, fields, type, control, button };
}

describe('InventoryLines', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows the lines with the stock and the counts the server has', async () => {
    const { root, lines } = await render();
    expect(lines).toHaveBeenCalledWith(GROUP, ID, { limit: 50 });
    const text = root.textContent!;
    expect(text).toContain('Birra chiara');
    expect(text).toContain('Acqua');
    expect(text).toContain('P1');
    expect(root.querySelector('thead')?.textContent).toContain('WAREHOUSE.INVENTORY.LINES.STOCK');
    const cells = [...root.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent?.trim()));
    expect(cells[0]).toContain('8');
    expect(cells[1]).toContain('—');
    expect(cells[2]).toContain('+0,5');
  });

  describe('a confirmed session', () => {
    const frozen = [
      fakeLine({ countedQuantity: 15, currentStock: 17, difference: -2 }),
      fakeLine({ productId: 'p2', code: 'P2', name: { it: 'Acqua' }, countedQuantity: null, currentStock: null, difference: null }),
      fakeLine({ productId: 'p3', code: 'P3', name: { it: 'Vino' }, countedQuantity: 4, currentStock: 4, difference: 0 }),
      fakeLine({ productId: 'p4', code: 'P4', name: { it: 'Tè' }, countedQuantity: 3, currentStock: null, difference: null }),
    ];
    const cells = (root: HTMLElement) => [...root.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent?.trim()));

    it('shows the expected stock and the difference the server froze, never one worked out again', async () => {
      const { root } = await render({ confirmed: true, editable: false, rows: frozen });
      expect(root.querySelector('thead')?.textContent).toContain('WAREHOUSE.INVENTORY.LINES.STOCK');
      expect(root.querySelector('thead')?.textContent).toContain('WAREHOUSE.INVENTORY.LINES.DIFFERENCE');
      const rows = cells(root);
      expect(rows[0]).toEqual(expect.arrayContaining(['17', '-2']));
      expect(rows[0]).not.toContain('0');
      expect(rows[1]).not.toContain('+0,5');
      expect(rows[2]).toContain('0');
      // counted 3 against a stock that was not frozen: a dash, not 3 minus anything.
      expect(rows[3]).toContain('—');
      expect(rows[3].some((cell) => cell === '+3')).toBe(false);
    });

    it('shows the frozen difference of a blind count too, and still hides its stock', async () => {
      const { root } = await render({ confirmed: true, blind: true, editable: false, rows: [fakeLine({ countedQuantity: 15, currentStock: undefined, difference: -2 }), fakeLine({ productId: 'p2', difference: undefined })] });
      expect(root.querySelector('thead')?.textContent).not.toContain('WAREHOUSE.INVENTORY.LINES.STOCK');
      expect(root.querySelector('thead')?.textContent).toContain('WAREHOUSE.INVENTORY.LINES.DIFFERENCE');
      expect(cells(root)[0]).toContain('-2');
      expect(cells(root)[1]).toContain('—');
    });
  });

  it('hides the stock and the difference in a blind count', async () => {
    const { root } = await render({ blind: true });
    expect(root.querySelector('thead')?.textContent).not.toContain('WAREHOUSE.INVENTORY.LINES.STOCK');
    expect(root.querySelector('thead')?.textContent).not.toContain('WAREHOUSE.INVENTORY.LINES.DIFFERENCE');
    expect(root.textContent).toContain('WAREHOUSE.INVENTORY.LINES.BLIND_NOTE');
  });

  it('shows the counts as text where the user cannot write', async () => {
    const { root, fields } = await render({ editable: false });
    expect(fields().length).toBe(0);
    expect(root.textContent).not.toContain('WAREHOUSE.INVENTORY.LINES.KEYBOARD_HINT');
    expect(root.textContent).toContain('4,5');
  });

  it('shows the empty state and the error with a retry', async () => {
    expect((await render({ rows: [] })).root.textContent).toContain('WAREHOUSE.INVENTORY.LINES.EMPTY');
    TestBed.resetTestingModule();
    const failed = await render({ fail: true });
    expect(failed.root.textContent).toContain('WAREHOUSE.INVENTORY.LINES.LOAD_ERROR');
    failed.lines.mockClear();
    failed.button('COMMON.RETRY').click();
    await failed.view();
    expect(failed.lines).toHaveBeenCalled();
    TestBed.resetTestingModule();
    expect((await render({ fail: new Error('x') })).root.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  describe('the counts', () => {
    it('sends what is typed to the saver, with the difference shown at once', async () => {
      const { type, view, fields, saver, save, root } = await render();
      type(0, '10,5');
      await view();
      expect(saver.pending()).toBe(1);
      expect(fields()[0].value).toBe('10,5');
      expect(root.querySelector('tbody tr')?.textContent).toContain('+2,5');
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.LINES.PENDING');
      await vi.advanceTimersByTimeAsync(1000);
      expect(save).toHaveBeenCalledWith([{ productId: L1.productId, countedQuantity: 10.5 }]);
      await view();
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.LINES.SAVED');
    });

    it('takes a count away with an empty field, and flags a text that is not a quantity without sending it', async () => {
      const { type, view, saver, root } = await render();
      type(2, '');
      await view();
      expect(saver.pending()).toBe(1);
      type(0, 'abc');
      await view();
      expect(saver.pending()).toBe(1);
      expect(root.querySelector('input[aria-invalid="true"]')).not.toBeNull();
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.LINES.INVALID');
      expect(root.querySelector('tbody tr')?.textContent).toContain('—');
    });

    it('says a save is running', async () => {
      const { type, view, save, root } = await render();
      save.mockReturnValue(new Promise(() => undefined));
      type(0, '3');
      await vi.advanceTimersByTimeAsync(1000);
      await view();
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.LINES.SAVING');
    });

    it('shows the failure of a save', async () => {
      const { type, view, save, root } = await render();
      save.mockRejectedValue('boom');
      type(0, '3');
      await vi.advanceTimersByTimeAsync(1000);
      await view();
      expect(root.querySelector('.problem[role="alert"]')?.textContent).toContain('failed: boom');
    });

    it('goes to the next field with Enter, and saves from the last one', async () => {
      const { type, fields, view, save, root } = await render();
      const first = fields()[0];
      first.focus();
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
      expect(document.activeElement).toBe(fields()[1]);
      type(2, '7');
      const last = fields()[2];
      last.focus();
      const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      last.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      await view();
      expect(save).toHaveBeenCalledWith([{ productId: 'p3', countedQuantity: 7 }]);
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.LINES.SAVED');
    });
  });

  describe('the search and the filter', () => {
    it('searches after a pause, starting again from the first page', async () => {
      const { control, view, lines } = await render();
      lines.mockClear();
      const search = control('WAREHOUSE.INVENTORY.LINES.SEARCH') as HTMLInputElement;
      search.value = ' bir ';
      search.dispatchEvent(new Event('input'));
      await view();
      expect(lines).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(400);
      await view();
      expect(lines).toHaveBeenLastCalledWith(GROUP, ID, { limit: 50, q: 'bir' });
    });

    it('filters the counted and the uncounted', async () => {
      const { control, view, lines } = await render();
      const filter = control('WAREHOUSE.INVENTORY.LINES.FILTER') as HTMLSelectElement;
      filter.value = 'counted';
      filter.dispatchEvent(new Event('change'));
      await view();
      expect(lines).toHaveBeenLastCalledWith(GROUP, ID, { limit: 50, counted: 'true' });
      filter.value = 'uncounted';
      filter.dispatchEvent(new Event('change'));
      await view();
      expect(lines).toHaveBeenLastCalledWith(GROUP, ID, { limit: 50, counted: 'false' });
    });

    it('keeps what was typed when the page changes, pages with the cursor and changes the size', async () => {
      const { type, button, view, lines, fields, root } = await render({ next: 'c2' });
      type(0, '5');
      button('PAGINATION.NEXT').click();
      await view();
      expect(lines).toHaveBeenLastCalledWith(GROUP, ID, { limit: 50, cursor: 'c2' });
      button('PAGINATION.PREVIOUS').click();
      await view();
      expect(lines).toHaveBeenLastCalledWith(GROUP, ID, { limit: 50 });
      expect(fields()[0].value).toBe('5');
      const size = root.querySelector<HTMLSelectElement>('fc-cursor-paginator select')!;
      size.value = '100';
      size.dispatchEvent(new Event('change'));
      await view();
      expect(lines).toHaveBeenLastCalledWith(GROUP, ID, { limit: 100 });
    });
  });
  describe('the products with lots or serial numbers', () => {
    const lotLine = fakeLine({ productId: 'pl', code: 'PL', name: { it: 'Latte' }, countedQuantity: 3, tracked: { tracking: 'lot', lots: [{ lotId: 'l1', code: 'A1', expiry: null, expected: 5, counted: 3, difference: -2 }] } });
    const serialLine = fakeLine({ productId: 'ps', code: 'PS', name: { it: 'Telefono' }, countedQuantity: null, tracked: { tracking: 'serial', serials: { expectedCount: 2, counted: null } } });

    it('counts them in a dialog and not in a field, with what the count says under the name', async () => {
      const { root, fields, button } = await render({ rows: [L1, lotLine, serialLine] });
      expect(fields()).toHaveLength(1);
      expect(root.querySelectorAll('fc-inventory-tracked')).toHaveLength(2);
      expect(root.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.ROW');
      expect(button('WAREHOUSE.LOTS.INVENTORY.COUNT_LOTS')).toBeDefined();
      expect(button('WAREHOUSE.LOTS.INVENTORY.COUNT_SERIALS')).toBeDefined();
      const rows = [...root.querySelectorAll('tbody tr')];
      expect(rows[1].querySelector('.tracked-count')?.textContent).toBe('3');
      expect(rows[2].querySelector('.tracked-count')?.textContent).toBe('—');
      expect(root.querySelector('button[aria-label*="Latte"]')?.getAttribute('aria-label')).toBe('WAREHOUSE.LOTS.INVENTORY.COUNT_NAMED {"label":"WAREHOUSE.LOTS.INVENTORY.COUNT_LOTS","name":"Latte"}');
    });

    it('opens the dialog of the product and saves its count', async () => {
      const { root, button, view, save, saver } = await render({ rows: [lotLine] });
      expect(root.querySelector('fc-inventory-tracked-count')).toBeNull();
      button('WAREHOUSE.LOTS.INVENTORY.COUNT_LOTS').click();
      await view();
      expect(root.querySelector('fc-inventory-tracked-count')).not.toBeNull();
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
      expect(root.querySelector('dialog h2')?.textContent).toContain('Latte');
      const dialogSave = [...root.querySelectorAll<HTMLButtonElement>('dialog button')].find((b) => b.textContent?.trim() === 'WAREHOUSE.LOTS.INVENTORY.SAVE')!;
      dialogSave.click();
      await view();
      await vi.advanceTimersByTimeAsync(0);
      expect(save).toHaveBeenCalledWith([{ productId: 'pl', lots: [{ lotId: 'l1', countedQuantity: 3 }], unassigned: 0 }]);
      expect(saver.pending()).toBe(0);
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    });

    it('shows the count as text, with no button, where the user cannot write', async () => {
      const { root, fields } = await render({ rows: [lotLine], editable: false });
      expect(fields()).toHaveLength(0);
      expect(root.querySelector('.tracked-count')).toBeNull();
      expect(root.querySelector('tbody')?.textContent).toContain('3');
      expect(root.textContent).not.toContain('WAREHOUSE.LOTS.INVENTORY.COUNT_LOTS');
      expect(root.querySelector('fc-inventory-tracked')).not.toBeNull();
    });
  });

  describe('a session confirmed with a difference', () => {
    it('shows no difference for a product that was counted when the server froze none', async () => {
      const { root } = await render({ confirmed: true, editable: false, rows: [fakeLine({ countedQuantity: 3, currentStock: 4, difference: undefined })] });
      expect([...root.querySelectorAll('tbody tr td')].map((c) => c.textContent?.trim())).toContain('—');
    });
  });
});
