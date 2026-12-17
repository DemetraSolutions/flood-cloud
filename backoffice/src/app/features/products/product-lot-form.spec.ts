import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { lotBody, lotDateIssue, lotIssues, LotForm, ProductLotForm } from './product-lot-form';
import { Lot, LotWrite } from './product-lots.types';

const GROUP = 'g1';
const PRODUCT = 'p1';
const URL = `${API}/v1/groups/${GROUP}/products/${PRODUCT}/lots`;
const LOT: Lot = {
  id: 'l1',
  code: 'A1',
  expiry: '2027-01-31',
  supplierId: 'sup1',
  barcode: 'LT123',
  createdAt: null,
  updatedAt: null,
};
const EMPTY: LotForm = { code: '', expiry: '', supplierId: '', barcode: '', generate: false };

describe('lotDateIssue', () => {
  it.each(['2027-02-30', '27-01-01', '', '2027-13-01', 'abcd-ef-gh'])('rejects %j', (text) => {
    expect(lotDateIssue(text)).toBe('format');
  });
  it('accepts a day of the calendar', () => {
    expect(lotDateIssue('2028-02-29')).toBeUndefined();
  });
});

describe('lotIssues', () => {
  it('has no problem with a lot that is fine', () => {
    expect(lotIssues({ ...EMPTY, code: 'A1', expiry: '2027-01-31', barcode: 'x' }, true)).toEqual({});
    expect(lotIssues({ ...EMPTY, code: 'A1' }, false)).toEqual({});
  });
  it('asks for a code that fits and has no control characters', () => {
    expect(lotIssues({ ...EMPTY, code: '  ' }, false).code).toBe('required');
    expect(lotIssues({ ...EMPTY, code: 'x'.repeat(51) }, false).code).toBe('maxLength');
    expect(lotIssues({ ...EMPTY, code: 'a\nb' }, false).code).toBe('pattern');
  });
  it('asks for the expiry only when the product needs it, and for a real day', () => {
    expect(lotIssues({ ...EMPTY, code: 'A' }, true).expiry).toBe('required');
    expect(lotIssues({ ...EMPTY, code: 'A', expiry: '2027-02-31' }, false).expiry).toBe('format');
  });
  it('limits the barcode', () => {
    expect(lotIssues({ ...EMPTY, code: 'A', barcode: 'x'.repeat(65) }, false).barcode).toBe('maxLength');
  });
});

describe('lotBody', () => {
  it('sends what the user filled in for a new lot', () => {
    expect(lotBody({ ...EMPTY, code: ' A1 ', expiry: '2027-01-31', supplierId: 's', barcode: ' B ' }, null)).toEqual({
      code: 'A1',
      expiry: '2027-01-31',
      supplierId: 's',
      barcode: 'B',
    });
    expect(lotBody({ ...EMPTY, code: 'A1' }, null)).toEqual({ code: 'A1' });
    expect(lotBody({ ...EMPTY, code: 'A1', generate: true }, null)).toEqual({ code: 'A1', generateBarcode: true });
  });
  it('sends only what differs for a lot that exists', () => {
    const same: LotForm = { code: 'A1', expiry: '2027-01-31', supplierId: 'sup1', barcode: 'LT123', generate: false };
    expect(lotBody(same, LOT)).toBeNull();
    expect(lotBody({ ...same, code: 'A2' }, LOT)).toEqual({ code: 'A2' });
    expect(lotBody({ ...same, expiry: '' }, LOT)).toEqual({ expiry: null });
    expect(lotBody({ ...same, supplierId: '' }, LOT)).toEqual({ supplierId: null });
    expect(lotBody({ ...same, barcode: '' }, LOT)).toEqual({ barcode: null });
    expect(lotBody({ ...same, generate: true }, LOT)).toEqual({ generateBarcode: true });
  });
  it('compares with a lot without optional data', () => {
    const bare: Lot = { ...LOT, expiry: null, supplierId: null, barcode: null };
    expect(lotBody({ ...EMPTY, code: 'A1' }, bare)).toBeNull();
  });
});

