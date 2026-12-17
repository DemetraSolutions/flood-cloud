import { By } from '@angular/platform-browser';
import { InventoryLines } from './inventory-lines';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { fakeApiError, fakeSetup } from '../../../testing/warehouse';
import { fakeDifference, fakeLine, fakeSession } from '../../../testing/warehouse-inventory';
import { I18nService } from '../../core/i18n/i18n.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { InventoryApi } from './inventory-api';
import { CONFIRMATION_POLL_MS, InventoryCount, PROGRESS_DELAY_MS } from './inventory-count';
import { InventoryConfirmation, InventorySession, VersionedSession } from './inventory.types';
import { WarehouseApi } from './warehouse-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const ID = '665f1c2e9b1d4a0012ab3801';

const CONFIRMATION: InventoryConfirmation = {
  uncounted: 'keep',
  requestedBy: null,
  requestedAt: null,
  phase: 'counts',
  blocks: 2,
  movements: 5,
  differences: 6,
  skipped: 1,
  finishedAt: '2026-12-04T11:00:00.000Z',
  failures: 0,
  error: null,
};
const versioned = (session: InventorySession, etag = 'W/"v1"'): VersionedSession => ({ session, etag });

interface Options {
  session?: InventorySession;
  permissions?: string[];
  fail?: Error;
  tab?: string;
  setupFails?: boolean;
  currencyFails?: boolean;
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  emulateNativeDialog();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? ['warehouse:read', 'warehouse:write'] });
  const api = TestBed.inject(InventoryApi);
  const detail = vi.spyOn(api, 'detail').mockImplementation(() => (options.fail === undefined ? Promise.resolve(versioned(options.session ?? fakeSession())) : Promise.reject(options.fail)));
  vi.spyOn(api, 'currency').mockImplementation(() => (options.currencyFails === true ? Promise.reject(new Error('x')) : Promise.resolve('EUR')));
  vi.spyOn(api, 'lines').mockResolvedValue({ data: [fakeLine()], page: { limit: 50, next: null } });
  vi.spyOn(api, 'differences').mockResolvedValue({ data: [fakeDifference()], page: { limit: 50, next: null } });
  const saveCounts = vi.spyOn(api, 'saveCounts').mockResolvedValue({ saved: 1, removed: 0 });
  const confirm = vi.spyOn(api, 'confirm').mockResolvedValue({ session: fakeSession({ state: 'confirmed' }), etag: null, finished: true });
  const cancel = vi.spyOn(api, 'cancel').mockResolvedValue(versioned(fakeSession({ state: 'canceled' })));
  vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() => (options.setupFails === true ? Promise.reject(new Error('x')) : Promise.resolve(fakeSetup())));
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const toast = vi.spyOn(TestBed.inject(ToastService), 'success');
  const fixture = TestBed.createComponent(InventoryCount);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('inventoryId', ID);
  if (options.tab !== undefined) {
    fixture.componentRef.setInput('tab', options.tab);
  }
  const view = async () => {
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
    }
  };
  fixture.detectChanges();
  await view();
  const root = fixture.nativeElement as HTMLElement;
  document.body.appendChild(root);
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim().includes(text));
  const click = async (text: string) => {
    button(text)!.click();
    await view();
  };
  return { fixture, root, view, detail, saveCounts, confirm, cancel, navigate, toast, button, click, page: fixture.componentInstance as unknown as { saver: { set(id: string, value: number | null): void }; onTab(tab: string): void } };
}

