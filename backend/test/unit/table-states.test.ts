import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { readPlaceRooms } from '../../src/shared/security/scope/group-mirror.ts';
import { tableStateFilter, tableStatesFilter, placeClearFilter } from '../../src/modules/table-states/table-states.filters.ts';
import { TABLE_STATE_MAX_LINES, TABLE_STATE_MAX_VARIANTS, operatorIdsOf, placeIdsOf, placesIndex, rounded, tableStateDetail, tableStateRow } from '../../src/modules/table-states/table-states.mapper.ts';
import { createTableStatesRepository } from '../../src/modules/table-states/table-states.repository.ts';
import type { TableStatesRepository } from '../../src/modules/table-states/table-states.repository.ts';
import { createTableStatesService } from '../../src/modules/table-states/table-states.service.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import type { ActivityEntry } from '../../src/shared/activity-log/activity-log.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const SRC = join(import.meta.dirname, '../../src');
const MODULE = join(SRC, 'modules/table-states');
const [c1, c2, p1, p2] = [fixtureId('company', 1), fixtureId('company', 2), fixtureId('place', 1), fixtureId('place', 2)];
const id = new ObjectId();

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => (entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : Promise.resolve(entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []))))).flat();
}

describe('the filters of the state of the tables', () => {
  it('never leave the perimeter of the principal and only add conditions to it', () => {
    const group = principalOf('SA').scope;
    const objectId = { _id: { $type: 'objectId' } };
    assert.deepEqual(tableStatesFilter(group, {}), { $and: [{}, objectId] });
    assert.deepEqual(tableStatesFilter(group, { companyId: c1, placeId: p1, roomId: 'abc', status: 'BUSY' }), {
      $and: [{}, objectId, { companyId: { $in: [c1, c1.toHexString()] } }, { placeId: { $in: [p1, p1.toHexString()] } }, { 'table.originalTable.roomId': 'abc' }, { 'table.status': 'BUSY' }],
    });
    const companies = principalOf('CA', { companyIds: [c1] }).scope;
    assert.deepEqual(tableStatesFilter(companies, { companyId: c2 }).$and, [{ companyId: { $in: [c1, c1.toHexString()] } }, objectId, { companyId: { $in: [c2, c2.toHexString()] } }]);
    const places = principalOf('PA', { placeIds: [p1] }).scope;
    assert.deepEqual(tableStateFilter(places, id), { $and: [{ placeId: { $in: [p1, p1.toHexString()] } }, objectId, { _id: id }] });
    // A scope that reads nothing matches nothing, whatever the filters.
    assert.deepEqual(tableStatesFilter(principalOf('E').scope, { placeId: p2 }).$and![0], { _id: { $in: [] } });
  });

  it('build the filter of a cleaning from one place id, and refuse anything else', () => {
    assert.deepEqual(placeClearFilter(p1), { placeId: { $in: [p1, p1.toHexString()] } });
    for (const value of [undefined, null, '', p1.toHexString(), {}, { _bsontype: 'ObjectId' }, 5]) {
      assert.throws(() => placeClearFilter(value as never), /needs the id of one place/);
    }
  });
});

