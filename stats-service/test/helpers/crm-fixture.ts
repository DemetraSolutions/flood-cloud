import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { IDS, line, sale } from './stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);

/** Ids of the CRM fixture: a group of its own. */
export const CR = {
  group: '77'.repeat(12),
  p1: 'b1'.repeat(12), // Uno, Europe/Rome, midnight start
  p2: 'b2'.repeat(12), // Due, Europe/Rome
  p3: 'b3'.repeat(12), // Tre, in the trash
  alice: 'a1'.repeat(12), // returning, two places, email and phone, a card, a birthday on 5 December
  bruno: 'a2'.repeat(12), // new
  carla: 'a3'.repeat(12), // dormant, a company email, a birthday on 3 December
  gina: 'a4'.repeat(12), // only place 2, an advanced card
  ivo: 'a5'.repeat(12), // new, part of a split bill
  karl: 'a6'.repeat(12), // dormant, his id is stored as text
  dora: 'd1'.repeat(12), // contact in the trash
  enzo: 'd2'.repeat(12), // opted out
  fabio: 'd3'.repeat(12), // contact deleted for good (no document)
  zeno: 'd4'.repeat(12), // contact flagged deleted
  luca: 'e1'.repeat(12), // birthday on 6 December, no sale
  marco: 'e2'.repeat(12), // birthday on 8 December, one old sale
  nico: 'e3'.repeat(12), // birthday on 9 December
  leap: 'e4'.repeat(12), // born on 29 February, a sale in the window
  card1: 'c1'.repeat(12),
  card2: 'c2'.repeat(12),
} as const;

/** The secrets of the contacts: they must never be in any answer or file. */
export const SECRETS = ['secret.alice@example.test', '+39 000 SECRETPHONE', 'c@secret.test', '1990-12-05', '1990'] as const;

/** The instant the tests run at: 2026-12-02 11:00 in Rome. */
export const CRM_NOW = '2026-12-02T10:00:00Z';

const pizza = (qt: number, taxed = 10): Document => line({ id: IDS.pizza, code: 'PIZ', name: { it: 'Pizza', en: 'Pizza EN' }, qt, taxed, tax: 10, costs: true });
const beer = (qt: number, taxed = 5): Document => line({ id: IDS.beer, code: 'BIR', name: { it: 'Birra' }, qt, taxed, tax: 10 });

/** The customer copy of a sale. */
const copy = (id: string | ObjectId | null | undefined, name?: string, surname?: string): Document => ({ ...(id === undefined ? {} : { _id: typeof id === 'string' && /^[0-9a-f]{24}$/.test(id) ? oid(id) : id }), ...(name === undefined ? {} : { name }), ...(surname === undefined ? {} : { surname }) });

/** Ids of the sales the loyalty movements point to. */
export const SALE_IDS = { alice3: oid('f1'.repeat(12)), alice4: oid('f2'.repeat(12)), gina2: oid('f3'.repeat(12)), bruno1: oid('f4'.repeat(12)) } as const;

/**
 * The sales of the CRM fixture. Period of the tests: 2026-11-01 to 2026-11-30; window of 12 months: 2025-12-01 to 2026-11-30.
 * Alice (A): 2024-10-10 P1 30 (before the window); window: 01-10 P1 20 less a refund of 5 = 15, 05-20 P1 40, 11-03 P1 10 and 15 (one visit), 11-20 P2 25: 4 visits, 5 sales, 105; period: 2 visits, 50.
 * Bruno: 11-05 P1 12 (a canceled one of 100 is out), 11-12 P1 20 (a part of a split bill). Gina: 11-08 P2 15, 11-15 P2 30. Ivo: 11-12 P1 20 (the other part). Carla: 03-10 P1 18, 04-10 P1 22.
 * Karl (id as text): 02-02 P1 10, 02-20 P1 10, 06-15 P1 10. Excluded customers: Dora (trash) 99, Enzo (opted out) 77, Fabio (no contact) 55, Zeno (deleted) 33, all in November in P1.
 */
