import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Double, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { channelOf, OFFLINE_LIMIT_MS, ONLINE_WINDOW_MS } from '../../src/modules/public-orders/public-orders.channel.ts';
import { hoursViewOf, isOpenAt, orderingOf } from '../../src/modules/public-orders/public-orders.ordering.ts';
import { exactCents, priceMismatchOf, pricedProductOf } from '../../src/modules/public-orders/public-orders.pricing.ts';
import { toPublicOrder } from '../../src/modules/public-orders/public-orders.mapper.ts';
import { decodeOrdersCursor, encodeOrdersCursor } from '../../src/modules/public-orders/public-orders.cursor.ts';
import { readCompanyCurrency, readOrderingPlace } from '../../src/shared/security/scope/group-mirror.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';
import { buildPublicOrderDocument } from '../../src/modules/public-orders/public-orders.document.ts';
import type { PublicOrderDraft } from '../../src/modules/public-orders/public-orders.document.ts';

/** The pure parts of the orders of the public API (step OP3, part B). */
const NOW = Date.parse('2026-12-14T12:00:00.000Z');
const oid = (n: number): ObjectId => ObjectId.createFromHexString(`0f${n.toString(16).padStart(22, '0')}`);

describe('the state of the channel of a place', () => {
  const base = { operational: true, hasKey: true, ackedSeq: 0, seenAt: new Date(NOW) };
  it('accepts only an operational place with a key and a confirmed position, and tells online and reachable by the age of the last contact', () => {
    assert.deepEqual(channelOf(base, NOW), { accepting: true, online: true, reachable: true });
    assert.deepEqual(channelOf({ ...base, seenAt: new Date(NOW - ONLINE_WINDOW_MS - 1) }, NOW), { accepting: true, online: false, reachable: true });
    assert.deepEqual(channelOf({ ...base, seenAt: new Date(NOW - OFFLINE_LIMIT_MS - 1) }, NOW), { accepting: true, online: false, reachable: false });
    assert.deepEqual(channelOf({ ...base, seenAt: null }, NOW), { accepting: true, online: false, reachable: false });
    assert.equal(channelOf({ ...base, operational: false }, NOW).accepting, false);
    assert.equal(channelOf({ ...base, hasKey: false }, NOW).accepting, false);
    assert.equal(channelOf({ ...base, ackedSeq: null }, NOW).accepting, false);
  });
});

describe('the rules of a place for the orders', () => {
  const week = (open: boolean) => [0, 1, 2, 3, 4, 5, 6].map(() => ({ active: open, values: open ? [{ start: '09:00', end: '18:00' }] : [] }));
  const features = { delivery: true, rooms: true };
  it('reads the hours from the week as a list or as an object, without a time zone, and shows the special days that are not records as nothing', () => {
    const asObject = orderingOf({ openingTime: { weekGeneric: { 0: { active: false }, 1: { active: true, values: [{ start: '09:00', end: '18:00' }] } }, daySpecial: 'broken' } }, features, 'EUR');
    assert.equal(asObject.timezone, 'Europe/Rome');
    assert.deepEqual(['', 'Not/AZone', 5, 'Europe/London'].map((timezone) => orderingOf({ timezone }, features, 'EUR').timezone), ['Europe/Rome', 'Europe/Rome', 'Europe/Rome', 'Europe/London']);
    assert.deepEqual(hoursViewOf(asObject)?.special, {});
    assert.equal(orderingOf({ openingTime: 'broken' }, features, 'EUR').hours, null);
    assert.equal(orderingOf({ openingTime: { weekGeneric: 5, daySpecial: {} } }, features, 'EUR').hours, null);
    assert.equal(orderingOf({ openingTime: { weekGeneric: [5, null] } }, features, 'EUR').hours, null);
    assert.equal(hoursViewOf(orderingOf({}, features, 'EUR')), null);
  });
  it('is always open without hours, follows the week and the special days with hours', () => {
    assert.equal(isOpenAt(orderingOf({}, features, 'EUR'), NOW), true);
    const open = orderingOf({ timezone: 'Europe/Rome', openingTime: { weekGeneric: week(true), daySpecial: {} } }, features, 'EUR');
    assert.equal(isOpenAt(open, Date.parse('2026-12-14T09:00:00.000Z')), true);
    assert.equal(isOpenAt(open, Date.parse('2026-12-14T20:00:00.000Z')), false);
  });
  it('drops the costs and the rooms that cannot be read, and keeps the euro when the place has no price list', () => {
    const rules = orderingOf({ deliveryTakeAway: { status: true, delivery: true, shippingCosts: [{ taxed: 'x', toKm: 3 }, { taxed: 2, toKm: null }, { taxed: 2.5, toKm: 4 }] }, rooms: [{ id: 7 }, { id: 'a', name: 5, tables: [{ id: '' }, { id: 't' }] }] }, features, 'EUR');
    assert.deepEqual(rules.delivery.costs, [{ upToKm: 4, grossCents: 250 }]);
    assert.deepEqual([rules.delivery.priceListId, rules.priceListIds], [null, []]);
    assert.deepEqual(rules.table.rooms, [{ id: 'a', name: null, priceListId: null, tables: [{ id: 't', name: null }] }]);
  });
});

