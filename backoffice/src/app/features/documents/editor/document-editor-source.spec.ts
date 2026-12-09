import { TestBed } from '@angular/core/testing';
import { backend, errorBody } from '../../../../testing/api';
import { fakeDocument } from '../../../../testing/documents';
import { fakePreview } from '../../../../testing/document-editor';
import { BASE, COMPANY, COMPANY_2, CONTACT, DOC, DOC_2, DOCS, GROUP, NEW_DOC, PLACE, PLACE_2, renderEditor } from '../../../../testing/document-editor-page';
import { SaleRow } from '../../sales/sale.types';
import { DocumentDetail } from '../documents.types';
import { ToastService } from '../../../shared/ui/toast/toast.service';

const EDITABLE = { resend: false, edit: true, manual: false };
const flags = (invoiced: boolean | null) => ({ ...fakeDocument().flags, invoiced });
const line = (overrides = {}) => ({ ...fakeDocument().lines[0], ...overrides });
const sourceOf = (overrides: Partial<DocumentDetail> = {}) => fakeDocument({ actions: EDITABLE, lines: [line({ productId: 'p1', name: 'Caffe', quantity: 2, netPrice: 50 })], ...overrides });
const put = () => backend().expectOne((r) => r.method === 'PUT' && r.url === `${DOCS}/${DOC}`);
const post = () => backend().expectOne((r) => r.method === 'POST' && r.url === DOCS);
const ids = (count: number) => Array.from({ length: count }, (_, index) => (index + 1).toString(16).padStart(24, '0'));

