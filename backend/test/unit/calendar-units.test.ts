import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { customerOf, eventView, storedEvent, storedService, withoutMarkup } from '../../src/modules/calendar/calendar.document.ts';
import { createCalendarIndexes } from '../../src/modules/calendar/calendar.indexes.ts';
import { createCalendarRepository } from '../../src/modules/calendar/calendar.repository.ts';
import { readCalendarSetup } from '../../src/shared/security/scope/group-mirror.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

/** The pieces of the calendar the HTTP tests cannot reach: tolerant readings of odd documents, the refusal of a field the module does not own, a lock lost to a race and the failures of the indexes. */
const group = fixtureId('group', 1);
let ctx: TestDatabases;
before(async () => {
  ctx = await openTestDatabases();
});
after(async () => ctx.cleanup());

describe('the documents', () => {
  it('names a customer by the company when the person has no name, and has no telephone or e-mail when there is none', () => {
    const id = new ObjectId();
    assert.deepEqual(customerOf({ _id: id, companyName: 'Acme', telephone: [], email: 'x' }, true), { id: id.toHexString(), name: 'Acme', surname: '', telephone: null, email: null });
    assert.deepEqual(customerOf({ _id: id, name: 'Ada', surname: 'Lovelace', telephone: ['1'], email: ['a@example.test'] }, true), { id: id.toHexString(), name: 'Ada', surname: 'Lovelace', telephone: '1', email: 'a@example.test' });
    // A reader without `contacts:read` has the name of the booking, never how to reach the customer.
    assert.deepEqual(customerOf({ _id: id, name: 'Ada', surname: 'Lovelace', telephone: ['1'], email: ['a@example.test'] }, false), { id: id.toHexString(), name: 'Ada', surname: 'Lovelace', telephone: null, email: null });
  });

  it('shows the operator of a service by the name looked up, by the one the document holds, or by none', () => {
    const staff = new ObjectId();
    const place = new ObjectId();
    const product = new ObjectId();
    const date = new Date('2027-03-15T09:00:00.000Z');
    const service = (extra: Document): Document => ({ _id: product, name: 'Taglio', start: date, end: new Date(date.getTime() + 60_000), staffSelected: staff, ...extra });
    const view = (services: unknown, names: ReadonlyMap<string, string>, extra: Document = {}) =>
      eventView({ _id: new ObjectId(), placeId: place, start: date, end: new Date(date.getTime() + 60_000), services, ...extra }, { customers: new Map(), staffNames: names });
    const staffOf = (services: unknown, names: ReadonlyMap<string, string>) => view(services, names)!.services[0]!.staff;
    assert.deepEqual(staffOf([service({})], new Map([[staff.toHexString(), 'Looked Up']])), { id: staff.toHexString(), name: 'Looked Up' });
    assert.deepEqual(staffOf([service({ staffAggregation: [null, { _id: new ObjectId(), name: 'Other' }, { _id: staff, name: 'Stored' }] })], new Map()), { id: staff.toHexString(), name: 'Stored' });
    assert.deepEqual(staffOf([service({ staffAggregation: [{ _id: staff }] })], new Map()), { id: staff.toHexString(), name: null });
    assert.deepEqual(staffOf([service({ staffAggregation: 'x' })], new Map()), { id: staff.toHexString(), name: null });
    assert.equal(staffOf([service({ staffSelected: null })], new Map()), null);
    assert.deepEqual(view('x', new Map())!.services, []);
    assert.deepEqual(view([service({ start: 'x' }), service({ _id: 'x' }), 5], new Map())!.services, []);
    assert.equal(view([], new Map(), { customerId: new ObjectId() })!.customer, null);
    assert.equal(eventView({ _id: new ObjectId(), placeId: 'x', start: date, end: date }, { customers: new Map(), staffNames: new Map() }), null);
  });
});