describe('the repository of the state of the tables', () => {
  const calls: Array<{ collection: string; filter: Document; options: Document }> = [];
  const databases = {
    group: () => ({
      collection: (collection: string) => ({
        deleteMany: (filter: Document, options: Document) => {
          calls.push({ collection, filter, options });
          return Promise.resolve({ deletedCount: 7 });
        },
      }),
    }),
  } as unknown as Databases;

  it('deletes with the filter of one place on the rooms of the group and returns the count; any other id deletes nothing', async () => {
    const principal = principalOf('SA');
    const access = (await accessFor(principal, principal.groupId!))!;
    const repository = createTableStatesRepository(databases);
    assert.equal(await repository.clear(principal, access, p1), 7);
    assert.deepEqual(calls, [{ collection: 'rooms', filter: { placeId: { $in: [p1, p1.toHexString()] } }, options: { maxTimeMS: 5000 } }]);
    for (const value of [undefined, null, p1.toHexString(), {}]) {
      await assert.rejects(repository.clear(principal, access, value as never), /needs the id of one place/);
    }
    assert.equal(calls.length, 1);
  });

  it('reads nothing for an empty list of operators and of places', async () => {
    const repository = createTableStatesRepository({} as Databases);
    const principal = principalOf('SA');
    const access = (await accessFor(principal, principal.groupId!))!;
    assert.deepEqual([...(await repository.operators(access, []))], []);
    assert.deepEqual(await repository.places(principal, access, []), []);
  });

  it('keeps the one deletion of the module, built only by placeClearFilter, and never writes the collection anywhere else', async () => {
    const writes = /\.(?:insertOne|insertMany|updateOne|updateMany|replaceOne|deleteOne|deleteMany|findOneAndUpdate|findOneAndReplace|findOneAndDelete|bulkWrite|drop)\(/g;
    const found: string[] = [];
    for (const file of await sourceFiles(MODULE)) {
      const text = await readFile(file, 'utf8');
      for (const match of text.matchAll(writes)) {
        found.push(`${relative(SRC, file)}: ${match[0]}`);
      }
    }
    assert.deepEqual(found, ['modules/table-states/table-states.repository.ts: .deleteMany(']);
    const repository = await readFile(join(MODULE, 'table-states.repository.ts'), 'utf8');
    assert.equal([...repository.matchAll(/deleteMany\(/g)].length, 1);
    assert.match(repository, /const filter = placeClearFilter\(placeId\);[\s\S]*deleteMany\(filter, /);
    // The filter helper is the only place the filter of a deletion is made, and it always names the place.
    const filters = await readFile(join(MODULE, 'table-states.filters.ts'), 'utf8');
    assert.equal([...filters.matchAll(/export function placeClearFilter/g)].length, 1);
    assert.match(filters, /return \{ placeId: either\(placeId\) \};/);
  });

  it('is the only set of files that names the rooms collection, and the only importer of the read of the rooms of the places', async () => {
    const namers: string[] = [];
    const importers: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      const path = relative(SRC, file);
      const text = await readFile(file, 'utf8');
      if (/\.collection(?:<[^>]*>)?\(\s*['"`]rooms['"`]/.test(text)) {
        namers.push(path);
      }
      if (path !== 'shared/security/scope/group-mirror.ts' && /import\s*(?:type\s*)?\{[^}]*\breadPlaceRooms\b[^}]*\}\s*from\s*'[^']*group-mirror\.ts'/.test(text)) {
        importers.push(path);
      }
    }
    // The open bills the variable QR codes of the tables are compared with (step PG2, read only) and the bill of a table the integrators read (step PG3, read only).
    // The backoffice repository (step TV2), for the server of a point of sale (step TV3) its repository and the guard of its indexes, and the writer of the places, which clears the
    // table states of a place inside the transaction that deletes it: nothing else opens the collection.
    assert.deepEqual([...namers].sort(), [
      'modules/store-table-states/store-table-states.indexes.ts',
      'modules/store-table-states/store-table-states.repository.ts',
      'modules/table-bills/table-bills.repository.ts',
      'modules/table-qr/table-qr.places.ts',
      'modules/table-states/table-states.repository.ts',
      'shared/legacy-write/companies-places.writer.ts',
    ]);
    // The rooms log (read only) reads the names of the rooms of its places the same way.
    assert.deepEqual(importers.sort(), ['modules/rooms-log/rooms-log.repository.ts', 'modules/table-states/table-states.repository.ts']);
  });
});

describe('the read of the rooms of the places', () => {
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
    await assert.rejects(readPlaceRooms(principal, access, databases, []), /needs their ids/);
    await assert.rejects(readPlaceRooms(principal, access, databases, [p1.toHexString() as never]), /needs their ids/);
    assert.deepEqual(await readPlaceRooms(principal, access, databases, [p1, p2]), [{ _id: p1 }]);
    assert.deepEqual(found[0]!['options'], { projection: { _id: 1, name: 1, companyId: 1, 'rooms.id': 1, 'rooms.name': 1 }, limit: 2, maxTimeMS: 5000 });
    // An access that was not issued by the group check reads nothing.
    await assert.rejects(readPlaceRooms(principal, { ...access }, databases, [p1]), /verified group access/);
  });
});

