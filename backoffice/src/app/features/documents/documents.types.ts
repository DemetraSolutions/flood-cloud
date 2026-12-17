import { BadgeTone } from '../../shared/ui/status-badge/status-badge';

/**
 * Types of the documents of a group (`doc/API.md`, "Documenti del gruppo"): the values of the
 * `type` of a document, in the order the menu lists them.
 */
export const DOCUMENT_TYPES = [
  'invoice',
  'credit-note',
  'delivery',
  'estimate',
  'proforma',
  'customer-order',
  'order',
  'passive-invoice',
] as const;

/** A type of document. */
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** The filters of the list that the backend closes by type (`documentsQuery`). */
export const FILTER_NAMES = [
  'companyId',
  'placeId',
  'contactId',
  'q',
  'prefixSuffix',
  'number',
  'totalMin',
  'totalMax',
  'from',
  'to',
  'documentType',
  'sendStatus',
  'hasCreditNote',
  'invoiced',
  'orderStatus',
] as const;

/** A filter of the list. */
export type FilterName = (typeof FILTER_NAMES)[number];

/** What a type of document is and may do in the backoffice (the closed rules of the backend, by type). */
export interface DocumentKind {
  /** The value of `type` of the documents. */
  readonly type: DocumentType;
  /** The segment of the URL (`/groups/{id}/documents/<slug>`). */
  readonly slug: string;
  /** The id of the menu entry and of the search entry of the list. */
  readonly menuId: string;
  /** Dictionary prefix of the texts of the type (`DOCUMENTS.KIND.<key>`). */
  readonly key: string;
  /** Fiscal types have an electronic invoice: a state of sending, the XML, the resend. */
  readonly fiscal: boolean;
  /** The contacts of the type are the suppliers (orders and passive invoices) or the customers. */
  readonly counterpart: 'customer' | 'supplier';
  /** The filters beyond the common ones that the backend allows for the type. */
  readonly extraFilters: readonly FilterName[];
  /** The document can be deleted while it is not invoiced (`DELETE`, `If-Match`). */
  readonly deletable: boolean;
  /** The "invoiced" mark can be reset (`invoicing-reset`). */
  readonly resettable: boolean;
}

/** The filters every type has. */
export const COMMON_FILTERS: readonly FilterName[] = [
  'companyId',
  'placeId',
  'contactId',
  'q',
  'prefixSuffix',
  'number',
  'totalMin',
  'totalMax',
  'from',
  'to',
];

/** The types, one rule set each. */
export const DOCUMENT_KINDS: readonly DocumentKind[] = [
  {
    type: 'invoice',
    slug: 'invoices',
    menuId: 'documents-invoices',
    key: 'INVOICE',
    fiscal: true,
    counterpart: 'customer',
    extraFilters: ['documentType', 'sendStatus', 'hasCreditNote'],
    deletable: false,
    resettable: false,
  },
  {
    type: 'credit-note',
    slug: 'credit-notes',
    menuId: 'documents-credit-notes',
    key: 'CREDIT_NOTE',
    fiscal: true,
    counterpart: 'customer',
    extraFilters: ['sendStatus'],
    deletable: false,
    resettable: false,
  },
  {
    type: 'delivery',
    slug: 'delivery-notes',
    menuId: 'documents-delivery-notes',
    key: 'DELIVERY',
    fiscal: false,
    counterpart: 'customer',
    extraFilters: ['invoiced'],
    deletable: true,
    resettable: true,
  },
  {
    type: 'estimate',
    slug: 'estimates',
    menuId: 'documents-estimates',
    key: 'ESTIMATE',
    fiscal: false,
    counterpart: 'customer',
    extraFilters: ['invoiced'],
    deletable: true,
    resettable: true,
  },
  {
    type: 'proforma',
    slug: 'proforma-invoices',
    menuId: 'documents-proforma',
    key: 'PROFORMA',
    fiscal: false,
    counterpart: 'customer',
    extraFilters: ['invoiced'],
    deletable: true,
    resettable: true,
  },
  {
    type: 'customer-order',
    slug: 'customer-orders',
    menuId: 'documents-customer-orders',
    key: 'CUSTOMER_ORDER',
    fiscal: false,
    counterpart: 'customer',
    extraFilters: ['orderStatus'],
    deletable: true,
    resettable: false,
  },
  {
    type: 'order',
    slug: 'supplier-orders',
    menuId: 'documents-supplier-orders',
    key: 'ORDER',
    fiscal: false,
    counterpart: 'supplier',
    extraFilters: [],
    deletable: true,
    resettable: false,
  },
  {
    type: 'passive-invoice',
    slug: 'passive-invoices',
    menuId: 'documents-passive-invoices',
    key: 'PASSIVE_INVOICE',
    fiscal: false,
    counterpart: 'supplier',
    extraFilters: ['documentType'],
    deletable: true,
    resettable: false,
  },
];

