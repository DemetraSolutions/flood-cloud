import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { IDS, line, sale } from './stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);

/** Ids of the privacy fixture: a group of its own. */
export const PV = {
  group: '7f'.repeat(12),
  p1: 'e1'.repeat(12),
  p2: 'e2'.repeat(12),
  company1: IDS.company1,
  company2: IDS.company2,
  /** A visible operator (the only one whose user name may come out) and a hidden one. */
  opVisible: 'd7'.repeat(12),
  opHidden: 'd8'.repeat(12),
  /** A manual tag held by ten customers and one held by a single customer. */
  tagTen: '91'.repeat(12),
  tagOne: '92'.repeat(12),
} as const;

/** Every personal text of the fixture starts with this marker (case-insensitive): nothing that starts with it may ever be in an answer. */
export const MARKER = 'zq';

/** A customer id: the byte of a family repeated, then the number of the customer. */
export const cid = (family: string, n: number): string => family.repeat(11) + n.toString(16).padStart(2, '0');

const pad = (n: number): string => String(n).padStart(2, '0');

/** The families of customers. */
export const FAMILY = {
  /** 30 regulars: a sale in January, one in October and one in November; the first 12 were born in March, the 13th in July. */
  regular: 'a1',
  /** 12 new ones: a single sale in November. */
  fresh: 'a2',
  /** The one customer of the band `10+`: ten visits from September to November, worth 4321.09 in all. */
  whale: 'a3',
  /** Opted out of profiling, in the trash, a copy without an id. */
  optedOut: 'b5',
  trashed: 'b6',
} as const;

/** What a customer has in his contact (the markers) and in the copy of his sales (other markers: the names of the copy differ from the names of the contact). */
export interface Personal {
  readonly id: string;
  readonly contact: { readonly name: string; readonly surname: string; readonly companyName: string; readonly email: string; readonly telephone: string; readonly card: string };
  readonly copy: { readonly name: string; readonly surname: string; readonly companyName: string; readonly email: string };
  /** `YYYY-MM-DD`, or `null`. */
  readonly birth: string | null;
}

/** The personal data of the customer `n` of a family (every value is unique and recognizable). */
export function personal(family: string, n: number): Personal {
  const tag = `${family}${pad(n)}`;
  const day = family === FAMILY.regular && n <= 12 ? pad(n) : '17';
  const birth = family === FAMILY.regular && n <= 12 ? `${String(1980 + n)}-03-${day}` : family === FAMILY.regular && n === 13 ? '1984-07-17' : null;
  return {
    id: cid(family, n),
    contact: { name: `ZQNome${tag}`, surname: `ZQCognome${tag}`, companyName: `ZQRagione${tag}`, email: `zq.mail${tag}@zqtest.example`, telephone: `+39 3295${family.replace(/\D/g, '')}${pad(n)}${String(n * 7)}`, card: `ZQCARD${tag}` },
    copy: { name: `ZQVenditaNome${tag}`, surname: `ZQVenditaCognome${tag}`, companyName: `ZQVenditaRagione${tag}`, email: `zq.copia${tag}@zqtest.example` },
    birth,
  };
}

/** The amounts do not grow in an arithmetic progression (the mean of such a series is one of its terms, which would be a coincidence, not a leak). An amount with cents that never end in zero, so that the number printed in a JSON answer is the same as the one stored. */
const amount = (cents: number): number => (cents % 10 === 0 ? cents + 3 : cents) / 100;

/** The three amounts (January, October, November) of a regular. */
export const regularAmounts = (n: number): readonly number[] => [amount(3011 + ((n * n * 37 + n * 91) % 3999)), amount(4013 + ((n * n * 53 + n * 71) % 3997)), amount(5009 + ((n * n * 29 + n * 113) % 3989))];
/** The amount of a new customer. */
export const freshAmount = (n: number): number => amount(6007 + ((n * n * 41 + n * 97) % 3967));
/** The ten sales of the one customer of the band `10+`: nine of 412.31 and one of 610.30 (4321.09 in all). */
export const WHALE_SALES: readonly number[] = [...Array.from({ length: 9 }, () => 412.31), 610.3];
export const WHALE_TOTAL = 4321.09;
/** The days of the sales of that customer: none of them is a day of another customer. */
export const WHALE_DAYS: readonly string[] = ['2026-09-02', '2026-09-04', '2026-09-07', '2026-09-09', '2026-09-11', '2026-09-14', '2026-09-16', '2026-09-18', '2026-09-21', '2026-09-23'];
/** The amounts of the opted out customer, the one in the trash and the copy without an id. */
export const OPTED_OUT_AMOUNT = 777.77;
export const TRASHED_AMOUNT = 666.66;
export const NO_ID_AMOUNT = 555.55;
/** What a sale of nobody is worth. */
export const WALK_IN_AMOUNT = 7.77;

/** Every amount that belongs to a single customer. */
export function customerAmounts(): number[] {
  return [
    ...Array.from({ length: 30 }, (_, at) => [...regularAmounts(at + 1)]).flat(),
    ...Array.from({ length: 12 }, (_, at) => freshAmount(at + 1)),
    ...new Set(WHALE_SALES),
    OPTED_OUT_AMOUNT,
    TRASHED_AMOUNT,
    NO_ID_AMOUNT,
  ];
}

/** The customers that can be counted: 30 regulars, 12 new ones and the customer of the band `10+`. */
export const ELIGIBLE = 43;

const piece = (total: number): Document => line({ id: IDS.pizza, code: 'PIZ', name: { it: 'Pizza', en: 'Pizza EN' }, qt: 1, taxed: total, tax: 10, costs: true });

