import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { line, sale } from './stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);

/** Ids of the ST10 fixture: a group of its own, so nothing of the other fixtures moves. */
export const S10 = {
  group: '10'.repeat(12),
  p1: 'a1'.repeat(12), // company Alfa, a room
  p2: 'a2'.repeat(12), // company Alfa, a room with the same id and another name
  p3: 'a3'.repeat(12), // company Beta, no room
  alfa: 'c3'.repeat(12),
  beta: 'c4'.repeat(12),
  u1: 'b1'.repeat(12),
  u2: 'b2'.repeat(12),
  u3: 'b3'.repeat(12),
  hidden: 'b4'.repeat(12),
  customerA: 'd1'.repeat(12),
  customerB: 'd2'.repeat(12),
  cat: 'e5'.repeat(12),
  pa: 'e6'.repeat(12),
  pb: 'e7'.repeat(12),
} as const;

/** A product line: `A` costs 10 with 22% tax, `B` costs 5 with 10% tax (unit price with tax given). */
const lineA = (qt: number, taxed = 10): Document => line({ id: S10.pa, code: 'PA', name: { it: 'Prodotto A' }, qt, taxed, tax: 22, categories: [S10.cat] });
const lineB = (qt: number, taxed = 5): Document => line({ id: S10.pb, code: 'PB', name: { it: 'Prodotto B' }, qt, taxed, tax: 10, categories: [S10.cat] });

/**
 * The sales of the fixture (accounting days 2026-05-04 and 2026-05-05, midnight start, Europe/Rome; every sale at 10:00 UTC).
 * Day 4: Place 1: S1 10 (table, room r1, table user u2, customer A, takings u1), S2 20 (delivery, delivery user u3, takings u1); Place 2: S5 8 (takings u1).
 * Day 5: Place 1: S3 5 (electronic, takings u2, customer B), a canceled one of 7; Place 3: S6 12 (takings of the hidden user).
 */
export function st10Sales(): Document[] {
  const at = (day: number): string => `2026-05-0${String(day)}T10:00:00Z`;
  const date = new Date('2026-05-04T20:00:00Z');
  return [
    sale({ placeId: oid(S10.p1), date: at(4), total: 10, cash: 10, products: [lineA(1)], userId: S10.u1, extra: { companyId: oid(S10.alfa), table: { originalTable: { id: 't1', roomId: 'r1' }, userId: oid(S10.u2) }, customer: { _id: oid(S10.customerA), name: 'Anna', surname: 'Rossi' } } }),
    sale({ placeId: oid(S10.p1), date: at(4), total: 20, cash: 20, products: [lineA(2)], userId: S10.u1, extra: { companyId: oid(S10.alfa), delivery: { type: 'delivery', date, userId: oid(S10.u3) } } }),
    sale({ placeId: oid(S10.p1), date: at(5), total: 5, electronic: 5, products: [lineB(1)], userId: S10.u2, extra: { companyId: oid(S10.alfa), customer: { _id: oid(S10.customerB), name: 'Bruno', surname: 'Bianchi' } } }),
    sale({ placeId: oid(S10.p1), date: at(5), total: 7, cash: 7, products: [lineA(1, 7)], userId: S10.u1, extra: { companyId: oid(S10.alfa), fiscalState: 'canceled' } }),
    sale({ placeId: oid(S10.p2), date: at(4), total: 8, cash: 8, products: [lineB(2, 4)], userId: S10.u1, extra: { companyId: oid(S10.alfa) } }),
    sale({ placeId: oid(S10.p3), date: at(5), total: 12, cash: 12, products: [lineA(1, 12)], userId: S10.hidden, extra: { companyId: oid(S10.beta) } }),
  ];
}

/** A log of the rooms with fields the layer must never read. */
function log(placeId: string, date: string, userId: string, body: Document): Document {
  return { placeId: oid(placeId), date: new Date(date), userId: oid(userId), log: { ...body, secret: 'SECRET-LOG' }, other: 'SECRET-OTHER' };
}

