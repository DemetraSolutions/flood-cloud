import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document, MongoClient } from 'mongodb';
import type { ReadOnlyCollection, ReadOnlyDb, StatsDatabases } from '../../src/db/clusters.ts';
import { HttpError } from '../../src/http/errors.ts';
import type { QueryResponse, QueryResult } from '../../src/semantic/execute.ts';
import { executeQuery } from '../../src/semantic/execute.ts';
import { parseQueryRequest as parseQueryRequestWith } from '../../src/semantic/query.schema.ts';

/** These tests read the customers like the backoffice does: a token with `customerData: 'full'`. */
const parseQueryRequest = (body: Record<string, unknown>): ReturnType<typeof parseQueryRequestWith> => parseQueryRequestWith(body, { customerData: 'full' });
import { USER_PROJECTION } from '../../src/semantic/reference.ts';
import { dropPrefixAndClose, openFixtureClient, randomTestPrefix } from '../helpers/mongo.ts';
import { NOW, context, openStats } from '../helpers/semantic.ts';
import type { OpenedStats } from '../helpers/semantic.ts';
import { S8, seedSt8Fixture } from '../helpers/st8-fixture.ts';

const prefix = randomTestPrefix();
let fixture: MongoClient;
let stats: OpenedStats;

before(async () => {
  fixture = await openFixtureClient();
  await seedSt8Fixture(fixture, prefix);
  stats = await openStats(prefix);
});
after(async () => {
  await stats.close();
  await dropPrefixAndClose(fixture, prefix);
});

const ctx = context({ groupId: S8.group });
const period = { from: '2026-05-02', to: '2026-05-09' };

/** Runs a request on the group of the fixture, optionally in slices of `sliceDays` days and on other databases. */
async function ask(queries: Document[], extra: Document = {}, options: { sliceDays?: number; databases?: StatsDatabases } = {}): Promise<QueryResponse> {
  return executeQuery({
    databases: options.databases ?? stats.databases,
    context: ctx,
    request: parseQueryRequest({ ...period, ...extra, queries }),
    maxTimeMs: 60_000,
    signal: new AbortController().signal,
    now: () => Date.parse(NOW),
    ...(options.sliceDays === undefined ? {} : { sliceDays: options.sliceDays }),
  });
}

/** One query of the request. */
async function one(query: Document, extra: Document = {}, options: { sliceDays?: number } = {}): Promise<QueryResult> {
  return (await ask([{ id: 'q', ...query }], extra, options)).results['q'] as QueryResult;
}

const rowOf = (result: QueryResult, key: string, value: unknown): Record<string, unknown> => result.rows.find((row) => row[key] === value) as Record<string, unknown>;

/** Both ways of reading the period (one slice, one slice per day) must give the same answer; returns it. */
async function same(query: Document, extra: Document = {}): Promise<QueryResult> {
  const single = await one(query, extra, { sliceDays: 1000 });
  assert.deepStrictEqual(await one(query, extra, { sliceDays: 1 }), single);
  return single;
}

/** A spy on what is read: the collections of the group and of the common database, by `find`/`aggregate`. */
function spying(reads: string[]): StatsDatabases {
  const spy = (label: string, db: ReadOnlyDb): ReadOnlyDb => ({
    collection: (name): ReadOnlyCollection => {
      const collection = db.collection(name);
      return {
        ...collection,
        find: (filter, options) => {
          reads.push(`${label}.${name}.find ${JSON.stringify(filter)} ${JSON.stringify(options?.projection ?? null)}`);
          return collection.find(filter, options);
        },
        aggregate: (pipeline, options) => {
          reads.push(`${label}.${name}.aggregate`);
          return collection.aggregate(pipeline, options);
        },
      };
    },
  });
  return { ...stats.databases, group: (groupId, cluster) => spy('group', stats.databases.group(groupId, cluster)), common: () => spy('common', stats.databases.common()) };
}

