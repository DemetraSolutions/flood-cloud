import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeDocument, fakePassive } from '../../../testing/documents';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { DocumentDetail } from './documents.types';
import { PassiveEditDialog } from './passive-edit-dialog';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const DOC = '665f1c2e9b1d4a0012ab3401';
const PLACE = '665f1c2e9b1d4a0012ab34b3';
const UPDATE = `${API}/v1/groups/${GROUP}/documents/passive/${DOC}`;
const PLACE_URL = `${API}/v1/groups/${GROUP}/places/${PLACE}`;
const RULES_URL = `${API}/v1/groups/${GROUP}/warehouse-rules`;

interface Options {
  document?: DocumentDetail;
  warehouse?: boolean;
  permissions?: string[];
  etag?: string | null;
  names?: Record<string, string>;
  /** The group tracks the stock. */
  tracked?: boolean;
}

/** Enters serial numbers one by one in the serial list, as a scanner does (the number, then Enter). */
async function scan(page: { root: HTMLElement; view: () => Promise<void> }, serials: string[]): Promise<void> {
  for (const serial of serials) {
    const control = page.root.querySelector<HTMLInputElement>('fc-serial-list input')!;
    control.value = serial;
    control.dispatchEvent(new Event('input'));
    control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await page.view();
  }
}

