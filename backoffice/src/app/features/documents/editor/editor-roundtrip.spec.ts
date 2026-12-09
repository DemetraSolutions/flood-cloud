import { backend, errorBody } from '../../../../testing/api';
import { fakeDocument } from '../../../../testing/documents';
import { COMPANY, CONTACT, DOC, DOC_2, DOCS, PLACE, renderEditor } from '../../../../testing/document-editor-page';
import { DocumentDetail, DocumentLine, kindOfType } from '../documents.types';
import { BodyContext, buildBody, modelFromDetail } from './editor-model';
import { EDITOR_RULES } from './editor-rules';
import { GroupTaxRate } from './editor.types';

const TAXES: GroupTaxRate[] = [{ id: 't22', rate: 22, vatNature: null, description: null }];
const DATE = '2026-11-20T10:00:00.000Z';
const base = fakeDocument().lines[0];
const lineOf = (overrides: Partial<DocumentLine>): DocumentLine => ({ ...base, ...overrides });
const NO_EDIT = { customerType: null, priceListId: null, storageId: null, warehouseRuleId: null, useLoadMeasureUnit: null };

/** The body the editor would send to replace a document: what it loads and sends back, with nothing changed. */
function roundTrip(detail: DocumentDetail): Record<string, unknown> {
  let key = 0;
  const type = detail.type as keyof typeof EDITOR_RULES;
  const ctx: BodyContext = {
    kind: kindOfType(detail.type)!,
    rules: EDITOR_RULES[type]!,
    warehouse: true,
    source: null,
    creditFrom: null,
    gathers: false,
    original: { date: detail.date, number: String(detail.number) },
  };
  const model = modelFromDetail(detail, 'edit', '2026-12-04', TAXES, ctx.rules, () => ++key);
  return buildBody(model, ctx, true);
}