test('the tips given are counted by the tip lines, a part of a split bill with its share; the money is not changed', async () => {
  const result = await same({ measures: ['tips', 'tipsCount'], dimensions: ['day'] });
  assert.deepEqual(
    result.rows.map((row) => [row['day'], row['tips'], row['tipsCount']]),
    [
      ['2026-05-02', 3, 1],
      ['2026-05-03', 6, 2],
      ['2026-05-04', 0, 0],
      ['2026-05-05', 3, 1],
      ['2026-05-06', 9, 3],
      ['2026-05-07', 0, 0],
      ['2026-05-08', 3, 1],
      ['2026-05-09', 8, 2.67], // 2 of the sale with no operator, and 2 x 1/3 of the split bill (the fiscal part paid a third of it; the other part is not fiscal)
    ],
  );
  assert.deepEqual(result.totals, { tips: 32, tipsCount: 10.67 });
});

test('the cost of a bundle is the sum of its components (waste included), recursive, once per unit sold; a line that carries its own cost keeps it; what cannot be priced has none', async () => {
  const result = await same({ measures: ['quantity', 'averageCost', 'lineNetWithAverageCost', 'marginAverage'], dimensions: ['product'] });
  // MENU: 1 pizza at 4 with 10% waste + 2 drinks at 1.5 = 7.4 a unit; 8 sold plus the third of the split bill
  const menu = rowOf(result, 'product', S8.menu);
  assert.equal(menu['quantity'], 8.33);
  assert.equal(menu['averageCost'], 61.67); // 8.3333 x 7.4
  // NEST: 2 menus (14.8) + 1 drink (the waste "bad" is none) = 16.3 a unit, 3 sold
  assert.equal(rowOf(result, 'product', S8.nested)['averageCost'], 48.9);
  // the pizza has its own cost on the line (3), not the 4 of the catalog; 5 sold
  assert.equal(rowOf(result, 'product', S8.pizza)['averageCost'], 15);
  // a cycle, a component without cost and a product that is not a bundle: no cost, and no net with cost
  for (const id of [S8.cycleA, S8.missing, S8.drink]) {
    const row = rowOf(result, 'product', id);
    assert.equal(row['averageCost'], 0, id);
    assert.equal(row['lineNetWithAverageCost'], 0, id);
    assert.equal(row['marginAverage'], 0, id);
  }
  // the margin is on the net of the lines that have a cost
  const menuNet = rowOf(await one({ measures: ['lineNet'], dimensions: ['product'] }), 'product', S8.menu)['lineNet'] as number;
  assert.equal(menu['lineNetWithAverageCost'], menuNet);
  assert.equal(menu['marginAverage'], Math.round((menuNet - 61.6667) * 100) / 100);
});

test('the commission of a line with no fee of its own is the one of the deepest category of its path that has one; a fee of its own (even 0) is kept', async () => {
  const result = await same({ measures: ['commission', 'lineNet'], dimensions: ['product'] });
  // MENU: path root (5%) then child (8%): the child wins; 8.33 sold = 152.45 net
  assert.equal(rowOf(result, 'product', S8.menu)['commission'], 12.2);
  // NEST: root (5%) then a category with no fee: the root's
  assert.equal(rowOf(result, 'product', S8.nested)['commission'], 5.45);
  // PIZ has a fee of its own, 0: the 8% of its categories does not replace it
  assert.equal(rowOf(result, 'product', S8.pizza)['commission'], 0);
  // a category with no fee, one with a fee that is not a number, a free product and a line with no category: none
  for (const id of [S8.cycleA, S8.drink, 'code:FREE', S8.missing]) {
    assert.equal(rowOf(result, 'product', id)['commission'], 0, id);
  }
  assert.equal(result.totals['commission'], 17.65);
});