describe('the price an order must have', () => {
  const product = (prices: unknown, percentagePlus: number | null = null) => ({ prices, percentagePlus });
  const rule = (extra: Document = {}) => ({ listId: 'l', taxed: new Double(10), fromQt: 1, ...extra });
  const line = (productId: ObjectId, grossCents: number, quantity = 1, modifiers: Array<{ productId: ObjectId; type: 'add'; quantity: number; grossCents: number }> = []) => ({ productId, quantity, grossCents, note: null, modifiers });
  it('flags an order with no price list, with a product the catalog did not return, and with a rule that has no tier', () => {
    const products = new Map([[oid(1).toHexString(), product([rule({ fromQt: undefined })])]]);
    assert.equal(priceMismatchOf([line(oid(1), 1000)], null, products, 'Europe/Rome', NOW), true);
    assert.equal(priceMismatchOf([line(oid(2), 1000)], 'l', products, 'Europe/Rome', NOW), true);
    assert.equal(priceMismatchOf([line(oid(1), 1000)], 'l', products, 'Europe/Rome', NOW), false);
  });
  it('rounds the prices on their decimal form, never on the binary product', () => {
    assert.deepEqual([1.005, 8.29, 1.15, 2.675, 0].map(exactCents), [101, 829, 115, 268, 0]);
  });
  it('keeps the price a modifier adds by percentage and flags a modifier whose product is not known', () => {
    const products = new Map([[oid(1).toHexString(), product([rule()])], [oid(3).toHexString(), product([rule({ taxed: new Double(1) })], 10)]]);
    const add = (productId: ObjectId, grossCents: number) => [{ productId, type: 'add' as const, quantity: 1, grossCents }];
    assert.equal(priceMismatchOf([line(oid(1), 1000, 1, add(oid(3), 100))], 'l', products, 'Europe/Rome', NOW), false);
    assert.equal(priceMismatchOf([line(oid(1), 1000, 1, add(oid(9), 0))], 'l', products, 'Europe/Rome', NOW), true);
  });
  it('reads the price data of a product document, and nothing from a document without it', () => {
    assert.deepEqual(pricedProductOf({ prices: [1], variant: { pricePercentagePlus: 5 } }), { prices: [1], percentagePlus: 5 });
    assert.deepEqual(pricedProductOf({}), { prices: undefined, percentagePlus: null });
  });
});

describe('the order as the integrator reads it', () => {
  const draft: PublicOrderDraft = {
    placeId: oid(5),
    apiKeyId: oid(6),
    reference: 'R',
    type: 'delivery',
    tableId: null,
    seats: null,
    priceListId: 'l',
    deliveryDate: null,
    customer: { name: 'A', telephone: '1', email: null, address: null },
    note: null,
    lines: [{ productId: oid(1), quantity: 1, grossCents: 1000, note: null, modifiers: [] }],
    shippingCents: 0,
    discountCents: 0,
    totalCents: 1000,
    currency: 'EUR',
    payments: [{ id: 'p1', method: 'cash', amountCents: 115, paidAt: null }, { id: 'p2', method: 'cash', amountCents: 829, paidAt: null }],
    priceMismatch: false,
  };
  it('gives back the payments in cents whatever the float, and survives a document with no dates and a payment that is not an object', () => {
    const document = buildPublicOrderDocument(draft, oid(10), 1, new Date(NOW));
    assert.deepEqual(toPublicOrder(document, 1, NOW).payments.map((payment) => payment.amountCents), [115, 829]);
    const damaged = { ...document, insertDate: null, payments: [5, { amount: 'x' }] };
    const read = toPublicOrder(damaged, null, NOW);
    assert.deepEqual(read.payments.map((payment) => payment.amountCents), [null, null]);
    assert.equal(read.overdue, false);
    assert.equal(read.delivered, false);
  });
  it('encodes and decodes the cursor and refuses a bad one', () => {
    const cursor = encodeOrdersCursor({ updateDate: new Date(NOW), id: oid(1) });
    assert.deepEqual(decodeOrdersCursor(cursor), { updateDate: new Date(NOW), id: oid(1) });
    assert.throws(() => decodeOrdersCursor('%%%'));
  });
});

describe('the fixed reads of the copies for the orders', () => {
  const group = fixtureId('group', 1);
  let ctx: TestDatabases;
  before(async () => {
    ctx = await openTestDatabases();
  });
  after(async () => ctx.cleanup());

  it('read a place and a company only by their ids, and find nothing that is not in the group', async () => {
    const principal = principalOf('SA', { groupId: group });
    const access = (await accessFor(principal, group))!;
    await assert.rejects(readOrderingPlace(principal, access, ctx.databases, 'x' as never, {}), /needs its id/);
    await assert.rejects(readCompanyCurrency(principal, access, ctx.databases, 'x' as never), /needs its id/);
    assert.equal(await readOrderingPlace(principal, access, ctx.databases, new ObjectId(), {}), null);
    assert.equal(await readCompanyCurrency(principal, access, ctx.databases, new ObjectId()), null);
  });
});
