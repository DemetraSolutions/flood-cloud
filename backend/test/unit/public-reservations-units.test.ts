import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { LIST_MAX_TIME_MS } from '../../src/shared/http/list.ts';
import { createPublicReservationsRepository } from '../../src/modules/public-reservations/public-reservations.repository.ts';
import type { PublicReservationsRepository } from '../../src/modules/public-reservations/public-reservations.repository.ts';
import { createPublicReservationsService } from '../../src/modules/public-reservations/public-reservations.service.ts';
import type { PublicReservationsServiceDeps } from '../../src/modules/public-reservations/public-reservations.service.ts';
import { revisionOf, toPublicReservation } from '../../src/modules/public-reservations/public-reservations.mapper.ts';
import { diffOf } from '../../src/modules/public-reservations/public-reservations.patch.ts';
import { dateVerdictOf, reservationRulesOf, reservationSettingsOf } from '../../src/modules/public-reservations/public-reservations.rules.ts';
import { publicStatusOf, storedStatusesOf } from '../../src/modules/public-reservations/public-reservations.states.ts';
import { patchReservationBody, publicReservationsQuery, optionalCancelBody } from '../../src/modules/public-reservations/public-reservations.schemas.ts';
import { reservationTagOf, reservationVersionOf } from '../../src/modules/public-reservations/public-reservations.document.ts';
import { createStoreEventsIndexes } from '../../src/modules/store-events/store-events.indexes.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import type { Request, Response } from 'express';
import { requireGroupAccess } from '../../src/shared/security/scope/group-access.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { memoryLogger } from '../helpers/app.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

/** The pure parts of the table reservations of the public API (step OP4) and the branches of the service that a real database cannot reach (defensive refusals), with the repository replaced. */
const MIN = 60_000;
const NOW = Date.parse('2027-01-12T08:00:00.000Z');
const placeId = new ObjectId();
const groupId = fixtureId('group', 1);
const principal = principalOf('SA', { groupId });

describe('the states', () => {
  it('maps the stored statuses to the public ones and back', () => {
    assert.deepEqual(['deleted', 'refused', 'confirmed', 'canceled', 'x', 5].map(publicStatusOf), ['canceled', 'rejected', 'confirmed', null, null, null]);
    assert.deepEqual([storedStatusesOf('canceled'), storedStatusesOf('rejected'), storedStatusesOf('confirmed')], [['deleted'], ['rejected', 'refused'], ['confirmed']]);
  });
});

describe('the rules of a place', () => {
  const place = (reservation: Document, extra: Document = {}) => ({ timezone: 'Europe/Rome', roomsSettings: { reservation: { status: true, ...reservation } }, ...extra });
  it('reads the weekdays as every day when there are none, drops a block that names no day and sorts the days', () => {
    const rules = reservationRulesOf(place({ timeBlocks: [{ weekDays: [], start: '10:00', end: '11:00' }, { weekDays: null, start: '10:00', end: '11:00' }, { weekDays: [3, 1, 3, 9, 'x'], start: '10:00', end: '11:00' }, { weekDays: 'x', start: '10:00', end: '11:00' }, { weekDays: [9], start: '10:00', end: '11:00' }] }), true);
    assert.deepEqual(rules.blocks.map((block) => block.weekDays), [[0, 1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4, 5, 6], [1, 3]]);
  });
  it('reads the closed weekdays from a list or an object and ignores special days that are not records', () => {
    const settings = (openingTime: unknown) => reservationSettingsOf('p', reservationRulesOf(place({}, { openingTime }), true), { accepting: true, online: true }, NOW);
    assert.deepEqual(settings({ weekGeneric: { 2: { active: false }, 3: 'x' }, daySpecial: 'broken' }).closedWeekDays, [2]);
    assert.deepEqual(settings({ weekGeneric: 'broken', daySpecial: { '2027-02-01': 'x', '2027-02-02': { closed: true } } }).closedDates, ['2027-02-02']);
    assert.deepEqual(settings({}).closedWeekDays, []);
    assert.deepEqual(settings(null).closedDates, []);
  });
  it('limits the dates it lists, orders them, and knows when a place has no opening hours', () => {
    const special = Object.fromEntries(Array.from({ length: 450 }, (_, n) => [new Date(Date.UTC(2027, 0, 12 + n)).toISOString().slice(0, 10), { closed: true }]));
    const view = reservationSettingsOf('p', reservationRulesOf(place({}, { openingTime: { weekGeneric: [], daySpecial: special } }), true), { accepting: false, online: false }, NOW);
    assert.equal(view.closedDates.length, 400);
    assert.deepEqual([view.closedDates[0], view.accepting], ['2027-01-12', false]);
    const rules = reservationRulesOf(place({ timeBlocks: [{ start: '00:00', end: '23:30' }], step: 30 * MIN }), true);
    assert.equal(dateVerdictOf(rules, Date.parse('2027-01-13T12:00:00.000Z'), NOW), 'ok');
  });

  it('keeps the time limit and the suspension of the day after midnight, for a block that started the day before', () => {
    const crossing = (reservation: Document) => reservationRulesOf(place({ timeBlocks: [{ start: '19:00', end: '01:00' }], step: 30 * MIN, ...reservation }), true);
    // 00:30 of the 13th in Rome, a slot of the block of the 12th, asked at 23:59 of the 12th and at 00:01 of the 13th.
    const slot = Date.parse('2027-01-12T23:30:00.000Z');
    const [before, after] = [Date.parse('2027-01-12T22:59:00.000Z'), Date.parse('2027-01-12T23:01:00.000Z')];
    assert.deepEqual([before, after].map((now) => dateVerdictOf(crossing({ untilHours: '20:00' }), slot, now)), ['suspended', 'suspended']);
    assert.deepEqual([before, after].map((now) => dateVerdictOf(crossing({ suspendedToday: true }), slot, now)), ['suspended', 'suspended']);
    assert.deepEqual([before, after].map((now) => dateVerdictOf(crossing({}), slot, now)), ['ok', 'ok']);
    // The evening of the 13th, asked just after midnight, is inside the limit of its own day.
    assert.equal(dateVerdictOf(crossing({ untilHours: '20:00' }), Date.parse('2027-01-13T19:00:00.000Z'), after), 'ok');
  });
});

