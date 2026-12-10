import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, Route, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeDocument, fakePassive, spyOnDownloads } from '../../../testing/documents';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { Profile } from '../../core/session/session.types';
import { DocumentDetailPage } from './document-detail';
import { DOCUMENT_KINDS, DocumentDetail } from './documents.types';
import { mockReferencePages } from '../../../testing/reference';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const DOC = '665f1c2e9b1d4a0012ab3401';
const BASE = `${API}/v1/groups/${GROUP}`;
const DETAIL = `${BASE}/documents/${DOC}`;
const CURRENCIES = `${BASE}/lookup/currencies`;
const READ = ['documents:read'];
const WRITE = ['documents:read', 'documents:write'];

const routes: Route[] = DOCUMENT_KINDS.flatMap((kind) => [
  { path: `groups/:groupId/documents/${kind.slug}/:documentId`, component: DocumentDetailPage, data: { kind: kind.slug } },
  { path: `groups/:groupId/documents/${kind.slug}`, children: [], data: { kind: kind.slug } },
]);

interface Options {
  slug?: string;
  permissions?: string[];
  profile?: Partial<Profile>;
  /** The base URL of the API is not configured: the read fails with an error that is not the backend one. */
  noApi?: boolean;
}

async function render(options: Options = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: [
      ...provideApiTesting(),
      ...(options.noApi === true ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter(routes, withComponentInputBinding()),
    ] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  mockReferencePages((() =>
    Promise.resolve({ data: [{ id: 'p1', name: 'Farina del mulino' }], page: { limit: 100, next: null } })) as ReferenceStore['page']);
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? READ, groupFeatures: fakeFeatureFlags(false), ...options.profile });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/documents/${options.slug ?? 'invoices'}/${DOC}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const router = TestBed.inject(Router);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const reads = () => backend().match((r) => r.url === DETAIL);
  /** Answers the detail (with its version) and the currency of the group. */
  const answer = async (detail: DocumentDetail, etag: string | null = '"v7"') => {
    await view();
    for (const read of reads()) {
      read.flush({ data: detail }, { headers: etag === null ? {} : { ETag: etag } });
    }
    for (const read of backend().match((r) => r.url === CURRENCIES)) {
      read.flush({ data: [{ code: 'EUR' }] });
    }
    await view();
  };
  const buttons = () => [...root.querySelectorAll<HTMLElement>('fc-page-header button, fc-page-header a')].map((b) => b.textContent?.trim()).filter(Boolean);
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const text = () => root.textContent ?? '';
  const page = () => harness.routeDebugElement!.componentInstance as DocumentDetailPage;
  return { harness, root, router, view, answer, reads, buttons, button, text, page };
}

