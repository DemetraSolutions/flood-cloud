import { DocumentDetail, DocumentKind } from '../documents.types';
import { EditorRules, MAX_LINES } from './editor-rules';
import { GroupTaxRate } from './editor.types';
import { isLotTracked, serialsIssue, serialsOf, Tracking } from '../lot-serials';

/** One line of the form. Every field is the text the user typed; the server reads it and calculates. */
export interface LineModel {
  /** Identity of the line in the form (stable while lines are added and removed). */
  readonly key: number;
  /** The product of the catalog, `''` for a free line. */
  productId: string;
  /** What the line is called: the name of the product found, shown beside the search. */
  label: string;
  /** The description of a free line. */
  name: string;
  qt: string;
  /** The unit price the user typed, `''` for the one of the price list. */
  price: string;
  /** Whether `price` is without tax (`net`) or with it (`gross`): the other one is shown from the preview. */
  priceKind: 'net' | 'gross';
  discount: string;
  /** The tax rate of a free line (a product has its own). */
  taxId: string;
  /** The product is a generic one in the catalog: its description (`name`) is the user's and is sent. */
  generic: boolean;
  /** The identifier the line was given (edit only), sent back as it is; `''` for none. */
  timestampId: string;
  /** The lot the goods of a tracked product are of, `''` lets the warehouse choose (stock tracking only). */
  lotId: string;
  /** The serial numbers of the goods of a product tracked by serial number: one for each piece. */
  serials: string[];
}

/** One payment of the form. */
export interface PaymentModel {
  readonly key: number;
  method: string;
  dueDate: string;
  amount: string;
  iban: string;
}

/** A line of the invoice a credit note can take back. */
export interface CreditRow {
  /** The position of the line in the invoice. */
  readonly index: number;
  selected: boolean;
  qt: string;
  /** The serial numbers taken back; none leaves the choice to the server (all the ones left). */
  serials: string[];
}

/**
 * The instants of a transport as the document being changed has them. The form shows them in the
 * time zone of the user (minutes); when the user does not change one, the stored instant is sent back as it was.
 */
export interface TransportKept {
  pickupAt?: string;
  deliveredAt?: string;
}

/** The whole form of a document: flat, one text (or flag) per field, so each is a control of the Signal Form. */
export interface EditorModel {
  companyId: string;
  placeId: string;
  contactId: string;
  /** `YYYY-MM-DD`. */
  date: string;
  prefixSuffix: string;
  /** The number the user wants (edit only); `''` keeps the one of the document. */
  number: string;
  documentType: string;
  orderStatus: string;
  lines: LineModel[];
  adjustment: '' | 'discount' | 'surcharge';
  adjustmentValue: string;
  paymentConditions: string;
  payments: PaymentModel[];
  /** `''` lets the server decide from the customer, `yes` and `no` force it. */
  splitPayment: '' | 'yes' | 'no';
  notes: string;
  storageId: string;
  warehouseRuleId: string;
  loadStock: boolean;
  useLoadMeasureUnit: boolean;
  /** How the customer is treated, kept from the document being changed (`''` lets the server decide). */
  customerType: '' | 'private' | 'company';
  /** The price list of the document being changed (`''` for the default one). */
  priceListId: string;
  /** The company name of the carrier. */
  carrier: string;
  /** Country code of the VAT identification of the carrier (two capital letters). */
  carrierCountry: string;
  /** Number of the VAT identification of the carrier (needs the country code). */
  carrierVat: string;
  carrierTaxCode: string;
  carrierFirstName: string;
  carrierLastName: string;
  carrierTitle: string;
  carrierEori: string;
  carrierLicense: string;
  weightUnit: string;
  /** `YYYY-MM-DDTHH:mm` in the time zone of the user. */
  pickupAt: string;
  /** `YYYY-MM-DDTHH:mm` in the time zone of the user. */
  deliveredAt: string;
  deliveryStreet: string;
  deliveryStreetNumber: string;
  deliveryPostcode: string;
  deliveryCity: string;
  deliveryProvince: string;
  deliveryCountry: string;
  /** The instants the transport of the document being changed has, sent back when the form does not change them. */
  transportKept: TransportKept;
  means: string;
  reason: string;
  packages: string;
  transportDescription: string;
  grossWeight: string;
  netWeight: string;
  startDate: string;
  deliveryTerms: string;
  poReference: string;
  poDate: string;
  poCup: string;
  poCig: string;
  creditMode: 'total' | 'partial';
  credit: CreditRow[];
}