/** The first segment of the documents in the URL. */
export const DOCUMENTS_SEGMENT = 'documents';

/**
 * The rules of a type, by the segment of the URL.
 *
 * @param slug Segment of the URL.
 * @returns The kind, `null` for a segment that is not one.
 */
export function kindOfSlug(slug: string | undefined): DocumentKind | null {
  return DOCUMENT_KINDS.find((kind) => kind.slug === slug) ?? null;
}

/**
 * The rules of a type, by the `type` of a document.
 *
 * @param type The `type` of a document (any text: a type the backoffice does not know gives `null`).
 */
export function kindOfType(type: string): DocumentKind | null {
  return DOCUMENT_KINDS.find((kind) => kind.type === type) ?? null;
}

/**
 * Router link of the list of a type, or of one of its documents.
 *
 * @param groupId The group.
 * @param kind The type.
 * @param documentId The document, omitted for the list.
 */
export function documentsRoute(groupId: string, kind: DocumentKind, documentId?: string): string[] {
  const base = ['/groups', groupId, DOCUMENTS_SEGMENT, kind.slug];
  return documentId === undefined ? base : [...base, documentId];
}

/** The filters a type of document accepts (the backend answers `422 notAllowed` to any other). */
export function filtersOf(kind: DocumentKind): readonly FilterName[] {
  return [...COMMON_FILTERS, ...kind.extraFilters];
}

/** The states of sending the list can be filtered by (`SEND_STATUSES` of the backend). */
export const SEND_STATUSES = [
  'notQueued',
  'queued',
  'takingCharge',
  'sent',
  'processingError',
  'rejected',
  'delivered',
  'notDelivered',
  'deliveryImpossible',
  'accepted',
  'refused',
  'effectiveDate',
] as const;

/** The states of sending that mean a failure. */
const FAILED_STATUSES: ReadonlySet<string> = new Set([
  'processingError',
  'rejected',
  'notDelivered',
  'deliveryImpossible',
  'refused',
  'validationError',
]);

/** The states of sending that mean the document reached its end well. */
const DONE_STATUSES: ReadonlySet<string> = new Set(['delivered', 'accepted', 'effectiveDate', 'manually']);

/** The states of sending the dictionary names; any other code is shown as it is. */
export const KNOWN_SEND_STATUSES: readonly string[] = [...SEND_STATUSES, 'validationError', 'manually'];

/**
 * Dictionary key of the text of a state of sending.
 *
 * @param status The state, `null` for a document with none.
 */
export function sendStatusKey(status: string | null): string {
  if (status === null) {
    return 'DOCUMENTS.SEND_STATUS.NONE';
  }
  return KNOWN_SEND_STATUSES.includes(status) ? `DOCUMENTS.SEND_STATUS.${status.toUpperCase()}` : 'DOCUMENTS.SEND_STATUS.OTHER';
}

/**
 * Tone of the badge of a state of sending: the word is always written, the color only helps.
 *
 * @param status The state, `null` for a document with none.
 */
