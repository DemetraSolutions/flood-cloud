import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { ReadOnlyDb } from '../../src/db/clusters.ts';
import { HttpError } from '../../src/http/errors.ts';
import { DIMENSIONS, extraFieldsOf } from '../../src/semantic/catalog.ts';
import { lineFilter, perimeterMatch } from '../../src/semantic/compile.ts';
import type { CompiledQuery } from '../../src/semantic/compile.ts';
import { NO_LINE_REFERENCE, normalizationStages } from '../../src/semantic/normalize.ts';
import { MAX_FILTER_CATEGORIES, MAX_FILTER_USERS, parseQueryRequest } from '../../src/semantic/query.schema.ts';
import { MAX_BUNDLES, MAX_BUNDLE_COMPONENTS, MAX_BUNDLE_DEPTH, MAX_EMBEDDED_IDS, loadBundleCosts, loadCategories, loadUsers, priceBundles } from '../../src/semantic/reference.ts';
import type { BundleComponent } from '../../src/semantic/reference.ts';
import { QueryMerge, createBudget } from '../../src/semantic/merge.ts';

const hex = (digit: string): string => digit.repeat(24);
const oid = (digit: string): ObjectId => ObjectId.createFromHexString(hex(digit));
const options = { maxTimeMs: 1000, signal: new AbortController().signal };

/** A database that answers each `find` with what the handler says and remembers the calls. */
function stub(handler: (collection: string, filter: Document, find: Document) => Document[], calls: Array<{ collection: string; filter: Document; options: Document }> = []): ReadOnlyDb {
  return {
    collection: (name) =>
      ({
        find: (filter: Document, find: Document) => {
          calls.push({ collection: name, filter, options: find });
          return { toArray: async () => handler(name, filter, find) };
        },
      }) as never,
  };
}

const component = (id: string, quantity: unknown, waste: unknown = null): BundleComponent => ({ id: hex(id), quantity, waste });

test('priceBundles: quantity x unit cost x (1 + waste), recursive, the waste that is not a number is none', () => {
  const prices = priceBundles(
    new Map<string, readonly BundleComponent[] | null>([
      [hex('1'), [component('a', 2, 10), component('b', 1.5, 'x'), component('b', 1, Number.NaN)]],
      [hex('2'), [component('1', 2), component('a', 1, null)]],
      [hex('3'), [component('1', 1)]], // the same bundle at the same level as in 2: priced once
    ]),
    new Map([[hex('a'), 4], [hex('b'), 2]]),
  );
  assert.equal(prices.get(hex('1')), 2 * 4 * 1.1 + 1.5 * 2 + 2); // 8.8 + 3 + 2
  assert.equal(prices.get(hex('2')), 2 * (2 * 4 * 1.1 + 3 + 2) + 4);
  assert.equal(prices.get(hex('3')), prices.get(hex('1')));
  assert.deepEqual([...prices.keys()], [hex('1'), hex('2'), hex('3')]); // ordered by id
});

test('priceBundles: no cost for a component without cost, a quantity that is not a number or is negative, a bundle with no components, an unknown component and a cycle', () => {
  const unit = new Map([[hex('a'), 4]]);
  const prices = priceBundles(
    new Map<string, readonly BundleComponent[] | null>([
      [hex('1'), [component('a', 1), component('c', 1)]], // c has no cost
      [hex('2'), [component('a', 'x')]],
      [hex('3'), [component('a', -1)]],
      [hex('4'), [component('a', Number.POSITIVE_INFINITY)]],
      [hex('5'), []],
      [hex('6'), null], // a component that is not an id
      [hex('7'), [component('6', 1)]], // contains an unpriced bundle
      [hex('8'), [component('9', 1)]], // a cycle
      [hex('9'), [component('8', 1)]],
      [hex('d'), [component('a', 1e308), component('a', 1e308)]], // the sum overflows
      [hex('e'), [component('e', 1)]], // contains itself
    ]),
    unit,
  );
  assert.deepEqual([...prices], []);
});

test('priceBundles: bundles inside bundles are priced up to five levels below the top one, not deeper', () => {
  const chain = new Map<string, readonly BundleComponent[] | null>();
  const ids = ['1', '2', '3', '4', '5', '6', '7'];
  ids.forEach((id, position) => chain.set(hex(id), [position === ids.length - 1 ? component('a', 1) : component(ids[position + 1] as string, 1)]));
  const prices = priceBundles(chain, new Map([[hex('a'), 3]]));
  assert.equal(MAX_BUNDLE_DEPTH, 5);
  // 7 is the leaf bundle (level 0 when it is the top); 2 sees 7 at level 5; 1 sees 7 at level 6: too deep
  assert.equal(prices.get(hex('7')), 3);
  assert.equal(prices.get(hex('2')), 3);
  assert.equal(prices.has(hex('1')), false);
});