describe('what the editor sends back of a document it opened', () => {
  it('an invoice with a generic product, a free line, the transport and the choices of the document', () => {
    const detail = fakeDocument({
      lines: [
        lineOf({ index: 0, productId: 'p1', name: 'Caffe', quantity: 2, netPrice: 50, timestampId: 'ts-1' }),
        lineOf({ index: 1, productId: 'pg', name: 'Servizio extra', quantity: 1, netPrice: 10, generic: true, discount: 5 }),
        lineOf({ index: 2, productId: null, name: 'Libero', quantity: 3, netPrice: 5, taxId: 't22', taxRate: 22 }),
      ],
      note: 'Nota',
      xml: {
        ...fakeDocument().xml,
        paymentConditions: 'TP02',
        payments: [{ beneficiary: null, method: 'MP05', dueDate: '2026-12-31T00:00:00.000Z', amount: 100, iban: 'IT60X0542811101000000123456' }],
        purchaseOrders: [{ reference: 'PO1', date: '2026-11-01T00:00:00.000Z', cup: null, cig: 'CIG1' }],
        splitPayment: true,
        transport: {
          carrier: 'Corriere Veloce',
          means: 'Furgone',
          reason: 'Vendita',
          packages: 3,
          description: 'Colli',
          grossWeight: 12.5,
          netWeight: 11,
          startedAt: '2026-11-21T08:00:00.000Z',
          deliveredAt: '2026-11-22T08:00:00.000Z',
          deliveryTerms: 'DAP',
          body: {
            carrier: { countryCode: 'IT', vatNumber: '01234567890', companyName: 'Corriere Veloce', licenseNumber: 'AB123' },
            means: 'Furgone',
            reason: 'Vendita',
            packages: 3,
            description: 'Colli',
            weightUnit: 'KG',
            grossWeight: 12.5,
            netWeight: 11,
            pickupAt: '2026-11-21T07:00:00.000Z',
            startDate: '2026-11-21',
            deliveryTerms: 'DAP',
            deliveryAddress: { street: 'Via Roma', postcode: '20100', city: 'Milano', province: 'MI', country: 'IT' },
            deliveredAt: '2026-11-22T08:00:00.000Z',
          },
        },
      },
      edit: { customerType: 'company', priceListId: 'L1', storageId: 's1', warehouseRuleId: 'r1', useLoadMeasureUnit: null },
    });
    expect(roundTrip(detail)).toEqual({
      type: 'invoice',
      companyId: COMPANY,
      placeId: PLACE,
      date: DATE,
      contactId: CONTACT,
      customerType: 'company',
      priceListId: 'L1',
      notes: 'Nota',
      lines: [
        { productId: 'p1', timestampId: 'ts-1', qt: 2, net: 50 },
        { productId: 'pg', name: 'Servizio extra', qt: 1, net: 10, discount: 5 },
        { name: 'Libero', taxId: 't22', qt: 3, net: 5 },
      ],
      documentType: 'TD01',
      splitPayment: true,
      payments: { conditions: 'TP02', details: [{ method: 'MP05', dueDate: '2026-12-31', amount: 100, iban: 'IT60X0542811101000000123456' }] },
      transport: {
        carrier: { countryCode: 'IT', vatNumber: '01234567890', companyName: 'Corriere Veloce', licenseNumber: 'AB123' },
        means: 'Furgone',
        reason: 'Vendita',
        packages: 3,
        description: 'Colli',
        weightUnit: 'KG',
        grossWeight: 12.5,
        netWeight: 11,
        pickupAt: '2026-11-21T07:00:00.000Z',
        startDate: '2026-11-21',
        deliveryTerms: 'DAP',
        deliveryAddress: { street: 'Via Roma', postcode: '20100', city: 'Milano', province: 'MI', country: 'IT' },
        deliveredAt: '2026-11-22T08:00:00.000Z',
      },
      purchaseOrder: { reference: 'PO1', date: '2026-11-01', cig: 'CIG1' },
      storageId: 's1',
      warehouseRuleId: 'r1',
    });
  });

  it('a delivery note whose carrier has no company name', () => {
    const detail = fakeDocument({
      type: 'delivery',
      lines: [lineOf({ productId: 'p1', name: 'Caffe' })],
      xml: {
        ...fakeDocument().xml,
        transport: {
          carrier: 'Mario Rossi',
          means: null,
          reason: null,
          packages: null,
          description: null,
          grossWeight: null,
          netWeight: null,
          startedAt: null,
          deliveredAt: null,
          deliveryTerms: null,
          body: { carrier: { firstName: 'Mario', lastName: 'Rossi' } },
        },
      },
      edit: { ...NO_EDIT, customerType: 'private', storageId: 's1', warehouseRuleId: null },
    });
    expect(roundTrip(detail)).toEqual({
      type: 'delivery',
      companyId: COMPANY,
      placeId: PLACE,
      date: DATE,
      contactId: CONTACT,
      customerType: 'private',
      lines: [{ productId: 'p1', qt: 2, net: 50 }],
      transport: { carrier: { firstName: 'Mario', lastName: 'Rossi' } },
      storageId: 's1',
    });
  });

  it('a supplier order that counts in the unit of load', () => {
    const detail = fakeDocument({
      type: 'order',
      lines: [lineOf({ productId: 'p1', name: 'Caffe' })],
      edit: { ...NO_EDIT, storageId: 's1', warehouseRuleId: 'r2', useLoadMeasureUnit: true },
    });
    expect(roundTrip(detail)).toEqual({
      type: 'order',
      companyId: COMPANY,
      placeId: PLACE,
      date: DATE,
      contactId: CONTACT,
      lines: [{ productId: 'p1', qt: 2, net: 50 }],
      useLoadMeasureUnit: true,
      storageId: 's1',
      warehouseRuleId: 'r2',
    });
  });

  it('sends a generic product with no description as the catalog has it', () => {
    const detail = fakeDocument({ type: 'estimate', actions: null, lines: [lineOf({ productId: 'pg', name: null, generic: true })] });
    expect((roundTrip(detail)['lines'] as unknown[])[0]).toEqual({ productId: 'pg', qt: 2, net: 50 });
  });
});