export function sendStatusTone(status: string | null): BadgeTone {
  if (status === null || status === 'notQueued' || status === 'queued') {
    return 'neutral';
  }
  if (FAILED_STATUSES.has(status)) {
    return 'danger';
  }
  return DONE_STATUSES.has(status) ? 'success' : 'info';
}

/** The types of electronic document the list of invoices can be filtered by. */
export const ELECTRONIC_TYPES = [
  'TD01',
  'TD02',
  'TD03',
  'TD04',
  'TD05',
  'TD06',
  'TD07',
  'TD08',
  'TD09',
  'TD16',
  'TD17',
  'TD18',
  'TD19',
  'TD20',
  'TD21',
  'TD22',
  'TD23',
  'TD24',
  'TD25',
  'TD26',
  'TD27',
  'TD28',
  'TD29',
] as const;

/** The states of a customer order (`orderStatus`, 1 to 12). */
export const ORDER_STATUSES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/** The indicators of a row (the ones that do not apply to the type are `null`). */
export interface DocumentFlags {
  readonly hasCreditNote: boolean | null;
  readonly invoiced: boolean | null;
  readonly orderStatus: number | null;
  readonly downloaded: boolean | null;
  readonly movementCreated: boolean | null;
  readonly queueError: boolean | null;
}

/** One row of the list. */
export interface DocumentRow {
  readonly id: string;
  readonly type: string;
  readonly number: number | null;
  readonly prefixSuffix: string | null;
  readonly displayNumber: string | null;
  readonly date: string | null;
  readonly documentType: string | null;
  readonly company: { readonly id: string | null; readonly name: string | null };
  readonly placeId: string | null;
  readonly operator: { readonly id: string; readonly name: string } | null;
  readonly customer: { readonly id: string | null; readonly displayName: string | null } | null;
  readonly taxable: number;
  readonly tax: number;
  readonly total: number;
  readonly sendStatus: string | null;
  readonly flags: DocumentFlags;
}

/** A product line of the detail. */
export interface DocumentLine {
  readonly index: number;
  readonly productId: string | null;
  readonly code: string | null;
  readonly name: string | null;
  readonly quantity: number;
  readonly netPrice: number;
  readonly grossPrice: number;
  readonly taxRate: number;
  readonly taxNature: string | null;
  readonly discount: number;
  readonly netTotal: number;
  readonly grossTotal: number;
  readonly free: boolean;
  /** The product is a generic one in the catalog now: only then the description of the line is the user's and goes back in `name`. */
  readonly generic: boolean;
  /** The id of the tax rate of a free line, `null` for a product line and for a line that kept none. */
  readonly taxId: string | null;
  /** The identifier the client gave the line, `null` when it has none. */
  readonly timestampId: string | null;
  /** The lot the goods are of (groups with stock tracking); `null` for none. `id` is `null` for a lot that was not found. */
  readonly lot: { readonly id: string | null; readonly code: string | null; readonly expiry: string | null } | null;
  /** The serial numbers of the goods, an empty list for none. */
  readonly serials: readonly string[];
}

/** The totals of the detail. */
export interface DocumentTotals {
  readonly taxableWithoutDiscount: number;
  readonly taxable: number;
  readonly tax: number;
  readonly totalWithoutDiscount: number;
  readonly total: number;
  readonly adjustmentType: string | null;
  readonly discountPercentage: number;
  readonly discountValue: number;
}

/** The customer or the supplier of the document, as its copy says it. */
export interface DocumentCounterpart {
  readonly id: string | null;
  readonly displayName: string | null;
  readonly companyName: string | null;
  readonly name: string | null;
  readonly surname: string | null;
  readonly vatNumber: string | null;
  readonly companyTaxCode: string | null;
  readonly taxCode: string | null;
  readonly address: string | null;
  readonly postcode: string | null;
  readonly city: string | null;
  readonly countryCode: string | null;
  readonly recipientCode: string | null;
  readonly pec: string | null;
  readonly format: string | null;
}

/** The company that issued the document. */
export interface DocumentCompany {
  readonly id: string | null;
  readonly name: string | null;
  readonly vatNumber: string | null;
  readonly taxCode: string | null;
  readonly address: string | null;
  readonly postcode: string | null;
  readonly city: string | null;
}

