import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Db, Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { readPlaceRoomTables } from '../../src/shared/security/scope/group-mirror.ts';
import { tableReservationFilter, tableReservationsFilter, tableReservationsPerimeter } from '../../src/modules/table-reservations/table-reservations.filters.ts';
import {
  TABLE_RESERVATIONS_INDEX,
  TABLE_RESERVATIONS_INDEX_RETRY_MS,
  createTableReservationsIndexGuard,
  createTableReservationsIndexes,
} from '../../src/modules/table-reservations/table-reservations.indexes.ts';
import { placeTablesIndex, reservationPlaceIdsOf, tableReservationDetail, tableReservationRow } from '../../src/modules/table-reservations/table-reservations.mapper.ts';
import { TABLE_RESERVATION_MAX_PREFERENCES, TABLE_RESERVATION_MAX_TABLES } from '../../src/modules/table-reservations/table-reservations.projection.ts';
import { TABLE_RESERVATIONS_MAX_COMPANY_PLACES, createTableReservationsRepository } from '../../src/modules/table-reservations/table-reservations.repository.ts';
import type { TableReservationsRepository } from '../../src/modules/table-reservations/table-reservations.repository.ts';
import { tableReservationsQuery, tableReservationsSummaryQuery } from '../../src/modules/table-reservations/table-reservations.schemas.ts';
import { createTableReservationsService } from '../../src/modules/table-reservations/table-reservations.service.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const SRC = join(import.meta.dirname, '../../src');
const MODULE = join(SRC, 'modules/table-reservations');
const [c1, c2, p1, p2] = [fixtureId('company', 1), fixtureId('company', 2), fixtureId('place', 1), fixtureId('place', 2)];
const id = new ObjectId();
const hex = (value: ObjectId): string => value.toHexString();
/** No server of a point of sale was ever seen. */
const noPresence = { ackedSeqs: new Map<string, number | null>() };
const noEvents = { presences: async () => [] };
const variants = (...ids: ObjectId[]): Array<ObjectId | string> => ids.flatMap((value) => [value, hex(value)]);

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => (entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : Promise.resolve(entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []))))).flat();
}

describe('the query of the table reservations', () => {
  const parse = (value: Record<string, unknown>) => validate(tableReservationsQuery, value, '(query)');
  const issuesOf = (run: () => unknown) => {
    try {
      run();
    } catch (error) {
      return (error as { details: Array<{ field: string; issue: string }> }).details.map((detail) => [detail.field, detail.issue]);
    }
    return [];
  };

  it('accepts the filters, the orders and a period whose ends may be the same instant', () => {
    const query = parse({ limit: '10', sort: '-seats', placeId: hex(p1), companyId: hex(c1), status: 'waitingList', from: '2026-12-01T10:00:00.000Z', to: '2026-12-01T10:00:00.000Z' });
    assert.deepEqual([query.limit, query.sort, query.status, query.from?.toISOString(), query.to?.toISOString()], [10, '-seats', 'waitingList', '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z']);
    assert.deepEqual(parse({}), {});
    assert.equal(parse({ from: '2026-12-02' }).from?.toISOString(), '2026-12-02T00:00:00.000Z');
    assert.deepEqual(validate(tableReservationsSummaryQuery, { to: '2026-12-02' }, '(query)').to?.toISOString(), '2026-12-02T00:00:00.000Z');
  });

  it('refuses a period that runs backwards, unknown parameters, operators and values out of the lists, with the field of the problem', () => {
    assert.deepEqual(issuesOf(() => parse({ from: '2026-12-02', to: '2026-12-01' })), [['to', 'incorrect']]);
    assert.deepEqual(issuesOf(() => validate(tableReservationsSummaryQuery, { from: '2026-12-02', to: '2026-12-01' }, '(query)')), [['to', 'incorrect']]);
    assert.deepEqual(issuesOf(() => parse({ status: 'refused' })), [['status', 'enum']]);
    assert.deepEqual(issuesOf(() => parse({ sort: 'place' })), [['sort', 'enum']]);
    assert.deepEqual(issuesOf(() => parse({ q: 'x' })), [['q', 'unknown']]);
    assert.deepEqual(issuesOf(() => validate(tableReservationsSummaryQuery, { limit: '5' }, '(query)')), [['limit', 'unknown']]);
    assert.deepEqual(issuesOf(() => parse({ from: 'yesterday' })), [['from', 'format']]);
    assert.deepEqual(issuesOf(() => parse({ placeId: { $ne: 'x' } })), [['placeId', 'type']]);
  });
});

