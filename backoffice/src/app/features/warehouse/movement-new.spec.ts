import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, provideApiTesting, settle } from '../../../testing/api';
import { echoTranslations } from '../../../testing/document-editor';
import { signIn } from '../../../testing/session';
import { fakeApiError, fakeMovementDetail, fakeRule, fakeSetup } from '../../../testing/warehouse';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { AdjustForm } from './adjust-form';
import { MovementNew, NEW_TABS } from './movement-new';
import { ProductionForm } from './production-form';
import { StockForm } from './stock-form';
import { WarehouseApi } from './warehouse-api';
import { WarehouseSetup } from './warehouse.types';
import { TransferForm } from './transfer-form';
import { confirmLeaveGuard } from '../../shared/util/leave-confirmation';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const CURRENCIES = `${API}/v1/groups/${GROUP}/lookup/currencies`;
const SETUP = fakeSetup();
const DETAIL = { path: 'groups/:groupId/warehouse/movements/:movementId', children: [] };

interface Options {
  query?: string;
  /** What the read of the setup does (the fake setup by default). */
  setup?: WarehouseSetup | Error | 'pending';
  /** The answer to the read of the currencies: a list, or `'fail'`. */
  currencies?: { code: string }[] | 'fail';
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          { path: 'groups/:groupId/warehouse/movements/new', component: MovementNew, canDeactivate: [confirmLeaveGuard] },
          { path: 'groups/:groupId/warehouse/movements', children: [] },
          DETAIL,
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  echoTranslations();
  signIn({ role: 'SA', groupId: GROUP, permissions: ['warehouse:read', 'warehouse:write'] });
  const setup = options.setup ?? SETUP;
  const page = vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() =>
    setup === 'pending' ? new Promise(() => undefined) : setup instanceof Error ? Promise.reject(setup) : Promise.resolve(setup),
  );
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/warehouse/movements/new${options.query === undefined ? '' : `?${options.query}`}`);
  const root = harness.routeNativeElement as HTMLElement;
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  await view();
  const currencies = backend().match(CURRENCIES);
  currencies.forEach((request) => {
    if (options.currencies === 'fail') {
      request.flush({ error: { code: 'INTERNAL_ERROR', message: 'x' } }, { status: 500, statusText: 'x' });
    } else {
      request.flush({ data: options.currencies ?? [{ code: 'USD' }] });
    }
  });
  await view();
  const forms = (type: unknown) => harness.routeDebugElement!.queryAll(By.directive(type as never));
  const panel = (tab: string) => root.querySelector<HTMLElement>(`#new-panel-${tab}`);
  const tab = (id: string) => root.querySelector<HTMLButtonElement>(`#new-tab-${id}`)!;
  return { harness, root, router, view, forms, panel, tab, page };
}