describe('the mapper of the state of the tables', () => {
  const places = placesIndex([
    { _id: p1, name: 'Locale', rooms: [{ id: 'r1', name: 'Sala' }, { id: 'r2' }, { name: 'senza id' }, 'junk', { id: 'r3', name: 9 }] },
    { _id: p2, name: 5, rooms: 'none' },
    { name: 'senza id' },
    { _id: 'not an id', name: 'x' },
  ]);

  it('reads the names of the places and of the rooms, and leaves out what is not a text', () => {
    assert.deepEqual([...places.keys()], [p1.toHexString(), p2.toHexString()]);
    assert.equal(places.get(p1.toHexString())!.name, 'Locale');
    assert.deepEqual([...places.get(p1.toHexString())!.rooms], [['r1', 'Sala']]);
    assert.equal(places.get(p2.toHexString())!.name, null);
    assert.equal(places.get(p2.toHexString())!.rooms.size, 0);
  });

  it('reads the ids of the places and of the operators of some bills, without repeats and without what is not an id', () => {
    const user = new ObjectId();
    const documents = [{ placeId: p1, table: { userId: user } }, { placeId: p1.toHexString(), table: { userId: user.toHexString() } }, { placeId: 5, table: { userId: 'x' } }, {}, { table: 'junk' }];
    assert.deepEqual(placeIdsOf(documents), [p1]);
    assert.deepEqual(operatorIdsOf(documents), [user]);
    assert.deepEqual(placeIdsOf([]), []);
  });

  it('shows a row from whatever the document holds, with null for the rest', () => {
    const empty = tableStateRow({ _id: id }, places);
    assert.deepEqual(empty, { id: id.toHexString(), placeId: null, placeName: null, roomId: null, roomName: null, tableId: null, tableName: null, configuredSeats: null, covers: 0, status: null, total: 0, openedAt: null, updatedAt: null, subtablesCount: 0 });
    const row = (table: unknown, extra: Document = {}) => tableStateRow({ _id: id, placeId: p1, table, ...extra }, places);
    // A place that is not in the index, a room it does not have, an opening as a date, as text, as an epoch, as junk and out of range.
    assert.deepEqual([row({}).placeName, row({}, { placeId: new ObjectId() }).placeName], ['Locale', null]);
    assert.equal(row({ originalTable: { roomId: 'r1' } }).roomName, 'Sala');
    assert.equal(row({ originalTable: { roomId: 'r9' } }).roomName, null);
    assert.equal(row({ originalTable: { roomId: 'r1' } }, { placeId: new ObjectId() }).roomName, null);
    assert.equal(row({ startDate: new Date('2026-12-04T10:00:00.000Z') }).openedAt, '2026-12-04T10:00:00.000Z');
    assert.equal(row({ startDate: '2026-12-04T10:00:00Z' }).openedAt, '2026-12-04T10:00:00.000Z');
    assert.equal(row({ startDate: 1_764_844_800_000 }).openedAt, '2025-12-04T10:40:00.000Z');
    for (const startDate of [new Date(NaN), 'x'.repeat(65), 'not a date', '', {}, [], null, 9e15, NaN, true]) {
      assert.equal(row({ startDate }).openedAt, null, String(startDate));
    }
    assert.equal(row({}, { savedTimestamp: 9e15 }).updatedAt, null);
    assert.equal(row({}, { savedTimestamp: 1000 }).updatedAt, '1970-01-01T00:00:01.000Z');
    assert.equal(row({}, { savedTimestamp: '1000' }).updatedAt, null);
    assert.equal(row({ status: 'PAID' }).status, 'PAID');
    assert.equal(row({ status: 'paid' }).status, null);
    assert.equal(row('junk').status, null);
    assert.equal(row({ originalTable: 'junk' }).tableName, null);
    assert.equal(row({}, { subtablesCount: 2.5 }).subtablesCount, 0);
    assert.equal(row({}, { subtablesCount: 3, covers: 2 }).subtablesCount, 3);
    assert.equal(row({}, { covers: 'x', finalTotalCheckout: NaN }).covers, 0);
  });

  it('shows the detail from an allowlist and caps the lines, the variants and the languages', () => {
    const operators = new Map([[p1.toHexString(), 'Anna Verdi']]);
    const detail = (document: Document) => tableStateDetail({ _id: id, ...document }, places, operators);
    const languages = Object.fromEntries(Array.from({ length: 30 }, (_, index) => [`l${String(index)}`, 'x']));
    const variants = Array.from({ length: 80 }, () => ({ name: { it: 'v' }, qt: 1, price: { taxed: 1 } }));
    const many = Array.from({ length: TABLE_STATE_MAX_LINES + 5 }, () => ({ code: 'A', qt: 1, price: { taxed: 0.1 } }));
    const full = detail({
      table: { userId: p1, note: ` ${'n'.repeat(3000)}`, status: 'BUSY' },
      customerType: 2,
      customer: { companyName: 'Acme', name: 'Mario', surname: 'Rossi' },
      products: [{ code: 'A', name: languages, qt: 1, price: { taxed: 2 }, selectedVariants: { plus: variants, minus: 'junk', info: [null, { name: { it: 5 }, qt: 'x', price: 'x' }] } }, ...many, { code: '000-service', price: { taxed: 3.337 } }, { code: '000-service', price: { taxed: 9 } }],
    });
    assert.equal(full.operator?.name, 'Anna Verdi');
    assert.equal(full.note!.length, 2000);
    assert.equal(full.customerName, 'Acme');
    assert.equal(full.service, 3.34);
    assert.equal(full.lines.length, TABLE_STATE_MAX_LINES);
    assert.equal(full.linesCount, TABLE_STATE_MAX_LINES + 6);
    assert.equal(rounded(full.consumed), 2 + Math.round(many.length * 0.1 * 100) / 100);
    assert.equal(Object.keys(full.lines[0]!.name).length, 20);
    assert.equal(full.lines[0]!.variants.plus.length, TABLE_STATE_MAX_VARIANTS);
    assert.deepEqual(full.lines[0]!.variants.minus, []);
    assert.deepEqual(full.lines[0]!.variants.info, [{ name: {}, qt: 0, price: 0 }, { name: {}, qt: 0, price: 0 }]);
    // A person is shown by name and surname, a long name is cut, a line with no price is worth nothing and a bill with no lines has none.
    assert.equal(detail({ customerType: 1, customer: { name: 'Mario', surname: 'Rossi' } }).customerName, 'Mario Rossi');
    assert.equal(detail({ customerType: 1, customer: { name: 'M'.repeat(500) } }).customerName, 'M'.repeat(200));
    assert.equal(detail({ customerType: 1, customer: {} }).customerName, null);
    assert.equal(detail({ customerType: 3, customer: { name: 'Mario' } }).customerName, null);
    assert.equal(detail({ customerType: 1 }).customerName, null);
    assert.equal(detail({ products: ['junk', 5, null, [], { code: 'A', qt: 1, price: { taxed: 1 } }] }).linesCount, 1);
    assert.deepEqual([detail({ products: [{ code: 'A', qt: 2 }] }).consumed, detail({ products: [{}] }).lines.length, detail({ products: [{ code: 'B', variant: 'x', qt: 1 }] }).lines.length], [0, 1, 1]);
    assert.deepEqual([detail({ table: { userId: new ObjectId() } }).operator!.name, detail({ table: { userId: 'x' } }).operator, detail({}).operator], [null, null, null]);
    assert.equal(detail({ products: [{ code: 'A', sent: undefined }, { code: 'B', sent: 1 }, { code: 'C', sent: false }] }).lines.map((line) => line.sendState).join(), 'notSent,notSent,notSent');
  });
});

