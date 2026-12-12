import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { addUser } from '../helpers/backoffice.ts';
import { fixtureId, legacyPermissions } from '../helpers/legacy-fixtures.ts';
import { MAX_STORED_SPAN_MS, createCalendarRepository } from '../../src/modules/calendar/calendar.repository.ts';
import { MAX_MONTHS_AHEAD } from '../../src/modules/calendar/calendar.schemas.ts';
import { createCalendarService } from '../../src/modules/calendar/calendar.service.ts';
import { addDays, addMonths, dayKey, parseDay } from '../../src/modules/calendar/calendar.time.ts';
import { CALENDAR_AVAILABILITY_PER_MINUTE, CALENDAR_WRITES_PER_MINUTE } from '../../src/shared/security/rate-limit/rules.ts';
import { memoryActivityLog, memoryRateLimiter } from '../helpers/activity.ts';
import { accessFor } from '../helpers/group-access.ts';
import { principalOf } from '../helpers/principal.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { startPlacesWorld } from '../helpers/places.ts';
import type { PlacesWorld } from '../helpers/places.ts';

let ctx: TestDatabases;
let world: PlacesWorld;
// The limits of the calendar are fixed (not settings): the counters are emptied before every test, so only the test of the limits reaches them.
const rateLimiter = memoryRateLimiter();
const call = (...args: Parameters<PlacesWorld['as']['call']>) => world.as.call(...args);
const failure = (reply: Awaited<ReturnType<typeof call>>) => world.as.failure(reply);
const hex = (id: ObjectId) => id.toHexString();
const g = (index = 0) => world.group(index);
const base = (index = 0) => `/groups/${hex(g(index).groupId)}/calendar`;
const calendar = () => ctx.databases.group(g().groupId, 'cluster0').collection('calendar');
const products = () => ctx.databases.group(g().groupId, 'cluster0').collection('products');
const locks = () => ctx.databases.group(g().groupId, 'cluster0').collection('calendar_locks');
const common = () => ctx.databases.common();
const log = (action: string, mark: number) => world.office.activity.entries.slice(mark).filter((entry) => entry.action === action);
const issues = (...details: Array<[string, string]>) => ({ status: 422, code: 'VALIDATION_ERROR', details: details.map(([field, issue]) => ({ field, issue })) });
const notFound = { status: 404, code: 'NOT_FOUND', details: undefined };
const taken = { status: 409, code: 'CONFLICT', details: [{ field: 'time', issue: 'taken' }] };

const [c1, c2] = [fixtureId('company', 1), fixtureId('company', 2)];
const [p1, p2] = [fixtureId('place', 1), fixtureId('place', 2)];
const sid = (n: number): ObjectId => ObjectId.createFromHexString(`0a${n.toString(16).padStart(22, '0')}`);
const [CUT, DYE, NOTIME, TRASHED, ELSEWHERE, ASSET] = [sid(1), sid(2), sid(3), sid(4), sid(5), sid(6)];
const customer = ObjectId.createFromHexString('0d0000000000000000000001');
const trashedCustomer = ObjectId.createFromHexString('0d0000000000000000000002');
const MONDAY = '2027-03-15';
const TUESDAY = '2027-03-16';
const WEDNESDAY = '2027-03-17';
const SUNDAY = '2027-03-14';
const slot = (start: string, end: string) => ({ start, end });
const open = (...slots: Array<{ start: string; end: string }>) => ({ active: slots.length > 0, values: slots });

const OPENING = { weekGeneric: { 0: open(), 1: open(slot('09:00', '18:00')), 2: open(slot('09:00', '18:00')), 3: open(slot('09:00', '18:00')), 4: open(slot('09:00', '18:00')), 5: open(slot('09:00', '18:00')), 6: open() }, daySpecial: { [WEDNESDAY]: { closed: false, values: [slot('09:00', '13:00'), slot('15:00', '19:00')] } } };
const APPOINTMENT = { staffChoice: true, staffChoiceRequired: false, step: 1_800_000, maxContemporary: 1, maxDaily: null, type: 'single' };

let ann: ObjectId;
let bob: ObjectId;
let carl: ObjectId;
let dora: ObjectId;
let ghost: ObjectId;
let reader: ObjectId;
let blind: ObjectId;

const shiftOf = (days: Record<string, Array<{ start: string; end: string }>>, special: Record<string, Document> = {}): Document => ({
  status: true,
  weeksGeneric: [{ start: null, end: null, days: Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((day) => [day, { active: (days[day] ?? []).length > 0, values: days[day] ?? [] }])) }],
  daySpecial: special,
});

const seedPlaces = async (appointment: Document = APPOINTMENT) => {
  await common().collection('places').updateOne({ _id: p1 }, { $set: { companyId: c1, timezone: 'Europe/Rome', openingTime: OPENING, appointment } });
  await common().collection('places').updateOne({ _id: p2 }, { $set: { companyId: c2, timezone: 'Europe/Rome', openingTime: OPENING, appointment } });
};

const seed = async () => {
  rateLimiter.reset();
  await calendar().deleteMany({});
  await locks().deleteMany({});
  await seedPlaces();
  await products().deleteMany({});
  await products().insertMany([
    { _id: CUT, type: 'service', name: { it: 'Taglio', en: 'Cut' }, time: '00:30', max: null, colors: { pos: { text: '#111111', background: '#222222' } }, trash: false },
    { _id: DYE, type: 'service', name: { it: 'Colore' }, time: '01:00', max: 1, colors: { pos: { text: '#000000', background: '#000000' } }, trash: false },
    { _id: NOTIME, type: 'service', name: { it: 'Senza durata' }, time: '', trash: false },
    { _id: TRASHED, type: 'service', name: { it: 'Cestinato' }, time: '00:30', trash: true },
    { _id: ELSEWHERE, type: 'service', name: { it: 'Altrove' }, time: '00:30', placesAvailability: [{ id: p2 }], trash: false },
    { _id: ASSET, type: 'product', name: { it: 'Shampoo' }, time: '00:30', trash: false },
  ]);
  const contacts = ctx.databases.group(g().groupId, 'cluster0').collection('contacts');
  await contacts.deleteMany({});
  await contacts.insertMany([
    { _id: customer, name: 'Mario', surname: 'Rossi', telephone: ['+39 333 1234567', '+39 02 1'], email: ['mario@example.test'], services: [null, { id: CUT, time: 30 }, { id: DYE, time: '01:30' }], trash: false },
    { _id: trashedCustomer, name: 'Gone', surname: 'Away', trash: true },
  ]);
};

const book = (actor: ObjectId, overrides: Document = {}, key: string = randomUUID()) =>
  call(actor, 'POST', `${base()}/appointments`, { placeId: hex(p1), date: MONDAY, time: '10:00', services: [{ productId: hex(CUT) }], ...overrides }, { 'idempotency-key': key });
const slots = async (overrides: Document = {}, actor: ObjectId = g().sa) => {
  const reply = await call(actor, 'POST', `${base()}/availability`, { placeId: hex(p1), date: MONDAY, services: [{ productId: hex(CUT) }], ...overrides });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body.data as { slots: string[]; stepMinutes: number | null; totalMinutes: number; reason?: string };
};
const etag = (reply: Awaited<ReturnType<typeof call>>): string => reply.headers.get('etag')!;
const edit = (actor: ObjectId, path: string, version: string, body: Document) => call(actor, 'PATCH', path, body, { 'if-match': version });
/** A well-formed version that is nobody's. */
const NO_VERSION = `"${'A'.repeat(43)}"`;
const drop = (actor: ObjectId, path: string, version: string = NO_VERSION) => call(actor, 'DELETE', path, undefined, { 'if-match': version });
const stale = { status: 412, code: 'PRECONDITION_FAILED', details: undefined };
const times = (from: string, to: string, step = 30): string[] => {
  const result: string[] = [];
  for (let minutes = Number(from.slice(0, 2)) * 60 + Number(from.slice(3)); minutes <= Number(to.slice(0, 2)) * 60 + Number(to.slice(3)); minutes += step) {
    result.push(`${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`);
  }
  return result;
};

before(async () => {
  ctx = await openTestDatabases();
  world = await startPlacesWorld(ctx, { rateLimiter });
  await common().collection('groups').updateMany({ _id: { $in: [g(0).groupId, g(1).groupId] } }, { $set: { 'settings.appointments': true } });
  ann = (await addUser(ctx, world.office, { role: 'PA', placeId: p1, placesId: [p1], companyId: c1, servicesId: [CUT, DYE], name: 'Anna', surname: 'Bianchi', shiftTime: shiftOf({ 1: [slot('09:00', '12:00')], 3: [slot('09:00', '18:00')] }, { '2027-03-18': { free: true, values: [] } }) })).id;
  bob = (await addUser(ctx, world.office, { role: 'SA', servicesId: [CUT], name: 'Bob', surname: 'Verdi' })).id;
  carl = (await addUser(ctx, world.office, { role: 'PA', placeId: p2, placesId: [p2], companyId: c2, servicesId: [CUT, DYE], name: 'Carlo', surname: 'Neri' })).id;
  dora = (await addUser(ctx, world.office, { role: 'CA', companyId: c1, servicesId: [DYE], name: 'Dora', surname: 'Gialli' })).id;
  ghost = (await addUser(ctx, world.office, { role: 'PA', placeId: p1, placesId: [p1], companyId: c1, servicesId: [CUT], status: false, name: 'Gina', surname: 'Spenta' })).id;
  reader = (await addUser(ctx, world.office, { role: 'CA', companyId: c1, permissions: legacyPermissions({ status: false, modules: { calendar: { r: true, w: false } } }) })).id;
  blind = (await addUser(ctx, world.office, { role: 'CA', companyId: c1, permissions: legacyPermissions({ status: false, modules: { calendar: { r: false, w: false }, places: { r: true, w: true } } }) })).id;
});
after(async () => {
  await world.office.close();
  await ctx.cleanup();
});
beforeEach(seed);