export function crmSales(): Document[] {
  const p1 = oid(CR.p1);
  const p2 = oid(CR.p2);
  const one = (placeId: ObjectId | string, date: string, total: number, customer: Document | null, products: Document[], extra: Document = {}): Document =>
    sale({ placeId, date, total, cash: total, products, extra: { companyId: oid(IDS.company1), ...(customer === null ? {} : { customer }), ...extra } });
  const table = { originalTable: { id: 't9', name: 'T9', roomId: 'room1' }, startDate: '2026-11-12T10:00:00.000Z' };
  return [
    one(p1, '2024-10-10T12:00:00Z', 30, copy(CR.alice, 'Alice', 'Rossi'), [pizza(3)]),
    one(p1, '2026-01-10T12:00:00Z', 20, copy(CR.alice, 'Alice', 'Rossi'), [pizza(2)], { refund: [{ timestampId: 'r1', returnedGoods: [], returnedGoodsValue: { priceTaxed: 5, totalNoTax: 4.55, taxValue: 0.45 } }] }),
    one(p1, '2026-05-20T12:00:00Z', 40, copy(CR.alice, 'Alice', 'Rossi'), [beer(4, 10)]),
    one(p1, '2026-11-03T12:00:00Z', 10, copy(CR.alice, 'Alice', 'Rossi'), [pizza(1)], { _id: SALE_IDS.alice3 }),
    one(p1, '2026-11-03T16:00:00Z', 15, copy(CR.alice, 'Alice B.', 'Rossi'), [pizza(1), beer(1)], { delivery: { type: 'delivery', date: new Date('2026-11-03T16:30:00Z') } }),
    one(p2, '2026-11-20T12:00:00Z', 25, copy(CR.alice, 'Alice', 'Rossi'), [pizza(1), beer(3)], { _id: SALE_IDS.alice4 }),
    // the trashed place: not read for the whole group
    one(oid(CR.p3), '2026-11-25T12:00:00Z', 500, copy(CR.alice, 'Alice', 'Rossi'), [pizza(50)]),
    // a quote (modality UM) and a copy of Alice's name on a canceled sale: out
    one(p1, '2026-11-13T12:00:00Z', 1000, copy(CR.alice, 'Alice', 'Rossi'), [pizza(100)], { sType: true }),
    one(p1, '2026-11-05T12:00:00Z', 12, copy(CR.bruno, 'Bruno', 'Bianchi'), [pizza(1, 12)], { _id: SALE_IDS.bruno1 }),
    one(p1, '2026-11-06T12:00:00Z', 100, copy(CR.bruno, 'Bruno', 'Bianchi'), [pizza(10)], { fiscalState: 'canceled' }),
    // a split bill: two parts paid first (Bruno and Ivo), the parent written after
    one(p1, '2026-11-12T12:05:00Z', 20, copy(CR.bruno, 'Bruno', 'Bianchi'), [line({ code: '000-fullMeal', qt: 1, taxed: 20 })], { table }),
    one(p1, '2026-11-12T12:06:00Z', 20, copy(CR.ivo, 'Ivo', 'Gialli'), [line({ code: '000-fullMeal', qt: 1, taxed: 20 })], { table }),
    one(p1, '2026-11-12T12:07:00Z', 40, copy(CR.alice, 'Alice', 'Rossi'), [pizza(4)], { receiptType: 'partitioned', table }),
    one(p2, '2026-11-08T12:00:00Z', 15, copy(CR.gina, 'Gina', 'Neri'), [beer(3)], { _id: SALE_IDS.gina2 }),
    one(p2, '2026-11-15T12:00:00Z', 30, copy(CR.gina, 'Gina', 'Neri'), [pizza(3)]),
    one(p1, '2026-03-10T12:00:00Z', 18, copy(CR.carla, 'Carla', 'Verdi'), [beer(2, 9)]),
    one(p1, '2026-04-10T12:00:00Z', 22, copy(CR.carla, 'Carla', 'Verdi'), [pizza(2, 11)]),
    one(p1, '2026-02-02T12:00:00Z', 10, ({ _id: CR.karl, name: 'Karl', surname: 'Kopf' }), [pizza(1)]),
    one(p1, '2026-02-20T12:00:00Z', 10, ({ _id: CR.karl, name: 'Karl', surname: 'Kopf' }), [pizza(1)]),
    one(p1, '2026-06-15T12:00:00Z', 10, ({ _id: CR.karl, name: 'Karl', surname: 'Kopf' }), [pizza(1)]),
    one(p1, '2026-11-10T12:00:00Z', 99, copy(CR.dora, 'Dora', 'Dalla'), [pizza(9, 11)]),
    one(p1, '2026-11-11T12:00:00Z', 77, copy(CR.enzo, 'Enzo', 'Esposito'), [pizza(7, 11)]),
    one(p1, '2026-11-12T12:00:00Z', 55, copy(CR.fabio, 'Fabio', 'Ferri'), [pizza(5, 11)]),
    one(p1, '2026-11-14T12:00:00Z', 33, copy(CR.zeno, 'Zeno', 'Zani'), [pizza(3, 11)]),
    // copies without an id and no customer at all
    one(p1, '2026-11-10T13:00:00Z', 7, { name: 'Walk', surname: 'In' }, [beer(1, 7)]),
    one(p1, '2026-11-11T13:00:00Z', 8, { _id: null, name: 'Nobody' }, [beer(1, 8)]),
    one(p1, '2026-11-11T14:00:00Z', 9, { _id: 'not-an-id', name: 'Text' }, [beer(1, 9)]),
    one(p1, '2026-11-02T12:00:00Z', 11, null, [beer(1, 11)]),
    one(p2, '2026-11-09T12:00:00Z', 13, null, [beer(1, 13)]),
    // customers kept for the birthdays
    one(p1, '2024-05-05T12:00:00Z', 10, copy(CR.marco, 'Marco', 'Moro'), [pizza(1)]),
    one(p1, '2026-03-02T12:00:00Z', 10, copy(CR.leap, 'Leap', 'Year'), [pizza(1)]),
  ];
}

