import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';

/** Ids of the fixture, as hex text. */
export const IDS = {
  groupA: 'a'.repeat(24),
  groupB: 'b'.repeat(24),
  groupC: 'cc'.repeat(12),
  place1: '1'.repeat(24),
  place2: '2'.repeat(24),
  place3: '3'.repeat(24),
  place4: '4'.repeat(24),
  place5: '5'.repeat(24),
  company1: 'c1'.repeat(12),
  company2: 'c2'.repeat(12),
  pizza: 'e1'.repeat(12),
  beer: 'e2'.repeat(12),
  catRoot: 'f1'.repeat(12),
  catSub: 'f2'.repeat(12),
  catDrinks: 'f3'.repeat(12),
  catPlain: 'f4'.repeat(12),
  catMonopolyToo: 'f5'.repeat(12),
  catEmptyTgm: 'f6'.repeat(12),
  user1: 'd1'.repeat(12),
  user2: 'd2'.repeat(12),
  waiter1: '91'.repeat(12),
  waiter2: '92'.repeat(12),
  customerAcme: '81'.repeat(12),
  customerMario: '82'.repeat(12),
  customerHidden: '83'.repeat(12),
} as const;

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);
const round2 = (value: number): number => Math.round(value * 100) / 100;

/** A line of a sale in the shape the backend writes (`reduceLine`). */
export function line(options: { id?: string; code: string; name?: Document | string; qt: number; taxed: number; discount?: number; tax?: number; categories?: string[]; sentBy?: string; department?: string; costs?: boolean; fee?: number }): Document {
  const product: Document = {
    ...(options.id === undefined ? {} : { _id: oid(options.id) }),
    freeProduct: options.id === undefined,
    code: options.code,
    name: options.name ?? { it: options.code },
    type: 'product',
    qt: options.qt,
    price: { price: round2(options.taxed / (1 + (options.tax ?? 0) / 100)), taxed: options.taxed, discount: options.discount ?? 0, tax: options.tax ?? 0, ...(options.department === undefined ? {} : { taxData: { department: options.department } }) },
  };
  if (options.categories !== undefined) {
    product['categories'] = options.categories.map(oid);
  }
  if (options.sentBy !== undefined) {
    product['sentBy'] = options.sentBy;
  }
  if (options.costs === true) {
    product['simpleCost'] = 2.5;
    product['lastAveragePrice'] = { total: { averagePrice: 3 } };
  }
  if (options.fee !== undefined) {
    product['roomsSettings'] = { percentageFee: options.fee };
  }
  return product;
}

const pizza = (qt: number, extra: { discount?: number } = {}): Document =>
  line({ id: IDS.pizza, code: 'PIZ', name: { it: 'Pizza', en: 'Pizza EN' }, qt, taxed: 10, tax: 10, categories: [IDS.catRoot, IDS.catSub], sentBy: IDS.waiter1, department: 'dep1', costs: true, fee: 10, ...extra });
const beer = (qt: number, extra: { discount?: number } = {}): Document =>
  line({ id: IDS.beer, code: 'BIR', name: { it: 'Birra' }, qt, taxed: 2, tax: 10, categories: [IDS.catDrinks], sentBy: IDS.waiter2, department: 'dep2', ...extra });

/** What {@link sale} takes; everything else is a default of a plain paid receipt. */
export interface SaleOptions {
  placeId: ObjectId | string;
  date: string;
  total: number;
  products: Document[];
  cash?: number;
  electronic?: number;
  unpaid?: number;
  receiptType?: string;
  userId?: string;
  extra?: Document;
}