test('loadBundleCosts: only the bundles with components and the average cost of their components are read, with allowlist projections', async () => {
  const calls: Array<{ collection: string; filter: Document; options: Document }> = [];
  const db = stub((collection, filter) => {
    if ((filter as Document)['_id'] === undefined) {
      return [
        { _id: oid('1'), bundleProducts: [{ _id: oid('a'), quantity: 2, waste: 50 }, { _id: hex('b'), quantity: 1 }] }, // an id stored as text counts
        { _id: oid('2'), bundleProducts: [{ _id: 'not an id', quantity: 1 }, 'text', null] }, // an invalid component: no price
        { _id: oid('3'), bundleProducts: 'not a list' }, // nothing to price
        { _id: oid('4'), bundleProducts: [{ _id: oid('1'), quantity: 1 }] }, // a bundle in a bundle
      ];
    }
    assert.equal(collection, 'products');
    return [
      { _id: oid('a'), lastAveragePrice: { total: { averagePrice: 4 } }, name: 'never projected' },
      { _id: oid('b'), lastAveragePrice: { total: { averagePrice: Number.NaN } } },
      { _id: oid('c'), lastAveragePrice: { total: { averagePrice: 1 } } },
      { _id: oid('d'), lastAveragePrice: 'x' },
      { _id: oid('e') },
    ];
  }, calls);
  const costs = await loadBundleCosts(db, options);
  // bundle 1 needs b, whose cost is not a number: nothing priced
  assert.deepEqual(costs, { ids: [], costs: [] });
  assert.deepEqual(calls[0]?.filter, { 'bundleProducts.0': { $exists: true } });
  assert.deepEqual(calls[0]?.options['projection'], { 'bundleProducts._id': 1, 'bundleProducts.quantity': 1, 'bundleProducts.waste': 1 });
  assert.equal(calls[0]?.options['limit'], MAX_BUNDLES + 1);
  assert.deepEqual(calls[1]?.options['projection'], { 'lastAveragePrice.total.averagePrice': 1 });
  assert.equal(calls.length, 2);
  // the components asked are the ones that are not bundles, once each
  const asked = ((calls[1]?.filter['_id'] as { $in: ObjectId[] }).$in).map((id) => id.toHexString());
  assert.deepEqual(asked, [hex('a'), hex('b')]);
});

test('loadBundleCosts: a bundle that can be priced is given with its unit cost; the components are read in chunks; nothing to read when there are no bundles', async () => {
  const calls: Array<{ collection: string; filter: Document; options: Document }> = [];
  const many = Array.from({ length: 5001 }, (_, position) => ObjectId.createFromHexString(position.toString(16).padStart(24, '0')));
  const db = stub((_, filter) => {
    if ((filter as Document)['_id'] === undefined) {
      return [{ _id: oid('1'), bundleProducts: many.map((id) => ({ _id: id, quantity: 1 })) }];
    }
    return (filter['_id'] as { $in: ObjectId[] }).$in.map((id) => ({ _id: id, lastAveragePrice: { total: { averagePrice: 2 } } }));
  }, calls);
  assert.deepEqual(await loadBundleCosts(db, options), { ids: [hex('1')], costs: [10_002] });
  assert.equal(calls.length, 3); // the bundles and two chunks of components
  assert.deepEqual(calls.slice(1).map((call) => (call.filter['_id'] as { $in: unknown[] }).$in.length), [5000, 1]);
  const none = await loadBundleCosts(stub(() => []), options);
  assert.deepEqual(none, { ids: [], costs: [] });
});