/** The sales of the fixture. */
export function privacySales(): Document[] {
  const sales: Document[] = [];
  let counter = 0;
  const add = (placeId: string, day: string, total: number, who: Personal | null, options: { userId?: string; extra?: Document } = {}): void => {
    const extra = options.extra ?? {};
    counter += 1;
    const company = placeId === PV.p2 ? PV.company2 : PV.company1;
    const copy: Document | null = who === null ? null : { _id: oid(who.id), name: who.copy.name, surname: who.copy.surname, companyName: who.copy.companyName, email: who.copy.email };
    sales.push(
      sale({
        placeId: oid(placeId),
        date: `${day}T12:00:00Z`,
        total,
        cash: total,
        products: [piece(total)],
        userId: options.userId ?? (counter % 4 < 2 ? PV.opVisible : PV.opHidden),
        extra: { companyId: oid(company), ...(copy === null ? {} : { customer: copy }), fidelityCard: { code: who === null ? 'none' : who.contact.card, card: { email: who === null ? 'none@example.test' : who.contact.email } }, specificPayments: [{ type: 'electronic', name: 'Visa', amount: total }], ...extra },
      }),
    );
  };
  for (let n = 1; n <= 30; n += 1) {
    const place = n % 2 === 0 ? PV.p2 : PV.p1;
    const [january, october, november] = regularAmounts(n) as [number, number, number];
    const who = personal(FAMILY.regular, n);
    add(place, '2026-01-12', january, who);
    add(place, '2026-10-14', october, who);
    add(place, '2026-11-14', november, who);
  }
  for (let n = 1; n <= 12; n += 1) {
    add(n % 2 === 0 ? PV.p2 : PV.p1, '2026-11-14', freshAmount(n), personal(FAMILY.fresh, n));
  }
  WHALE_DAYS.forEach((day, at) => {
    add(PV.p1, day, WHALE_SALES[at] as number, personal(FAMILY.whale, 1));
    // a sale of nobody for each operator on the same day: no cell of day, operator or place is the sale of the customer alone
    add(PV.p1, day, WALK_IN_AMOUNT, null, { userId: PV.opVisible });
    add(PV.p1, day, WALK_IN_AMOUNT, null, { userId: PV.opHidden });
  });
  add(PV.p1, '2026-11-14', OPTED_OUT_AMOUNT, personal(FAMILY.optedOut, 1));
  add(PV.p1, '2026-11-14', TRASHED_AMOUNT, personal(FAMILY.trashed, 1));
  // a copy without an id (a customer created at the till), with a name of its own
  add(PV.p1, '2026-11-14', NO_ID_AMOUNT, null, { extra: { customer: { name: 'ZQSenzaId', surname: 'ZQSenzaIdCognome', companyName: 'ZQSenzaIdRagione' } } });
  return sales;
}

/** The contacts, with every personal field filled. */
export function privacyContacts(): Document[] {
  const contact = (who: Personal, extra: Document = {}): Document => ({
    _id: oid(who.id),
    name: who.contact.name,
    surname: who.contact.surname,
    companyName: who.contact.companyName,
    email: [who.contact.email],
    telephone: [who.contact.telephone],
    fidelityCard: { code: who.contact.card },
    trash: false,
    ...(who.birth === null ? {} : { birthDate: new Date(`${who.birth}T00:00:00Z`) }),
    ...extra,
  });
  const list: Document[] = [];
  for (let n = 1; n <= 30; n += 1) {
    list.push(contact(personal(FAMILY.regular, n)));
  }
  for (let n = 1; n <= 12; n += 1) {
    list.push(contact(personal(FAMILY.fresh, n)));
  }
  list.push(contact(personal(FAMILY.whale, 1)));
  list.push(contact(personal(FAMILY.optedOut, 1), { profilingOptOut: true }));
  list.push(contact(personal(FAMILY.trashed, 1), { trash: true }));
  return list;
}

/** Creates the databases of the fixture. */
export async function seedPrivacyFixture(client: MongoClient, prefix: string): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const group = client.db(`${prefix}development_${PV.group}`);
  await common.collection('groups').insertOne({ _id: oid(PV.group), name: 'PRIVACY', settings: { stats: { openingTime: null } } });
  await common.collection('users').insertMany([
    { _id: oid(PV.opVisible), groupId: oid(PV.group), userName: 'cassiera', name: 'ZQNomeOperatore', surname: 'ZQCognomeOperatore' },
    { _id: oid(PV.opHidden), groupId: oid(PV.group), userName: 'ZQNascosto', name: 'ZQNomeNascosto', surname: 'ZQCognomeNascosto', settings: { hiddenInStats: true } },
  ]);
  await group.collection('places').insertMany([
    { _id: oid(PV.p1), name: 'Uno', companyId: oid(PV.company1), timezone: 'Europe/Rome', trash: false },
    { _id: oid(PV.p2), name: 'Due', companyId: oid(PV.company2), timezone: 'Europe/Rome', trash: false },
  ]);
  await group.collection('sales').insertMany(privacySales());
  await group.collection('contacts').insertMany(privacyContacts());
  await group.collection('crm_customer_tags').insertMany([
    ...Array.from({ length: 10 }, (_, at) => ({ customerId: oid(cid(FAMILY.regular, at + 1)), tagId: oid(PV.tagTen), origin: 'manual' })),
    { customerId: oid(cid(FAMILY.regular, 1)), tagId: oid(PV.tagOne), origin: 'manual' },
  ]);
  await group.collection('sales').createIndex({ 'customer._id': 1, date: 1 }, { partialFilterExpression: { 'customer._id': { $exists: true } } });
}