/** A sale in the shape of the legacy `insertOne`. */
export function sale(options: SaleOptions): Document {
  const taxable = round2(options.total / 1.1);
  return {
    _id: new ObjectId(),
    placeId: options.placeId,
    companyId: oid(IDS.company1),
    userId: options.userId === undefined ? null : oid(options.userId),
    date: new Date(options.date),
    receiptType: options.receiptType ?? 'receipt',
    sType: false,
    fiscalState: '',
    products: options.products,
    refund: [],
    finalTotalCheckout: options.total,
    finalTotalTaxable: taxable,
    finalTotalTax: round2(options.total - taxable),
    cashAmount: options.cash ?? 0,
    electronicAmount: options.electronic ?? 0,
    chequeAmount: 0,
    ticketsAmount: 0,
    paymentDiscountAmount: 0,
    unpaid: options.unpaid ?? 0,
    adjustmentType: null,
    discountValue: 0,
    specificPayments: [],
    posTerminalId: null,
    device: null,
    table: null,
    delivery: null,
    reservation: null,
    customer: null,
    fidelityCard: { code: 'SECRET-CARD', card: { email: 'secret@example.test' } },
    ...options.extra,
  };
}

/** The sales of the fixture; the comments say which accounting day they belong to. */
export function fixtureSales(): Document[] {
  const p1 = oid(IDS.place1);
  const p1Text = IDS.place1;
  const u1 = IDS.user1;
  const u2 = IDS.user2;
  const device = (id: string, name: string): Document => ({ device: { settings: { id, name, password: 'SECRET-DEVICE-PASSWORD' } } });
  return [
    // --- place 1 (Rome, day starts 05:00), accounting day 2026-05-04
    sale({ placeId: p1, date: '2026-05-04T03:00:00Z', total: 2, cash: 2, products: [beer(1)], userId: u1 }), // exactly at the start
    sale({
      placeId: p1,
      date: '2026-05-04T10:00:00Z',
      total: 24,
      cash: 24,
      products: [pizza(2), beer(1), line({ code: '000-seats', qt: 2, taxed: 1 })],
      userId: u1,
      extra: { ...device('dev1', 'Cassa 1'), table: { originalTable: { id: 't1', name: 'T1', roomId: 'room1' }, covers: 2 } },
    }),
    sale({
      placeId: p1,
      date: '2026-05-04T18:00:00Z',
      total: 10,
      electronic: 10,
      receiptType: 'invoice',
      products: [pizza(1)],
      userId: u1,
      extra: {
        ...device('dev2', 'Cassa 2'),
        delivery: { type: 'delivery', date: new Date('2026-05-04T19:00:00Z') },
        customer: { _id: oid(IDS.customerAcme), companyName: 'Acme Srl', name: 'x', surname: 'y' },
        posTerminalId: 'pos1',
        specificPayments: [{ type: 'electronic', name: 'Visa', amount: 10 }],
      },
    }),
    sale({
      placeId: p1,
      date: '2026-05-04T23:30:00Z', // 01:30 local on May 5: still the accounting day of May 4
      total: 12.6,
      cash: 12.6,
      products: [pizza(1), beer(2)],
      userId: u1,
      extra: { ...device('dev1', 'Cassa 1'), adjustmentType: 'discount', discountValue: 1.4, customer: { _id: oid(IDS.customerMario), name: 'Mario', surname: 'Rossi' } },
    }),
    // --- place 1, accounting day 2026-05-05
    sale({
      placeId: p1Text, // old data keep the id as text
      date: '2026-05-05T08:00:00Z',
      total: 6,
      unpaid: 6,
      receiptType: 'charge',
      products: [beer(3)],
      userId: u2,
      extra: { reservation: { date: new Date('2026-05-05T12:00:00Z') }, customer: { _id: oid(IDS.customerHidden), companyName: `${'a'.repeat(32)}$${'b'.repeat(32)}` } },
    }),
    sale({ placeId: p1, date: '2026-05-05T09:00:00Z', total: 10, cash: 10, products: [pizza(1)], userId: u2, extra: { fiscalState: 'canceled' } }),
    // a split bill: the parts are paid first, the parent with the real lines is written after the last part
    ...['2026-05-05T10:05:00Z', '2026-05-05T10:06:00Z'].map((date) =>
      sale({ placeId: p1, date, total: 20, cash: 20, products: [line({ code: '000-fullMeal', qt: 1, taxed: 20 })], userId: u2, extra: { table: { originalTable: { id: 't2', name: 'T2', roomId: 'room1' }, startDate: '2026-05-05T09:30:00.000Z' } } }),
    ),
    sale({ placeId: p1, date: '2026-05-05T10:07:00Z', total: 40, receiptType: 'partitioned', products: [pizza(4)], userId: u2, extra: { table: { originalTable: { id: 't2', name: 'T2', roomId: 'room1' }, startDate: '2026-05-05T09:30:00.000Z' } } }),
    sale({
      placeId: p1,
      date: '2026-05-05T12:00:00Z',
      total: 20,
      cash: 20,
      products: [pizza(2)],
      userId: u2,
      extra: {
        fiscalState: 'refunded',
        specificPayments: [{ type: 'cash', name: 'Contanti', amount: 20 }],
        finalTotalTaxable: 18.18,
        finalTotalTax: 1.82,
        refund: [
          { timestampId: 'r1', returnedGoods: [{ index: 0, _id: oid(IDS.pizza), returnedQt: 1 }], returnedGoodsValue: { priceTaxed: 10, totalNoTax: 9.09, taxValue: 0.91 } },
          { canceled: true, returnedGoods: [{ index: 0, returnedQt: 5 }], returnedGoodsValue: { priceTaxed: 50, totalNoTax: 45, taxValue: 5 } },
        ],
      },
    }),
    sale({ placeId: p1, date: '2026-05-05T13:00:00Z', total: 15, cash: 10, products: [pizza(1), line({ code: '000-tip', qt: 1, taxed: 2 }), line({ code: '000-service', qt: 1, taxed: 3 })], userId: u2 }), // payments do not add up
    sale({ placeId: p1, date: '2026-05-05T14:00:00Z', total: 9, cash: 9, products: [pizza(1), beer(1, { discount: 50 }), line({ code: '000-discount', qt: 1, taxed: -2 })], userId: u2 }),
    sale({ placeId: p1, date: '2026-05-05T15:00:00Z', total: 10, cash: 10, products: [pizza(1)], userId: u2, extra: { sType: true } }), // a quote: only in modality UM
    // --- place 1, outside the period
    sale({ placeId: p1, date: '2026-05-04T02:00:00Z', total: 99, cash: 99, products: [beer(1)], userId: u1 }), // 04:00 local: still May 3
    sale({ placeId: p1, date: '2026-05-06T03:00:00Z', total: 77, cash: 77, products: [beer(1)], userId: u1 }), // exactly at the end (excluded)
    // --- place 4 (nobody's scope)
    sale({ placeId: oid(IDS.place4), date: '2026-05-04T10:00:00Z', total: 1000, cash: 1000, products: [pizza(1)] }),
    // --- place 2 (New York, day starts 03:00 from the group), ids kept as text
    sale({ placeId: IDS.place2, date: '2026-05-04T05:00:00Z', total: 55, cash: 55, products: [beer(1)] }), // 01:00 local May 4: still May 3
    sale({ placeId: IDS.place2, date: '2026-05-05T05:00:00Z', total: 4, cash: 4, products: [beer(2)] , extra: { companyId: oid(IDS.company2) } }), // 01:00 local May 5: accounting day May 4
    sale({ placeId: IDS.place2, date: '2026-05-05T10:00:00Z', total: 10, electronic: 10, products: [pizza(1)] , extra: { companyId: oid(IDS.company2) } }), // May 5
    sale({ placeId: IDS.place2, date: '2026-05-06T06:59:00Z', total: 2, cash: 2, products: [beer(1)] , extra: { companyId: oid(IDS.company2) } }), // 02:59 local May 6: accounting day May 5
    sale({ placeId: IDS.place2, date: '2026-05-06T07:00:00Z', total: 99, cash: 99, products: [beer(1)] }), // exactly at the end (excluded)
    ...paymentSales(),
  ];
}