async function render(setup: { lot?: Lot | null; withExpiry?: boolean; etag?: string | null; supplierName?: string } = {}) {
  emulateNativeDialog();
  const lookup = vi.fn((_group: string, _kind: string, query: { q?: string; ids?: string[] }) =>
    Promise.resolve({
      data: query.ids ? [{ id: 'sup1', name: setup.supplierName ?? 'Rossi' }] : [{ id: 'sup2', name: 'Bianchi' }],
      page: { limit: 25, next: null },
    }),
  );
  TestBed.configureTestingModule({
    providers: [...provideApiTesting(), { provide: ReferenceApi, useValue: { lookup } }],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(ProductLotForm);
  const ref = fixture.componentRef;
  ref.setInput('groupId', GROUP);
  ref.setInput('productId', PRODUCT);
  ref.setInput('lot', setup.lot ?? null);
  ref.setInput('withExpiry', setup.withExpiry ?? false);
  ref.setInput('etag', setup.etag === undefined ? '"v1"' : setup.etag);
  const saved: LotWrite[] = [];
  const events = { stale: 0, closed: 0 };
  fixture.componentInstance.saved.subscribe((value) => saved.push(value));
  fixture.componentInstance.stale.subscribe(() => events.stale++);
  fixture.componentInstance.closed.subscribe(() => events.closed++);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    await fixture.whenStable();
  };
  await view();
  const field = (label: string) =>
    [...root.querySelectorAll('label')].find((l) => l.textContent?.includes(label))!.control as HTMLInputElement;
  const type = async (label: string, text: string) => {
    const input = field(label);
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await view();
  };
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const message = () => root.querySelector('fc-form-error')?.textContent?.trim() ?? null;
  return { fixture, root, view, field, type, submit, saved, events, message, lookup };
}

describe('ProductLotForm', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('creates a lot, with a key, and tells the page', async () => {
    const { root, type, submit, saved, view } = await render();
    expect(root.querySelector('dialog h2')?.textContent).toBe('PRODUCT_LOTS.FORM.TITLE_NEW');
    await type('PRODUCT_LOTS.FIELD.CODE', 'A1');
    await type('PRODUCT_LOTS.FIELD.EXPIRY', '2027-01-31');
    await submit();
    const request = backend().expectOne(URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('If-Match')).toBe('"v1"');
    expect(request.request.headers.get('Idempotency-Key')).toBeTruthy();
    expect(request.request.body).toEqual({ code: 'A1', expiry: '2027-01-31' });
    request.flush({ data: LOT }, { status: 201, statusText: 'Created', headers: { ETag: '"v2"' } });
    await view();
    expect(saved).toEqual([{ lot: LOT, etag: '"v2"' }]);
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('shows what is missing and sends nothing', async () => {
    const { root, submit, type } = await render({ withExpiry: true });
    await submit();
    const errors = [...root.querySelectorAll('.error, [id$="-error"]')].map((e) => e.textContent?.trim());
    expect(errors).toContain('FORM.ISSUE.REQUIRED');
    expect(errors).toContain('PRODUCT_LOTS.ERROR.EXPIRY_REQUIRED');
    await type('PRODUCT_LOTS.FIELD.CODE', 'A1');
    await type('PRODUCT_LOTS.FIELD.EXPIRY', '2027-01-31');
    expect(root.querySelector('fc-form-error')).toBeNull();
  });

  it('changes a lot with only what differs, and shows the name of its supplier', async () => {
    const { root, type, submit, saved, view, lookup, field } = await render({ lot: LOT, withExpiry: true });
    expect(root.querySelector('dialog h2')?.textContent).toBe('PRODUCT_LOTS.FORM.TITLE_EDIT');
    expect(lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { ids: ['sup1'], limit: 1 });
    expect(root.querySelector<HTMLInputElement>('fc-search-combobox input')!.value).toBe('Rossi');
    expect(field('PRODUCT_LOTS.FIELD.CODE').value).toBe('A1');
    await type('PRODUCT_LOTS.FIELD.CODE', 'A2');
    await submit();
    const request = backend().expectOne(`${URL}/l1`);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ code: 'A2' });
    request.flush({ data: { ...LOT, code: 'A2' } }, { headers: { ETag: '"v3"' } });
    await view();
    expect(saved[0].etag).toBe('"v3"');
  });

  it('sends nothing and closes when nothing changed', async () => {
    const { root, submit, saved } = await render({ lot: LOT });
    await submit();
    expect(saved).toEqual([]);
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('generates a barcode instead of a typed one, and says "new" when the lot has one', async () => {
    const { root, field, view, submit } = await render({ lot: { ...LOT, barcode: null } });
    expect(root.querySelector('fc-checkbox label')?.textContent).toContain('PRODUCT_LOTS.FIELD.GENERATE');
    const box = root.querySelector<HTMLInputElement>('fc-checkbox input')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await view();
    expect(field('PRODUCT_LOTS.FIELD.BARCODE').disabled).toBe(true);
    await submit();
    const request = backend().expectOne(`${URL}/l1`);
    expect(request.request.body).toEqual({ generateBarcode: true });
    request.flush({ data: LOT }, { headers: { ETag: '"v3"' } });
    await view();
  });

  it('offers a new barcode for a lot that has one', async () => {
    const { root } = await render({ lot: LOT });
    expect(root.querySelector('fc-checkbox label')?.textContent).toContain('PRODUCT_LOTS.FIELD.GENERATE_NEW');
  });

  it('chooses a supplier with the search and can clear it', async () => {
    const { root, view, submit, lookup } = await render();
    const combobox = root.querySelector<HTMLInputElement>('fc-search-combobox input')!;
    combobox.dispatchEvent(new Event('focus'));
    combobox.click();
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { q: '', limit: 25 }));
    await view();
    const option = [...root.querySelectorAll<HTMLElement>('[role=option]')].find((o) => o.textContent?.includes('Bianchi'));
    option!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    option!.click();
    await view();
    const code = [...root.querySelectorAll('label')].find((l) => l.textContent?.includes('PRODUCT_LOTS.FIELD.CODE'))!
      .control as HTMLInputElement;
    code.value = 'A9';
    code.dispatchEvent(new Event('input'));
    await view();
    await submit();
    const request = backend().expectOne(URL);
    expect(request.request.body).toEqual({ code: 'A9', supplierId: 'sup2' });
    request.flush({ data: LOT }, { status: 201, statusText: 'Created' });
    await view();
  });

  describe('refusals', () => {
    async function refuse(status: number, code: string, details?: { field: string; issue: string }[], lot: Lot | null = null) {
      const view = await render({ lot });
      await view.type('PRODUCT_LOTS.FIELD.CODE', 'ZZ');
      await view.submit();
      backend().expectOne(lot === null ? URL : `${URL}/l1`).flush(errorBody(code, details), { status, statusText: 'x' });
      await view.view();
      return view;
    }

    it('puts a taken code under the code and keeps the dialog open', async () => {
      const { root, message } = await refuse(409, 'CONFLICT', [{ field: 'code', issue: 'lotCodeTaken' }]);
      expect(message()).toBeNull();
      expect(root.textContent).toContain('PRODUCT_LOTS.ERROR.CODE_TAKEN');
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    });

    it('shows a refusal that names no field on the form', async () => {
      const { message } = await refuse(422, 'VALIDATION_ERROR', [{ field: 'lots', issue: 'lotLimitReached' }]);
      expect(message()).toBe('PRODUCT_LOTS.ERROR.LIMIT_REACHED');
    });

    it('clears the field message when the user types again', async () => {
      const { root, type } = await refuse(409, 'CONFLICT', [{ field: 'barcode', issue: 'barcodeTaken' }]);
      expect(root.textContent).toContain('PRODUCT_LOTS.ERROR.BARCODE_TAKEN');
      await type('PRODUCT_LOTS.FIELD.CODE', 'ZY');
      expect(root.textContent).not.toContain('PRODUCT_LOTS.ERROR.BARCODE_TAKEN');
    });

    it('offers to read the lots again on a 412', async () => {
      const { root, view, events, message } = await refuse(412, 'PRECONDITION_FAILED', undefined, LOT);
      expect(message()).toBe('PRODUCT_LOTS.ERROR.STALE');
      [...root.querySelectorAll<HTMLButtonElement>('fc-form-error ~ button')]
        .find((b) => b.textContent?.trim() === 'PRODUCT_LOTS.RELOAD')!
        .click();
      await view();
      expect(events.stale).toBe(1);
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    });

    it('ignores a second send while one is running', async () => {
      const { type, submit, view } = await render();
      await type('PRODUCT_LOTS.FIELD.CODE', 'A1');
      await submit();
      await submit();
      backend().expectOne(URL).flush({ data: LOT }, { status: 201, statusText: 'Created' });
      await view();
    });
  });

  it('keeps a barcode the user types and can be cancelled from the footer', async () => {
    const { root, type, view, events, submit } = await render();
    await type('PRODUCT_LOTS.FIELD.BARCODE', 'LT-77');
    await type('PRODUCT_LOTS.FIELD.CODE', 'A1');
    await submit();
    const request = backend().expectOne(URL);
    expect(request.request.body).toEqual({ code: 'A1', barcode: 'LT-77' });
    request.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await view();
    [...root.querySelectorAll<HTMLButtonElement>('dialog button')]
      .find((b) => b.textContent?.trim() === 'COMMON.CANCEL')!
      .click();
    await view();
    expect(events.closed).toBe(1);
  });

  it('clears the supplier when the search is emptied, and keeps the id of one with no name', async () => {
    const { fixture, root, view, submit, lookup } = await render({ lot: LOT });
    lookup.mockImplementation(() => Promise.resolve({ data: [], page: { limit: 25, next: null } }));
    (fixture.componentInstance as unknown as { chooseSupplier(o: null): void }).chooseSupplier(null);
    await view();
    await submit();
    const request = backend().expectOne(`${URL}/l1`);
    expect(request.request.body).toEqual({ supplierId: null });
    request.flush({ data: { ...LOT, supplierId: null } });
    await view();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
  });

  it('shows no supplier name when the lookup finds none', async () => {
    emulateNativeDialog();
    TestBed.configureTestingModule({
      providers: [
        ...provideApiTesting(),
        { provide: ReferenceApi, useValue: { lookup: () => Promise.resolve({ data: [], page: { limit: 1, next: null } }) } },
      ],
    });
    const fixture = TestBed.createComponent(ProductLotForm);
    fixture.componentRef.setInput('groupId', GROUP);
    fixture.componentRef.setInput('productId', PRODUCT);
    fixture.componentRef.setInput('lot', { ...LOT, supplierId: 'gone' });
    fixture.componentRef.setInput('withExpiry', false);
    fixture.componentRef.setInput('etag', '"v1"');
    await settle();
    fixture.detectChanges();
    await settle();
    expect((fixture.componentInstance as unknown as { supplierName(): string | null }).supplierName()).toBeNull();
  });

  it('reports a closed dialog', async () => {
    const { root, view, events } = await render();
    root.querySelector<HTMLButtonElement>('dialog header button')!.click();
    await view();
    expect(events.closed).toBe(1);
  });
});