describe('the mapper', () => {
  it('reads the revision only when it is a whole number from one', () => {
    assert.deepEqual([{ floodCloud: { revision: 2 } }, { floodCloud: { revision: 0 } }, { floodCloud: { revision: 1.5 } }, { floodCloud: { revision: 'x' } }, {}].map(revisionOf), [2, null, null, null, null]);
  });
  it('keeps the texts of the preferences only and shows nothing for what is not stored as expected', () => {
    const shown = toPublicReservation({ _id: new ObjectId(), preferences: [{ name: 'a' }, 'x', { name: 5 }, null], floodCloud: { canceledBy: 'someone', eventSeq: 3 }, duration: -1 }, 2);
    assert.deepEqual([shown.preferences, shown.canceledBy, shown.delivered, shown.durationMinutes], [['a'], null, false, null]);
  });
});

describe('the difference of a change', () => {
  const stored = { dateFrom: new Date(NOW), duration: 90 * MIN, seats: 4, contact: { name: 'A', telephone: '1' }, notes: 'n', preferences: [{ name: 'p', active: true }] };
  const diff = (body: Document, current: Document = stored) => diffOf(current, validate(patchReservationBody, body, '(body)'));
  it('is empty for what is stored, and a contact that is not a record or has other leaves is a change', () => {
    assert.equal(diff({ seats: 4, durationMinutes: 90, dateFrom: new Date(NOW).toISOString(), contact: { name: 'A', telephone: '1' }, notes: 'n', preferences: ['p'] }).empty, true);
    assert.equal(diff({ contact: { name: 'A', telephone: '1' } }, { ...stored, contact: 'x' }).empty, false);
    assert.equal(diff({ contact: { name: 'A', telephone: '1', surname: 'B' } }).empty, false);
    assert.equal(diff({ contact: { name: 'A', telephone: '1' } }, { ...stored, contact: { name: 'A', telephone: 5 } }).empty, false);
  });
  it('compares the notes and the preferences with what is there, whatever its type', () => {
    assert.deepEqual([diff({ notes: null }).unset, diff({ notes: null }, { ...stored, notes: undefined }).empty, diff({ notes: 'n' }, { ...stored, notes: 5 }).set], [['notes'], true, { notes: 'n' }]);
    assert.deepEqual([diff({ preferences: null }).set['preferences'], diff({ preferences: null }, { ...stored, preferences: 'x' }).empty, diff({ preferences: ['p'] }, { ...stored, preferences: 'x' }).empty], [[], true, false]);
    assert.equal(diff({ dateFrom: new Date(NOW).toISOString() }, { ...stored, dateFrom: 'x' }).dateChanged, true);
  });
});