/**
 * Sales of the accounting day 2026-05-10 (place 1 from 03:00Z, place 2 from 07:00Z) that carry the payment type, the discounts, the surcharge and the covers
 * the new measures read; nothing else of the fixture falls on that day.
 */
export function paymentSales(): Document[] {
  const p1 = oid(IDS.place1);
  return [
    // a surcharge is not a discount
    sale({ placeId: p1, date: '2026-05-10T10:00:00Z', total: 30, cash: 30, products: [pizza(3)], extra: { paymentTypeId: 'pt1', adjustmentType: 'surcharge', discountValue: 3 } }),
    // a receipt discount and a line discount on the same sale: one discounted sale
    sale({ placeId: p1, date: '2026-05-10T11:00:00Z', total: 16, electronic: 16, products: [pizza(2, { discount: 10 })], extra: { paymentTypeId: 'pt1', adjustmentType: 'discount', discountValue: 2 } }),
    // a sale with covers, paid with a type the place no longer has
    sale({ placeId: p1, date: '2026-05-10T12:00:00Z', total: 12, cash: 12, products: [pizza(1), line({ code: '000-seats', qt: 2, taxed: 1 })], extra: { paymentTypeId: 'ptGone' } }),
    sale({ placeId: p1, date: '2026-05-10T13:00:00Z', total: 4, cash: 4, products: [beer(2)], extra: { paymentTypeId: 'pt2' } }),
    // no payment type at all
    sale({ placeId: p1, date: '2026-05-10T14:00:00Z', total: 6, cash: 6, products: [beer(3)] }),
    // canceled: out of every measure
    sale({ placeId: p1, date: '2026-05-10T15:00:00Z', total: 50, cash: 50, products: [pizza(5)], extra: { paymentTypeId: 'pt1', fiscalState: 'canceled', adjustmentType: 'discount', discountValue: 5 } }),
    // place 2: the same id as a type of place 1, under another name
    sale({ placeId: IDS.place2, date: '2026-05-10T12:00:00Z', total: 8, cash: 8, products: [beer(4)], extra: { paymentTypeId: 'pt1' } }),
    ...fixtureChannelSales(),
  ];
}