test('the product dimension adds the code and the name copied in the line, in the language of the token; a free product has them too; the totals do not change', async () => {
  const result = await same({ measures: ['quantity'], dimensions: ['product'] });
  assert.deepEqual(
    [rowOf(result, 'product', S8.menu), rowOf(result, 'product', 'code:FREE'), rowOf(result, 'product', 'code:000-tip')].map((row) => [row['productCode'], row['productName'], row['productLabel']]),
    [
      ['MENU', 'Menu', 'MENU - Menu'],
      ['FREE', 'Libero', 'FREE - Libero'],
      ['000-tip', '000-tip', '000-tip - 000-tip'],
    ],
  );
  const english = await executeQuery({ databases: stats.databases, context: context({ groupId: S8.group, lang: 'en' }), request: parseQueryRequest({ ...period, queries: [{ id: 'q', measures: ['quantity'], dimensions: ['product'] }] }), maxTimeMs: 60_000, signal: new AbortController().signal, now: () => Date.parse(NOW) });
  assert.equal(rowOf(english.results['q'] as QueryResult, 'product', S8.menu)['productName'], 'Menu EN');
  // other dimensions have no such fields, and `__others__` has none
  const cut = await one({ measures: ['quantity'], dimensions: ['product'], limit: 1 });
  assert.deepEqual(Object.keys(cut.rows[1] as Document), ['product', 'quantity']);
  assert.equal(Object.hasOwn((await one({ measures: ['quantity'], dimensions: ['department'] })).rows[0] as Document, 'productCode'), false);
});

test('operators and senders are named from the users of the group only: "surname name", else the user name, never what is encrypted; hidden ones are told apart', async () => {
  const operators = await same({ measures: ['revenue', 'tipsCount'], dimensions: ['operator'] });
  const label = (id: string): unknown => rowOf(operators, 'operator', id)['operatorLabel'];
  assert.equal(label(S8.maria), 'Verdi Maria');
  assert.equal(label(S8.cassa), 'cassa.uno'); // no name and no surname (empty or blank)
  assert.equal(label(S8.encrypted), 'enc.user'); // name and surname are encrypted: never shown
  // a user of ANOTHER group, a user that is gone and a sale with no operator: no label
  // hidden users are never named: the flag only
  for (const id of [S8.hiddenSetting, S8.hiddenResidue, S8.foreign, S8.gone, null]) {
    assert.equal(Object.hasOwn(rowOf(operators, 'operator', id), 'operatorLabel'), false, String(id));
  }
  // hidden: the setting, or its residue while the setting is missing; the setting wins when both are there; nobody else has the field
  const hidden = operators.rows.filter((row) => row['operatorHidden'] === true).map((row) => row['operator']);
  assert.deepEqual(hidden.sort(), [S8.hiddenResidue, S8.hiddenSetting].sort());
  assert.equal(Object.hasOwn(rowOf(operators, 'operator', S8.notHidden), 'operatorHidden'), false);
  assert.equal(Object.hasOwn(rowOf(operators, 'operator', S8.foreign), 'operatorHidden'), false);
  // the hidden operators stay in the rows and in the totals
  assert.equal(operators.totals['revenue'], 461);
  assert.equal(operators.rows.reduce((sum, row) => sum + (row['revenue'] as number), 0), 461);

  const senders = await same({ measures: ['quantity', 'lineRevenue'], dimensions: ['sentBy'] });
  assert.equal(rowOf(senders, 'sentBy', S8.maria)['sentByLabel'], 'Verdi Maria');
  assert.equal(rowOf(senders, 'sentBy', S8.hiddenSetting)['sentByHidden'], true);
  assert.equal(Object.hasOwn(rowOf(senders, 'sentBy', S8.hiddenSetting), 'sentByLabel'), false);
  assert.equal(Object.hasOwn(rowOf(senders, 'sentBy', S8.hiddenResidue), 'sentByLabel'), false);
  assert.equal(rowOf(senders, 'sentBy', S8.hiddenResidue)['sentByHidden'], true);
  assert.equal(Object.hasOwn(rowOf(senders, 'sentBy', S8.notHidden), 'sentByHidden'), false);
  assert.equal(Object.hasOwn(rowOf(senders, 'sentBy', null), 'sentByLabel'), false);
  assert.equal(senders.totals['quantity'], 44);
  // the others row names nobody
  const cut = await one({ measures: ['revenue'], dimensions: ['operator'], limit: 2 });
  assert.equal(cut.rows.at(-1)?.['operator'], '__others__');
  assert.equal(Object.hasOwn(cut.rows.at(-1) as Document, 'operatorLabel'), false);
});