describe('the filters of the table reservations', () => {
  const objectId = { _id: { $type: 'objectId' } };

  it('never leave the perimeter of the principal and only add conditions to it', () => {
    const group = principalOf('SA').scope;
    assert.deepEqual(tableReservationsFilter(group, {}, []), { $and: [{}, objectId] });
    assert.deepEqual(tableReservationsPerimeter(principalOf('PSA').scope), {});
    assert.deepEqual(tableReservationsPerimeter(principalOf('D').scope), {});
    // A company administrator and a place administrator read the places of their scope, each as an id and as text.
    const companies = principalOf('CA', { companyIds: [c1], placeIds: [p1, p2] }).scope;
    assert.deepEqual(tableReservationsPerimeter(companies), { placeId: { $in: variants(p1, p2) } });
    const places = principalOf('PA', { placeIds: [p1] }).scope;
    assert.deepEqual(tableReservationsFilter(places, { placeId: p2 }, []).$and, [{ placeId: { $in: variants(p1) } }, objectId, { placeId: { $in: [p2, hex(p2)] } }]);
    // A scope that reads nothing matches nothing, whatever the filters.
    assert.deepEqual(tableReservationsFilter(principalOf('E').scope, { placeId: p1 }, []).$and![0], { _id: { $in: [] } });
    assert.deepEqual(tableReservationsPerimeter({ kind: 'store', groupId: id, companyId: c1, placeId: p1 }), { _id: { $in: [] } });
  });

  it('turn each filter into one condition: the places of the company, the place, the state (rejected reads refused too) and the period with both ends included', () => {
    const group = principalOf('SA').scope;
    const from = new Date('2026-12-01T00:00:00.000Z');
    const to = new Date('2026-12-02T00:00:00.000Z');
    assert.deepEqual(tableReservationsFilter(group, { companyId: c1, placeId: p1, status: 'confirmed', from, to }, [p1, p2]), {
      $and: [{}, objectId, { placeId: { $in: variants(p1, p2) } }, { placeId: { $in: [p1, hex(p1)] } }, { status: 'confirmed' }, { dateFrom: { $gte: from, $lte: to } }],
    });
    // A company with no place matches nothing.
    assert.deepEqual(tableReservationsFilter(group, { companyId: c2 }, []).$and![2], { placeId: { $in: [] } });
    assert.deepEqual(tableReservationsFilter(group, { status: 'rejected' }, []).$and![2], { status: { $in: ['rejected', 'refused'] } });
    assert.deepEqual(tableReservationsFilter(group, { from }, []).$and![2], { dateFrom: { $gte: from } });
    assert.deepEqual(tableReservationsFilter(group, { to }, []).$and![2], { dateFrom: { $lte: to } });
    // The places of a company are only used when the company is asked for.
    assert.deepEqual(tableReservationsFilter(group, {}, [p1]), { $and: [{}, objectId] });
  });

  it('select one reservation by its id inside the perimeter', () => {
    const places = principalOf('PA', { placeIds: [p1] }).scope;
    assert.deepEqual(tableReservationFilter(places, id), { $and: [{ placeId: { $in: variants(p1) } }, objectId, { _id: id }] });
  });
});

