import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { IDS, line, sale } from './stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);

/** Ids of the ST8 fixture: a group of its own (bundles, fees of categories, users, tips), so nothing of the other fixtures moves. */
export const S8 = {
  group: 'dd'.repeat(12),
  place: '6'.repeat(24),
  catRoot: 'a1'.repeat(12), // fee 5
  catSub: 'a2'.repeat(12), // fee 8
  catPlain: 'a3'.repeat(12), // no fee
  catNaN: 'a4'.repeat(12), // a fee that is not a number
  // products
  menu: 'b1'.repeat(12), // bundle: 1 x pizza (waste 10%) + 2 x drink = 4.4 + 3 = 7.4
  nested: 'b4'.repeat(12), // bundle: 2 x menu + 1 x drink (waste that is not a number) = 16.3
  cycleA: 'b5'.repeat(12), // cycle with cycleB: no cost
  cycleB: 'b6'.repeat(12),
  missing: 'b7'.repeat(12), // a component without cost: no cost
  badQuantity: 'b9'.repeat(12), // a component with a quantity that is not a number: no cost
  deep: 'ba'.repeat(12), // a chain of bundles deeper than the limit: no cost
  deepChain: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map((hex) => hex.repeat(12)),
  pizza: 'b2'.repeat(12), // component, average cost 4, and also sold (own cost 3)
  drink: 'b3'.repeat(12), // component, average cost 1.5
  noCost: 'b8'.repeat(12), // component without average cost
  zeroCost: 'bb'.repeat(12), // component whose average cost is 0: no cost
  zeroBundle: 'bc'.repeat(12), // bundle of the product with cost 0: no cost
  zeroLine: 'bd'.repeat(12), // bundle whose line carries costs of 0: the bundle fallback applies to the average cost, the simple cost is none
  // users
  maria: 'e1'.repeat(12), // Verdi Maria
  cassa: 'e2'.repeat(12), // no name: the user name
  hiddenSetting: 'e3'.repeat(12), // settings.hiddenInStats true
  hiddenResidue: 'e4'.repeat(12), // permissions.hiddenInStats (the residue) true
  notHidden: 'e5'.repeat(12), // settings false, residue true: not hidden
  encrypted: 'e6'.repeat(12), // personal data still encrypted: never shown, the user name instead
  foreign: 'e7'.repeat(12), // a user of ANOTHER group: never read
  gone: 'e8'.repeat(12), // not a user any more
  idle: 'e9'.repeat(12), // a user of the group with no sale at all
} as const;

const ciphertext = `${'a'.repeat(32)}$${'b'.repeat(32)}`;

/** The components of a bundle as the catalog stores them. */
const bundle = (...components: Array<[string, unknown, unknown?]>): Document[] => components.map(([id, quantity, waste]) => ({ _id: oid(id), quantity, ...(waste === undefined ? {} : { waste }) }));

const menu = (qt: number): Document => line({ id: S8.menu, code: 'MENU', name: { it: 'Menu', en: 'Menu EN' }, qt, taxed: 20, tax: 10, categories: [S8.catRoot, S8.catSub], sentBy: S8.maria, department: 'depA' });
const nested = (qt: number): Document => line({ id: S8.nested, code: 'NEST', name: { it: 'Annidato' }, qt, taxed: 40, tax: 10, categories: [S8.catRoot, S8.catPlain], sentBy: S8.hiddenSetting, department: 'depA' });
const cycle = (qt: number): Document => line({ id: S8.cycleA, code: 'CYC', name: { it: 'Ciclo' }, qt, taxed: 10, tax: 22, categories: [S8.catPlain], sentBy: S8.cassa });
const missing = (qt: number): Document => line({ id: S8.missing, code: 'MIS', name: { it: 'Manca' }, qt, taxed: 10, tax: 22, sentBy: S8.encrypted });
/** The pizza of the catalog: its own cost on the line (3), a fee of 0 of its own (the fallback of the categories must not replace it). */
const pizza = (qt: number): Document => line({ id: S8.pizza, code: 'PIZ', name: { it: 'Pizza' }, qt, taxed: 10, tax: 10, categories: [S8.catRoot, S8.catSub], sentBy: S8.hiddenResidue, department: 'depB', costs: true, fee: 0 });
const drink = (qt: number): Document => line({ id: S8.drink, code: 'DRK', name: { it: 'Bibita' }, qt, taxed: 3, tax: 22, categories: [S8.catNaN], sentBy: S8.notHidden });
const free = (qt: number): Document => line({ code: 'FREE', name: 'Libero', qt, taxed: 5, tax: 10, sentBy: S8.maria, department: 'depFree' });
const tip = (qt: number): Document => line({ code: '000-tip', qt, taxed: 3 });
const total = (products: Document[]): number => Math.round(products.reduce((sum, product) => sum + (product['qt'] as number) * ((product['price'] as Document)['taxed'] as number), 0) * 100) / 100;

