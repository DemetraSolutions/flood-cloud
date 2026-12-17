import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeDocument, fakePreview } from '../../../testing/documents';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { PassiveUploadDialog } from './passive-upload-dialog';
import { PASSIVE_MAX_BYTES, PassivePreview } from './passive.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const PLACE = '665f1c2e9b1d4a0012ab34b3';
const PLACE_2 = '665f1c2e9b1d4a0012ab34b4';
const BASE = `${API}/v1/groups/${GROUP}/documents/passive`;
const PREVIEW = `${BASE}/preview`;
const PLACE_URL = `${API}/v1/groups/${GROUP}/places/${PLACE}`;
const RULES_URL = `${API}/v1/groups/${GROUP}/warehouse-rules`;
const plain = (text: string) => text.replace(/ /g, ' ');

interface Options {
  permissions?: string[];
  places?: { id: string; name: string; companyId: string | null }[];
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
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([{ path: '**', children: [] }])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({
    role: 'SA',
    permissions: options.permissions ?? ['documents:write', 'products:read', 'places:read', 'groups:read'],
    groupFeatures: fakeFeatureFlags(false, { warehouse: true, stockTracking: options.tracked === true }),
  });
  vi.spyOn(TestBed.inject(ReferenceStore), 'page').mockImplementation(() =>
    Promise.resolve({
      data: options.places ?? [
        { id: PLACE, name: 'Bar Centrale', companyId: COMPANY },
        { id: PLACE_2, name: 'Pub Nord', companyId: COMPANY },
        { id: '665f1c2e9b1d4a0012ab34b5', name: 'Altra azienda', companyId: '665f1c2e9b1d4a0012ab34c9' },
      ],
      page: { limit: 100, next: null },
    }),
  );
  const lookup = vi.spyOn(TestBed.inject(ReferenceApi), 'lookup').mockResolvedValue({
    data: [{ id: 'p9', name: 'Latte' }],
    page: { limit: 25, next: null },
  });
  const fixture = TestBed.createComponent(PassiveUploadDialog);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('open', true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const registered = vi.fn();
  fixture.componentInstance.registered.subscribe(registered);
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const dialog = () => root.querySelector<HTMLDialogElement>('dialog')!;
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const fileInput = () => root.querySelector<HTMLInputElement>('#passive-file')!;
  const pick = async (file: File | null) => {
    Object.defineProperty(fileInput(), 'files', { configurable: true, value: { item: () => file, length: file === null ? 0 : 1 } });
    fileInput().dispatchEvent(new Event('change'));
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
  /** Picks a good file and answers the preview with `preview`. */
  const open = async (preview: PassivePreview = fakePreview(), file = new File(['<xml/>'], 'IT01.xml', { type: 'text/xml' })) => {
    await view();
    await pick(file);
    backend().expectOne((r) => r.url === PREVIEW).flush({ data: preview });
    await view();
  };
  const register = async () => {
    button('DOCUMENTS.PASSIVE.REGISTER').click();
    await view();
  };
  const create = () => backend().expectOne((r) => r.url === BASE);
  const text = () => plain(root.textContent ?? '');
  return { fixture, root, registered, view, dialog, button, fileInput, pick, select, choose, open, register, create, text, lookup };
}

describe('PassiveUploadDialog', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('choice of the file', () => {
    it('asks for a FatturaPA file, also signed, and shows nothing else', async () => {
      const { root, dialog, view, button } = render();
      await view();
      expect(dialog().hasAttribute('open')).toBe(true);
      expect(root.querySelector('h2')?.textContent).toBe('DOCUMENTS.PASSIVE.UPLOAD_TITLE');
      expect(root.textContent).toContain('DOCUMENTS.PASSIVE.PICK_HINT');
      expect(root.querySelector('#passive-file')?.getAttribute('accept')).toBe('.xml,.p7m,application/xml,text/xml');
      expect(button('DOCUMENTS.PASSIVE.REGISTER')).toBeUndefined();
      expect(button('DOCUMENTS.PASSIVE.ANOTHER_FILE')).toBeUndefined();
    });

    it('does nothing when no file is picked', async () => {
      const { pick } = render();
      await pick(null);
    });

    it.each([
      ['IT01.pdf', 5, 'DOCUMENTS.PASSIVE.FILE_EXTENSION'],
      ['IT01.xml', 0, 'DOCUMENTS.PASSIVE.FILE_EMPTY'],
      ['IT01.xml', PASSIVE_MAX_BYTES + 1, 'DOCUMENTS.PASSIVE.FILE_TOO_LARGE'],
    ])('refuses %s of %i bytes before sending it', async (name, size, message) => {
      const { pick, root, fileInput } = render();
      await settle();
      const file = new File(['x'], name);
      Object.defineProperty(file, 'size', { value: size });
      await pick(file);
      expect(root.querySelector('[role="alert"].problem')?.textContent).toBe(message);
      expect(fileInput().getAttribute('aria-invalid')).toBe('true');
      expect(fileInput().getAttribute('aria-describedby')).toBe('passive-file-problem');
    });

    it('forgets the problem when a good file is picked', async () => {
      const { pick, root, view } = render();
      await view();
      await pick(new File(['x'], 'IT01.pdf'));
      expect(root.querySelector('.problem')).not.toBeNull();
      await pick(new File(['<xml/>'], 'IT01.XML'));
      backend().expectOne((r) => r.url === PREVIEW).flush({ data: fakePreview() });
      await view();
      expect(root.querySelector('.problem')).toBeNull();
    });

    it('is read by the server as multipart, and the dialog waits for it', async () => {
      const { pick, root, view, fileInput, dialog } = render();
      await view();
      await pick(new File(['<xml/>'], 'IT01.xml'));
      const request = backend().expectOne((r) => r.url === PREVIEW);
      expect(request.request.method).toBe('POST');
      expect(((request.request.body as FormData).get('file') as File).name).toBe('IT01.xml');
      expect(fileInput().disabled).toBe(true);
      expect(root.querySelector('p[role="status"]')?.textContent).toBe('DOCUMENTS.PASSIVE.READING');
      root.querySelector<HTMLButtonElement>('header button')!.click();
      expect(dialog().hasAttribute('open')).toBe(true);
      request.flush({ data: fakePreview() });
      await view();
      expect(root.querySelector('#passive-file')).toBeNull();
    });

    it.each([
      [413, 'PAYLOAD_TOO_LARGE', [], 'DOCUMENTS.PASSIVE.FILE_TOO_LARGE'],
      [415, 'UNSUPPORTED_MEDIA_TYPE', [], 'DOCUMENTS.PASSIVE.FILE_FORMAT'],
      [422, 'VALIDATION_ERROR', [{ field: 'file', issue: 'multipleInvoices' }], 'DOCUMENTS.PASSIVE.REFUSAL.FILE_MULTIPLEINVOICES'],
      [422, 'VALIDATION_ERROR', [{ field: 'file', issue: 'weird' }], 'DOCUMENTS.PASSIVE.REFUSED {"detail":"file: weird"}'],
      [429, 'RATE_LIMITED', [], 'ERRORS.API.RATE_LIMITED'],
      [500, 'INTERNAL_ERROR', [], 'DOCUMENTS.PASSIVE.UNCERTAIN'],
    ])('shows why the file was refused (%i) and lets the user choose another', async (status, code, details, message) => {
      const { pick, root, view, fixture } = render();
      await view();
      await pick(new File(['<xml/>'], 'IT01.xml'));
      backend().expectOne((r) => r.url === PREVIEW).flush(errorBody(code, details), { status, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain(message);
      expect(root.querySelector('#passive-file')).not.toBeNull();
      expect((fixture.componentInstance as unknown as { fileFailure(): string | null }).fileFailure()).toBe(message);
    });
  });

  describe('preview', () => {
    it('shows what would be registered', async () => {
      const { open, text, root } = render();
      await open();
      expect(root.querySelector('h2')?.textContent).toBe('DOCUMENTS.PASSIVE.UPLOAD_TITLE');
      const summary = root.querySelector('section[aria-label="DOCUMENTS.PASSIVE.SUMMARY"]')!.textContent ?? '';
      for (const value of ['IT01.xml', 'F-77', 'TD01', 'Azienda Uno']) {
        expect(summary).toContain(value);
      }
      expect(plain(summary)).toContain('122,00 €');
      expect(plain(summary)).toContain('100,00 €');
      expect(summary).toContain('2026');
      expect(text()).not.toContain('DOCUMENTS.PASSIVE.SIGNATURE_NOT_VERIFIED');
      expect(text()).not.toContain('DOCUMENTS.ISSUES.TITLE');
      expect(text()).toContain('DOCUMENTS.PASSIVE.SUPPLIER_CREATE');
    });

    it('shows a dash for the missing company and supplier, the currency of the file and the unverified signature', async () => {
      const preview = fakePreview();
      const { open, text } = render();
      await open({
        ...preview,
        file: { ...preview.file, kind: 'p7m', signature: 'notVerified' },
        invoice: { ...preview.invoice, currency: 'USD' },
        company: { id: COMPANY, name: null },
        supplier: { ...preview.supplier, name: null, vatNumber: null },
      });
      expect(text()).toContain('DOCUMENTS.PASSIVE.SIGNATURE_NOT_VERIFIED');
      expect(text()).toContain('122,00 USD');
      expect(text()).not.toContain('DOCUMENTS.PASSIVE.VAT');
    });

    it('shows the supplier found: not flagged and ambiguous', async () => {
      const preview = fakePreview();
      const { open, text } = render();
      await open({ ...preview, supplier: { ...preview.supplier, match: { kind: 'existing', contactId: 'k1', displayName: null, isSupplier: false, ambiguous: true } } });
      expect(text()).toContain('DOCUMENTS.PASSIVE.SUPPLIER_EXISTING {"name":"—"}');
      expect(text()).toContain('DOCUMENTS.PASSIVE.SUPPLIER_NOT_FLAGGED');
      expect(text()).toContain('DOCUMENTS.PASSIVE.SUPPLIER_AMBIGUOUS');
      expect(text()).toContain('DOCUMENTS.PASSIVE.VAT');
    });

    it('shows a plain supplier found', async () => {
      const preview = fakePreview();
      const { open, text } = render();
      await open({ ...preview, supplier: { ...preview.supplier, match: { kind: 'existing', contactId: 'k1', displayName: 'Fornitore Spa', isSupplier: true, ambiguous: false } } });
      expect(text()).toContain('"name":"Fornitore Spa"');
      expect(text()).not.toContain('SUPPLIER_NOT_FLAGGED');
      expect(text()).not.toContain('SUPPLIER_AMBIGUOUS');
    });

    it('does not let the user register when the supplier must be created and he cannot', async () => {
      const preview = fakePreview();
      const { open, text, button, choose } = render();
      await open({ ...preview, supplier: { ...preview.supplier, match: { kind: 'create', canCreate: false } } });
      expect(text()).toContain('DOCUMENTS.PASSIVE.SUPPLIER_CANNOT_CREATE');
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      expect(button('DOCUMENTS.PASSIVE.REGISTER').disabled).toBe(true);
    });

    it('lists the anomalies of the file', async () => {
      const preview = fakePreview();
      const { open, root } = render();
      await open({
        ...preview,
        invoice: {
          ...preview.invoice,
          issues: [
            { field: 'a', code: 'c1', severity: 'warning' },
            { field: 'b', code: 'c2', severity: 'error', message: 'Grave' },
          ],
        },
      });
      const issues = root.querySelector('section[aria-label="DOCUMENTS.ISSUES.TITLE"]')!.textContent ?? '';
      expect(issues).toContain('DOCUMENTS.ISSUES.WARNING');
      expect(issues).toContain('c1');
      expect(issues).toContain('DOCUMENTS.ISSUES.ERROR');
      expect(issues).toContain('Grave');
    });

    it('warns of a duplicate, links to it and does not let the user register', async () => {
      const { open, root, button, choose, dialog, view } = render();
      await open(fakePreview({ duplicate: { id: 'd1' } }));
      expect(root.querySelector('p.warning[role="alert"]')?.textContent).toContain('DOCUMENTS.PASSIVE.DUPLICATE');
      const link = root.querySelector<HTMLAnchorElement>('p.warning a')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/documents/passive-invoices/d1`);
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      expect(button('DOCUMENTS.PASSIVE.REGISTER').disabled).toBe(true);
      link.click();
      await view();
      expect(dialog().hasAttribute('open')).toBe(false);
    });

    it('warns of a duplicate outside the perimeter of the user without a link', async () => {
      const { open, root } = render();
      await open(fakePreview({ duplicate: { id: null } }));
      expect(root.querySelector('p.warning')?.textContent).toContain('DOCUMENTS.PASSIVE.DUPLICATE');
      expect(root.querySelector('p.warning a')).toBeNull();
    });

    it('goes back to the choice of the file', async () => {
      const { open, button, view, root } = render();
      await open();
      button('DOCUMENTS.PASSIVE.ANOTHER_FILE').click();
      await view();
      expect(root.querySelector('#passive-file')).not.toBeNull();
      expect(root.querySelector('section[aria-label="DOCUMENTS.PASSIVE.SUMMARY"]')).toBeNull();
    });

    it('cancels from the first step', async () => {
      const { button, view, dialog } = render();
      await view();
      button('COMMON.CANCEL').click();
      await view();
      expect(dialog().hasAttribute('open')).toBe(false);
    });
  });

  describe('place', () => {
    it('offers the places of the company of the invoice, and asks the user to choose one', async () => {
      const { open, select, button } = render();
      await open();
      expect([...select('DOCUMENTS.PASSIVE.PLACE').options].map((o) => o.text.trim())).toEqual(['DOCUMENTS.PASSIVE.CHOOSE_PLACE', 'Bar Centrale', 'Pub Nord']);
      expect(button('DOCUMENTS.PASSIVE.REGISTER').disabled).toBe(true);
    });

    it('chooses the place when there is only one', async () => {
      const { open, select, button } = render({ places: [{ id: PLACE, name: 'Bar Centrale', companyId: COMPANY }] });
      await open();
      expect(select('DOCUMENTS.PASSIVE.PLACE').value).toBe(PLACE);
      expect(button('DOCUMENTS.PASSIVE.REGISTER').disabled).toBe(false);
    });

    it('does not choose a place when the only one is not of the company', async () => {
      const { open, select } = render({ places: [{ id: PLACE, name: 'Bar', companyId: null }] });
      await open();
      expect(select('DOCUMENTS.PASSIVE.PLACE').value).toBe('');
    });
  });

  describe('registration', () => {
    it('registers the invoice with the matches proposed, the place and an Idempotency-Key', async () => {
      const { open, choose, register, create, registered, dialog, view } = render();
      await open();
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE_2);
      await register();
      const request = create();
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
      const body = request.request.body as FormData;
      expect(JSON.parse(body.get('data') as string)).toEqual({ placeId: PLACE_2, matches: [{ line: 0, productId: 'p1' }] });
      expect((body.get('file') as File).name).toBe('IT01.xml');
      request.flush({ data: fakeDocument({ id: 'new-1' }) }, { status: 201, statusText: 'Created' });
      await view();
      expect(registered).toHaveBeenCalledWith('new-1');
      expect(dialog().hasAttribute('open')).toBe(false);
    });

    it('names the product of a proposal by its code or a dash when it has no name', async () => {
      const preview = fakePreview();
      const { open, root } = render();
      await open({
        ...preview,
        lines: [
          { ...preview.lines[0], proposal: { productId: 'p1', code: 'F00', name: null, by: 'barcode' } },
          { ...preview.lines[1], ambiguous: false, proposal: { productId: 'p2', code: null, name: null, by: 'supplierCode' } },
        ],
      });
      const products = [...root.querySelectorAll<HTMLInputElement>('li.line input[role="combobox"]')].map((input) => input.value);
      expect(products).toEqual(['F00', '—']);
    });

    it('sends the choices of the user for the lines, a cleared one as free', async () => {
      const { open, choose, register, create, view, root, lookup } = render();
      await open();
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      const lines = () => [...root.querySelectorAll('li.line')];
      lines()[1].querySelector<HTMLInputElement>('input[role="combobox"]')!.click();
      await view();
      expect(lookup).toHaveBeenCalledWith(GROUP, 'products', { q: '', modifier: false, limit: 25 });
      lines()[1].querySelector<HTMLElement>('li[role="option"]')!.click();
      await view();
      lines()[0].querySelector<HTMLButtonElement>('button')!.click();
      await view();
      await register();
      const request = create();
      expect(JSON.parse((request.request.body as FormData).get('data') as string).matches).toEqual([
        { line: 1, productId: 'p9' },
      ]);
      request.flush({ data: fakeDocument() }, { status: 201, statusText: 'Created' });
      await view();
    });

    it('does not offer the search without the permission to read the products', async () => {
      const { open, root } = render({ permissions: ['documents:write', 'places:read'] });
      await open();
      expect(root.querySelector('fc-search-combobox')).toBeNull();
    });

    it('does not register without a file, a preview or a place', async () => {
      const { fixture, open } = render();
      const instance = fixture.componentInstance as unknown as { register(): Promise<void> };
      await instance.register();
      await open();
      await instance.register();
      backend().expectNone((r) => r.url === BASE);
    });
  });

  describe('Idempotency-Key', () => {
    it('is the same on every retry of the same submission and new for another one', async () => {
      const { open, choose, register, create, view } = render();
      await open();
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      await register();
      const first = create();
      const key = first.request.headers.get('Idempotency-Key');
      first.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      await register();
      const retry = create();
      expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
      retry.flush(errorBody('INTERNAL_ERROR'), { status: 503, statusText: 'x' });
      await view();
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE_2);
      await register();
      const changed = create();
      expect(changed.request.headers.get('Idempotency-Key')).not.toBe(key);
      changed.flush({ data: fakeDocument() }, { status: 201, statusText: 'Created' });
      await view();
    });

    it('is new after the user picked another file', async () => {
      const { open, choose, register, create, view, button, pick } = render();
      await open();
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      await register();
      const first = create();
      const key = first.request.headers.get('Idempotency-Key');
      first.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await view();
      button('DOCUMENTS.PASSIVE.ANOTHER_FILE').click();
      await view();
      await pick(new File(['<xml/>'], 'IT01.xml'));
      backend().expectOne((r) => r.url === PREVIEW).flush({ data: fakePreview() });
      await view();
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      await register();
      const second = create();
      expect(second.request.headers.get('Idempotency-Key')).not.toBe(key);
      second.flush({ data: fakeDocument() }, { status: 201, statusText: 'Created' });
      await view();
    });
  });

  describe('registration failures', () => {
    const failWith = async (status: number, code: string, details?: { field: string; issue: string }[]) => {
      const ui = render();
      await ui.open();
      await ui.choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      await ui.register();
      ui.create().flush(errorBody(code, details), { status, statusText: 'x' });
      await ui.view();
      return ui;
    };

    it.each([
      [403, 'FORBIDDEN', undefined, 'DOCUMENTS.PASSIVE.FORBIDDEN'],
      [409, 'CONFLICT', undefined, 'DOCUMENTS.PASSIVE.DUPLICATE'],
      [413, 'PAYLOAD_TOO_LARGE', undefined, 'DOCUMENTS.PASSIVE.FILE_TOO_LARGE'],
      [415, 'UNSUPPORTED_MEDIA_TYPE', undefined, 'DOCUMENTS.PASSIVE.FILE_FORMAT'],
      [429, 'RATE_LIMITED', undefined, 'ERRORS.API.RATE_LIMITED'],
      [500, 'INTERNAL_ERROR', undefined, 'DOCUMENTS.PASSIVE.UNCERTAIN'],
      [422, 'VALIDATION_ERROR', [{ field: 'file', issue: 'duplicate' }], 'DOCUMENTS.PASSIVE.REFUSAL.FILE_DUPLICATE'],
    ] as const)('shows %i and keeps the preview', async (status, code, details, message) => {
      const { root, button } = await failWith(status, code, details as { field: string; issue: string }[] | undefined);
      expect(root.querySelector('fc-form-error')?.textContent).toContain(message);
      expect(button('DOCUMENTS.PASSIVE.REGISTER').disabled).toBe(false);
    });

    it('shows the issue of the place and of each line the server refused', async () => {
      const { root, select } = await failWith(422, 'VALIDATION_ERROR', [
        { field: 'data.placeId', issue: 'enum' },
        { field: 'data.matches.1.productId', issue: 'notAllowed' },
      ]);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.PASSIVE.FIX_FIELDS');
      expect(select('DOCUMENTS.PASSIVE.PLACE').closest('.field')?.querySelector('.error span')).not.toBeNull();
      expect(root.querySelectorAll('li.line')[1].querySelector('.error span')).not.toBeNull();
    });
  });

  describe('stock', () => {
    const withWarehouse = (overrides: Partial<PassivePreview> = {}) => fakePreview({ warehouse: { enabled: true }, ...overrides });
    const stockReads = async (view: () => Promise<void>, storages: unknown, rules: { id: string; name: string; type: string | null }[] = []) => {
      await view();
      backend().match((r) => r.url === PLACE_URL).forEach((r) => r.flush({ data: { storages } }));
      backend().match((r) => r.url === RULES_URL).forEach((r) => r.flush({ data: rules }));
      await view();
    };
    const toggle = async (root: HTMLElement, view: () => Promise<void>) => {
      const box = root.querySelector<HTMLInputElement>('fc-checkbox input')!;
      box.checked = !box.checked;
      box.dispatchEvent(new Event('change'));
      await view();
    };

    describe('lots and serial numbers', () => {
      const PRODUCT = `${API}/v1/groups/${GROUP}/products/p1`;
      const tracked = async (tracking = 'lot', unload = false, options: Options = { tracked: true }) => {
        const page = render(options);
        const preview = withWarehouse();
        await page.open(unload ? { ...preview, invoice: { ...preview.invoice, documentType: 'TD04' } } : preview);
        await page.choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
        await toggle(page.root, page.view);
        await stockReads(page.view, { items: [{ id: 's1', name: 'Magazzino 1' }] });
        backend().expectOne(PRODUCT).flush({ data: { tracking } });
        await page.view();
        if (tracking === 'lot') {
          backend().expectOne(`${PRODUCT}/lots`).flush({ data: [{ id: 'l1', code: 'A', expiry: null }] });
          await page.view();
        }
        return page;
      };

      it('asks for the lot of a tracked line and sends it with the registration', async () => {
        const page = await tracked();
        expect(page.root.querySelector('fc-line-stock')).not.toBeNull();
        expect(page.text()).toContain('DOCUMENTS.LOTS.LOAD_MESSAGE');
        await page.register();
        backend().expectNone((r) => r.url === BASE);
        expect(page.root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.LOTS.FIX_LINES');
        expect(page.root.querySelector('.line .error span')?.textContent).toBe('DOCUMENTS.EDITOR.ISSUE.LOT_REQUIRED');
        await page.choose('DOCUMENTS.LOTS.LOT', 'l1');
        await page.register();
        const request = page.create();
        expect(JSON.parse((request.request.body as FormData).get('data') as string)).toMatchObject({ loadStock: true, lines: [{ index: 0, lots: [{ lotId: 'l1', quantity: 2 }] }] });
        request.flush({ data: fakeDocument() }, { status: 201, statusText: 'Created' });
        await page.view();
      });

      it('lets a credit note of the supplier leave the lot to the warehouse', async () => {
        const page = await tracked('lot', true);
        expect(page.text()).toContain('DOCUMENTS.LOTS.UNLOAD_MESSAGE');
        await page.register();
        const request = page.create();
        expect(JSON.parse((request.request.body as FormData).get('data') as string)).not.toHaveProperty('lines');
        request.flush({ data: fakeDocument() }, { status: 201, statusText: 'Created' });
        await page.view();
      });

      it('puts the refusal of the stock on the line it names', async () => {
        const page = await tracked('serial');
        await scan(page, ['S1', 'S2']);
        await page.register();
        page.create().flush(errorBody('CONFLICT', [{ field: 'data.lines.0.serials', issue: 'serialInStock' }]), { status: 409, statusText: 'x' });
        await page.view();
        expect(page.root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.LOTS.STOCK_REFUSED');
        expect(page.root.querySelector('.line .error span')?.textContent).toBe('DOCUMENTS.EDITOR.ISSUE.SERIAL_IN_STOCK');
      });

      it('has no line to ask about before a file is read, and ignores a refusal of a position that was not sent', async () => {
        const page = render({ tracked: true });
        expect((page.fixture.componentInstance as unknown as Record<string, () => unknown>)['stockLines']()).toEqual([]);
        TestBed.resetTestingModule();
        const tracked_ = await tracked('serial');
        await scan(tracked_, ['S1', 'S2']);
        await tracked_.register();
        tracked_.create().flush(errorBody('CONFLICT', [{ field: 'data.lines.9.serials', issue: 'serialInStock' }]), { status: 409, statusText: 'x' });
        await tracked_.view();
        expect(tracked_.root.querySelector('.line .error span')).toBeNull();
      });

      it('does not read the products of a user who cannot read them', async () => {
        const page = render({ tracked: true, permissions: ['documents:write', 'places:read', 'groups:read'] });
        await page.open(withWarehouse());
        await page.choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
        await toggle(page.root, page.view);
        await stockReads(page.view, { items: [{ id: 's1', name: 'Magazzino 1' }] });
        backend().expectNone(PRODUCT);
        expect(page.root.querySelector('fc-line-stock')).toBeNull();
      });

      it('says when the lots and the serial numbers could not be read', async () => {
        const page = render({ tracked: true });
        await page.open(withWarehouse());
        await page.choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
        await toggle(page.root, page.view);
        await stockReads(page.view, { items: [{ id: 's1', name: 'Magazzino 1' }] });
        backend().expectOne(PRODUCT).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
        await page.view();
        expect(page.root.textContent).toContain('DOCUMENTS.LOTS.TRACKING_FAILED');
      });
    });

    it('is not offered when the group does not have the warehouse', async () => {
      const { open, root } = render();
      await open();
      expect(root.querySelector('fc-checkbox')).toBeNull();
    });

    it('loads or unloads the goods by the type of the invoice', async () => {
      const first = render();
      await first.open(withWarehouse());
      expect(first.root.querySelector('fc-checkbox label')?.textContent?.trim()).toBe('DOCUMENTS.PASSIVE.LOAD_STOCK');
    });

    it('unloads the goods of a credit note', async () => {
      const preview = withWarehouse();
      const { open, root } = render();
      await open({ ...preview, invoice: { ...preview.invoice, documentType: 'TD04' } });
      expect(root.querySelector('fc-checkbox label')?.textContent?.trim()).toBe('DOCUMENTS.PASSIVE.UNLOAD_STOCK');
    });

    it('registers without touching the stock unless the user asks', async () => {
      const { open, choose, register, create, view } = render();
      await open(withWarehouse());
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      await register();
      const request = create();
      expect(JSON.parse((request.request.body as FormData).get('data') as string)).toEqual({ placeId: PLACE, matches: [{ line: 0, productId: 'p1' }] });
      request.flush({ data: fakeDocument() }, { status: 201, statusText: 'Created' });
      await view();
    });

    it('needs a storage, offers the load rules and sends them', async () => {
      const { open, choose, root, view, select, button, register, create } = render();
      await open(withWarehouse());
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      await toggle(root, view);
      await stockReads(
        view,
        { items: [{ id: 's1', name: 'Magazzino 1' }, { id: 's2', name: 'Magazzino 2' }] },
        [
          { id: 'r1', name: 'Regola carico', type: 'load' },
          { id: 'r2', name: 'Regola scarico', type: 'unload' },
        ],
      );
      expect(button('DOCUMENTS.PASSIVE.REGISTER').disabled).toBe(true);
      expect([...select('DOCUMENTS.PASSIVE.RULE').options].map((o) => o.text.trim())).toEqual(['DOCUMENTS.PASSIVE.DEFAULT_RULE', 'Regola carico']);
      await choose('DOCUMENTS.PASSIVE.STORAGE', 's2');
      await choose('DOCUMENTS.PASSIVE.RULE', 'r1');
      await register();
      const request = create();
      expect(JSON.parse((request.request.body as FormData).get('data') as string)).toEqual({
        placeId: PLACE,
        matches: [{ line: 0, productId: 'p1' }],
        loadStock: true,
        storageId: 's2',
        warehouseRuleId: 'r1',
      });
      request.flush({ data: fakeDocument() }, { status: 201, statusText: 'Created' });
      await view();
    });

    it('chooses the only storage and sends no rule', async () => {
      const { open, choose, root, view, select, register, create } = render();
      await open(withWarehouse());
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      await toggle(root, view);
      await stockReads(view, { items: [{ id: 's1', name: 'Magazzino 1' }, { id: 7, name: 'x' }, { id: 's3', name: 3 }, { id: '', name: 'vuoto' }] });
      expect(select('DOCUMENTS.PASSIVE.STORAGE').value).toBe('s1');
      expect(root.textContent).not.toContain('DOCUMENTS.PASSIVE.RULE');
      await register();
      const request = create();
      expect(JSON.parse((request.request.body as FormData).get('data') as string)).toMatchObject({ loadStock: true, storageId: 's1' });
      request.flush({ data: fakeDocument() }, { status: 201, statusText: 'Created' });
      await view();
    });

    it('shows the issue of the storage and of the rule the server refused', async () => {
      const { open, choose, root, view, select, register, create } = render();
      await open(withWarehouse());
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      await toggle(root, view);
      await stockReads(view, { items: [{ id: 's1', name: 'Magazzino 1' }] }, [{ id: 'r1', name: 'Regola', type: 'load' }]);
      await register();
      create().flush(
        errorBody('VALIDATION_ERROR', [
          { field: 'data.storageId', issue: 'required' },
          { field: 'data.warehouseRuleId', issue: 'notAllowed' },
        ]),
        { status: 422, statusText: 'x' },
      );
      await view();
      expect(select('DOCUMENTS.PASSIVE.STORAGE').closest('.field')?.querySelector('.error span')).not.toBeNull();
      expect(select('DOCUMENTS.PASSIVE.RULE').closest('.field')?.querySelector('.error span')).not.toBeNull();
    });

    it('offers no storage when the place has none, and reads nothing of it before the user chose it', async () => {
      const { open, root, view, select } = render();
      await open(withWarehouse());
      await toggle(root, view);
      backend().expectNone((r) => r.url.startsWith(`${API}/v1/groups/${GROUP}/places/`));
      backend().match((r) => r.url === RULES_URL).forEach((r) => r.flush({ data: [] }));
      expect(select('DOCUMENTS.PASSIVE.STORAGE').options).toHaveLength(1);
    });

    it('cannot be asked without the permission to read the places, and says why', async () => {
      const { open, root } = render({ permissions: ['documents:write', 'products:read'] });
      await open(withWarehouse());
      expect(root.querySelector<HTMLInputElement>('fc-checkbox input')!.disabled).toBe(true);
      expect(root.textContent).toContain('DOCUMENTS.PASSIVE.STOCK_NEEDS_PLACES');
    });

    it('reads no rules without the permission to read the group', async () => {
      const { open, choose, root, view } = render({ permissions: ['documents:write', 'places:read'] });
      await open(withWarehouse());
      await choose('DOCUMENTS.PASSIVE.PLACE', PLACE);
      await toggle(root, view);
      backend().expectNone(RULES_URL);
      backend().match((r) => r.url === PLACE_URL).forEach((r) => r.flush({ data: { storages: null } }));
      await view();
    });
  });

  it('closes with the button of the heading when nothing is running', async () => {
    const { root, view, dialog } = render();
    await view();
    root.querySelector<HTMLButtonElement>('header button')!.click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
  });

  describe('state the template does not reach without a preview', () => {
    it('has the defaults of an empty dialog', async () => {
      const { fixture, view } = render();
      await view();
      const state = fixture.componentInstance as unknown as Record<string, () => unknown>;
      expect(state['currency']()).toBe('EUR');
      expect(state['lines']()).toEqual([]);
      expect(state['issues']()).toEqual([]);
      expect(state['choices']()).toEqual({});
      expect(state['fileFailure']()).toBeNull();
    });

    it('has no failure to show once the file is read', async () => {
      const { fixture, open } = render();
      await open();
      expect((fixture.componentInstance as unknown as Record<string, () => unknown>)['fileFailure']()).toBeNull();
    });
  });

  describe('opening again', () => {
    it('starts over with the choice of the file', async () => {
      const { open, fixture, view, root } = render();
      await open();
      fixture.componentRef.setInput('open', false);
      await view();
      fixture.componentRef.setInput('open', true);
      await view();
      expect(root.querySelector('#passive-file')).not.toBeNull();
    });
  });
});