/** A payment detail of the electronic invoice. */
export interface DocumentPayment {
  readonly beneficiary: string | null;
  readonly method: string | null;
  readonly dueDate: string | null;
  readonly amount: number | null;
  readonly iban: string | null;
}

/** The transport data of a delivery note or of an invoice. */
export interface DocumentTransport {
  readonly carrier: string | null;
  readonly means: string | null;
  readonly reason: string | null;
  readonly packages: number | null;
  readonly description: string | null;
  readonly grossWeight: number | null;
  readonly netWeight: number | null;
  readonly startedAt: string | null;
  readonly deliveredAt: string | null;
  readonly deliveryTerms: string | null;
  /** The transport in the shape of the body of a replacement (`transport`): absent keys are not filled in; `null` when nothing is. */
  readonly body: Readonly<Record<string, unknown>> | null;
}

/** A purchase order the invoice refers to. */
export interface DocumentPurchaseOrder {
  readonly reference: string | null;
  readonly date: string | null;
  readonly cup: string | null;
  readonly cig: string | null;
}

/** An anomaly of the format of the electronic invoice (or a problem of a passive file). */
export interface DocumentIssue {
  readonly field: string;
  readonly code: string;
  readonly severity: 'error' | 'warning';
  readonly message?: string;
}

/** The blocks of the electronic invoice and its anomalies. */
export interface DocumentXml {
  readonly paymentConditions: string | null;
  readonly payments: readonly DocumentPayment[];
  readonly transport: DocumentTransport | null;
  readonly purchaseOrders: readonly DocumentPurchaseOrder[];
  readonly splitPayment: boolean;
  readonly buildable: boolean | null;
  readonly issues: readonly DocumentIssue[] | null;
}

/** A link to another document. */
export interface DocumentLink {
  readonly id: string;
  readonly type: string;
  readonly number: number | null;
  readonly displayNumber: string | null;
  readonly date: string | null;
}

/** What an invoice was made from, by id. */
export interface DocumentGathered {
  readonly fromDocumentId: string | null;
  readonly deliveryIds: readonly string[];
  readonly saleIds: readonly string[];
}

/** The links of the document with the others and with its sale. */
export interface DocumentLinks {
  readonly fromDocument: DocumentLink | null;
  readonly creditNotes: readonly DocumentLink[];
  readonly saleId: string | null;
  readonly invoiceId: string | null;
  readonly gathered: DocumentGathered;
}

/** The state of sending of a fiscal document. */
export interface DocumentSend {
  readonly status: string | null;
  readonly progressive: string | null;
  readonly lastError: { readonly code: string | null; readonly message: string | null } | null;
}

/** What the user may do with a fiscal document as it is now. */
export interface DocumentActions {
  readonly resend: boolean;
  readonly edit: boolean;
  readonly manual: boolean;
  /** A supplier order may be exported to the Logista file (at least one line has a code). */
  readonly logistaExport?: boolean;
  /** A supplier order may be loaded into the warehouse. */
  readonly stockLoad?: boolean;
}

/** What the detail of a passive invoice adds. */
export interface DocumentPassive {
  readonly supplierNumber: string | null;
  readonly kind: 'xml' | 'p7m' | null;
  readonly signature: 'none' | 'notVerified' | null;
  readonly documentType: string | null;
  readonly stockLoaded: boolean;
  readonly supplierCreatedId: string | null;
  readonly matches: readonly { readonly line: number; readonly productId: string | null; readonly by: string | null }[];
  readonly issues: readonly DocumentIssue[];
  readonly hasFile: boolean;
}

/** What a credit note made here took back, in the shape of the body of a replacement (`creditLines`, `loadStock`). */
export interface DocumentCredit {
  /** `index` is the position of the line in the invoice (the `index` of its detail), `qt` the quantity credited. */
  readonly lines: readonly { readonly index: number; readonly qt: number; readonly serials?: readonly string[] }[];
  readonly loadStock: boolean;
}