describe('InventoryCount', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('an open session', () => {
    it('shows the summary with the names, the progress and the count', async () => {
      const { root, detail } = await render();
      expect(detail).toHaveBeenCalledWith(GROUP, ID);
      const text = root.textContent!;
      expect(text).toContain('Inventario di dicembre');
      expect(text).toContain('WAREHOUSE.INVENTORY.STATE.OPEN');
      expect(text).toContain('Bar Centrale');
      expect(text).toContain('Cucina');
      expect(text).toContain('WAREHOUSE.INVENTORY.ALL_PRODUCTS');
      expect(text).toContain('WAREHOUSE.INVENTORY.PROGRESS.OF {"counted":"3","perimeter":"10"}');
      expect(text).toContain('12,50');
      expect(root.querySelector('progress')?.getAttribute('max')).toBe('10');
      expect(root.querySelector('fc-inventory-lines')).not.toBeNull();
      expect(root.querySelector('[role="tablist"]')).not.toBeNull();
    });

    it('names the categories, the note and the blind count, and shows dashes without setup or perimeter', async () => {
      const session = fakeSession({ blind: true, note: 'Solo il bar', categoryIds: ['c1', 'c2'], progress: { perimeter: null, counted: 0, withDifference: 0, increaseValue: null, decreaseValue: null } });
      const { root } = await render({ session, setupFails: true });
      const text = root.textContent!;
      expect(text).toContain('WAREHOUSE.INVENTORY.BLIND');
      expect(text).toContain('Solo il bar');
      expect(text).toContain('WAREHOUSE.INVENTORY.CATEGORIES_COUNT {"count":2}');
      expect(text).toContain('"counted":"0","perimeter":"—"');
      expect(root.querySelector('progress')).toBeNull();
      expect(text).not.toContain('WAREHOUSE.INVENTORY.PROGRESS.INCREASE');
    });

    it('shows the surpluses and the shortages of a confirmed session, and its lines as confirmed', async () => {
      const session = fakeSession({ state: 'confirmed', confirmation: { ...CONFIRMATION, phase: 'done' }, progress: { perimeter: 10, counted: 8, withDifference: 3, increaseValue: 12.5, decreaseValue: 4 } });
      const { root, fixture } = await render({ session });
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.PROGRESS.INCREASE');
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.PROGRESS.DECREASE');
      expect(root.textContent).toContain('12,50');
      const lines = fixture.debugElement.query(By.directive(InventoryLines)).componentInstance as InventoryLines;
      expect(lines.confirmed()).toBe(true);
    });

    it('does not draw the bar for an empty perimeter', async () => {
      const { root } = await render({ session: fakeSession({ progress: { ...fakeSession().progress, perimeter: 0 } }) });
      expect(root.querySelector('progress')).toBeNull();
    });

    it('does not draw the bar for a count the server did not give', async () => {
      const { root } = await render({ session: fakeSession({ progress: { ...fakeSession().progress, counted: null } }) });
      expect(root.querySelector('progress')).toBeNull();
    });

    it('is read only without warehouse:write', async () => {
      const { root, button } = await render({ permissions: ['warehouse:read'] });
      expect(button('WAREHOUSE.INVENTORY.CONFIRM.ACTION')).toBeUndefined();
      expect(button('WAREHOUSE.INVENTORY.CANCEL.ACTION')).toBeUndefined();
      expect(root.querySelector('input.count')).toBeNull();
    });

    it('opens the summary of the differences with the tab, and goes back to the count', async () => {
      const { root, fixture, view, navigate, page } = await render({ tab: 'differences' });
      expect(root.querySelector('fc-inventory-differences')).not.toBeNull();
      expect((root.querySelector('#inventory-panel-count') as HTMLElement).hidden).toBe(true);
      page.onTab('differences');
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { tab: 'differences' } }));
      page.onTab('count');
      expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ queryParams: { tab: null } }));
      fixture.componentRef.setInput('tab', 'other');
      await view();
      expect(root.querySelector('fc-inventory-differences')).toBeNull();
    });

    it('reads the progress again after the counts were saved', async () => {
      const { page, detail, saveCounts, view } = await render();
      detail.mockClear();
      page.saver.set('p1', 4);
      await vi.advanceTimersByTimeAsync(1000);
      await view();
      expect(saveCounts).toHaveBeenCalledWith(GROUP, ID, [{ productId: 'p1', countedQuantity: 4 }]);
      expect(detail).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(PROGRESS_DELAY_MS);
      await view();
      expect(detail).toHaveBeenCalledTimes(1);
    });

    it('goes to the differences with the tab', async () => {
      const { root, view, navigate } = await render();
      root.querySelector<HTMLButtonElement>('#inventory-tab-differences')!.click();
      await view();
      expect(navigate).toHaveBeenCalledWith([], expect.objectContaining({ queryParams: { tab: 'differences' } }));
    });

    it('uses the euro while the currency is not known', async () => {
      const { root } = await render({ currencyFails: true });
      expect(root.textContent).toContain('12,50');
    });

    it('closes the dialogs with the native close event', async () => {
      const { root, click, view } = await render();
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      const confirmDialog = root.querySelector('fc-inventory-confirm dialog')!;
      expect(confirmDialog.hasAttribute('open')).toBe(true);
      confirmDialog.dispatchEvent(new Event('close'));
      await view();
      expect(confirmDialog.hasAttribute('open')).toBe(false);
      await click('WAREHOUSE.INVENTORY.CANCEL.ACTION');
      const cancelDialog = root.querySelector('fc-confirm-dialog dialog')!;
      expect(cancelDialog.hasAttribute('open')).toBe(true);
      cancelDialog.dispatchEvent(new Event('close'));
      await view();
      expect(cancelDialog.hasAttribute('open')).toBe(false);
    });

    it('reads again on refresh', async () => {
      const { click, detail } = await render();
      detail.mockClear();
      await click('WAREHOUSE.REFRESH');
      expect(detail).toHaveBeenCalledTimes(1);
    });
  });

  describe('the confirmation', () => {
    it('saves the counts, reads the session again and opens the dialog with its version', async () => {
      const { click, detail, root, page, saveCounts } = await render();
      page.saver.set('p1', 4);
      detail.mockClear();
      detail.mockResolvedValue(versioned(fakeSession(), 'W/"v9"'));
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      expect(saveCounts).toHaveBeenCalled();
      expect(detail).toHaveBeenCalledTimes(1);
      expect(root.querySelector('fc-inventory-confirm dialog')?.hasAttribute('open')).toBe(true);
    });

    it('says what is not saved and does not open the dialog', async () => {
      const { click, root, page, saveCounts } = await render();
      saveCounts.mockRejectedValue(fakeApiError(500, 'INTERNAL_ERROR'));
      page.saver.set('p1', 4);
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      expect(root.querySelector('fc-form-error')?.textContent).toContain('WAREHOUSE.INVENTORY.ERROR.UNSAVED');
      expect(root.querySelector('fc-inventory-confirm')).toBeNull();
    });

    it('says why the session could not be read again', async () => {
      const { click, root, detail } = await render();
      detail.mockRejectedValue(fakeApiError(404, 'NOT_FOUND'));
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      expect(root.querySelector('fc-form-error')).not.toBeNull();
    });

    it('tells that the work is done, or started, and reads the session', async () => {
      const { click, root, view, confirm, toast, detail } = await render();
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      const select = root.querySelector<HTMLSelectElement>('fc-inventory-confirm select')!;
      select.value = 'zero';
      select.dispatchEvent(new Event('change'));
      await view();
      detail.mockClear();
      await click('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM');
      expect(confirm).toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith('WAREHOUSE.INVENTORY.CONFIRM.DONE');
      expect(detail).toHaveBeenCalledTimes(1);
      confirm.mockResolvedValue({ session: fakeSession({ state: 'confirming' }), etag: null, finished: false });
      root.querySelector<HTMLButtonElement>('fc-inventory-confirm dialog button')!.click();
      const instance = root.querySelector('fc-inventory-confirm')!;
      expect(instance).not.toBeNull();
    });

    it('shows a started confirmation as such', async () => {
      const { click, root, view, confirm, toast } = await render();
      confirm.mockResolvedValue({ session: fakeSession({ state: 'confirming' }), etag: null, finished: false });
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      const select = root.querySelector<HTMLSelectElement>('fc-inventory-confirm select')!;
      select.value = 'keep';
      select.dispatchEvent(new Event('change'));
      await view();
      await click('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM');
      expect(toast).toHaveBeenCalledWith('WAREHOUSE.INVENTORY.CONFIRM.STARTED');
    });

    it('shows why the confirmation failed and reads the session again', async () => {
      const { click, root, view, confirm, detail } = await render();
      confirm.mockRejectedValue(fakeApiError(412, 'PRECONDITION_FAILED'));
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      const select = root.querySelector<HTMLSelectElement>('fc-inventory-confirm select')!;
      select.value = 'keep';
      select.dispatchEvent(new Event('change'));
      await view();
      detail.mockClear();
      await click('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM');
      expect(root.querySelector('fc-form-error')?.textContent).toContain('WAREHOUSE.INVENTORY.ERROR.STALE');
      expect(detail).toHaveBeenCalledTimes(1);
    });

    it('reads the differences again after a 412, so that the user confirms what is now there', async () => {
      const { click, root, view, confirm, fixture } = await render({ tab: 'differences' });
      const differences = vi.spyOn(TestBed.inject(InventoryApi), 'differences');
      confirm.mockRejectedValue(fakeApiError(412, 'PRECONDITION_FAILED'));
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      const select = root.querySelector<HTMLSelectElement>('fc-inventory-confirm select')!;
      select.value = 'keep';
      select.dispatchEvent(new Event('change'));
      await view();
      differences.mockClear();
      await click('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM');
      await view();
      expect(differences).toHaveBeenCalledTimes(1);
      expect(fixture.nativeElement.textContent).toContain('WAREHOUSE.INVENTORY.ERROR.STALE');
    });

    it('stays in the confirmation with the choice made after a 429', async () => {
      const { click, root, view, confirm, detail } = await render();
      confirm.mockRejectedValueOnce(fakeApiError(429, 'RATE_LIMITED', [], 20));
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      const select = root.querySelector<HTMLSelectElement>('fc-inventory-confirm select')!;
      select.value = 'zero';
      select.dispatchEvent(new Event('change'));
      await view();
      detail.mockClear();
      await click('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM');
      expect(root.querySelector('fc-inventory-confirm fc-form-error')?.textContent).toContain('WAREHOUSE.ERROR.RATE_LIMITED_WAIT');
      expect(root.querySelector<HTMLSelectElement>('fc-inventory-confirm select')!.value).toBe('zero');
      expect(detail).not.toHaveBeenCalled();
    });

    it('does not read again after a failure that does not need it', async () => {
      const { click, root, view, confirm, detail } = await render();
      confirm.mockRejectedValue(fakeApiError(403, 'FORBIDDEN'));
      await click('WAREHOUSE.INVENTORY.CONFIRM.ACTION');
      const select = root.querySelector<HTMLSelectElement>('fc-inventory-confirm select')!;
      select.value = 'keep';
      select.dispatchEvent(new Event('change'));
      await view();
      detail.mockClear();
      await click('WAREHOUSE.INVENTORY.CONFIRM.CONFIRM');
      expect(detail).not.toHaveBeenCalled();
    });
  });

  describe('the cancellation', () => {
    it('cancels after a confirmation and reads the session', async () => {
      const { click, cancel, detail, toast } = await render();
      await click('WAREHOUSE.INVENTORY.CANCEL.ACTION');
      detail.mockClear();
      await click('WAREHOUSE.INVENTORY.CANCEL.CONFIRM');
      expect(cancel).toHaveBeenCalledWith(GROUP, ID);
      expect(toast).toHaveBeenCalledWith('WAREHOUSE.INVENTORY.CANCEL.DONE');
      expect(detail).toHaveBeenCalledTimes(1);
    });

    it('shows why it could not be canceled', async () => {
      const { click, root, cancel } = await render();
      cancel.mockRejectedValue(fakeApiError(409, 'CONFLICT', [{ field: 'state', issue: 'notOpen' }]));
      await click('WAREHOUSE.INVENTORY.CANCEL.ACTION');
      await click('WAREHOUSE.INVENTORY.CANCEL.CONFIRM');
      expect(root.querySelector('fc-form-error')?.textContent).toContain('WAREHOUSE.INVENTORY.ERROR.NOT_OPEN');
    });
  });

  describe('a session being confirmed', () => {
    it('reads the session at intervals until the work ends, then stops', async () => {
      const working = fakeSession({ state: 'confirming', confirmation: CONFIRMATION });
      const { detail, root, view } = await render({ session: working });
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.CONFIRMATION.RUNNING {"phase":"WAREHOUSE.INVENTORY.PHASE.COUNTS"}');
      expect(root.querySelector('progress:not([max])')).not.toBeNull();
      expect(detail).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(CONFIRMATION_POLL_MS);
      await view();
      expect(detail).toHaveBeenCalledTimes(2);
      detail.mockResolvedValue(versioned(fakeSession({ state: 'confirmed', confirmation: { ...CONFIRMATION, phase: 'done' } })));
      await vi.advanceTimersByTimeAsync(CONFIRMATION_POLL_MS);
      await view();
      expect(detail).toHaveBeenCalledTimes(3);
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.STATE.CONFIRMED');
      await vi.advanceTimersByTimeAsync(CONFIRMATION_POLL_MS * 3);
      expect(detail).toHaveBeenCalledTimes(3);
    });

    it('stops reading when the page closes', async () => {
      const { detail, fixture } = await render({ session: fakeSession({ state: 'confirming', confirmation: CONFIRMATION }) });
      fixture.destroy();
      await vi.advanceTimersByTimeAsync(CONFIRMATION_POLL_MS * 3);
      expect(detail).toHaveBeenCalledTimes(1);
    });
  });

  describe('a session that is over', () => {
    it('shows what the confirmation did and links the list of the movements it wrote, filtered on the inventory', async () => {
      const session = fakeSession({ state: 'confirmed', confirmation: { ...CONFIRMATION, phase: 'done' }, movements: { count: 250, ids: ['m1', 'm2'] } });
      const { root } = await render({ session });
      const text = root.textContent!;
      expect(text).toContain('WAREHOUSE.INVENTORY.CONFIRMATION.DONE');
      expect(text).toContain('WAREHOUSE.INVENTORY.CONFIRM.KEEP');
      const link = root.querySelector<HTMLAnchorElement>('a.movements-link')!;
      expect(link.textContent).toContain('WAREHOUSE.INVENTORY.MOVEMENTS_ALL');
      expect(link.textContent).toContain('"count":"250"');
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/warehouse/movements?inventoryId=${session.id}`);
      expect(root.querySelector('details')).toBeNull();
      expect(root.querySelector('input.count')).toBeNull();
      expect(root.querySelector('fc-inventory-lines')).not.toBeNull();
      expect(root.querySelector('[role="tablist"]')).toBeNull();
    });

    it('lists the anomalies the confirmation found, and no box when there are none', async () => {
      const done = { ...CONFIRMATION, phase: 'done' as const };
      const anomalies = { lotUnknown: 2, lotCodeTaken: 1, expiryRequired: 3, lotLimitReached: 1, serialLimitReached: 4 };
      const found = await render({ session: fakeSession({ state: 'confirmed', confirmation: { ...done, anomalies } }) });
      const items = [...found.root.querySelectorAll('.warning li')].map((li) => li.textContent?.trim());
      expect(found.root.querySelector('.warning')?.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.ANOMALIES_TITLE');
      expect(items).toHaveLength(5);
      expect(items[0]).toContain('WAREHOUSE.LOTS.INVENTORY.ANOMALY_LOT_UNKNOWN');
      expect(items[0]).toContain('"count":"2"');
      expect(items.join(' ')).toContain('ANOMALY_LOT_CODE_TAKEN');
      expect(items.join(' ')).toContain('ANOMALY_EXPIRY_REQUIRED');
      expect(items.join(' ')).toContain('ANOMALY_LOT_LIMIT_REACHED');
      expect(items.join(' ')).toContain('ANOMALY_SERIAL_LIMIT_REACHED');
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const empty = await render({ session: fakeSession({ state: 'confirmed', confirmation: { ...done, anomalies: {} } }) });
      expect(empty.root.querySelector('.warning')).toBeNull();
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const absent = await render({ session: fakeSession({ state: 'confirmed', confirmation: done }) });
      expect(absent.root.querySelector('.warning')).toBeNull();
    });

    it('has no link to the movements when it wrote none', async () => {
      const none = await render({ session: fakeSession({ state: 'confirmed', confirmation: CONFIRMATION }) });
      expect(none.root.querySelector('a.movements-link')).toBeNull();
    });

    it('offers to resume or cancel a session that failed, and says how many attempts failed', async () => {
      const failed = fakeSession({ state: 'failed', confirmation: { ...CONFIRMATION, failures: 5, error: { code: 'internal' } } });
      const { root, button, click } = await render({ session: failed });
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.CONFIRMATION.FAILED {"failures":5}');
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.CONFIRMATION.FAILED_HINT');
      expect(button('WAREHOUSE.INVENTORY.CANCEL.ACTION')).toBeDefined();
      await click('WAREHOUSE.INVENTORY.CONFIRM.RESUME');
      expect(root.querySelector('fc-inventory-confirm')).not.toBeNull();
    });

    it('does not offer to resume without warehouse:write', async () => {
      const failed = fakeSession({ state: 'failed', confirmation: { ...CONFIRMATION, error: { code: 'internal' } } });
      const { root, button } = await render({ session: failed, permissions: ['warehouse:read'] });
      expect(button('WAREHOUSE.INVENTORY.CONFIRM.RESUME')).toBeUndefined();
      expect(root.textContent).not.toContain('FAILED_HINT');
    });

    it('says a session was canceled and shows no lines', async () => {
      const { root } = await render({ session: fakeSession({ state: 'canceled', canceledAt: '2026-12-04T12:00:00.000Z' }) });
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.CANCELED_NOTE');
      expect(root.querySelector('fc-inventory-lines')).toBeNull();
    });
  });

  describe('when the session cannot be read', () => {
    it('shows the loading state first', async () => {
      TestBed.configureTestingModule({ providers: [provideRouter([])] });
      vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
      signIn({ role: 'SA', groupId: GROUP, permissions: ['warehouse:read'] });
      vi.spyOn(TestBed.inject(InventoryApi), 'detail').mockReturnValue(new Promise(() => undefined));
      vi.spyOn(TestBed.inject(InventoryApi), 'currency').mockResolvedValue('EUR');
      vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockResolvedValue(fakeSetup());
      const fixture = TestBed.createComponent(InventoryCount);
      fixture.componentRef.setInput('groupId', GROUP);
      fixture.componentRef.setInput('inventoryId', ID);
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('WAREHOUSE.INVENTORY.LOADING');
    });

    it('says it was not found, without a retry', async () => {
      const { root } = await render({ fail: fakeApiError(404, 'NOT_FOUND') });
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.NOT_FOUND');
      expect([...root.querySelectorAll('button')].some((b) => b.textContent?.includes('COMMON.RETRY'))).toBe(false);
    });

    it('shows the error with a retry, and the generic message for an error that is not the server\'s', async () => {
      const { root, click, detail } = await render({ fail: fakeApiError(500, 'INTERNAL_ERROR') });
      expect(root.textContent).toContain('WAREHOUSE.INVENTORY.LOAD_ERROR');
      detail.mockClear();
      await click('COMMON.RETRY');
      expect(detail).toHaveBeenCalledTimes(1);
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      expect((await render({ fail: new Error('x') })).root.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });
  });
});