describe('the validation of the changes and the cancellation', () => {
  it('refuses a period that ends before it starts, and takes a missing cancellation body as an empty one', () => {
    assert.throws(() => validate(publicReservationsQuery, { from: '2027-02-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z' }, '(query)'));
    const res = { locals: {} } as never;
    let called = 0;
    optionalCancelBody({ body: undefined } as never, res, () => void (called += 1));
    assert.equal(called, 1);
  });
  it('gives a strong tag of the id and the revision that moves with the revision', () => {
    const id = new ObjectId();
    assert.notEqual(reservationVersionOf(id, 1), reservationVersionOf(id, 2));
    assert.equal(reservationTagOf(id, 1), `"${reservationVersionOf(id, 1)}"`);
  });
});

describe('the repository over a fake collection', () => {
  it('refuses to write a field the registry does not list, in a document or in a change', async () => {
    const calls: unknown[][] = [];
    const collection = { insertOne: async (...args: unknown[]) => (calls.push(['insert', ...args]), {}), findOneAndUpdate: async (...args: unknown[]) => (calls.push(['update', ...args]), null) };
    const repository = createPublicReservationsRepository({ group: () => ({ collection: () => collection }) } as never);
    const access = (await accessFor(principal, groupId))!;
    await assert.rejects(repository.insert(principal, access, { _id: new ObjectId(), stray: 1 }, {} as never), /do not own the field stray/);
    await assert.rejects(repository.insert(principal, access, { _id: new ObjectId(), contact: { name: 'A', birthday: 'x' } }, {} as never), /do not own the field contact.birthday/);
    const scope = { apiKeyId: new ObjectId() };
    const change = (extra: Partial<Parameters<PublicReservationsRepository['change']>[5]>) => repository.change(principal, access, scope, new ObjectId(), 1, { set: {}, unset: [], inc: {}, max: {}, ...extra }, {} as never);
    await assert.rejects(change({ set: { stray: 1 } }), /do not own the field stray/);
    await assert.rejects(change({ unset: ['stray'] }), /do not own the field stray/);
    await assert.rejects(change({ inc: { stray: 1 } }), /do not own the field stray/);
    await assert.rejects(change({ max: { stray: new Date() } }), /do not own the field stray/);
    assert.equal(calls.length, 0);
    assert.equal(await change({ set: { seats: 2 }, unset: ['notes'], inc: { 'floodCloud.version': 1 }, max: { updateDate: new Date() } }), null);
    assert.equal((calls[0] as unknown[][])[3] !== undefined, true);
    assert.equal(((calls[0] as unknown[])[3] as Document)['maxTimeMS'], LIST_MAX_TIME_MS);
  });
});