/** The other choices of the body of a replacement the detail gives back (`null` where the type has none). */
export interface DocumentEdit {
  readonly customerType: 'private' | 'company' | null;
  readonly priceListId: string | null;
  readonly storageId: string | null;
  readonly warehouseRuleId: string | null;
  readonly useLoadMeasureUnit: boolean | null;
}

/** A document as `GET …/documents/{id}` shows it. */
export interface DocumentDetail {
  readonly id: string;
  readonly type: string;
  readonly number: number | null;
  readonly prefixSuffix: string | null;
  readonly displayNumber: string | null;
  readonly date: string | null;
  readonly documentType: string | null;
  readonly placeId: string | null;
  readonly operator: { readonly id: string; readonly name: string } | null;
  readonly company: DocumentCompany;
  readonly counterpart: DocumentCounterpart | null;
  readonly lines: readonly DocumentLine[];
  readonly linesTruncated: boolean;
  readonly totals: DocumentTotals;
  readonly xml: DocumentXml;
  readonly note: string | null;
  readonly links: DocumentLinks;
  readonly send: DocumentSend | null;
  readonly actions: DocumentActions | null;
  readonly flags: DocumentFlags;
  readonly passive: DocumentPassive | null;
  /** What a credit note made here took back; `null` for any other document and for a credit note of the legacy. */
  readonly credit: DocumentCredit | null;
  readonly edit: DocumentEdit;
}

/** A row of the VAT summary, calculated from the lines of the detail. */
export interface VatRow {
  readonly taxRate: number;
  readonly taxNature: string | null;
  readonly taxable: number;
  readonly tax: number;
}

/** An amount rounded to two decimals, with no negative zero. */
const rounded = (value: number): number => Math.round(value * 100) / 100 + 0;

/**
 * The VAT summary of a document, by rate and nature, from its lines (the detail has no summary of
 * its own). A discount or a surcharge on the whole document is not in it: the totals say it.
 *
 * @param lines The lines of the detail.
 */
export function vatSummary(lines: readonly DocumentLine[]): VatRow[] {
  const rows = new Map<string, { taxRate: number; taxNature: string | null; taxable: number; tax: number }>();
  for (const line of lines) {
    const key = `${String(line.taxRate)}|${line.taxNature ?? ''}`;
    const row = rows.get(key) ?? { taxRate: line.taxRate, taxNature: line.taxNature, taxable: 0, tax: 0 };
    row.taxable += line.netTotal;
    row.tax += line.grossTotal - line.netTotal;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map((row) => ({ ...row, taxable: rounded(row.taxable), tax: rounded(row.tax) }))
    .sort((a, b) => a.taxRate - b.taxRate || (a.taxNature ?? '').localeCompare(b.taxNature ?? ''));
}

/** The kinds of action the detail offers, each with its own confirmation. */
export const DOCUMENT_ACTIONS = ['resend', 'manual', 'reset', 'delete'] as const;

/** An action of the detail that asks for a confirmation. */
export type DocumentAction = (typeof DOCUMENT_ACTIONS)[number];

/** The actions the detail offers for a document, from its type, its state and the permissions. */
export function availableActions(detail: DocumentDetail, canWrite: boolean): readonly DocumentAction[] {
  const kind = kindOfType(detail.type);
  if (!canWrite || kind === null) {
    return [];
  }
  const actions: DocumentAction[] = [];
  if (detail.actions?.resend === true) {
    actions.push('resend');
  }
  if (detail.actions?.manual === true) {
    actions.push('manual');
  }
  if (kind.resettable && detail.flags.invoiced === true) {
    actions.push('reset');
  }
  const loaded = detail.flags.movementCreated === true;
  if (kind.deletable && detail.flags.invoiced !== true && !loaded) {
    actions.push('delete');
  }
  return actions;
}

/** Whether a text is the hexadecimal id of a record. */
export const OBJECT_ID = /^[0-9a-f]{24}$/;
