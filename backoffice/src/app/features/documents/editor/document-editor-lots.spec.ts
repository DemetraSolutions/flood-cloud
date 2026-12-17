import { backend, errorBody } from '../../../../testing/api';
import { fakeDocument } from '../../../../testing/documents';
import { BASE, COMPANY, CONTACT, DOC, DOCS, NEW_DOC, PLACE, renderEditor } from '../../../../testing/document-editor-page';

const product = (id: string) => `${BASE}/products/${id}`;
const post = () => backend().expectOne((r) => r.method === 'POST' && r.url === DOCS);
type Page = Awaited<ReturnType<typeof renderEditor>>;

/** A delivery note of a group that tracks the stock, ready but for the line. */
async function open(options: Parameters<typeof renderEditor>[0] = {}): Promise<Page> {
  const page = await renderEditor({ slug: 'delivery-notes', warehouse: true, stockTracking: true, ...options });
  await page.serve();
  await page.type('DOCUMENTS.FILTER.COMPANY', COMPANY);
  await page.type('DOCUMENTS.FILTER.PLACE', PLACE);
  page.combos()[0].choice.emit({ value: CONTACT, label: 'Mario Rossi' });
  await page.view();
  return page;
}

/** Chooses a product for the first line and answers how it is tracked. */
async function pick(page: Page, tracking: string, lots: object[] = []): Promise<void> {
  page.internals()['pickProduct']({ index: 0, option: { value: 'p1', label: 'Latte' } });
  await page.view();
  backend().expectOne(product('p1')).flush({ data: { tracking } });
  await page.view();
  if (tracking === 'lot' || tracking === 'lotExpiry') {
    backend().expectOne(`${product('p1')}/lots`).flush({ data: lots });
    await page.view();
  }
}

/** Enters serial numbers one by one in a serial list, as a scanner does (the number, then Enter). */
async function enter(page: Page, label: string, serials: string[]): Promise<void> {
  for (const serial of serials) {
    await page.type(label, serial);
    page.control(label).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await page.view();
  }
}