test('loadBundleCosts: too many bundle products are refused, not silently cut', async () => {
  const bundles = Array.from({ length: MAX_BUNDLES + 1 }, () => ({ _id: new ObjectId(), bundleProducts: [] }));
  await assert.rejects(loadBundleCosts(stub(() => bundles), options), (error: unknown) => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY');
});

test('loadUsers: only the ids asked for, inside the group of the token, nothing but the allowlist; no id, no read', async () => {
  const calls: Array<{ collection: string; filter: Document; options: Document }> = [];
  const db = stub(() => [
    { _id: oid('1'), name: ' Maria ', surname: 'Verdi', userName: 'mv', settings: { hiddenInStats: false }, permissions: { hiddenInStats: true } },
    { _id: oid('2'), name: 'x'.repeat(100), surname: `${'a'.repeat(32)}$${'b'.repeat(32)}`, userName: 'two', settings: { hiddenInStats: true } },
    { _id: oid('3'), name: 5, surname: null, userName: ' only.user ', permissions: { hiddenInStats: true } },
    { _id: oid('4'), name: '\u0001', surname: '', userName: 7 },
    { _id: oid('5'), settings: 'weird', permissions: 'weird' },
  ], calls);
  const users = await loadUsers(db, hex('f'), [hex('1'), hex('1'), hex('2'), hex('3'), hex('4'), hex('5'), 'not an id', '__others__'], options, 'full');
  assert.deepEqual([...users.names], [[hex('1'), 'Verdi Maria']]); // the hidden ones (2 and 3) are never named
  assert.deepEqual([...users.hidden].sort(), [hex('2'), hex('3')]);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0]?.filter['groupId'], oid('f'));
  assert.equal((calls[0]?.filter['_id'] as { $in: ObjectId[] }).$in.length, 5);
  assert.deepEqual(calls[0]?.options['projection'], { _id: 1, name: 1, surname: 1, userName: 1, 'settings.hiddenInStats': 1, 'permissions.hiddenInStats': 1 });
  assert.equal(calls[0]?.options['limit'], 5);
  const nothing = await loadUsers(db, hex('f'), ['__others__', 'x'], options, 'full');
  assert.equal(calls.length, 1);
  assert.deepEqual([nothing.names.size, nothing.hidden.size], [0, 0]);
});

test('loadUsers with the labels of the user name: the name of the person is never read into the label, the hidden ones are still never named', async () => {
  const calls: Array<{ collection: string; filter: Document; options: Document }> = [];
  const db = stub(() => [
    { _id: oid('1'), name: ' Maria ', surname: 'Verdi', userName: ' mv ', settings: { hiddenInStats: false } },
    { _id: oid('2'), name: 'Anna', surname: 'Neri' },
    { _id: oid('3'), name: 'Luca', surname: 'Bianchi', userName: 'hidden.one', settings: { hiddenInStats: true } },
  ], calls);
  const users = await loadUsers(db, hex('f'), [hex('1'), hex('2'), hex('3')], options, 'userName');
  // the name and the surname of the person are not even read from the database
  assert.deepEqual(calls[0]?.options['projection'], { _id: 1, userName: 1, 'settings.hiddenInStats': 1, 'permissions.hiddenInStats': 1 });
  // a user without a user name has no label at all (never "surname name")
  assert.deepEqual([...users.names], [[hex('1'), 'mv']]);
  assert.deepEqual([...users.hidden], [hex('3')]);
});

test('loadCategories: the fee of a category is read when it is a finite number, nothing else', async () => {
  const db = stub(() => [
    { _id: oid('1'), roomsSettings: { percentageFee: 5 } },
    { _id: oid('2'), roomsSettings: { percentageFee: 0 } },
    { _id: oid('3'), roomsSettings: { percentageFee: Number.POSITIVE_INFINITY } },
    { _id: oid('4'), roomsSettings: { percentageFee: '8' } },
    { _id: oid('5') },
  ]);
  const categories = await loadCategories(db, 'it', options);
  assert.deepEqual([categories.feeIds, categories.fees], [[hex('1'), hex('2')], [5, 0]]);
});

test('the filters of the lines and of the operators are built from validated ids only', () => {
  assert.deepEqual(lineFilter(undefined), {});
  assert.deepEqual(lineFilter({ operators: [hex('1')] }), {}); // the operators are a filter of the sales
  assert.deepEqual(lineFilter({ categories: [hex('1'), hex('2')], sentBy: [hex('3')], freeProduct: 'only' }), { '_lines.cats': { $in: [hex('1'), hex('2')] }, '_lines.sentBy': { $in: [hex('3')] }, '_lines.free': true });
  assert.deepEqual(lineFilter({ freeProduct: 'exclude' }), { '_lines.free': false });
  const calendar = { id: hex('1'), interval: { start: new Date(0), end: new Date(1000) } } as never;
  const { $match } = perimeterMatch([calendar], true, [hex('2')]) as { $match: Document };
  const [objectId, text] = ($match['userId'] as { $in: unknown[] }).$in;
  assert.ok(objectId instanceof ObjectId && objectId.toHexString() === hex('2') && text === hex('2'));
  assert.equal(Object.hasOwn((perimeterMatch([calendar], true) as { $match: Document }).$match, 'userId'), false);
});