describe('DocumentEditor, from a document', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend().verify();
  });

  describe('changing a document', () => {
    const open = async (source: DocumentDetail = sourceOf(), options: Parameters<typeof renderEditor>[0] = {}, etag?: string | null) => {
      const page = await renderEditor({ path: `${DOC}/edit`, ...options });
      await page.serve({ source, etag });
      return page;
    };

    it('shows the document as it is, with the company and the store it cannot change', async () => {
      const page = await open();
      expect(page.root().querySelector('h1')?.textContent).toContain('DOCUMENTS.EDITOR.EDIT_TITLE {"number":"FT 12"}');
      expect(page.root().querySelector('dl')?.textContent).toContain('Azienda Uno');
      expect(page.root().querySelector('dl')?.textContent).toContain('Bar Centrale');
      expect(page.root().querySelector('dl')?.textContent).toContain('Cliente Uno');
      expect(page.controls('DOCUMENTS.FILTER.COMPANY')).toHaveLength(0);
      expect((page.control('DOCUMENTS.FILTER.NUMBER') as HTMLInputElement).value).toBe('12');
      expect((page.control('DOCUMENTS.LINE.QUANTITY') as HTMLInputElement).value).toBe('2');
      expect(page.internals()['unsaved']()).toBe(false);
      expect(page.root().querySelectorAll('fc-search-combobox')).toHaveLength(1);
    });

    it('titles a document by its number when it has no display number, and by nothing when it has none', async () => {
      const numbered = await open(sourceOf({ displayNumber: null, number: 7 }));
      expect(numbered.root().querySelector('h1')?.textContent).toContain('"number":"7"');
      TestBed.resetTestingModule();
      const bare = await open(sourceOf({ displayNumber: null, number: null }));
      expect(bare.root().querySelector('h1')?.textContent).toContain('"number":""');
    });

    it('replaces the document with the version it was read at', async () => {
      const page = await open();
      await page.submit();
      const request = put();
      expect(request.request.headers.get('If-Match')).toBe('"v7"');
      expect(request.request.body).toEqual({
        type: 'invoice',
        companyId: COMPANY,
        placeId: PLACE,
        date: '2026-11-20T10:00:00.000Z',
        contactId: CONTACT,
        lines: [{ productId: 'p1', qt: 2, net: 50 }],
        documentType: 'TD01',
      });
      request.flush({ data: fakeDocument() });
      await page.view();
      await page.view();
      expect(TestBed.inject(ToastService).toasts().map((toast) => toast.message)).toEqual(['DOCUMENTS.EDITOR.SAVED']);
      expect(page.router.url).toBe(`/groups/${GROUP}/documents/invoices/${DOC}`);
    });

    it('sends the number the user typed, and a new day', async () => {
      const page = await open();
      await page.type('DOCUMENTS.FILTER.NUMBER', '13');
      await page.type('DOCUMENTS.COLUMN.DATE', '2026-12-01');
      expect(page.internals()['unsaved']()).toBe(true);
      await page.submit();
      const request = put();
      expect(request.request.body).toMatchObject({ number: 13, date: '2026-12-01T12:00:00.000Z' });
      request.flush({ data: fakeDocument() });
      await page.view();
    });

    it('sends no version when the server gave none', async () => {
      const page = await open(sourceOf(), {}, null);
      await page.submit();
      const request = put();
      expect(request.request.headers.has('If-Match')).toBe(false);
      request.flush({ data: fakeDocument() });
      await page.view();
    });

    it('asks to read the document again when it changed meanwhile', async () => {
      const page = await open();
      await page.submit();
      put().flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
      await page.view();
      expect(page.text()).toContain('DOCUMENTS.ACTION.STALE');
      await page.click('DOCUMENTS.EDITOR.RELOAD');
      expect(page.text()).not.toContain('DOCUMENTS.ACTION.STALE');
    });

    it('puts a number that is taken on its field and explains the conflict', async () => {
      const page = await open();
      await page.type('DOCUMENTS.FILTER.NUMBER', '13');
      await page.submit();
      put().flush(errorBody('CONFLICT', [{ field: 'number', issue: 'numberTaken' }]), { status: 409, statusText: 'x' });
      await page.view();
      expect(page.errors()).toEqual(['DOCUMENTS.EDITOR.ISSUE.NUMBER_TAKEN']);
      expect(page.root().querySelector('fc-form-error')).not.toBeNull();
    });

    it('changes an estimate that is not invoiced, with its lines and payments', async () => {
      const source = sourceOf({
        type: 'estimate',
        actions: null,
        flags: flags(false),
        note: 'Nota',
        lines: [line({ productId: null, name: 'Libero', taxRate: 22, discount: 10 })],
        xml: { ...fakeDocument().xml, paymentConditions: 'TP01', payments: [{ beneficiary: null, method: 'MP01', dueDate: '2026-12-31T00:00:00.000Z', amount: 10, iban: null }] },
      });
      const page = await renderEditor({ slug: 'estimates', path: `${DOC}/edit` });
      await page.serve({ source });
      expect((page.control('DOCUMENTS.EDITOR.LINE.NAME') as HTMLInputElement).value).toBe('Libero');
      expect((page.control('DOCUMENTS.LINE.TAX') as HTMLSelectElement).value).toBe('t22');
      await page.submit();
      const request = put();
      expect(request.request.body).toMatchObject({
        type: 'estimate',
        notes: 'Nota',
        lines: [{ name: 'Libero', taxId: 't22', qt: 2, net: 50, discount: 10 }],
        payments: { conditions: 'TP01', details: [{ method: 'MP01', dueDate: '2026-12-31', amount: 10 }] },
      });
      request.flush({ data: source });
      await page.view();
    });

    it('keeps the lines of the server for an invoice of delivery notes', async () => {
      const links = fakeDocument().links;
      const source = sourceOf({ documentType: 'TD24', links: { ...links, gathered: { fromDocumentId: null, deliveryIds: ['d1'], saleIds: [] } } });
      const page = await open(source);
      expect(page.text()).toContain('DOCUMENTS.EDITOR.TD24_HINT');
      expect(page.text()).toContain('DOCUMENTS.EDITOR.LINES_COPIED');
      expect(page.controls('DOCUMENTS.FILTER.DOCUMENT_TYPE')).toHaveLength(0);
      expect(page.controls('DOCUMENTS.EDITOR.ADJUSTMENT.KIND')).toHaveLength(0);
      await page.submit();
      const request = put();
      expect(request.request.body).toMatchObject({ documentType: 'TD24' });
      expect((request.request.body as Record<string, unknown>)['lines']).toBeUndefined();
      request.flush({ data: source });
      await page.view();
    });

    it('treats an invoice gathered from sales as one of the server too', async () => {
      const links = fakeDocument().links;
      const page = await open(sourceOf({ links: { ...links, gathered: { fromDocumentId: null, deliveryIds: [], saleIds: ['s1'] } } }));
      expect(page.internals()['gathers']()).toBe(true);
    });

    it('opens the change of a document a free credit note', async () => {
      const page = await renderEditor({ slug: 'credit-notes', path: `${DOC}/edit` });
      await page.serve({ source: sourceOf({ type: 'credit-note' }) });
      expect(page.internals()['isEdit']()).toBe(true);
      expect(page.internals()['sourceProblem']()).toBeNull();
    });

    it('has no version and no names before the document is read', async () => {
      const page = await renderEditor({ path: `${DOC}/edit` });
      expect(page.internals()['etag']()).toBeNull();
      expect(page.internals()['lockedCompany']()).toBe('');
      expect(page.internals()['lockedPlace']()).toBe('');
      await page.serve({ source: sourceOf() });
    });

    it('takes the name of the company from the list when the document does not carry it, and has none for a store that is not in it', async () => {
      const source = sourceOf({ company: { ...fakeDocument().company, name: null }, placeId: '665f1c2e9b1d4a0012ab34ff' });
      const page = await open(source);
      expect(page.internals()['lockedCompany']()).toBe('Azienda Uno');
      expect(page.internals()['lockedPlace']()).toBe('');
      TestBed.resetTestingModule();
      const unknown = await open(sourceOf({ company: { ...fakeDocument().company, name: null, id: '665f1c2e9b1d4a0012ab34ff' } }));
      expect(unknown.internals()['lockedCompany']()).toBe('');
    });

    it('leaves the fields alone when the user goes through them', async () => {
      const page = await open();
      await page.blurAll();
      expect(page.errors()).toEqual([]);
    });

    it('keeps the store when the company it already belongs to is chosen again', async () => {
      const page = await renderEditor();
      await page.serve();
      await page.type('DOCUMENTS.FILTER.PLACE', PLACE_2);
      page.internals()['onCompany'](COMPANY_2);
      await page.view();
      expect(page.internals()['model']().placeId).toBe(PLACE_2);
    });

    it('shows the preview of the document that is changed', async () => {
      const page = await open();
      await page.previewAnswer(fakePreview());
      expect(page.text()).toContain('"number":"FT 13"');
    });

    describe('what it refuses to change', () => {
      const refused = async (page: Awaited<ReturnType<typeof open>>, key: string) => {
        expect(page.text()).toContain(key);
        expect(page.text()).toContain(`${key}_MESSAGE`);
        expect(page.root().querySelector('form')).toBeNull();
        expect(page.root().querySelector('button[type="submit"]')).toBeNull();
      };

      it('a document under the wrong type', async () => {
        await refused(await open(sourceOf({ type: 'estimate' })), 'DOCUMENTS.EDITOR.NOT_FOUND');
      });

      it('the credit note of an invoice', async () => {
        const links = fakeDocument().links;
        const page = await renderEditor({ slug: 'credit-notes', path: `${DOC}/edit` });
        await page.serve({ source: sourceOf({ type: 'credit-note', links: { ...links, fromDocument: { id: DOC_2 } as never } }) });
        await refused(page, 'DOCUMENTS.EDITOR.CREDIT_OF_INVOICE');
      });

      it('a fiscal document the server does not allow to change', async () => {
        await refused(await open(sourceOf({ actions: { resend: true, edit: false, manual: false } })), 'DOCUMENTS.EDITOR.NOT_EDITABLE');
      });

      it('a fiscal document with no actions', async () => {
        await refused(await open(sourceOf({ actions: null })), 'DOCUMENTS.EDITOR.NOT_EDITABLE');
      });

      it('a document that is not fiscal and is invoiced', async () => {
        const page = await renderEditor({ slug: 'estimates', path: `${DOC}/edit` });
        await page.serve({ source: sourceOf({ type: 'estimate', actions: null, flags: flags(true) }) });
        await refused(page, 'DOCUMENTS.EDITOR.NOT_EDITABLE');
      });
    });

    describe('when the document cannot be read', () => {
      it('says it was not found, without offering to retry', async () => {
        const page = await renderEditor({ path: `${DOC}/edit` });
        await page.serve({ sourceError: 'NOT_FOUND' });
        expect(page.text()).toContain('DOCUMENTS.EDITOR.LOAD_ERROR');
        expect(page.root().querySelector('fc-error-state button')).toBeNull();
      });

      it('offers to try again after a failure, and reads it again', async () => {
        const page = await renderEditor({ path: `${DOC}/edit` });
        await page.serve({ sourceError: 'INTERNAL_ERROR' });
        expect(page.text()).toContain('DOCUMENTS.EDITOR.LOAD_ERROR');
        await page.serve({ source: sourceOf() });
        await page.click('COMMON.RETRY');
        expect(page.root().querySelector('form')).not.toBeNull();
      });

      it('says something went wrong for a failure that is not the backend one', async () => {
        const page = await renderEditor({ path: `${DOC}/edit`, noApi: true });
        await page.view();
        expect(page.internals()['sourceErrorMessage']()).toBe('ERRORS.GENERIC.MESSAGE');
      });
    });
  });

  describe('an invoice made from an estimate or a pro forma', () => {
    const estimate = (overrides: Partial<DocumentDetail> = {}) =>
      sourceOf({ type: 'estimate', actions: null, flags: flags(false), displayNumber: 'PRV 3', number: 3, prefixSuffix: 'P', note: 'Nota', lines: [line({ productId: 'p1', name: 'Caffe', quantity: 2, netPrice: 50, discount: 10 })], ...overrides });
    const open = async (source: DocumentDetail, query = `fromDocumentId=${DOC}`) => {
      const page = await renderEditor({ query });
      await page.serve({ source });
      return page;
    };

    it('starts from what the estimate holds, today, with the numbering of an invoice', async () => {
      const page = await open(estimate());
      expect((page.control('DOCUMENTS.COLUMN.DATE') as HTMLInputElement).value).toBe('2026-12-04');
      expect(page.internals()['model']().prefixSuffix).toBe('');
      expect(page.internals()['model']().notes).toBe('Nota');
      expect(page.internals()['contactLabel']()).toBe('Cliente Uno');
      expect(page.internals()['unsaved']()).toBe(false);
      expect(page.controls('DOCUMENTS.FILTER.COMPANY')).toHaveLength(1);
    });

    it('issues the invoice naming the estimate it comes from', async () => {
      const page = await open(estimate());
      await page.submit();
      const request = post();
      expect(request.request.body).toEqual({
        type: 'invoice',
        companyId: COMPANY,
        placeId: PLACE,
        date: '2026-12-04T12:00:00.000Z',
        notes: 'Nota',
        contactId: CONTACT,
        fromDocumentId: DOC,
        lines: [{ productId: 'p1', qt: 2, net: 50, discount: 10 }],
        documentType: 'TD01',
      });
      request.flush({ data: fakeDocument({ id: NEW_DOC }) });
      await page.view();
      await page.view();
      expect(page.router.url).toBe(`/groups/${GROUP}/documents/invoices/${NEW_DOC}`);
    });

    it('refuses an estimate that is invoiced already', async () => {
      const page = await open(estimate({ flags: flags(true) }));
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SOURCE_INVOICED');
    });

    it('refuses a document of another type', async () => {
      const page = await open(estimate({ type: 'invoice' }));
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SOURCE_WRONG');
    });

    it('refuses an address that does not name a document', async () => {
      const page = await renderEditor({ query: 'fromDocumentId=zzz' });
      await page.serve();
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SOURCE_INVALID');
      expect(page.root().querySelector('fc-error-state button')).toBeNull();
      expect(page.root().querySelector('form')).toBeNull();
    });

    it('does not read a document for a type that is not made from another', async () => {
      const page = await renderEditor({ slug: 'estimates', query: `fromDocumentId=${DOC}` });
      await page.serve();
      expect(page.root().querySelector('form')).not.toBeNull();
      expect(page.internals()['invalidSource']()).toBe(false);
    });

    it('does not read the document named in the address of the change of another', async () => {
      const page = await renderEditor({ path: `${DOC}/edit`, query: `fromDocumentId=${DOC_2}` });
      await page.serve({ source: sourceOf() });
      expect(page.internals()['model']().number).toBe('12');
    });
  });

  describe('a deferred invoice of delivery notes', () => {
    const delivery = (overrides: Partial<DocumentDetail> = {}) =>
      fakeDocument({ type: 'delivery', actions: null, flags: flags(false), note: 'Da fatturare', ...overrides });
    const open = async (source: DocumentDetail, query = `deliveryIds=${DOC},${DOC_2}`) => {
      const page = await renderEditor({ query });
      await page.serve({ source });
      return page;
    };

    it('starts from the company, the store and the customer of the first delivery note, with none of its lines', async () => {
      const page = await open(delivery());
      expect(page.text()).toContain('DOCUMENTS.EDITOR.TD24_HINT');
      expect(page.text()).toContain('DOCUMENTS.EDITOR.LINES_COPIED');
      expect(page.internals()['model']()).toMatchObject({ companyId: COMPANY, placeId: PLACE, contactId: CONTACT, documentType: 'TD24', notes: '', prefixSuffix: '', lines: [], payments: [] });
      expect(page.internals()['unsaved']()).toBe(false);
    });

    it('issues the invoice naming the delivery notes, and leaves the lines to the server', async () => {
      const page = await open(delivery());
      await page.submit();
      const request = post();
      expect(request.request.body).toEqual({
        type: 'invoice',
        companyId: COMPANY,
        placeId: PLACE,
        date: '2026-12-04T12:00:00.000Z',
        contactId: CONTACT,
        deliveryIds: [DOC, DOC_2],
        documentType: 'TD24',
      });
      request.flush({ data: fakeDocument({ id: NEW_DOC }) });
      await page.view();
    });

    it('shows the lines the server copied, in the preview', async () => {
      const page = await open(delivery());
      await page.previewAnswer(fakePreview());
      expect(page.root().querySelectorAll('.copied li')).toHaveLength(1);
    });

    it('takes only the valid ids, once each, and at most a hundred', async () => {
      const many = ids(101);
      const page = await open(delivery(), `deliveryIds=${[many[0], many[0], 'zzz', ...many].join(',')}`);
      await page.submit();
      const request = post();
      const sent = (request.request.body as { deliveryIds: string[] }).deliveryIds;
      expect(sent).toHaveLength(100);
      expect(sent[0]).toBe(many[0]);
      expect(sent).not.toContain('zzz');
      request.flush({ data: fakeDocument({ id: NEW_DOC }) });
      await page.view();
    });

    it.each(['deliveryIds=zzz', 'deliveryIds='])('refuses an address with no valid delivery note (%s)', async (query) => {
      const page = await renderEditor({ query });
      await page.serve();
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SOURCE_INVALID');
    });

    it('refuses a delivery note that is invoiced already, and a document that is not one', async () => {
      const invoiced = await open(delivery({ flags: flags(true) }));
      expect(invoiced.text()).toContain('DOCUMENTS.EDITOR.SOURCE_INVOICED');
      TestBed.resetTestingModule();
      const other = await open(delivery({ type: 'estimate' }));
      expect(other.text()).toContain('DOCUMENTS.EDITOR.SOURCE_WRONG');
    });

    it('does not read delivery notes for a type that is not an invoice', async () => {
      const page = await renderEditor({ slug: 'credit-notes', query: `deliveryIds=${DOC}` });
      await page.serve();
      expect(page.internals()['deliveries']()).toBeNull();
    });
  });

  describe('a summary invoice of receipts and charges', () => {
    const SALE = ids(3)[0];
    const SALE_2 = ids(3)[1];
    const sale = (overrides: Partial<SaleRow> = {}): SaleRow => ({
      id: SALE,
      date: '2026-11-20T10:30:00.000Z',
      receiptType: 'receipt',
      nonFiscal: false,
      number: { report: 12, number: 345 },
      fiscalState: null,
      refunds: [],
      unpaid: 10,
      invoiced: false,
      total: 10,
      companyId: COMPANY,
      placeId: PLACE,
      cashDesk: null,
      operator: null,
      table: null,
      customer: { id: CONTACT, displayName: 'Cliente Uno' },
      room: null,
      invoiceable: true,
      version: 'v1',
      ...overrides,
    });
    const open = async (source: SaleRow = sale(), query = `saleIds=${SALE},${SALE_2}`) => {
      const page = await renderEditor({ query });
      await page.serve({ sale: source });
      return page;
    };

    it('starts from the company, the store and the customer of the first sale, with none of its lines', async () => {
      const page = await open();
      expect(page.text()).toContain('DOCUMENTS.EDITOR.TD24_HINT');
      expect(page.internals()['model']()).toMatchObject({ companyId: COMPANY, placeId: PLACE, contactId: CONTACT, documentType: 'TD24', notes: '', lines: [], payments: [] });
      expect(page.internals()['contactLabel']()).toBe('Cliente Uno');
      expect(page.internals()['unsaved']()).toBe(false);
    });

    it('reads the first sale of the group only', async () => {
      const page = await renderEditor({ query: `saleIds=${SALE},${SALE_2}` });
      await page.view();
      expect(backend().match((r) => r.url === `${BASE}/sales/${SALE}`)).toHaveLength(1);
      expect(backend().match((r) => r.url === `${BASE}/sales/${SALE_2}`)).toHaveLength(0);
      await page.serve({ sale: sale() });
    });

    it('issues the invoice naming the sales, and leaves the lines to the server', async () => {
      const page = await open();
      await page.submit();
      const request = post();
      expect(request.request.body).toEqual({
        type: 'invoice',
        companyId: COMPANY,
        placeId: PLACE,
        date: '2026-12-04T12:00:00.000Z',
        contactId: CONTACT,
        saleIds: [SALE, SALE_2],
        documentType: 'TD24',
      });
      request.flush({ data: fakeDocument({ id: NEW_DOC }) });
      await page.view();
    });

    it('lets the user choose the customer when the first sale has none', async () => {
      const page = await open(sale({ customer: null, companyId: null, placeId: null }));
      expect(page.internals()['model']()).toMatchObject({ companyId: '', placeId: '', contactId: '' });
      expect(page.internals()['contactLabel']()).toBeNull();
    });

    it('shows the lines the server copied, in the preview', async () => {
      const page = await open();
      await page.previewAnswer(fakePreview());
      expect(page.root().querySelectorAll('.copied li')).toHaveLength(1);
    });

    it('takes only the valid ids, once each, and at most a hundred', async () => {
      const many = ids(101);
      const page = await open(sale({ id: many[0] }), `saleIds=${[many[0], many[0], 'zzz', ...many].join(',')}`);
      await page.submit();
      const request = post();
      const sent = (request.request.body as { saleIds: string[] }).saleIds;
      expect(sent).toHaveLength(100);
      expect(sent[0]).toBe(many[0]);
      expect(sent).not.toContain('zzz');
      request.flush({ data: fakeDocument({ id: NEW_DOC }) });
      await page.view();
    });

    it.each(['saleIds=zzz', 'saleIds=', `saleIds=${SALE}&deliveryIds=${DOC}`, `saleIds=${SALE}&fromDocumentId=${DOC}`])('refuses an address with no valid sale or with two kinds of source (%s)', async (query) => {
      const page = await renderEditor({ query });
      await page.serve();
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SOURCE_INVALID');
    });

    it('refuses a sale that is invoiced already, and one that cannot be gathered', async () => {
      const invoiced = await open(sale({ invoiced: true, invoiceable: false }));
      expect(invoiced.text()).toContain('DOCUMENTS.EDITOR.SOURCE_INVOICED');
      TestBed.resetTestingModule();
      const paid = await open(sale({ invoiceable: false }));
      expect(paid.text()).toContain('DOCUMENTS.EDITOR.SOURCE_WRONG');
    });

    it('says a sale that is not found is not found, and reads it again on retry', async () => {
      const page = await renderEditor({ query: `saleIds=${SALE}` });
      await page.serve({ sourceError: 'INTERNAL_ERROR' });
      expect(page.root().querySelector('fc-error-state')).not.toBeNull();
      await page.click('COMMON.RETRY');
      expect(page.root().querySelector('fc-error-state')).not.toBeNull();
    });

    it('shows the error of a sale that does not exist', async () => {
      const page = await renderEditor({ query: `saleIds=${SALE}` });
      await page.serve({ sourceError: 'NOT_FOUND' });
      expect(page.root().querySelector('fc-error-state')).not.toBeNull();
    });

    it('does not read sales for a type that is not an invoice', async () => {
      const page = await renderEditor({ slug: 'credit-notes', query: `saleIds=${SALE}` });
      await page.serve();
      expect(page.internals()['sales']()).toBeNull();
    });
  });

  describe('a credit note of an invoice', () => {
    const invoice = (overrides: Partial<DocumentDetail> = {}) =>
      sourceOf({
        lines: [line({ index: 0, name: 'Caffe', quantity: 4 }), line({ index: 1, name: 'Te', quantity: 2 }), line({ index: 2, name: 'Latte', quantity: 1 })],
        ...overrides,
      });
    const open = async (source: DocumentDetail = invoice(), options: Parameters<typeof renderEditor>[0] = {}) => {
      const page = await renderEditor({ slug: 'credit-notes', query: `fromDocumentId=${DOC}`, ...options });
      await page.serve({ source });
      return page;
    };

    it('takes back the whole invoice by default, with the company, the store and the customer of the invoice', async () => {
      const page = await open();
      expect(page.root().querySelector('dl')?.textContent).toContain('Cliente Uno');
      expect(page.text()).toContain('DOCUMENTS.EDITOR.CREDIT.TOTAL_HINT');
      expect(page.root().querySelectorAll('fc-search-combobox')).toHaveLength(0);
      expect(page.controls('DOCUMENTS.EDITOR.LINE.NAME')).toHaveLength(0);
      await page.submit();
      const request = post();
      expect(request.request.body).toEqual({ type: 'credit-note', companyId: COMPANY, placeId: PLACE, date: '2026-12-04T12:00:00.000Z', fromDocumentId: DOC });
      request.flush({ data: fakeDocument({ id: NEW_DOC, type: 'credit-note' }) });
      await page.view();
      await page.view();
      expect(page.router.url).toBe(`/groups/${GROUP}/documents/credit-notes/${NEW_DOC}`);
    });

    it('takes back only the lines and quantities the user chooses, and loads the goods back when the group has a warehouse', async () => {
      const page = await open(invoice(), { warehouse: true });
      await page.type('DOCUMENTS.EDITOR.CREDIT.MODE', 'partial');
      await page.check('DOCUMENTS.EDITOR.CREDIT.ROW {"position":2,"name":"Te","sold":"2"}', true);
      await page.type('DOCUMENTS.EDITOR.CREDIT.QUANTITY {"position":2}', '1');
      await page.check('DOCUMENTS.EDITOR.WAREHOUSE.LOAD_STOCK', false);
      expect(page.internals()['unsaved']()).toBe(true);
      await page.submit();
      const request = post();
      expect(request.request.body).toMatchObject({ fromDocumentId: DOC, creditLines: [{ index: 1, qt: 1 }], loadStock: false });
      request.flush({ data: fakeDocument({ id: NEW_DOC }) });
      await page.view();
    });

    it('does not ask for the warehouse choices that belong to a free credit note', async () => {
      const page = await open(invoice(), { warehouse: true });
      expect(page.controls('DOCUMENTS.EDITOR.WAREHOUSE.STORAGE')).toHaveLength(0);
      expect(page.controls('DOCUMENTS.EDITOR.WAREHOUSE.RULE')).toHaveLength(0);
      expect(page.controls('DOCUMENTS.EDITOR.WAREHOUSE.LOAD_STOCK')).toHaveLength(1);
    });

    it('asks for a quantity of each line chosen, and for none when nothing is chosen', async () => {
      const page = await open();
      await page.type('DOCUMENTS.EDITOR.CREDIT.MODE', 'partial');
      await page.check('DOCUMENTS.EDITOR.CREDIT.ROW {"position":1,"name":"Caffe","sold":"4"}', true);
      await page.type('DOCUMENTS.EDITOR.CREDIT.QUANTITY {"position":1}', '');
      await page.submit();
      expect(page.errors()).toEqual(['FORM.ISSUE.REQUIRED']);
      expect(backend().match((r) => r.method === 'POST')).toHaveLength(0);
    });

    it('shows what the preview says of the credit already made', async () => {
      const page = await open();
      await page.type('DOCUMENTS.EDITOR.CREDIT.MODE', 'partial');
      await page.check('DOCUMENTS.EDITOR.CREDIT.ROW {"position":1,"name":"Caffe","sold":"4"}', true);
      const preview = await page.previewRequest();
      preview.flush({
        data: fakePreview({
          type: 'credit-note',
          credit: { fromDocumentId: DOC, note: '', lines: [{ index: 0, invoiced: 4, credited: 1, remaining: 3 }], existing: [], warnings: [] },
        }),
      });
      await page.view();
      expect(page.text()).toContain('DOCUMENTS.EDITOR.CREDIT.LEFT {"credited":"1","remaining":"3"}');
    });

    it('puts the refusal of a line on the row chosen, and the others in the list', async () => {
      const page = await open();
      await page.type('DOCUMENTS.EDITOR.CREDIT.MODE', 'partial');
      await page.check('DOCUMENTS.EDITOR.CREDIT.ROW {"position":1,"name":"Caffe","sold":"4"}', true);
      await page.check('DOCUMENTS.EDITOR.CREDIT.ROW {"position":3,"name":"Latte","sold":"1"}', true);
      await page.submit();
      post().flush(
        errorBody('VALIDATION_ERROR', [
          { field: 'creditLines.1.qt', issue: 'exceedsInvoiced' },
          { field: 'creditLines.7.qt', issue: 'exceedsInvoiced' },
        ]),
        { status: 422, statusText: 'x' },
      );
      await page.view();
      expect(page.errors()).toEqual(['DOCUMENTS.EDITOR.ISSUE.EXCEEDS_INVOICED']);
      expect(page.root().querySelectorAll('.problems li')).toHaveLength(1);
    });

    it('warns when the invoice has more lines than the detail lists', async () => {
      const page = await open(invoice({ linesTruncated: true }));
      await page.type('DOCUMENTS.EDITOR.CREDIT.MODE', 'partial');
      expect(page.text()).toContain('DOCUMENTS.EDITOR.CREDIT.TRUNCATED');
    });

    it('copes with an invoice that does not name its company, store or customer', async () => {
      const page = await open(invoice({ company: { ...fakeDocument().company, id: null }, placeId: null, counterpart: null }));
      expect(page.internals()['model']()).toMatchObject({ companyId: '', placeId: '', contactId: '' });
    });

    it('lists no line to choose if the invoice is gone from under the form', async () => {
      // The template falls back to an empty list; the page cannot get there on its own (the form is not shown without the invoice).
      const page = await open();
      page.internals()['source'] = () => null;
      page.internals()['failure'].set('x');
      await page.view();
      expect(page.root().querySelector('fc-editor-credit')).not.toBeNull();
    });

    it('refuses a document that is not an invoice', async () => {
      const page = await open(invoice({ type: 'estimate' }));
      expect(page.text()).toContain('DOCUMENTS.EDITOR.SOURCE_WRONG');
    });

    it('does not use the source of an invoice that has a problem as the start of the form', async () => {
      const page = await open(invoice({ type: 'estimate' }));
      expect(page.internals()['model']().credit).toEqual([]);
    });
  });

  describe('a document that is not an invoice or a credit note', () => {
    it('ignores a source named in the address', async () => {
      const page = await renderEditor({ slug: 'delivery-notes', query: `fromDocumentId=${DOC}&deliveryIds=${DOC}` });
      await page.serve();
      expect(page.internals()['model']().lines).toHaveLength(1);
      expect(page.text()).not.toContain('SOURCE_INVALID');
    });
  });
});