/** What the invoice is made from, by the field of the request that names it. */
export interface EditorSource {
  readonly field: 'fromDocumentId' | 'deliveryIds' | 'saleIds';
  readonly ids: readonly string[];
}

/** What the body of a request depends on besides the form. */
export interface BodyContext {
  readonly kind: DocumentKind;
  readonly rules: EditorRules;
  /** The group has the warehouse module: only then the warehouse is sent. */
  readonly warehouse: boolean;
  /** What an invoice is made from (a new invoice only). */
  readonly source: EditorSource | null;
  /** The invoice a credit note corrects. */
  readonly creditFrom: string | null;
  /** The lines are the server's: an invoice of delivery notes (`TD24`), new or being changed. */
  readonly gathers: boolean;
  /** The document being changed: the date and the number it has. */
  readonly original: { readonly date: string | null; readonly number: string } | null;
  /**
   * How the products of the lines are tracked, by id, when the group tracks the stock and the type moves it
   * (`null`: the lot and the serial numbers are not sent). A product not in the map is not known yet.
   */
  readonly tracking?: ReadonlyMap<string, Tracking> | null;
}

/** The number of a text typed by the user: dot or comma as the decimal mark, no sign, no thousands separator. */
export function parseDecimal(text: string): number | null {
  const value = text.trim().replace(',', '.');
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) : null;
}

/** The problem of a numeric field: `required`, `format` (not a number), `minimum` (below the lower limit) or `maximum`. */
export function numberIssue(text: string, limits: { readonly min: number; readonly max: number; readonly required: boolean; readonly exclusiveMin?: boolean }): string | undefined {
  if (text.trim() === '') {
    return limits.required ? 'required' : undefined;
  }
  const value = parseDecimal(text);
  if (value === null) {
    return 'format';
  }
  if (value < limits.min || (limits.exclusiveMin === true && value === limits.min)) {
    return 'minimum';
  }
  return value > limits.max ? 'maximum' : undefined;
}

/** The problem of an optional text field: `minLength`, `maxLength` or `pattern` (empty is fine), `undefined` when it is right. */
export function textIssue(text: string, limits: { readonly min?: number; readonly max: number; readonly pattern?: RegExp }): string | undefined {
  const value = text.trim();
  if (value === '') {
    return undefined;
  }
  if (limits.min !== undefined && value.length < limits.min) {
    return 'minLength';
  }
  if (value.length > limits.max) {
    return 'maxLength';
  }
  return limits.pattern !== undefined && !limits.pattern.test(value) ? 'pattern' : undefined;
}

/** Whether a text is a calendar day `YYYY-MM-DD`. */
export function isDay(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) {
    return false;
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().startsWith(text);
}

/**
 * The day of an instant, in the time zone of the browser (the day the user sees).
 *
 * @param value ISO instant or date, `null` for none.
 * @returns `YYYY-MM-DD`, `''` for a missing or invalid value.
 */