test('the users are read once, only the ones the answer names, inside the group of the token, with the allowlist projection; no user dimension, no read', async () => {
  const reads: string[] = [];
  const spy = spying(reads);
  await ask([{ id: 'a', measures: ['revenue'], dimensions: ['operator'] }, { id: 'b', measures: ['quantity'], dimensions: ['sentBy'] }], {}, { databases: spy });
  const users = reads.filter((read) => read.startsWith('common.users.find'));
  assert.equal(users.length, 1);
  const read = users[0] as string;
  const cut = read.lastIndexOf(' {"_id":1');
  assert.match(read.slice(0, cut), new RegExp(`"groupId":"${S8.group}"`));
  assert.deepEqual(JSON.parse(read.slice(cut + 1)), USER_PROJECTION);
  assert.deepEqual(Object.keys(USER_PROJECTION), ['_id', 'name', 'surname', 'userName', 'settings.hiddenInStats', 'permissions.hiddenInStats']);
  reads.length = 0;
  await ask([{ id: 'a', measures: ['revenue'], dimensions: ['day'] }], {}, { databases: spy });
  assert.equal(reads.filter((read) => read.includes('.users.')).length, 0);
  // a request with no rows reads no user
  reads.length = 0;
  await ask([{ id: 'a', measures: ['revenue'], dimensions: ['operator'] }], { from: '2027-01-01', to: '2027-01-02' }, { databases: spy });
  assert.equal(reads.filter((read) => read.includes('.users.')).length, 0);
});

test('the catalog is read only when a query needs it: bundles for the average cost, categories for the commission', async () => {
  const reads: string[] = [];
  const spy = spying(reads);
  const names = (): string[] => reads.map((read) => read.split(' ')[0] as string);
  await ask([{ id: 'a', measures: ['quantity', 'lineRevenue', 'lineNet', 'simpleCost'], dimensions: ['product'] }], {}, { databases: spy });
  assert.equal(names().some((name) => name.startsWith('group.products')), false);
  assert.equal(names().includes('group.products_categories.find'), false);
  reads.length = 0;
  await ask([{ id: 'a', measures: ['commission'], dimensions: ['product'] }], {}, { databases: spy });
  assert.equal(names().includes('group.products_categories.find'), true);
  assert.equal(names().some((name) => name === 'group.products.find'), false);
  reads.length = 0;
  await ask([{ id: 'a', measures: ['marginAverage'], dimensions: ['product'] }], {}, { databases: spy });
  const products = reads.filter((read) => read.startsWith('group.products.find'));
  // one read of the bundles and one of the components that are not bundles, with the allowlist projections only
  assert.equal(products.length, 2);
  assert.match(products[0] as string, /"bundleProducts\._id":1,"bundleProducts\.quantity":1,"bundleProducts\.waste":1/);
  assert.match(products[1] as string, /\{"lastAveragePrice\.total\.averagePrice":1\}$/);
});

test('filters: the operators narrow the sales (the parts of a split bill by their own operator), for sale measures and for lines', async () => {
  const sales = await same({ measures: ['revenue', 'tips', 'tipsCount'] }, { filters: { operators: [S8.maria] } });
  assert.deepEqual(sales.totals, { revenue: 179, tips: 11, tipsCount: 3.67 }); // the row of Maria of the unfiltered answer
  // the parent bill of the split table belongs to another operator, but the part he is counted on is Maria's: filtering the parent's operator leaves only his own sale
  assert.equal((await same({ measures: ['revenue'] }, { filters: { operators: [S8.hiddenSetting] } })).totals['revenue'], 53);
  assert.equal((await same({ measures: ['revenue'] }, { filters: { operators: [S8.maria, S8.cassa, S8.foreign] } })).totals['revenue'], 179 + 77 + 23);
  const lines = await same({ measures: ['quantity', 'lineRevenue'], dimensions: ['product'] }, { filters: { operators: [S8.maria] } });
  assert.equal(rowOf(lines, 'product', S8.menu)['quantity'], 4.33); // 3 + 1 and the third of the split bill
  assert.equal(lines.totals['lineRevenue'], 179);
});