describe('DocumentEditor, lots and serial numbers', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend().match((r) => r.url === `${DOCS}/preview`);
    backend().verify();
  });

  it('lets the user choose the lot of a product tracked by lot and sends it', async () => {
    const page = await open();
    await pick(page, 'lotExpiry', [{ id: 'l1', code: 'A', expiry: '2027-01-31' }]);
    expect([...(page.control('DOCUMENTS.LOTS.LOT') as HTMLSelectElement).options].map((option) => option.textContent?.trim())).toEqual(['DOCUMENTS.LOTS.LOT_AUTOMATIC', expect.stringContaining('A')]);
    await page.type('DOCUMENTS.LOTS.LOT', 'l1');
    await page.submit();
    const request = post();
    expect(request.request.body).toMatchObject({ lines: [{ productId: 'p1', lotId: 'l1' }] });
    request.flush({ data: fakeDocument({ id: NEW_DOC, type: 'delivery' }) });
    await page.view();
  });

  it('lets the user enter the serial numbers of a product tracked by serial number and sends them', async () => {
    const page = await open();
    await pick(page, 'serial');
    await page.type('DOCUMENTS.LINE.QUANTITY', '2');
    await enter(page, 'DOCUMENTS.LOTS.SERIALS', ['S1', ' S2 ']);
    expect(page.text()).toContain('SHARED.SERIALS.COUNT {"count":2,"max":300}');
    await page.submit();
    const request = post();
    expect(request.request.body).toMatchObject({ lines: [{ productId: 'p1', qt: 2, serials: ['S1', 'S2'] }] });
    request.flush({ data: fakeDocument({ id: NEW_DOC, type: 'delivery' }) });
    await page.view();
  });

  it('refuses repeated serial numbers before asking the server', async () => {
    const page = await open();
    await pick(page, 'serial');
    await enter(page, 'DOCUMENTS.LOTS.SERIALS', ['S1']);
    page.internals()['model'].update((model: { lines: { serials: string[] }[] }) => ({ ...model, lines: [{ ...model.lines[0], serials: ['S1', 'S1'] }] }));
    await page.view();
    await page.submit();
    expect(page.errors()).toContain('FORM.ISSUE.INCORRECT');
    expect(backend().match((r) => r.method === 'POST' && r.url === DOCS)).toHaveLength(0);
  });

  it('forgets the lot and the serial numbers when the product changes', async () => {
    const page = await open();
    await pick(page, 'lot', [{ id: 'l1', code: 'A', expiry: null }]);
    await page.type('DOCUMENTS.LOTS.LOT', 'l1');
    page.internals()['pickProduct']({ index: 0, option: null });
    await page.view();
    expect(page.internals()['model']().lines[0]).toMatchObject({ lotId: '', serials: [] });
  });

  it('puts the refusal of the stock (409) on the line and explains it without reading the document again', async () => {
    const page = await open();
    await pick(page, 'serial');
    await enter(page, 'DOCUMENTS.LOTS.SERIALS', ['S1']);
    await page.submit();
    post().flush(errorBody('CONFLICT', [{ field: 'lines.0.serials', issue: 'serialNotInStock' }]), { status: 409, statusText: 'x' });
    await page.view();
    expect(page.errors()).toContain('DOCUMENTS.EDITOR.ISSUE.SERIAL_NOT_IN_STOCK');
    expect(page.text()).toContain('DOCUMENTS.LOTS.STOCK_REFUSED');
    expect(page.internals()['stale']()).toBe(false);
  });

  it('puts the refusal of the lot (422) on its field', async () => {
    const page = await open();
    await pick(page, 'lot', [{ id: 'l1', code: 'A', expiry: null }]);
    await page.type('DOCUMENTS.LOTS.LOT', 'l1');
    await page.submit();
    post().flush(errorBody('VALIDATION_ERROR', [{ field: 'lines.0.lotId', issue: 'lotUnknown' }]), { status: 422, statusText: 'x' });
    await page.view();
    expect(page.errors()).toContain('DOCUMENTS.EDITOR.ISSUE.LOT_UNKNOWN');
  });

  it('shows nothing and reads nothing for a group that does not track the stock', async () => {
    const page = await open({ stockTracking: false });
    page.internals()['pickProduct']({ index: 0, option: { value: 'p1', label: 'Latte' } });
    await page.view();
    backend().expectNone(product('p1'));
    expect(page.controls('DOCUMENTS.LOTS.LOT')).toHaveLength(0);
  });

  it('reads no product of a user who cannot read them', async () => {
    const page = await renderEditor({ slug: 'delivery-notes', warehouse: true, stockTracking: true, permissions: ['documents:read', 'documents:write', 'companies:read', 'places:read', 'groups:read'] });
    await page.serve();
    page.internals()['model'].update((model: { lines: object[] }) => ({ ...model, lines: [{ ...model.lines[0], productId: 'p1' }] }));
    await page.view();
    backend().expectNone(product('p1'));
  });

  it('says when the tracking of the products could not be read, and asks again at the next change', async () => {
    const page = await open();
    page.internals()['pickProduct']({ index: 0, option: { value: 'p1', label: 'Latte' } });
    await page.view();
    backend().expectOne(product('p1')).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await page.view();
    expect(page.text()).toContain('DOCUMENTS.LOTS.TRACKING_FAILED');
    page.internals()['addLine']();
    page.internals()['pickProduct']({ index: 1, option: { value: 'p2', label: 'Te' } });
    await page.view();
    backend().expectOne(product('p1')).flush({ data: { tracking: 'none' } });
    backend().expectOne(product('p2')).flush({ data: { tracking: 'none' } });
    await page.view();
    expect(page.text()).not.toContain('DOCUMENTS.LOTS.TRACKING_FAILED');
  });

  it('keeps the lot and the serial numbers of a document being changed', async () => {
    const line = { ...fakeDocument().lines[0], productId: 'p1', name: 'Latte', lot: { id: 'l1', code: 'A', expiry: null }, serials: ['S1'] };
    const page = await renderEditor({ slug: 'delivery-notes', path: `${DOC}/edit`, warehouse: true, stockTracking: true });
    await page.serve({ source: fakeDocument({ type: 'delivery', actions: { resend: false, edit: true, manual: false }, lines: [line] }) });
    expect(page.internals()['model']().lines[0]).toMatchObject({ lotId: 'l1', serials: ['S1'] });
    backend().expectOne(product('p1')).flush({ data: { tracking: 'lot' } });
    await page.view();
    backend().expectOne(`${product('p1')}/lots`).flush({ data: [{ id: 'l1', code: 'A', expiry: null }] });
    await page.view();
    expect((page.control('DOCUMENTS.LOTS.LOT') as HTMLSelectElement).value).toBe('l1');
  });

  describe('a credit note of an invoice', () => {
    it('lets the user say which serial numbers come back', async () => {
      const line = { ...fakeDocument().lines[0], productId: 'p1', name: 'Telefono', quantity: 3, serials: ['S1', 'S2', 'S3'] };
      const page = await renderEditor({ slug: 'credit-notes', query: `fromDocumentId=${DOC}`, warehouse: true, stockTracking: true });
      await page.serve({ source: fakeDocument({ actions: { resend: false, edit: true, manual: false }, lines: [line] }) });
      await page.type('DOCUMENTS.EDITOR.CREDIT.MODE', 'partial');
      await page.check('DOCUMENTS.EDITOR.CREDIT.ROW {"position":1,"name":"Telefono","sold":"3"}', true);
      await page.type('DOCUMENTS.EDITOR.CREDIT.QUANTITY {"position":1}', '2');
      await enter(page, 'DOCUMENTS.LOTS.CREDIT_SERIALS {"position":1}', ['S1', 'S3']);
      await page.submit();
      const request = post();
      expect(request.request.body).toMatchObject({ creditLines: [{ index: 0, qt: 2, serials: ['S1', 'S3'] }] });
      request.flush(errorBody('VALIDATION_ERROR', [{ field: 'creditLines.0.serials', issue: 'serialsNotInLine' }]), { status: 422, statusText: 'x' });
      await page.view();
      expect(page.errors()).toContain('DOCUMENTS.EDITOR.ISSUE.SERIALS_NOT_IN_LINE');
    });
  });
});
