import { TestBed } from '@angular/core/testing';
import { backend, errorBody } from '../../../../testing/api';
import { fakeDocument } from '../../../../testing/documents';
import { fakePreview } from '../../../../testing/document-editor';
import {
  BASE,
  COMPANY,
  COMPANY_2,
  CONTACT,
  DOCS,
  EDITOR_PERMISSIONS,
  GROUP,
  NEW_DOC,
  PLACE,
  PLACE_2,
  renderEditor,
} from '../../../../testing/document-editor-page';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { DocumentEditorApi } from './editor-api';
import { LeaveConfirmation } from '../../../shared/util/leave-confirmation';

type Page = Awaited<ReturnType<typeof renderEditor>>;

/** The invoice that has everything a preview needs: company, store, customer and one free line. */
async function fillInvoice(page: Page): Promise<void> {
  await page.type('DOCUMENTS.FILTER.COMPANY', COMPANY);
  await page.type('DOCUMENTS.FILTER.PLACE', PLACE);
  page.combos()[0].choice.emit({ value: CONTACT, label: 'Mario Rossi' });
  await page.view();
  await page.type('DOCUMENTS.EDITOR.LINE.NAME', 'Caffe');
  await page.type('DOCUMENTS.LINE.TAX', 't22');
  await page.type('DOCUMENTS.EDITOR.LINE.PRICE', '2');
}

const INVOICE_BODY = {
  type: 'invoice',
  companyId: COMPANY,
  placeId: PLACE,
  date: '2026-12-04T12:00:00.000Z',
  contactId: CONTACT,
  lines: [{ name: 'Caffe', taxId: 't22', qt: 1, net: 2 }],
  documentType: 'TD01',
};