describe('the read of the tables of the places', () => {
  it('refuses an empty list and anything that is not an id, and names the fields it reads', async () => {
    const principal = principalOf('SA');
    const access = (await accessFor(principal, principal.groupId!))!;
    const found: Document[] = [];
    const databases = {
      common: () => ({
        collection: () => ({
          find: (filter: Document, options: Document) => {
            found.push({ filter, options });
            return { toArray: () => Promise.resolve([{ _id: p1 }]) };
          },
        }),
      }),
    } as unknown as Databases;
    await assert.rejects(readPlaceRoomTables(principal, access, databases, []), /needs their ids/);
    await assert.rejects(readPlaceRoomTables(principal, access, databases, [hex(p1) as never]), /needs their ids/);
    assert.deepEqual(await readPlaceRoomTables(principal, access, databases, [p1, p2]), [{ _id: p1 }]);
    assert.deepEqual(found[0]!['options'], { projection: { _id: 1, name: 1, 'rooms.id': 1, 'rooms.name': 1, 'rooms.tables.id': 1, 'rooms.tables.name': 1 }, limit: 2, maxTimeMS: 5000 });
    // An access that was not issued by the group check reads nothing.
    await assert.rejects(readPlaceRoomTables(principal, { ...access }, databases, [p1]), /verified group access/);
  });
});