export function dayOfInstant(value: string | null): string {
  if (value === null || Number.isNaN(Date.parse(value))) {
    return '';
  }
  const date = new Date(value);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Whether a text is a local date and time `YYYY-MM-DDTHH:mm` (the value of a `datetime-local` field). */
export function isLocalInstant(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(text) && isDay(text.slice(0, 10));
}

/**
 * An instant as the form shows it: date and time (minutes) in the time zone of the browser.
 *
 * @param value ISO instant, `''` for none.
 * @returns `YYYY-MM-DDTHH:mm`, `''` for a missing or invalid value.
 */
export function localInstant(value: string): string {
  if (value === '' || Number.isNaN(Date.parse(value))) {
    return '';
  }
  const date = new Date(value);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${dayOfInstant(value)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The instant a local date and time of the form stands for: the stored one when the user did not change it, else the ISO instant. */
function instantBody(text: string, kept: string | undefined): string | undefined {
  if (!isLocalInstant(text)) {
    return undefined;
  }
  return kept !== undefined && localInstant(kept) === text ? kept : new Date(text).toISOString();
}

/** Decimals of a quantity (the server keeps six). */
const QUANTITY_DECIMALS = 6;

/** A number as text with at most six decimals and no trailing zeros. */
function quantityText(value: number): string {
  return String(Number(value.toFixed(QUANTITY_DECIMALS)));
}

/**
 * The quantity in the unit of load of a quantity in sale units (an aid of the form: the server calculates the one it keeps).
 *
 * @param quantity What the user typed.
 * @param ratio How many sale units make one load unit.
 * @returns The text of the quantity of load, `''` when `quantity` is not a number.
 */
export function loadQuantityOf(quantity: string, ratio: number): string {
  const value = parseDecimal(quantity);
  return value === null ? '' : quantityText(value / ratio);
}

/**
 * The quantity in sale units of a quantity in the unit of load.
 *
 * @param load What the user typed.
 * @param ratio How many sale units make one load unit.
 * @returns The text of the quantity, `null` when `load` is not a number (the quantity is left as it is).
 */
export function quantityOfLoad(load: string, ratio: number): string | null {
  const value = parseDecimal(load);
  return value === null ? null : quantityText(value * ratio);
}

/** A line with nothing in it. */
export function newLine(key: number): LineModel {
  return { key, productId: '', label: '', name: '', qt: '1', price: '', priceKind: 'net', discount: '', taxId: '', generic: false, timestampId: '', lotId: '', serials: [] };
}

/** A payment with nothing in it. */
export function newPayment(key: number): PaymentModel {
  return { key, method: 'MP05', dueDate: '', amount: '', iban: '' };
}

/**
 * The form of a new document of a type.
 *
 * @param rules The rules of the type.
 * @param today The day of the document (`YYYY-MM-DD`).
 * @param key The key of the first line.
 */
export function emptyModel(rules: EditorRules, today: string, key: number): EditorModel {
  return {
    companyId: '',
    placeId: '',
    contactId: '',
    date: today,
    prefixSuffix: '',
    number: '',
    documentType: 'TD01',
    orderStatus: '1',
    lines: [newLine(key)],
    adjustment: '',
    adjustmentValue: '',
    paymentConditions: rules.payments === null ? '' : 'TP02',
    payments: [],
    splitPayment: '',
    notes: '',
    storageId: '',
    warehouseRuleId: '',
    loadStock: true,
    useLoadMeasureUnit: false,
    customerType: '',
    priceListId: '',
    carrier: '',
    carrierCountry: '',
    carrierVat: '',
    carrierTaxCode: '',
    carrierFirstName: '',
    carrierLastName: '',
    carrierTitle: '',
    carrierEori: '',
    carrierLicense: '',
    weightUnit: '',
    pickupAt: '',
    deliveredAt: '',
    deliveryStreet: '',
    deliveryStreetNumber: '',
    deliveryPostcode: '',
    deliveryCity: '',
    deliveryProvince: '',
    deliveryCountry: '',
    transportKept: {},
    means: '',
    reason: '',
    packages: '',
    transportDescription: '',
    grossWeight: '',
    netWeight: '',
    startDate: '',
    deliveryTerms: '',
    poReference: '',
    poDate: '',
    poCup: '',
    poCig: '',
    creditMode: 'total',
    credit: [],
  };
}

/** The text of a value of the transport body (`''` for an absent one). */
function textOf(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

/** A value that is an object (not an array), `null` for anything else. */
function objectOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** How a document read becomes the form: to change it (`edit`) or to make another one from it (`convert`). */
export type PrefillMode = 'edit' | 'convert';

/**
 * The form of a document that was read: the document being changed, or the estimate or pro forma
 * an invoice is made from. Product lines keep the price and the discount the document had (they
 * are sent as explicit, so a change of the price list does not move a document that was issued);
 * a free line finds its tax rate among the ones of the group by rate and nature.
 *
 * @param detail The document.
 * @param mode `edit` keeps the number, the sectional and the day; `convert` starts from today with the numbering of the new type.
 * @param today The day of a converted document.
 * @param taxes The tax rates of the group.
 * @param nextKey Gives the key of each new line or payment.
 */
export function modelFromDetail(
  detail: DocumentDetail,
  mode: PrefillMode,
  today: string,
  taxes: readonly GroupTaxRate[],
  rules: EditorRules,
  nextKey: () => number,
): EditorModel {
  const base = emptyModel(rules, today, 0);
  const transport = detail.xml.transport?.body ?? null;
  const carrier = objectOf(transport?.['carrier']);
  const address = objectOf(transport?.['deliveryAddress']);
  const pickupAt = textOf(transport?.['pickupAt']);
  const deliveredAt = textOf(transport?.['deliveredAt']);
  const order = detail.xml.purchaseOrders[0];
  const adjusted = detail.totals.adjustmentType !== null && detail.totals.discountPercentage > 0;
  const edit = mode === 'edit';
  return {
    ...base,
    companyId: detail.company.id ?? '',
    placeId: detail.placeId ?? '',
    contactId: detail.counterpart?.id ?? '',
    date: edit ? dayOfInstant(detail.date) : today,
    prefixSuffix: edit ? (detail.prefixSuffix ?? '') : '',
    number: edit ? (detail.number === null ? '' : String(detail.number)) : '',
    documentType: edit ? (detail.documentType ?? 'TD01') : 'TD01',
    orderStatus: String(detail.flags.orderStatus ?? 1),
    lines: detail.lines.map((line) => ({
      key: nextKey(),
      productId: line.productId ?? '',
      label: line.name ?? line.code ?? '',
      name: line.productId === null || line.generic ? (line.name ?? '') : '',
      qt: String(line.quantity),
      price: String(line.netPrice),
      priceKind: 'net',
      discount: line.discount === 0 ? '' : String(line.discount),
      taxId: line.productId === null ? (line.taxId ?? taxes.find((tax) => tax.rate === line.taxRate && (line.taxNature === null || tax.vatNature === line.taxNature))?.id ?? '') : '',
      generic: line.generic,
      timestampId: edit ? (line.timestampId ?? '') : '',
      lotId: edit ? (line.lot?.id ?? '') : '',
      serials: edit ? [...line.serials] : [],
    })),
    adjustment: adjusted ? (detail.totals.adjustmentType as 'discount' | 'surcharge') : '',
    adjustmentValue: adjusted ? String(detail.totals.discountPercentage) : '',
    paymentConditions: detail.xml.paymentConditions ?? base.paymentConditions,
    payments: detail.xml.payments.map((payment) => ({
      key: nextKey(),
      method: payment.method ?? 'MP05',
      dueDate: payment.dueDate === null ? '' : payment.dueDate.slice(0, 10),
      amount: payment.amount === null ? '' : String(payment.amount),
      iban: payment.iban ?? '',
    })),
    splitPayment: detail.xml.splitPayment ? 'yes' : '',
    notes: detail.note ?? '',
    customerType: edit ? (detail.edit.customerType ?? '') : '',
    priceListId: edit ? (detail.edit.priceListId ?? '') : '',
    carrier: textOf(carrier?.['companyName']),
    carrierCountry: textOf(carrier?.['countryCode']),
    carrierVat: textOf(carrier?.['vatNumber']),
    carrierTaxCode: textOf(carrier?.['taxCode']),
    carrierFirstName: textOf(carrier?.['firstName']),
    carrierLastName: textOf(carrier?.['lastName']),
    carrierTitle: textOf(carrier?.['title']),
    carrierEori: textOf(carrier?.['eori']),
    carrierLicense: textOf(carrier?.['licenseNumber']),
    weightUnit: textOf(transport?.['weightUnit']),
    pickupAt: localInstant(pickupAt),
    deliveredAt: localInstant(deliveredAt),
    deliveryStreet: textOf(address?.['street']),
    deliveryStreetNumber: textOf(address?.['streetNumber']),
    deliveryPostcode: textOf(address?.['postcode']),
    deliveryCity: textOf(address?.['city']),
    deliveryProvince: textOf(address?.['province']),
    deliveryCountry: textOf(address?.['country']),
    transportKept: { ...(pickupAt === '' ? {} : { pickupAt }), ...(deliveredAt === '' ? {} : { deliveredAt }) },
    means: textOf(transport?.['means']),
    reason: textOf(transport?.['reason']),
    packages: textOf(transport?.['packages']),
    transportDescription: textOf(transport?.['description']),
    grossWeight: textOf(transport?.['grossWeight']),
    netWeight: textOf(transport?.['netWeight']),
    startDate: textOf(transport?.['startDate']),
    deliveryTerms: textOf(transport?.['deliveryTerms']),
    storageId: edit ? (detail.edit.storageId ?? '') : '',
    warehouseRuleId: edit ? (detail.edit.warehouseRuleId ?? '') : '',
    useLoadMeasureUnit: edit && detail.edit.useLoadMeasureUnit === true,
    poReference: order?.reference ?? '',
    poDate: order?.date === null || order?.date === undefined ? '' : order.date.slice(0, 10),
    poCup: order?.cup ?? '',
    poCig: order?.cig ?? '',
  };
}

/** Whether a line is complete enough to be calculated by the server. */
export function lineReady(line: LineModel): boolean {
  const priced = numberIssue(line.price, { min: 0, max: 1_000_000, required: line.productId === '' }) === undefined;
  const free = line.productId === '' ? line.name.trim() !== '' && line.taxId !== '' : true;
  return numberIssue(line.qt, { min: 0, max: 1_000_000, required: true, exclusiveMin: true }) === undefined && priced && free && numberIssue(line.discount, { min: 0, max: 100, required: false }) === undefined && serialsIssue(line.serials) === undefined;
}

/** The lines of a credit note the user takes back, as the request names them. */
export function creditLinesOf(model: EditorModel): { index: number; qt: number; serials?: string[] }[] {
  return model.credit
    .filter((row) => row.selected)
    .map((row) => {
      const serials = serialsOf(row.serials);
      return { index: row.index, qt: parseDecimal(row.qt) ?? 0, ...(serials.length === 0 ? {} : { serials }) };
    });
}

/**
 * Whether the form has what the preview needs: the company, the store, the day, the customer where
 * it is required and every line complete. Until then there is nothing to calculate (the form says
 * what is missing on its own fields).
 */
export function previewReady(model: EditorModel, ctx: BodyContext): boolean {
  if (model.companyId === '' || model.placeId === '' || !isDay(model.date)) {
    return false;
  }
  if (ctx.creditFrom !== null) {
    return model.creditMode === 'total' || (model.credit.some((row) => row.selected) && model.credit.filter((row) => row.selected).every((row) => numberIssue(row.qt, { min: 0, max: 1_000_000, required: true, exclusiveMin: true }) === undefined && serialsIssue(row.serials) === undefined));
  }
  if (ctx.rules.contactRequired && model.contactId === '') {
    return false;
  }
  return ctx.gathers || (model.lines.length > 0 && model.lines.length <= MAX_LINES && model.lines.every(lineReady));
}

/** The line of a request. */
function lineBody(line: LineModel, tracking: ReadonlyMap<string, Tracking> | null): Record<string, unknown> {
  const price = parseDecimal(line.price);
  const discount = parseDecimal(line.discount);
  const kind = tracking?.get(line.productId);
  const serials = serialsOf(line.serials);
  return {
    ...(tracking !== null && line.productId !== '' && line.lotId !== '' && (kind === undefined || isLotTracked(kind)) ? { lotId: line.lotId } : {}),
    ...(tracking !== null && line.productId !== '' && serials.length > 0 && (kind === undefined || kind === 'serial') ? { serials } : {}),
    ...(line.productId === '' ? { name: line.name.trim(), taxId: line.taxId } : { productId: line.productId }),
    ...(line.generic && line.productId !== '' && line.name.trim() !== '' ? { name: line.name.trim() } : {}),
    ...(line.timestampId === '' ? {} : { timestampId: line.timestampId }),
    qt: parseDecimal(line.qt),
    ...(price === null ? {} : { [line.priceKind]: price }),
    ...(discount === null ? {} : { discount }),
  };
}

/** The transport block of a request, `null` when nothing is filled in. */
function transportBody(model: EditorModel): Record<string, unknown> | null {
  const text = (value: string): string | undefined => (value.trim() === '' ? undefined : value.trim());
  const upper = (value: string): string | undefined => text(value)?.toUpperCase();
  const decimal = (value: string): number | undefined => parseDecimal(value) ?? undefined;
  /** The object of the given fields, `undefined` when none is filled in. */
  const group = (fields: Record<string, string | undefined>): Record<string, unknown> | undefined => {
    const filled = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
    return Object.keys(filled).length === 0 ? undefined : filled;
  };
  const fields: Record<string, unknown> = {
    carrier: group({
      countryCode: upper(model.carrierCountry),
      vatNumber: text(model.carrierVat),
      taxCode: upper(model.carrierTaxCode),
      companyName: text(model.carrier),
      firstName: text(model.carrierFirstName),
      lastName: text(model.carrierLastName),
      title: text(model.carrierTitle),
      eori: text(model.carrierEori),
      licenseNumber: text(model.carrierLicense),
    }),
    means: text(model.means),
    reason: text(model.reason),
    packages: parseDecimal(model.packages) ?? undefined,
    description: text(model.transportDescription),
    weightUnit: text(model.weightUnit),
    grossWeight: decimal(model.grossWeight),
    netWeight: decimal(model.netWeight),
    pickupAt: instantBody(model.pickupAt, model.transportKept.pickupAt),
    startDate: text(model.startDate),
    deliveryTerms: text(model.deliveryTerms),
    deliveryAddress: group({
      street: text(model.deliveryStreet),
      streetNumber: text(model.deliveryStreetNumber),
      postcode: text(model.deliveryPostcode),
      city: text(model.deliveryCity),
      province: upper(model.deliveryProvince),
      country: upper(model.deliveryCountry),
    }),
    deliveredAt: instantBody(model.deliveredAt, model.transportKept.deliveredAt),
  };
  const filled = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  return Object.keys(filled).length === 0 ? null : filled;
}

/** The payments block of a request, `null` when there is none. */
function paymentsBody(model: EditorModel): Record<string, unknown> | null {
  if (model.payments.length === 0) {
    return null;
  }
  return {
    conditions: model.paymentConditions,
    details: model.payments.map((payment) => ({
      method: payment.method,
      ...(isDay(payment.dueDate) ? { dueDate: payment.dueDate } : {}),
      ...(parseDecimal(payment.amount) === null ? {} : { amount: parseDecimal(payment.amount) }),
      ...(payment.iban.trim() === '' ? {} : { iban: payment.iban.trim() }),
    })),
  };
}

/**
 * The body of the preview, of the creation and of the replacement of a document. It carries only
 * the blocks the type has (the server answers `422 notAllowed` to any other), the lines as the user
 * wrote them (never a total or a tax amount: the server calculates them) and, for an invoice made
 * of delivery notes or a credit note of an invoice, none of what the server copies.
 *
 * @param model The form.
 * @param ctx The type, what it is made from and the document being changed.
 * @param withNumber Whether the number the user typed goes (the replacement only).
 */
export function buildBody(model: EditorModel, ctx: BodyContext, withNumber: boolean): Record<string, unknown> {
  const { rules } = ctx;
  const original = ctx.original;
  const date = original !== null && original.date !== null && dayOfInstant(original.date) === model.date ? original.date : `${model.date}T12:00:00.000Z`;
  const body: Record<string, unknown> = { type: ctx.kind.type, companyId: model.companyId, placeId: model.placeId, date };
  if (model.prefixSuffix !== '') {
    body['prefixSuffix'] = model.prefixSuffix;
  }
  if (withNumber && original !== null && model.number.trim() !== '' && model.number.trim() !== original.number) {
    body['number'] = parseDecimal(model.number);
  }
  if (model.notes.trim() !== '') {
    body['notes'] = model.notes.trim();
  }
  if (ctx.creditFrom !== null) {
    body['fromDocumentId'] = ctx.creditFrom;
    if (model.creditMode === 'partial') {
      body['creditLines'] = creditLinesOf(model);
    }
    if (ctx.warehouse) {
      body['loadStock'] = model.loadStock;
    }
    return body;
  }
  if (model.contactId !== '') {
    body['contactId'] = model.contactId;
  }
  if (model.customerType !== '') {
    body['customerType'] = model.customerType;
  }
  if (model.priceListId !== '' && !ctx.gathers) {
    body['priceListId'] = model.priceListId;
  }
  if (ctx.source !== null) {
    body[ctx.source.field] = ctx.source.field === 'fromDocumentId' ? ctx.source.ids[0] : [...ctx.source.ids];
  }
  if (!ctx.gathers) {
    body['lines'] = model.lines.map((line) => lineBody(line, ctx.tracking ?? null));
    const value = parseDecimal(model.adjustmentValue);
    if (rules.adjustment && model.adjustment !== '' && value !== null && value > 0) {
      body[model.adjustment === 'discount' ? 'discountPercentage' : 'surchargePercentage'] = value;
    }
  }
  if (rules.documentType) {
    body['documentType'] = ctx.gathers ? 'TD24' : model.documentType;
  }
  if (rules.splitPayment && model.splitPayment !== '') {
    body['splitPayment'] = model.splitPayment === 'yes';
  }
  const payments = rules.payments === null ? null : paymentsBody(model);
  if (payments !== null) {
    body['payments'] = payments;
  }
  const transport = rules.transport ? transportBody(model) : null;
  if (transport !== null) {
    body['transport'] = transport;
  }
  if (rules.purchaseOrder && model.poReference.trim() !== '') {
    body['purchaseOrder'] = {
      reference: model.poReference.trim(),
      ...(isDay(model.poDate) ? { date: model.poDate } : {}),
      ...(model.poCup.trim() === '' ? {} : { cup: model.poCup.trim() }),
      ...(model.poCig.trim() === '' ? {} : { cig: model.poCig.trim() }),
    };
  }
  if (rules.orderStatus) {
    body['orderStatus'] = parseDecimal(model.orderStatus);
  }
  if (rules.loadUnit) {
    body['useLoadMeasureUnit'] = model.useLoadMeasureUnit;
  }
  // A supplier order has no warehouse section in the form, but the warehouse and the rule it has are sent back as they were read.
  if (rules.warehouse === null ? ctx.kind.type === 'order' : ctx.warehouse) {
    if (model.storageId !== '') {
      body['storageId'] = model.storageId;
    }
    if (model.warehouseRuleId !== '') {
      body['warehouseRuleId'] = model.warehouseRuleId;
    }
  }
  if (ctx.warehouse && rules.warehouse !== null && ctx.kind.type === 'credit-note') {
    body['loadStock'] = model.loadStock;
  }
  return body;
}

/**
 * Where a field named by the server is in the form: `lines.N.net` is the price of the line N, `payments.details.N.iban` the IBAN of the payment N, and so on.
 *
 * @param field The `field` of an error detail of the server.
 * @param selected The positions (in the form) of the lines of a credit note that are in the request, in the order of the request.
 * @returns The path in the form model, `null` when the form has no such field.
 */
export function formPath(field: string, selected: readonly number[]): string | null {
  const parts = field.split('.');
  const [head, index, leaf] = parts;
  if (head === 'lines' && index !== undefined) {
    const names: Record<string, string> = { qt: 'qt', net: 'price', gross: 'price', price: 'price', discount: 'discount', taxId: 'taxId', name: 'name', productId: 'label', lotId: 'lotId', lots: 'lotId', serials: 'serials' };
    return leaf !== undefined && Object.hasOwn(names, leaf) ? `lines.${index}.${names[leaf]}` : `lines.${index}`;
  }
  if (head === 'payments' && parts[1] === 'details' && parts[2] !== undefined) {
    return parts[3] === undefined ? `payments.${parts[2]}` : `payments.${parts[2]}.${parts[3]}`;
  }
  if (head === 'creditLines' && index !== undefined) {
    const row = selected[Number(index)];
    return row === undefined ? null : `credit.${String(row)}.${parts[2] === 'serials' ? 'serials' : 'qt'}`;
  }
  const direct: Record<string, string> = {
    companyId: 'companyId',
    placeId: 'placeId',
    contactId: 'contactId',
    date: 'date',
    prefixSuffix: 'prefixSuffix',
    number: 'number',
    documentType: 'documentType',
    orderStatus: 'orderStatus',
    notes: 'notes',
    splitPayment: 'splitPayment',
    storageId: 'storageId',
    warehouseRuleId: 'warehouseRuleId',
    discountPercentage: 'adjustmentValue',
    surchargePercentage: 'adjustmentValue',
  };
  if (Object.hasOwn(direct, field)) {
    return direct[field];
  }
  const blocks: Record<string, Record<string, string>> = {
    transport: {
      'carrier.companyName': 'carrier',
      'carrier.countryCode': 'carrierCountry',
      'carrier.vatNumber': 'carrierVat',
      'carrier.taxCode': 'carrierTaxCode',
      'carrier.firstName': 'carrierFirstName',
      'carrier.lastName': 'carrierLastName',
      'carrier.title': 'carrierTitle',
      'carrier.eori': 'carrierEori',
      'carrier.licenseNumber': 'carrierLicense',
      means: 'means',
      reason: 'reason',
      packages: 'packages',
      description: 'transportDescription',
      weightUnit: 'weightUnit',
      grossWeight: 'grossWeight',
      netWeight: 'netWeight',
      pickupAt: 'pickupAt',
      startDate: 'startDate',
      deliveryTerms: 'deliveryTerms',
      'deliveryAddress.street': 'deliveryStreet',
      'deliveryAddress.streetNumber': 'deliveryStreetNumber',
      'deliveryAddress.postcode': 'deliveryPostcode',
      'deliveryAddress.city': 'deliveryCity',
      'deliveryAddress.province': 'deliveryProvince',
      'deliveryAddress.country': 'deliveryCountry',
      deliveredAt: 'deliveredAt',
    },
    purchaseOrder: { reference: 'poReference', date: 'poDate', cup: 'poCup', cig: 'poCig' },
  };
  const block = blocks[head];
  const leafPath = parts.slice(1).join('.');
  return block !== undefined && Object.hasOwn(block, leafPath) ? block[leafPath] : null;
}