describe('DocumentEditor, a new document', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend().verify();
  });

  describe('the form', () => {
    it('says it is loading until the references are read', async () => {
      const { view, text, serve } = await renderEditor();
      await view();
      expect(text()).toContain('DOCUMENTS.LOADING');
      await serve();
      expect(text()).not.toContain('DOCUMENTS.LOADING');
    });

    it('opens an empty invoice with the sections of its type', async () => {
      const { root, serve, text, control } = await renderEditor();
      await serve();
      expect(root().querySelector('h1')?.textContent).toContain('DOCUMENTS.KIND.INVOICE.NEW');
      const legends = [...root().querySelectorAll('legend')].map((legend) => legend.textContent?.trim());
      expect(legends).toEqual(
        expect.arrayContaining(['DOCUMENTS.SECTION.MAIN', 'DOCUMENTS.KIND_COUNTERPART.CUSTOMER', 'DOCUMENTS.SECTION.LINES', 'DOCUMENTS.EDITOR.ADJUSTMENT.TITLE', 'DOCUMENTS.SECTION.PAYMENTS', 'DOCUMENTS.SECTION.TRANSPORT', 'DOCUMENTS.EDITOR.ORDER.TITLE']),
      );
      expect(control('DOCUMENTS.COLUMN.DATE')).toHaveProperty('value', '2026-12-04');
      expect(control('DOCUMENTS.FILTER.DOCUMENT_TYPE')).toHaveProperty('value', 'TD01');
      expect(text()).not.toContain('DOCUMENTS.EDITOR.WAREHOUSE.TITLE');
      expect(text()).toContain('DOCUMENTS.EDITOR.SUMMARY.EMPTY');
    });

    it('offers the sectionals and the IBANs of the company chosen', async () => {
      const page = await renderEditor();
      await page.serve();
      expect(page.controls('DOCUMENTS.FILTER.PREFIX_SUFFIX')).toHaveLength(0);
      await page.type('DOCUMENTS.FILTER.COMPANY', COMPANY);
      await page.serve();
      const sectional = page.control('DOCUMENTS.FILTER.PREFIX_SUFFIX') as HTMLSelectElement;
      expect([...sectional.options].map((option) => option.textContent?.trim())).toEqual(['DOCUMENTS.EDITOR.SECTIONAL_DEFAULT', 'A', 'B']);
      await page.click('DOCUMENTS.EDITOR.PAYMENT.ADD');
      const ibans = page.control('DOCUMENTS.EDITOR.PAYMENT.IBAN') as HTMLSelectElement;
      expect([...ibans.options].map((option) => option.textContent?.trim())).toEqual(['DOCUMENTS.EDITOR.PAYMENT.NO_IBAN', 'Banca Uno - IT60X0542811101000000123456', 'IT00', 'IT01']);
    });

    it('starts from the only store and company there are', async () => {
      const page = await renderEditor({ places: [{ id: PLACE, name: 'Bar', companyId: COMPANY }] });
      await page.serve();
      expect(page.text()).toContain('Bar');
      expect((page.control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).value).toBe(PLACE);
      expect((page.control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement).value).toBe(COMPANY);
    });

    it('starts from the only company when the only store does not name one', async () => {
      const page = await renderEditor({ places: [{ id: PLACE, name: 'Bar' }], companies: [{ id: COMPANY, name: 'Azienda Uno' }] });
      await page.serve();
      expect((page.control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement).value).toBe(COMPANY);
    });

    it('starts with nothing chosen when there are several', async () => {
      const page = await renderEditor();
      await page.serve();
      expect((page.control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).value).toBe('');
      expect((page.control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement).value).toBe('');
    });

    it('lists the stores of the company chosen, and chooses the company of the store', async () => {
      const page = await renderEditor();
      await page.serve();
      const places = () => [...(page.control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).options].map((option) => option.value);
      expect(places()).toEqual(['', PLACE, PLACE_2]);
      await page.type('DOCUMENTS.FILTER.COMPANY', COMPANY_2);
      await page.serve();
      expect(places()).toEqual(['', PLACE_2]);
      await page.type('DOCUMENTS.FILTER.PLACE', PLACE_2);
      expect((page.control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement).value).toBe(COMPANY_2);
      // Another company drops a store that is not its own, but keeps one that is.
      await page.type('DOCUMENTS.FILTER.COMPANY', COMPANY);
      expect((page.control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).value).toBe('');
      await page.type('DOCUMENTS.FILTER.PLACE', PLACE);
      await page.type('DOCUMENTS.FILTER.COMPANY', COMPANY);
      expect((page.control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).value).toBe(PLACE);
    });

    it('keeps the company when the store it chooses is unknown', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.type('DOCUMENTS.FILTER.COMPANY', COMPANY);
      page.internals()['onPlace']('unknown');
      await page.view();
      expect(page.internals()['model']().companyId).toBe(COMPANY);
    });

    it('chooses and clears the customer', async () => {
      const page = await renderEditor();
      await page.serve();
      page.combos()[0].choice.emit({ value: CONTACT, label: 'Mario Rossi' });
      await page.view();
      expect(page.internals()['model']().contactId).toBe(CONTACT);
      expect(page.internals()['contactLabel']()).toBe('Mario Rossi');
      page.combos()[0].choice.emit(null);
      await page.view();
      expect(page.internals()['model']().contactId).toBe('');
      expect(page.internals()['contactLabel']()).toBeNull();
    });

    it('searches the customers and the products of the group', async () => {
      const page = await renderEditor();
      await page.serve();
      expect(await page.combos()[0].search()('mar')).toEqual([{ value: CONTACT, label: 'Mario Rossi' }]);
      expect(page.lookup).toHaveBeenCalledWith(GROUP, 'customers', { q: 'mar', limit: 25 });
      const found = page.combos()[1].search()('caf');
      await page.view();
      const request = backend().expectOne((r) => r.url === `${BASE}/products`);
      expect(request.request.params.get('q')).toBe('caf');
      request.flush({
        data: [
          { id: 'p1', code: 'CAF', name: 'Caffe', type: null, generic: false },
          { id: 'p2', code: '', name: 'Te', type: null, generic: true },
          { id: 'p3', code: null, name: 'Latte', type: null, generic: false },
        ],
        page: { limit: 15, next: null },
      });
      expect(await found).toEqual([
        { value: 'p1', label: 'Caffe (CAF)' },
        { value: 'p2', label: 'Te' },
        { value: 'p3', label: 'Latte' },
      ]);
      page.combos()[1].choice.emit({ value: 'p2', label: 'Te' });
      await page.view();
      expect(page.internals()['model']().lines[0]).toMatchObject({ productId: 'p2', generic: true });
      expect(page.controls('DOCUMENTS.EDITOR.LINE.NAME')).toHaveLength(1);
      page.combos()[1].choice.emit({ value: 'p1', label: 'Caffe (CAF)' });
      await page.view();
      expect(page.internals()['model']().lines[0]).toMatchObject({ productId: 'p1', generic: false });
    });

    it('adds and removes lines and chooses the product of a line', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.click('DOCUMENTS.EDITOR.LINE.ADD');
      expect(page.controls('DOCUMENTS.LINE.QUANTITY')).toHaveLength(2);
      page.combos()[1].choice.emit({ value: 'p1', label: 'Caffe (CAF)' });
      await page.view();
      expect(page.internals()['model']().lines[0]).toMatchObject({ productId: 'p1', label: 'Caffe (CAF)' });
      expect(page.controls('DOCUMENTS.EDITOR.LINE.NAME')).toHaveLength(1);
      page.combos()[1].choice.emit(null);
      await page.view();
      expect(page.internals()['model']().lines[0]).toMatchObject({ productId: '', label: '' });
      await page.click('DOCUMENTS.EDITOR.LINE.REMOVE', 0);
      expect(page.controls('DOCUMENTS.LINE.QUANTITY')).toHaveLength(1);
    });

    it('adds and removes payments', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.click('DOCUMENTS.EDITOR.PAYMENT.ADD');
      await page.click('DOCUMENTS.EDITOR.PAYMENT.ADD');
      expect(page.controls('DOCUMENTS.EDITOR.PAYMENT.AMOUNT')).toHaveLength(2);
      await page.click('DOCUMENTS.EDITOR.PAYMENT.REMOVE', 0);
      expect(page.controls('DOCUMENTS.EDITOR.PAYMENT.AMOUNT')).toHaveLength(1);
    });

    it('shows the percentage only when there is a discount or a surcharge', async () => {
      const page = await renderEditor();
      await page.serve();
      expect(page.controls('DOCUMENTS.EDITOR.ADJUSTMENT.PERCENTAGE')).toHaveLength(0);
      await page.type('DOCUMENTS.EDITOR.ADJUSTMENT.KIND', 'discount');
      expect(page.controls('DOCUMENTS.EDITOR.ADJUSTMENT.PERCENTAGE')).toHaveLength(1);
    });

    it('lists the tax rates with their nature and description', async () => {
      const page = await renderEditor();
      await page.serve();
      const options = [...(page.control('DOCUMENTS.LINE.TAX') as HTMLSelectElement).options].map((option) => option.textContent?.trim());
      expect(options).toEqual(['DOCUMENTS.EDITOR.LINE.TAX_PLACEHOLDER', '22% - Ordinaria', '0% - N2.2', '4%']);
    });

    it('uses euro when the group has no currency', async () => {
      const page = await renderEditor();
      await page.serve({ currencies: [] });
      expect(page.internals()['currency']()).toBe('EUR');
    });

    it('uses the currency of the group', async () => {
      const page = await renderEditor();
      await page.serve({ currencies: [{ code: 'USD' }] });
      expect(page.internals()['currency']()).toBe('USD');
    });
  });

  describe('fields the user leaves', () => {
    it('shows what is wrong in a field once the user has been through it', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.type('DOCUMENTS.EDITOR.ADJUSTMENT.KIND', 'discount');
      await page.click('DOCUMENTS.EDITOR.PAYMENT.ADD');
      await page.blurAll();
      expect(page.errors()).toEqual(expect.arrayContaining(['FORM.ISSUE.REQUIRED']));
      const shown = page.errors().length;
      expect(shown).toBeGreaterThanOrEqual(4);
    });

    it('refuses a day that does not exist, however it came to be there', async () => {
      const page = await renderEditor();
      await page.serve();
      page.internals()['model'].update((model: object) => ({ ...model, date: '2026-02-30' }));
      await page.click('DOCUMENTS.EDITOR.PAYMENT.ADD');
      page.internals()['model'].update((model: { payments: object[] }) => ({ ...model, payments: [{ ...model.payments[0], dueDate: '2026-02-30' }] }));
      await page.blurAll();
      expect(page.errors()).toEqual(expect.arrayContaining(['FORM.ISSUE.FORMAT']));
      expect(page.errors().filter((error) => error === 'FORM.ISSUE.FORMAT')).toHaveLength(2);
    });
  });

  describe('what the user may do', () => {
    it('asks for the customer and the lines only to who may read the products, and the tax rates to who may read them', async () => {
      const page = await renderEditor({ permissions: ['documents:read', 'documents:write', 'groups:read'] });
      await page.serve();
      expect(page.text()).toContain('DOCUMENTS.EDITOR.CONTACT_NEEDS_PRODUCTS');
      expect(page.combos()).toHaveLength(0);
      expect(page.internals()['contactSearch']()).toBeNull();
      expect(page.internals()['productSearch']()).toBeNull();
      expect(page.controls('DOCUMENTS.LINE.TAX')).toHaveLength(1);
    });

    it('does not read the tax rates of who may neither read the products nor the group', async () => {
      const page = await renderEditor({ permissions: ['documents:read', 'documents:write'] });
      await page.serve();
      expect(page.internals()['taxOptions']()).toEqual([]);
    });

    it('chooses the company through the store when the user cannot read the companies', async () => {
      const page = await renderEditor({ permissions: ['documents:read', 'documents:write', 'products:read'] });
      await page.serve();
      expect(page.controls('DOCUMENTS.FILTER.COMPANY')).toHaveLength(0);
      expect(page.internals()['companyOptions']()).toBeNull();
      await page.type('DOCUMENTS.FILTER.PLACE', PLACE_2);
      expect(page.internals()['model']().companyId).toBe(COMPANY_2);
    });

    it('shows no way to save to who cannot write documents', async () => {
      const page = await renderEditor({ permissions: ['documents:read'] });
      await page.serve();
      expect(page.root().querySelector('fc-action-bar')).toBeNull();
      expect(page.root().querySelector('button[type="submit"]')).toBeNull();
    });
  });

  describe('validation', () => {
    it('refuses to issue an empty form and says what is missing, without asking the server', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.type('DOCUMENTS.COLUMN.DATE', '');
      await page.submit();
      expect(page.errors()).toEqual(
        expect.arrayContaining(['FORM.ISSUE.REQUIRED']),
      );
      expect(page.errors().length).toBeGreaterThanOrEqual(5);
      expect(backend().match((r) => r.method === 'POST')).toHaveLength(0);
    });

    it('checks the number, the quantity, the price, the discount and the amounts as the server does', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.type('DOCUMENTS.COLUMN.DATE', 'x');
      await page.type('DOCUMENTS.EDITOR.LINE.NAME', ' ');
      await page.type('DOCUMENTS.LINE.QUANTITY', '0');
      await page.type('DOCUMENTS.EDITOR.LINE.PRICE', 'abc');
      await page.type('DOCUMENTS.EDITOR.LINE.DISCOUNT', '120');
      await page.type('DOCUMENTS.EDITOR.ADJUSTMENT.KIND', 'surcharge');
      await page.type('DOCUMENTS.EDITOR.ADJUSTMENT.PERCENTAGE', '');
      await page.type('DOCUMENTS.TRANSPORT.PACKAGES', '0');
      await page.type('DOCUMENTS.TRANSPORT.GROSS_WEIGHT', '99999');
      await page.type('DOCUMENTS.EDITOR.TRANSPORT.NET_WEIGHT', '-1');
      await page.type('DOCUMENTS.EDITOR.ORDER.CUP', 'CUP');
      await page.click('DOCUMENTS.EDITOR.PAYMENT.ADD');
      await page.type('DOCUMENTS.EDITOR.PAYMENT.AMOUNT', 'x');
      await page.type('DOCUMENTS.EDITOR.PAYMENT.DUE_DATE', 'bad');
      await page.submit();
      const shown = page.errors();
      for (const issue of ['FORM.ISSUE.FORMAT', 'FORM.ISSUE.MINIMUM', 'FORM.ISSUE.MAXIMUM', 'FORM.ISSUE.REQUIRED']) {
        expect(shown, issue).toContain(issue);
      }
      expect(backend().match((r) => r.method === 'POST')).toHaveLength(0);
    });

    it('accepts a correct number of an edited document and optional figures', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.type('DOCUMENTS.EDITOR.ADJUSTMENT.KIND', 'discount');
      await page.type('DOCUMENTS.EDITOR.ADJUSTMENT.PERCENTAGE', '10');
      await page.type('DOCUMENTS.TRANSPORT.PACKAGES', '3');
      await page.type('DOCUMENTS.TRANSPORT.GROSS_WEIGHT', '10,5');
      await page.type('DOCUMENTS.EDITOR.TRANSPORT.NET_WEIGHT', '9');
      await page.type('DOCUMENTS.EDITOR.ORDER.REFERENCE', 'PO-1');
      await page.type('DOCUMENTS.EDITOR.ORDER.CUP', 'CUP');
      await page.click('DOCUMENTS.EDITOR.PAYMENT.ADD');
      await page.type('DOCUMENTS.EDITOR.PAYMENT.AMOUNT', '2,44');
      await page.type('DOCUMENTS.EDITOR.PAYMENT.DUE_DATE', '2026-12-31');
      await page.submit();
      expect(page.errors()).toEqual([]);
      const post = backend().expectOne((r) => r.method === 'POST' && r.url === DOCS);
      expect(post.request.body).toMatchObject({
        discountPercentage: 10,
        transport: { packages: 3, grossWeight: 10.5, netWeight: 9 },
        purchaseOrder: { reference: 'PO-1', cup: 'CUP' },
        payments: { conditions: 'TP02', details: [{ method: 'MP05', dueDate: '2026-12-31', amount: 2.44 }] },
      });
    });
  });

  describe('the preview', () => {
    it('asks nothing until the form has what the server needs', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.type('DOCUMENTS.EDITOR.LINE.NAME', 'Caffe');
      await page.wait(480);
      expect(page.noPreview()).toHaveLength(0);
      expect(page.internals()['calculating']()).toBe(false);
    });

    it('asks once after the pause in the typing, with the body of the form and nothing the server calculates', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.type('DOCUMENTS.EDITOR.LINE.PRICE', '3');
      expect(page.noPreview()).toHaveLength(0);
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SUMMARY.CALCULATING');
      const request = await page.previewAnswer(fakePreview());
      expect(request.request.body).toEqual({ ...INVOICE_BODY, lines: [{ name: 'Caffe', taxId: 't22', qt: 1, net: 3 }] });
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SUMMARY.NUMBER {"number":"FT 13"}');
      // The total starts the payment of the invoice, which is asked once more with it.
      const again = await page.previewAnswer(fakePreview());
      expect(again.request.body).toMatchObject({ payments: { conditions: 'TP02', details: [{ method: 'MP05', amount: 2.44 }] } });
      expect(page.text()).not.toContain('DOCUMENTS.EDITOR.SUMMARY.CALCULATING');
      expect(page.root().querySelector('.calculated')).not.toBeNull();
    });

    it('keeps the last preview on screen while the next one is calculated', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.previewAnswer(fakePreview());
      await page.type('DOCUMENTS.LINE.QUANTITY', '2');
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SUMMARY.NUMBER {"number":"FT 13"}');
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SUMMARY.CALCULATING');
      const request = await page.previewRequest();
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SUMMARY.NUMBER {"number":"FT 13"}');
      request.flush({ data: fakePreview({ number: { value: 14, prefixSuffix: '', displayNumber: 'FT 14', year: 2026 } }) });
      await page.view();
      expect(page.text()).toContain('"number":"FT 14"');
      expect(page.text()).not.toContain('DOCUMENTS.EDITOR.SUMMARY.CALCULATING');
    });

    it('drops the preview when the form is no longer complete', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.previewAnswer(fakePreview());
      await page.type('DOCUMENTS.EDITOR.LINE.NAME', '');
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SUMMARY.EMPTY');
      await page.wait(480);
      expect(page.noPreview()).toHaveLength(0);
    });

    it('shows what the server refused in the form, and keeps the last preview', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.previewAnswer(fakePreview());
      await page.type('DOCUMENTS.LINE.QUANTITY', '2');
      const request = await page.previewRequest();
      request.flush(errorBody('VALIDATION_ERROR', [{ field: 'lines.0.qt', issue: 'maxQtSell' }, { field: 'xml.header.code', issue: 'missing' }]), { status: 422, statusText: 'x' });
      await page.view();
      const alerts = [...page.root().querySelectorAll('aside [role="alert"]')].map((element) => element.textContent?.trim());
      expect(alerts).toEqual([
        'DOCUMENTS.EDITOR.PROBLEM.LINE {"position":1,"text":"FORM.ISSUE.INVALID"}',
        'DOCUMENTS.EDITOR.PROBLEM.XML {"text":"code (missing)"}',
      ]);
      expect(page.text()).toContain('"number":"FT 13"');
    });

    it('shows the message of the error when the server gives no details', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      const request = await page.previewRequest();
      request.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await page.view();
      expect(page.root().querySelector('aside [role="alert"]')?.textContent).toContain('ERRORS.API.');
    });
  });

  describe('issuing the document', () => {
    it('sends the body with a key of the submission, shows a toast and opens the document', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.buttonOf('DOCUMENTS.EDITOR.ISSUE_ACTION').click();
      await page.view();
      const post = backend().expectOne((r) => r.method === 'POST' && r.url === DOCS);
      expect(post.request.body).toEqual(INVOICE_BODY);
      expect(post.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
      expect(post.request.headers.has('If-Match')).toBe(false);
      post.flush({ data: fakeDocument({ id: NEW_DOC }) }, { status: 201, statusText: 'Created' });
      await page.view();
      await page.view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['DOCUMENTS.EDITOR.CREATED']);
      expect(page.router.url).toBe(`/groups/${GROUP}/documents/invoices/${NEW_DOC}`);
    });

    it('presents the same key to retry the same body, and another key for another body', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.submit();
      const first = backend().expectOne((r) => r.method === 'POST' && r.url === DOCS);
      first.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await page.view();
      expect(page.text()).toContain('DOCUMENTS.ACTION.UNCERTAIN');
      await page.submit();
      const retry = backend().expectOne((r) => r.method === 'POST' && r.url === DOCS);
      expect(retry.request.headers.get('Idempotency-Key')).toBe(first.request.headers.get('Idempotency-Key'));
      retry.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await page.view();
      await page.type('DOCUMENTS.EDITOR.LINE.PRICE', '5');
      await page.submit();
      const changed = backend().expectOne((r) => r.method === 'POST' && r.url === DOCS);
      expect(changed.request.headers.get('Idempotency-Key')).not.toBe(first.request.headers.get('Idempotency-Key'));
      changed.flush({ data: fakeDocument({ id: NEW_DOC }) });
      await page.view();
    });

    it('offers to read the document again after an uncertain outcome, which clears the message', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.submit();
      backend().expectOne((r) => r.method === 'POST' && r.url === DOCS).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      await page.view();
      await page.click('DOCUMENTS.EDITOR.RELOAD');
      expect(page.text()).not.toContain('DOCUMENTS.ACTION.UNCERTAIN');
      expect(page.text()).not.toContain('DOCUMENTS.EDITOR.RELOAD');
    });

    it('puts what the server refused on the field it names, and the rest in a list', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.submit();
      backend()
        .expectOne((r) => r.method === 'POST' && r.url === DOCS)
        .flush(
          errorBody('VALIDATION_ERROR', [
            { field: 'lines.0.net', issue: 'minimum' },
            { field: 'lines.0.net', issue: 'maximum' },
            { field: 'payments', issue: 'underTotal' },
            { field: 'lines.9.qt', issue: 'required' },
            { field: 'transport.unknown', issue: 'required' },
          ]),
          { status: 422, statusText: 'x' },
        );
      await page.view();
      expect(page.errors()).toEqual(['FORM.ISSUE.MINIMUM']);
      const problems = [...page.root().querySelectorAll('.problems li')].map((item) => item.textContent?.trim());
      expect(problems).toEqual([
        'DOCUMENTS.EDITOR.PROBLEM.FIELD {"field":"payments","text":"DOCUMENTS.EDITOR.ISSUE.UNDER_TOTAL"}',
        'DOCUMENTS.EDITOR.PROBLEM.LINE {"position":10,"text":"FORM.ISSUE.REQUIRED"}',
        'DOCUMENTS.EDITOR.PROBLEM.FIELD {"field":"transport.unknown","text":"FORM.ISSUE.REQUIRED"}',
      ]);
      expect(page.root().querySelector('fc-form-error')).toBeNull();
    });

    it('says so when none of the details has a field in the form', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.submit();
      backend()
        .expectOne((r) => r.method === 'POST' && r.url === DOCS)
        .flush(errorBody('VALIDATION_ERROR', [{ field: 'payments', issue: 'required' }]), { status: 422, statusText: 'x' });
      await page.view();
      expect(page.root().querySelector('fc-form-error')).not.toBeNull();
      expect(page.root().querySelectorAll('.problems li')).toHaveLength(1);
    });

    it('explains a conflict, a document that changed and a refusal without details', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      const failWith = async (code: string, status: number, details?: { field: string; issue: string }[]) => {
        await page.submit();
        backend()
          .expectOne((r) => r.method === 'POST' && r.url === DOCS)
          .flush(errorBody(code, details), { status, statusText: 'x' });
        await page.view();
      };
      await failWith('CONFLICT', 409, [{ field: 'status', issue: 'invoiced' }]);
      expect(page.text()).toContain('DOCUMENTS.CONFLICT.STATUS_INVOICED');
      await failWith('CONFLICT', 409, [{ field: 'deliveryIds', issue: 'invoiced' }]);
      expect(page.text()).toContain('DOCUMENTS.ACTION.CONFLICT');
      await failWith('CONFLICT', 409);
      expect(page.text()).toContain('DOCUMENTS.ACTION.CONFLICT');
      await failWith('RATE_LIMITED', 429);
      expect(page.text()).toContain('ERRORS.API.RATE_LIMITED');
      expect(page.text()).not.toContain('DOCUMENTS.EDITOR.RELOAD');
      await failWith('VALIDATION_ERROR', 422);
      expect(page.root().querySelector('fc-form-error')).not.toBeNull();
    });

    it('shows the generic message for a failure that is not the backend one', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      vi.spyOn(TestBed.inject(DocumentEditorApi), 'create').mockRejectedValueOnce(new Error('boom'));
      await page.submit();
      expect(page.text()).toContain('ERRORS.GENERIC.MESSAGE');
      expect(log).toHaveBeenCalled();
    });

    it('shows the spinner of the submit button while it waits', async () => {
      const page = await renderEditor();
      await page.serve();
      await fillInvoice(page);
      await page.submit();
      expect(page.internals()['submitting']()).toBe(true);
      backend().expectOne((r) => r.method === 'POST' && r.url === DOCS).flush({ data: fakeDocument({ id: NEW_DOC }) });
      await page.view();
      await page.view();
      expect(page.router.url).toBe(`/groups/${GROUP}/documents/invoices/${NEW_DOC}`);
    });
  });

  describe('leaving the page', () => {
    it('leaves at once while nothing was changed', async () => {
      const page = await renderEditor();
      await page.serve();
      expect(page.internals()['unsaved']()).toBe(false);
      expect(await page.router.navigateByUrl(`/groups/${GROUP}/documents/invoices`)).toBe(true);
    });

    it('asks before leaving a form that was changed, and stays when the user does not confirm', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.type('DOCUMENTS.EDITOR.LINE.NAME', 'Caffe');
      const leaving = page.router.navigateByUrl(`/groups/${GROUP}/documents/invoices`);
      await page.view();
      expect(page.root().querySelector('dialog[open]')).not.toBeNull();
      page.root().querySelector<HTMLButtonElement>('dialog [data-variant="secondary"], dialog button')!;
      const cancel = [...page.root().querySelectorAll<HTMLButtonElement>('dialog button')].find((button) => button.textContent?.trim() === 'COMMON.CANCEL')!;
      cancel.click();
      expect(await leaving).toBe(false);
      expect(page.router.url).toContain('/new');
      expect((page.internals()['leave'] as unknown as LeaveConfirmation).open()).toBe(false);
    });

    it('leaves when the user confirms', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.type('DOCUMENTS.EDITOR.LINE.NAME', 'Caffe');
      const leaving = page.router.navigateByUrl(`/groups/${GROUP}/documents/invoices`);
      await page.view();
      await page.click('DOCUMENTS.EDITOR.LEAVE.CONFIRM');
      expect(await leaving).toBe(true);
      expect(page.router.url).toBe(`/groups/${GROUP}/documents/invoices`);
    });

    it('does not ask the user who cannot write', async () => {
      const page = await renderEditor({ permissions: ['documents:read'] });
      await page.serve();
      await page.type('DOCUMENTS.EDITOR.LINE.NAME', 'Caffe');
      expect(await page.router.navigateByUrl(`/groups/${GROUP}/documents/invoices`)).toBe(true);
    });
  });

  describe('the other types', () => {
    it('opens an estimate with optional payments, no electronic document type and no customer required', async () => {
      const page = await renderEditor({ slug: 'estimates' });
      await page.serve();
      expect(page.controls('DOCUMENTS.FILTER.DOCUMENT_TYPE')).toHaveLength(0);
      expect(page.controls('DOCUMENTS.SPLIT_PAYMENT')).toHaveLength(0);
      expect(page.text()).not.toContain('DOCUMENTS.EDITOR.PAYMENT.REQUIRED_HINT');
      expect(page.text()).not.toContain('DOCUMENTS.SECTION.TRANSPORT');
      expect(page.internals()['helpId']()).toBe('documents-invoices-new');
    });

    it('opens a delivery note with the transport data and the warehouse of a group that has it', async () => {
      const page = await renderEditor({ slug: 'delivery-notes', warehouse: true });
      await page.serve();
      expect(page.text()).toContain('DOCUMENTS.SECTION.TRANSPORT');
      expect(page.text()).toContain('DOCUMENTS.EDITOR.WAREHOUSE.TITLE');
      await page.type('DOCUMENTS.FILTER.PLACE', PLACE);
      await page.serve();
      const rules = [...(page.control('DOCUMENTS.EDITOR.WAREHOUSE.RULE') as HTMLSelectElement).options].map((option) => option.textContent?.trim());
      expect(rules).toEqual(['DOCUMENTS.EDITOR.WAREHOUSE.DEFAULT', 'Scarico']);
      await page.type('DOCUMENTS.EDITOR.WAREHOUSE.STORAGE', 's1');
      await page.type('DOCUMENTS.EDITOR.WAREHOUSE.RULE', 'r1');
      expect(page.internals()['model']().storageId).toBe('s1');
      // A store of another company clears the warehouse chosen.
      await page.type('DOCUMENTS.FILTER.PLACE', PLACE_2);
      expect(page.internals()['model']().storageId).toBe('');
      expect(page.internals()['model']().warehouseRuleId).toBe('r1');
    });

    it('offers no warehouse choice when the group has none to offer', async () => {
      const page = await renderEditor({ slug: 'delivery-notes', warehouse: true });
      await page.serve({ place: { storages: { items: [] } }, rules: [] });
      await page.type('DOCUMENTS.FILTER.PLACE', PLACE);
      await page.serve({ place: { storages: { items: [] } }, rules: [] });
      expect(page.controls('DOCUMENTS.EDITOR.WAREHOUSE.STORAGE')).toHaveLength(0);
      expect(page.controls('DOCUMENTS.EDITOR.WAREHOUSE.RULE')).toHaveLength(0);
    });

    it('does not read the warehouses of a user who cannot read them', async () => {
      const page = await renderEditor({ slug: 'delivery-notes', warehouse: true, permissions: ['documents:read', 'documents:write', 'products:read', 'companies:read'] });
      await page.serve();
      await page.type('DOCUMENTS.FILTER.PLACE', PLACE);
      await page.serve();
      expect(page.internals()['storageOptions']()).toEqual([]);
      expect(page.internals()['ruleOptions']()).toEqual([]);
    });

    it('opens a customer order with its state', async () => {
      const page = await renderEditor({ slug: 'customer-orders' });
      await page.serve();
      const states = page.control('DOCUMENTS.EDITOR.ORDER_STATUS') as HTMLSelectElement;
      expect(states.options).toHaveLength(12);
      await page.type('DOCUMENTS.EDITOR.ORDER_STATUS', '5');
      expect(page.internals()['model']().orderStatus).toBe('5');
    });

    it('opens a supplier order for a supplier, with the unit of load', async () => {
      const page = await renderEditor({ slug: 'supplier-orders' });
      await page.serve();
      expect(page.text()).toContain('DOCUMENTS.KIND_COUNTERPART.SUPPLIER');
      await page.combos()[0].search()('ac');
      expect(page.lookup).toHaveBeenCalledWith(GROUP, 'suppliers', { q: 'ac', limit: 25 });
      await page.check('DOCUMENTS.EDITOR.LOAD_UNIT', true);
      expect(page.internals()['model']().useLoadMeasureUnit).toBe(true);
    });

    it('opens a free credit note with the choice of loading the goods back into the warehouse', async () => {
      const page = await renderEditor({ slug: 'credit-notes', warehouse: true });
      await page.serve();
      expect(page.internals()['helpId']()).toBe('documents-credit-notes-new');
      await page.check('DOCUMENTS.EDITOR.WAREHOUSE.LOAD_STOCK', false);
      expect(page.internals()['model']().loadStock).toBe(false);
      expect(page.text()).not.toContain('DOCUMENTS.EDITOR.CREDIT.MODE');
    });

    it('opens a pro forma invoice with the purchase order', async () => {
      const page = await renderEditor({ slug: 'proforma-invoices' });
      await page.serve();
      expect(page.text()).toContain('DOCUMENTS.EDITOR.ORDER.TITLE');
    });
  });
});
