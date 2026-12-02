import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import { IDS, line, sale } from './stats-fixture.ts';

const oid = (hex: string): ObjectId => ObjectId.createFromHexString(hex);

/** Ids of the ST9 fixture: a group of its own (customers, TGM lines, winnings of the games), so nothing of the other fixtures moves. */
export const S9 = {
  group: 'ee'.repeat(12),
  rome: '7'.repeat(24), // Rome, the company of the fixture
  newYork: '8'.repeat(24), // New York, no company
  foreignPlace: '9'.repeat(24), // not a place of the group: its winnings are never read
  catTobacco: '71'.repeat(12), // tgm.type true
  catTobaccoChild: '72'.repeat(12), // no kind of its own: under the tobacco one
  catGames: '73'.repeat(12), // tgm.type 'games'
  catFood: '74'.repeat(12), // tgm.type false
  game1: '75'.repeat(12), // code and name
  game2: '76'.repeat(12), // code only
  game3: '7a'.repeat(12), // name only
  goneGame: '78'.repeat(12), // not in the catalog any more
  acme: '51'.repeat(12), // company name
  mario: '52'.repeat(12), // name and surname
  hidden: '53'.repeat(12), // name still encrypted
  onlyCanceled: '54'.repeat(12), // a customer of a canceled sale only
  nyOnly: '55'.repeat(12), // a customer seen only in New York, with a name full of control characters and too long
} as const;

const ciphertext = `${'a'.repeat(32)}$${'b'.repeat(32)}`;

/** A line with a product type (`tobaccos`, `games`, `monopoly`, `product`) and the categories of its path. */
function typed(options: { id?: string; code: string; type: string; qt: number; taxed: number; categories?: string[] }): Document {
  const product = line({ ...(options.id === undefined ? {} : { id: options.id }), code: options.code, name: { it: options.code }, qt: options.qt, taxed: options.taxed, ...(options.categories === undefined ? {} : { categories: options.categories }) });
  product['type'] = options.type;
  return product;
}

/** A fiscal sale of the fixture (paid in cash), with the customer copy given (`undefined`: none). */
function entry(placeId: string, date: string, products: Document[], extra: Document = {}): Document {
  const total = Math.round(products.reduce((sum, product) => sum + (product['qt'] as number) * ((product['price'] as Document)['taxed'] as number), 0) * 100) / 100;
  return sale({ placeId, date, total, cash: total, products, extra });
}

const food = (qt: number, taxed: number): Document => typed({ id: IDS.pizza, code: 'FOOD', type: 'product', qt, taxed, categories: [S9.catFood] });

/** The sales of the ST9 fixture, from 2026-05-01 to 2026-05-12 (midday UTC: the same accounting day in Rome and in New York). */
export function st9Sales(): Document[] {
  const { rome, newYork } = S9;
  const acme = { customer: { _id: oid(S9.acme), companyName: 'Acme Srl', name: 'x', surname: 'y' } };
  const mario = { customer: { _id: oid(S9.mario), name: 'Mario', surname: 'Rossi' } };
  return [
    // May 1
    entry(rome, '2026-05-01T10:00:00Z', [typed({ id: IDS.beer, code: 'TAB', type: 'tobaccos', qt: 2, taxed: 5, categories: [S9.catTobacco] }), food(1, 10)], acme),
    entry(rome, '2026-05-01T11:00:00Z', [typed({ id: S9.game1, code: 'GM1', type: 'games', qt: 1, taxed: 10, categories: [S9.catGames] })]),
    // May 2: the same customer with the id written as text
    entry(rome, '2026-05-02T10:00:00Z', [typed({ code: 'MON', type: 'monopoly', qt: 1, taxed: 5 })], { customer: { _id: S9.acme, companyName: 'Acme Srl' } }),
    entry(newYork, '2026-05-02T12:00:00Z', [food(1, 8)], mario),
    // May 3: a line under a child of the tobacco category (the kind is the one of its path), and a copy without id
    entry(newYork, '2026-05-03T12:00:00Z', [typed({ id: IDS.beer, code: 'TAC', type: 'product', qt: 2, taxed: 8, categories: [S9.catTobacco, S9.catTobaccoChild] })], mario),
    entry(rome, '2026-05-03T10:00:00Z', [food(1, 7)], { customer: { name: 'Walk', surname: 'In' } }),
    // May 4: a customer whose name is still encrypted, and a copy with nothing in it
    entry(rome, '2026-05-04T10:00:00Z', [typed({ id: S9.game1, code: 'GM1', type: 'games', qt: 1, taxed: 12 })], { customer: { _id: oid(S9.hidden), name: ciphertext, surname: ciphertext } }),
    entry(rome, '2026-05-04T11:00:00Z', [food(1, 3)], { customer: {} }),
    // May 5: a text that is not an id is no id; a tobacco product with no category at all
    entry(newYork, '2026-05-05T12:00:00Z', [typed({ code: 'TOB', type: 'tobaccos', qt: 1, taxed: 4 })], { customer: { _id: 'not-an-id', name: 'Empty' } }),
    entry(rome, '2026-05-05T10:00:00Z', [food(1, 6)], acme),
    // May 6: a canceled sale (its customer is nobody's customer) and a sale without customer
    entry(rome, '2026-05-06T10:00:00Z', [food(1, 50)], { fiscalState: 'canceled', customer: { _id: oid(S9.onlyCanceled), name: 'Gone' } }),
    entry(newYork, '2026-05-06T12:00:00Z', [food(1, 9)]),
    // May 9 and May 12
    entry(rome, '2026-05-09T10:00:00Z', [typed({ code: 'TOB', type: 'tobaccos', qt: 1, taxed: 11 })], mario),
    // May 10: a customer of New York only (20)
    entry(newYork, '2026-05-10T12:00:00Z', [food(1, 20)], { customer: { _id: oid(S9.nyOnly), name: 'Solo\u202e NY\u0001', surname: 'x'.repeat(100) } }),
    entry(newYork, '2026-05-12T12:00:00Z', [food(1, 13)], { ...acme, device: { settings: { id: 'd1', name: ` Cassa\u202e 1\u0001${'y'.repeat(100)}` } } }),
  ];
}