test('filters: the senders narrow the lines; the categories match any category of the path; free products only or never', async () => {
  const senders = await same({ measures: ['quantity', 'lineRevenue', 'commission'], dimensions: ['product'] }, { filters: { sentBy: [S8.maria, S8.hiddenSetting] } });
  assert.deepEqual(senders.rows.map((row) => row['product']).sort(), [S8.menu, S8.nested, 'code:FREE'].sort());
  assert.deepEqual([rowOf(senders, 'product', S8.menu)['quantity'], rowOf(senders, 'product', S8.nested)['quantity'], rowOf(senders, 'product', 'code:FREE')['quantity']], [8.33, 3, 6]);
  // the quantity sent by Maria is the row of the unfiltered answer
  assert.equal((await one({ measures: ['quantity'], dimensions: ['sentBy'] })).rows.find((row) => row['sentBy'] === S8.maria)?.['quantity'], 14.33);
  assert.equal((await same({ measures: ['quantity'] }, { filters: { sentBy: [S8.maria] } })).totals['quantity'], 14.33);

  // the child category: menu and pizza; the root: menu, nested and pizza; both: no line twice
  const child = await same({ measures: ['quantity'], dimensions: ['product'] }, { filters: { categories: [S8.catSub] } });
  assert.deepEqual(child.rows.map((row) => row['product']).sort(), [S8.menu, S8.pizza].sort());
  const root = await same({ measures: ['quantity'], dimensions: ['product'] }, { filters: { categories: [S8.catRoot] } });
  assert.deepEqual(root.rows.map((row) => row['product']).sort(), [S8.menu, S8.nested, S8.pizza].sort());
  const both = await same({ measures: ['quantity'], dimensions: ['product'] }, { filters: { categories: [S8.catRoot, S8.catSub, S8.catPlain] } });
  assert.deepEqual(both.totals, { quantity: 19.33 }); // 8.33 + 3 + 5, and the cycle (3, in the category with no fee)
  // with the category dimension the rows are the categories of the matched lines, ancestors included
  const tree = await same({ measures: ['quantity'], dimensions: ['category'] }, { filters: { categories: [S8.catSub] } });
  assert.deepEqual(tree.rows.map((row) => row['category']).sort(), [S8.catRoot, S8.catSub].sort());

  const only = await same({ measures: ['quantity'], dimensions: ['department'] }, { filters: { freeProduct: 'only' } });
  assert.deepEqual(only.rows.map((row) => [row['department'], row['quantity']]), [[null, 10.67], ['depFree', 6]]); // the tips have no department
  const exclude = await same({ measures: ['quantity'], dimensions: ['department'] }, { filters: { freeProduct: 'exclude' } });
  assert.equal(exclude.totals['quantity'], 27.33);
  assert.equal(exclude.rows.some((row) => row['department'] === 'depFree'), false);
  // everything together
  const all = await same({ measures: ['quantity'], dimensions: ['product'] }, { filters: { sentBy: [S8.maria], freeProduct: 'only', operators: [S8.cassa, S8.hiddenResidue], categories: [S8.catRoot] } });
  assert.deepEqual(all.rows, []);
  assert.deepEqual(all.totals, { quantity: 0 });
});

test('filters: a request with filters that do not fit its queries is refused before anything is read', async () => {
  const refusal = (body: Document): Array<{ field: string; issue: string }> => {
    try {
      parseQueryRequest({ ...period, ...body });
    } catch (error) {
      assert.ok(error instanceof HttpError);
      return [...(error.details ?? [])];
    }
    return assert.fail('refused');
  };
  assert.deepEqual(refusal({ filters: { categories: [S8.catRoot] }, queries: [{ id: 'q', measures: ['revenue'] }] }), [{ field: 'filters.categories', issue: 'needsLineMeasures' }]);
  assert.deepEqual(refusal({ filters: { operators: [S8.maria] }, queries: [{ id: 'q', measures: ['creditNotesAmount'] }] }), [{ field: 'filters.operators', issue: 'notForDocuments' }]);
});