/** The contacts of the fixture. Everything personal in them is a secret the CRM must never show. */
export function crmContacts(): Document[] {
  const contact = (id: string, extra: Document): Document => ({ _id: oid(id), name: 'SECRET-NAME', surname: 'SECRET-SURNAME', trash: false, ...extra });
  return [
    contact(CR.alice, { email: ['secret.alice@example.test'], telephone: ['+39 000 SECRETPHONE'], birthDate: new Date('1990-12-05T00:00:00Z'), fidelities: [{ code: 'F1', points: 120 }] }),
    contact(CR.bruno, { email: [], telephone: ['  '], birthDate: new Date('1985-03-01T00:00:00Z'), fidelities: [] }),
    contact(CR.carla, { companyEmail: ['c@secret.test'], account: { telephone: '333' }, birthDate: new Date('1979-12-03T00:00:00Z') }),
    contact(CR.gina, { fidelities: [{ code: 'ADV1', points: 0 }, 'bad'] }),
    contact(CR.ivo, {}),
    contact(CR.karl, { email: 'plain@secret.test' }),
    contact(CR.dora, { trash: true, birthDate: new Date('1990-12-04T00:00:00Z'), fidelities: [{ code: 'X', points: 500 }] }),
    contact(CR.enzo, { profilingOptOut: true, birthDate: new Date('1990-12-02T00:00:00Z'), fidelities: [{ code: 'Y', points: 400 }] }),
    contact(CR.zeno, { deleted: true }),
    contact(CR.luca, { birthDate: new Date('1990-12-06T00:00:00Z') }),
    contact(CR.marco, { birthDate: new Date('1990-12-08T00:00:00Z') }),
    contact(CR.nico, { birthDate: new Date('1990-12-09T00:00:00Z') }),
    contact(CR.leap, { birthDate: new Date('2000-02-29T00:00:00Z') }),
  ];
}