describe('calendar: access', () => {
  it('serves the roles that work in the group inside their perimeter, and nobody else', async () => {
    for (const actor of [world.office.cluster.psa, world.office.cluster.dealerA, g().sa, g().ca, g().pa]) {
      const reply = await call(actor, 'GET', `${base()}/options?placeId=${hex(p1)}`);
      assert.equal(reply.status, 200, String(actor));
    }
    assert.equal((await world.office.call('GET', `${base()}/options?placeId=${hex(p1)}`, undefined)).status, 401);
    for (const actor of [world.office.cluster.dealerB, g(1).sa]) {
      assert.deepEqual(failure(await call(actor, 'GET', `${base()}/options?placeId=${hex(p1)}`)), notFound);
    }
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/options?placeId=${hex(p1)}`.replace(hex(g().groupId), 'x'))), notFound);
  });

  it('keeps a company administrator and a place administrator inside their places: the others are 404, for every route', async () => {
    const other = hex(p2);
    const created = await book(g().sa, { placeId: other });
    assert.equal(created.status, 201);
    const eventId = created.body.data.id as string;
    for (const actor of [g().ca, g().pa]) {
      assert.deepEqual(failure(await call(actor, 'GET', `${base()}/options?placeId=${other}`)), notFound);
      assert.deepEqual(failure(await call(actor, 'GET', `${base()}/events?placeId=${other}&from=${MONDAY}&to=${TUESDAY}`)), notFound);
      assert.deepEqual(failure(await call(actor, 'GET', `${base()}/events/${eventId}`)), notFound);
      assert.deepEqual(failure(await call(actor, 'POST', `${base()}/availability`, { placeId: other, date: MONDAY, services: [{ productId: hex(CUT) }] })), notFound);
      assert.deepEqual(failure(await book(actor, { placeId: other })), notFound);
      assert.deepEqual(failure(await call(actor, 'POST', `${base()}/events`, { placeId: other, title: 'x', start: `${MONDAY}T10:00:00.000Z`, end: `${MONDAY}T11:00:00.000Z` }, { 'idempotency-key': randomUUID() })), notFound);
      assert.deepEqual(failure(await edit(actor, `${base()}/appointments/${eventId}`, etag(created), { title: 'x' })), notFound);
      assert.deepEqual(failure(await drop(actor, `${base()}/events/${eventId}`, etag(created))), notFound);
    }
    assert.equal(await calendar().countDocuments({}), 1);
    assert.equal((await call(g().ca, 'GET', `${base()}/options?placeId=${hex(p1)}`)).status, 200);
    assert.equal((await call(g().pa, 'GET', `${base()}/options?placeId=${hex(p1)}`)).status, 200);
  });

  it('answers 403 to a user without the permission, and to one who only reads when he writes', async () => {
    assert.deepEqual(failure(await call(blind, 'GET', `${base()}/options?placeId=${hex(p1)}`)), { status: 403, code: 'FORBIDDEN', details: undefined });
    assert.equal((await call(reader, 'GET', `${base()}/options?placeId=${hex(p1)}`)).status, 200);
    assert.equal((await call(reader, 'POST', `${base()}/availability`, { placeId: hex(p1), date: MONDAY, services: [{ productId: hex(CUT) }] })).status, 200);
    assert.deepEqual(failure(await book(reader)), { status: 403, code: 'FORBIDDEN', details: undefined });
    assert.equal(await calendar().countDocuments({}), 0);
    for (const [method, path] of [['PATCH', `${base()}/appointments/${hex(new ObjectId())}`], ['PATCH', `${base()}/events/${hex(new ObjectId())}`], ['DELETE', `${base()}/events/${hex(new ObjectId())}`], ['POST', `${base()}/events`]] as const) {
      assert.equal((await call(reader, method, path, method === 'DELETE' ? undefined : {}, { 'if-match': '"x"', 'idempotency-key': randomUUID() })).status, 403, `${method} ${path}`);
    }
  });

  it('shows the telephone and the e-mail of a customer only to who may read the contacts; the name of the booking to every reader', async () => {
    const created = await book(g().sa, { customerId: hex(customer) });
    assert.deepEqual(created.body.data.customer, { id: hex(customer), name: 'Mario', surname: 'Rossi', telephone: '+39 333 1234567', email: 'mario@example.test' });
    // `reader` holds `calendar.r` only: no `contacts.r` in his matrix.
    const hidden = { id: hex(customer), name: 'Mario', surname: 'Rossi', telephone: null, email: null };
    const one = await call(reader, 'GET', `${base()}/events/${created.body.data.id}`);
    assert.deepEqual([one.status, one.body.data.customer], [200, hidden]);
    const list = await call(reader, 'GET', `${base()}/events?placeId=${hex(p1)}&from=${MONDAY}&to=${TUESDAY}`);
    assert.deepEqual(list.body.data.events.map((event: Document) => event['customer']), [hidden]);
    assert.equal(JSON.stringify([one.body, list.body]).includes('333'), false);
    assert.equal(JSON.stringify([one.body, list.body]).includes('mario@'), false);
  });

  it('limits the free slots and the writes of a user per minute, each on its own counter, before the body is read', async () => {
    const user = (await addUser(ctx, world.office, { role: 'SA', permissions: legacyPermissions({ status: false, modules: { calendar: { r: true, w: true } } }) })).id;
    const mark = world.office.activity.entries.length;
    for (let index = 0; index < CALENDAR_AVAILABILITY_PER_MINUTE; index += 1) {
      assert.equal((await call(user, 'POST', `${base()}/availability`, {})).status, 422);
    }
    const slow = await call(user, 'POST', `${base()}/availability`, '{');
    assert.deepEqual([slow.status, failure(slow).code], [429, 'RATE_LIMITED']);
    assert.match(slow.headers.get('retry-after') ?? '', /^\d+$/);
    // The reads and the writes are not touched by the limit of the free slots.
    assert.equal((await call(user, 'GET', `${base()}/options?placeId=${hex(p1)}`)).status, 200);
    const writes: Array<() => ReturnType<typeof call>> = [
      () => call(user, 'POST', `${base()}/appointments`, {}, { 'idempotency-key': randomUUID() }),
      () => call(user, 'POST', `${base()}/events`, {}, { 'idempotency-key': randomUUID() }),
      () => call(user, 'PATCH', `${base()}/appointments/${hex(new ObjectId())}`, { title: 'x' }),
      () => call(user, 'PATCH', `${base()}/events/${hex(new ObjectId())}`, { title: 'x' }),
      () => call(user, 'DELETE', `${base()}/events/${hex(new ObjectId())}`),
    ];
    for (let index = 0; index < CALENDAR_WRITES_PER_MINUTE; index += 1) {
      assert.notEqual((await writes[index % writes.length]!()).status, 429);
    }
    for (const write of writes) {
      assert.equal((await write()).status, 429);
    }
    assert.equal((await drop(g().sa, `${base()}/events/${hex(new ObjectId())}`)).status, 404, 'another user has his own counters');
    const exceeded = world.office.activity.entries.slice(mark).filter((entry) => entry.action === 'rateLimit.exceeded').map((entry) => JSON.stringify(entry));
    assert.ok(exceeded.some((entry) => entry.includes('calendar-availability:user')) && exceeded.some((entry) => entry.includes('calendar-write:user')));
  });

  it('answers 403 FEATURE_DISABLED to every role in a group without the appointments module', async () => {
    for (const actor of [world.office.cluster.psa, g(2).sa]) {
      assert.deepEqual(failure(await call(actor, 'GET', `${base(2)}/options?placeId=${hex(g(2).ownPlaceId)}`)), { status: 403, code: 'FEATURE_DISABLED', details: undefined });
      assert.deepEqual(failure(await call(actor, 'POST', `${base(2)}/appointments`, {}, { 'idempotency-key': randomUUID() })), { status: 403, code: 'FEATURE_DISABLED', details: undefined });
    }
  });

  it('is closed to a store key and is not on the public surface', async () => {
    const code = (await call(world.office.cluster.psa, 'POST', `/groups/${hex(g().groupId)}/places/${hex(p1)}/store-key/activation-codes`, { confirmReplaceActiveKey: true })).body.data.code as string;
    const done = await world.office.call('POST', '/store-activations', undefined, { activationCode: code });
    const key = ((await done.json()) as { data: { key: string } }).data.key;
    assert.equal((await world.office.call('GET', `${base()}/options?placeId=${hex(p1)}`, key)).status, 403);
  });
});

describe('calendar: options', () => {
  it('gives the settings of the place, the services it can book and the operators of each', async () => {
    const reply = await call(g().sa, 'GET', `${base()}/options?placeId=${hex(p1)}`);
    assert.equal(reply.status, 200);
    const data = reply.body.data;
    assert.deepEqual(data.appointment, { stepMinutes: 30, type: 'single', maxContemporary: 1, maxDaily: null, staffChoice: true, staffChoiceRequired: false });
    assert.deepEqual([data.placeId, data.timeZone], [hex(p1), 'Europe/Rome']);
    assert.deepEqual(data.services.map((service: Document) => service['name']), ['Taglio', 'Colore']);
    const [cut, dye] = data.services;
    assert.deepEqual([cut.productId, cut.durationMinutes, cut.max, cut.backgroundColor, cut.textColor], [hex(CUT), 30, null, '#222222', '#111111']);
    assert.deepEqual([dye.productId, dye.durationMinutes, dye.max, dye.backgroundColor, dye.textColor], [hex(DYE), 60, 1, null, null]);
    // The operators: the administrator of the group, the one of the company, the one of the place; never the one of another place, the one who is switched off or who lacks the service.
    assert.deepEqual(cut.staff.map((staff: Document) => staff['name']).sort(), ['Anna Bianchi', 'Bob Verdi']);
    assert.deepEqual(dye.staff.map((staff: Document) => staff['name']).sort(), ['Anna Bianchi', 'Dora Gialli']);
  });

  it('reads the setup tolerantly: no step, an odd type, the second place with its own service, a bad time zone, a trashed place', async () => {
    await seedPlaces({ step: 'x', type: 'weird', maxContemporary: '3', maxDaily: 'many', staffChoice: 'yes' });
    await common().collection('places').updateOne({ _id: p1 }, { $set: { timezone: 'Mars/Olympus' } });
    const data = (await call(g().sa, 'GET', `${base()}/options?placeId=${hex(p1)}`)).body.data;
    assert.deepEqual([data.timeZone, data.appointment], ['Europe/Rome', { stepMinutes: null, type: 'single', maxContemporary: 3, maxDaily: null, staffChoice: false, staffChoiceRequired: false }]);
    const second = (await call(g().sa, 'GET', `${base()}/options?placeId=${hex(p2)}`)).body.data;
    assert.deepEqual(second.services.map((service: Document) => service['name']), ['Taglio', 'Colore', 'Altrove']);
    await common().collection('places').updateOne({ _id: p2 }, { $set: { trash: true } });
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/options?placeId=${hex(p2)}`)), notFound);
    await common().collection('places').updateOne({ _id: p2 }, { $set: { trash: false, companyId: 'not an id' } });
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/options?placeId=${hex(p2)}`)), notFound);
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/options?placeId=${hex(fixtureId('place', 999))}`)), notFound);
  });

  it('refuses a place that is not an id, an unknown key and a missing place', async () => {
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/options?placeId=nope`)), issues(['placeId', 'format']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/options`)), issues(['placeId', 'required']));
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/options?placeId=${hex(p1)}&x=1`)), issues(['x', 'unknown']));
  });
});

describe('calendar: availability', () => {
  it('offers every half hour of an open day, with the length of the booking', async () => {
    const data = await slots();
    assert.deepEqual(data, { slots: times('09:00', '17:30'), stepMinutes: 30, totalMinutes: 30 });
    const two = await slots({ services: [{ productId: hex(CUT) }, { productId: hex(DYE) }] });
    assert.deepEqual([two.slots.at(-1), two.totalMinutes], ['16:30', 90]);
  });

  it('takes the duration of the customer for a service, and rounds a duration that is not a multiple of the step up', async () => {
    assert.equal((await slots({ services: [{ productId: hex(DYE) }], customerId: hex(customer) })).totalMinutes, 90);
    await seedPlaces({ ...APPOINTMENT, step: 3_600_000 });
    const rounded = await slots();
    assert.deepEqual([rounded.stepMinutes, rounded.totalMinutes, rounded.slots.length], [60, 60, 9]);
    await seedPlaces({ ...APPOINTMENT, step: 5_400_000 });
    assert.deepEqual((await slots()).slots.slice(0, 3), ['09:00', '10:30', '12:00']);
  });

  it('says why there are no slots: no step, closed day, an operator who does not work, a full day, the past', async () => {
    await seedPlaces({ ...APPOINTMENT, step: null });
    assert.deepEqual(await slots(), { slots: [], stepMinutes: null, totalMinutes: 30, reason: 'stepMissing' });
    await seedPlaces();
    assert.equal((await slots({ date: SUNDAY })).reason, 'closed');
    assert.equal((await slots({ date: TUESDAY, services: [{ productId: hex(CUT), staffId: hex(ann) }] })).reason, 'staffOff');
    assert.equal((await slots({ date: '2020-01-06' })).reason, 'past');
    await seedPlaces({ ...APPOINTMENT, maxDaily: 1 });
    assert.equal((await book(g().sa)).status, 201);
    assert.equal((await slots()).reason, 'maxDailyReached');
    assert.ok((await slots({ stackable: true })).slots.length > 0);
  });

  it('intersects the shift of the operator with the opening hours, and a special day of the place with a lunch break', async () => {
    const monday = await slots({ services: [{ productId: hex(CUT), staffId: hex(ann) }] });
    assert.deepEqual(monday.slots, times('09:00', '11:30'));
    const wednesday = await slots({ date: WEDNESDAY, services: [{ productId: hex(CUT), staffId: hex(ann) }] });
    assert.deepEqual(wednesday.slots, [...times('09:00', '12:30'), ...times('15:00', '17:30')]);
    const open = await slots({ date: WEDNESDAY });
    assert.deepEqual(open.slots, [...times('09:00', '12:30'), ...times('15:00', '18:30')]);
    // The special day of the shift is a day off.
    assert.equal((await slots({ date: '2027-03-18', services: [{ productId: hex(CUT), staffId: hex(ann) }] })).reason, 'staffOff');
    // An operator whose shifts are not switched on works the opening hours.
    assert.deepEqual((await slots({ services: [{ productId: hex(CUT), staffId: hex(bob) }] })).slots, times('09:00', '17:30'));
  });

  it('stops an operator being booked twice, in any place of the group, and a service that is limited to one at a time', async () => {
    assert.equal((await book(g().sa, { time: '10:00', services: [{ productId: hex(CUT), staffId: hex(bob) }] })).status, 201);
    // The same operator in another place of the group.
    await seedPlaces({ ...APPOINTMENT, maxContemporary: null });
    const elsewhere = await slots({ placeId: hex(p2), services: [{ productId: hex(CUT), staffId: hex(bob) }] });
    assert.equal(elsewhere.slots.includes('10:00'), false);
    assert.equal(elsewhere.slots.includes('09:30'), true);
    assert.equal(elsewhere.slots.includes('10:30'), true);
    // The place itself has no lane limit now, but the dye can be used by one at a time.
    assert.equal((await book(g().sa, { time: '12:00', services: [{ productId: hex(DYE) }] })).status, 201);
    const dye = await slots({ services: [{ productId: hex(DYE) }] });
    assert.equal(dye.slots.includes('12:00'), false);
    assert.equal(dye.slots.includes('12:30'), false);
    assert.equal(dye.slots.includes('13:00'), true);
    assert.equal((await slots({ services: [{ productId: hex(CUT) }] })).slots.includes('12:00'), true);
  });

  it('does not count the booking it is told to leave out', async () => {
    const created = await book(g().sa);
    assert.equal((await slots()).slots.includes('10:00'), false);
    assert.equal((await slots({ excludeEventId: created.body.data.id })).slots.includes('10:00'), true);
  });

  it('never lifts the busy hours of an operator in another place by naming a booking there, and tells a place administrator nothing more than that the time is not free', async () => {
    await seedPlaces({ ...APPOINTMENT, maxContemporary: null });
    // Bob (an administrator of the group) is booked in the second place, which the administrator of the first place cannot see.
    const elsewhere = await book(g().sa, { placeId: hex(p2), time: '10:00', services: [{ productId: hex(CUT), staffId: hex(bob) }] });
    assert.equal(elsewhere.status, 201);
    const asked = { services: [{ productId: hex(CUT), staffId: hex(bob) }] };
    const plain = await slots(asked, g().pa);
    assert.deepEqual([plain.slots.includes('09:30'), plain.slots.includes('10:00'), plain.slots.includes('10:30')], [true, false, true]);
    // Naming the booking of the other place changes nothing, for him and for the administrator of the group alike.
    assert.deepEqual(await slots({ ...asked, excludeEventId: elsewhere.body.data.id }, g().pa), plain);
    assert.deepEqual(await slots({ ...asked, excludeEventId: elsewhere.body.data.id }), plain);
    // The answer carries the slots and nothing of the other booking; taking the time is the same refusal as any time that is not free.
    assert.deepEqual(Object.keys(plain).sort(), ['slots', 'stepMinutes', 'totalMinutes']);
    assert.deepEqual(failure(await book(g().pa, { time: '10:00', ...asked })), taken);
    assert.deepEqual(failure(await call(g().pa, 'GET', `${base()}/events/${elsewhere.body.data.id}`)), notFound);
  });

  it('refuses what is not valid with the field that is wrong', async () => {
    const wrong = async (body: Document) => failure(await call(g().sa, 'POST', `${base()}/availability`, { placeId: hex(p1), date: MONDAY, services: [{ productId: hex(CUT) }], ...body }));
    assert.deepEqual(await wrong({ date: '2027-02-30' }), issues(['date', 'format']));
    assert.deepEqual(await wrong({ date: '15/03/2027' }), issues(['date', 'pattern']));
    assert.deepEqual(await wrong({ services: [] }), issues(['services', 'minLength']));
    assert.deepEqual(await wrong({ services: Array.from({ length: 11 }, () => ({ productId: hex(CUT) })) }), issues(['services', 'tooMany']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(CUT), price: 1 }] }), issues(['services.0.price', 'unknown']));
    assert.deepEqual(await wrong({ x: 1 }), issues(['x', 'unknown']));
    assert.deepEqual(await wrong({ $where: 1 }), issues(['(key)', 'forbiddenKey']));
    assert.deepEqual(await wrong({ stackable: 'yes' }), issues(['stackable', 'type']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(NOTIME) }] }), issues(['services.0.productId', 'incorrect']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(TRASHED) }] }), issues(['services.0.productId', 'incorrect']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(ASSET) }] }), issues(['services.0.productId', 'incorrect']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(ELSEWHERE) }] }), issues(['services.0.productId', 'incorrect']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(fixtureId('company', 77)) }] }), issues(['services.0.productId', 'incorrect']));
    assert.deepEqual(await wrong({ customerId: hex(trashedCustomer) }), issues(['customerId', 'incorrect']));
    assert.deepEqual(await wrong({ customerId: hex(fixtureId('company', 77)) }), issues(['customerId', 'incorrect']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(CUT), staffId: hex(carl) }] }), issues(['services.0.staffId', 'incorrect']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(CUT), staffId: hex(ghost) }] }), issues(['services.0.staffId', 'incorrect']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(DYE), staffId: hex(bob) }] }), issues(['services.0.staffId', 'incorrect']));
    assert.deepEqual(await wrong({ services: [{ productId: hex(CUT), staffId: hex(fixtureId('user', 888)) }] }), issues(['services.0.staffId', 'incorrect']));
    assert.equal((await slots({ services: [{ productId: hex(DYE), staffId: hex(dora) }] })).slots.length > 0, true);
    await seedPlaces({ ...APPOINTMENT, staffChoice: false });
    assert.deepEqual(await wrong({ services: [{ productId: hex(CUT), staffId: hex(ann) }] }), issues(['services.0.staffId', 'notAllowed']));
    await seedPlaces({ ...APPOINTMENT, staffChoiceRequired: true });
    assert.deepEqual(await wrong({}), issues(['services.0.staffId', 'required']));
    assert.equal((await slots({ services: [{ productId: hex(CUT), staffId: hex(ann) }] })).slots.length > 0, true);
  });
});

describe('calendar: booking', () => {
  it('books a customer in and writes the document the legacy readers expect', async () => {
    const mark = world.office.activity.entries.length;
    const reply = await book(g().sa, { customerId: hex(customer), time: '10:00', services: [{ productId: hex(CUT), staffId: hex(ann) }, { productId: hex(DYE) }], description: 'Prima volta', paid: true });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    const data = reply.body.data;
    assert.equal(reply.headers.get('location'), `/v1${base()}/events/${data.id}`);
    assert.ok(etag(reply).length > 10);
    assert.deepEqual([data.kind, data.title, data.start, data.end, data.paid, data.stackable, data.backgroundColor, data.textColor], ['appointment', 'Appuntamento Rossi Mario', '2027-03-15T09:00:00.000Z', '2027-03-15T11:00:00.000Z', true, false, '#0D47A1', '#FFFFFF']);
    assert.deepEqual(data.customer, { id: hex(customer), name: 'Mario', surname: 'Rossi', telephone: '+39 333 1234567', email: 'mario@example.test' });
    assert.deepEqual(data.services.map((service: Document) => [service['productId'], service['name'], service['start'], service['end'], service['durationMinutes'], service['staff'], service['backgroundColor'], service['textColor']]), [
      [hex(CUT), 'Taglio', '2027-03-15T09:00:00.000Z', '2027-03-15T09:30:00.000Z', 30, { id: hex(ann), name: 'Anna Bianchi' }, '#222222', '#111111'],
      [hex(DYE), 'Colore', '2027-03-15T09:30:00.000Z', '2027-03-15T11:00:00.000Z', 90, null, '#0D47A1', '#FFFFFF'],
    ]);
    // The stored document: the shape the legacy writes and reads (the dates are UTC, the services always an array).
    const stored = (await calendar().findOne({ _id: ObjectId.createFromHexString(data.id) }))!;
    assert.deepEqual(Object.keys(stored).sort(), ['__custom__', '_id', 'backgroundColor', 'channel', 'companyId', 'customerId', 'description', 'end', 'insertDate', 'paid', 'placeId', 'services', 'stackable', 'start', 'textColor', 'title', 'updateDate']);
    assert.deepEqual([stored['companyId'], stored['placeId'], stored['customerId'], stored['__custom__'], stored['channel'], stored['description'], stored['stackable'], stored['paid']], [c1, p1, customer, 'custom-appointment', null, 'Prima volta', false, true]);
    assert.ok(stored['start'] instanceof Date && stored['end'] instanceof Date && stored['insertDate'] instanceof Date && stored['updateDate'] instanceof Date);
    const first = stored['services'][0];
    assert.deepEqual(Object.keys(first).sort(), ['_id', 'backgroundColor', 'end', 'max', 'name', 'quantity', 'staffAggregation', 'staffSelected', 'start', 'textColor', 'time']);
    assert.deepEqual([first['_id'], first['time'], first['staffSelected'], first['staffAggregation'], first['max'], first['quantity']], [CUT, 1_800_000, ann, [{ _id: hex(ann), name: 'Anna Bianchi' }], null, null]);
    assert.ok(first['start'] instanceof Date && first['end'] instanceof Date);
    assert.deepEqual([stored['services'][1]['time'], stored['services'][1]['staffSelected'], stored['services'][1]['staffAggregation'], stored['services'][1]['max']], [5_400_000, null, [], 1]);
    // The log keeps no personal data.
    const entry = log('calendarEvent.created', mark)[0]!;
    assert.equal(JSON.stringify(entry).includes('Rossi'), false);
    assert.equal(JSON.stringify(entry).includes('Prima volta'), false);
    assert.equal(log('calendarEvent.created', mark).length, 1);
  });

  it('uses the colors of the request, the stackable color and a title of the request', async () => {
    const plain = await book(g().sa, { title: 'Sposa', colors: { background: '#123456', text: '#abcdef' }, time: '09:00' });
    assert.deepEqual([plain.body.data.title, plain.body.data.backgroundColor, plain.body.data.textColor, plain.body.data.customer], ['Sposa', '#123456', '#abcdef', null]);
    const stackable = await book(g().sa, { stackable: true, time: '09:00' });
    assert.deepEqual([stackable.body.data.backgroundColor, stackable.body.data.title, stackable.body.data.stackable], ['#FF6F00', 'Appuntamento', true]);
  });

  it('refuses a time that is taken, and the same time for a stackable booking is allowed', async () => {
    assert.equal((await book(g().sa)).status, 201);
    assert.deepEqual(failure(await book(g().sa)), taken);
    assert.deepEqual(failure(await book(g().sa, { time: '10:00', services: [{ productId: hex(CUT) }] })), taken);
    // Touching is not overlapping.
    assert.equal((await book(g().sa, { time: '09:30' })).status, 201);
    assert.equal((await book(g().sa, { time: '10:30' })).status, 201);
    assert.equal((await book(g().sa, { time: '10:00', stackable: true })).status, 201);
    // Not on the grid, outside the hours, on a closed day, in the past: the same refusal.
    for (const overrides of [{ time: '10:10' }, { time: '08:00' }, { time: '18:00' }, { date: SUNDAY }, { date: '2020-01-06' }]) {
      assert.deepEqual(failure(await book(g().sa, overrides)), taken, JSON.stringify(overrides));
    }
    assert.equal(await calendar().countDocuments({}), 4);
  });

  it('lets only one of several concurrent requests for the same time win, and all of those for different times', async () => {
    const same = await Promise.all(Array.from({ length: 6 }, () => book(g().sa, { time: '11:00' })));
    assert.deepEqual(same.map((reply) => reply.status).sort(), [201, 409, 409, 409, 409, 409]);
    assert.equal(await calendar().countDocuments({ start: new Date('2027-03-15T10:00:00.000Z') }), 1);
    const different = await Promise.all(['12:00', '12:30', '13:00', '13:30'].map((time) => book(g().sa, { time })));
    assert.deepEqual(different.map((reply) => reply.status), [201, 201, 201, 201]);
    // The same operator in two places at the same time: one of them.
    await seedPlaces({ ...APPOINTMENT, maxContemporary: null });
    const staff = await Promise.all([p1, p2].map((place) => book(g().sa, { placeId: hex(place), time: '15:00', services: [{ productId: hex(CUT), staffId: hex(bob) }] })));
    assert.deepEqual(staff.map((reply) => reply.status).sort(), [201, 409]);
    assert.ok((await locks().countDocuments({})) > 0);
  });

  it('is idempotent with the key, and asks for it', async () => {
    const key = randomUUID();
    const first = await book(g().sa, {}, key);
    const again = await book(g().sa, {}, key);
    assert.deepEqual([first.status, again.status, again.body.data.id], [201, 201, first.body.data.id]);
    assert.equal(await calendar().countDocuments({}), 1);
    assert.deepEqual(failure(await call(g().sa, 'POST', `${base()}/appointments`, { placeId: hex(p1), date: MONDAY, time: '12:00', services: [{ productId: hex(CUT) }] })), issues(['Idempotency-Key', 'required']));
    assert.equal(failure(await book(g().sa, { time: '12:00' }, key)).code, 'CONFLICT');
  });

  it('refuses what is not valid, whatever its place in the body', async () => {
    const wrong = async (body: Document) => failure(await book(g().sa, body));
    assert.deepEqual(await wrong({ time: '9:00' }), issues(['time', 'minLength']));
    assert.deepEqual(await wrong({ time: '25:00' }), issues(['time', 'pattern']));
    assert.deepEqual(await wrong({ date: '2027-02-30' }), issues(['date', 'format']));
    assert.deepEqual(await wrong({ colors: { background: 'red' } }), issues(['colors.background', 'minLength']));
    assert.deepEqual(await wrong({ colors: { background: '#12345g' } }), issues(['colors.background', 'pattern']));
    assert.deepEqual(await wrong({ title: 'a\nb' }), issues(['title', 'pattern']));
    assert.deepEqual(await wrong({ title: '<b>x</b>', description: 'a > b' }), issues(['title', 'pattern'], ['description', 'pattern']));
    assert.deepEqual(await wrong({ description: 'x'.repeat(2001) }), issues(['description', 'maxLength']));
    assert.deepEqual(await wrong({ placeId: 'nope' }), issues(['placeId', 'format']));
    assert.deepEqual(await wrong({ channel: 'web' }), issues(['channel', 'unknown']));
    assert.deepEqual(await wrong({ paid: 1 }), issues(['paid', 'type']));
    assert.deepEqual(await wrong({ customerId: hex(trashedCustomer) }), issues(['customerId', 'incorrect']));
    // A request that cannot be booked writes no lock either: an operator who is not one, a day beyond the months that can be booked, a day that is closed, a time that is not offered.
    assert.deepEqual(await wrong({ services: [{ productId: hex(CUT), staffId: hex(new ObjectId()) }] }), issues(['services.0.staffId', 'incorrect']));
    assert.deepEqual(await wrong({ date: '9999-12-26' }), issues(['date', 'incorrect']));
    assert.deepEqual(await wrong({ date: SUNDAY }), taken);
    assert.deepEqual(await wrong({ time: '03:00' }), taken);
    assert.equal(await locks().countDocuments({}), 0);
    const missing = failure(await call(g().sa, 'POST', `${base()}/appointments`, { placeId: hex(p1) }, { 'idempotency-key': randomUUID() }));
    assert.deepEqual((missing.details as Array<{ field: string }>).map((detail) => detail.field).sort(), ['date', 'services', 'time']);
    assert.equal((await call(g().sa, 'POST', `${base()}/appointments`, '{', { 'idempotency-key': randomUUID() })).status >= 400, true);
    assert.equal(await calendar().countDocuments({}), 0);
  });

  it('puts a booking at the local time of the place across the changes of the clock', async () => {
    const day = async (date: string, time: string) => (await book(g().sa, { date, time, stackable: true })).body.data;
    await common().collection('places').updateOne({ _id: p1 }, { $set: { openingTime: { weekGeneric: Object.fromEntries(['0', '1', '2', '3', '4', '5', '6'].map((n) => [n, open(slot('00:00', '24:00'))])) } } });
    // Winter, summer, and the day the clock moves forward (the hour 02:00-03:00 does not exist) and back.
    assert.equal((await day('2027-01-12', '10:00')).start, '2027-01-12T09:00:00.000Z');
    assert.equal((await day('2027-06-15', '10:00')).start, '2027-06-15T08:00:00.000Z');
    assert.equal((await day('2027-03-28', '01:30')).start, '2027-03-28T00:30:00.000Z');
    assert.equal((await day('2027-03-28', '03:00')).start, '2027-03-28T01:00:00.000Z');
    assert.deepEqual(failure(await book(g().sa, { date: '2027-03-28', time: '02:00', stackable: true })), taken);
    assert.equal((await day('2027-10-31', '02:30')).start, '2027-10-31T00:30:00.000Z');
    assert.equal((await day('2027-10-31', '03:00')).start, '2027-10-31T02:00:00.000Z');
    // Another time zone.
    await common().collection('places').updateOne({ _id: p1 }, { $set: { timezone: 'America/New_York' } });
    assert.equal((await day('2027-06-15', '10:00')).start, '2027-06-15T14:00:00.000Z');
    // A booking that ends at midnight and one that crosses it.
    assert.equal((await book(g().sa, { date: '2027-06-16', time: '23:30', stackable: true })).body.data.end, '2027-06-17T04:00:00.000Z');
  });

  it('counts the bookings of the legacy, whatever their shape, and ignores those it cannot place', async () => {
    const at = (iso: string) => new Date(iso);
    await calendar().insertMany([
      // A booking of the legacy: string references, extra keys, a service without staff.
      { _id: new ObjectId(), companyId: hex(c1), placeId: hex(p1), customerId: hex(customer), title: 'Legacy', start: at('2027-03-15T09:00:00.000Z'), end: at('2027-03-15T09:30:00.000Z'), stackable: false, __custom__: 'custom-appointment', channel: 'web', step: 1800000, customer: { name: 'x' }, services: [{ _id: CUT, name: 'Taglio', start: at('2027-03-15T09:00:00.000Z'), end: at('2027-03-15T09:30:00.000Z'), staffSelected: hex(bob), time: 1800000, max: '2' }] },
      { _id: new ObjectId(), placeId: p1, start: 'junk', end: 5, services: 'junk' },
      // Broken documents the queries of the bookings still match: `services` an object with a key `0`, and one that names an operator without being a list.
      { _id: new ObjectId(), placeId: p1, start: at('2027-03-15T13:00:00.000Z'), end: at('2027-03-15T13:30:00.000Z'), services: { 0: { _id: CUT } } },
      { _id: new ObjectId(), placeId: p2, start: at('2027-03-15T14:00:00.000Z'), end: at('2027-03-15T14:30:00.000Z'), services: { _id: CUT, staffSelected: bob } },
      { _id: new ObjectId(), placeId: p1, start: at('2027-03-15T09:30:00.000Z'), end: at('2027-03-15T10:00:00.000Z'), services: [null, { _id: 'x' }, { _id: CUT, start: at('2027-03-15T09:30:00.000Z'), end: at('2027-03-15T10:00:00.000Z') }, { _id: CUT }] },
    ]);
    const data = await slots();
    // The two bookings of the legacy take 10:00 and 10:30 local (09:00 and 09:30 UTC).
    assert.deepEqual([data.slots.includes('09:30'), data.slots.includes('10:00'), data.slots.includes('10:30'), data.slots.includes('11:00')], [true, false, false, true]);
    // Bob is busy at 10:00: the legacy booking names him as text.
    assert.equal((await slots({ services: [{ productId: hex(CUT), staffId: hex(bob) }] })).slots.includes('10:00'), false);
  });
});

describe('calendar: reading', () => {
  it('lists the events of a range, with the customer, the operator and the overlap rule', async () => {
    const one = (await book(g().sa, { customerId: hex(customer), services: [{ productId: hex(CUT), staffId: hex(ann) }] })).body.data;
    await book(g().sa, { time: '15:00' });
    await call(g().sa, 'POST', `${base()}/events`, { placeId: hex(p1), title: 'Chiuso per inventario', start: '2027-03-15T22:00:00.000Z', end: '2027-03-16T06:00:00.000Z' }, { 'idempotency-key': randomUUID() });
    await call(g().sa, 'POST', `${base()}/events`, { placeId: hex(p2), title: 'Altro posto', start: '2027-03-15T22:00:00.000Z', end: '2027-03-16T06:00:00.000Z' }, { 'idempotency-key': randomUUID() });
    const list = async (from: string, to: string, placeId = hex(p1)) => (await call(g().sa, 'GET', `${base()}/events?placeId=${placeId}&from=${from}&to=${to}`)).body.data as { events: Document[]; truncated: boolean };
    const all = await list('2027-03-15', '2027-03-16');
    assert.deepEqual(all.events.map((event) => [event['title'], event['kind']]), [['Appuntamento Rossi Mario', 'appointment'], ['Appuntamento', 'appointment'], ['Chiuso per inventario', 'event']]);
    assert.equal(all.truncated, false);
    assert.deepEqual(all.events[0], one);
    assert.equal(all.events[0]!['customer'] !== null && (all.events[0]!['services'] as Document[])[0]!['staff'] !== null, true);
    // A range that ends where an event starts, or starts where it ends, does not take it.
    assert.deepEqual((await list('2027-03-15T08:00:00.000Z', '2027-03-15T09:00:00.000Z')).events, []);
    assert.deepEqual((await list('2027-03-15T09:29:00.000Z', '2027-03-15T09:45:00.000Z')).events.length, 1);
    assert.deepEqual((await list('2027-03-15T09:30:00.000Z', '2027-03-15T09:45:00.000Z')).events.length, 0);
    assert.deepEqual((await list('2027-03-16T06:00:00.000Z', '2027-03-16T07:00:00.000Z')).events, []);
    assert.deepEqual((await list('2027-03-16T05:59:00.000Z', '2027-03-16T07:00:00.000Z')).events.length, 1);
    assert.deepEqual((await list('2027-03-15', '2027-03-16', hex(p2))).events.map((event) => event['title']), ['Altro posto']);
  });

  it('refuses a range that is backwards, empty or longer than 62 days, and the bad dates', async () => {
    const range = async (from: string, to: string) => failure(await call(g().sa, 'GET', `${base()}/events?placeId=${hex(p1)}&from=${from}&to=${to}`));
    assert.deepEqual(await range('2027-03-16', '2027-03-15'), issues(['to', 'incorrect']));
    assert.deepEqual(await range('2027-03-15', '2027-03-15'), issues(['to', 'incorrect']));
    assert.deepEqual(await range('2027-01-01', '2027-03-05'), issues(['to', 'incorrect']));
    assert.equal((await call(g().sa, 'GET', `${base()}/events?placeId=${hex(p1)}&from=2027-01-01&to=2027-03-04`)).status, 200);
    assert.deepEqual(await range('2027-02-30', '2027-03-15'), issues(['from', 'format']));
    assert.deepEqual(((await range('x', 'y')).details as Array<{ field: string }>).map((detail) => detail.field), ['from', 'to']);
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/events?placeId=${hex(p1)}&from=2027-03-15`)), issues(['to', 'required']));
  });

  it('flags a range that holds more events than a page', async () => {
    const start = new Date('2027-03-15T09:00:00.000Z');
    await calendar().insertMany(Array.from({ length: 501 }, (_, index) => ({ _id: new ObjectId(), companyId: c1, placeId: p1, title: `e${String(index)}`, description: '', start: new Date(start.getTime() + index * 60_000), end: new Date(start.getTime() + index * 60_000 + 30_000), services: [], __custom__: null })));
    const data = (await call(g().sa, 'GET', `${base()}/events?placeId=${hex(p1)}&from=2027-03-15&to=2027-03-16`)).body.data;
    assert.deepEqual([data.events.length, data.truncated], [500, true]);
  });

  it('reads a document of the legacy tolerantly: strings for the references, no description, no services, unreadable fields', async () => {
    const id = new ObjectId();
    await calendar().insertMany([
      { _id: id, companyId: hex(c1), placeId: hex(p1), customerId: hex(customer), title: 5, start: new Date('2027-03-15T09:00:00.000Z'), end: new Date('2027-03-15T10:00:00.000Z'), backgroundColor: 'blue', textColor: 5, stackable: 'yes', services: [{ _id: hex(CUT), name: 7, start: new Date('2027-03-15T09:00:00.000Z'), end: '2027-03-15T09:30:00.000Z', staffSelected: hex(ann), staffAggregation: [{ _id: hex(ann), name: 'Dal legacy' }, 'junk'] }, null, { _id: CUT }] },
      { _id: new ObjectId(), placeId: p1, start: 'junk', end: 'junk' },
      { _id: new ObjectId(), start: new Date('2027-03-15T09:00:00.000Z'), end: new Date('2027-03-15T10:00:00.000Z'), placeId: 'junk' },
    ]);
    const data = (await call(g().sa, 'GET', `${base()}/events?placeId=${hex(p1)}&from=2027-03-15&to=2027-03-16`)).body.data;
    assert.equal(data.events.length, 1);
    const event = data.events[0];
    assert.deepEqual([event.id, event.kind, event.placeId, event.title, event.description, event.backgroundColor, event.textColor, event.stackable, event.paid, event.createdAt, event.customer.name], [hex(id), 'appointment', hex(p1), '', '', '#0D47A1', '#FFFFFF', false, false, null, 'Mario']);
    assert.deepEqual(event.services.length, 1);
    assert.deepEqual([event.services[0].staff, event.services[0].name], [{ id: hex(ann), name: 'Anna Bianchi' }, '']);
    const one = await call(g().sa, 'GET', `${base()}/events/${hex(id)}`);
    assert.equal(one.status, 200);
    assert.ok(etag(one).length > 10);
    // The garbage documents are not reachable.
    const junk = (await calendar().find({ start: 'junk' }).toArray())[0]!;
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/events/${hex(junk['_id'])}`)), notFound);
    // Nor can they be changed or deleted through a route that cannot show them (and could not log what it did).
    const half = new ObjectId();
    await calendar().insertOne({ _id: half, placeId: p1, start: new Date('2027-03-15T09:00:00.000Z'), end: 'junk', services: [] });
    for (const id of [junk['_id'] as ObjectId, half]) {
      assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/events/${hex(id)}`)), notFound);
      assert.deepEqual(failure(await edit(g().sa, `${base()}/events/${hex(id)}`, `"${'A'.repeat(43)}"`, { title: 'x' })), notFound);
      assert.deepEqual(failure(await edit(g().sa, `${base()}/appointments/${hex(id)}`, `"${'A'.repeat(43)}"`, { title: 'x' })), notFound);
      assert.deepEqual(failure(await drop(g().sa, `${base()}/events/${hex(id)}`)), notFound);
    }
    assert.equal(await calendar().countDocuments({ _id: { $in: [junk['_id'], half] } }), 2);
  });

  it('answers 404 to an id that does not exist, is of another group or is not an id', async () => {
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/events/${hex(new ObjectId())}`)), notFound);
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/events/nope`)), issues(['eventId', 'format']));
    const other = ctx.databases.group(g(1).groupId, 'cluster0').collection('calendar');
    const id = new ObjectId();
    await other.insertOne({ _id: id, placeId: g(1).ownPlaceId, start: new Date(), end: new Date() });
    assert.deepEqual(failure(await call(g().sa, 'GET', `${base()}/events/${hex(id)}`)), notFound);
    await other.deleteMany({});
  });
});