/**
 * The sales of the order channels, on accounting day 2026-06-15 of place 1 (Rome UTC+2, day from 03:00Z), and of the POS terminals, on 2026-06-16 (place 1 and place 2).
 * Channels: counter 1 + 9 (a delivery type without a date is not a delivery) = 10, table 2, reservation 3 + 12 (reservation and table: reservation) = 15, delivery 4 + 11 (delivery, reservation and table: delivery) = 15,
 * pickup 5, eatHere 6, deliveryOther 7 + 8 = 15 (a type that is none of the three, no type at all); a canceled sale is out.
 */
function fixtureChannelSales(): Document[] {
  const p1 = oid(IDS.place1);
  const at = (hour: number): string => `2026-06-15T${String(hour).padStart(2, '0')}:00:00Z`;
  const one = (hour: number, total: number, extra: Document): Document => sale({ placeId: p1, date: at(hour), total, cash: total, products: [beer(1)], extra });
  const date = new Date('2026-06-15T20:00:00Z');
  const table = { originalTable: { id: 'tc', roomId: 'room1' } };
  const terminal = (placeId: ObjectId | string, hour: number, total: number, posTerminalId: unknown, extra: Document = {}): Document =>
    sale({ placeId, date: `2026-06-16T${String(hour).padStart(2, '0')}:00:00Z`, total, cash: total, products: [beer(1)], extra: { posTerminalId, ...extra } });
  return [
    one(5, 1, {}),
    one(6, 9, { delivery: { type: 'pickup' } }),
    one(7, 2, { table }),
    one(8, 3, { reservation: { date } }),
    one(9, 12, { reservation: { date }, table }),
    one(10, 4, { delivery: { type: 'delivery', date } }),
    one(11, 11, { delivery: { type: 'delivery', date }, reservation: { date }, table }),
    one(12, 5, { delivery: { type: 'pickup', date } }),
    one(13, 6, { delivery: { type: 'eatHere', date } }),
    one(14, 7, { delivery: { type: 'courier', date } }),
    one(15, 8, { delivery: { date } }),
    one(16, 100, { fiscalState: 'canceled', delivery: { type: 'delivery', date } }),
    // terminals: one named on a device of place 1, one named on a configuration, one by a number, one that nobody names, an empty id, none; a canceled sale
    terminal(p1, 5, 1, 'pos1'),
    terminal(p1, 6, 2, 'msp1'),
    terminal(p1, 7, 4, 7),
    terminal(p1, 8, 8, 'ghost'),
    terminal(p1, 9, 16, ''),
    terminal(p1, 10, 32, null),
    terminal(p1, 11, 64, 'dojo9'),
    terminal(p1, 12, 128, 'pos1', { fiscalState: 'canceled' }),
    terminal(IDS.place2, 12, 256, 'pos1'),
    terminal(IDS.place2, 13, 512, 'n2'),
  ];
}