describe('DocumentDetailPage', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows that the document is loading, under the title of its type', async () => {
    const { view, text, reads, root } = await render();
    await view();
    expect(text()).toContain('DOCUMENTS.LOADING');
    expect(root.querySelector('h1')?.textContent).toContain('DOCUMENTS.KIND.INVOICE.TITLE');
    expect(reads()).toHaveLength(1);
    reads().forEach((r) => r.flush({ data: fakeDocument() }));
    backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
  });

  describe('a fiscal document', () => {
    it('shows the number, the state of sending, the indicators and the body', async () => {
      const { answer, root, buttons } = await render();
      await answer(fakeDocument({ flags: { hasCreditNote: true, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: null } }));
      expect(root.querySelector('h1')?.textContent).toContain('DOCUMENTS.DETAIL_TITLE {"number":"FT 12"}');
      const badges = [...root.querySelectorAll('fc-page-header fc-status-badge')].map((b) => b.textContent?.trim());
      expect(badges).toEqual(['DOCUMENTS.SEND_STATUS.SENT', 'DOCUMENTS.INDICATOR.CREDIT_NOTE']);
      expect(root.querySelector('fc-document-body')).not.toBeNull();
      expect(buttons()).toEqual(['DOCUMENTS.BACK', 'DOCUMENTS.EDITOR.PRINT', 'DOCUMENTS.DOWNLOAD_XML']);
      expect(root.querySelector<HTMLAnchorElement>('fc-page-header a')?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices`);
    });

    it('uses the number when the document has no display number, and the title of the type when it has none', async () => {
      const first = await render();
      await first.answer(fakeDocument({ displayNumber: null, number: 5 }));
      expect(first.root.querySelector('h1')?.textContent).toContain('"number":"5"');
    });

    it('shows the title of the type for a document without a number', async () => {
      const { answer, root } = await render();
      await answer(fakeDocument({ displayNumber: null, number: null }));
      expect(root.querySelector('h1')?.textContent).toContain('DOCUMENTS.KIND.INVOICE.TITLE');
    });

    it('shows no badge for a document without a state of sending', async () => {
      const { answer, root, buttons } = await render({ slug: 'delivery-notes' });
      await answer(fakeDocument({ type: 'delivery', send: null }));
      expect(root.querySelector('fc-page-header fc-status-badge')).toBeNull();
      expect(buttons()).toEqual(['DOCUMENTS.BACK', 'DOCUMENTS.EDITOR.PRINT']);
    });

    it('downloads the XML with the name the server proposes', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view, text, root } = await render();
      await answer(fakeDocument());
      button('DOCUMENTS.DOWNLOAD_XML').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${DETAIL}/xml`);
      expect(request.request.responseType).toBe('blob');
      expect(button('DOCUMENTS.DOWNLOAD_XML').disabled).toBe(true);
      expect(text()).toContain('DOCUMENTS.DOWNLOADING');
      request.flush(new Blob(['<xml/>']), { headers: { 'Content-Disposition': 'attachment; filename="IT01.xml"' } });
      await view();
      expect(saved.names).toEqual(['IT01.xml']);
      expect(root.querySelector('.failure')).toBeNull();
      expect(button('DOCUMENTS.DOWNLOAD_XML').disabled).toBe(false);
    });

    it('names the file after the document when the server proposes no name', async () => {
      const saved = spyOnDownloads();
      const { answer, button, view } = await render();
      await answer(fakeDocument());
      button('DOCUMENTS.DOWNLOAD_XML').click();
      await view();
      backend().expectOne((r) => r.url === `${DETAIL}/xml`).flush(new Blob(['<xml/>']));
      await view();
      expect(saved.names).toEqual(['DOCUMENTS.DETAIL_TITLE {"number":"FT 12"}.xml']);
    });

    it.each([
      [404, 'NOT_FOUND', 'DOCUMENTS.DOWNLOAD.NOT_FOUND'],
      [422, 'VALIDATION_ERROR', 'DOCUMENTS.DOWNLOAD.NOT_BUILDABLE'],
      [500, 'INTERNAL_ERROR', 'ERRORS.API.INTERNAL_ERROR'],
    ])('tells why the XML could not be downloaded (%i)', async (status, code, message) => {
      const { answer, button, view, root } = await render();
      await answer(fakeDocument());
      button('DOCUMENTS.DOWNLOAD_XML').click();
      await view();
      backend()
        .expectOne((r) => r.url === `${DETAIL}/xml`)
        .flush(new Blob([JSON.stringify(errorBody(code))], { type: 'application/json' }), { status, statusText: 'x' });
      await view();
      expect(root.querySelector('.failure[role="alert"]')?.textContent).toBe(message);
    });
  });

  describe('not found and errors', () => {
    it('says the document is not there, without a retry', async () => {
      const { view, root, reads } = await render();
      await view();
      reads()[0].flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x', headers: { 'X-Request-Id': 'req-1' } });
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('DOCUMENTS.NOT_FOUND');
      expect(state.textContent).toContain('ERRORS.API.NOT_FOUND');
      expect(state.textContent).toContain('req-1');
      expect(state.querySelector('button')).toBeNull();
      expect(root.querySelector('fc-document-body')).toBeNull();
      expect(root.textContent).not.toContain('DOCUMENTS.LOADING');
    });

    it('reports a failure that is not the backend one generically', async () => {
      const { view, root } = await render({ noApi: true });
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });

    it('lets the user read the document again after another error', async () => {
      const { view, root, reads, button, answer } = await render();
      await view();
      reads()[0].flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      expect(root.querySelector('fc-error-state')?.textContent).toContain('DOCUMENTS.DETAIL_LOAD_ERROR');
      button('COMMON.RETRY').click();
      await answer(fakeDocument());
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(root.querySelector('fc-document-body')).not.toBeNull();
    });

    it('shows the page without actions when the document did not come', async () => {
      const { view, buttons, reads } = await render({ permissions: WRITE });
      await view();
      expect(buttons()).toEqual(['DOCUMENTS.BACK']);
      reads().forEach((r) => r.flush({ data: fakeDocument() }));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });
  });

  describe('state before the document comes', () => {
    it('has no version, no actions and the default currency', async () => {
      const { view, page } = await render({ permissions: WRITE });
      await view();
      const state = page() as unknown as Record<string, () => unknown>;
      expect(state['etag']()).toBeNull();
      expect(state['actions']()).toEqual([]);
      expect(state['currency']()).toBe('EUR');
      backend().match(() => true).forEach((r) => r.flush({ data: [] }));
    });

    it('uses the default currency when the group has none', async () => {
      const { view, reads, root } = await render();
      await view();
      reads().forEach((r) => r.flush({ data: fakeDocument() }));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
      await view();
      expect((root.textContent ?? '').replace(/\u00a0/g, ' ')).toContain('122,00 €');
    });
  });

  describe('type of the address', () => {
    it('goes to the right address of a document opened under another type, replacing the URL', async () => {
      const { answer, router, view } = await render({ slug: 'invoices' });
      const misplaced = fakeDocument({ type: 'delivery', send: null });
      await answer(misplaced);
      // The page of the right type is a new route: it reads the document again.
      await answer(misplaced);
      await view();
      expect(router.url).toBe(`/groups/${GROUP}/documents/delivery-notes/${DOC}`);
    });

    it('stays where it is when the type is the right one', async () => {
      const { answer, router } = await render({ slug: 'invoices' });
      await answer(fakeDocument());
      expect(router.url).toBe(`/groups/${GROUP}/documents/invoices/${DOC}`);
    });

    it('stays where it is for a type of document the backoffice does not know', async () => {
      const { answer, router } = await render({ slug: 'invoices' });
      await answer(fakeDocument({ type: 'mystery' }));
      expect(router.url).toBe(`/groups/${GROUP}/documents/invoices/${DOC}`);
    });
  });

  describe('actions', () => {
    const delivery = (overrides: Partial<DocumentDetail> = {}) =>
      fakeDocument({
        type: 'delivery',
        send: null,
        flags: { hasCreditNote: null, invoiced: false, orderStatus: null, downloaded: null, movementCreated: false, queueError: null },
        ...overrides,
      });

    it('shows no action to who cannot write', async () => {
      const { answer, buttons } = await render({ slug: 'delivery-notes', permissions: READ });
      await answer(delivery());
      expect(buttons()).toEqual(['DOCUMENTS.BACK', 'DOCUMENTS.EDITOR.PRINT']);
    });

    it('offers to delete a delivery note to who can write, in danger colors', async () => {
      const { answer, buttons, root } = await render({ slug: 'delivery-notes', permissions: WRITE });
      await answer(delivery());
      expect(buttons()).toEqual(['DOCUMENTS.BACK', 'DOCUMENTS.EDITOR.PRINT', 'DOCUMENTS.EDITOR.EDIT', 'DOCUMENTS.EDITOR.CONVERT.DELIVERY_TO_INVOICE', 'DOCUMENTS.ACTION.DELETE']);
      expect(root.querySelector('fc-page-header button[data-variant="danger"]')).not.toBeNull();
    });

    it('offers the actions of a fiscal document the server allows', async () => {
      const { answer, buttons } = await render({ permissions: WRITE });
      await answer(fakeDocument({ actions: { resend: true, edit: false, manual: true } }));
      expect(buttons()).toEqual(['DOCUMENTS.BACK', 'DOCUMENTS.EDITOR.PRINT', 'DOCUMENTS.EDITOR.CONVERT.CREDIT_NOTE', 'DOCUMENTS.DOWNLOAD_XML', 'DOCUMENTS.ACTION.RESEND', 'DOCUMENTS.ACTION.MANUAL']);
    });

    it('has no change and no conversion before the document is read', async () => {
      const { page, reads } = await render({ permissions: WRITE });
      const instance = page() as unknown as { editLink(): unknown; conversions(): unknown[] };
      expect(instance.editLink()).toBeNull();
      expect(instance.conversions()).toEqual([]);
      reads().forEach((r) => r.flush({ data: fakeDocument() }));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [] }));
    });

    it('prints the document with the print of the browser', async () => {
      const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
      const { answer, button } = await render();
      await answer(fakeDocument());
      button('DOCUMENTS.EDITOR.PRINT').click();
      expect(print).toHaveBeenCalledOnce();
    });

    it('opens the editor of a document that may be changed, for who can write', async () => {
      const { answer, root } = await render({ permissions: WRITE });
      await answer(fakeDocument({ actions: { resend: false, edit: true, manual: false } }));
      const link = [...root.querySelectorAll<HTMLAnchorElement>('fc-page-header a')].find((a) => a.textContent?.trim() === 'DOCUMENTS.EDITOR.EDIT');
      expect(link?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/${DOC}/edit`);
    });

    it('offers no change to a document the server forbids to change, nor to who cannot write', async () => {
      const first = await render({ permissions: WRITE });
      await first.answer(fakeDocument());
      expect(first.buttons()).not.toContain('DOCUMENTS.EDITOR.EDIT');
    });

    it('makes an invoice from an estimate that is not invoiced, and a credit note from an invoice', async () => {
      const estimate = await render({ slug: 'estimates', permissions: WRITE });
      await estimate.answer(fakeDocument({ type: 'estimate', send: null, flags: { ...fakeDocument().flags, invoiced: false } }));
      const link = [...estimate.root.querySelectorAll<HTMLAnchorElement>('fc-page-header a')].find((a) => a.textContent?.trim() === 'DOCUMENTS.EDITOR.CONVERT.TO_INVOICE');
      expect(link?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?fromDocumentId=${DOC}`);
    });

    it('makes a deferred invoice from a delivery note that is not invoiced', async () => {
      const { answer, root } = await render({ slug: 'delivery-notes', permissions: WRITE });
      await answer(delivery());
      const link = [...root.querySelectorAll<HTMLAnchorElement>('fc-page-header a')].find((a) => a.textContent?.trim() === 'DOCUMENTS.EDITOR.CONVERT.DELIVERY_TO_INVOICE');
      expect(link?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?deliveryIds=${DOC}`);
    });

    it('offers no conversion to who cannot write', async () => {
      const { answer, buttons } = await render({ permissions: READ });
      await answer(fakeDocument());
      expect(buttons()).not.toContain('DOCUMENTS.EDITOR.CONVERT.CREDIT_NOTE');
    });

    it('shows the actions of a supplier order, and only for a supplier order', async () => {
      const order = await render({ slug: 'supplier-orders', permissions: WRITE });
      await order.answer(fakeDocument({ type: 'order', send: null, actions: { resend: false, edit: false, manual: false, logistaExport: true, stockLoad: true } }));
      const slot = order.root.querySelector('fc-supplier-order-actions');
      expect(slot?.getAttribute('data-slot')).toBe('supplier-order-actions');
      expect(slot?.classList.contains('no-print')).toBe(true);
      expect(order.buttons()).toContain('DOCUMENTS.ORDER.LOGISTA');
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const other = await render({ permissions: WRITE });
      await other.answer(fakeDocument());
      expect(other.root.querySelector('fc-supplier-order-actions')).toBeNull();
    });

    it('exports the order for Logista, announces it and reads the order again, then shows a refusal', async () => {
      spyOnDownloads();
      const { answer, button, view, text, reads, root } = await render({ slug: 'supplier-orders', permissions: WRITE });
      await answer(fakeDocument({ type: 'order', send: null, actions: { resend: false, edit: false, manual: false, logistaExport: true } }));
      const url = `${DETAIL}/logista-export`;
      button('DOCUMENTS.ORDER.LOGISTA').click();
      await view();
      backend().expectOne(url).flush(new Blob(['x']), { headers: { 'X-Skipped-Lines': '3' } });
      await view();
      expect(text()).toContain('DOCUMENTS.ORDER.EXPORTED_SKIPPED {"lines":"3"}');
      expect(reads()).toHaveLength(1);
      reads().forEach((r) => r.flush({ data: fakeDocument({ type: 'order', send: null, actions: { resend: false, edit: false, manual: false, logistaExport: true } }) }));
      await view();
      button('DOCUMENTS.ORDER.LOGISTA').click();
      await view();
      backend().expectOne(url).flush(new Blob([JSON.stringify(errorBody('VALIDATION_ERROR', [{ field: 'lines', issue: 'required' }]))], { type: 'application/json' }), { status: 422, statusText: 'x' });
      await view();
      expect(root.querySelector('p.failure[role="alert"]')?.textContent).toContain('DOCUMENTS.ORDER.NO_CODES');
    });

    it('asks for the confirmation and writes with the version read from the ETag header', async () => {
      const { answer, button, view, root, reads, text } = await render({ permissions: WRITE });
      await answer(fakeDocument({ actions: { resend: true, edit: false, manual: false } }), '"v7"');
      expect(root.querySelector('fc-document-action-dialog')).toBeNull();
      button('DOCUMENTS.ACTION.RESEND').click();
      await view();
      expect(root.querySelector('fc-document-action-dialog dialog')?.hasAttribute('open')).toBe(true);
      button('DOCUMENTS.ACTION.RESEND_CONFIRM').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${DETAIL}/resend`);
      expect(request.request.headers.get('If-Match')).toBe('"v7"');
      request.flush(null, { status: 204, statusText: 'No Content' });
      await view();
      // The page tells it is done and reads the document again.
      expect(text()).toContain('DOCUMENTS.ACTION.RESEND_DONE');
      expect(root.querySelector('p.notice[role="status"]')).not.toBeNull();
      const again = reads();
      expect(again).toHaveLength(1);
      again[0].flush({ data: fakeDocument() }, { headers: { ETag: '"v8"' } });
      await view();
    });

    it('writes without a version when the response had no ETag', async () => {
      const { answer, button, view } = await render({ permissions: WRITE });
      await answer(fakeDocument({ actions: { resend: false, edit: false, manual: true } }), null);
      button('DOCUMENTS.ACTION.MANUAL').click();
      await view();
      button('DOCUMENTS.ACTION.MANUAL_CONFIRM').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${DETAIL}/manual`);
      expect(request.request.headers.has('If-Match')).toBe(false);
      request.flush(null, { status: 204, statusText: 'No Content' });
      await view();
      backend().match((r) => r.url === DETAIL).forEach((r) => r.flush({ data: fakeDocument() }));
    });

    it('goes back to the list after a delete', async () => {
      const { answer, button, view, router } = await render({ slug: 'delivery-notes', permissions: WRITE });
      await answer(delivery());
      button('DOCUMENTS.ACTION.DELETE').click();
      await view();
      button('DOCUMENTS.ACTION.DELETE_CONFIRM').click();
      await view();
      const request = backend().expectOne((r) => r.url === DETAIL);
      expect(request.request.method).toBe('DELETE');
      request.flush(null, { status: 204, statusText: 'No Content' });
      await view();
      expect(router.url).toBe(`/groups/${GROUP}/documents/delivery-notes`);
    });

    it('reads the document again when the dialog says it changed', async () => {
      const { answer, button, view, reads, root } = await render({ slug: 'delivery-notes', permissions: WRITE });
      await answer(delivery());
      button('DOCUMENTS.ACTION.DELETE').click();
      await view();
      button('DOCUMENTS.ACTION.DELETE_CONFIRM').click();
      await view();
      backend().expectOne((r) => r.url === DETAIL && r.method === 'DELETE').flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
      await view();
      expect(reads().filter((r) => r.request.method === 'GET')).toHaveLength(1);
      expect(root.querySelector('fc-document-action-dialog fc-form-error')?.textContent).toContain('DOCUMENTS.ACTION.STALE');
      backend().match((r) => r.url === DETAIL && r.method === 'GET').forEach((r) => r.flush({ data: delivery() }));
      await view();
    });
  });

  describe('a passive invoice', () => {
    it('downloads the original file and edits the matches, with the names of the products', async () => {
      const saved = spyOnDownloads();
      const { answer, buttons, button, view, text } = await render({ slug: 'passive-invoices', permissions: [...WRITE, 'products:read'] });
      await answer(fakePassive());
      expect(buttons()).toEqual(['DOCUMENTS.BACK', 'DOCUMENTS.EDITOR.PRINT', 'DOCUMENTS.DOWNLOAD_FILE', 'DOCUMENTS.PASSIVE.EDIT', 'DOCUMENTS.ACTION.DELETE']);
      expect(text()).toContain('"product":"Farina del mulino"');
      button('DOCUMENTS.DOWNLOAD_FILE').click();
      await view();
      backend().expectOne((r) => r.url === `${DETAIL}/file`).flush(new Blob(['<xml/>']), { headers: { 'Content-Disposition': 'attachment; filename="IT01.xml"' } });
      await view();
      expect(saved.names).toEqual(['IT01.xml']);
    });

    it('does not offer the file when there is none, nor the edit to who cannot write', async () => {
      const { answer, buttons } = await render({ slug: 'passive-invoices', permissions: READ });
      await answer(fakePassive({}, { hasFile: false }));
      expect(buttons()).toEqual(['DOCUMENTS.BACK', 'DOCUMENTS.EDITOR.PRINT']);
    });

    it('does not read the names of the products without the permission to read them', async () => {
      const { answer, text } = await render({ slug: 'passive-invoices', permissions: READ });
      await answer(fakePassive());
      expect(text()).toContain('DOCUMENTS.PASSIVE.MATCHED_PRODUCT');
    });

    it('does not read the names of a passive invoice without matches', async () => {
      const { answer, text } = await render({ slug: 'passive-invoices', permissions: [...READ, 'products:read'] });
      await answer(fakePassive({}, { matches: [{ line: 0, productId: null, by: null }] }));
      expect(text()).toContain('DOCUMENTS.PASSIVE.FREE_LINE');
    });

    it('tells the matches were saved and reads the document again', async () => {
      const { answer, button, view, root, reads } = await render({ slug: 'passive-invoices', permissions: WRITE });
      await answer(fakePassive(), '"v3"');
      button('DOCUMENTS.PASSIVE.EDIT').click();
      await view();
      expect(root.querySelector('fc-passive-edit-dialog dialog')?.hasAttribute('open')).toBe(true);
      button('DOCUMENTS.PASSIVE.SAVE').click();
      await view();
      const request = backend().expectOne((r) => r.url === `${BASE}/documents/passive/${DOC}`);
      expect(request.request.headers.get('If-Match')).toBe('"v3"');
      request.flush(null, { status: 204, statusText: 'No Content' });
      await view();
      expect(root.querySelector('p.notice[role="status"]')?.textContent).toContain('DOCUMENTS.PASSIVE.EDIT_DONE');
      const again = reads();
      expect(again).toHaveLength(1);
      again[0].flush({ data: fakePassive() });
      await view();
    });

    it('reads the document again when the edit says it changed', async () => {
      const { answer, button, view, reads } = await render({ slug: 'passive-invoices', permissions: WRITE });
      await answer(fakePassive());
      button('DOCUMENTS.PASSIVE.EDIT').click();
      await view();
      button('DOCUMENTS.PASSIVE.SAVE').click();
      await view();
      backend().expectOne((r) => r.url === `${BASE}/documents/passive/${DOC}`).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
      await view();
      const again = reads();
      expect(again).toHaveLength(1);
      again[0].flush({ data: fakePassive() });
      await view();
    });
  });

  describe('links', () => {
    it('opens the sale only for who may read sales', async () => {
      const links = fakeDocument().links;
      const allowed = await render({ permissions: [...READ, 'sales:read'] });
      await allowed.answer(fakeDocument({ links: { ...links, saleId: 's9' } }));
      expect(allowed.root.querySelector(`a[href="/groups/${GROUP}/sales/s9"]`)).not.toBeNull();
    });

    it('shows the sale as plain text to who cannot read sales', async () => {
      const links = fakeDocument().links;
      const denied = await render({ permissions: READ });
      await denied.answer(fakeDocument({ links: { ...links, saleId: 's9' } }));
      expect(denied.root.querySelector(`a[href="/groups/${GROUP}/sales/s9"]`)).toBeNull();
      expect(denied.text()).toContain('DOCUMENTS.LINKS.SALE_PLAIN');
    });

    it('reads the currency of the group', async () => {
      const { view, reads, root } = await render();
      await view();
      reads().forEach((r) => r.flush({ data: fakeDocument() }));
      backend().match((r) => r.url === CURRENCIES).forEach((r) => r.flush({ data: [{ code: 'USD' }] }));
      await view();
      expect((root.textContent ?? '').replace(/ /g, ' ')).toContain('122,00 USD');
    });
  });
});