describe('calendar: changing a booking', () => {
  it('moves it, checking again with itself left out, and keeps the services in sequence', async () => {
    const created = await book(g().sa, { services: [{ productId: hex(CUT) }, { productId: hex(CUT) }] });
    const path = `${base()}/appointments/${created.body.data.id}`;
    // One half hour later overlaps itself: that is not a conflict.
    const moved = await edit(g().sa, path, etag(created), { time: '10:30' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual([moved.body.data.start, moved.body.data.end, moved.body.data.services.map((service: Document) => service['start'])], ['2027-03-15T09:30:00.000Z', '2027-03-15T10:30:00.000Z', ['2027-03-15T09:30:00.000Z', '2027-03-15T10:00:00.000Z']]);
    assert.notEqual(etag(moved), etag(created));
    const stored = (await calendar().findOne({ _id: ObjectId.createFromHexString(created.body.data.id) }))!;
    assert.deepEqual([stored['start'], stored['end'], stored['services'].length, stored['updateDate'] > stored['insertDate']], [new Date('2027-03-15T09:30:00.000Z'), new Date('2027-03-15T10:30:00.000Z'), 2, true]);
    assert.equal(stored['services'][1]['start'].getTime(), stored['services'][0]['end'].getTime());
    // The old time is free again, the new one is not.
    const free = await slots({ services: [{ productId: hex(CUT) }, { productId: hex(CUT) }] });
    assert.equal(free.slots.includes('10:00'), false);
    assert.equal(free.slots.includes('11:30'), true);
    // A day later, and onto a time that is taken.
    const other = await book(g().sa, { date: TUESDAY, time: '10:00' });
    assert.deepEqual(failure(await edit(g().sa, path, etag(moved), { date: TUESDAY, time: '10:00' })), taken);
    assert.deepEqual(failure(await edit(g().sa, path, etag(moved), { date: TUESDAY, time: '09:30' })), taken);
    assert.equal((await edit(g().sa, path, etag(moved), { date: TUESDAY, time: '11:00' })).status, 200);
    assert.equal(other.status, 201);
    assert.equal((await calendar().findOne({ _id: ObjectId.createFromHexString(created.body.data.id) }))!['start'].toISOString(), '2027-03-16T10:00:00.000Z');
  });

  it('changes its services, its operator, its customer and its stackable flag, and checks the new ones', async () => {
    const created = await book(g().sa, { services: [{ productId: hex(CUT), staffId: hex(ann) }] });
    const path = `${base()}/appointments/${created.body.data.id}`;
    const rebooked = await edit(g().sa, path, etag(created), { services: [{ productId: hex(DYE), staffId: hex(dora) }, { productId: hex(CUT) }], customerId: hex(customer) });
    assert.equal(rebooked.status, 200, JSON.stringify(rebooked.body));
    assert.deepEqual(rebooked.body.data.services.map((service: Document) => [service['name'], service['durationMinutes']]), [['Colore', 90], ['Taglio', 30]]);
    assert.equal(rebooked.body.data.customer.name, 'Mario');
    assert.deepEqual(failure(await edit(g().sa, path, etag(rebooked), { services: [{ productId: hex(CUT), staffId: hex(carl) }] })), issues(['services.0.staffId', 'incorrect']));
    assert.deepEqual(failure(await edit(g().sa, path, etag(rebooked), { services: [{ productId: hex(NOTIME) }] })), issues(['services.0.productId', 'incorrect']));
    // A move that is refused locks nothing: no lock of an operator who is not one, none of a day that is closed.
    assert.deepEqual(failure(await edit(g().sa, path, etag(rebooked), { date: SUNDAY })), taken);
    assert.equal(await locks().countDocuments({ _id: { $regex: `${hex(carl)}|${SUNDAY}` } as never }), 0);
    // A stackable booking can go onto a taken time; making it normal again checks it.
    const blocker = await book(g().sa, { time: '12:00' });
    const second = await book(g().sa, { time: '12:00', stackable: true });
    assert.equal(second.status, 201);
    assert.deepEqual(failure(await edit(g().sa, `${base()}/appointments/${second.body.data.id}`, etag(second), { stackable: false })), taken);
    assert.equal(blocker.status, 201);
    const cleared = await edit(g().sa, path, etag(rebooked), { customerId: null });
    assert.equal(cleared.body.data.customer, null);
    assert.equal((await calendar().findOne({ _id: ObjectId.createFromHexString(created.body.data.id) }))!['customerId'], null);
    assert.deepEqual(failure(await edit(g().sa, path, etag(cleared), { customerId: hex(trashedCustomer) })), issues(['customerId', 'incorrect']));
  });

  it('keeps a booking of the legacy that is not on the grid where it is, while the other fields change', async () => {
    const id = new ObjectId();
    await calendar().insertOne({ _id: id, companyId: c1, placeId: p1, customerId: null, title: 'Legacy', description: '', start: new Date('2027-03-15T09:10:00.000Z'), end: new Date('2027-03-15T09:40:00.000Z'), backgroundColor: '#0D47A1', textColor: '#FFFFFF', stackable: false, paid: false, channel: 'web', __custom__: 'custom-appointment', services: [{ _id: CUT, name: 'Taglio', max: null, time: 1800000, start: new Date('2027-03-15T09:10:00.000Z'), end: new Date('2027-03-15T09:40:00.000Z'), staffSelected: null }], insertDate: new Date(), updateDate: new Date() });
    const path = `${base()}/appointments/${hex(id)}`;
    const one = await call(g().sa, 'GET', path.replace('/appointments/', '/events/'));
    const paid = await edit(g().sa, path, etag(one), { paid: true, title: 'Pagato', description: '', colors: { text: '#000001' }, stackable: false });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.deepEqual([paid.body.data.paid, paid.body.data.title, paid.body.data.textColor, paid.body.data.start], [true, 'Pagato', '#000001', '2027-03-15T09:10:00.000Z']);
    // Leaving the time where it is but changing the operator checks the time as it is.
    const again = await edit(g().sa, path, etag(paid), { services: [{ productId: hex(CUT), staffId: hex(bob) }], time: '10:10' });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const stored = (await calendar().findOne({ _id: id }))!;
    assert.equal(stored['channel'], 'web');
    assert.equal(stored['services'][0]['staffSelected'].equals(bob), true);
  });

  it('asks for the version, refuses an old one, and a change that nothing changes is not a write', async () => {
    const created = await book(g().sa);
    const path = `${base()}/appointments/${created.body.data.id}`;
    assert.deepEqual(failure(await call(g().sa, 'PATCH', path, { title: 'x' })), issues(['If-Match', 'required']));
    assert.deepEqual(failure(await edit(g().sa, path, 'stale', { title: 'x' })), issues(['If-Match', 'format']));
    assert.deepEqual(failure(await edit(g().sa, path, `"${'A'.repeat(43)}"`, { title: 'x' })), { status: 412, code: 'PRECONDITION_FAILED', details: undefined });
    const same = await edit(g().sa, path, etag(created), { title: created.body.data.title, time: '10:00', stackable: false });
    assert.deepEqual([same.status, etag(same)], [200, etag(created)]);
    const changed = await edit(g().sa, path, etag(created), { title: 'Nuovo' });
    assert.deepEqual([changed.status, changed.body.data.title], [200, 'Nuovo']);
    assert.deepEqual(failure(await edit(g().sa, path, etag(created), { title: 'Vecchio' })), { status: 412, code: 'PRECONDITION_FAILED', details: undefined });
    assert.equal(failure(await edit(g().sa, path, etag(changed), {})).status, 422);
    assert.deepEqual(failure(await edit(g().sa, path, etag(changed), { placeId: hex(p2) })), issues(['placeId', 'unknown']));
    assert.deepEqual(failure(await edit(g().sa, path, etag(changed), { time: '99:99' })), issues(['time', 'pattern']));
    assert.deepEqual(failure(await edit(g().sa, `${base()}/appointments/${hex(new ObjectId())}`, etag(changed), { title: 'x' })), notFound);
  });

  it('lets one of two concurrent changes win and answers the other 409 or 412', async () => {
    const created = await book(g().sa);
    const path = `${base()}/appointments/${created.body.data.id}`;
    const results = await Promise.all([edit(g().sa, path, etag(created), { title: 'A' }), edit(g().sa, path, etag(created), { title: 'B' })]);
    assert.equal(results.filter((reply) => reply.status === 200).length, 1);
    assert.equal(results.filter((reply) => [409, 412].includes(reply.status)).length, 1);
    const winner = results.find((reply) => reply.status === 200)!;
    // A move and a booking for the same time at once: exactly one of them gets it.
    const moves = await Promise.all([edit(g().sa, path, etag(winner), { time: '13:00' }), book(g().sa, { time: '13:00' })]);
    assert.equal(moves.filter((reply) => reply.status === 200 || reply.status === 201).length, 1);
    assert.equal(await calendar().countDocuments({ start: new Date('2027-03-15T12:00:00.000Z') }), 1);
  });
});

describe('calendar: generic events', () => {
  it('creates, changes, clears and deletes an event of a place', async () => {
    const mark = world.office.activity.entries.length;
    const created = await call(g().sa, 'POST', `${base()}/events`, { placeId: hex(p1), title: 'Riunione', start: '2027-03-15T09:00:00.000Z', end: '2027-03-15T10:00:00.000Z', description: 'Sala', colors: { background: '#00FF00' } }, { 'idempotency-key': randomUUID() });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const data = created.body.data;
    assert.deepEqual([data.kind, data.title, data.description, data.backgroundColor, data.textColor, data.services, data.customer], ['event', 'Riunione', 'Sala', '#00FF00', '#FFFFFF', [], null]);
    assert.equal(created.headers.get('location'), `/v1${base()}/events/${data.id}`);
    const stored = (await calendar().findOne({ _id: ObjectId.createFromHexString(data.id) }))!;
    assert.deepEqual([stored['services'], stored['__custom__'], stored['customerId'], stored['channel'], stored['stackable'], stored['paid'], stored['companyId']], [[], null, null, null, false, false, c1]);
    const path = `${base()}/events/${data.id}`;
    const changed = await edit(g().sa, path, etag(created), { title: '', description: '', end: '2027-03-15T11:00:00.000Z' });
    assert.deepEqual([changed.status, changed.body.data.title, changed.body.data.description, changed.body.data.end], [200, '', '', '2027-03-15T11:00:00.000Z']);
    const colored = await edit(g().sa, path, etag(changed), { colors: { background: '#000001', text: '#000002' } });
    assert.deepEqual([colored.body.data.backgroundColor, colored.body.data.textColor], ['#000001', '#000002']);
    const legacy = new ObjectId();
    await calendar().insertOne({ _id: legacy, companyId: c1, placeId: p1, title: 'Legacy', start: new Date('2027-03-15T09:00:00.000Z'), end: new Date('2027-03-15T10:00:00.000Z') });
    const legacyPath = `${base()}/events/${hex(legacy)}`;
    assert.equal((await edit(g().sa, legacyPath, etag(await call(g().sa, 'GET', legacyPath)), { title: 'Edited' })).status, 200);
    assert.deepEqual(failure(await edit(g().sa, path, etag(colored), { end: '2027-03-15T08:00:00.000Z' })), issues(['end', 'incorrect']));
    assert.deepEqual(failure(await edit(g().sa, path, etag(colored), { start: '2027-03-15T12:00:00.000Z' })), issues(['end', 'incorrect']));
    // The longest event is the same for a change of one date alone as for a new event.
    assert.deepEqual(failure(await edit(g().sa, path, etag(colored), { end: '2028-03-16T09:00:00.001Z' })), issues(['end', 'incorrect']));
    assert.deepEqual(failure(await edit(g().sa, path, etag(colored), { start: '2020-01-01T00:00:00.000Z' })), issues(['end', 'incorrect']));
    // An event of the legacy that is already longer keeps its dates while its title changes, and cannot be given other dates that long.
    const long = new ObjectId();
    await calendar().insertOne({ _id: long, companyId: c1, placeId: p1, title: 'Lungo', start: new Date('2025-01-01T00:00:00.000Z'), end: new Date('2027-06-01T00:00:00.000Z') });
    const longPath = `${base()}/events/${hex(long)}`;
    const renamed = await edit(g().sa, longPath, etag(await call(g().sa, 'GET', longPath)), { title: 'Sempre lungo' });
    assert.equal(renamed.status, 200);
    assert.deepEqual(failure(await edit(g().sa, longPath, etag(renamed), { end: '2027-06-02T00:00:00.000Z' })), issues(['end', 'incorrect']));
    assert.deepEqual(failure(await edit(g().sa, path, etag(created), { title: 'old' })), { status: 412, code: 'PRECONDITION_FAILED', details: undefined });
    const same = await edit(g().sa, path, etag(colored), { title: '' });
    assert.equal(etag(same), etag(colored));
    // The deletion asks for the version as a change does: none, one that is not a tag, an old one.
    assert.deepEqual(failure(await call(g().sa, 'DELETE', path)), issues(['If-Match', 'required']));
    assert.deepEqual(failure(await drop(g().sa, path, 'stale')), issues(['If-Match', 'format']));
    assert.deepEqual(failure(await drop(g().sa, path, `W/${etag(colored)}`)), issues(['If-Match', 'format']));
    assert.deepEqual(failure(await drop(g().sa, path, '*')), issues(['If-Match', 'format']));
    assert.deepEqual(failure(await drop(g().sa, path, etag(created))), stale);
    assert.deepEqual(failure(await drop(g().sa, path)), stale);
    assert.equal(await calendar().countDocuments({ _id: ObjectId.createFromHexString(data.id) }), 1);
    assert.equal(log('calendarEvent.deleted', mark).length, 0);
    assert.equal((await drop(g().sa, path, etag(colored))).status, 204);
    assert.deepEqual(failure(await drop(g().sa, path, etag(colored))), notFound);
    assert.deepEqual(failure(await call(g().sa, 'GET', path)), notFound);
    assert.deepEqual([log('calendarEvent.created', mark).length, log('calendarEvent.updated', mark).length, log('calendarEvent.deleted', mark).length], [1, 4, 1]);
  });

  it('needs the place, a title, and an end after the start, and does not move an event to another place', async () => {
    const wrong = async (body: Document) => failure(await call(g().sa, 'POST', `${base()}/events`, { placeId: hex(p1), title: 'x', start: '2027-03-15T09:00:00.000Z', end: '2027-03-15T10:00:00.000Z', ...body }, { 'idempotency-key': randomUUID() }));
    assert.deepEqual(await wrong({ end: '2027-03-15T09:00:00.000Z' }), issues(['end', 'incorrect']));
    assert.deepEqual(await wrong({ end: '2028-03-16T09:00:00.000Z' }), issues(['end', 'incorrect']));
    assert.deepEqual(await wrong({ placeId: undefined }), issues(['placeId', 'required']));
    assert.deepEqual(await wrong({ title: undefined }), issues(['title', 'required']));
    assert.deepEqual(await wrong({ services: [] }), issues(['services', 'unknown']));
    assert.deepEqual(await wrong({ start: 'tomorrow' }), issues(['start', 'format']));
    assert.deepEqual(await wrong({ colors: { text: 'x' } }), issues(['colors.text', 'minLength']));
    const created = await call(g().sa, 'POST', `${base()}/events`, { placeId: hex(p1), title: 'x', start: '2027-03-15T09:00:00.000Z', end: '2027-03-15T10:00:00.000Z' }, { 'idempotency-key': randomUUID() });
    assert.deepEqual(failure(await edit(g().sa, `${base()}/events/${created.body.data.id}`, etag(created), { placeId: hex(p2) })), issues(['placeId', 'unknown']));
  });

  it('keeps bookings and events apart in the routes that change them, and deletes a booking', async () => {
    const booking = await book(g().sa);
    const event = await call(g().sa, 'POST', `${base()}/events`, { placeId: hex(p1), title: 'x', start: '2027-03-15T09:00:00.000Z', end: '2027-03-15T10:00:00.000Z' }, { 'idempotency-key': randomUUID() });
    assert.deepEqual(failure(await edit(g().sa, `${base()}/events/${booking.body.data.id}`, etag(booking), { title: 'x' })), notFound);
    assert.deepEqual(failure(await edit(g().sa, `${base()}/appointments/${event.body.data.id}`, etag(event), { title: 'x' })), notFound);
    const mark = world.office.activity.entries.length;
    assert.deepEqual(failure(await drop(g().sa, `${base()}/events/${booking.body.data.id}`, etag(event))), stale);
    assert.equal((await drop(g().sa, `${base()}/events/${booking.body.data.id}`, etag(booking))).status, 204);
    assert.equal(JSON.stringify(log('calendarEvent.deleted', mark)).includes('Appuntamento'), false);
    assert.deepEqual((await slots()).slots.includes('10:00'), true);
  });
});

describe('calendar: the indexes', () => {
  it('are created in the background by the first write of a group', async () => {
    const names = async () => (await calendar().indexes()).map((index) => index.name);
    const deadline = Date.now() + 10_000;
    while (!(await names()).includes('placeId_1_start_1') && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.deepEqual((await names()).filter((name) => name !== '_id_').sort(), ['placeId_1_start_1', 'services.staffSelected_1_start_1']);
    const ttl = (await locks().indexes()).find((index) => index.name === 'updateDate_1_ttl')!;
    assert.deepEqual([ttl.key, ttl.expireAfterSeconds], [{ updateDate: 1 }, 7_776_000]);
  });
});

const ROME_TODAY = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

describe('calendar: what the legacy leaves incomplete', () => {
  it('names a product and an operator that have no name in the language of the caller, or none at all', async () => {
    const [NONAME, ONLYEN] = [sid(7), sid(8)];
    await products().insertMany([
      { _id: NONAME, type: 'service', name: {}, time: '00:30', trash: false },
      { _id: ONLYEN, type: 'service', name: { en: 'Only' }, time: '00:30', trash: false },
    ]);
    const users = common().collection('users');
    const originals = await users.find({ _id: { $in: [bob, dora] } }).toArray();
    try {
      await users.updateOne({ _id: bob }, { $set: { name: '', surname: ' ', userName: 'bobby' } });
      await users.updateOne({ _id: dora }, { $set: { userName: 424242 }, $unset: { name: '', surname: '' } });
      const data = (await call(g().sa, 'GET', `${base()}/options?placeId=${hex(p1)}`)).body.data;
      const named = (id: ObjectId) => data.services.find((service: Document) => service['productId'] === hex(id));
      assert.equal(named(NONAME).name, '');
      assert.equal(named(ONLYEN).name, 'Only');
      assert.deepEqual(named(CUT).staff.map((staff: Document) => staff['name']).sort(), ['Anna Bianchi', 'bobby']);
      assert.ok(named(DYE).staff.some((staff: Document) => staff['name'] === ''));
    } finally {
      for (const original of originals) {
        await users.replaceOne({ _id: original['_id'] }, original);
      }
    }
  });

  it('reads a place that has no settings of appointments as one with no step', async () => {
    await common().collection('places').updateOne({ _id: p1 }, { $unset: { appointment: '' } });
    const data = (await call(g().sa, 'GET', `${base()}/options?placeId=${hex(p1)}`)).body.data;
    assert.deepEqual(data.appointment, { stepMinutes: null, type: 'single', maxContemporary: null, maxDaily: null, staffChoice: false, staffChoiceRequired: false });
  });

  it('books a whole block at a time in a place of the multiple type', async () => {
    await seedPlaces({ ...APPOINTMENT, type: 'multiple' });
    assert.equal((await book(g().sa, { services: [{ productId: hex(CUT) }, { productId: hex(CUT) }] })).status, 201);
    const data = await slots();
    assert.deepEqual([data.slots.includes('09:30'), data.slots.includes('10:00'), data.slots.includes('10:30'), data.slots.includes('11:00')], [true, false, false, true]);
  });

  it('offers nothing of today that is already over', async () => {
    const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
    const nowMinutes = Number(now.slice(0, 2)) * 60 + Number(now.slice(3));
    const data = await slots({ date: ROME_TODAY() });
    for (const time of data.slots) {
      assert.ok(Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) >= nowMinutes - 1, time);
    }
  });

  it('changes an event of the legacy that has no services and a version in the future, and one that has services of its own', async () => {
    const id = new ObjectId();
    const base0 = { companyId: c1, placeId: p1, title: 'Old', description: '', start: new Date('2027-03-15T09:00:00.000Z'), end: new Date('2027-03-15T10:00:00.000Z'), backgroundColor: '#0D47A1', textColor: '#FFFFFF' };
    await calendar().insertOne({ _id: id, ...base0, updateDate: new Date('2099-01-01T00:00:00.000Z') });
    const path = `${base()}/events/${hex(id)}`;
    const one = await call(g().sa, 'GET', path);
    const changed = await edit(g().sa, path, etag(one), { title: 'New' });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal((await calendar().findOne({ _id: id }))!['updateDate'].toISOString(), '2099-01-01T00:00:00.001Z');
    const bare = new ObjectId();
    await calendar().insertOne({ _id: bare, ...base0, title: 'No version' });
    const barePath = `${base()}/events/${hex(bare)}`;
    assert.equal((await edit(g().sa, barePath, etag(await call(g().sa, 'GET', barePath)), { title: 'Fresh' })).status, 200);
  });

  it('refuses to place again a booking of the legacy that has no services, and changes its other fields', async () => {
    const id = new ObjectId();
    await calendar().insertOne({ _id: id, companyId: c1, placeId: p1, customerId: null, title: 'Old', description: '', start: new Date('2027-03-15T09:00:00.000Z'), end: new Date('2027-03-15T09:30:00.000Z'), __custom__: 'custom-appointment', updateDate: new Date('2027-01-01T00:00:00.000Z') });
    const path = `${base()}/appointments/${hex(id)}`;
    const one = await call(g().sa, 'GET', `${base()}/events/${hex(id)}`);
    const renamed = await edit(g().sa, path, etag(one), { title: 'New' });
    assert.equal(renamed.status, 200);
    assert.deepEqual(failure(await edit(g().sa, path, etag(renamed), { time: '11:00' })), issues(['services', 'required']));
    const given = await edit(g().sa, path, etag(renamed), { time: '11:00', services: [{ productId: hex(CUT) }] });
    assert.equal(given.status, 200, JSON.stringify(given.body));
    assert.equal(given.body.data.start, '2027-03-15T10:00:00.000Z');
  });

  it('moves a booking of the legacy whose services are incomplete and whose operator is gone', async () => {
    const id = new ObjectId();
    const gone = new ObjectId();
    const start = new Date('2027-03-15T09:00:00.000Z');
    await calendar().insertOne({ _id: id, companyId: c1, placeId: p1, customerId: null, title: 'Old', description: '', start, end: new Date(start.getTime() + 1_800_000), __custom__: 'custom-appointment', updateDate: new Date('2027-01-01T00:00:00.000Z'), services: [null, { _id: 'x' }, { _id: CUT }, { _id: CUT, name: 5, max: '3', staffSelected: gone, start, end: new Date(start.getTime() + 1_800_000) }] });
    const path = `${base()}/appointments/${hex(id)}`;
    const one = await call(g().sa, 'GET', `${base()}/events/${hex(id)}`);
    const moved = await edit(g().sa, path, etag(one), { time: '12:00' });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    assert.deepEqual(moved.body.data.services.map((service: Document) => [service['name'], service['staff']]), [['', { id: hex(gone), name: '' }]]);
  });
});

describe('calendar: a write lost to another between the read and the write', () => {
  it('answers 409 to a change, a move, a change of an event and a deletion that find the document changed, and writes without an address when there is none', async () => {
    const principal = principalOf('SA', { groupId: g().groupId });
    const access = (await accessFor(principal, g().groupId))!;
    const activity = memoryActivityLog();
    const lost = (repository: ReturnType<typeof createCalendarRepository>) => ({ ...repository, update: async () => false, remove: async () => false });
    const deps = { databases: ctx.databases, users: { findById: async () => null }, indexes: { ensure: async () => undefined }, activityLog: activity, versionKey: Buffer.alloc(32, 7), now: () => Date.parse('2027-03-10T07:00:00.000Z') };
    const real = createCalendarService({ ...deps, repository: createCalendarRepository(ctx.databases), bind: createCalendarRepository });
    const racing = createCalendarService({ ...deps, repository: lost(createCalendarRepository(ctx.databases)), bind: (databases) => lost(createCalendarRepository(databases)) });
    const client = { requestId: 'r', ip: null, userAgent: null };
    const created = await real.createAppointment(principal, access, { placeId: p1, date: MONDAY, time: '10:00', services: [{ productId: CUT }] } as never, client);
    assert.equal(activity.entries.at(-1)!.action, 'calendarEvent.created');
    assert.equal('ip' in activity.entries.at(-1)!, false);
    const id = ObjectId.createFromHexString(created.entity.id);
    const conflict = { code: 'CONFLICT' };
    await assert.rejects(racing.updateAppointment(principal, access, id, created.version, { title: 'x' } as never, client), conflict);
    await assert.rejects(racing.updateAppointment(principal, access, id, created.version, { time: '12:00' } as never, client), conflict);
    const event = await real.createEvent(principal, access, { placeId: p1, title: 'e', start: new Date('2027-03-15T09:00:00.000Z'), end: new Date('2027-03-15T10:00:00.000Z') } as never, client);
    const eventId = ObjectId.createFromHexString(event.entity.id);
    await assert.rejects(racing.updateEvent(principal, access, eventId, event.version, { title: 'x' } as never, client), conflict);
    await assert.rejects(racing.remove(principal, access, eventId, event.version, client), conflict);
    await assert.rejects(real.remove(principal, access, eventId, created.version, client), { code: 'PRECONDITION_FAILED' });
    assert.equal(await calendar().countDocuments({}), 2);
  });
});

describe('calendar: markup, the months ahead and the reads by overlap', () => {
  const event = (body: Document) => call(g().sa, 'POST', `${base()}/events`, { placeId: hex(p1), title: 'x', start: '2027-03-15T09:00:00.000Z', end: '2027-03-15T10:00:00.000Z', ...body }, { 'idempotency-key': randomUUID() });
  /** The last day of the place that can be written, and days around it. */
  const lastDay = (days = 0): string => dayKey(addDays(addMonths(parseDay(ROME_TODAY())!, MAX_MONTHS_AHEAD), days));

  it('refuses < and > in the title and the description of every write, and leaves the other characters alone', async () => {
    const pattern = (...fields: string[]) => issues(...fields.map((field): [string, string] => [field, 'pattern']));
    for (const text of ['<', '>', '<script>alert(1)</script>', 'a<b', 'x >']) {
      assert.deepEqual(failure(await book(g().sa, { title: text })), pattern('title'), text);
      assert.deepEqual(failure(await book(g().sa, { description: text })), pattern('description'), text);
      assert.deepEqual(failure(await event({ title: text })), pattern('title'), text);
      assert.deepEqual(failure(await event({ description: text })), pattern('description'), text);
    }
    assert.equal(await calendar().countDocuments({}), 0);
    assert.equal(await locks().countDocuments({}), 0);
    const booking = await book(g().sa, { title: 'Tom & Jerry "5" \'6\' &lt;', description: 'riga 1\nriga 2 &amp;' });
    assert.deepEqual([booking.status, booking.body.data.title, booking.body.data.description], [201, 'Tom & Jerry "5" \'6\' &lt;', 'riga 1\nriga 2 &amp;']);
    const made = await event({});
    const bookingPath = `${base()}/appointments/${booking.body.data.id}`;
    const eventPath = `${base()}/events/${made.body.data.id}`;
    assert.deepEqual(failure(await edit(g().sa, bookingPath, etag(booking), { title: '<i>' })), pattern('title'));
    assert.deepEqual(failure(await edit(g().sa, bookingPath, etag(booking), { description: 'a\n<img src=x>' })), pattern('description'));
    assert.deepEqual(failure(await edit(g().sa, eventPath, etag(made), { title: '>' , description: '<' })), pattern('title', 'description'));
    assert.deepEqual((await calendar().find({}, { projection: { _id: 0, title: 1 }, sort: { title: 1 } }).toArray()).map((document) => document['title']), ['Tom & Jerry "5" \'6\' &lt;', 'x']);
  });

  it('copies the names of the product, the operator and the customer into the document without < and >, instead of refusing the booking', async () => {
    await products().updateOne({ _id: CUT }, { $set: { name: { it: '<img src=x onerror=alert(1)>Taglio' } } });
    await common().collection('users').updateOne({ _id: ann }, { $set: { name: '<b>Anna</b>', surname: 'Bianchi>' } });
    const contacts = ctx.databases.group(g().groupId, 'cluster0').collection('contacts');
    await contacts.updateOne({ _id: customer }, { $set: { name: '<Mario>', surname: '<script>Rossi' } });
    try {
      const reply = await book(g().sa, { customerId: hex(customer), services: [{ productId: hex(CUT), staffId: hex(ann) }] });
      assert.equal(reply.status, 201, JSON.stringify(reply.body));
      const id = ObjectId.createFromHexString(reply.body.data.id);
      const stored = (await calendar().findOne({ _id: id }))!;
      assert.deepEqual([stored['title'], stored['services'][0]['name'], stored['services'][0]['staffAggregation']], ['Appuntamento scriptRossi Mario', 'img src=x onerror=alert(1)Taglio', [{ _id: hex(ann), name: 'bAnna/b Bianchi' }]]);
      assert.deepEqual([reply.body.data.title, reply.body.data.services[0].name], ['Appuntamento scriptRossi Mario', 'img src=x onerror=alert(1)Taglio']);
      // A move writes the services again: the same copies, the same rule (also for a name a document of the legacy already holds).
      await calendar().updateOne({ _id: id }, { $set: { 'services.0.name': '<u>Vecchio</u>', 'services.0.staffAggregation.0.name': '<u>Anna</u>' } });
      const path = `${base()}/appointments/${hex(id)}`;
      const moved = await edit(g().sa, path, etag(await call(g().sa, 'GET', `${base()}/events/${hex(id)}`)), { time: '11:00' });
      assert.equal(moved.status, 200, JSON.stringify(moved.body));
      const again = (await calendar().findOne({ _id: id }))!;
      assert.deepEqual([again['services'][0]['name'], again['services'][0]['staffAggregation'][0]['name']], ['uVecchio/u', 'bAnna/b Bianchi']);
      // A customer who is nothing but markup leaves the plain title.
      await contacts.updateOne({ _id: customer }, { $set: { name: '<>', surname: '>' } });
      const bare = await book(g().sa, { customerId: hex(customer), time: '15:00' });
      assert.deepEqual([bare.status, bare.body.data.title], [201, 'Appuntamento']);
    } finally {
      await common().collection('users').updateOne({ _id: ann }, { $set: { name: 'Anna', surname: 'Bianchi' } });
    }
  });

  it('reads a document of the legacy that holds markup as it is, and changes its other fields without touching it', async () => {
    const [booking, plain] = [new ObjectId(), new ObjectId()];
    const dates = { start: new Date('2027-03-15T09:00:00.000Z'), end: new Date('2027-03-15T09:30:00.000Z') };
    await calendar().insertMany([
      { _id: booking, companyId: c1, placeId: p1, customerId: null, title: '<b>Legacy</b>', description: '<i>nota</i>', ...dates, __custom__: 'custom-appointment', services: [{ _id: CUT, name: '<u>Taglio</u>', ...dates, staffSelected: null }] },
      { _id: plain, companyId: c1, placeId: p1, title: '<b>Evento</b>', description: 'a > b', start: new Date('2027-03-16T09:00:00.000Z'), end: new Date('2027-03-16T10:00:00.000Z') },
    ]);
    const read = await call(g().sa, 'GET', `${base()}/events/${hex(booking)}`);
    assert.deepEqual([read.body.data.title, read.body.data.description, read.body.data.services[0].name], ['<b>Legacy</b>', '<i>nota</i>', '<u>Taglio</u>']);
    const paid = await edit(g().sa, `${base()}/appointments/${hex(booking)}`, etag(read), { paid: true, colors: { text: '#010101' } });
    assert.deepEqual([paid.status, paid.body.data.paid, paid.body.data.title], [200, true, '<b>Legacy</b>']);
    const described = await edit(g().sa, `${base()}/appointments/${hex(booking)}`, etag(paid), { description: 'pulita' });
    assert.deepEqual([described.status, described.body.data.title, described.body.data.description], [200, '<b>Legacy</b>', 'pulita']);
    const eventPath = `${base()}/events/${hex(plain)}`;
    const longer = await edit(g().sa, eventPath, etag(await call(g().sa, 'GET', eventPath)), { end: '2027-03-16T11:00:00.000Z' });
    assert.deepEqual([longer.status, longer.body.data.title, longer.body.data.description], [200, '<b>Evento</b>', 'a > b']);
    const stored = (await calendar().findOne({ _id: plain }))!;
    assert.deepEqual([stored['title'], stored['description']], ['<b>Evento</b>', 'a > b']);
    assert.equal((await drop(g().sa, eventPath, etag(longer))).status, 204);
  });

  it('books and computes the free slots up to 24 months from today, the day of the place, and no further', async () => {
    assert.equal(MAX_MONTHS_AHEAD, 24);
    const ask = (date: string) => call(g().sa, 'POST', `${base()}/availability`, { placeId: hex(p1), date, services: [{ productId: hex(CUT) }] });
    const beyond = issues(['date', 'incorrect']);
    assert.equal((await ask(lastDay())).status, 200);
    assert.deepEqual(failure(await ask(lastDay(1))), beyond);
    assert.deepEqual(failure(await ask('9999-12-31')), beyond);
    // The place is looked up first: a place out of the perimeter is a 404 whatever the date.
    assert.deepEqual(failure(await call(g().pa, 'POST', `${base()}/availability`, { placeId: hex(p2), date: lastDay(1), services: [{ productId: hex(CUT) }] })), notFound);
    assert.notEqual((await book(g().sa, { date: lastDay() })).status, 422);
    await calendar().deleteMany({});
    await locks().deleteMany({});
    assert.deepEqual(failure(await book(g().sa, { date: lastDay(1) })), beyond);
    assert.equal(await locks().countDocuments({}), 0);
    const created = await book(g().sa);
    const path = `${base()}/appointments/${created.body.data.id}`;
    assert.deepEqual(failure(await edit(g().sa, path, etag(created), { date: lastDay(1) })), beyond);
    assert.deepEqual(failure(await edit(g().sa, path, etag(created), { date: lastDay(400), time: '09:00' })), beyond);
    // A booking that is already further ahead (the legacy has no limit) keeps its day while the rest changes, and is not moved to another day out there.
    const far = new ObjectId();
    const day = lastDay(30);
    const start = new Date(`${day}T09:00:00.000Z`);
    const end = new Date(`${day}T09:30:00.000Z`);
    await calendar().insertOne({ _id: far, companyId: c1, placeId: p1, customerId: null, title: 'Lontano', description: '', start, end, __custom__: 'custom-appointment', stackable: true, services: [{ _id: CUT, name: 'Taglio', start, end, staffSelected: null }] });
    const farPath = `${base()}/appointments/${hex(far)}`;
    const read = await call(g().sa, 'GET', `${base()}/events/${hex(far)}`);
    const renamed = await edit(g().sa, farPath, etag(read), { title: 'Sempre lontano', paid: true, date: day });
    assert.deepEqual([renamed.status, renamed.body.data.title, renamed.body.data.start], [200, 'Sempre lontano', start.toISOString()]);
    // Its services change where it is (the day is not asked again; the time it has is judged as it is).
    const redone = await edit(g().sa, farPath, etag(renamed), { services: [{ productId: hex(DYE) }] });
    assert.notDeepEqual(failure(redone), beyond);
    const version = redone.status === 200 ? etag(redone) : etag(renamed);
    assert.deepEqual(failure(await edit(g().sa, farPath, version, { date: lastDay(31) })), beyond);
    assert.equal((await drop(g().sa, `${base()}/events/${hex(far)}`, version)).status, 204);
  });

  it('creates and moves a generic event up to the end of the last day, and leaves one that is already further where it is', async () => {
    const beyond = issues(['start', 'incorrect']);
    const inside = await event({ start: `${lastDay()}T10:00:00.000Z`, end: `${lastDay()}T11:00:00.000Z` });
    assert.equal(inside.status, 201, JSON.stringify(inside.body));
    // 23:30 UTC of the last day is already the next day in Rome, in winter and in summer.
    assert.deepEqual(failure(await event({ start: `${lastDay()}T23:30:00.000Z`, end: `${lastDay(1)}T08:00:00.000Z` })), beyond);
    assert.deepEqual(failure(await event({ start: '2999-01-01T00:00:00.000Z', end: '2999-01-02T00:00:00.000Z' })), beyond);
    assert.deepEqual(failure(await call(g().pa, 'POST', `${base()}/events`, { placeId: hex(p2), title: 'x', start: '2999-01-01T00:00:00.000Z', end: '2999-01-02T00:00:00.000Z' }, { 'idempotency-key': randomUUID() })), notFound);
    // The past has no limit.
    assert.equal((await event({ start: '2001-01-01T00:00:00.000Z', end: '2001-01-02T00:00:00.000Z' })).status, 201);
    const path = `${base()}/events/${inside.body.data.id}`;
    assert.deepEqual(failure(await edit(g().sa, path, etag(inside), { start: `${lastDay(2)}T10:00:00.000Z`, end: `${lastDay(2)}T11:00:00.000Z` })), beyond);
    // The end may go past the last day: the limit is on the start.
    assert.equal((await edit(g().sa, path, etag(inside), { end: `${lastDay(3)}T11:00:00.000Z` })).status, 200);
    const far = new ObjectId();
    const start = `${lastDay(40)}T09:00:00.000Z`;
    await calendar().insertOne({ _id: far, companyId: c1, placeId: p1, title: 'Lontano', start: new Date(start), end: new Date(`${lastDay(40)}T10:00:00.000Z`) });
    const farPath = `${base()}/events/${hex(far)}`;
    const renamed = await edit(g().sa, farPath, etag(await call(g().sa, 'GET', farPath)), { title: 'Sempre lontano', start, end: `${lastDay(41)}T10:00:00.000Z` });
    assert.deepEqual([renamed.status, renamed.body.data.title, renamed.body.data.start, renamed.body.data.end], [200, 'Sempre lontano', start, `${lastDay(41)}T10:00:00.000Z`]);
    assert.deepEqual(failure(await edit(g().sa, farPath, etag(renamed), { start: `${lastDay(40)}T09:30:00.000Z` })), beyond);
    assert.equal((await edit(g().sa, farPath, etag(renamed), { start: '2027-03-15T09:00:00.000Z', end: '2027-03-15T10:00:00.000Z' })).status, 200);
  });

  it('reads by overlap only the documents that start within the longest length before the range, in the list and in the busy hours', async () => {
    assert.equal(MAX_STORED_SPAN_MS, 366 * 86_400_000);
    const from = Date.parse('2027-03-15T00:00:00.000Z');
    const end = new Date('2027-03-15T12:00:00.000Z');
    const event = (title: string, start: number | string, extra: Document = {}) => ({ _id: new ObjectId(), companyId: c1, placeId: p1, title, start: typeof start === 'string' ? start : new Date(start), end, ...extra });
    await calendar().insertMany([
      event('al limite', from - MAX_STORED_SPAN_MS),
      event('oltre il limite', from - MAX_STORED_SPAN_MS - 1),
      event('lunghissimo del legacy', Date.parse('2020-01-01T00:00:00.000Z')),
      event('date di testo', '2027-03-15T09:00:00.000Z', { end: '2027-03-15T10:00:00.000Z' }),
      event('breve', from + 3_600_000),
    ]);
    const list = await call(g().sa, 'GET', `${base()}/events?placeId=${hex(p1)}&from=2027-03-15&to=2027-03-16`);
    assert.deepEqual([list.status, list.body.data.events.map((entry: Document) => entry['title'])], [200, ['al limite', 'breve']]);
    // The ones the range leaves out are still there by their id, and no read fails for them.
    for (const title of ['oltre il limite', 'lunghissimo del legacy', 'date di testo']) {
      const stored = (await calendar().findOne({ title }))!;
      assert.equal((await call(g().sa, 'GET', `${base()}/events/${hex(stored['_id'])}`)).status, 200, title);
    }
    // The busy hours of the place and of an operator in another place follow the same window.
    await calendar().deleteMany({});
    const principal = principalOf('SA', { groupId: g().groupId });
    const access = (await accessFor(principal, g().groupId))!;
    const booking = (placeId: ObjectId, start: number) => ({ _id: new ObjectId(), placeId, start: new Date(start), end, services: [{ _id: CUT, staffSelected: ann, start: new Date(start), end }] });
    const [near, far, nearElsewhere, farElsewhere] = [booking(p1, from - MAX_STORED_SPAN_MS), booking(p1, from - MAX_STORED_SPAN_MS - 1), booking(p2, from - MAX_STORED_SPAN_MS), booking(p2, from - MAX_STORED_SPAN_MS - 1)];
    await calendar().insertMany([near, far, nearElsewhere, farElsewhere]);
    const repository = createCalendarRepository(ctx.databases);
    const range = [new Date(from), new Date(from + 86_400_000)] as const;
    assert.deepEqual((await repository.bookings(principal, access, p1, ...range)).map((document) => document['_id']), [near._id]);
    assert.deepEqual((await repository.staffBookings(principal, access, p1, [ann], ...range)).map((document) => document['_id']), [nearElsewhere._id]);
    assert.equal((await slots({ services: [{ productId: hex(CUT), staffId: hex(ann) }] })).slots.includes('09:00'), false);
    // The deletion is conditional too: a document that is no longer as it was read stays.
    assert.equal(await repository.remove(principal, access, near._id, new Date(0)), false);
    assert.equal(await repository.remove(principal, access, near._id, undefined), true);
  });
});