/** The logs of the fixture: what each one feeds is in the comment. */
export function st10Logs(): Document[] {
  return [
    log(S10.p1, '2026-05-04T10:00:00Z', S10.u1, { operation: 'delete_product', product: { qt: 2, price: { taxed: 3 }, sent: true, name: 'SECRET-NAME' } }), // sent product, 2 x 3 = 6
    log(S10.p1, '2026-05-04T11:00:00Z', S10.u1, { operation: 'delete_product', product: { qt: 1, price: { taxed: 4 }, sent: false } }), // unsent product, 4
    log(S10.p1, '2026-05-05T10:00:00Z', S10.u2, { operation: 'quantity_change', product: { qt: 1 } }),
    log(S10.p1, '2026-05-05T11:00:00Z', S10.u2, { operation: 'price_change' }),
    log(S10.p1, '2026-05-05T12:00:00Z', S10.u2, { operation: 'discount_on_total', checkout: { finalTotalCheckout: 18, finalTotalCheckoutWithoutDiscount: 20 } }), // 2
    log(S10.p1, '2026-05-05T13:00:00Z', S10.u2, { operation: 'delivery_takeaway_delete', checkout: { finalTotalCheckout: 9 } }),
    log(S10.p1, '2026-05-05T14:00:00Z', S10.u2, { operation: 'delivery_takeaway_delete_product', product: { qt: 3, price: { taxed: 2 } } }), // 6
    log(S10.p3, '2026-05-05T10:00:00Z', S10.u2, { operation: 'delete_table', checkout: { finalTotalCheckout: 30, products: [{ sent: true }], table: { status: 'PREBILLING' } } }), // sent table 30, pre-bill 30
    log(S10.p3, '2026-05-05T11:00:00Z', S10.u2, { operation: 'auto_delete_table', checkout: { finalTotalCheckout: 15, products: [{ sent: false }, {}], table: { status: 'BUSY' } } }), // unsent table 15
    log(S10.p3, '2026-05-05T12:00:00Z', S10.u2, { operation: 'delete_table', checkout: { finalTotalCheckout: 'x', products: 'not a list' } }), // unsent table worth nothing
    log(S10.p2, '2026-05-04T10:00:00Z', S10.u1, { operation: 'delete_product', product: { qt: 'many', price: { taxed: 9 }, sent: true } }), // sent, a quantity that is no number: counted, worth 0
    log(S10.p1, '2026-05-03T10:00:00Z', S10.u1, { operation: 'price_change' }), // before the period
    log(S10.p1, '2026-05-05T15:00:00Z', S10.u1, { operation: 'price_change', product: {} }), // another user
  ];
}

/** The fiscal documents of the fixture: a credit note of 5 in place 1 (day 4) and a deferred invoice TD24 of 40 in place 3 (day 5). */
export function st10Documents(): Document[] {
  return [
    { type: 'credit-note', placeId: oid(S10.p1), companyId: oid(S10.alfa), date: new Date('2026-05-04T12:00:00Z'), total: 5 },
    { type: 'invoice', placeId: oid(S10.p3), companyId: oid(S10.beta), date: new Date('2026-05-05T12:00:00Z'), total: 40, fattura_elettronica: { tipo: 'TD24' } },
  ];
}

/** Writes the ST10 group: its database (places with rooms, companies, categories, products, sales, logs, documents) and, in the common database, the group and its users. */
export async function seedSt10Fixture(client: MongoClient, prefix: string): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const group = client.db(`${prefix}development_${S10.group}`);
  await common.collection('groups').insertOne({ _id: oid(S10.group), name: 'T', settings: { stats: { openingTime: null } } });
  const user = (id: string, name: string, surname: string, extra: Document = {}): Document => ({ _id: oid(id), groupId: oid(S10.group), name, surname, userName: name.toLowerCase(), ...extra });
  await common.collection('users').insertMany([
    user(S10.u1, 'Mario', 'Rossi'),
    user(S10.u2, 'Luca', 'Verdi'),
    user(S10.u3, 'Sara', 'Neri'),
    user(S10.hidden, 'Hidden', 'User', { settings: { hiddenInStats: true } }),
  ]);
  await group.collection('places').insertMany([
    { _id: oid(S10.p1), name: 'Uno', companyId: oid(S10.alfa), timezone: 'Europe/Rome', rooms: [{ id: 'r1', name: 'Sala 1', tables: [{ id: 'secret' }] }, { id: 5, name: 'no' }, 'bad'], trash: false },
    { _id: oid(S10.p2), name: 'Due', companyId: oid(S10.alfa), timezone: 'Europe/Rome', rooms: [{ id: 'r1', name: 'Veranda' }], trash: false },
    { _id: oid(S10.p3), name: 'Tre', companyId: oid(S10.beta), timezone: 'Europe/Rome', trash: false },
  ]);
  await group.collection('companies').insertMany([
    { _id: oid(S10.alfa), name: 'Alfa' },
    { _id: oid(S10.beta), name: 'Beta' },
  ]);
  await group.collection('products_categories').insertOne({ _id: oid(S10.cat), name: { it: 'Tutto' } });
  await group.collection('sales').insertMany(st10Sales());
  await group.collection('logs_rooms').insertMany(st10Logs());
  await group.collection('documents').insertMany(st10Documents());
}
