import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { IDS, line, sale } from './stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);

/** A customer id of a family (the byte of the family repeated, then the number of the customer). */
export const cid = (family: string, n: number): string => family.repeat(11) + n.toString(16).padStart(2, '0');

/** Ids of the trends fixture: groups of their own. */
export const TR = {
  group: '7a'.repeat(12),
  /** A group with ten new customers and nobody dormant. */
  noDormant: '7b'.repeat(12),
  /** A group with ten new customers and four dormant ones. */
  fewDormant: '7c'.repeat(12),
  /** A group with forty new customers in November and three returning ones. */
  fewReturning: '7e'.repeat(12),
  /** A group with no place at all. */
  empty: '7d'.repeat(12),
  p1: 'b1'.repeat(12), // Uno, company 1
  p2: 'b2'.repeat(12), // Due, company 2
  p3: 'b3'.repeat(12), // Tre, company 1, in the trash
  p4: 'b4'.repeat(12), // Quattro, company 3, no sale at all
  company1: IDS.company1,
  company2: IDS.company2,
  company3: 'c3'.repeat(12),
  /** A tag of a manual kind given to ten customers, one given to one, a trashed place, a product that does not exist. */
  tagTen: '51'.repeat(12),
  tagOne: '52'.repeat(12),
  /** A tag of an earned kind, stored for ten regulars and two minors. */
  tagEarned: '53'.repeat(12),
  goneProduct: 'ee'.repeat(12),
} as const;

/** The families of customers of the main group, and what each one is. */
export const FAMILY = {
  /** 22 regulars: a sale in January, one in October and one in November (returning); the first 11 also in February; the first 12 were born in March 1990. */
  regular: 'a1',
  /** 3 frequent ones: January, then five visits in the period (September to November). */
  frequent: 'a2',
  /** 12 new ones: one sale in November (the first of them is worth 1000); the first was born in July 1985, the second on 30 November 2008 (18 that day), the third on 1 December 2008. */
  fresh: 'a3',
  /** 11 dormant ones: one sale in February; all were born in June 1980. */
  dormant: 'a4',
  /** 3 minors: one sale in March; all were born on 5 March 2010. */
  minor: 'a5',
  /** 6 new ones of the second place. */
  second: 'a6',
  /** Never counted: opted out, contact in the trash, contact deleted, no contact. */
  optedOut: 'b5',
  trashed: 'b6',
  deleted: 'b7',
  noContact: 'b8',
} as const;

/** Every text that is personal in the fixture: it must never be in an answer, a log or an error. */
export const PERSONAL = ['NOMEXX', 'COGNOMEXX', 'SECRETMAIL', 'SECRETPHONE', 'RAGIONESOCIALEXX'] as const;

const piece = (total: number): Document => line({ id: IDS.pizza, code: 'PIZ', name: { it: 'Pizza', en: 'Pizza EN' }, qt: 1, taxed: total, tax: 10, costs: true });

/** The customer copy of a sale: a name and a surname that must never come out. */
const copy = (id: string): Document => ({ _id: oid(id), name: `NOMEXX${id.slice(-4)}`, surname: `COGNOMEXX${id.slice(-4)}`, companyName: 'RAGIONESOCIALEXX' });

type Visit = { readonly place: string; readonly day: string; readonly total: number };

/** The sales of a customer: one per visit at noon UTC (the accounting day is the same in Rome). */
function visits(id: string, list: readonly Visit[]): Document[] {
  return list.map(({ place, day, total }) => sale({ placeId: oid(place), date: `${day}T12:00:00Z`, total, cash: total, products: [piece(total)], extra: { companyId: oid(place === TR.p2 ? TR.company2 : TR.company1), customer: copy(id) } }));
}