describe('the copies', () => {
  it('writes the names it copies, and the title, without < and >', () => {
    assert.equal(withoutMarkup('<a href="x">Tom & Jerry</a> > 5'), 'a href="x"Tom & Jerry/a  5');
    assert.equal(withoutMarkup(''), '');
    const start = new Date('2027-03-15T09:00:00.000Z');
    const staff = new ObjectId();
    const service = { productId: new ObjectId(), name: '<b>Taglio</b>', max: null, start, end: start, staff: { id: staff, name: 'Anna <script>' }, backgroundColor: '', textColor: '' };
    assert.deepEqual([storedService(service)['name'], storedService(service)['staffAggregation']], ['bTaglio/b', [{ _id: staff.toHexString(), name: 'Anna script' }]]);
    const stored = storedEvent({ id: new ObjectId(), companyId: staff, placeId: staff, customerId: null, title: 'Appuntamento <>', description: '', start, end: start, backgroundColor: '', textColor: '', stackable: false, paid: false, services: [service], now: start });
    assert.deepEqual([stored['title'], stored['services'][0]['name']], ['Appuntamento', 'bTaglio/b']);
  });
});

describe('the repository', () => {
  const repository = () => createCalendarRepository(ctx.databases);

  it('refuses to write a field the module does not own', async () => {
    const principal = principalOf('SA', { groupId: group });
    const access = (await accessFor(principal, group))!;
    await assert.rejects(repository().update(principal, access, new ObjectId(), { customerName: 'x' }, new Date()), /not an owned field/);
    assert.equal(await repository().update(principal, access, new ObjectId(), { title: 'x' }, new Date()), false);
  });

  it('reads the setup of a place only by the id of one', async () => {
    const principal = principalOf('SA', { groupId: group });
    const access = (await accessFor(principal, group))!;
    await assert.rejects(readCalendarSetup(principal, access, ctx.databases, 'x' as never), /needs the id of the place/);
    assert.equal(await readCalendarSetup(principal, access, ctx.databases, new ObjectId()), null);
  });

  it('finds a lock that another request created first, and does not hide any other failure', async () => {
    const principal = principalOf('SA', { groupId: group });
    const access = (await accessFor(principal, group))!;
    const failing = (error: unknown): Databases => ({ group: () => ({ collection: () => ({ updateOne: async () => { throw error; } }) }) }) as unknown as Databases;
    await createCalendarRepository(failing(Object.assign(new Error('duplicate'), { code: 11000 }))).ensureLocks(principal, access, ['a', 'b'], new Date());
    const other = new Error('boom');
    await assert.rejects(createCalendarRepository(failing(other)).ensureLocks(principal, access, ['a'], new Date()), (error) => error === other);
  });

  it('answers 503 for a day with more bookings than it can weigh', async () => {
    const principal = principalOf('SA', { groupId: group });
    const access = (await accessFor(principal, group))!;
    const place = new ObjectId();
    const start = new Date('2027-03-15T09:00:00.000Z');
    await ctx.databases.group(group, 'cluster0').collection('calendar').insertMany(Array.from({ length: 2001 }, () => ({ placeId: place, start, end: new Date(start.getTime() + 60_000), services: [{ _id: place }] })));
    await assert.rejects(repository().bookings(principal, access, place, new Date('2027-03-15T00:00:00.000Z'), new Date('2027-03-16T00:00:00.000Z')), { code: 'SERVICE_UNAVAILABLE' });
  });
});

describe('the indexes', () => {
  const dbOf = (failure: (name: string) => unknown): Db =>
    ({ collection: () => ({ createIndex: async (_key: unknown, options: { name: string }) => { const error = failure(options.name); if (error !== undefined) { throw error; } return options.name; } }) }) as unknown as Db;
  const groupId = new ObjectId();

  it('reports an index that is there, being built or in conflict as done, and one that fails as not done', async () => {
    const { logger, events } = memoryLogger();
    assert.equal(await createCalendarIndexes(dbOf(() => undefined), groupId, logger), true);
    assert.equal(events.length, 0);
    assert.equal(await createCalendarIndexes(dbOf(() => Object.assign(new Error('x'), { codeName: 'IndexOptionsConflict' })), groupId, logger), true);
    assert.equal(events.filter((event) => event['level'] === 'info').length, 3);
    assert.equal(await createCalendarIndexes(dbOf((name) => (name === 'updateDate_1_ttl' ? new Error('disk') : undefined)), groupId, logger), false);
    const failed = events.filter((event) => event['level'] === 'error');
    assert.equal(failed.length, 1);
    assert.equal(JSON.stringify(failed[0]).includes('disk'), false);
  });
});