/** The advanced cards and their movements (see the loyalty tests for the numbers). */
export function crmCards(): { cards: Document[]; movements: Document[] } {
  const move = (cardId: string, date: string, type: string, extra: Document): Document => ({ _id: new ObjectId(), cardId: oid(cardId), cardCode: 'X', date: new Date(date), type, userId: null, ...extra });
  return {
    cards: [
      { _id: oid(CR.card1), code: 'ADV1', balance: 50, status: 'active' },
      { _id: oid(CR.card2), code: 'ADV2', balance: 25.5, status: 'active' },
    ],
    movements: [
      move(CR.card1, '2026-11-03T12:00:00Z', 'sale', { saleId: SALE_IDS.alice3, points: 10, balance: 0 }),
      move(CR.card1, '2026-11-20T12:00:00Z', 'sale', { saleId: SALE_IDS.alice4, points: 20, balance: 0 }),
      move(CR.card1, '2026-11-15T12:00:00Z', 'manually', { points: 0, balance: 100 }),
      move(CR.card2, '2026-11-08T12:00:00Z', 'sale', { saleId: SALE_IDS.gina2, points: -5, balance: -10 }),
      move(CR.card2, '2026-11-05T12:00:00Z', 'canceled_sale', { saleId: SALE_IDS.bruno1, points: -3, balance: 0 }),
      move(CR.card2, '2026-08-01T12:00:00Z', 'manually', { points: 7, balance: 1 }),
    ],
  };
}

/** Creates the databases of the CRM fixture and the partial index of the customers. */
export async function seedCrmFixture(client: MongoClient, prefix: string, options: { index?: boolean } = {}): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const group = client.db(`${prefix}development_${CR.group}`);
  await common.collection('groups').insertOne({ _id: oid(CR.group), name: 'CRM', settings: { stats: { openingTime: null } } });
  await group.collection('places').insertMany([
    { _id: oid(CR.p1), name: 'Uno', companyId: oid(IDS.company1), timezone: 'Europe/Rome', trash: false },
    { _id: oid(CR.p2), name: 'Due', companyId: oid(IDS.company1), timezone: 'Europe/Rome', trash: false },
    { _id: oid(CR.p3), name: 'Tre', companyId: oid(IDS.company1), timezone: 'Europe/Rome', trash: true },
  ]);
  await group.collection('sales').insertMany(crmSales());
  await group.collection('contacts').insertMany(crmContacts());
  const { cards, movements } = crmCards();
  await group.collection('fidelity_cards').insertMany(cards);
  await group.collection('fidelity_cards_movements').insertMany(movements);
  if (options.index !== false) {
    await group.collection('sales').createIndex({ 'customer._id': 1, date: 1 }, { partialFilterExpression: { 'customer._id': { $exists: true } } });
  }
}

/** The group of the edge cases: custom time slots (09:00 to 13:00 only), two places (one with no name), customers with no name, no cost, no payment, ties. */
export const ED = {
  group: '78'.repeat(12),
  e1: 'f1'.repeat(12),
  e2: 'f2'.repeat(12),
  nameless: '11'.repeat(12), // no name copied, birthday 3 December, a sale in the evening (no time slot)
  annaA: '12'.repeat(12), // "Anna Zeta", birthday 3 December, 20
  annaB: '13'.repeat(12), // the same name, another id: 20
  berta: '14'.repeat(12), // birthday 4 December; two products of the same quantity and a line with no code and no name
  zero: '15'.repeat(12), // a sale worth nothing
  pari: '16'.repeat(12), // paid 5 cash and 5 electronic
} as const;

/** The group with no place at all. */
export const EMPTY_GROUP = '79'.repeat(12);