describe('MovementNew', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
  });

  it('shows the load tab at first, with the points of sale and the currency of the group', async () => {
    const { forms, panel, root, tab, page } = await render();
    expect(NEW_TABS).toHaveLength(5);
    expect([...root.querySelectorAll('[role="tab"]')].map((t) => t.textContent?.trim())).toEqual([
      'WAREHOUSE.NEW.TAB.LOAD',
      'WAREHOUSE.NEW.TAB.UNLOAD',
      'WAREHOUSE.NEW.TAB.ADJUST',
      'WAREHOUSE.NEW.TAB.TRANSFER',
      'WAREHOUSE.NEW.TAB.PRODUCTION',
    ]);
    expect(tab('load').getAttribute('aria-selected')).toBe('true');
    expect(panel('load')?.hidden).toBe(false);
    expect(panel('unload')).toBeNull();
    expect(forms(StockForm)).toHaveLength(1);
    const stock = forms(StockForm)[0].componentInstance as StockForm;
    expect(stock.type()).toBe('L');
    expect(stock.currency()).toBe('USD');
    expect(stock.places()).toEqual(SETUP.places);
    expect(stock.rules()).toEqual(SETUP.rules);
    expect(page).toHaveBeenCalledWith(GROUP);
    expect(root.querySelector('a')?.getAttribute('href')).toBe(`/groups/${GROUP}/warehouse/movements`);
  });

  it('opens the tab the URL names, and the load tab for any other text', async () => {
    const { forms, panel } = await render({ query: 'tab=adjust' });
    expect(panel('adjust')?.hidden).toBe(false);
    expect(panel('load')).toBeNull();
    expect(forms(AdjustForm)).toHaveLength(1);
  });

  it('falls back on the load tab for a tab that does not exist', async () => {
    const { panel } = await render({ query: 'tab=nothing' });
    expect(panel('load')?.hidden).toBe(false);
  });

  it('keeps the forms already opened, with what was typed, while the user looks at another tab', async () => {
    const { forms, panel, tab, view, router } = await render();
    (forms(StockForm)[0].componentInstance as { model: { update(fn: (m: object) => object): void } }).model.update((m) => ({ ...m, note: 'scritta' }));
    tab('unload').click();
    await view();
    expect(router.url).toBe(`/groups/${GROUP}/warehouse/movements/new?tab=unload`);
    expect(panel('unload')?.hidden).toBe(false);
    expect(panel('load')?.hidden).toBe(true);
    expect(forms(StockForm)).toHaveLength(2);
    tab('adjust').click();
    await view();
    tab('transfer').click();
    await view();
    tab('production').click();
    await view();
    expect(router.url).toContain('tab=production');
    expect(forms(AdjustForm)).toHaveLength(1);
    expect(forms(TransferForm)).toHaveLength(1);
    expect(forms(ProductionForm)).toHaveLength(1);
    expect(panel('production')?.hidden).toBe(false);
    expect(panel('transfer')?.hidden).toBe(true);
    tab('load').click();
    await view();
    expect(router.url).toBe(`/groups/${GROUP}/warehouse/movements/new`);
    expect(panel('load')?.hidden).toBe(false);
    expect(forms(StockForm)).toHaveLength(2);
    expect(((forms(StockForm)[0].componentInstance as unknown as { model(): { note: string } }).model()).note).toBe('scritta');
  });

  it('gives the transfer the points of sale with their company', async () => {
    const { forms } = await render({ query: 'tab=transfer' });
    expect((forms(TransferForm)[0].componentInstance as TransferForm).places()).toEqual(SETUP.places);
  });

  it('uses the euro when the group has no currency, or the read of the currencies fails', async () => {
    const { forms } = await render({ currencies: [] });
    expect((forms(StockForm)[0].componentInstance as StockForm).currency()).toBe('EUR');
  });

  it('uses the euro when the currencies cannot be read', async () => {
    const { forms } = await render({ currencies: 'fail' });
    expect((forms(StockForm)[0].componentInstance as StockForm).currency()).toBe('EUR');
  });

  it('says it is reading the points of sale', async () => {
    const { root, forms, harness } = await render({ setup: 'pending' });
    expect(root.textContent).toContain('WAREHOUSE.NEW.LOADING');
    expect((harness.routeDebugElement!.componentInstance as unknown as { places(): unknown[] }).places()).toEqual([]);
    expect((harness.routeDebugElement!.componentInstance as unknown as { rules(): unknown[] }).rules()).toEqual([]);
    expect(forms(StockForm)).toHaveLength(0);
    expect(root.querySelector('[role="tablist"]')).toBeNull();
  });

  it('says there is no point of sale to write in', async () => {
    const { root, forms } = await render({ setup: { rules: [], places: [] } });
    expect(root.textContent).toContain('WAREHOUSE.NEW.NO_PLACES');
    expect(forms(StockForm)).toHaveLength(0);
  });

  it('shows the error of the API with its request id, and reads again on retry', async () => {
    const { root, forms, view, page, harness } = await render({ setup: fakeApiError(500, 'INTERNAL_ERROR') });
    const state = harness.routeDebugElement!.query(By.directive(ErrorState)).componentInstance as ErrorState;
    expect(root.textContent).toContain('WAREHOUSE.NEW.LOAD_ERROR');
    expect(state.message()).toBe('ERRORS.API.INTERNAL_ERROR');
    expect(forms(StockForm)).toHaveLength(0);
    page.mockResolvedValue(SETUP);
    state.retry.emit();
    await view();
    backend().match(CURRENCIES).forEach((request) => request.flush({ data: [] }));
    await view();
    expect(forms(StockForm)).toHaveLength(1);
  });

  it('says there are too many points of sale to show, not a partial list', async () => {
    const { root, harness, forms } = await render({ setup: fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'places', issue: 'tooMany' }]) });
    const state = harness.routeDebugElement!.query(By.directive(ErrorState)).componentInstance as ErrorState;
    expect(state.message()).toBe('WAREHOUSE.NEW.TOO_MANY_PLACES');
    expect(root.textContent).toContain('WAREHOUSE.NEW.LOAD_ERROR');
    expect(forms(StockForm)).toHaveLength(0);
  });

  describe('leaving with work in a form', () => {
    beforeEach(() => {
      HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
      HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      };
    });

    it('leaves at once when nothing was typed', async () => {
      const { harness } = await render();
      const page = harness.routeDebugElement!.componentInstance as MovementNew;
      expect(page.confirmLeave()).toBe(true);
    });

    it('goes to the movement just written without asking, through the real router and guard', async () => {
      const setup = fakeSetup({ rules: [fakeRule({ id: 'in', counterpart: null })] });
      const { harness, forms, router, view } = await render({ setup });
      const id = '665f1c2e9b1d4a0012ab3599';
      const create = vi.spyOn(TestBed.inject(WarehouseApi), 'createMovement').mockResolvedValue(fakeMovementDetail({ id }) as never);
      const stock = forms(StockForm)[0].componentInstance as unknown as { model: { update(fn: (m: Record<string, unknown>) => object): void }; dirty(): boolean };
      stock.model.update((m) => ({
        ...m,
        placeId: setup.places[0].id,
        storageId: setup.places[0].storages[0].id,
        ruleId: 'in',
        lines: [{ ...(m['lines'] as object[])[0], productId: 'p1', label: 'Birra', quantity: '2' }],
      }));
      await view();
      expect(stock.dirty()).toBe(true);
      harness.routeNativeElement!.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await view();
      expect(create).toHaveBeenCalledTimes(1);
      expect(router.url).toBe(`/groups/${GROUP}/warehouse/movements/${id}`);
      expect(document.querySelector('dialog[open]')).toBeNull();
    });

    it('asks, in whichever tab the work is, and leaves or stays as the user decides', async () => {
      const { harness, forms, tab, view, root } = await render();
      const page = harness.routeDebugElement!.componentInstance as MovementNew;
      tab('adjust').click();
      await view();
      (forms(AdjustForm)[0].componentInstance as unknown as { model: { update(fn: (m: object) => object): void } }).model.update((m) => ({ ...m, note: 'x' }));
      await view();
      const first = page.confirmLeave() as Promise<boolean>;
      await view();
      const dialog = harness.routeDebugElement!.query(By.directive(ConfirmDialog)).componentInstance as ConfirmDialog;
      expect(dialog.open()).toBe(true);
      expect(root.textContent).toContain('WAREHOUSE.LEAVE.MESSAGE');
      dialog.open.set(false);
      expect(await first).toBe(false);
      const second = page.confirmLeave() as Promise<boolean>;
      dialog.confirmed.emit();
      expect(await second).toBe(true);
      (forms(AdjustForm)[0].componentInstance as unknown as { model: { update(fn: (m: object) => object): void } }).model.update((m) => ({ ...m, note: '' }));
      await view();
      expect(page.confirmLeave()).toBe(true);
    });
  });

  it('shows the common message for a failure that is not an API error', async () => {
    const { harness } = await render({ setup: new Error('boom') });
    const state = harness.routeDebugElement!.query(By.directive(ErrorState)).componentInstance as ErrorState;
    expect(state.message()).toBe('ERRORS.GENERIC.MESSAGE');
    expect(state.requestId()).toBeNull();
  });
});