describe('the service of the state of the tables', () => {
  it('records the cleaning with no address when the client has none, and with the company of the place as text or as nothing', async () => {
    const principal = principalOf('SA');
    const access = (await accessFor(principal, principal.groupId!))!;
    const entries: ActivityEntry[] = [];
    let place: Document | undefined = { _id: p1, companyId: c1 };
    const repository = { places: () => Promise.resolve(place === undefined ? [] : [place]), clear: () => Promise.resolve(2) } as unknown as TableStatesRepository;
    const service = createTableStatesService({ repository, activityLog: { record: (entry) => { entries.push(entry); return Promise.resolve(); } } });
    const client = { requestId: 'r1', ip: null, userAgent: null };
    await service.clear(principal, access, p1, client);
    place = { _id: p1, companyId: 'not an id' };
    await service.clear(principal, access, p1, { ...client, ip: '10.0.0.1' });
    assert.deepEqual(entries.map((entry) => [entry.metadata, entry.ip]), [[{ placeId: p1.toHexString(), companyId: c1.toHexString(), deleted: 2 }, undefined], [{ placeId: p1.toHexString(), companyId: null, deleted: 2 }, '10.0.0.1']]);
    // A company administrator is refused a place with no company, as a place that does not exist.
    const ca = principalOf('CA', { companyIds: [c1] });
    await assert.rejects(service.clear(ca, (await accessFor(ca, ca.groupId!))!, p1, client), { code: 'NOT_FOUND' });
    place = undefined;
    await assert.rejects(service.clear(principal, access, p1, client), { code: 'NOT_FOUND' });
    assert.equal(entries.length, 2);
  });

  it('records a cleaning cut short by the time limit as a failure, without a count, and lets every other error go on without an entry', async () => {
    const principal = principalOf('SA');
    const access = (await accessFor(principal, principal.groupId!))!;
    const entries: ActivityEntry[] = [];
    let failure: Error = new AppError('SERVICE_UNAVAILABLE');
    const repository = { places: () => Promise.resolve([{ _id: p1, companyId: c1 }]), clear: () => Promise.reject(failure) } as unknown as TableStatesRepository;
    const service = createTableStatesService({ repository, activityLog: { record: (entry) => { entries.push(entry); return Promise.resolve(); } } });
    const client = { requestId: 'r1', ip: '10.0.0.1', userAgent: null };
    await assert.rejects(service.clear(principal, access, p1, client), { code: 'SERVICE_UNAVAILABLE' });
    assert.deepEqual(entries.map((entry) => [entry.action, entry.outcome, entry.metadata, entry.ip]), [['tableStates.cleared', 'failure', { placeId: p1.toHexString(), companyId: c1.toHexString() }, '10.0.0.1']]);
    await service.clear(principal, access, p1, { ...client, ip: null }).catch(() => undefined);
    assert.equal(entries[1]!.ip, undefined);
    failure = new AppError('NOT_FOUND');
    await assert.rejects(service.clear(principal, access, p1, client), { code: 'NOT_FOUND' });
    failure = new Error('boom');
    await assert.rejects(service.clear(principal, access, p1, client), /boom/);
    assert.equal(entries.length, 2);
  });
});