/** What the main group sells and to whom. The period of the tests is September to November 2026 (the instant is 2 December 2026 in Rome); the profiling window of 12 months starts on 1 December 2025. */
export function trendsSales(): Document[] {
  const sales: Document[] = [];
  const at = (day: string, total: number, place: string = TR.p1): Visit => ({ place, day, total });
  for (let n = 1; n <= 22; n += 1) {
    const feb = n <= 11 ? [at('2026-02-10', 20)] : [];
    sales.push(...visits(cid(FAMILY.regular, n), [at('2026-01-12', 20), ...feb, at('2026-10-14', 20), at('2026-11-14', 20)]));
  }
  for (let n = 1; n <= 3; n += 1) {
    sales.push(...visits(cid(FAMILY.frequent, n), [at('2026-01-12', 30), at('2026-09-03', 30), at('2026-09-17', 30), at('2026-10-08', 30), at('2026-10-22', 30), at('2026-11-12', 30)]));
  }
  for (let n = 1; n <= 12; n += 1) {
    sales.push(...visits(cid(FAMILY.fresh, n), [at('2026-11-10', n === 1 ? 1000 : 15)]));
  }
  for (let n = 1; n <= 11; n += 1) {
    sales.push(...visits(cid(FAMILY.dormant, n), [at('2026-02-20', 25)]));
  }
  for (let n = 1; n <= 3; n += 1) {
    sales.push(...visits(cid(FAMILY.minor, n), [at('2026-03-10', 25)]));
  }
  for (let n = 1; n <= 6; n += 1) {
    sales.push(...visits(cid(FAMILY.second, n), [at('2026-11-12', 20, TR.p2)]));
  }
  for (const family of [FAMILY.optedOut, FAMILY.trashed, FAMILY.deleted, FAMILY.noContact]) {
    sales.push(...visits(cid(family, 1), [at('2026-11-14', 777)]));
  }
  // a sale of nobody, a copy without an id, and a regular's sale in the place that is in the trash
  sales.push(sale({ placeId: oid(TR.p1), date: '2026-11-15T12:00:00Z', total: 40, cash: 40, products: [piece(40)] }));
  sales.push(sale({ placeId: oid(TR.p1), date: '2026-11-15T13:00:00Z', total: 41, cash: 41, products: [piece(41)], extra: { customer: { name: 'NOMEXXwalkin' } } }));
  sales.push(...visits(cid(FAMILY.regular, 1), [at('2026-11-20', 500, TR.p3)]));
  return sales;
}

/** The contacts: every personal value is a marker that must never come out. */
export function trendsContacts(): Document[] {
  const contact = (id: string, extra: Document = {}): Document => ({ _id: oid(id), name: 'NOMEXX', surname: 'COGNOMEXX', email: [`SECRETMAIL${id.slice(-4)}@example.test`], telephone: ['+39 SECRETPHONE'], trash: false, ...extra });
  const born = (date: string): Document => ({ birthDate: new Date(`${date}T00:00:00Z`) });
  const list: Document[] = [];
  for (let n = 1; n <= 22; n += 1) {
    list.push(contact(cid(FAMILY.regular, n), n <= 12 ? born(`1990-03-${String(n).padStart(2, '0')}`) : {}));
  }
  for (let n = 1; n <= 3; n += 1) {
    list.push(contact(cid(FAMILY.frequent, n)));
  }
  const freshBirths: Record<number, string> = { 1: '1985-07-10', 2: '2008-11-30', 3: '2008-12-01' };
  for (let n = 1; n <= 12; n += 1) {
    list.push(contact(cid(FAMILY.fresh, n), freshBirths[n] === undefined ? {} : born(freshBirths[n] as string)));
  }
  for (let n = 1; n <= 11; n += 1) {
    list.push(contact(cid(FAMILY.dormant, n), born(`1980-06-${String(n).padStart(2, '0')}`)));
  }
  for (let n = 1; n <= 3; n += 1) {
    list.push(contact(cid(FAMILY.minor, n), born('2010-03-05')));
  }
  for (let n = 1; n <= 6; n += 1) {
    list.push(contact(cid(FAMILY.second, n)));
  }
  list.push(contact(cid(FAMILY.optedOut, 1), { profilingOptOut: true, ...born('1990-03-15') }));
  list.push(contact(cid(FAMILY.trashed, 1), { trash: true, ...born('1990-03-16') }));
  list.push(contact(cid(FAMILY.deleted, 1), { deleted: true, ...born('1990-03-17') }));
  return list;
}

/** A small group: `fresh` customers with one sale in November and `old` with one in March. */
async function seedSmallGroup(client: MongoClient, prefix: string, group: string, fresh: number, old: number): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const db = client.db(`${prefix}development_${group}`);
  await common.collection('groups').insertOne({ _id: oid(group), name: 'SMALL', settings: { stats: { openingTime: null } } });
  await db.collection('places').insertOne({ _id: oid(TR.p1), name: 'Uno', companyId: oid(TR.company1), timezone: 'Europe/Rome', trash: false });
  const sales: Document[] = [];
  const contacts: Document[] = [];
  for (let n = 1; n <= fresh + old; n += 1) {
    const id = cid('c4', n);
    sales.push(...visits(id, [{ place: TR.p1, day: n <= fresh ? '2026-11-10' : '2026-03-10', total: 20 }]));
    contacts.push({ _id: oid(id), trash: false });
  }
  await db.collection('sales').insertMany(sales);
  await db.collection('contacts').insertMany(contacts);
}