/** The fiscal documents of the fixture (credit notes and invoices); the comments say which accounting day and measure they feed. */
export function fixtureDocuments(): Document[] {
  const document = (type: string, placeId: ObjectId | string, date: string, total: unknown, extra: Document = {}): Document => ({
    _id: new ObjectId(),
    type,
    placeId,
    companyId: oid(IDS.company1),
    date: new Date(date),
    total,
    number: 1,
    XML: '<secret/>',
    counterpart: { name: 'SECRET-CUSTOMER' },
    ...extra,
  });
  const invoice = (placeId: ObjectId | string, date: string, total: number, tipo: string, extra: Document = {}): Document => document('invoice', placeId, date, total, { fattura_elettronica: { tipo, progressivo_invio: 1 }, ...extra });
  const p1 = oid(IDS.place1);
  return [
    // --- place 1, accounting day 2026-05-10 (from 03:00Z to 03:00Z of the next day)
    document('credit-note', p1, '2026-05-10T10:00:00Z', 12.5),
    document('credit-note', IDS.place1, '2026-05-11T02:00:00Z', 7.5), // 04:00 local May 11: still May 10; the id kept as text
    document('credit-note', p1, '2026-05-10T15:00:00Z', -2.5), // a negative total counts as a magnitude
    document('credit-note', p1, '2026-05-10T11:00:00Z', 'not a number'), // counted, worth nothing
    document('credit-note', p1, '2026-05-11T03:00:00Z', 100), // exactly at the end (excluded)
    document('credit-note', p1, '2026-05-10T02:59:00Z', 100), // just before the start (excluded)
    invoice(p1, '2026-05-10T12:00:00Z', 40, 'TD24', { fattura_elettronica: { tipo: 'TD24' } }),
    invoice(p1, '2026-05-10T13:00:00Z', 99, 'TD01'), // an ordinary invoice: not a deferred one
    invoice(p1, '2026-05-10T14:00:00Z', 98, 'TD01', { fattura_elettronica: undefined }), // an invoice with no electronic type
    document('receipt', p1, '2026-05-10T12:00:00Z', 1000), // not a type the layer reads
    // --- place 2 (New York, day starts 03:00), accounting day 2026-05-10 from 07:00Z
    document('credit-note', IDS.place2, '2026-05-10T08:00:00Z', 5, { companyId: oid(IDS.company2) }),
    document('credit-note', IDS.place2, '2026-05-10T06:59:00Z', 33, { companyId: oid(IDS.company2) }), // 02:59 local: May 9
    invoice(IDS.place2, '2026-05-10T20:00:00Z', 15, 'TD24', { companyId: oid(IDS.company2) }),
    // --- a place nobody may see
    document('credit-note', oid(IDS.place4), '2026-05-10T10:00:00Z', 1000),
    ...fixtureInvoices(document, invoice),
  ];
}

/** The XML of an invoice as the backend stores it, with the sections the layer must never read (bank, counterpart). */
const xml = (body: Document): Document => ({ FatturaElettronicaHeader: { CessionarioCommittente: { Anagrafica: { Denominazione: 'SECRET-CUSTOMER' } } }, FatturaElettronicaBody: body });
const payment = (method: unknown, amount: unknown): Document => ({ ModalitaPagamento: method, ImportoPagamento: amount, IBAN: 'SECRET-IBAN', IstitutoFinanziario: 'SECRET-BANK' });

/**
 * The invoices of the payment methods, all on accounting day 2026-05-20 (Rome UTC+2, day from 03:00Z; New York UTC-4, day from 07:00Z); the comments say what each one feeds.
 * Totals by method (places 1 and 2): MP05 91 (4 entries), MP08 40 (1), MP12 5.5 (1), MP01 0 (1), none 50 (3 entries: two invoices without any, one entry that is not a code); 10 entries, 186.5; 8 invoices... see the test.
 */