test('the lines take the cost of a bundle and the fee of a category only from the reference; without it the pipeline reads what the line carries', () => {
  const place = [{ id: hex('1'), timezone: 'Europe/Rome', startMinutes: 0 }];
  const plain = JSON.stringify(normalizationStages(place));
  assert.equal(plain, JSON.stringify(normalizationStages(place, NO_LINE_REFERENCE)));
  const referred = JSON.stringify(normalizationStages(place, { bundleCosts: { ids: [hex('a')], costs: [7.4] }, categoryFees: { ids: [hex('b')], fees: [8] } }));
  assert.ok(referred.includes(JSON.stringify({ $literal: [hex('a')] })) && referred.includes(JSON.stringify({ $literal: [7.4] })));
  assert.ok(referred.includes(JSON.stringify({ $literal: [hex('b')] })) && referred.includes(JSON.stringify({ $literal: [8] })));
});

test('only the product dimension has extra fields, and the merge keeps the smallest text of each, never null', async () => {
  assert.deepEqual(extraFieldsOf('product'), ['productCode', 'productName']);
  assert.deepEqual(extraFieldsOf('day'), []);
  assert.equal(Object.keys(DIMENSIONS).filter((name) => 'extras' in DIMENSIONS[name as keyof typeof DIMENSIONS]).join(), 'product');
  const query: CompiledQuery = { id: 'q', measures: ['quantity'], dimensions: ['product'], limit: 10 };
  const merge = new QueryMerge(query, createBudget());
  const group = (extra: Document): Document => ({ _id: { product: 'p' }, a_quantity: 1, ...extra });
  await merge.add([group({ x_productCode: 'B', x_productName: null })]);
  await merge.add([group({ x_productCode: 'A', x_productName: 'Zeta' }), group({ x_productCode: 'C', x_productName: 5 })]);
  await merge.add([group({ x_productName: 'Alfa' })]);
  const result = await merge.finish();
  assert.deepEqual(result?.rows[0], { product: 'p', productLabel: null, productCode: 'A', productName: 'Alfa', quantity: 4 });
});

test('the filters of a request are validated by allowlist, and must fit the queries', () => {
  const body = (filters: unknown, measures: string[] = ['quantity']): Document => ({ from: '2026-05-04', to: '2026-05-05', filters, queries: [{ id: 'q', measures }] });
  const refused = (filters: unknown, measures?: string[]): Array<{ field: string; issue: string }> => {
    try {
      parseQueryRequest(body(filters, measures));
    } catch (error) {
      assert.ok(error instanceof HttpError);
      return [...(error.details ?? [])];
    }
    return assert.fail('refused');
  };
  const parsed = parseQueryRequest(body({ categories: [hex('1')], operators: [hex('2'), hex('3')], sentBy: [hex('4')], freeProduct: 'only' }));
  assert.deepEqual(parsed.filters, { categories: [hex('1')], operators: [hex('2'), hex('3')], sentBy: [hex('4')], freeProduct: 'only' });
  assert.equal(parseQueryRequest(body({})).filters, undefined);
  assert.deepEqual(parseQueryRequest(body({ freeProduct: 'exclude' })).filters, { categories: undefined, operators: undefined, sentBy: undefined, freeProduct: 'exclude' });
  assert.equal(parseQueryRequest({ from: '2026-05-04', to: '2026-05-05', queries: [{ id: 'q', measures: ['quantity'] }] }).filters, undefined);

  assert.deepEqual(refused('x'), [{ field: 'filters', issue: 'type' }]);
  assert.deepEqual(refused(['x']), [{ field: 'filters', issue: 'type' }]);
  assert.deepEqual(refused(null), [{ field: 'filters', issue: 'type' }]);
  assert.deepEqual(refused({ places: [hex('1')] }), [{ field: 'filters.places', issue: 'unknown' }]);
  assert.deepEqual(refused({ categories: [] }), [{ field: 'filters.categories', issue: 'size' }]);
  assert.deepEqual(refused({ categories: 'x' }), [{ field: 'filters.categories', issue: 'type' }]);
  assert.deepEqual(refused({ categories: Array.from({ length: MAX_FILTER_CATEGORIES + 1 }, (_, position) => position.toString(16).padStart(24, '0')) }), [{ field: 'filters.categories', issue: 'size' }]);
  assert.deepEqual(refused({ operators: Array.from({ length: MAX_FILTER_USERS + 1 }, (_, position) => position.toString(16).padStart(24, '0')) }), [{ field: 'filters.operators', issue: 'size' }]);
  assert.deepEqual(refused({ sentBy: [hex('A')] }), [{ field: 'filters.sentBy.0', issue: 'format' }]);
  assert.deepEqual(refused({ sentBy: [5] }), [{ field: 'filters.sentBy.0', issue: 'format' }]);
  assert.deepEqual(refused({ operators: [hex('1'), hex('1')] }), [{ field: 'filters.operators.1', issue: 'duplicate' }]);
  assert.deepEqual(refused({ categories: [{ $ne: null }] }), [{ field: 'filters.categories.0', issue: 'format' }]);
  assert.deepEqual(refused({ freeProduct: 'yes' }), [{ field: 'filters.freeProduct', issue: 'unknown' }]);
  assert.deepEqual(refused({ freeProduct: true }), [{ field: 'filters.freeProduct', issue: 'unknown' }]);
  // the filters of the lines need line measures in every query; the operators do not exist on the documents
  assert.deepEqual(refused({ categories: [hex('1')], sentBy: [hex('1')], freeProduct: 'only' }, ['revenue']), [
    { field: 'filters.categories', issue: 'needsLineMeasures' },
    { field: 'filters.sentBy', issue: 'needsLineMeasures' },
    { field: 'filters.freeProduct', issue: 'needsLineMeasures' },
  ]);
  assert.deepEqual(refused({ categories: [hex('1')] }, ['creditNotesCount']), [{ field: 'filters.categories', issue: 'needsLineMeasures' }]);
  assert.deepEqual(refused({ operators: [hex('1')] }, ['creditNotesCount']), [{ field: 'filters.operators', issue: 'notForDocuments' }]);
  assert.ok(parseQueryRequest(body({ operators: [hex('1')] }, ['revenue'])).filters?.operators !== undefined);
  // several queries: one that does not fit is enough
  assert.deepEqual(
    (() => {
      try {
        parseQueryRequest({ from: '2026-05-04', to: '2026-05-05', filters: { sentBy: [hex('1')] }, queries: [{ id: 'a', measures: ['quantity'] }, { id: 'b', measures: ['tips'] }] });
      } catch (error) {
        return [...((error as HttpError).details ?? [])];
      }
      return [];
    })(),
    [{ field: 'filters.sentBy', issue: 'needsLineMeasures' }],
  );
});