describe('the repository of the table reservations', () => {
  it('reads nothing for an empty list of places, never writes, and reads the places of a company through the copies with a fixed projection and limit', async () => {
    const principal = principalOf('SA');
    const access = (await accessFor(principal, principal.groupId!))!;
    const calls: Document[] = [];
    const databases = {
      common: () => ({
        collection: (name: string) => ({
          find: (filter: Document, options: Document) => {
            calls.push({ name, filter, options });
            const cursor = { sort: (order: Document) => (calls.push({ name: 'sort', order }), cursor), toArray: () => Promise.resolve([{ _id: p1 }, { _id: p2 }]) };
            return cursor;
          },
        }),
      }),
    } as unknown as Databases;
    const repository = createTableReservationsRepository(databases);
    assert.deepEqual(await repository.places(principal, access, []), []);
    assert.deepEqual(await repository.companyPlaceIds(principal, access, c1), [p1, p2]);
    assert.deepEqual(calls.map((call) => call['name']), ['places', 'sort']);
    assert.deepEqual(calls[1]!['order'], { _id: 1 });
    assert.deepEqual(JSON.stringify(calls[0]!['filter']).includes(hex(c1)), true);
    assert.deepEqual(calls[0]!['options'], { projection: { _id: 1 }, limit: TABLE_RESERVATIONS_MAX_COMPANY_PLACES, maxTimeMS: 5000 });
  });

  it('answers zero for the totals of a query that finds no group, and the counts it is given otherwise', async () => {
    const principal = principalOf('SA');
    const access = (await accessFor(principal, principal.groupId!))!;
    let rows: Document[] = [];
    const options: Document[] = [];
    const databases = { group: () => ({ collection: () => ({ aggregate: (_pipeline: Document[], option: Document) => (options.push(option), { toArray: () => Promise.resolve(rows) }) }) }) } as unknown as Databases;
    const repository = createTableReservationsRepository(databases);
    assert.deepEqual(await repository.totals(principal, access, {}), { count: 0, seats: 0 });
    assert.equal(await repository.findOne(principal, access, {}), null);
    rows = [{ _id: null, count: 3, seats: 11 }];
    assert.deepEqual(await repository.totals(principal, access, {}), { count: 3, seats: 11 });
    rows = [{ _id: id }];
    assert.deepEqual(await repository.findOne(principal, access, {}), { _id: id });
    assert.ok(options.every((option) => option['maxTimeMS'] === 5000));
  });

  it('answers 503 when a read exceeds its time limit', async () => {
    const principal = principalOf('SA');
    const access = (await accessFor(principal, principal.groupId!))!;
    const expired = () => Promise.reject(new MongoServerError({ message: 'operation exceeded time limit', code: 50 }));
    const databases = { group: () => ({ collection: () => ({ aggregate: () => ({ toArray: expired }) }) }), common: () => ({ collection: () => ({ find: () => ({ sort: () => ({ toArray: expired }), toArray: expired }) }) }) } as unknown as Databases;
    const repository = createTableReservationsRepository(databases);
    const params = { limit: 1, sort: '-date', q: null, cursor: null };
    for (const read of [() => repository.find(principal, access, {}, params), () => repository.totals(principal, access, {}), () => repository.findOne(principal, access, {}), () => repository.places(principal, access, [p1]), () => repository.companyPlaceIds(principal, access, c1)]) {
      await assert.rejects(read(), { code: 'SERVICE_UNAVAILABLE' });
    }
  });

  it('never writes the collection, and names it only in its repositories (backoffice, store and public API), their indexes and the one that refuses to delete a contact in use', async () => {
    const writes = /\.(?:insertOne|insertMany|updateOne|updateMany|replaceOne|deleteOne|deleteMany|findOneAndUpdate|findOneAndReplace|findOneAndDelete|bulkWrite|drop)\(/g;
    const found: string[] = [];
    for (const file of await sourceFiles(MODULE)) {
      const text = await readFile(file, 'utf8');
      for (const match of text.matchAll(writes)) {
        found.push(`${relative(SRC, file)}: ${match[0]}`);
      }
    }
    assert.deepEqual(found, []);
    const namers: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      if (/\.collection(?:<[^>]*>)?\(\s*['"`]table_reservation['"`]/.test(await readFile(file, 'utf8'))) {
        namers.push(relative(SRC, file));
      }
    }
    assert.deepEqual([...namers].sort(), ['modules/contacts/contacts.repository.ts', 'modules/public-reservations/public-reservations.indexes.ts', 'modules/public-reservations/public-reservations.repository.ts', 'modules/store-table-reservations/store-table-reservations.repository.ts', 'modules/table-reservations/table-reservations.indexes.ts', 'modules/table-reservations/table-reservations.repository.ts']);
  });
});

describe('the mapper of the table reservations', () => {
  const places = placeTablesIndex([
    { _id: p1, name: 'Locale', rooms: [{ id: 'r1', name: 'Sala', tables: [{ id: 't1', name: 'Tavolo 1' }, { id: 't2' }, { name: 'senza id' }, 'junk', { id: 7, name: 'x' }] }, { id: 'r2', name: 9, tables: 'none' }, 'junk', { id: 'r3', name: 'Terrazza', tables: [{ id: 't3', name: 'Tavolo 3' }] }] },
    { _id: p2, name: 5, rooms: 'none' },
    { name: 'senza id' },
    { _id: 'not an id', name: 'x' },
  ]);

  it('reads the names of the places and, by table id, the name of the table and of its room, and leaves out what is not a text', () => {
    assert.deepEqual([...places.keys()], [hex(p1), hex(p2)]);
    assert.equal(places.get(hex(p1))!.name, 'Locale');
    assert.deepEqual([...places.get(hex(p1))!.tables], [['t1', { name: 'Tavolo 1', roomName: 'Sala' }], ['t2', { name: null, roomName: 'Sala' }], ['t3', { name: 'Tavolo 3', roomName: 'Terrazza' }]]);
    assert.deepEqual([places.get(hex(p2))!.name, places.get(hex(p2))!.tables.size], [null, 0]);
  });

  it('reads the ids of the places of some reservations, without repeats and without what is not an id', () => {
    assert.deepEqual(reservationPlaceIdsOf([{ placeId: p1 }, { placeId: hex(p1) }, { placeId: 5 }, {}]), [p1]);
    assert.deepEqual(reservationPlaceIdsOf([]), []);
  });

  it('shows a row from whatever the document holds, with null for the rest', () => {
    assert.deepEqual(tableReservationRow({ _id: id }, places, noPresence), { id: hex(id), placeId: null, placeName: null, date: null, durationMinutes: null, seats: null, status: null, provider: null, tables: [], customerName: null, phone: null, notes: null, origin: null, delivered: null });
    const row = (extra: Document = {}, index = places) => tableReservationRow({ _id: id, placeId: p1, ...extra }, index, noPresence);
    assert.deepEqual([row().placeName, row({ placeId: new ObjectId() }).placeName, row({ placeId: hex(p1) }).placeName], ['Locale', null, 'Locale']);
    // The date, the duration in minutes and the seats.
    assert.equal(row({ dateFrom: new Date('2026-12-04T19:30:00.000Z') }).date, '2026-12-04T19:30:00.000Z');
    for (const dateFrom of [new Date(NaN), '2026-12-04T19:30:00.000Z', 1_764_844_800_000, null, {}]) {
      assert.equal(row({ dateFrom }).date, null, String(dateFrom));
    }
    assert.deepEqual([row({ duration: 5_400_000 }).durationMinutes, row({ duration: 0 }).durationMinutes, row({ duration: -1 }).durationMinutes, row({ duration: '30' }).durationMinutes, row({ duration: NaN }).durationMinutes], [90, 0, null, null, null]);
    assert.deepEqual([row({ seats: 4 }).seats, row({ seats: '4' }).seats, row({ seats: NaN }).seats, row({ seats: Infinity }).seats], [4, null, null, null]);
    // The state: refused is rejected, a short unknown one is kept, a blank, a long or a non-text one is nothing.
    assert.deepEqual(['confirmed', 'refused', 'rejected', 'canceled'].map((status) => row({ status }).status), ['confirmed', 'rejected', 'rejected', 'canceled']);
    assert.deepEqual([row({ status: 'x'.repeat(40) }).status, row({ status: 'x'.repeat(41) }).status, row({ status: '  ' }).status, row({ status: '' }).status, row({ status: 5 }).status], ['x'.repeat(40), null, null, null, null]);
    assert.deepEqual([row({ provider: 'plateform' }).provider, row({ provider: 'p'.repeat(41) }).provider!.length, row({ provider: 3 }).provider], ['plateform', 40, null]);
    assert.equal(row({ notes: ` ${'n'.repeat(3000)}` }).notes!.length, 2000);
    assert.equal(row({ notes: ['x'] }).notes, null);
  });

  it('names the tables from the place and, where it does not know them, from the reservation, and drops the ones with no id', () => {
    const tables = (raw: unknown, index = places) => tableReservationRow({ _id: id, placeId: p1, tables: raw }, index, noPresence).tables;
    assert.deepEqual(tables([{ tableId: 't1', tableName: 'ignored', roomName: 'ignored' }, { tableId: 't2', tableName: 'Da Plateform' }, { tableId: 'ext-9', tableName: 'Esterno', roomName: 'Veranda' }, { tableId: 'ext-10' }, { tableName: 'senza id' }, 'junk', { tableId: 5 }]), [
      { id: 't1', name: 'Tavolo 1', roomName: 'Sala' },
      { id: 't2', name: 'Da Plateform', roomName: 'Sala' },
      { id: 'ext-9', name: 'Esterno', roomName: 'Veranda' },
      { id: 'ext-10', name: null, roomName: null },
    ]);
    // A place that is not in the index leaves the names of the reservation.
    assert.deepEqual(tables([{ tableId: 't1', tableName: 'Mio' }], new Map()), [{ id: 't1', name: 'Mio', roomName: null }]);
    assert.deepEqual([tables('junk'), tables(undefined), tables({ tableId: 't1' })], [[], [], []]);
    const many = Array.from({ length: TABLE_RESERVATION_MAX_TABLES + 10 }, (_, index) => ({ tableId: `t${String(index)}` }));
    assert.equal(tables(many).length, TABLE_RESERVATION_MAX_TABLES);
  });

  it('shows the name of the customer as the aggregated name, else first name and surname, and never a text in the encrypted format of the legacy', () => {
    const encrypted = `${'ab'.repeat(16)}$${'cd'.repeat(16)}`;
    const named = (contact: unknown) => tableReservationRow({ _id: id, contact }, places, noPresence);
    assert.deepEqual([named({ aggregatedName: 'Mario Rossi', name: 'X', surname: 'Y' }).customerName, named({ name: 'Mario', surname: 'Rossi' }).customerName, named({ name: 'Mario' }).customerName, named({ surname: 'Rossi' }).customerName], ['Mario Rossi', 'Mario Rossi', 'Mario', 'Rossi']);
    assert.deepEqual([named({ aggregatedName: encrypted, name: 'Anna' }).customerName, named({ aggregatedName: '  ', name: 'Anna' }).customerName, named({ name: encrypted, surname: encrypted }).customerName, named({}).customerName, named('junk').customerName, named(['x']).customerName], ['Anna', 'Anna', null, null, null, null]);
    assert.deepEqual([named({ telephone: ' +39 333 ' }).phone, named({ telephone: encrypted }).phone, named({ telephone: 333 }).phone], ['+39 333', null, null]);
    assert.equal(named({ aggregatedName: 'M'.repeat(500) }).customerName, 'M'.repeat(200));
  });

  it('shows the detail from an allowlist: the contact data, the customer, the preferences that are texts, the reference and the technical dates', () => {
    const detail = (document: Document) => tableReservationDetail({ _id: id, placeId: p1, ...document }, places, noPresence);
    const customer = new ObjectId();
    const full = detail({
      contact: { name: 'Mario', surname: 'Rossi', email: 'mario@example.test', telephone: '1', secret: 'SECRET' },
      customerId: customer,
      preferences: ['Vegano', 5, { x: 1 }, '', '  ', `${'p'.repeat(300)}`, ...Array.from({ length: 80 }, () => 'altro')],
      reference: ' ext-1 ',
      received: true,
      insertDate: new Date('2026-12-01T10:00:00.000Z'),
      updateDate: new Date('2026-12-02T10:00:00.000Z'),
    });
    assert.deepEqual([full.firstName, full.lastName, full.email, full.customerId, full.reference, full.received, full.createdAt, full.updatedAt], ['Mario', 'Rossi', 'mario@example.test', hex(customer), 'ext-1', true, '2026-12-01T10:00:00.000Z', '2026-12-02T10:00:00.000Z']);
    assert.equal(full.preferences.length, TABLE_RESERVATION_MAX_PREFERENCES);
    assert.deepEqual([full.preferences[0], full.preferences[1]!.length, full.preferences[2]], ['Vegano', 200, 'altro']);
    assert.ok(!JSON.stringify(full).includes('SECRET'));
    // A document with nothing in it (or junk) is a reservation with nothing in it, not an error.
    assert.deepEqual(detail({ placeId: undefined }), { ...tableReservationRow({ _id: id }, places, noPresence), canceledBy: null, firstName: null, lastName: null, email: null, customerId: null, preferences: [], reference: null, received: false, createdAt: null, updatedAt: null });
    const junk = detail({ contact: 'junk', customerId: 'nope', preferences: 'x', reference: 5, received: 'true', insertDate: 'x', updateDate: new Date(NaN) });
    assert.deepEqual([junk.firstName, junk.customerId, junk.preferences, junk.reference, junk.received, junk.createdAt, junk.updatedAt], [null, null, [], null, false, null, null]);
    assert.equal(detail({ customerId: hex(customer).toUpperCase() }).customerId, hex(customer));
    assert.equal(detail({ contact: { email: `${'ab'.repeat(16)}$${'cd'.repeat(16)}` } }).email, null);
  });
});

describe('the service of the table reservations', () => {
  const principal = principalOf('CA', { companyIds: [c1], placeIds: [p1] });
  const repositoryOf = (overrides: Partial<TableReservationsRepository> = {}) => {
    const calls: Array<[string, unknown]> = [];
    const repository: TableReservationsRepository = {
      find: (_principal, _access, filter) => (calls.push(['find', filter]), Promise.resolve([{ _id: id, placeId: p1, seats: 2, dateFrom: new Date('2026-12-04T19:30:00.000Z'), __sortKey: new Date('2026-12-04T19:30:00.000Z') }, { _id: new ObjectId() }])),
      totals: (_principal, _access, filter) => (calls.push(['totals', filter]), Promise.resolve({ count: 2, seats: 6 })),
      findOne: (_principal, _access, filter) => (calls.push(['findOne', filter]), Promise.resolve({ _id: id, placeId: p1, preferences: ['Vegano'] })),
      places: (_principal, _access, ids) => (calls.push(['places', ids]), Promise.resolve([{ _id: p1, name: 'Locale', rooms: [] }])),
      companyPlaceIds: (_principal, _access, companyId) => (calls.push(['companyPlaceIds', companyId]), Promise.resolve([p1])),
      ...overrides,
    };
    return { repository, calls };
  };
  const guard = () => {
    const asked: unknown[] = [];
    return { asked, indexes: { ensure: (caller: unknown) => (asked.push(caller), Promise.resolve(true)) } };
  };

  it('lists a page in the order asked, starts the index before the read, resolves the names and cuts the page with a cursor', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const { repository, calls } = repositoryOf();
    const { asked, indexes } = guard();
    const service = createTableReservationsService({ repository, indexes, events: noEvents });
    const { items, page } = await service.list(principal, access, { limit: 1 });
    assert.equal(asked.length, 1);
    assert.deepEqual(items.map((item) => [item.id, item.placeName, item.seats, item.date]), [[hex(id), 'Locale', 2, '2026-12-04T19:30:00.000Z']]);
    assert.equal(page.limit, 1);
    assert.equal(typeof page.next, 'string');
    // No company asked for: the places of a company are not read.
    assert.deepEqual(calls.map(([name]) => name), ['find', 'places']);
    assert.deepEqual(calls[1]![1], [p1]);
  });

  it('resolves the places of the company asked for, in the list and in the totals alike, and not otherwise', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const { repository, calls } = repositoryOf();
    const service = createTableReservationsService({ repository, indexes: guard().indexes, events: noEvents });
    await service.list(principal, access, { companyId: c1, limit: 5 });
    assert.deepEqual(await service.summary(principal, access, { companyId: c1 }), { count: 2, seats: 6 });
    assert.deepEqual(await service.summary(principal, access, {}), { count: 2, seats: 6 });
    assert.deepEqual(calls.map(([name]) => name), ['companyPlaceIds', 'find', 'places', 'companyPlaceIds', 'totals', 'totals']);
    assert.deepEqual((calls[1]![1] as { $and: Document[] }).$and[0], { placeId: { $in: variants(p1) } });
  });

  it('shows one reservation and answers NOT_FOUND for what the perimeter does not contain', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const { repository, calls } = repositoryOf();
    const service = createTableReservationsService({ repository, indexes: guard().indexes, events: noEvents });
    const detail = await service.get(principal, access, id);
    assert.deepEqual([detail.id, detail.placeName, detail.preferences], [hex(id), 'Locale', ['Vegano']]);
    assert.deepEqual(calls[0]![1], tableReservationFilter(principal.scope, id));
    const nothing = createTableReservationsService({ repository: repositoryOf({ findOne: () => Promise.resolve(null) }).repository, indexes: guard().indexes, events: noEvents });
    await assert.rejects(nothing.get(principal, access, id), { code: 'NOT_FOUND' });
  });

  it('lets the read go on when the index could not be made (the guard never rejects and the service never waits for it)', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const service = createTableReservationsService({ repository: repositoryOf().repository, indexes: { ensure: () => new Promise<boolean>(() => undefined) }, events: noEvents });
    assert.equal((await service.list(principal, access, {})).items.length, 2);
  });
});

