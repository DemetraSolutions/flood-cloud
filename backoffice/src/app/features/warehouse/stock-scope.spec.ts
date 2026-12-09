import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { settle } from '../../../testing/api';
import { echoTranslations } from '../../../testing/document-editor';
import { fakeApiError, fakeSetup } from '../../../testing/warehouse';
import { Select } from '../../shared/ui/select/select';
import { ScopeChoice, scopeNames, StockScope } from './stock-scope';
import { WarehouseApi } from './warehouse-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const SETUP = fakeSetup();
const BAR = SETUP.places[0];
const PUB = SETUP.places[1];

async function render(read: Promise<unknown> | (() => Promise<unknown>), inputs: Record<string, string> = {}, pending = false) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const setup = vi.spyOn(TestBed.inject(WarehouseApi), 'setup').mockImplementation(() => (typeof read === 'function' ? read() : read) as never);
  const fixture = TestBed.createComponent(StockScope);
  fixture.componentRef.setInput('groupId', GROUP);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  const chosen: ScopeChoice[] = [];
  fixture.componentInstance.choose.subscribe((choice) => chosen.push(choice));
  const view = async () => {
    for (let i = 0; i < 3; i++) {
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };
  if (pending) {
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement, view, setup, chosen, selects: () => [] as Select[] };
  }
  await view();
  const root = fixture.nativeElement as HTMLElement;
  const selects = () => fixture.debugElement.queryAll(By.directive(Select)).map((s) => s.componentInstance as Select);
  return { fixture, root, view, setup, chosen, selects };
}

describe('StockScope', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('says it is loading while the setup is read', async () => {
    const { root, fixture } = await render(new Promise(() => undefined), {}, true);
    expect((fixture.componentInstance as unknown as { places(): unknown[] }).places()).toEqual([]);
    expect(root.querySelector('[role="status"]')?.textContent).toContain('WAREHOUSE.NEW.LOADING');
  });

  it('offers the points of sale of the setup and says each choice with both fields', async () => {
    const { selects, view, chosen, setup } = await render(Promise.resolve(SETUP));
    expect(setup).toHaveBeenCalledWith(GROUP);
    expect(selects().map((s) => s.label())).toEqual(['WAREHOUSE.NEW.PLACE', 'WAREHOUSE.NEW.STORAGE']);
    selects()[0].value.set(BAR.id);
    await view();
    expect(chosen).toEqual([{ placeId: BAR.id, storageId: '' }]);
    selects()[1].value.set(BAR.storages[1].id);
    await view();
    expect(chosen[1]).toEqual({ placeId: BAR.id, storageId: BAR.storages[1].id });
  });

  it('shows the place and the storage of the URL, and chooses the only storage of a place', async () => {
    const { selects, chosen } = await render(Promise.resolve(SETUP), { placeId: PUB.id });
    expect(selects()[0].value()).toBe(PUB.id);
    expect(chosen).toEqual([{ placeId: PUB.id, storageId: PUB.storages[0].id }]);
  });

  it('says there is no point of sale', async () => {
    const { root } = await render(Promise.resolve({ ...SETUP, places: [] }));
    expect(root.textContent).toContain('WAREHOUSE.STOCK.NO_PLACES');
  });

  it('says the points of sale are too many instead of showing part of them', async () => {
    const { root } = await render(() => Promise.reject(fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'places', issue: 'tooMany' }])));
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('WAREHOUSE.STOCK.TOO_MANY_PLACES');
    expect(root.querySelector('select')).toBeNull();
  });

  it('shows another failure with a retry that reads again', async () => {
    let attempt = 0;
    const { root, view, setup } = await render(() => (attempt++ === 0 ? Promise.reject(fakeApiError(500, 'INTERNAL_ERROR')) : Promise.resolve(SETUP)));
    expect(root.querySelector('fc-error-state')?.textContent).toContain('WAREHOUSE.NEW.LOAD_ERROR');
    root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
    await view();
    expect(setup).toHaveBeenCalledTimes(2);
    expect(root.querySelector('select')).not.toBeNull();
  });

  it('explains a failure that is not an API error generically', async () => {
    const { root } = await render(() => Promise.reject(new Error('boom')));
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });
});

describe('scopeNames', () => {
  it('names the point of sale and the storage', () => {
    expect(scopeNames(SETUP, BAR.id, BAR.storages[0].id)).toEqual({ place: 'Bar Centrale', storage: 'Cucina' });
  });

  it('has no name for what is unknown or not yet read', () => {
    expect(scopeNames(SETUP, BAR.id, 'x')).toEqual({ place: 'Bar Centrale', storage: null });
    expect(scopeNames(SETUP, undefined, undefined)).toEqual({ place: null, storage: null });
    expect(scopeNames(null, BAR.id, undefined)).toEqual({ place: null, storage: null });
  });
});