describe('the service with the repository and the collaborators replaced', () => {
  let ctx: TestDatabases;
  let access: Awaited<ReturnType<typeof accessFor>> & object;
  const apiKey = { keyId: new ObjectId(), permissions: new Set(['tableReservations:read', 'tableReservations:write']) } as never;
  const place = { timezone: 'Europe/Rome', roomsSettings: { reservation: { status: true, timeBlocks: [{ start: '00:00', end: '23:30' }], step: 30 * MIN } } };
  const slot = '2027-01-13T12:00:00.000Z';
  const stored = (revision: number | undefined): Document => ({ _id: new ObjectId(), placeId, status: 'unconfirmed', dateFrom: new Date(slot), seats: 2, duration: 30 * MIN, floodCloud: { origin: 'public', ...(revision === undefined ? {} : { revision }), version: 1 } });
  const repo = (overrides: Partial<PublicReservationsRepository> = {}): PublicReservationsRepository => ({
    insert: async () => undefined,
    taken: async () => false,
    findOne: async () => null,
    list: async () => [],
    change: async () => null,
    ...overrides,
  });
  const build = (reservations: PublicReservationsRepository, overrides: Partial<PublicReservationsServiceDeps> = {}) =>
    createPublicReservationsService({
      databases: ctx.databases,
      callers: { callerOf: async () => principal } as never,
      places: { place: async () => place },
      reservations,
      state: { assess: async () => ({ kind: 'ok' }) as never },
      keys: { findActiveOfPlace: async () => ({}) as never },
      events: { presences: async (ids) => ids.map((id) => ({ placeId: id, ackedSeq: 0, seenAt: new Date(NOW) })) as never },
      announcer: { announce: async () => undefined },
      reservationIndexes: { ensure: async () => true },
      eventIndexes: { ensure: async () => true },
      limiter: { consume: async () => ({ allowed: true, remaining: 1, resetSeconds: 1 }) as never },
      keyPlaceBudget: { bucket: 'a', limit: 1 },
      placeBudget: { bucket: 'b', limit: 1 },
      now: () => NOW,
      ...overrides,
    });
  const body = { placeId, reference: 'R', dateFrom: new Date(slot), seats: 2, contact: { name: 'A', telephone: '1' } } as never;
  const tag = (document: Document) => reservationVersionOf(document['_id'] as ObjectId, 1);

  before(async () => {
    ctx = await openTestDatabases();
    const handler = requireGroupAccess({ findAccess: async (id) => ({ availability: 'available', group: { _id: id, dataCluster: 'cluster0', settings: { rooms: true } } }), resolveCluster: () => 'cluster0' });
    const res = { locals: { auth: principal } } as unknown as Response;
    await handler({ params: { groupId: groupId.toHexString() } } as unknown as Request, res, () => undefined);
    access = res.locals.groupAccess as typeof access;
    await createStoreEventsIndexes(ctx.databases.group(groupId, 'cluster0'), groupId, memoryLogger().logger);
  });
  after(async () => {
    await ctx.cleanup();
  });

  it('answers 503 while an index is missing, whichever of the two, and creates nothing', async () => {
    for (const overrides of [{ reservationIndexes: { ensure: async () => false } }, { eventIndexes: { ensure: async () => false } }]) {
      await assert.rejects(build(repo(), overrides).create(apiKey, access, body), { code: 'SERVICE_UNAVAILABLE' });
    }
    const document = stored(1);
    await assert.rejects(build(repo({ findOne: async () => document }), { eventIndexes: { ensure: async () => false } }).update(apiKey, access, document['_id'] as ObjectId, tag(document), { seats: 3 }), { code: 'SERVICE_UNAVAILABLE' });
    await assert.rejects(build(repo({ findOne: async () => document }), { eventIndexes: { ensure: async () => false } }).cancel(apiKey, access, document['_id'] as ObjectId), { code: 'SERVICE_UNAVAILABLE' });
  });

  it('lets an error of the insert that is not a duplicate go on, and turns a duplicate into the 409 of the reference', async () => {
    await assert.rejects(build(repo({ insert: async () => Promise.reject(new Error('disk')) })).create(apiKey, access, body), /disk/);
    await assert.rejects(build(repo({ insert: async () => Promise.reject(Object.assign(new MongoServerError({ message: 'E11000 duplicate key', code: 11000 }), { keyPattern: { 'floodCloud.publicKey': 1 } })) })).create(apiKey, access, body), { code: 'CONFLICT' });
  });

  it('is a 412 for a stored reservation without a valid revision, and when the change finds nothing to change', async () => {
    const broken = stored(undefined);
    const id = broken['_id'] as ObjectId;
    await assert.rejects(build(repo({ findOne: async () => broken })).update(apiKey, access, id, tag(broken), { seats: 3 }), { code: 'PRECONDITION_FAILED' });
    await assert.rejects(build(repo({ findOne: async () => broken })).cancel(apiKey, access, id), { code: 'PRECONDITION_FAILED' });
    const fine = stored(1);
    await assert.rejects(build(repo({ findOne: async () => fine })).update(apiKey, access, fine['_id'] as ObjectId, tag(fine), { seats: 3 }), { code: 'PRECONDITION_FAILED' });
    await assert.rejects(build(repo({ findOne: async () => fine })).cancel(apiKey, access, fine['_id'] as ObjectId), { code: 'PRECONDITION_FAILED' });
    assert.equal((await build(repo({ findOne: async () => broken })).get(apiKey, access, id)).etag, reservationTagOf(id, 0));
  });

  it('shows the reservations of a page without a position when the server never confirmed one', async () => {
    const a = stored(1);
    const page = await build(repo({ list: async () => [a] }), { events: { presences: async () => [] } }).list(apiKey, access, {} as never);
    assert.deepEqual([page.items.length, page.items[0]!.delivered, page.page], [1, false, { limit: 20, next: null }]);
    assert.deepEqual((await build(repo()).list(apiKey, access, { limit: 5 } as never)).page, { limit: 5, next: null });
  });
});
