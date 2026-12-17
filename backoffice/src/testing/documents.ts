import { DocumentDetail, DocumentPassive, DocumentRow } from '../app/features/documents/documents.types';
import { PassivePreview } from '../app/features/documents/passive.types';

/** What a test of a download saw: the files handed to the browser and the addresses released. */
export interface DownloadSpy {
  readonly blobs: Blob[];
  readonly names: string[];
  readonly revoked: string[];
}

/**
 * Replaces the browser side of `saveFile` (object URL and click on the anchor) so that a test can
 * see which files were saved and with which name. Restore with `vi.restoreAllMocks()`.
 */
export function spyOnDownloads(): DownloadSpy {
  const spy: DownloadSpy = { blobs: [], names: [], revoked: [] };
  URL.createObjectURL = vi.fn((blob: Blob) => {
    spy.blobs.push(blob);
    return 'blob:test';
  });
  URL.revokeObjectURL = vi.fn((url: string) => {
    spy.revoked.push(url);
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    spy.names.push(this.download);
  });
  return spy;
}

/** A row of the list of documents, with every flag off. */
export function fakeRow(overrides: Partial<DocumentRow> = {}): DocumentRow {
  return {
    id: '665f1c2e9b1d4a0012ab3401',
    type: 'invoice',
    number: 12,
    prefixSuffix: null,
    displayNumber: 'FT 12',
    date: '2026-11-20T10:00:00.000Z',
    documentType: 'TD01',
    company: { id: '665f1c2e9b1d4a0012ab34c1', name: 'Azienda Uno' },
    placeId: '665f1c2e9b1d4a0012ab34b3',
    operator: { id: '665f1c2e9b1d4a0012ab34e1', name: 'Mario Rossi' },
    customer: { id: '665f1c2e9b1d4a0012ab34f1', displayName: 'Cliente Uno' },
    taxable: 100,
    tax: 22,
    total: 122,
    sendStatus: 'sent',
    flags: { hasCreditNote: null, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: null },
    ...overrides,
  };
}

/** The detail of a fiscal invoice with one line, the XML blocks empty and no links. */
export function fakeDocument(overrides: Partial<DocumentDetail> = {}): DocumentDetail {
  return {
    id: '665f1c2e9b1d4a0012ab3401',
    type: 'invoice',
    number: 12,
    prefixSuffix: null,
    displayNumber: 'FT 12',
    date: '2026-11-20T10:00:00.000Z',
    documentType: 'TD01',
    placeId: '665f1c2e9b1d4a0012ab34b3',
    operator: { id: '665f1c2e9b1d4a0012ab34e1', name: 'Mario Rossi' },
    company: { id: '665f1c2e9b1d4a0012ab34c1', name: 'Azienda Uno', vatNumber: 'IT01234567890', taxCode: null, address: null, postcode: null, city: null },
    counterpart: {
      id: '665f1c2e9b1d4a0012ab34f1',
      displayName: 'Cliente Uno',
      companyName: null,
      name: null,
      surname: null,
      vatNumber: 'IT09876543210',
      companyTaxCode: null,
      taxCode: 'RSSMRA80A01H501U',
      address: 'Via Roma 1',
      postcode: '20100',
      city: 'Milano',
      countryCode: 'IT',
      recipientCode: null,
      pec: null,
      format: null,
    },
    lines: [
      {
        index: 0,
        productId: null,
        code: 'CAF',
        name: 'Caffe',
        quantity: 2,
        netPrice: 50,
        grossPrice: 61,
        taxRate: 22,
        taxNature: null,
        discount: 0,
        netTotal: 100,
        grossTotal: 122,
        free: false,
        generic: false,
        taxId: null,
        timestampId: null,
        lot: null,
        serials: [],
      },
    ],
    linesTruncated: false,
    totals: { taxableWithoutDiscount: 100, taxable: 100, tax: 22, totalWithoutDiscount: 122, total: 122, adjustmentType: null, discountPercentage: 0, discountValue: 0 },
    xml: { paymentConditions: null, payments: [], transport: null, purchaseOrders: [], splitPayment: false, buildable: null, issues: null },
    note: null,
    links: { fromDocument: null, creditNotes: [], saleId: null, invoiceId: null, gathered: { fromDocumentId: null, deliveryIds: [], saleIds: [] } },
    send: { status: 'sent', progressive: 'A1B2C', lastError: null },
    actions: { resend: false, edit: false, manual: false },
    flags: { hasCreditNote: null, invoiced: null, orderStatus: null, downloaded: null, movementCreated: null, queueError: null },
    passive: null,
    credit: null,
    edit: { customerType: null, priceListId: null, storageId: null, warehouseRuleId: null, useLoadMeasureUnit: null },
    ...overrides,
  };
}

/** The detail of a registered passive invoice with two lines and one match. */
export function fakePassive(overrides: Partial<DocumentDetail> = {}, passive: Partial<DocumentPassive> = {}): DocumentDetail {
  const base = fakeDocument();
  return fakeDocument({
    type: 'passive-invoice',
    displayNumber: 'F-77',
    send: null,
    actions: null,
    documentType: 'TD01',
    lines: [
      { ...base.lines[0], index: 0, name: 'Farina', code: null, productId: 'p1' },
      { ...base.lines[0], index: 1, name: null, code: 'ZUC', productId: null },
    ],
    passive: {
      supplierNumber: '77',
      kind: 'xml',
      signature: 'none',
      documentType: 'TD01',
      stockLoaded: false,
      supplierCreatedId: null,
      matches: [{ line: 0, productId: 'p1', by: 'supplierCode' }],
      issues: [],
      hasFile: true,
      ...passive,
    },
    ...overrides,
  });
}

/** The preview of a passive invoice file with two lines (the first with a proposal), a new supplier and no duplicate. */
export function fakePreview(overrides: Partial<PassivePreview> = {}): PassivePreview {
  return {
    file: { kind: 'xml', signature: 'none', size: 1200, sha256: 'a'.repeat(64) },
    invoice: {
      format: 'FPR12',
      documentType: 'TD01',
      currency: 'EUR',
      date: '2026-11-20',
      number: 'F-77',
      totals: { taxable: 100, tax: 22, total: 122 },
      summary: [{ taxRate: 22, taxNature: null, taxable: 100, tax: 22 }],
      issues: [],
    },
    company: { id: '665f1c2e9b1d4a0012ab34c1', name: 'Azienda Uno' },
    supplier: { name: 'Fornitore Spa', vatNumber: 'IT01234567890', taxCode: null, match: { kind: 'create', canCreate: true } },
    lines: [
      {
        index: 0,
        number: 1,
        description: 'Farina 00',
        quantity: 2,
        unit: 'KG',
        unitPrice: 5,
        netTotal: 10,
        taxRate: 22,
        taxNature: null,
        codes: [{ type: 'SKU', value: 'F00' }],
        proposal: { productId: 'p1', code: 'F00', name: 'Farina del mulino', by: 'supplierCode' },
        ambiguous: false,
      },
      {
        index: 1,
        number: 2,
        description: 'Zucchero',
        quantity: 1,
        unit: null,
        unitPrice: 3,
        netTotal: 3,
        taxRate: 22,
        taxNature: null,
        codes: [],
        proposal: null,
        ambiguous: true,
      },
    ],
    duplicate: null,
    warehouse: { enabled: false },
    ...overrides,
  };
}
