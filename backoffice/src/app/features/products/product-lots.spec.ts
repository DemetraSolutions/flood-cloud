import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi, ReferenceItem } from '../../core/reference/reference-api';
import { PlaceSetupReader, SetupState } from '../product-categories/category-place-setup';
import { ProductLots } from './product-lots';
import { Lot } from './product-lots.types';

const GROUP = 'g1';
const PRODUCT = 'p1';
const URL = `${API}/v1/groups/${GROUP}/products/${PRODUCT}/lots`;
const PLACES: ReferenceItem[] = [{ id: 'pl1', name: 'Centro' }];
const READY: SetupState = {
  status: 'ready',
  setup: { stations: [], centers: [], storages: [{ id: 's1', name: 'Cella' }] },
};
const lot = (change: Partial<Lot> = {}): Lot => ({
  id: 'l1',
  code: 'A1',
  expiry: '2099-01-31',
  supplierId: 'sup1',
  barcode: 'LT0001',
  createdAt: null,
  updatedAt: null,
  stock: [{ placeId: 'pl1', storageId: 's1', quantity: 4 }],
  ...change,
});

type Setup = {
  canWrite?: boolean;
  withExpiry?: boolean;
  failLookup?: boolean;
  lots?: Lot[];
  unassigned?: { placeId: string; storageId: string; quantity: number }[] | null;
  failList?: boolean;
  requestId?: string;
  noApi?: boolean;
};

async function render(setup: Setup = {}) {
  emulateNativeDialog();
  const states = signal<ReadonlyMap<string, SetupState>>(new Map([['pl1', READY]]));
  const load = vi.fn();
  const lookup = vi.fn(() =>
    setup.failLookup
      ? Promise.reject(new Error('down'))
      : Promise.resolve({ data: [{ id: 'sup1', name: 'Rossi' }], page: { limit: 100, next: null } }),
  );
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter([]),
      ...(setup.noApi ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      { provide: PlaceSetupReader, useValue: { states, load } },
      { provide: ReferenceApi, useValue: { lookup } },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(ProductLots);
  const ref = fixture.componentRef;
  ref.setInput('groupId', GROUP);
  ref.setInput('productId', PRODUCT);
  ref.setInput('canWrite', setup.canWrite ?? true);
  ref.setInput('withExpiry', setup.withExpiry ?? true);
  ref.setInput('version', '"v1"');
  ref.setInput('places', PLACES);
  const versions: (string | null)[] = [];
  const events = { stale: 0 };
  fixture.componentInstance.versionChange.subscribe((value) => versions.push(value));
  fixture.componentInstance.stale.subscribe(() => events.stale++);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    await fixture.whenStable();
  };
  const answer = async (lots: Lot[] = setup.lots ?? [lot()]) => {
    await settle();
    const request = backend().expectOne(URL);
    if (setup.failList) {
      request.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x', ...(setup.requestId === undefined ? {} : { headers: { 'X-Request-Id': setup.requestId } }) });
    } else {
      request.flush(
        { data: lots, ...(setup.unassigned === null ? {} : { unassigned: setup.unassigned ?? [] }) },
        { headers: { ETag: '"v1"' } },
      );
    }
    await view();
  };
  if (!setup.noApi) {
    await answer();
  } else {
    await settle();
    fixture.detectChanges();
  }
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  /** Runs what is queued and renders, without waiting for requests still open. */
  const tick = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
  };
  return { fixture, root, view, tick, answer, button, versions, events, load, lookup, states };
}