/** Seeds the group of the edge cases and the group without places. */
export async function seedEdgeGroups(client: MongoClient, prefix: string): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const group = client.db(`${prefix}development_${ED.group}`);
  await common.collection('groups').insertMany([
    { _id: oid(ED.group), name: 'EDGE', settings: { stats: { openingTime: null, timeSlots: [{ start: 9, end: 12 }] } } },
    { _id: oid(EMPTY_GROUP), name: 'EMPTY' },
  ]);
  await group.collection('places').insertMany([
    { _id: oid(ED.e1), name: 'Edge', companyId: oid(IDS.company1), timezone: 'Europe/Rome', trash: false },
    { _id: oid(ED.e2), companyId: oid(IDS.company1), timezone: 'Europe/Rome', trash: false },
  ]);
  const at = (day: string, hour: number): string => `2026-11-${day}T${String(hour).padStart(2, '0')}:00:00Z`;
  const freeLine: Document = { freeProduct: true, qt: 1, price: { price: 5, taxed: 5, discount: 0, tax: 0 } };
  const edge = (date: string, total: number, customer: string, products: Document[], extra: Document = {}): Document =>
    sale({ placeId: oid(ED.e1), date, total, cash: total, products, extra: { companyId: oid(IDS.company1), customer: { _id: oid(customer), ...(customer === ED.nameless ? {} : { name: 'Anna', surname: 'Zeta' }) }, ...extra } });
  await group.collection('sales').insertMany([
    edge(at('05', 20), 20, ED.nameless, [pizza(2)]),
    edge(at('05', 10), 20, ED.annaA, [pizza(2)]),
    edge(at('05', 11), 20, ED.annaB, [pizza(2)]),
    edge(at('06', 10), 19, ED.berta, [pizza(2, 4), beer(2, 3), freeLine], { customer: { _id: oid(ED.berta), name: 'Berta', surname: 'Blu' }, cashAmount: 9, electronicAmount: 10 }),
    edge(at('07', 10), 0, ED.zero, [pizza(1, 0)], { customer: { _id: oid(ED.zero), name: 'Zero', surname: 'Pay' }, cashAmount: 0 }),
    edge(at('08', 10), 10, ED.pari, [pizza(1)], { customer: { _id: oid(ED.pari), name: 'Pari', surname: 'Merito' }, cashAmount: 5, electronicAmount: 5 }),
  ]);
  const contact = (id: string, extra: Document = {}): Document => ({ _id: oid(id), trash: false, ...extra });
  await group.collection('contacts').insertMany([
    contact(ED.nameless, { birthDate: new Date('1980-12-03T00:00:00Z') }),
    contact(ED.annaA, { birthDate: new Date('1980-12-03T00:00:00Z') }),
    contact(ED.annaB, { birthDate: new Date('1981-12-03T00:00:00Z') }),
    contact(ED.berta, { birthDate: new Date('1982-12-04T00:00:00Z') }),
    contact(ED.zero),
    contact(ED.pari),
  ]);
}

/** Seeds a group of 5100 customers with one sale each (and a contact each): enough rows to let the event loop go while they are added up, a cohort big enough for percentages, quintiles. */
export async function seedBigGroup(client: MongoClient, prefix: string, group: string, customers = 5100): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const db = client.db(`${prefix}development_${group}`);
  await common.collection('groups').insertOne({ _id: oid(group), name: 'BIG' });
  await db.collection('places').insertOne({ _id: oid(CR.p1), name: 'Big', companyId: oid(IDS.company1), timezone: 'Europe/Rome', trash: false });
  const ids = Array.from({ length: customers }, (_, index) => oid((index + 1).toString(16).padStart(24, '0')));
  await db.collection('sales').insertMany(ids.map((id, index) => sale({ placeId: oid(CR.p1), date: `2026-11-${String((index % 20) + 1).padStart(2, '0')}T12:00:00Z`, total: 10, cash: 10, products: [pizza(1)], extra: { customer: { _id: id, name: 'C', surname: String(index) } } })));
  await db.collection('contacts').insertMany(ids.map((id) => ({ _id: id, trash: false })));
}