/** A group with `fresh` customers whose only sale is in November and `again` whose first sale is in January and who came back in November. */
async function seedReturningGroup(client: MongoClient, prefix: string, group: string, fresh: number, again: number): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const db = client.db(`${prefix}development_${group}`);
  await common.collection('groups').insertOne({ _id: oid(group), name: 'SMALL', settings: { stats: { openingTime: null } } });
  await db.collection('places').insertOne({ _id: oid(TR.p1), name: 'Uno', companyId: oid(TR.company1), timezone: 'Europe/Rome', trash: false });
  const sales: Document[] = [];
  const contacts: Document[] = [];
  for (let n = 1; n <= fresh + again; n += 1) {
    const id = cid('c5', n);
    const days = n <= fresh ? ['2026-11-10'] : ['2026-01-10', '2026-11-10'];
    sales.push(...visits(id, days.map((day) => ({ place: TR.p1, day, total: 20 }))));
    contacts.push({ _id: oid(id), trash: false });
  }
  await db.collection('sales').insertMany(sales);
  await db.collection('contacts').insertMany(contacts);
}

/** Creates the databases of the trends fixture. */
export async function seedTrendsFixture(client: MongoClient, prefix: string): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const group = client.db(`${prefix}development_${TR.group}`);
  await common.collection('groups').insertMany([
    { _id: oid(TR.group), name: 'TRENDS', settings: { stats: { openingTime: null } } },
    { _id: oid(TR.empty), name: 'NOTHING' },
  ]);
  await group.collection('places').insertMany([
    { _id: oid(TR.p1), name: 'Uno', companyId: oid(TR.company1), timezone: 'Europe/Rome', trash: false },
    { _id: oid(TR.p2), name: 'Due', companyId: oid(TR.company2), timezone: 'Europe/Rome', trash: false },
    { _id: oid(TR.p3), name: 'Tre', companyId: oid(TR.company1), timezone: 'Europe/Rome', trash: true },
    { _id: oid(TR.p4), name: 'Quattro', companyId: oid(TR.company3), timezone: 'Europe/Rome', trash: false },
  ]);
  await group.collection('sales').insertMany(trendsSales());
  await group.collection('contacts').insertMany(trendsContacts());
  await group.collection('crm_customer_tags').insertMany([
    ...Array.from({ length: 10 }, (_, at) => ({ customerId: oid(cid(FAMILY.regular, at + 1)), tagId: oid(TR.tagTen), origin: 'manual' })),
    { customerId: oid(cid(FAMILY.fresh, 1)), tagId: oid(TR.tagOne), origin: 'manual' },
    // the minors (three who bought in March, one who turned 18 the day after the period) hold saved tags too: a saved tag must not count them
    ...Array.from({ length: 3 }, (_, at) => ({ customerId: oid(cid(FAMILY.minor, at + 1)), tagId: oid(TR.tagTen), origin: 'manual' })),
    ...Array.from({ length: 10 }, (_, at) => ({ customerId: oid(cid(FAMILY.regular, at + 1)), tagId: oid(TR.tagEarned), origin: 'earned' })),
    ...Array.from({ length: 2 }, (_, at) => ({ customerId: oid(cid(FAMILY.minor, at + 1)), tagId: oid(TR.tagEarned), origin: 'earned' })),
    // a customer that opted out has a tag too: it is counted nowhere
    { customerId: oid(cid(FAMILY.optedOut, 1)), tagId: oid(TR.tagTen), origin: 'manual' },
  ]);
  await group.collection('sales').createIndex({ 'customer._id': 1, date: 1 }, { partialFilterExpression: { 'customer._id': { $exists: true } } });
  await seedSmallGroup(client, prefix, TR.noDormant, 10, 0);
  await seedSmallGroup(client, prefix, TR.fewDormant, 10, 4);
  await seedReturningGroup(client, prefix, TR.fewReturning, 40, 3);
}