describe('the indexes of the table reservations', () => {
  const groupId = new ObjectId();
  const GOOD = { name: 'floodCloud.key_1', key: { 'floodCloud.key': 1 }, unique: true, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } };

  /** A database whose `table_reservation` answers every `createIndex` as the test says and lists the given indexes. */
  function fakeDb(answer: (key: Record<string, unknown>) => Promise<string>, calls: unknown[] = [], listed: Record<string, unknown>[] = [GOOD]): Db {
    return {
      collection: (name: string) => ({
        createIndex: (key: Record<string, unknown>, options: Record<string, unknown>) => (calls.push([name, key, options]), answer(key)),
        listIndexes: () => ({ toArray: async () => listed }),
      }),
    } as unknown as Db;
  }

  it('creates the three indexes with their names and checks the unique partial one', async () => {
    const calls: unknown[] = [];
    assert.equal(await createTableReservationsIndexes(fakeDb(async () => 'ok', calls), groupId, memoryLogger().logger), true);
    assert.deepEqual(calls, [
      ['table_reservation', { 'floodCloud.key': 1 }, { name: 'floodCloud.key_1', unique: true, partialFilterExpression: { 'floodCloud.key': { $type: 'string' } } }],
      ['table_reservation', { placeId: 1, dateFrom: -1 }, { name: 'placeId_1_dateFrom_-1' }],
      ['table_reservation', { placeId: 1, timestampId: 1 }, { name: 'placeId_1_timestampId_1' }],
    ]);
    assert.equal(TABLE_RESERVATIONS_INDEX.options.name, 'placeId_1_dateFrom_-1');
  });

  it('accepts the numeric type the server may give back and refuses an index that is not what it must be', async () => {
    const logs = memoryLogger();
    assert.equal(await createTableReservationsIndexes(fakeDb(async () => 'ok', [], [{ ...GOOD, partialFilterExpression: { 'floodCloud.key': { $type: 2 } } }]), groupId, logs.logger), true);
    for (const listed of [[], [{ ...GOOD, unique: false }], [{ ...GOOD, key: { other: 1 } }], [{ ...GOOD, partialFilterExpression: { x: 1 } }], [{ ...GOOD, partialFilterExpression: undefined }]]) {
      assert.equal(await createTableReservationsIndexes(fakeDb(async () => 'ok', [], listed), groupId, logs.logger), false);
    }
    assert.equal(logs.lines.filter((line) => /not there as it must be/.test(line)).length, 5);
  });

  it('treats an index that is there or being built as no failure, and reports any other failure without the message of the server', async () => {
    const logs = memoryLogger();
    for (const codeName of ['IndexOptionsConflict', 'IndexBuildAlreadyInProgress', 'IndexKeySpecsConflict']) {
      assert.equal(await createTableReservationsIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { codeName, code: 85 }))), groupId, logs.logger), true);
    }
    assert.equal(await createTableReservationsIndexes(fakeDb(() => Promise.reject(Object.assign(new Error('secret message'), { name: 'MongoServerError', code: 13 }))), groupId, logs.logger), false);
    assert.equal(await createTableReservationsIndexes(fakeDb(() => Promise.reject(new Error('secret message'))), groupId, logs.logger), false);
    assert.equal(logs.lines.filter((line) => /could not be created/.test(line)).length, 6);
    assert.equal(logs.lines.filter((line) => /exists already/.test(line)).length, 9);
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
  });

  it('does not reject when the indexes cannot be listed or the database of the group cannot be had: it logs the kind of failure, says `false` and the read goes on', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    const logs = memoryLogger();
    const failing = { collection: () => ({ createIndex: async () => 'ok', listIndexes: () => ({ toArray: () => Promise.reject(Object.assign(new Error('secret message'), { name: 'MongoServerError', code: 13 })) }) }) } as unknown as Db;
    assert.equal(await createTableReservationsIndexes(failing, groupId, logs.logger), false);
    assert.ok(logs.lines.some((line) => /could not be listed/.test(line) && line.includes('MongoServerError')));
    let now = 5_000;
    const throwing = { group: () => { throw new Error('secret message'); } } as unknown as Databases;
    const guard = createTableReservationsIndexGuard(throwing, logs.logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    assert.ok(logs.lines.some((line) => /could not be checked/.test(line)));
    const listing = createTableReservationsIndexGuard({ group: () => failing } as unknown as Databases, logs.logger, () => now);
    assert.equal(await listing.ensure(principal, access), false);
    now += 1;
    assert.equal(await listing.ensure(principal, access), false, 'inside the pause: the same answer, no rejected promise is kept');
    assert.ok(!logs.lines.some((line) => line.includes('secret message')));
  });

  it('asks once per group and process, tells whether all is there, and again only after the pause when it failed', async () => {
    const principal = principalOf('SA', { groupId });
    const access = (await accessFor(principal, groupId))!;
    let now = 1_000;
    const calls: unknown[] = [];
    let fail = true;
    const databases = { group: () => fakeDb(() => (fail ? Promise.reject(new Error('down')) : Promise.resolve('ok')), calls) } as unknown as Databases;
    const logs = memoryLogger();
    const guard = createTableReservationsIndexGuard(databases, logs.logger, () => now);
    assert.equal(await guard.ensure(principal, access), false);
    now += 1;
    assert.equal(await guard.ensure(principal, access), false);
    assert.equal(calls.length, 3, 'inside the pause: no new try');
    fail = false;
    now += TABLE_RESERVATIONS_INDEX_RETRY_MS;
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(await guard.ensure(principal, access), true);
    assert.equal(calls.length, 6, 'one more try, then nothing');
    await createTableReservationsIndexGuard(databases, memoryLogger().logger).ensure(principal, access);
    assert.equal(calls.length, 9, 'the clock defaults to the system one');
  });
});