describe('ProductLots', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows each lot with its expiry, supplier, barcode and stock', async () => {
    const { root, load } = await render({ unassigned: [{ placeId: 'pl1', storageId: 's1', quantity: 2 }] });
    const card = root.querySelector('ul.rows > li')!;
    expect(card.querySelector('h3')?.textContent).toBe('A1');
    expect(card.querySelector('fc-status-badge')).toBeNull();
    const facts = [...card.querySelectorAll('dd')].map((dd) => dd.textContent?.replace(/\s+/g, ' ').trim());
    expect(facts[0]).toMatch(/2099/);
    expect(facts.slice(1)).toEqual(['Rossi', 'LT0001', 'Centro › Cella: 4']);
    expect(root.querySelector('section.unassigned')?.textContent).toContain('Centro › Cella: 2');
    expect(load).toHaveBeenCalledWith(GROUP, 'pl1');
    const named = [...card.querySelectorAll('a, button')].map((element) => [element.textContent?.trim(), element.getAttribute('aria-label')]);
    // The name that assistive technology reads is the visible text plus the lot, so it is not different from what is seen.
    expect(named).toEqual([
      ['PRODUCT_LOTS.PRINT_CODE', 'PRODUCT_LOTS.ARIA.PRINT_CODE {"code":"A1"}'],
      ['PRODUCT_LOTS.PRINT_GS1', 'PRODUCT_LOTS.ARIA.PRINT_GS1 {"code":"A1"}'],
      ['PRODUCT_LOTS.EDIT', 'PRODUCT_LOTS.ARIA.EDIT {"code":"A1"}'],
      ['PRODUCT_LOTS.DELETE.ACTION', 'PRODUCT_LOTS.ARIA.DELETE {"code":"A1"}'],
    ]);
    const links = [...card.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([`/groups/${GROUP}/print/lot-code/${PRODUCT}/l1`, `/groups/${GROUP}/print/lot-gs1/${PRODUCT}/l1`]);
  });

  it('marks an expired lot and shows a lot without data', async () => {
    const { root } = await render({
      lots: [lot({ expiry: '2000-01-01' }), lot({ id: 'l2', code: 'B', expiry: null, supplierId: null, barcode: null, stock: [] })],
    });
    const cards = root.querySelectorAll('ul.rows > li');
    expect(cards[0].querySelector('fc-status-badge')?.textContent).toContain('PRODUCT_LOTS.EXPIRED');
    const second = [...cards[1].querySelectorAll('dd')].map((dd) => dd.textContent?.replace(/\s+/g, ' ').trim());
    expect(second).toEqual(['PRODUCT_LOTS.NONE', 'PRODUCT_LOTS.NONE', 'PRODUCT_LOTS.NO_BARCODE', 'PRODUCT_LOTS.NO_STOCK']);
    // No barcode: the way to a barcode, not to the label of it.
    expect(cards[1].querySelectorAll('a')).toHaveLength(1);
    expect([...cards[1].querySelectorAll('button')].map((b) => b.textContent?.trim())).toContain('PRODUCT_LOTS.GENERATE_BARCODE');
  });

  it('does not show the stock to a caller who cannot read the warehouse', async () => {
    const { root } = await render({ unassigned: null, lots: [lot({ stock: undefined })] });
    expect(root.querySelector('ul.rows dt')?.textContent).toBe('PRODUCT_LOTS.FIELD.EXPIRY');
    expect(root.textContent).not.toContain('PRODUCT_LOTS.STOCK');
    expect(root.querySelector('section.unassigned')).toBeNull();
  });

  it('keeps the id of a supplier whose name cannot be read, and hides the part with no stock', async () => {
    const { root } = await render({ failLookup: true, unassigned: [{ placeId: 'pl1', storageId: 's1', quantity: 0 }] });
    expect(root.querySelector('ul.rows')?.textContent).toContain('sup1');
    expect(root.querySelector('section.unassigned')).toBeNull();
  });

  it('shows an empty state, and a retry when the read fails', async () => {
    const empty = await render({ lots: [] });
    expect(empty.root.textContent).toContain('PRODUCT_LOTS.EMPTY');
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const failed = await render({ failList: true });
    expect(failed.root.querySelector('fc-error-state')?.textContent).toContain('PRODUCT_LOTS.LOAD_ERROR');
    failed.root.querySelector<HTMLButtonElement>('fc-error-state button')!.click();
    await settle();
    backend().expectOne(URL).flush({ data: [] });
    await failed.view();
    expect(failed.root.textContent).toContain('PRODUCT_LOTS.EMPTY');
  });

  it('quotes the id of the request that failed, to give to the support', async () => {
    const { root } = await render({ failList: true, requestId: 'req-42' });
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.REQUEST_ID {"requestId":"req-42"}');
  });

  it('reports a failure that is not from the backend generically', async () => {
    const { root } = await render({ noApi: true });
    expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  it('closes the dialog of a lot and the confirmation without writing', async () => {
    const { root, button, view } = await render();
    button('PRODUCT_LOTS.NEW').click();
    await view();
    [...root.querySelectorAll<HTMLButtonElement>('fc-product-lot-form dialog button')]
      .find((b) => b.textContent?.trim() === 'COMMON.CANCEL')!
      .click();
    await view();
    expect(root.querySelector('fc-product-lot-form')).toBeNull();
    button('PRODUCT_LOTS.DELETE.ACTION').click();
    await view();
    [...root.querySelectorAll<HTMLButtonElement>('fc-confirm-dialog dialog footer button')]
      .find((b) => b.textContent?.trim() === 'COMMON.CANCEL')!
      .click();
    await view();
    expect(root.querySelector('fc-confirm-dialog dialog')?.hasAttribute('open')).toBe(false);
  });

  it('refreshes the list on request', async () => {
    const { button, view, root } = await render();
    button('PRODUCT_LOTS.REFRESH').click();
    await settle();
    backend().expectOne(URL).flush({ data: [lot({ code: 'Z9' })] });
    await view();
    expect(root.querySelector('h3')?.textContent).toBe('Z9');
  });

  it('offers no writes to a user who cannot write', async () => {
    const { root } = await render({ canWrite: false, lots: [lot({ barcode: null })] });
    const texts = [...root.querySelectorAll('.actions button')].map((b) => b.textContent?.trim());
    expect(texts).toEqual(['PRODUCT_LOTS.REFRESH']);
  });

  it('stops at the limit of lots', async () => {
    const lots = Array.from({ length: 100 }, (_, index) => lot({ id: `l${index}`, code: `C${index}` }));
    const { root, button } = await render({ lots });
    expect(button('PRODUCT_LOTS.NEW').disabled).toBe(true);
    expect(root.querySelector('p[role=status]')?.textContent).toContain('"limit":100');
  });

  it('creates a lot through the dialog and reads the list again, passing the version on', async () => {
    const { root, button, view, tick, versions } = await render();
    button('PRODUCT_LOTS.NEW').click();
    await view();
    expect(root.querySelector('fc-product-lot-form')).not.toBeNull();
    const code = [...root.querySelectorAll('label')].find((l) => l.textContent?.includes('PRODUCT_LOTS.FIELD.CODE'))!
      .control as HTMLInputElement;
    code.value = 'N1';
    code.dispatchEvent(new Event('input'));
    const expiry = [...root.querySelectorAll('label')].find((l) => l.textContent?.includes('PRODUCT_LOTS.FIELD.EXPIRY'))!
      .control as HTMLInputElement;
    expiry.value = '2099-02-02';
    expiry.dispatchEvent(new Event('input'));
    await view();
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
    const request = backend().expectOne(URL);
    expect(request.request.headers.get('If-Match')).toBe('"v1"');
    request.flush({ data: lot({ id: 'l9', code: 'N1' }) }, { status: 201, statusText: 'Created', headers: { ETag: '"v2"' } });
    await tick();
    expect(versions).toEqual(['"v2"']);
    expect(root.querySelector('fc-product-lot-form')).toBeNull();
    backend().expectOne(URL).flush({ data: [lot(), lot({ id: 'l9', code: 'N1' })] });
    await view();
    expect(root.querySelectorAll('ul.rows > li')).toHaveLength(2);
  });

  it('opens a lot for change and asks the page to read again when the version is old', async () => {
    const { root, button, view, events } = await render();
    button('PRODUCT_LOTS.EDIT').click();
    await view();
    const code = [...root.querySelectorAll('label')].find((l) => l.textContent?.includes('PRODUCT_LOTS.FIELD.CODE'))!
      .control as HTMLInputElement;
    expect(code.value).toBe('A1');
    code.value = 'A2';
    code.dispatchEvent(new Event('input'));
    await view();
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
    backend().expectOne(`${URL}/l1`).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
    await view();
    [...root.querySelectorAll<HTMLButtonElement>('fc-form-error ~ button')]
      .find((b) => b.textContent?.trim() === 'PRODUCT_LOTS.RELOAD')!
      .click();
    await settle();
    expect(events.stale).toBe(1);
    expect(root.querySelector('fc-product-lot-form')).toBeNull();
    await settle();
    backend().expectOne(URL).flush({ data: [lot()] });
    await view();
  });

  it('generates the barcode of a lot that has none', async () => {
    const { button, view, tick, versions } = await render({ lots: [lot({ barcode: null })] });
    button('PRODUCT_LOTS.GENERATE_BARCODE').click();
    await view();
    const request = backend().expectOne(`${URL}/l1`);
    expect(request.request.body).toEqual({ generateBarcode: true });
    expect(request.request.headers.get('If-Match')).toBe('"v1"');
    request.flush({ data: lot() }, { headers: { ETag: '"v2"' } });
    await tick();
    expect(versions).toEqual(['"v2"']);
    backend().expectOne(URL).flush({ data: [lot()] });
    await view();
  });

  it('deletes a lot after the confirmation', async () => {
    const { root, button, view, tick, versions } = await render();
    button('PRODUCT_LOTS.DELETE.ACTION').click();
    await view();
    expect(root.querySelector('fc-confirm-dialog dialog')?.textContent).toContain('"code":"A1"');
    [...root.querySelectorAll<HTMLButtonElement>('fc-confirm-dialog dialog footer button')]
      .find((b) => b.textContent?.trim() === 'PRODUCT_LOTS.DELETE.ACTION')!
      .click();
    await view();
    const request = backend().expectOne(`${URL}/l1`);
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content', headers: { ETag: '"v2"' } });
    await tick();
    expect(versions).toEqual(['"v2"']);
    expect(root.querySelector('fc-confirm-dialog dialog')?.hasAttribute('open')).toBe(false);
    backend().expectOne(URL).flush({ data: [] });
    await view();
  });

  it('explains why a lot cannot be deleted and keeps it', async () => {
    const { root, button, view } = await render();
    button('PRODUCT_LOTS.DELETE.ACTION').click();
    await view();
    [...root.querySelectorAll<HTMLButtonElement>('fc-confirm-dialog dialog footer button')]
      .find((b) => b.textContent?.trim() === 'PRODUCT_LOTS.DELETE.ACTION')!
      .click();
    await view();
    backend()
      .expectOne(`${URL}/l1`)
      .flush(errorBody('CONFLICT', [{ field: 'lot', issue: 'lotHasStock' }]), { status: 409, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-form-error')?.textContent).toContain('PRODUCT_LOTS.ERROR.HAS_STOCK');
    expect(root.querySelector('fc-confirm-dialog dialog')?.hasAttribute('open')).toBe(false);
    expect(root.querySelectorAll('ul.rows > li')).toHaveLength(1);
  });

  it('reads again after a 412 of the generate action and offers the page to do so too', async () => {
    const { root, button, view, events } = await render({ lots: [lot({ barcode: null })] });
    button('PRODUCT_LOTS.GENERATE_BARCODE').click();
    await view();
    backend().expectOne(`${URL}/l1`).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
    await view();
    root.querySelector<HTMLButtonElement>('fc-form-error ~ .actions button')!.click();
    await settle();
    expect(events.stale).toBe(1);
    backend().expectOne(URL).flush({ data: [lot()] });
    await view();
  });

  it('does nothing when the confirmation arrives without a lot', async () => {
    const { fixture } = await render();
    await (fixture.componentInstance as unknown as { remove(): Promise<void> }).remove();
  });
});