function render(options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({
    role: 'SA',
    permissions: options.permissions ?? ['documents:write', 'products:read', 'places:read', 'groups:read'],
    groupFeatures: fakeFeatureFlags(false, { warehouse: options.warehouse ?? false, stockTracking: options.tracked === true }),
  });
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({
    data: [
      { id: 'p9', name: 'Latte' },
      { id: 'p8', name: 'Burro' },
    ],
    page: { limit: 25, next: null },
  });
  const fixture = TestBed.createComponent(PassiveEditDialog);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('groupId', GROUP);
  set('document', options.document ?? fakePassive({ placeId: PLACE }));
  set('etag', options.etag === undefined ? '"v1"' : options.etag);
  set('refreshing', false);
  set('currency', 'EUR');
  set('productNames', options.names ?? { p1: 'Farina 00' });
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
  const save = async () => {
    button('DOCUMENTS.PASSIVE.SAVE').click();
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
  const stockBox = () => root.querySelector<HTMLInputElement>('fc-checkbox input')!;
  const toggleStock = async () => {
    const box = stockBox();
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change'));
    await view();
  };
  /** Answers the reads of the place and of the rules when the dialog makes them. */
  const stockReads = async (storages: unknown, rules: { id: string; name: string; type: string | null }[] = []) => {
    await view();
    for (const read of backend().match((r) => r.url === PLACE_URL)) {
      read.flush({ data: { storages } });
    }
    for (const read of backend().match((r) => r.url === RULES_URL)) {
      read.flush({ data: rules });
    }
    await view();
  };
  return { fixture, root, done, rereads: () => rereads, settle, view, dialog, button, save, select, choose, stockBox, toggleStock, stockReads, lookup };
}

describe('PassiveEditDialog', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('matches', () => {
    it('starts from the matches stored, with the names of the products', async () => {
      const { root, dialog } = render();
      await settle();
      expect(dialog().hasAttribute('open')).toBe(true);
      expect(root.querySelector('h2')?.textContent).toBe('DOCUMENTS.PASSIVE.EDIT_TITLE {"number":"F-77"}');
      const lines = [...root.querySelectorAll('li.line')];
      expect(lines).toHaveLength(2);
      expect(lines[0].textContent).toContain('Farina');
      expect(lines[1].textContent).toContain('ZUC');
      expect(lines[0].querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('Farina 00');
      expect(lines[0].textContent).toContain('DOCUMENTS.PASSIVE.BY.SUPPLIERCODE');
      expect(root.querySelector('fc-select')).toBeNull();
    });

    it('shows a dash for the product of a match whose name is not known, and skips a free one', () => {
      const document = fakePassive(
        { placeId: PLACE },
        { matches: [{ line: 0, productId: 'p5', by: null }, { line: 1, productId: null, by: null }] },
      );
      const { root } = render({ document, names: {} });
      const lines = [...root.querySelectorAll('li.line')];
      expect(lines[0].querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('—');
      expect(lines[1].querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('');
    });

    it('sends every line with its product, the ones left out as free, with the version of the document', async () => {
      const { save, done, rereads, dialog, view } = render();
      await settle();
      await save();
      const request = backend().expectOne(UPDATE);
      expect(request.request.method).toBe('PUT');
      expect(request.request.headers.get('If-Match')).toBe('"v1"');
      expect(request.request.body).toEqual({
        matches: [
          { line: 0, productId: 'p1' },
          { line: 1, productId: null },
        ],
      });
      request.flush(null, { status: 204, statusText: 'No Content' });
      await view();
      expect(done).toHaveBeenCalledOnce();
      expect(rereads()).toBe(0);
      expect(dialog().hasAttribute('open')).toBe(false);
    });

    it('sends the choices of the user: another product for a line and a cleared one', async () => {
      const { root, view, save, lookup } = render({
        document: fakePassive({ placeId: PLACE }, { matches: [{ line: 0, productId: 'p1', by: 'barcode' }, { line: 1, productId: 'p3', by: null }] }),
      });
      await settle();
      const lines = () => [...root.querySelectorAll('li.line')];
      lines()[0].querySelector<HTMLInputElement>('input[role="combobox"]')!.click();
      await view();
      expect(lookup).toHaveBeenCalledWith(GROUP, 'products', { q: '', modifier: false, limit: 25 });
      lines()[0].querySelectorAll<HTMLElement>('li[role="option"]')[0].click();
      await view();
      lines()[1].querySelector<HTMLButtonElement>('button')!.click();
      await view();
      await save();
      const request = backend().expectOne(UPDATE);
      expect(request.request.body).toEqual({
        matches: [
          { line: 0, productId: 'p9' },
          { line: 1, productId: null },
        ],
      });
      request.flush(null, { status: 204, statusText: 'No Content' });
      await settle();
    });

    it('only shows the choices to who cannot read the products', () => {
      const { root } = render({ permissions: ['documents:write'] });
      expect(root.querySelector('fc-search-combobox')).toBeNull();
    });

    it('sends no version when the document has none', async () => {
      const { save } = render({ etag: null });
      await settle();
      await save();
      const request = backend().expectOne(UPDATE);
      expect(request.request.headers.has('If-Match')).toBe(false);
      request.flush(null, { status: 204, statusText: 'No Content' });
      await settle();
    });

    it('names the document by its number, or says it has none', () => {
      expect(render({ document: fakePassive({ displayNumber: null, number: 7 }) }).root.querySelector('h2')?.textContent).toContain('"number":"7"');
    });

    it('says the document has no number', () => {
      expect(render({ document: fakePassive({ displayNumber: null, number: null }) }).root.querySelector('h2')?.textContent).toContain('"number":"DOCUMENTS.NO_NUMBER"');
    });

    it('describes a line by its name, its code or nothing', () => {
      const base = fakePassive();
      const { root } = render({ document: fakePassive({ lines: [{ ...base.lines[0], name: null, code: null }] }) });
      expect(root.querySelector('.description')?.textContent).toBe('—');
    });

    it('starts without matches for a document that has none stored', () => {
      const { root } = render({ document: fakeDocument({ placeId: PLACE }) });
      expect([...root.querySelectorAll<HTMLInputElement>('li.line input[role="combobox"]')].map((input) => input.value)).toEqual(['']);
    });

    it('closes with the button of the heading', async () => {
      const { root, view, dialog } = render();
      await settle();
      root.querySelector<HTMLButtonElement>('header button')!.click();
      await view();
      expect(dialog().hasAttribute('open')).toBe(false);
    });

    it('closes without saving with the cancel button', async () => {
      const { button, view, dialog, done } = render();
      await settle();
      button('DOCUMENTS.PASSIVE.CANCEL').click();
      await view();
      expect(dialog().hasAttribute('open')).toBe(false);
      expect(done).not.toHaveBeenCalled();
    });
  });

  describe('stock', () => {
    it('is not offered when the group does not have the warehouse', () => {
      expect(render().root.querySelector('fc-checkbox')).toBeNull();
    });

    it('does not load the stock unless the user asks, and sends nothing about it', async () => {
      const { stockBox, save } = render({ warehouse: true });
      await settle();
      expect(stockBox().checked).toBe(false);
      await save();
      const request = backend().expectOne(UPDATE);
      expect(request.request.body).toEqual({ matches: [{ line: 0, productId: 'p1' }, { line: 1, productId: null }] });
      request.flush(null, { status: 204, statusText: 'No Content' });
      await settle();
    });

    it('asks for a storage when the stock is loaded, and does not save without one', async () => {
      const { toggleStock, stockReads, root, button, select, choose, save } = render({ warehouse: true });
      await settle();
      await toggleStock();
      await stockReads(
        { items: [{ id: 's1', name: 'Magazzino 1' }, { id: 's2', name: 'Magazzino 2' }, { id: 5, name: 'x' }, { id: 's3', name: 7 }, { id: '', name: 'vuoto' }, {}] },
        [
          { id: 'r1', name: 'Regola carico', type: 'load' },
          { id: 'r2', name: 'Regola scarico', type: 'unload' },
          { id: 'r3', name: 'Altra', type: null },
        ],
      );
      expect([...select('DOCUMENTS.PASSIVE.STORAGE').options].map((o) => o.text.trim())).toEqual(['DOCUMENTS.PASSIVE.CHOOSE_STORAGE', 'Magazzino 1', 'Magazzino 2']);
      expect([...select('DOCUMENTS.PASSIVE.RULE').options].map((o) => o.text.trim())).toEqual(['DOCUMENTS.PASSIVE.DEFAULT_RULE', 'Regola carico']);
      expect(button('DOCUMENTS.PASSIVE.SAVE').disabled).toBe(true);
      await save();
      backend().expectNone(UPDATE);
      await choose('DOCUMENTS.PASSIVE.STORAGE', 's2');
      await choose('DOCUMENTS.PASSIVE.RULE', 'r1');
      expect(root.querySelector('.note')).not.toBeNull();
      await save();
      const request = backend().expectOne(UPDATE);
      expect(request.request.body).toEqual({
        matches: [{ line: 0, productId: 'p1' }, { line: 1, productId: null }],
        loadStock: true,
        storageId: 's2',
        warehouseRuleId: 'r1',
      });
      request.flush(null, { status: 204, statusText: 'No Content' });
      await settle();
    });

    it('chooses the storage when there is only one, and sends no rule when none is chosen', async () => {
      const { toggleStock, stockReads, select, save, root } = render({ warehouse: true });
      await settle();
      await toggleStock();
      await stockReads({ items: [{ id: 's1', name: 'Magazzino 1' }] });
      expect(select('DOCUMENTS.PASSIVE.STORAGE').value).toBe('s1');
      expect(root.textContent).not.toContain('DOCUMENTS.PASSIVE.RULE');
      await save();
      const request = backend().expectOne(UPDATE);
      expect(request.request.body).toEqual({ matches: [{ line: 0, productId: 'p1' }, { line: 1, productId: null }], loadStock: true, storageId: 's1' });
      request.flush(null, { status: 204, statusText: 'No Content' });
      await settle();
    });

    it('offers no storage when the place has none', async () => {
      const { toggleStock, stockReads, select } = render({ warehouse: true });
      await settle();
      await toggleStock();
      await stockReads(null);
      expect(select('DOCUMENTS.PASSIVE.STORAGE').options).toHaveLength(1);
    });

    it('offers no storage when the record of the place lists no items', async () => {
      const { toggleStock, stockReads, select } = render({ warehouse: true });
      await settle();
      await toggleStock();
      await stockReads({});
      expect(select('DOCUMENTS.PASSIVE.STORAGE').options).toHaveLength(1);
    });

    it('reads nothing of the place for a document without one', async () => {
      const { toggleStock, view, select } = render({ warehouse: true, document: fakePassive({ placeId: null }) });
      await settle();
      await toggleStock();
      await view();
      backend().expectNone(PLACE_URL);
      backend().match((r) => r.url === RULES_URL).forEach((r) => r.flush({ data: [] }));
      expect(select('DOCUMENTS.PASSIVE.STORAGE').options).toHaveLength(1);
    });

    it('cannot be asked without the permission to read the places, and says why', async () => {
      const { stockBox, root, view } = render({ warehouse: true, permissions: ['documents:write', 'products:read'] });
      await view();
      expect(stockBox().disabled).toBe(true);
      expect(root.textContent).toContain('DOCUMENTS.PASSIVE.STOCK_NEEDS_PLACES');
    });

    it('reads no rules without the permission to read the group', async () => {
      const { toggleStock, view } = render({ warehouse: true, permissions: ['documents:write', 'places:read'] });
      await settle();
      await toggleStock();
      await view();
      backend().expectNone(RULES_URL);
      backend().match((r) => r.url === PLACE_URL).forEach((r) => r.flush({ data: { storages: { items: [] } } }));
    });

    it('takes the stock back when the invoice had loaded it and the user turns it off', async () => {
      const { stockBox, toggleStock, save } = render({ warehouse: true, document: fakePassive({ placeId: PLACE }, { stockLoaded: true }) });
      await settle();
      expect(stockBox().checked).toBe(true);
      backend().match((r) => r.url === PLACE_URL || r.url === RULES_URL).forEach((r) => r.flush({ data: [] }));
      await toggleStock();
      await save();
      const request = backend().expectOne(UPDATE);
      expect(request.request.body).toEqual({ matches: [{ line: 0, productId: 'p1' }, { line: 1, productId: null }], loadStock: false });
      request.flush(null, { status: 204, statusText: 'No Content' });
      await settle();
    });
  });

  describe('failures', () => {
    const fail = async (view: () => Promise<void>, code: string, status: number, details?: { field: string; issue: string }[]) => {
      backend().expectOne(UPDATE).flush(errorBody(code, details), { status, statusText: 'x' });
      await view();
    };

    it('shows the issue of each line the server refused, and lets the user fix it', async () => {
      const { save, view, root, rereads, dialog } = render();
      await settle();
      await save();
      await fail(view, 'VALIDATION_ERROR', 422, [{ field: 'matches.1.productId', issue: 'notAllowed' }]);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.PASSIVE.FIX_FIELDS');
      expect(root.querySelectorAll('li.line')[1].querySelector('[aria-live] span')?.textContent).toContain('FORM.ISSUE');
      expect(rereads()).toBe(0);
      expect(dialog().hasAttribute('open')).toBe(true);
    });

    it('shows the issue of the storage the server refused', async () => {
      const { toggleStock, stockReads, save, view, select } = render({ warehouse: true });
      await settle();
      await toggleStock();
      await stockReads({ items: [{ id: 's1', name: 'M1' }] }, [{ id: 'r1', name: 'R1', type: 'load' }]);
      await save();
      await fail(view, 'VALIDATION_ERROR', 422, [
        { field: 'storageId', issue: 'required' },
        { field: 'warehouseRuleId', issue: 'notAllowed' },
      ]);
      const errors = [...select('DOCUMENTS.PASSIVE.STORAGE').closest('.field')!.querySelectorAll('.error span')].map((e) => e.textContent);
      expect(errors).toHaveLength(1);
      expect(select('DOCUMENTS.PASSIVE.RULE').closest('.field')!.querySelector('.error span')).not.toBeNull();
    });

    it.each([
      [404, 'NOT_FOUND', 'ERRORS.API.NOT_FOUND'],
      [403, 'FORBIDDEN', 'DOCUMENTS.PASSIVE.FORBIDDEN'],
      [413, 'PAYLOAD_TOO_LARGE', 'DOCUMENTS.PASSIVE.FILE_TOO_LARGE'],
    ])('shows the message of a %i without reading the document again', async (status, code, message) => {
      const { save, view, root, rereads } = render();
      await settle();
      await save();
      await fail(view, code, status);
      expect(root.querySelector('fc-form-error')?.textContent).toContain(message);
      expect(rereads()).toBe(0);
    });

    it.each([
      [412, 'PRECONDITION_FAILED'],
      [409, 'CONFLICT'],
    ])('asks the page to read the document again after a %i and does not save until it did', async (status, code) => {
      const { fixture, save, view, root, rereads, button } = render();
      await settle();
      await save();
      await fail(view, code, status);
      expect(rereads()).toBe(1);
      expect(root.querySelector('p[role="status"]')?.textContent).toContain('DOCUMENTS.ACTION.REREADING');
      expect(button('DOCUMENTS.PASSIVE.SAVE').disabled).toBe(true);
      fixture.componentRef.setInput('refreshing', true);
      await view();
      expect(button('DOCUMENTS.PASSIVE.SAVE').disabled).toBe(true);
      fixture.componentRef.setInput('refreshing', false);
      await view();
      expect(button('DOCUMENTS.PASSIVE.SAVE').disabled).toBe(false);
      expect(root.querySelector('p[role="status"]')).toBeNull();
    });

    it('waits for a read that was already running when the write failed', async () => {
      const { fixture, save, view, rereads, button } = render();
      await settle();
      fixture.componentRef.setInput('refreshing', true);
      await view();
      await save();
      await fail(view, 'PRECONDITION_FAILED', 412);
      expect(rereads()).toBe(1);
      fixture.componentRef.setInput('refreshing', false);
      await view();
      expect(button('DOCUMENTS.PASSIVE.SAVE').disabled).toBe(false);
    });

    it('keeps waiting when the page never showed the read as running, and ignores the readings while not waiting', async () => {
      const { fixture, save, view, button } = render();
      await settle();
      fixture.componentRef.setInput('refreshing', true);
      await view();
      fixture.componentRef.setInput('refreshing', false);
      await view();
      expect(button('DOCUMENTS.PASSIVE.SAVE').disabled).toBe(false);
      await save();
      await fail(view, 'PRECONDITION_FAILED', 412);
      fixture.componentRef.setInput('refreshing', true);
      fixture.componentRef.setInput('refreshing', false);
      await view();
      expect(button('DOCUMENTS.PASSIVE.SAVE').disabled).toBe(true);
    });

    it('leaves the outcome unknown after a server error or no answer', async () => {
      const { save, view, root, rereads } = render();
      await settle();
      await save();
      await fail(view, 'INTERNAL_ERROR', 500);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.PASSIVE.UNCERTAIN');
      expect(rereads()).toBe(1);
    });

    it('does not save while it is blocked', async () => {
      const { fixture, save, view } = render();
      await settle();
      await save();
      await fail(view, 'PRECONDITION_FAILED', 412);
      await (fixture.componentInstance as unknown as { save(): Promise<void> }).save();
      backend().expectNone(UPDATE);
    });

    it('forgets the failure when it is opened again', async () => {
      const { fixture, save, view, root } = render();
      await settle();
      await save();
      await fail(view, 'NOT_FOUND', 404);
      fixture.componentRef.setInput('open', false);
      await view();
      fixture.componentRef.setInput('open', true);
      await view();
      expect(root.querySelector('fc-form-error')).toBeNull();
    });
  });

  describe('lots and serial numbers', () => {
    const PRODUCT = `${API}/v1/groups/${GROUP}/products/p1`;
    const tracked = async (tracking: string, document: DocumentDetail = fakePassive({ placeId: PLACE })) => {
      const page = render({ warehouse: true, tracked: true, document });
      await page.settle();
      await page.toggleStock();
      await page.stockReads({ items: [{ id: 's1', name: 'Magazzino 1' }] });
      backend().expectOne(PRODUCT).flush({ data: { tracking } });
      await page.view();
      if (tracking === 'lotExpiry') {
        backend().expectOne(`${PRODUCT}/lots`).flush({ data: [{ id: 'l1', code: 'A', expiry: '2027-01-31' }] });
        await page.view();
      }
      return page;
    };

    it('asks for the lot of a tracked line and sends it with the stock load', async () => {
      const page = await tracked('lotExpiry');
      expect(page.root.textContent).toContain('DOCUMENTS.LOTS.LOAD_MESSAGE');
      await page.save();
      backend().expectNone(UPDATE);
      expect(page.root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.LOTS.FIX_LINES');
      await page.choose('DOCUMENTS.LOTS.LOT', 'l1');
      await page.save();
      const request = backend().expectOne(UPDATE);
      expect((request.request.body as { lines: unknown }).lines).toEqual([{ index: 0, lots: [{ lotId: 'l1', quantity: 2 }] }]);
      request.flush({ data: fakePassive() });
      await page.view();
    });

    it('lets the user leave the lot to the warehouse in a credit note of the supplier, and shows the stock refusals on the line', async () => {
      const page = await tracked('serial', fakePassive({ placeId: PLACE, documentType: 'TD04' }));
      expect(page.root.textContent).toContain('DOCUMENTS.LOTS.UNLOAD_MESSAGE');
      await scan(page, ['S1', 'S2']);
      await page.save();
      backend().expectOne(UPDATE).flush(errorBody('CONFLICT', [{ field: 'lines.0.serials', issue: 'serialNotInStock' }]), { status: 409, statusText: 'x' });
      await page.view();
      expect(page.root.querySelector('.line .error span')?.textContent).toBe('DOCUMENTS.EDITOR.ISSUE.SERIAL_NOT_IN_STOCK');
      expect(page.rereads()).toBe(0);
    });

    it('names a line without a name or a code, and ignores a refusal of a position that was not sent', async () => {
      const base = fakePassive({ placeId: PLACE });
      const page = await tracked('serial', { ...base, lines: [{ ...base.lines[0], name: null, code: null }] });
      await scan(page, ['S1', 'S2']);
      await page.save();
      backend().expectOne(UPDATE).flush(errorBody('CONFLICT', [{ field: 'lines.7.serials', issue: 'serialInStock' }]), { status: 409, statusText: 'x' });
      await page.view();
      expect(page.root.querySelector('.line .error span')).toBeNull();
    });

    it('says when the lots and the serial numbers could not be read, and reads nothing without the permission', async () => {
      const page = render({ warehouse: true, tracked: true });
      await page.settle();
      await page.toggleStock();
      await page.stockReads({ items: [{ id: 's1', name: 'Magazzino 1' }] });
      backend().expectOne(PRODUCT).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await page.view();
      expect(page.root.textContent).toContain('DOCUMENTS.LOTS.TRACKING_FAILED');
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const blind = render({ warehouse: true, tracked: true, permissions: ['documents:write', 'places:read', 'groups:read'] });
      await blind.settle();
      await blind.toggleStock();
      await blind.stockReads({ items: [{ id: 's1', name: 'Magazzino 1' }] });
      backend().expectNone(PRODUCT);
    });
  });
});
