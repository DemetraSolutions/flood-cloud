import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeDocument } from '../../../testing/documents';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { DocumentDetail } from './documents.types';
import { StockLoadDialog } from './stock-load-dialog';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const DOC = '665f1c2e9b1d4a0012ab3401';
const PLACE = '665f1c2e9b1d4a0012ab34b3';
const LOAD = `${API}/v1/groups/${GROUP}/documents/${DOC}/stock-load`;
const PLACE_URL = `${API}/v1/groups/${GROUP}/places/${PLACE}`;
const RULES_URL = `${API}/v1/groups/${GROUP}/warehouse-rules`;

interface Options {
  document?: DocumentDetail;
  permissions?: string[];
  etag?: string | null;
  /** The group tracks the stock. */
  tracked?: boolean;
}

function render(options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({
    role: 'SA',
    permissions: options.permissions ?? ['documents:write', 'places:read', 'groups:read'],
    ...(options.tracked === true ? { groupId: GROUP, groupFeatures: fakeFeatureFlags(false, { warehouse: true, stockTracking: true }) } : {}),
  });
  const fixture = TestBed.createComponent(StockLoadDialog);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('groupId', GROUP);
  set('document', options.document ?? fakeDocument({ type: 'order', placeId: PLACE }));
  set('etag', options.etag === undefined ? '"v1"' : options.etag);
  set('refreshing', false);
  set('open', true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const done = vi.fn();
  let rereads = 0;
  fixture.componentInstance.done.subscribe(done);
  fixture.componentInstance.reread.subscribe(() => rereads++);
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const dialog = () => root.querySelector<HTMLDialogElement>('dialog')!;
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const confirm = async () => {
    button('DOCUMENTS.ORDER.LOAD_CONFIRM').click();
    await view();
  };
  const select = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const choose = async (label: string, value: string) => {
    const control = select(label);
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await view();
  };
  const reads = async (storages: unknown = { items: [{ id: 's1', name: 'Magazzino 1' }, { id: 's2', name: 'Magazzino 2' }, { id: 5, name: 'x' }, {}] }, rules: unknown[] = []) => {
    await view();
    backend().match((r) => r.url === PLACE_URL).forEach((r) => r.flush({ data: { storages } }));
    backend().match((r) => r.url === RULES_URL).forEach((r) => r.flush({ data: rules }));
    await view();
  };
  const refreshing = async (value: boolean) => {
    set('refreshing', value);
    await view();
  };
  return { fixture, root, done, rereads: () => rereads, view, dialog, button, confirm, select, choose, reads, refreshing };
}

const RULES = [
  { id: 'r1', name: 'Carico fornitore', type: 'load', quantity: '+' },
  { id: 'r2', name: 'Rettifica', type: 'load', quantity: '=' },
  { id: 'r3', name: 'Scarico', type: 'unload', quantity: '-' },
  { id: 'r4', name: 'Senza segno', type: 'load' },
];

describe('StockLoadDialog', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('says what happens and loads with the defaults of the server when nothing is chosen', async () => {
    const { root, reads, confirm, done, rereads, dialog, view } = render();
    await reads();
    expect(root.querySelector('h2')?.textContent).toBe('DOCUMENTS.ORDER.LOAD_TITLE {"number":"FT 12"}');
    expect(root.textContent).toContain('DOCUMENTS.ORDER.LOAD_MESSAGE');
    await confirm();
    const req = backend().expectOne(LOAD);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('If-Match')).toBe('"v1"');
    expect(req.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(req.request.body).toEqual({});
    req.flush({ data: {} });
    await view();
    expect(done).toHaveBeenCalledOnce();
    expect(rereads()).toBe(0);
    expect(dialog().hasAttribute('open')).toBe(false);
  });

  it('lets the user choose the storage and a rule that loads with the plus sign', async () => {
    const { select, choose, reads, confirm } = render();
    await reads(undefined, RULES);
    expect([...select('DOCUMENTS.ORDER.STORAGE').options].map((o) => o.text.trim())).toEqual(['DOCUMENTS.ORDER.DEFAULT_STORAGE', 'Magazzino 1', 'Magazzino 2']);
    expect([...select('DOCUMENTS.ORDER.RULE').options].map((o) => o.text.trim())).toEqual(['DOCUMENTS.ORDER.DEFAULT_RULE', 'Carico fornitore']);
    await choose('DOCUMENTS.ORDER.STORAGE', 's2');
    await choose('DOCUMENTS.ORDER.RULE', 'r1');
    await confirm();
    const req = backend().expectOne(LOAD);
    expect(req.request.body).toEqual({ storageId: 's2', warehouseRuleId: 'r1' });
    req.flush({ data: {} });
    await settle();
  });

  it('offers no storage when the place has none, or lists none', async () => {
    const first = render();
    await first.reads(null);
    expect(first.root.querySelector('fc-select')).toBeNull();
    TestBed.resetTestingModule();
    document.body.replaceChildren();
    const second = render();
    await second.reads({});
    expect(second.root.querySelector('fc-select')).toBeNull();
  });

  it('reads nothing of the place for an order without one', async () => {
    const { view, root } = render({ document: fakeDocument({ type: 'order', placeId: null }) });
    await view();
    backend().expectNone(PLACE_URL);
    backend().match((r) => r.url === RULES_URL).forEach((r) => r.flush({ data: [] }));
    expect(root.querySelector('fc-select')).toBeNull();
  });

  it('does not list what the user cannot read, and the server decides', async () => {
    const { view, root, confirm } = render({ permissions: ['documents:write'] });
    await view();
    backend().expectNone(PLACE_URL);
    backend().expectNone(RULES_URL);
    expect(root.textContent).toContain('DOCUMENTS.ORDER.NEEDS_PLACES');
    await confirm();
    const req = backend().expectOne(LOAD);
    expect(req.request.body).toEqual({});
    req.flush({ data: {} });
    await settle();
  });

  it('sends no version when the order has none, and names it by its number or says it has none', async () => {
    const { confirm } = render({ etag: null, document: fakeDocument({ type: 'order', placeId: null, displayNumber: null, number: 9 }) });
    await confirm();
    const req = backend().expectOne(LOAD);
    expect(req.request.headers.has('If-Match')).toBe(false);
    req.flush({ data: {} });
    await settle();
    TestBed.resetTestingModule();
    document.body.replaceChildren();
    const none = render({ permissions: ['documents:write'], document: fakeDocument({ type: 'order', displayNumber: null, number: null }) });
    expect(none.root.querySelector('h2')?.textContent).toContain('"number":"DOCUMENTS.NO_NUMBER"');
  });

  it('keeps the key on a retry of the same body and gets a new one after a success', async () => {
    const { confirm, view, refreshing } = render({ permissions: ['documents:write'] });
    await confirm();
    const first = backend().expectOne(LOAD);
    first.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    await refreshing(true);
    await refreshing(false);
    await confirm();
    const second = backend().expectOne(LOAD);
    expect(second.request.headers.get('Idempotency-Key')).toBe(first.request.headers.get('Idempotency-Key'));
    second.flush({ data: {} });
    await settle();
  });

  it('shows the issue of the storage and of the rule the server refused', async () => {
    const { reads, choose, confirm, root, view } = render();
    await reads(undefined, RULES);
    await choose('DOCUMENTS.ORDER.STORAGE', 's1');
    await confirm();
    backend().expectOne(LOAD).flush(errorBody('VALIDATION_ERROR', [{ field: 'storageId', issue: 'incorrect' }, { field: 'warehouseRuleId', issue: 'required' }, { field: 'storageId', issue: 'required' }]), { status: 422, statusText: 'x' });
    await view();
    expect(root.querySelectorAll('.error, [role="alert"]').length).toBeGreaterThan(0);
    expect(root.querySelector('fc-form-error')).toBeNull();
  });

  it('says there is nothing to load when no line can move the stock', async () => {
    const { confirm, root, view } = render({ permissions: ['documents:write'] });
    await confirm();
    backend().expectOne(LOAD).flush(errorBody('VALIDATION_ERROR', [{ field: 'lines', issue: 'incorrect' }]), { status: 422, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.ORDER.NO_LINES');
  });

  it('gives the central message for another refusal of the body', async () => {
    const { confirm, root, view } = render({ permissions: ['documents:write'] });
    await confirm();
    backend().expectOne(LOAD).flush(errorBody('VALIDATION_ERROR', [{ field: 'other', issue: 'unknown' }]), { status: 422, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-form-error')).not.toBeNull();
  });

  it('explains a load already done, asks the page to read the order again and waits for it', async () => {
    const { confirm, root, view, rereads, button, refreshing, fixture } = render({ permissions: ['documents:write'] });
    await confirm();
    backend().expectOne(LOAD).flush(errorBody('CONFLICT', [{ field: 'movementCreated', issue: 'loaded' }]), { status: 409, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.CONFLICT.MOVEMENTCREATED_LOADED');
    expect(rereads()).toBe(1);
    expect(root.textContent).toContain('DOCUMENTS.ACTION.REREADING');
    await confirm();
    await (fixture.componentInstance as unknown as { confirm(): Promise<void> }).confirm();
    backend().expectNone(LOAD);
    await refreshing(true);
    await refreshing(false);
    expect(button('DOCUMENTS.ORDER.LOAD_CONFIRM').disabled).toBe(false);
    await confirm();
    backend().expectOne(LOAD).flush({ data: {} });
    await settle();
  });

  it('asks to read the order again after a stale version, and shows other failures as they are', async () => {
    const { confirm, view, rereads, root } = render({ permissions: ['documents:write'] });
    await confirm();
    backend().expectOne(LOAD).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
    await view();
    expect(rereads()).toBe(1);
    TestBed.resetTestingModule();
    document.body.replaceChildren();
    const other = render({ permissions: ['documents:write'] });
    await other.confirm();
    backend().expectOne(LOAD).flush(errorBody('FEATURE_DISABLED'), { status: 403, statusText: 'x' });
    await other.view();
    expect(other.rereads()).toBe(0);
    expect(other.root.querySelector('fc-form-error')).not.toBeNull();
    expect(root).toBeTruthy();
  });

  it('closes with the button of the heading', async () => {
    const { root, view, dialog } = render({ permissions: ['documents:write'] });
    await view();
    root.querySelector<HTMLButtonElement>('header button')!.click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
  });

  it('closes without loading with the back button, and starts clean when it opens again', async () => {
    const { button, view, dialog, done, fixture } = render({ permissions: ['documents:write'] });
    await view();
    button('DOCUMENTS.ORDER.CANCEL').click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
    expect(done).not.toHaveBeenCalled();
    fixture.componentRef.setInput('open', false);
    await view();
    fixture.componentRef.setInput('open', true);
    await view();
    expect(dialog().hasAttribute('open')).toBe(true);
  });

  describe('lots and serial numbers', () => {
    const base = fakeDocument().lines[0];
    const order = () =>
      fakeDocument({
        type: 'order',
        placeId: null,
        lines: [
          { ...base, index: 0, productId: 'p1', name: 'Latte', quantity: 4 },
          { ...base, index: 1, productId: null, name: 'Libero' },
          { ...base, index: 2, productId: 'p2', name: null, code: 'TEL', quantity: 2 },
          { ...base, index: 3, productId: 'p3', name: 'Pane', quantity: 1 },
        ],
      });
    const PRODUCT = (id: string) => `${API}/v1/groups/${GROUP}/products/${id}`;
    const open = async (options: Options = {}) => {
      const page = render({ tracked: true, permissions: ['documents:write', 'products:read'], document: order(), ...options });
      await page.view();
      backend().expectOne(PRODUCT('p1')).flush({ data: { tracking: 'lotExpiry' } });
      backend().expectOne(PRODUCT('p2')).flush({ data: { tracking: 'serial' } });
      backend().expectOne(PRODUCT('p3')).flush({ data: { tracking: 'none' } });
      await page.view();
      backend().expectOne(`${PRODUCT('p1')}/lots`).flush({ data: [{ id: 'l1', code: 'A', expiry: '2027-01-31' }] });
      await page.view();
      return page;
    };
    const type = async (page: ReturnType<typeof render>, label: string, value: string) => {
      const element = [...page.root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
      const control = page.root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
      control.value = value;
      control.dispatchEvent(new Event('input'));
      await page.view();
    };
    /** Enters serial numbers one by one in the serial list, as a scanner does (the number, then Enter). */
    const scan = async (page: ReturnType<typeof render>, serials: string[]) => {
      for (const serial of serials) {
        const control = page.root.querySelector<HTMLInputElement>('fc-serial-list input')!;
        control.value = serial;
        control.dispatchEvent(new Event('input'));
        control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await page.view();
      }
    };
    const fill = async (page: ReturnType<typeof render>) => {
      await page.choose('DOCUMENTS.LOTS.LOT', 'l1');
      await scan(page, ['S1', 'S2']);
    };

    it('asks where the goods of the tracked products go and sends it with the load', async () => {
      const page = await open();
      expect(page.root.textContent).toContain('DOCUMENTS.LOTS.LOAD_MESSAGE');
      expect(page.root.querySelectorAll('.line')).toHaveLength(2);
      await fill(page);
      await page.confirm();
      const req = backend().expectOne(LOAD);
      expect(req.request.body).toEqual({ lines: [{ index: 0, lots: [{ lotId: 'l1', quantity: 4 }] }, { index: 2, serials: ['S1', 'S2'] }] });
      req.flush({ data: {} });
      await settle();
    });

    it('does not send until every tracked line says where the goods go', async () => {
      const page = await open();
      await page.confirm();
      backend().expectNone(LOAD);
      expect(page.root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.LOTS.FIX_LINES');
      const alerts = [...page.root.querySelectorAll('.line .error span')].map((e) => e.textContent);
      expect(alerts).toEqual(['DOCUMENTS.EDITOR.ISSUE.LOT_REQUIRED', 'DOCUMENTS.EDITOR.ISSUE.SERIALS_REQUIRED']);
    });

    it('puts the refusal of the server (422) on the line it names', async () => {
      const page = await open();
      await fill(page);
      await page.confirm();
      backend().expectOne(LOAD).flush(errorBody('VALIDATION_ERROR', [{ field: 'lines.1.serials', issue: 'serialQuantity' }, { field: 'lines.5.lots', issue: 'incorrect' }]), { status: 422, statusText: 'x' });
      await page.view();
      expect([...page.root.querySelectorAll('.line .error span')].map((e) => e.textContent)).toEqual(['DOCUMENTS.EDITOR.ISSUE.SERIAL_QUANTITY']);
      expect(page.root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.LOTS.FIX_LINES');
    });

    it('explains the refusal of the stock (409) without asking to read the order again', async () => {
      const page = await open();
      await fill(page);
      await page.confirm();
      backend().expectOne(LOAD).flush(errorBody('CONFLICT', [{ field: 'lines.1.serials', issue: 'serialInStock' }]), { status: 409, statusText: 'x' });
      await page.view();
      expect(page.root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.LOTS.STOCK_REFUSED');
      expect(page.rereads()).toBe(0);
      expect(page.root.querySelector('.line .error span')?.textContent).toBe('DOCUMENTS.EDITOR.ISSUE.SERIAL_IN_STOCK');
    });

    it('leaves a 409 that names no line of the load to the usual explanation', async () => {
      const page = await open();
      await fill(page);
      await page.confirm();
      backend().expectOne(LOAD).flush(errorBody('CONFLICT', [{ field: 'status', issue: 'loaded' }]), { status: 409, statusText: 'x' });
      await page.view();
      expect(page.rereads()).toBe(1);
    });

    it('does not read the products of a user who cannot read them, nor of a group that does not track the stock', async () => {
      const blind = render({ tracked: true, permissions: ['documents:write'], document: order() });
      await blind.view();
      backend().expectNone((r) => r.url.includes('/products/'));
      expect(blind.root.querySelector('fc-line-stock')).toBeNull();
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const plain = render({ permissions: ['documents:write', 'products:read'], document: order() });
      await plain.view();
      backend().expectNone((r) => r.url.includes('/products/'));
    });

    it('says when the lots and the serial numbers could not be read', async () => {
      const page = render({ tracked: true, permissions: ['documents:write', 'products:read'], document: order() });
      await page.view();
      backend().match((r) => r.url.includes('/products/')).forEach((r) => r.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' }));
      await page.view();
      expect(page.root.textContent).toContain('DOCUMENTS.LOTS.TRACKING_FAILED');
    });
  });
});