test('every slice of the period gives the same answer with filters, names, tips, fees and bundle costs together (chunked == single pass)', async () => {
  const queries = [
    { id: 'a', measures: ['quantity', 'lineRevenue', 'lineNet', 'averageCost', 'marginAverage', 'lineNetWithAverageCost', 'commission'], dimensions: ['product'], limit: 3 },
    { id: 'b', measures: ['quantity', 'commission'], dimensions: ['sentBy', 'product'], limit: 4 },
    { id: 'c', measures: ['quantity', 'commission', 'averageCost'], dimensions: ['rootCategory'] },
    { id: 'd', measures: ['quantity', 'lineRevenue'], dimensions: ['category'] },
  ];
  for (const filters of [undefined, { sentBy: [S8.maria, S8.hiddenSetting, S8.cassa] }, { categories: [S8.catSub, S8.catPlain] }, { freeProduct: 'exclude' }, { operators: [S8.maria, S8.cassa], freeProduct: 'only' }]) {
    const body = filters === undefined ? {} : { filters };
    const single = await ask(queries, body, { sliceDays: 1000 });
    const chunked = await ask(queries, body, { sliceDays: 1 });
    assert.deepStrictEqual(chunked, single, JSON.stringify(filters));
    assert.ok(Object.values(single.results).every((result) => result.rows.length > 0 || filters !== undefined));
  }
  const sale = [{ id: 'o', measures: ['revenue', 'tips', 'tipsCount', 'salesCount'], dimensions: ['operator'], limit: 3 }, { id: 'p', measures: ['tipsCount'], dimensions: ['day', 'operator'], limit: 5 }];
  for (const filters of [undefined, { operators: [S8.maria, S8.hiddenSetting, S8.foreign, S8.gone] }]) {
    const body = filters === undefined ? {} : { filters };
    assert.deepStrictEqual(await ask(sale, body, { sliceDays: 1 }), await ask(sale, body, { sliceDays: 1000 }));
  }
});

test('the meta names the filters (never client text): categories by name or id, users by label only when the rows of the answer name them, free products', async () => {
  const gone = 'ab'.repeat(12);
  const filters = { categories: [S8.catSub, gone], operators: [S8.maria, S8.idle, S8.foreign, S8.hiddenSetting], sentBy: [S8.gone, S8.maria], freeProduct: 'exclude' };
  // the rows name operators and senders: Maria is named; a user of the group with no sale (idle), another group's user, a hidden one and a missing one are not
  const named = await ask([{ id: 'o', measures: ['revenue'], dimensions: ['operator'] }], { filters: { operators: filters.operators } });
  assert.deepEqual(named.meta.filters, { operators: ['Verdi Maria', null, null, null] });
  const senders = await ask([{ id: 's', measures: ['quantity'], dimensions: ['sentBy'] }], { filters: { sentBy: filters.sentBy } });
  assert.deepEqual(senders.meta.filters, { sentBy: [null, 'Verdi Maria'] });
  // a request whose rows name no user reveals no name at all, and categories are named by the catalog
  const bare = await ask([{ id: 'q', measures: ['quantity'], dimensions: ['product'] }], { filters: { categories: filters.categories, sentBy: filters.sentBy, freeProduct: 'exclude' } });
  assert.deepEqual(bare.meta.filters, { categories: ['Figlia', gone], sentBy: [null, null], freeProduct: 'exclude' });
  assert.equal(Object.hasOwn((await ask([{ id: 'q', measures: ['quantity'] }])).meta, 'filters'), false);
  const totalsOnly = await ask([{ id: 'q', measures: ['revenue'], dimensions: ['operator'] }], { filters: { operators: [S8.cassa] } });
  assert.deepEqual(totalsOnly.meta.filters, { operators: ['cassa.uno'] });
});

test('a cost of 0 is no cost: the bundle fallback applies to the average cost, the margins ignore the line, a component with cost 0 leaves the bundle unpriced', async () => {
  const result = await same({ measures: ['quantity', 'averageCost', 'simpleCost', 'lineNetWithAverageCost', 'lineNetWithSimpleCost', 'marginAverage', 'marginSimple'], dimensions: ['product'] }, { from: '2026-05-10', to: '2026-05-10' });
  // 2 sold at the 3 of the components of the bundle: the line's own average cost of 0 is none; its simple cost of 0 is none too
  const zero = rowOf(result, 'product', S8.zeroLine);
  assert.deepEqual([zero['averageCost'], zero['simpleCost'], zero['lineNetWithSimpleCost'], zero['marginSimple']], [6, 0, 0, 0]);
  assert.ok((zero['lineNetWithAverageCost'] as number) > 0);
  // the component costs 0: the bundle has no cost
  const unpriced = rowOf(result, 'product', S8.zeroBundle);
  assert.deepEqual([unpriced['averageCost'], unpriced['lineNetWithAverageCost'], unpriced['marginAverage']], [0, 0, 0]);
});