function fixtureInvoices(document: (type: string, placeId: ObjectId | string, date: string, total: unknown, extra?: Document) => Document, invoice: (placeId: ObjectId | string, date: string, total: number, tipo: string, extra?: Document) => Document): Document[] {
  const p1 = oid(IDS.place1);
  return [
    // TD01, two payments in a list
    invoice(p1, '2026-05-20T10:00:00Z', 100, 'TD01', { XML: xml({ DatiPagamento: { CondizioniPagamento: 'TP02', DettaglioPagamento: [payment('MP05', '60.00'), payment('MP08', '40.00')] } }) }),
    // TD02, the body and the payment data as lists (older data), a payment that is an object and one that is a list
    invoice(p1, '2026-05-20T10:30:00Z', 15.5, 'TD02', { XML: xml([{ DatiPagamento: [{ DettaglioPagamento: [payment('MP05', '10.00')] }, { DettaglioPagamento: payment('MP12', '5.50') }] }]) }),
    // TD01 with no payment data: one entry with no method worth the total; and one whose XML is not an object
    invoice(p1, '2026-05-20T11:00:00Z', 30, 'TD01', { XML: xml({ DatiBeniServizi: { DettaglioLinee: [] } }) }),
    invoice(p1, '2026-05-20T11:30:00Z', -20, 'TD01'),
    // TD01 with entries that are not valid: a text, an unknown code with an amount that is not a number, a code with NaN
    invoice(p1, '2026-05-20T11:45:00Z', 8, 'TD01', { XML: xml({ DatiPagamento: { DettaglioPagamento: ['text', payment('EVIL', 'abc'), payment('MP01', 'NaN'), null] } }) }),
    // a type that is not a code: it shows as no type
    invoice(p1, '2026-05-20T12:00:00Z', 9, 'weird', { XML: xml({ DatiPagamento: { DettaglioPagamento: [payment('MP05', '9')] } }) }),
    // 2026-05-21: codes that only look like codes (a newline at the end), and payment fields that are objects with secrets inside: no method, amount 0
    invoice(p1, '2026-05-21T10:00:00Z', 5, 'TD01\n', {
      XML: xml({ DatiPagamento: { DettaglioPagamento: [payment('MP05\n', '5'), { ModalitaPagamento: { IBAN: 'SECRET-IBAN-NESTED' }, ImportoPagamento: { IBAN: 'SECRET-IBAN-NESTED' } }] } }),
    }),
    // New York, the company 2
    invoice(IDS.place2, '2026-05-20T16:00:00Z', 12, 'TD01', { companyId: oid(IDS.company2), XML: xml({ DatiPagamento: { DettaglioPagamento: [payment('MP05', 12)] } }) }),
    // not invoices, or not visible: out of every invoice measure
    document('credit-note', p1, '2026-05-20T12:00:00Z', 7, { XML: xml({ DatiPagamento: { DettaglioPagamento: [payment('MP05', '7')] } }) }),
    document('receipt', p1, '2026-05-20T12:00:00Z', 1000),
    invoice(oid(IDS.place4), '2026-05-20T12:00:00Z', 1000, 'TD01', { XML: xml({ DatiPagamento: { DettaglioPagamento: [payment('MP05', '1000')] } }) }),
  ];
}