describe('a partial credit note of an invoice, changed', () => {
  const invoice = fakeDocument({
    id: DOC_2,
    lines: [lineOf({ index: 0, name: 'Caffe', quantity: 4 }), lineOf({ index: 1, name: 'Te', quantity: 2 }), lineOf({ index: 2, name: 'Latte', quantity: 1 })],
  });
  const note = (overrides: Partial<DocumentDetail> = {}) =>
    fakeDocument({
      type: 'credit-note',
      actions: { resend: false, edit: true, manual: false },
      note: 'Reso parziale',
      lines: [],
      links: { ...fakeDocument().links, fromDocument: { id: DOC_2, type: 'invoice', number: 1, displayNumber: 'FT 1', date: DATE } },
      credit: { lines: [{ index: 0, qt: 1 }, { index: 2, qt: 1 }], loadStock: false },
      ...overrides,
    });
  const open = async (source: DocumentDetail = note()) => {
    const page = await renderEditor({ slug: 'credit-notes', path: `${DOC}/edit`, warehouse: true });
    await page.serve({ source, invoice });
    return page;
  };

  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend().verify();
  });

  it('starts from what the note took back, on the lines of its invoice', async () => {
    const page = await open();
    expect(page.internals()['sourceProblem']()).toBeNull();
    expect(page.internals()['creditFrom']()).toBe(DOC_2);
    expect(page.internals()['model']()).toMatchObject({
      creditMode: 'partial',
      loadStock: false,
      notes: 'Reso parziale',
      lines: [],
      credit: [
        { index: 0, selected: true, qt: '1' },
        { index: 1, selected: false, qt: '2' },
        { index: 2, selected: true, qt: '1' },
      ],
    });
    expect(page.internals()['unsaved']()).toBe(false);
    expect(page.root().querySelector('fc-editor-credit')).not.toBeNull();
  });

  it('replaces the note with the same lines, quantities and warehouse choice', async () => {
    const page = await open();
    await page.submit();
    const request = backend().expectOne((r) => r.method === 'PUT' && r.url === `${DOCS}/${DOC}`);
    expect(request.request.body).toEqual({
      type: 'credit-note',
      companyId: COMPANY,
      placeId: PLACE,
      date: DATE,
      notes: 'Reso parziale',
      fromDocumentId: DOC_2,
      creditLines: [
        { index: 0, qt: 1 },
        { index: 2, qt: 1 },
      ],
      loadStock: false,
    });
    request.flush({ data: fakeDocument({ type: 'credit-note' }) });
    await page.view();
  });

  it('refuses the note of the legacy, which kept nothing of what it took back', async () => {
    const page = await open(note({ credit: null }));
    expect(page.text()).toContain('DOCUMENTS.EDITOR.CREDIT_OF_INVOICE');
    expect(page.root().querySelector('form')).toBeNull();
  });

  it('says so when the invoice of the note cannot be read', async () => {
    const page = await renderEditor({ slug: 'credit-notes', path: `${DOC}/edit`, warehouse: true });
    await page.view();
    backend().expectOne(`${DOCS}/${DOC}`).flush({ data: note() });
    await page.view();
    backend().expectOne(`${DOCS}/${DOC_2}`).flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'x' });
    await page.serve();
    expect(page.internals()['sourceError']()).not.toBeNull();
    expect(page.root().querySelector('fc-editor-credit')).toBeNull();
  });
});

describe('a generic product in the editor', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend().verify();
  });
  const generic = fakeDocument({ type: 'estimate', actions: null, flags: { ...fakeDocument().flags, invoiced: false }, lines: [lineOf({ productId: 'pg', name: 'Servizio extra', generic: true })] });
  const open = async () => {
    const page = await renderEditor({ slug: 'estimates', path: `${DOC}/edit` });
    await page.serve({ source: generic });
    return page;
  };

  it('lets the user write its description and sends it back', async () => {
    const page = await open();
    expect((page.control('DOCUMENTS.EDITOR.LINE.NAME') as HTMLInputElement).value).toBe('Servizio extra');
    await page.type('DOCUMENTS.EDITOR.LINE.NAME', 'Altro servizio');
    await page.blurAll();
    await page.submit();
    const request = backend().expectOne((r) => r.method === 'PUT' && r.url === `${DOCS}/${DOC}`);
    expect((request.request.body as { lines: unknown[] }).lines).toEqual([{ productId: 'pg', name: 'Altro servizio', qt: 2, net: 50 }]);
    request.flush({ data: generic });
    await page.view();
  });

  it('is an ordinary product once the user chooses another one', async () => {
    const page = await open();
    page.internals()['pickProduct']({ index: 0, option: { value: 'p2', label: 'Te' } });
    await page.view();
    expect(page.control('DOCUMENTS.EDITOR.LINE.NAME')).toBeUndefined();
    expect(page.internals()['model']().lines[0]).toMatchObject({ productId: 'p2', generic: false });
  });
});

describe('a credit note with no invoice to take back from', () => {
  afterEach(() => backend().verify());

  it('is changed as a free one, whatever it kept', async () => {
    const page = await renderEditor({ slug: 'credit-notes', path: `${DOC}/edit` });
    await page.serve({ source: fakeDocument({ type: 'credit-note', actions: { resend: false, edit: true, manual: false }, credit: { lines: [], loadStock: true } }) });
    expect(page.internals()['creditFrom']()).toBeNull();
    expect(page.root().querySelector('fc-editor-credit')).toBeNull();
  });
});