test('the code and the name copied from the lines are cleaned like any label: control and bidi characters out, cut to 80 characters', async () => {
  const result = await same({ measures: ['quantity'], dimensions: ['product'] }, { from: '2026-05-10', to: '2026-05-10' });
  const row = rowOf(result, 'product', S8.drink);
  assert.equal(row['productCode'], 'DRK');
  assert.equal(row['productName'], `Bibita${'x'.repeat(74)}`);
});

test('bounds: too many categories with a fee to embed in the pipeline is 503 STATS_TOO_HEAVY, and only for a query that uses the commission', async () => {
  const crowded: StatsDatabases = {
    ...stats.databases,
    group: (groupId, cluster) => {
      const db = stats.databases.group(groupId, cluster);
      return {
        collection: (name): ReadOnlyCollection => {
          const collection = db.collection(name);
          return name !== 'products_categories' ? collection : { ...collection, find: () => ({ toArray: async () => Array.from({ length: 5001 }, (_, position) => ({ _id: ObjectId.createFromHexString((position + 1).toString(16).padStart(24, '0')), roomsSettings: { percentageFee: 5 } })) }) as never };
        },
      };
    },
  };
  await assert.rejects(ask([{ id: 'q', measures: ['commission'], dimensions: ['product'] }], {}, { databases: crowded }), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY' && /categories with a fee/.test(error.message));
  assert.ok((await ask([{ id: 'q', measures: ['quantity'], dimensions: ['category'] }], {}, { databases: crowded })).results['q']?.rows.length !== undefined);
});

test('a line with only the net price is worth price x (1 + tax); a sale with nothing to carry its revenue gets the line 000-unallocated, so the lines always add up to the revenue', async () => {
  const day = { from: '2026-05-11', to: '2026-05-11' };
  const sales = await same({ measures: ['revenue'] }, day);
  assert.equal(sales.totals['revenue'], 1020); // 920 + 20 + 50 + 30
  const lines = await same({ measures: ['quantity', 'lineGross', 'lineRevenue', 'lineNet', 'averageCost', 'commission', 'marginAverage'], dimensions: ['product'] }, day);
  assert.equal(lines.totals['lineRevenue'], 1020);
  // the invoice: 10 x 110 and -180 (the net prices x 1.10), the whole 920; net 836.36
  assert.deepEqual([rowOf(lines, 'product', S8.menu)['lineRevenue'], rowOf(lines, 'product', 'code:CRED')['lineRevenue']], [1100, -180]);
  assert.equal(rowOf(lines, 'product', S8.menu)['lineGross'], 1100);
  assert.equal(rowOf(lines, 'product', S8.menu)['lineNet'], 1000);
  // no tax on the line: the net price is the price
  assert.equal(rowOf(lines, 'product', S8.drink)['lineRevenue'], 20);
  // the sales that have nothing to carry their revenue (no line; a line worth nothing): 50 + 30 on one row, with no name, no quantity, no cost
  assert.deepEqual(rowOf(lines, 'product', 'code:000-unallocated'), {
    product: 'code:000-unallocated',
    productLabel: '000-unallocated',
    productCode: '000-unallocated',
    quantity: 0,
    lineGross: 0,
    lineRevenue: 80,
    lineNet: 80,
    averageCost: 0,
    commission: 0,
    marginAverage: 0,
  });
  assert.equal(Object.hasOwn(rowOf(lines, 'product', 'code:ZERO') ?? {}, 'lineRevenue'), true);
  assert.equal(rowOf(lines, 'product', 'code:ZERO')['lineRevenue'], 0);
  // it has no category, department or sender
  const departments = await one({ measures: ['lineRevenue'], dimensions: ['department'] }, day);
  assert.equal(departments.totals['lineRevenue'], 1020);
  // the period of the whole fixture: the sales still add up to the lines
  const whole = { from: '2026-05-02', to: '2026-05-11' };
  assert.equal((await same({ measures: ['lineRevenue'] }, whole)).totals['lineRevenue'], (await same({ measures: ['revenue'] }, whole)).totals['revenue']);
});