/** Sales of the second group (default day start, an invalid time zone, a place with an operating time on the spring-forward day). */
export function fixtureSalesB(): Document[] {
  const p3 = oid(IDS.place3);
  const p5 = oid(IDS.place5);
  return [
    sale({ placeId: p3, date: '2026-05-03T22:30:00Z', total: 7, cash: 7, products: [beer(1)] }), // 00:30 local May 4
    sale({ placeId: p3, date: '2026-03-28T22:59:00Z', total: 1, cash: 1, products: [beer(1)] }), // before the 23-hour day
    sale({ placeId: p3, date: '2026-03-28T23:00:00Z', total: 2, cash: 2, products: [beer(1)] }), // 00:00 on March 29
    sale({ placeId: p3, date: '2026-03-29T01:30:00Z', total: 3, cash: 3, products: [beer(1)] }), // 03:30 local: there is no 02:30
    sale({ placeId: p3, date: '2026-03-29T21:59:00Z', total: 4, cash: 4, products: [beer(1)] }), // 23:59 local
    sale({ placeId: p3, date: '2026-03-29T22:00:00Z', total: 5, cash: 5, products: [beer(1)] }), // 00:00 on March 30 (excluded)
    sale({ placeId: p5, date: '2026-03-29T02:59:00Z', total: 100, cash: 100, products: [pizza(1)] }), // 04:59 local: day of March 28 (opening 05:00)
    sale({ placeId: p5, date: '2026-03-29T03:00:00Z', total: 200, cash: 200, products: [pizza(1)] }), // 05:00 local: day of March 29
    // April 10: a refund on a sale with a receipt discount is worth what the line was sold for after the discount (k = 0.9)
    sale({
      placeId: p3,
      date: '2026-04-10T10:00:00Z',
      total: 18,
      cash: 18,
      products: [pizza(2)],
      extra: {
        adjustmentType: 'discount',
        discountValue: 2,
        finalTotalTaxable: 16.36,
        finalTotalTax: 1.64,
        refund: [{ returnedGoods: [{ index: 0, _id: oid(IDS.pizza), returnedQt: 1 }], returnedGoodsValue: { priceTaxed: 10, totalNoTax: 9.09, taxValue: 0.91 } }],
      },
    }),
    // April 11: a split bill of 3 pizzas and 3 covers paid by a fiscal part (10), a non-fiscal part (20); a part whose parent is missing (15)
    sale({ placeId: p3, date: '2026-04-11T12:00:00Z', total: 10, cash: 10, products: [line({ code: '000-fullMeal', qt: 1, taxed: 10 })], extra: { table: { originalTable: { id: 't9' }, startDate: 'S1' } } }),
    sale({ placeId: p3, date: '2026-04-11T12:05:00Z', total: 20, cash: 20, products: [line({ code: '000-fullMeal', qt: 1, taxed: 20 })], extra: { sType: true, table: { originalTable: { id: 't9' }, startDate: 'S1' } } }),
    sale({ placeId: p3, date: '2026-04-11T12:10:00Z', total: 30, receiptType: 'partitioned', products: [pizza(3), line({ code: '000-seats', qt: 3, taxed: 0 })], extra: { adjustmentType: 'discount', discountValue: 3, table: { originalTable: { id: 't9' }, startDate: 'S1' } } }),
    sale({ placeId: p3, date: '2026-04-11T13:00:00Z', total: 15, cash: 15, products: [line({ code: '000-fullMeal', qt: 1, taxed: 15 })], extra: { table: { originalTable: { id: 't9' }, startDate: 'S2' } } }),
    // April 10: a refund that names no line keeps its recorded value
    sale({ placeId: p3, date: '2026-04-10T11:00:00Z', total: 10, cash: 10, products: [pizza(1)], extra: { refund: [{ returnedGoodsValue: { priceTaxed: 10, totalNoTax: 9.09, taxValue: 0.91 } }] } }),
  ];
}