/** A winning of a game, with fields the layer must never read. */
function win(placeId: ObjectId | string, date: string, amount: unknown, productId?: unknown): Document {
  return { placeId, date: new Date(date), amount, ...(productId === undefined ? {} : { productId }), barcode: 'SECRET-BARCODE', userId: oid(IDS.user1), timestampId: 'SECRET-TIMESTAMP' };
}

/** The winnings of the ST9 fixture (`pos_gameswin`). */
export function st9Wins(): Document[] {
  const { rome, newYork } = S9;
  return [
    win(oid(rome), '2026-05-01T10:00:00Z', 100.1, oid(S9.game1)),
    win(rome, '2026-05-01T11:00:00Z', 0.2, S9.game1), // placeId and productId as text
    win(oid(rome), '2026-05-02T10:00:00Z', 50, oid(S9.game2)),
    win(oid(newYork), '2026-05-03T12:00:00Z', 30.35, oid(S9.game3)),
    win(oid(newYork), '2026-05-03T13:00:00Z', 5), // no product at all
    win(oid(rome), '2026-05-04T10:00:00Z', 0.1, null),
    win(oid(rome), '2026-05-04T11:00:00Z', 0.2, null),
    win(oid(rome), '2026-05-05T10:00:00Z', 7, oid(S9.goneGame)),
    win(oid(rome), '2026-05-05T11:00:00Z', 'x', oid(S9.game1)), // an amount that is not a number: 0, still a winning
    win(oid(rome), '2026-05-06T10:00:00Z', 2, ''),
    win(oid(rome), '2026-04-30T10:00:00Z', 999, oid(S9.game1)), // before the period
    win(oid(S9.foreignPlace), '2026-05-01T10:00:00Z', 888, oid(S9.game1)), // a place that is not of the group
    win(oid(rome), '2026-05-12T10:00:00Z', Number.NaN, oid(S9.game2)),
    win(oid(rome), '2026-05-12T11:00:00Z', 0, 'z'.repeat(100)), // whatever text a winning holds as product: kept at 64 characters, never named
  ];
}

/** Writes the ST9 group: its database (places, categories, products, sales, winnings) and, in the common database, the group. */
export async function seedSt9Fixture(client: MongoClient, prefix: string): Promise<void> {
  const common = client.db(`${prefix}development_common`);
  const group = client.db(`${prefix}development_${S9.group}`);
  await common.collection('groups').insertOne({ _id: oid(S9.group), name: 'E', settings: { stats: { openingTime: null } } });
  await group.collection('places').insertMany([
    { _id: oid(S9.rome), name: 'Roma', companyId: oid(IDS.company1), timezone: 'Europe/Rome', trash: false },
    { _id: oid(S9.newYork), name: 'New York', timezone: 'America/New_York', trash: false },
  ]);
  await group.collection('companies').insertOne({ _id: oid(IDS.company1), name: 'Alfa' });
  await group.collection('products_categories').insertMany([
    { _id: oid(S9.catTobacco), name: { it: 'Tabacchi' }, tgm: { type: true } },
    { _id: oid(S9.catTobaccoChild), name: { it: 'Sigari' } },
    { _id: oid(S9.catGames), name: { it: 'Giochi' }, tgm: { type: 'games' } },
    { _id: oid(S9.catFood), name: { it: 'Cibo' }, tgm: { type: false } },
  ]);
  await group.collection('products').insertMany([
    { _id: oid(S9.game1), code: 'GM1', name: { it: 'Gratta e vinci', en: 'Scratch' }, secret: 'SECRET-PRODUCT' },
    { _id: oid(S9.game2), code: ' GM2‮ ' },
    { _id: oid(S9.game3), code: '', name: 'Lotto' },
  ]);
  await group.collection('sales').insertMany(st9Sales());
  await group.collection('pos_gameswin').insertMany(st9Wins());
}