test('bounds: too many components or too many priced bundles are refused with 503 STATS_TOO_HEAVY, not cut', async () => {
  const heavy = (error: unknown): boolean => error instanceof HttpError && error.status === 503 && error.code === 'STATS_TOO_HEAVY';
  const component = { _id: oid('a'), quantity: 1 };
  const list = Array.from({ length: MAX_BUNDLE_COMPONENTS + 1 }, () => component);
  await assert.rejects(loadBundleCosts(stub(() => [{ _id: oid('1'), bundleProducts: list }]), options), (error) => heavy(error) && /components/.test((error as Error).message));
  // exactly the cap is accepted (in two bundles)
  const half = list.slice(0, MAX_BUNDLE_COMPONENTS / 2);
  const costs = await loadBundleCosts(stub((_, filter) => ((filter as Document)['_id'] === undefined ? [{ _id: oid('1'), bundleProducts: half }, { _id: oid('2'), bundleProducts: half }] : [{ _id: oid('a'), lastAveragePrice: { total: { averagePrice: 1 } } }])), options);
  assert.equal(costs.ids.length, 2);
  // more priced bundles than ids that can be embedded in a pipeline
  const many = Array.from({ length: MAX_EMBEDDED_IDS + 1 }, (_, position) => ({ _id: ObjectId.createFromHexString((position + 1).toString(16).padStart(24, '0')), bundleProducts: [component] }));
  const priced = (count: number): ReadOnlyDb => stub((_, filter) => ((filter as Document)['_id'] === undefined ? many.slice(0, count) : [{ _id: oid('a'), lastAveragePrice: { total: { averagePrice: 1 } } }]));
  await assert.rejects(loadBundleCosts(priced(MAX_EMBEDDED_IDS + 1), options), (error) => heavy(error) && /priced bundle/.test((error as Error).message));
  assert.equal((await loadBundleCosts(priced(MAX_EMBEDDED_IDS), options)).ids.length, MAX_EMBEDDED_IDS);
});

test('a component with an average cost of 0 has no cost: the bundle is not priced', async () => {
  const db = stub((_, filter) => ((filter as Document)['_id'] === undefined ? [{ _id: oid('1'), bundleProducts: [{ _id: oid('a'), quantity: 1 }] }] : [{ _id: oid('a'), lastAveragePrice: { total: { averagePrice: 0 } } }]));
  assert.deepEqual(await loadBundleCosts(db, options), { ids: [], costs: [] });
});