/** Writes the fixture databases of a test run (`<prefix>development_<group>` and `<prefix>development_common`). */
export async function seedStatsFixture(client: MongoClient, prefix: string): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const a = client.db(`${prefix}development_${IDS.groupA}`);
  const b = client.db(`${prefix}development_${IDS.groupB}`);
  await common.collection('groups').insertMany([
    { _id: oid(IDS.groupA), name: 'A', settings: { stats: { openingTime: '03:00', timeSlots: [{ start: 9, end: 12 }, { start: 22, end: 2 }, { start: 30, end: 31 }, 'bad'] }, secret: 'SECRET-SETTING' }, apiKey: 'SECRET-API-KEY' },
    { _id: oid(IDS.groupB), name: 'B', settings: { stats: { openingTime: null } } },
    { _id: oid(IDS.groupC), name: 'C' },
  ]);
  await a.collection('places').insertMany([
    {
      _id: oid(IDS.place1),
      name: 'Roma',
      companyId: oid(IDS.company1),
      timezone: 'Europe/Rome',
      general: { operatingTime: '05:00' },
      // the current configuration: an id with no name, a name that is empty, an id that is not a text and entries that are not objects are all left out
      paymentTypes: [{ id: 'pt1', name: 'Sala', cash: true }, { id: 'pt2', name: { it: 'Asporto' } }, { id: 'pt3', name: '' }, { id: 5, name: 'Cinque' }, { name: 'Senza id' }, 'bad', null],
      // devices with credentials the layer must never read; the terminals they carry in the shapes of the data (an empty id, a number, no name, entries that are not objects)
      devices: [
        { id: 'dev1', password: 'SECRET-DEVICE-PASSWORD', apiKey: 'SECRET-DEVICE-KEY', posProtocol17terminalId: 'pos1', posProtocol17name: ' Cassa Nexi ', posDojoTerminalId: 'dojo9', posDojoName: 'Dojo 9' },
        { id: 'dev2', posProtocol17terminalId: '', posProtocol17name: 'Vuoto', posDojoTerminalId: 'noname', multisafepayTerminals: [{ terminalId: 'msp1', name: 'MSP\u202e uno\u0001', secret: 'SECRET-MSP' }, { terminalId: '', name: 'x' }, 'bad'], posProtocol17Configs: [{ terminalId: 7, name: 'Config sette' }, { terminalId: 8 }] },
        'bad',
        null,
        { multisafepayTerminals: 'not a list', posProtocol17Configs: { terminalId: 'a', name: 'b' } },
      ],
      trash: false,
    },
    { _id: oid(IDS.place2), name: 'New York', companyId: IDS.company2, timezone: 'America/New_York', general: { operatingTime: null }, paymentTypes: [{ id: 'pt1', name: 'Carta NY' }, { id: 'pt4', name: 'Solo NY' }], devices: [{ posProtocol17terminalId: 'pos1', posProtocol17name: 'Altro nome' }, { posProtocol17terminalId: 'n2', posProtocol17name: 'Nexi NY' }], trash: false },
    { _id: oid(IDS.place4), name: 'Trashed', companyId: oid(IDS.company1), timezone: 'Europe/Rome', trash: true },
  ]);
  await a.collection('companies').insertMany([
    { _id: oid(IDS.company1), name: 'Alfa' },
    { _id: oid(IDS.company2), name: { it: 'Beta', en: 'Beta EN' } },
  ]);
  await a.collection('products_categories').insertMany([
    { _id: oid(IDS.catRoot), name: { it: 'Cibo' }, roomsSettings: { type: 'food' }, tgm: { type: false } },
    { _id: oid(IDS.catSub), name: { it: 'Pizze' }, roomsSettings: { type: 'other' }, tgm: { type: 'monopoly' } },
    { _id: oid(IDS.catDrinks), name: { it: 'Bevande' }, roomsSettings: { type: 'beverage' }, tgm: { type: true } },
    // categories with less than that: no name, no settings, a second category of a kind, an empty kind
    { _id: oid(IDS.catPlain) },
    { _id: oid(IDS.catMonopolyToo), roomsSettings: {}, tgm: { type: 'monopoly' } },
    { _id: oid(IDS.catEmptyTgm), name: { it: 'Vuota' }, tgm: { type: '' } },
  ]);
  await a.collection('sales').insertMany(fixtureSales());
  await a.collection('documents').insertMany(fixtureDocuments());
  await b.collection('places').insertMany([
    { _id: oid(IDS.place3), timezone: 'Mars/Phobos', trash: false }, // no name, no company, no settings
    { _id: oid(IDS.place5), name: 'DST', companyId: oid(IDS.company1), timezone: 'Europe/Rome', general: { operatingTime: '05:00' }, trash: false },
  ]);
  await b.collection('companies').insertOne({ _id: oid(IDS.company1) }); // a company without a name
  await b.collection('sales').insertMany(fixtureSalesB());
}