/** A fiscal sale of the fixture place for the user (`undefined`: none), paid in cash. */
function entry(date: string, user: string | undefined, products: Document[]): Document {
  return sale({ placeId: S8.place, date, total: total(products), cash: total(products), products, ...(user === undefined ? {} : { userId: user }) });
}

/** The sales of 2026-05-10: costs of 0, texts to clean (read apart from the others, so the numbers of the other days do not move). */
export function st8CleanupSales(): Document[] {
  const zeroLine = line({ id: S8.zeroLine, code: 'ZL', name: { it: 'Zero' }, qt: 2, taxed: 10, tax: 10, categories: [S8.catPlain] });
  zeroLine['lastAveragePrice'] = { total: { averagePrice: 0 } };
  zeroLine['simpleCost'] = 0;
  const zeroBundle = line({ id: S8.zeroBundle, code: 'ZB', name: { it: 'Zero bundle' }, qt: 1, taxed: 10, tax: 10 });
  const dirty = line({ id: S8.drink, code: ' DR\u202eK\u0001 ', name: { it: ` Bib\u0007ita${'x'.repeat(100)}` }, qt: 1, taxed: 3, tax: 22 });
  return [entry('2026-05-10T10:00:00Z', S8.maria, [zeroLine, zeroBundle, dirty])];
}

/** A line that carries only the net price (`price.taxed` is 0, as in the invoices an integration writes). */
function netOnly(options: { id?: string; code: string; qt: number; net: number; tax?: number }): Document {
  const product = line({ ...(options.id === undefined ? {} : { id: options.id }), code: options.code, qt: options.qt, taxed: 1, ...(options.tax === undefined ? {} : { tax: options.tax }) });
  const price = product['price'] as Document;
  price['price'] = options.net;
  price['taxed'] = 0;
  return product;
}

/** The sales of 2026-05-11: lines with a net price only, and sales with nothing to carry their revenue. */
export function st8UnallocatedSales(): Document[] {
  const at = (date: string, total: number, products: Document[]): Document => sale({ placeId: S8.place, date, total, cash: total, products, userId: S8.maria });
  return [
    // 920 = 10 x 100 net + 1 x -163.6363... net, tax 10%: the lines carry the net price only
    at('2026-05-11T09:00:00Z', 920, [netOnly({ id: S8.menu, code: 'MENU', qt: 10, net: 100, tax: 10 }), netOnly({ code: 'CRED', qt: 1, net: -163.63636363636363, tax: 10 })]),
    // a net price with no tax is the taxed price
    at('2026-05-11T10:00:00Z', 20, [netOnly({ id: S8.drink, code: 'DRK', qt: 2, net: 10 })]),
    // no line at all, and lines worth nothing: the revenue goes on the line that is not a product
    at('2026-05-11T11:00:00Z', 50, []),
    at('2026-05-11T12:00:00Z', 30, [netOnly({ code: 'ZERO', qt: 1, net: 0 })]),
  ];
}

/** The sales of the ST8 fixture, from 2026-05-02 to 2026-05-09 (midday in Rome, the accounting day starts at midnight). */
export function st8Sales(): Document[] {
  const part = { table: { originalTable: { id: 't1' }, startDate: 'S1' } };
  return [
    entry('2026-05-02T10:00:00Z', S8.maria, [menu(3), tip(1)]),
    entry('2026-05-03T10:00:00Z', S8.maria, [menu(1), nested(2), tip(2)]),
    entry('2026-05-04T10:00:00Z', S8.cassa, [cycle(2), missing(1), pizza(2), drink(4), free(3)]),
    entry('2026-05-05T10:00:00Z', S8.hiddenSetting, [pizza(1), nested(1), tip(1)]),
    entry('2026-05-06T10:00:00Z', S8.hiddenResidue, [menu(2), free(1), tip(3)]),
    entry('2026-05-06T11:00:00Z', S8.notHidden, [drink(2), pizza(1)]),
    entry('2026-05-07T10:00:00Z', S8.encrypted, [menu(1), cycle(1)]),
    // the user of another group and one that does not exist any more
    entry('2026-05-08T10:00:00Z', S8.foreign, [menu(1), tip(1)]),
    entry('2026-05-08T11:00:00Z', S8.gone, [pizza(1)]),
    entry('2026-05-09T10:00:00Z', undefined, [free(2), drink(1), tip(2)]),
    // 2026-05-09: a split bill with two tips on the parent; the fiscal part pays 10 of 30 (a third), the other part is not fiscal
    sale({ placeId: S8.place, date: '2026-05-09T12:00:00Z', total: 10, cash: 10, userId: S8.maria, products: [line({ code: '000-fullMeal', qt: 1, taxed: 10 })], extra: part }),
    sale({ placeId: S8.place, date: '2026-05-09T12:05:00Z', total: 20, cash: 20, userId: S8.cassa, products: [line({ code: '000-fullMeal', qt: 1, taxed: 20 })], extra: { sType: true, ...part } }),
    sale({ placeId: S8.place, date: '2026-05-09T12:10:00Z', total: 30, receiptType: 'partitioned', userId: S8.hiddenSetting, products: [menu(1), tip(2)], extra: part }),
  ];
}

/** Writes the ST8 group: its database (place, categories, products, sales) and, in the common database, the group and the users. */
export async function seedSt8Fixture(client: MongoClient, prefix: string): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const group = client.db(`${prefix}development_${S8.group}`);
  await common.collection('groups').insertOne({ _id: oid(S8.group), name: 'D', settings: { stats: { openingTime: null } } });
  const user = (id: string, fields: Document, groupId: string = S8.group): Document => ({ _id: oid(id), groupId: oid(groupId), password: 'SECRET-HASH', pin: '1234', tokens: ['SECRET-TOKEN'], email: 'secret@example.test', telephone: '000', avatar: 'SECRET-AVATAR', ...fields });
  await common.collection('users').insertMany([
    user(S8.maria, { name: 'Maria', surname: 'Verdi', userName: 'maria.verdi', settings: { hiddenInStats: false } }),
    user(S8.cassa, { userName: 'cassa.uno', name: '', surname: '  ' }),
    user(S8.hiddenSetting, { name: 'Nascosto', userName: 'nascosto', settings: { hiddenInStats: true } }),
    user(S8.hiddenResidue, { surname: 'Residuo', userName: 'residuo', permissions: { hiddenInStats: true } }),
    user(S8.notHidden, { name: 'Visibile', userName: 'visibile', settings: { hiddenInStats: false }, permissions: { hiddenInStats: true } }),
    user(S8.encrypted, { name: ciphertext, surname: ciphertext, userName: 'enc.user' }),
    user(S8.idle, { name: 'Senza', surname: 'Vendite', userName: 'idle' }),
    user(S8.foreign, { name: 'Straniero', surname: 'Altrove', userName: 'foreign', settings: { hiddenInStats: true } }, IDS.groupB),
  ]);
  await group.collection('places').insertOne({ _id: oid(S8.place), name: 'Fee', companyId: oid(IDS.company1), timezone: 'Europe/Rome', trash: false });
  await group.collection('products_categories').insertMany([
    { _id: oid(S8.catRoot), name: { it: 'Radice' }, roomsSettings: { percentageFee: 5 } },
    { _id: oid(S8.catSub), name: { it: 'Figlia' }, roomsSettings: { percentageFee: 8 } },
    { _id: oid(S8.catPlain), name: { it: 'Senza fee' }, roomsSettings: {} },
    { _id: oid(S8.catNaN), name: { it: 'Fee non numerica' }, roomsSettings: { percentageFee: 'x' } },
  ]);
  const chain = S8.deepChain;
  await group.collection('products').insertMany([
    { _id: oid(S8.pizza), code: 'PIZ', lastAveragePrice: { total: { averagePrice: 4 } }, secret: 'SECRET-PRODUCT' },
    { _id: oid(S8.drink), code: 'DRK', lastAveragePrice: { total: { averagePrice: 1.5 } } },
    { _id: oid(S8.noCost), code: 'NOC', lastAveragePrice: { total: { averagePrice: 'n/a' } } },
    { _id: oid(S8.zeroCost), code: 'ZER', lastAveragePrice: { total: { averagePrice: 0 } } },
    { _id: oid(S8.zeroBundle), code: 'ZB', bundleProducts: bundle([S8.zeroCost, 1]) },
    { _id: oid(S8.zeroLine), code: 'ZL', bundleProducts: bundle([S8.drink, 2]) }, // 2 x 1.5 = 3 a unit
    { _id: oid(S8.menu), code: 'MENU', bundleProducts: bundle([S8.pizza, 1, 10], [S8.drink, 2, null]) },
    { _id: oid(S8.nested), code: 'NEST', bundleProducts: bundle([S8.menu, 2], [S8.drink, 1, 'bad']) },
    { _id: oid(S8.cycleA), code: 'CYC', bundleProducts: bundle([S8.cycleB, 1]) },
    { _id: oid(S8.cycleB), code: 'CYB', bundleProducts: bundle([S8.cycleA, 1]) },
    { _id: oid(S8.missing), code: 'MIS', bundleProducts: bundle([S8.noCost, 1]) },
    { _id: oid(S8.badQuantity), code: 'BAD', bundleProducts: bundle([S8.pizza, 'x']) },
    // six levels of bundles inside bundles below the top one: the last is too deep
    ...chain.map((id, position) => ({ _id: oid(id), bundleProducts: position === chain.length - 1 ? bundle([S8.drink, 1]) : bundle([chain[position + 1] as string, 1]) })),
    { _id: oid(S8.deep), bundleProducts: bundle([chain[0] as string, 1]) },
  ]);
  await group.collection('sales').insertMany([...st8Sales(), ...st8CleanupSales(), ...st8UnallocatedSales()]);
}
