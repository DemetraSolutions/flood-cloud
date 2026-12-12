import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Response } from 'express';
import type { Databases } from '../../src/db/databases.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { validate } from '../../src/shared/validation/schema.ts';
import { ROOMS_LOG_LIST, roomsLogFilter } from '../../src/modules/rooms-log/rooms-log.filters.ts';
import { sheetsOf, sinkResponse as exportSink } from '../helpers/export-file.ts';
import { createRoomsLogController, roomsLogBaseName, roomsLogFileName } from '../../src/modules/rooms-log/rooms-log.controller.ts';
import { CSV_BOM, ROOMS_LOG_CSV_COLUMNS, ROOMS_LOG_OPERATION_LABELS, csvHeader, csvLines, roomsLogRows } from '../../src/modules/rooms-log/rooms-log.csv.ts';
import { ROOMS_LOG_MAX_MESSAGE_LENGTH, ROOMS_LOG_MAX_NAME_LENGTH, companyIdsOf, operatorIdsOf, roomsLogRow } from '../../src/modules/rooms-log/rooms-log.mapper.ts';
import type { RoomsLogRow } from '../../src/modules/rooms-log/rooms-log.mapper.ts';
import { MOVED_PRODUCTS_COUNT_FIELD, MOVED_PRODUCTS_FIELD, ROOMS_LOG_MAX_MOVED_PRODUCTS, ROOMS_LOG_PROJECTION } from '../../src/modules/rooms-log/rooms-log.projection.ts';
import { ROOMS_LOG_EXPORT_MAX_TIME_MS, createRoomsLogRepository } from '../../src/modules/rooms-log/rooms-log.repository.ts';
import type { RoomsLogRepository } from '../../src/modules/rooms-log/rooms-log.repository.ts';
import { ROOMS_LOG_MAX_PERIOD_DAYS, ROOMS_LOG_OPERATIONS, ROOMS_LOG_OPERATION_FILTERS, roomsLogExportQuery, roomsLogQuery } from '../../src/modules/rooms-log/rooms-log.schemas.ts';
import { ROOMS_LOG_EXPORT_BATCH_ROWS, ROOMS_LOG_MAX_EXPORT_ROWS, createRoomsLogService } from '../../src/modules/rooms-log/rooms-log.service.ts';
import type { RoomsLogExportRow } from '../../src/modules/rooms-log/rooms-log.service.ts';
import { placesIndex } from '../../src/modules/table-states/table-states.mapper.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const SRC = join(import.meta.dirname, '../../src');
const MODULE = join(SRC, 'modules/rooms-log');
/** A personal text in the encrypted format of the legacy, which this backend never shows. */
const ENCRYPTED = 'a'.repeat(32) + '$' + 'b'.repeat(32);
const [c1, c2, p1, p2] = [fixtureId('company', 1), fixtureId('company', 2), fixtureId('place', 1), fixtureId('place', 2)];
const lid = (n: number): ObjectId => ObjectId.createFromHexString(`0c${n.toString(16).padStart(22, '0')}`);
const FROM = new Date('2026-12-01T00:00:00.000Z');
const TO = new Date('2026-12-02T00:00:00.000Z');
const period = { from: FROM, to: TO };
const DAY = 86_400_000;

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map((entry) => (entry.isDirectory() ? sourceFiles(join(dir, entry.name)) : Promise.resolve(entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []))))).flat();
}

const issuesOf = (run: () => unknown): Array<[string, string]> => {
  try {
    run();
  } catch (error) {
    return (error as AppError).details!.map((detail) => [detail.field, detail.issue]);
  }
  return [];
};

describe('the query of the rooms log', () => {
  const query = (value: Record<string, unknown>) => validate(roomsLogQuery, value, 'query');
  const iso = (date: Date) => date.toISOString();

  it('needs both ends of the period, in ISO 8601, and converts them to dates', () => {
    assert.deepEqual(issuesOf(() => query({})), [['from', 'required'], ['to', 'required']]);
    assert.deepEqual(issuesOf(() => query({ from: iso(FROM) })), [['to', 'required']]);
    assert.deepEqual(issuesOf(() => query({ to: iso(TO) })), [['from', 'required']]);
    assert.deepEqual(issuesOf(() => query({ from: 'yesterday', to: iso(TO) })), [['from', 'format']]);
    assert.deepEqual(query({ from: '2026-12-01', to: '2026-12-02' }), { from: FROM, to: TO });
  });

  it('wants the end after the start and at most 31 days from it', () => {
    assert.deepEqual(issuesOf(() => query({ from: iso(TO), to: iso(FROM) })), [['to', 'incorrect']]);
    assert.deepEqual(issuesOf(() => query({ from: iso(FROM), to: iso(FROM) })), [['to', 'incorrect']]);
    const limit = new Date(FROM.getTime() + ROOMS_LOG_MAX_PERIOD_DAYS * DAY);
    assert.equal(query({ from: iso(FROM), to: iso(limit) }).to.getTime(), limit.getTime());
    assert.deepEqual(issuesOf(() => query({ from: iso(FROM), to: iso(new Date(limit.getTime() + 1)) })), [['to', 'maximum']]);
  });

  it('refuses unknown parameters, operators, values out of the lists and a page above the maximum', () => {
    assert.deepEqual(issuesOf(() => query({ ...period, from: iso(FROM), to: iso(TO), sort: 'date' })), [['sort', 'unknown']]);
    assert.deepEqual(issuesOf(() => query({ from: iso(FROM), to: iso(TO), q: 'x' })), [['q', 'unknown']]);
    assert.deepEqual(issuesOf(() => query({ from: iso(FROM), to: iso(TO), operation: 'nope' })), [['operation', 'enum']]);
    assert.deepEqual(issuesOf(() => query({ from: iso(FROM), to: iso(TO), operatorId: { $ne: 'x' } })), [['operatorId', 'type']]);
    assert.deepEqual(issuesOf(() => query({ from: iso(FROM), to: iso(TO), roomId: 'Sala!' })), [['roomId', 'pattern']]);
    assert.deepEqual(issuesOf(() => query({ from: iso(FROM), to: iso(TO), tableId: 'a-1234' })), [['tableId', 'pattern']]);
    assert.deepEqual(issuesOf(() => query({ from: iso(FROM), to: iso(TO), limit: '201' })), [['limit', 'maximum']]);
    const full = query({ from: iso(FROM), to: iso(TO), limit: '200', tableId: 'tab1abc-12', roomId: 'room1', operation: 'sent_delete_product', operatorId: p1.toHexString() });
    assert.deepEqual([full.limit, full.tableId, full.roomId, full.operation], [200, 'tab1abc-12', 'room1', 'sent_delete_product']);
  });

  it('has the same filters in the export, with no pagination', () => {
    assert.deepEqual(issuesOf(() => validate(roomsLogExportQuery, { from: iso(FROM), to: iso(TO), limit: '5' }, 'query')), [['limit', 'unknown']]);
    assert.deepEqual(issuesOf(() => validate(roomsLogExportQuery, { from: iso(TO), to: iso(FROM) }, 'query')), [['to', 'incorrect']]);
    assert.deepEqual(issuesOf(() => validate(roomsLogExportQuery, {}, 'query')), [['from', 'required'], ['to', 'required']]);
    assert.deepEqual(ROOMS_LOG_OPERATION_FILTERS.slice(0, ROOMS_LOG_OPERATIONS.length), ROOMS_LOG_OPERATIONS);
    assert.deepEqual(ROOMS_LOG_OPERATION_FILTERS.slice(ROOMS_LOG_OPERATIONS.length), ['sent_delete_product', 'notsent_delete_product']);
    assert.equal(ROOMS_LOG_OPERATIONS.length, 17);
  });
});

describe('the filters of the rooms log', () => {
  const objectId = { _id: { $type: 'objectId' } };
  const date = { date: { $gte: FROM, $lt: TO } };

  it('never leave the perimeter of the principal and only add conditions to it', () => {
    const group = principalOf('SA').scope;
    assert.deepEqual(roomsLogFilter(group, period), { $and: [{}, objectId, date] });
    assert.deepEqual(roomsLogFilter(group, { ...period, companyId: c1, placeId: p1, operatorId: c2 }), {
      $and: [{}, objectId, date, { companyId: { $in: [c1, c1.toHexString()] } }, { placeId: { $in: [p1, p1.toHexString()] } }, { userId: { $in: [c2, c2.toHexString()] } }],
    });
    const companies = principalOf('CA', { companyIds: [c1] }).scope;
    assert.deepEqual(roomsLogFilter(companies, { ...period, companyId: c2 }).$and, [{ companyId: { $in: [c1, c1.toHexString()] } }, objectId, date, { companyId: { $in: [c2, c2.toHexString()] } }]);
    const places = principalOf('PA', { placeIds: [p1] }).scope;
    assert.deepEqual(roomsLogFilter(places, period).$and![0], { placeId: { $in: [p1, p1.toHexString()] } });
    // A scope that reads nothing matches nothing, whatever the filters.
    assert.deepEqual(roomsLogFilter(principalOf('E').scope, { ...period, placeId: p2 }).$and![0], { _id: { $in: [] } });
  });

  it('turns the operation into a condition, with the two pseudo values on the line that was sent or was not', () => {
    const only = (operation: (typeof ROOMS_LOG_OPERATION_FILTERS)[number]) => roomsLogFilter(principalOf('SA').scope, { ...period, operation }).$and!.slice(3);
    assert.deepEqual(only('closing_table'), [{ 'log.operation': 'closing_table' }]);
    assert.deepEqual(only('sent_delete_product'), [{ 'log.operation': 'delete_product', 'log.product.sent': true }]);
    assert.deepEqual(only('notsent_delete_product'), [{ 'log.operation': 'delete_product', 'log.product.sent': { $ne: true } }]);
  });

  it('looks for a room and a table in the bill of the operation and in both bills of a move, the two of the same bill', () => {
    const slots = ['log.checkout', 'log.fromCheckout', 'log.toCheckout'];
    const last = (filters: Record<string, unknown>) => roomsLogFilter(principalOf('SA').scope, { ...period, ...filters }).$and!.at(-1);
    assert.deepEqual(last({ roomId: 'r1' }), { $or: slots.map((slot) => ({ [`${slot}.table.originalTable.roomId`]: 'r1' })) });
    assert.deepEqual(last({ tableId: 't1' }), { $or: slots.map((slot) => ({ [`${slot}.table.originalTable.id`]: 't1' })) });
    assert.deepEqual(last({ roomId: 'r1', tableId: 't1' }), { $or: slots.map((slot) => ({ [`${slot}.table.originalTable.roomId`]: 'r1', [`${slot}.table.originalTable.id`]: 't1' })) });
  });

  it('orders by date, newest first, and nothing else', () => {
    assert.deepEqual(Object.keys(ROOMS_LOG_LIST.sorts), ['date']);
    assert.equal(ROOMS_LOG_LIST.defaultSort, '-date');
    assert.deepEqual(ROOMS_LOG_LIST.searchFields, []);
  });
});

describe('the projection of the rooms log', () => {
  it('is an allowlist: no payment, device, loyalty card, personal data of the customer or line of a bill', () => {
    const paths = Object.keys(ROOMS_LOG_PROJECTION);
    for (const path of paths) {
      assert.ok(!/payments|device|fidelity|email|address|telephone|vatCode|fiscal/i.test(path), path);
    }
    assert.ok(!paths.includes('log.checkout') && !paths.includes('log.checkout.products') && !paths.includes('log.products') && !paths.includes('log.checkout.customer'));
    assert.deepEqual(paths.filter((path) => path.startsWith('log.checkout.customer.')), ['log.checkout.customer.name', 'log.checkout.customer.surname', 'log.checkout.customer.companyName']);
    assert.ok(MOVED_PRODUCTS_FIELD in ROOMS_LOG_PROJECTION && MOVED_PRODUCTS_COUNT_FIELD in ROOMS_LOG_PROJECTION);
    assert.equal(JSON.stringify(ROOMS_LOG_PROJECTION[MOVED_PRODUCTS_FIELD]).includes(`${ROOMS_LOG_MAX_MOVED_PRODUCTS}`), true);
  });
});

describe('the mapper of the rooms log', () => {
  const places = placesIndex([{ _id: p1, name: 'Locale', rooms: [{ id: 'r1', name: 'Sala' }, { id: 'r2', name: 'Terrazza' }] }]);
  const user = new ObjectId();
  const operators = new Map([[user.toHexString(), 'Anna Verdi']]);
  const base = { _id: lid(1), placeId: p1, companyId: c1, userId: user, date: new Date('2026-12-04T10:00:00.000Z') };
  const row = (document: Document): RoomsLogRow => roomsLogRow({ ...base, ...document }, places, operators);
  const checkout = (extra: Document = {}) => ({ table: { status: 'BUSY', originalTable: { id: 't1', name: 'T1', roomId: 'r1' } }, finalTotalCheckout: 10.005, ...extra });

  it('shows the event of a product with the names of the place, the room and the operator', () => {
    const shown = row({ log: { operation: 'delete_product', message: ' Errore ', checkout: checkout({ finalTotalCheckoutWithoutDiscount: 12, discountPercentage: 10, discountValue: 1.999 }), product: { name: { en: 'Pizza en', it: 'Pizza' }, qt: 0.1234, sent: true, price: { taxed: 4 } } } });
    assert.deepEqual(shown, {
      id: lid(1).toHexString(),
      date: '2026-12-04T10:00:00.000Z',
      operation: 'delete_product',
      companyId: c1.toHexString(),
      placeId: p1.toHexString(),
      placeName: 'Locale',
      operator: { id: user.toHexString(), name: 'Anna Verdi' },
      table: { id: 't1', name: 'T1', roomId: 'r1', roomName: 'Sala', status: 'BUSY' },
      total: 10.01,
      totalWithoutDiscount: 12,
      discountPercentage: 10,
      discountValue: 2,
      customerName: null,
      product: { name: 'Pizza en', quantity: 0.123, price: 4, sent: true },
      modification: null,
      message: 'Errore',
      move: null,
      reservation: null,
      delivery: null,
    });
  });

  it('shows a move of products with both tables, the first lines and how many there are', () => {
    const shown = row({
      log: { operation: 'move_products', fromCheckout: { table: { originalTable: { id: 't1', name: 'T1', roomId: 'r1' } } }, toCheckout: { table: { originalTable: { id: 't2', roomId: 'r9' } } }, products: ['ignored: the database reduced them'] },
      [MOVED_PRODUCTS_FIELD]: [{ name: { it: 'Pizza' }, qt: 2 }, { name: 'Birra', qt: 'x' }, 'junk', {}],
      [MOVED_PRODUCTS_COUNT_FIELD]: 60,
    });
    assert.deepEqual(shown.move, {
      from: { id: 't1', name: 'T1', roomId: 'r1', roomName: 'Sala' },
      to: { id: 't2', name: null, roomId: 'r9', roomName: null },
      products: [{ name: 'Pizza', quantity: 2 }, { name: 'Birra', quantity: null }, { name: null, quantity: null }, { name: null, quantity: null }],
      productsCount: 60,
    });
    assert.equal(shown.table, null);
    const bare = row({ log: { operation: 'move_products', fromCheckout: 'junk' } });
    assert.deepEqual(bare.move, { from: null, to: null, products: [], productsCount: 0 });
    // The bills of a move are read only for a move, and the lines only when the database computed them as a list.
    assert.equal(row({ log: { operation: 'delete_table', fromCheckout: { table: { originalTable: { id: 't1' } } } } }).move, null);
    assert.deepEqual(row({ log: { operation: 'move_products' }, [MOVED_PRODUCTS_FIELD]: 'x', [MOVED_PRODUCTS_COUNT_FIELD]: 2.5 }).move!.products, []);
  });

  it('shows a change, a reservation, a discount, a delivery and the name of the customer', () => {
    assert.equal(row({ log: { operation: 'quantity_change', modification: 3.5 } }).modification, 3.5);
    assert.equal(row({ log: { operation: 'quantity_change', modification: 'x' } }).modification, null);
    assert.deepEqual(row({ log: { operation: 'table_reservation_delete', checkout: null, reservation: { dateFrom: new Date('2026-12-05T20:00:00.000Z'), seats: '4' } } }).reservation, { dateFrom: '2026-12-05T20:00:00.000Z', seats: 4 });
    assert.deepEqual(row({ log: { reservation: { dateFrom: 'x', seats: 'many' } } }).reservation, { dateFrom: null, seats: null });
    assert.equal(row({ log: { reservation: 'junk' } }).reservation, null);
    const delivered = row({ log: { operation: 'closing_table', checkout: checkout({ delivery: { date: '2026-12-04T19:00:00Z' }, orderingSequentialNumber: '7', customerType: 1, customer: { name: 'Mario', surname: 'Rossi', companyName: 'Acme' } }) } });
    assert.deepEqual([delivered.delivery, delivered.customerName], [{ date: '2026-12-04T19:00:00.000Z', orderNumber: 7 }, 'Mario Rossi']);
    assert.deepEqual(row({ log: { checkout: checkout({ orderingSequentialNumber: 3, delivery: { date: 1_764_844_800_000 } }) } }).delivery, { date: '2025-12-04T10:40:00.000Z', orderNumber: 3 });
    assert.equal(row({ log: { checkout: checkout({ delivery: { date: 9e15 } }) } }).delivery, null);
    assert.equal(row({ log: { checkout: checkout({ customerType: 2, customer: { companyName: 'Acme', name: 'Mario' } }) } }).customerName, 'Acme');
  });

  it('reads whatever the legacy wrote tolerantly: null for what is missing or has the wrong type, never an error', () => {
    const empty = roomsLogRow({ _id: lid(2) }, places, operators);
    assert.deepEqual(empty, {
      id: lid(2).toHexString(), date: null, operation: null, companyId: null, placeId: null, placeName: null, operator: null, table: null, total: null, totalWithoutDiscount: null,
      discountPercentage: null, discountValue: null, customerName: null, product: null, modification: null, message: null, move: null, reservation: null, delivery: null,
    });
    for (const log of ['junk', null, 5, [], { checkout: 'junk', product: 'junk', message: 5, operation: 7 }]) {
      assert.equal(row({ log }).total, null);
      assert.equal(row({ log }).operation, null);
    }
    const odd = row({ userId: 'not an id', placeId: new ObjectId(), companyId: 5, date: 'x', log: { operation: 'Bad Op!', checkout: { table: { status: 'WEIRD', originalTable: 'junk' }, finalTotalCheckout: NaN, discountValue: Infinity }, product: { name: 5, qt: Infinity, price: 'x', sent: null } } });
    assert.deepEqual([odd.operator, odd.placeName, odd.companyId, odd.date, odd.operation, odd.table, odd.total, odd.discountValue], [null, null, null, null, null, null, null, null]);
    assert.deepEqual(odd.product, { name: null, quantity: null, price: null, sent: false });
    assert.equal(row({ log: { operation: 'future_operation' } }).operation, 'future_operation');
    for (const operation of ['x'.repeat(65), 'UPPER', 'a-b', '']) {
      assert.equal(row({ log: { operation } }).operation, null, operation);
    }
    assert.equal(row({ userId: new ObjectId() }).operator!.name, null);
    assert.equal(row({ placeId: p2 }).placeName, null);
    assert.equal(row({ date: 1_764_844_800_000 }).date, '2025-12-04T10:40:00.000Z');
    assert.equal(row({ date: '2026-12-04T10:00:00Z' }).date, '2026-12-04T10:00:00.000Z');
    assert.equal(row({ date: 'x'.repeat(65) }).date, null);
    assert.deepEqual(row({ log: { checkout: { table: { status: 'PAID' } } } }).table, { id: null, name: null, roomId: null, roomName: null, status: 'PAID' });
    assert.deepEqual(row({ placeId: p2, log: { checkout: checkout() } }).table!.roomName, null);
    assert.equal(row({ placeId: null, log: { checkout: checkout() } }).table!.roomName, null);
    assert.equal(row({ log: { checkout: { table: { originalTable: { name: 'T' } } } } }).table!.roomName, null);
  });

  it('cuts the texts and the names to a safe length and never shows a customer in the encrypted format', () => {
    const shown = row({ log: { message: 'm'.repeat(2000), checkout: checkout({ table: { originalTable: { name: 'n'.repeat(500) } }, customerType: 1, customer: { name: ENCRYPTED } }), product: { name: 'p'.repeat(500) } } });
    assert.equal(shown.message!.length, ROOMS_LOG_MAX_MESSAGE_LENGTH);
    assert.equal(shown.table!.name!.length, 200);
    assert.equal(shown.product!.name!.length, 200);
    assert.equal(shown.customerName, null);
    assert.equal(row({ log: { product: { name: { it: 'p'.repeat(500) } } } }).product!.name!.length, 200);
  });

  it('reads the ids of the operators and of the companies of some logs, without repeats and without what is not an id', () => {
    const documents = [{ userId: user, companyId: c1 }, { userId: user.toHexString(), companyId: c1.toHexString() }, { userId: 5, companyId: 'x' }, {}];
    assert.deepEqual(operatorIdsOf(documents), [user]);
    assert.deepEqual(companyIdsOf(documents), [c1]);
  });
});

describe('the CSV of the rooms log', () => {
  const empty: RoomsLogRow = {
    id: 'i', date: null, operation: null, companyId: null, placeId: null, placeName: null, operator: null, table: null, total: null, totalWithoutDiscount: null, discountPercentage: null,
    discountValue: null, customerName: null, product: null, modification: null, message: null, move: null, reservation: null, delivery: null,
  };
  const entry = (row: Partial<RoomsLogRow>, companyName: string | null = null): RoomsLogExportRow => ({ row: { ...empty, ...row }, companyName });
  const line = (row: Partial<RoomsLogRow>, companyName: string | null = null) => csvLines([entry(row, companyName)]);

  it('has the columns of the legacy file and the byte order mark', () => {
    assert.deepEqual([...ROOMS_LOG_CSV_COLUMNS], ['Data', 'Azienda', 'Punto vendita', 'Operatore', 'Evento', 'Sala', 'Tavolo', 'Stato tavolo', 'Dettagli', 'Totale', 'Cliente', 'Motivazione']);
    assert.equal(csvHeader(), `${ROOMS_LOG_CSV_COLUMNS.join(';')}\r\n`);
    assert.equal(CSV_BOM, '﻿');
    assert.deepEqual(Object.keys(ROOMS_LOG_OPERATION_LABELS).sort(), [...ROOMS_LOG_OPERATIONS].sort());
    assert.equal(csvLines([]), '');
    assert.equal(line({}), ';;;;;;;;;;;\r\n');
  });

  it('writes a row of a deleted product with the label of the event and the Italian amount', () => {
    const text = line(
      {
        date: '2026-12-04T10:00:00.000Z', operation: 'delete_product', placeName: 'Locale', operator: { id: 'u', name: 'Anna Verdi' }, message: 'Errore',
        table: { id: 't1', name: 'T1', roomId: 'r1', roomName: 'Sala', status: 'BUSY' }, total: 1234.5, customerName: 'Mario Rossi', product: { name: 'Pizza', quantity: 2, price: 4, sent: true },
      },
      'Azienda Uno',
    );
    assert.equal(text, '2026-12-04T10:00:00.000Z;Azienda Uno;Locale;Anna Verdi;Cancellazione prodotto;Sala;T1;BUSY;Pizza x2 a 4,00, inviato;1234,50;Mario Rossi;Errore\r\n');
    assert.match(line({ operation: 'delete_product', product: { name: null, quantity: null, price: null, sent: false } }), /;\?, non inviato;/);
    assert.match(line({ operation: 'quantity_change', product: { name: 'Birra', quantity: 0.5, price: 3, sent: true }, modification: 1.25 }), /;Birra x0,5 a 3,00 \| Nuovo valore: 1,25;/);
    assert.match(line({ total: -5 }), /;-5,00;;\r\n$/);
  });

  it('writes the event as it is for an operation it has no label for, and nothing for a missing one', () => {
    assert.match(line({ operation: 'future_operation' }), /^;;;;future_operation;/);
    for (const operation of ROOMS_LOG_OPERATIONS) {
      assert.match(line({ operation }), new RegExp(`^;;;;${ROOMS_LOG_OPERATION_LABELS[operation]!};`));
    }
  });

  it('writes a move with the tables, the room of the table it leaves and its lines', () => {
    const move = { from: { id: 't1', name: 'T1', roomId: 'r1', roomName: 'Sala' }, to: { id: 't2', name: null, roomId: null, roomName: null }, products: [{ name: 'Pizza', quantity: 2 }, { name: null, quantity: null }], productsCount: 60 };
    assert.equal(line({ operation: 'move_products', move }), ';;;;Spostamento prodotti;Sala;T1;;Da T1 (Sala) a t2 | Prodotti (60): Pizza x2, ?;;;\r\n');
    assert.match(line({ operation: 'move_products', move: { from: null, to: null, products: [], productsCount: 0 } }), /;Da \? a \?;/);
    // The state is the one of the bill of the operation only.
    assert.match(line({ operation: 'move_products', move, table: { id: null, name: 'X', roomId: null, roomName: null, status: 'FREE' } }), /;;X;FREE;/);
  });

  it('writes the discount, the reservation and the delivery', () => {
    assert.match(line({ discountPercentage: 10, discountValue: 2 }), /;Sconto: 10% 2,00;/);
    assert.match(line({ discountPercentage: 10 }), /;Sconto: 10%;/);
    assert.match(line({ discountValue: 2 }), /;Sconto: 2,00;/);
    assert.match(line({ reservation: { dateFrom: '2026-12-05T20:00:00.000Z', seats: 4 } }), /;Prenotazione: 2026-12-05T20:00:00.000Z, 4 coperti;/);
    assert.match(line({ reservation: { dateFrom: null, seats: null } }), /;Prenotazione: \?;/);
    assert.match(line({ delivery: { date: '2026-12-04T19:00:00.000Z', orderNumber: 7 } }), /;Consegna: 2026-12-04T19:00:00.000Z, ordine 7;/);
    assert.match(line({ delivery: { date: null, orderNumber: null } }), /;Consegna: \?;/);
    assert.match(line({ discountPercentage: 10, delivery: { date: null, orderNumber: 1 } }), /;Sconto: 10% \| Consegna: \?, ordine 1;/);
  });

  it('neutralises what a spreadsheet would run in every text cell, and quotes separators, quotation marks and line breaks', () => {
    const text = line({
      date: '=1', placeName: '+x', operator: { id: 'u', name: '-y' }, customerName: '@SUM(A1)', message: 'a;b "q"\r\nline', product: { name: '=cmd', quantity: null, price: null, sent: false },
      table: { id: 't', name: '\tz', roomId: 'r', roomName: '=room', status: null },
    }, '=company');
    assert.equal(text, `'=1;'=company;'+x;'-y;;'=room;'\tz;;'=cmd;;'@SUM(A1);"a;b ""q""\r\nline"\r\n`);
  });

  it('cuts a long details cell', () => {
    const many = Array.from({ length: 50 }, () => ({ name: 'n'.repeat(200), quantity: 1 }));
    const cell = line({ move: { from: null, to: null, products: many, productsCount: 50 } }).split(';')[8]!;
    assert.equal(cell.length, 2000);
  });
});

describe('the service of the rooms log', () => {
  const principal = principalOf('SA');
  const doc = (n: number, extra: Document = {}): Document => ({ _id: lid(n), placeId: p1, companyId: c1, userId: lid(900), date: new Date(Date.UTC(2026, 11, 1, 10, n)), log: { operation: 'closing_table' }, ...extra });
  interface Calls {
    find: number;
    count: number;
    stream: Array<{ limit: number; batchRows: number }>;
    places: ObjectId[][];
    operators: ObjectId[][];
    companies: ObjectId[][];
    closed: number;
  }
  const make = (documents: Document[], overrides: Partial<RoomsLogRepository> = {}) => {
    const calls: Calls = { find: 0, count: 0, stream: [], places: [], operators: [], companies: [], closed: 0 };
    const repository: RoomsLogRepository = {
      find: async (_principal, _access, _filter, params) => {
        calls.find += 1;
        return documents.slice(0, params.limit + 1);
      },
      count: async (_principal, _access, _filter, cap) => (calls.count += 1, Math.min(documents.length, cap + 1)),
      stream: async function* (_principal, _access, _filter, limit, batchRows) {
        calls.stream.push({ limit, batchRows });
        try {
          const kept = documents.slice(0, limit);
          for (let index = 0; index < kept.length; index += batchRows) {
            yield kept.slice(index, index + batchRows);
          }
        } finally {
          calls.closed += 1;
        }
      },
      places: async (_principal, _access, ids) => (calls.places.push([...ids]), ids.length === 0 ? [] : [{ _id: p1, name: 'Locale', rooms: [] }]),
      operators: async (_principal, _access, ids) => (calls.operators.push([...ids]), new Map(ids.map((id) => [id.toHexString(), 'Anna']))),
      companies: async (_principal, _access, ids) => (calls.companies.push([...ids]), new Map(ids.filter((id) => id.equals(c1)).map((id) => [id.toHexString(), 'Azienda Uno']))),
      ...overrides,
    };
    return { calls, repository };
  };

  it('pages newest first with an id cursor, reading one more than asked and the names of the page only', async () => {
    const { calls, repository } = make([doc(3), doc(2), doc(1)]);
    const service = createRoomsLogService({ repository });
    const access = (await accessFor(principal, principal.groupId!))!;
    const page = await service.list(principal, access, { ...period, limit: 2 });
    assert.deepEqual(page.items.map((row) => [row.id, row.placeName, row.operator?.name]), [[lid(3).toHexString(), 'Locale', 'Anna'], [lid(2).toHexString(), 'Locale', 'Anna']]);
    assert.equal(page.page.limit, 2);
    assert.equal(typeof page.page.next, 'string');
    assert.deepEqual([calls.places.length, calls.operators.length, calls.companies.length], [1, 1, 0]);
    await assert.rejects(service.list(principal, access, { ...period, cursor: 'bad cursor' }), (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR');
  });

  it('reads no names for an empty page', async () => {
    const { calls, repository } = make([]);
    const access = (await accessFor(principal, principal.groupId!))!;
    assert.deepEqual(await createRoomsLogService({ repository }).list(principal, access, period), { items: [], page: { limit: 50, next: null } });
    assert.deepEqual([calls.places, calls.operators], [[[]], [[]]]);
  });

  it('exports in batches, oldest first as the repository gives them, with the company names, asking for every name once for the whole request', async () => {
    const documents = [1, 2, 3, 4, 5].map((n) => doc(n, n === 5 ? { companyId: c2 } : {}));
    const { calls, repository } = make(documents);
    const access = (await accessFor(principal, principal.groupId!))!;
    const exported = await createRoomsLogService({ repository, limits: { maxExportRows: 5, batchRows: 2 } }).export(principal, access, period);
    assert.equal(exported.total, 5);
    assert.deepEqual(calls.stream, [{ limit: 5, batchRows: 2 }]);
    const batches = await Array.fromAsync(exported.batches());
    assert.deepEqual(batches.map((batch) => batch.map(({ row, companyName }) => [row.id, companyName])), [
      [[lid(1).toHexString(), 'Azienda Uno'], [lid(2).toHexString(), 'Azienda Uno']],
      [[lid(3).toHexString(), 'Azienda Uno'], [lid(4).toHexString(), 'Azienda Uno']],
      [[lid(5).toHexString(), null]],
    ]);
    // The place and the operator were asked for once; the company of the last batch is new.
    assert.deepEqual([calls.places.map((ids) => ids.length), calls.operators.map((ids) => ids.length), calls.companies.map((ids) => ids.length)], [[1, 0, 0], [1, 0, 0], [1, 0, 1]]);
    assert.equal(calls.closed, 1);
  });

  it('refuses a result above the limit before reading anything, and gives the company of a log without one as no name', async () => {
    const { calls, repository } = make([doc(1), doc(2), doc(3)]);
    const access = (await accessFor(principal, principal.groupId!))!;
    await assert.rejects(createRoomsLogService({ repository, limits: { maxExportRows: 2 } }).export(principal, access, period), (error: unknown) => error instanceof AppError && error.code === 'PAYLOAD_TOO_LARGE');
    assert.equal(calls.stream.length, 0);
    const lone = make([doc(1, { companyId: null })]);
    const [batch] = await Array.fromAsync((await createRoomsLogService({ repository: lone.repository }).export(principal, access, period)).batches());
    assert.equal(batch![0]!.companyName, null);
    assert.deepEqual([ROOMS_LOG_MAX_EXPORT_ROWS, ROOMS_LOG_EXPORT_BATCH_ROWS], [50_000, 500]);
  });

  it('reads the first batch before it answers, so a failure of the database is an answer, and closes the source when the consumer stops', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const broken = make([], { stream: async function* () { throw new AppError('SERVICE_UNAVAILABLE'); } });
    await assert.rejects(createRoomsLogService({ repository: broken.repository }).export(principal, access, period), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    const { calls, repository } = make([doc(1), doc(2), doc(3)]);
    const exported = await createRoomsLogService({ repository, limits: { batchRows: 1 } }).export(principal, access, period);
    for await (const batch of exported.batches()) {
      assert.equal(batch.length, 1);
      break;
    }
    assert.equal(calls.closed, 1);
    const none = make([]);
    assert.deepEqual(await Array.fromAsync((await createRoomsLogService({ repository: none.repository }).export(principal, access, period)).batches()), []);
  });

  it('closes the source on demand, even when the batches were never started, and only once', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const { calls, repository } = make([doc(1), doc(2)]);
    const exported = await createRoomsLogService({ repository, limits: { batchRows: 1 } }).export(principal, access, period);
    await exported.close();
    await exported.close();
    assert.equal(calls.closed, 1);
    assert.equal((await Array.fromAsync(exported.batches())).length, 1);
    assert.equal(calls.closed, 1);
  });
});

describe('the repository of the rooms log', () => {
  const principal = principalOf('SA');
  const expired = new MongoServerError({ message: 'operation exceeded time limit', code: 50, codeName: 'MaxTimeMSExpired' });
  interface Seen {
    method: string;
    args: unknown[];
  }
  /** A database whose `logs_rooms` and `users` answer from a script and write down what they were asked. */
  function fake(seen: Seen[], behavior: { next?: () => Promise<IteratorResult<Document>>; toArray?: () => Promise<Document[]>; count?: () => Promise<number> } = {}) {
    let closed = 0;
    const cursor = { [Symbol.asyncIterator]: () => ({ next: behavior.next ?? (() => Promise.resolve({ done: true as const, value: undefined })) }), close: () => Promise.resolve(void (closed += 1)), toArray: behavior.toArray ?? (() => Promise.resolve([])) };
    const collection = (name: string) => ({
      aggregate: (...args: unknown[]) => (seen.push({ method: `${name}.aggregate`, args }), cursor),
      countDocuments: (...args: unknown[]) => (seen.push({ method: `${name}.countDocuments`, args }), (behavior.count ?? (() => Promise.resolve(3)))()),
      find: (...args: unknown[]) => (seen.push({ method: `${name}.find`, args }), cursor),
    });
    const databases = { group: () => ({ collection }), common: () => ({ collection }) } as unknown as Databases;
    return { databases, closed: () => closed };
  }

  it('reads the page with the fixed pipeline: match, the sort key, the order, the cut and the allowlist projection, with a time limit', async () => {
    const seen: Seen[] = [];
    const access = (await accessFor(principal, principal.groupId!))!;
    const repository = createRoomsLogRepository(fake(seen).databases);
    await repository.find(principal, access, { a: 1 }, { limit: 3, sort: '-date', q: null, cursor: null });
    assert.equal(seen[0]!.method, 'logs_rooms.aggregate');
    const [pipeline, options] = seen[0]!.args as [Document[], Document];
    assert.deepEqual(pipeline.map((stage) => Object.keys(stage)[0]), ['$match', '$addFields', '$sort', '$limit', '$project']);
    assert.deepEqual(pipeline[0], { $match: { a: 1 } });
    assert.deepEqual(pipeline[3], { $limit: 4 });
    assert.deepEqual(Object.keys(pipeline[4]!['$project']).filter((key) => key.startsWith('log.')).sort(), Object.keys(ROOMS_LOG_PROJECTION).filter((key) => key.startsWith('log.')).sort());
    assert.deepEqual(options, { maxTimeMS: 5000 });
    assert.equal(await repository.count(principal, access, { a: 1 }, 10), 3);
    assert.deepEqual(seen[1]!.args, [{ a: 1 }, { limit: 11, maxTimeMS: 5000 }]);
  });

  it('streams the export through one cursor, oldest first, in batches, with the projection applied after the match, the sort and the limit, and closes the cursor', async () => {
    const seen: Seen[] = [];
    let step = 0;
    let rows = 5;
    const world = fake(seen, { next: () => Promise.resolve(step < rows ? { done: false as const, value: { n: (step += 1) } } : { done: true as const, value: undefined }) });
    const repository = createRoomsLogRepository(world.databases);
    const access = (await accessFor(principal, principal.groupId!))!;
    const batches = await Array.fromAsync(repository.stream(principal, access, { a: 1 }, 100, 2));
    assert.deepEqual(batches, [[{ n: 1 }, { n: 2 }], [{ n: 3 }, { n: 4 }], [{ n: 5 }]]);
    const [pipeline, options] = seen[0]!.args as [Document[], Document];
    assert.deepEqual(pipeline.map((stage) => Object.keys(stage)[0]), ['$match', '$project', '$sort', '$limit']);
    assert.deepEqual([pipeline[2], pipeline[3]], [{ $sort: { date: 1, _id: 1 } }, { $limit: 100 }]);
    assert.deepEqual(Object.keys(pipeline[1]!['$project']).sort(), Object.keys(ROOMS_LOG_PROJECTION).sort());
    assert.deepEqual(options, { batchSize: 2, allowDiskUse: true, maxTimeMS: ROOMS_LOG_EXPORT_MAX_TIME_MS });
    assert.equal(ROOMS_LOG_EXPORT_MAX_TIME_MS, 30_000);
    assert.equal(world.closed(), 1);
    // A result that is an exact multiple of the batch has no last short batch.
    step = 0;
    rows = 4;
    assert.deepEqual((await Array.fromAsync(repository.stream(principal, access, {}, 100, 2))).map((batch) => batch.length), [2, 2]);
    // A consumer that stops early closes the cursor too, and an empty result gives no batch.
    step = 0;
    for await (const batch of repository.stream(principal, access, {}, 100, 2)) {
      assert.equal(batch.length, 2);
      break;
    }
    assert.equal(world.closed(), 3);
    assert.deepEqual(await Array.fromAsync(createRoomsLogRepository(fake([]).databases).stream(principal, access, {}, 10, 2)), []);
  });

  it('answers 503 when a read exceeds its time limit, and lets any other failure through', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const failing = (error: Error) => createRoomsLogRepository(fake([], { next: () => Promise.reject(error), toArray: () => Promise.reject(error), count: () => Promise.reject(error) }).databases);
    const timeout = failing(expired);
    await assert.rejects(timeout.find(principal, access, {}, { limit: 1, sort: '-date', q: null, cursor: null }), { code: 'SERVICE_UNAVAILABLE' });
    await assert.rejects(timeout.count(principal, access, {}, 1), { code: 'SERVICE_UNAVAILABLE' });
    await assert.rejects(Array.fromAsync(timeout.stream(principal, access, {}, 1, 1)), { code: 'SERVICE_UNAVAILABLE' });
    await assert.rejects(timeout.operators(principal, access, [lid(1)]), { code: 'SERVICE_UNAVAILABLE' });
    await assert.rejects(timeout.companies(principal, access, [lid(1)]), { code: 'SERVICE_UNAVAILABLE' });
    await assert.rejects(failing(new Error('network')).count(principal, access, {}, 1), /network/);
  });

  it('reads no operator, place or company for an empty list, and the operators only of the group of the access', async () => {
    const seen: Seen[] = [];
    const access = (await accessFor(principal, principal.groupId!))!;
    const users = [{ _id: lid(1), name: 'Anna', surname: 'Verdi', userName: 'anna' }, { _id: lid(2), userName: 'bruno' }, { _id: lid(3), name: ENCRYPTED }, { _id: lid(4), name: 'Dario' }];
    const repository = createRoomsLogRepository(fake(seen, { toArray: () => Promise.resolve(users) }).databases);
    assert.deepEqual([...(await repository.operators(principal, access, []))], []);
    assert.deepEqual(await repository.places(principal, access, []), []);
    assert.deepEqual([...(await repository.companies(principal, access, []))], []);
    assert.equal(seen.length, 0);
    assert.deepEqual([...(await repository.operators(principal, access, [lid(1), lid(2), lid(3), lid(4)]))], [[lid(1).toHexString(), 'Anna Verdi'], [lid(2).toHexString(), 'bruno'], [lid(4).toHexString(), 'Dario']]);
    const [filter, options] = seen[0]!.args as [Document, Document];
    assert.deepEqual([seen[0]!.method, filter['groupId'], options['limit']], ['users.find', access.groupId, 4]);
    // An access that was not issued to this principal reads nothing.
    const before = seen.length;
    await assert.rejects(repository.operators(principal, { ...access }, [lid(1)]), /verified group access/);
    await assert.rejects(repository.operators(principalOf('SA', { groupId: fixtureId('group', 2) }), access, [lid(1)]), /verified group access/);
    assert.equal(seen.length, before);
  });

  it('reads the names of the companies from the copies of the group, leaving out what is not a name', async () => {
    const access = (await accessFor(principal, principal.groupId!))!;
    const copies = [{ _id: lid(1), name: '  Uno ' }, { _id: lid(2), name: '' }, { _id: lid(3), name: 5 }, { _id: lid(4) }, { _id: lid(5), name: '   ' }, { _id: lid(6), name: 'x'.repeat(300) }];
    const seen: Seen[] = [];
    const found = await createRoomsLogRepository(fake(seen, { toArray: () => Promise.resolve(copies) }).databases).companies(principal, access, [lid(1), lid(2), lid(3), lid(4), lid(5), lid(6)]);
    assert.deepEqual([...found], [[lid(1).toHexString(), 'Uno'], [lid(6).toHexString(), 'x'.repeat(ROOMS_LOG_MAX_NAME_LENGTH)]]);
    assert.equal(seen[0]!.method, 'companies.find');
  });

  it('never writes the collection, names it only here and in the statistics indexes, and imports the read of the rooms of the places and the copies only through group-mirror.ts', async () => {
    const writes = /\.(?:insertOne|insertMany|updateOne|updateMany|replaceOne|deleteOne|deleteMany|findOneAndUpdate|findOneAndReplace|findOneAndDelete|bulkWrite|drop|createIndex|createIndexes|\$out|\$merge)\(/;
    for (const file of await sourceFiles(MODULE)) {
      const text = await readFile(file, 'utf8');
      assert.ok(!writes.test(text) && !/\$out|\$merge/.test(text), relative(SRC, file));
    }
    const namers: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      if (/\.collection(?:<[^>]*>)?\(\s*['"`]logs_rooms['"`]/.test(await readFile(file, 'utf8'))) {
        namers.push(relative(SRC, file));
      }
    }
    assert.deepEqual(namers.sort(), ['modules/rooms-log/rooms-log.repository.ts', 'modules/stats/stats.indexes.ts']);
  });
});

describe('the controller of the rooms log', () => {
  const body = { locals: { auth: principalOf('SA'), groupAccess: {}, input: { query: {} } } };
  /** A response that goes away after its first chunk, as a client that closes the connection. */
  function leavingResponse(): Response {
    const out = new Writable({
      write(_chunk, _encoding, callback) {
        callback();
        this.destroy();
      },
    });
    return Object.assign(out, { ...body, status: () => out, setHeader: () => out }) as unknown as Response;
  }
  const sinkResponse = (): { res: Response; headers: Record<string, string>; chunks: string[] } => {
    const sink = new PassThrough();
    const headers: Record<string, string> = {};
    const chunks: string[] = [];
    sink.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
    return { res: Object.assign(sink, { ...body, status: () => sink, setHeader: (name: string, value: string) => (headers[name] = value) }) as unknown as Response, headers, chunks };
  };
  const row = (): RoomsLogExportRow => ({ row: { id: 'i', date: '2026-12-04T10:00:00.000Z', operation: 'closing_table', companyId: null, placeId: null, placeName: null, operator: null, table: null, total: 1, totalWithoutDiscount: null, discountPercentage: null, discountValue: null, customerName: null, product: null, modification: null, message: null, move: null, reservation: null, delivery: null }, companyName: null });
  const noRows = { list: async () => ({ items: [], page: { limit: 1, next: null } }), export: async () => ({ total: 0, close: async () => undefined, batches: async function* () {} }) };

  it('answers the list with the envelope of the lists', async () => {
    let sent: unknown;
    const res = { ...body, status: () => ({ json: (value: unknown) => (sent = value) }) } as unknown as Response;
    await createRoomsLogController({ ...noRows, list: async () => ({ items: [row().row], page: { limit: 7, next: 'n' } }) }, () => 0).list({} as never, res, () => undefined);
    assert.deepEqual(sent, { data: [row().row], page: { limit: 7, next: 'n' } });
  });

  it('streams the file with its headers, the byte order mark, the header line and the rows, and names it by date', async () => {
    const { res, headers, chunks } = sinkResponse();
    const controller = createRoomsLogController({ ...noRows, export: async () => ({ total: 2, close: async () => undefined, batches: async function* () { yield [row()]; yield [row()]; } }) }, () => Date.UTC(2026, 11, 4, 23, 0));
    await controller.csv({} as never, res, () => undefined);
    assert.deepEqual(headers, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="registro-sale-2026-12-04.csv"', 'Cache-Control': 'no-store' });
    assert.equal(chunks.join(''), `${CSV_BOM}${csvHeader()}${csvLines([row()])}${csvLines([row()])}`);
    assert.equal(roomsLogFileName(new Date(Date.UTC(2026, 10, 17, 23, 0, 0))), 'registro-sale-2026-11-17.csv');
  });

  it('stops quietly when the client goes away, and lets any other failure through', async () => {
    const controller = createRoomsLogController({ ...noRows, export: async () => ({ total: 2, close: async () => undefined, batches: async function* () { yield [row()]; yield [row()]; } }) }, () => 0);
    await controller.csv({} as never, leavingResponse(), () => undefined);
    const failing = createRoomsLogController({ ...noRows, export: async () => ({ total: 1, close: async () => undefined, batches: async function* () { throw new Error('database down'); } }) }, () => 0);
    await assert.rejects(failing.csv({} as never, sinkResponse().res, () => undefined) as Promise<void>, /database down/);
  });

  it('closes the source at the end of the file, on a failure and on a stop, and never writes to a client that left before the first byte', async () => {
    let closed = 0;
    const exporting = (batches: () => AsyncGenerator<RoomsLogExportRow[]>) => ({ ...noRows, export: async () => ({ total: 1, close: async () => void (closed += 1), batches }) });
    await createRoomsLogController(exporting(async function* () { yield [row()]; }), () => 0).csv({} as never, sinkResponse().res, () => undefined);
    assert.equal(closed, 1);
    await assert.rejects(createRoomsLogController(exporting(async function* () { throw new Error('database down'); }), () => 0).csv({} as never, sinkResponse().res, () => undefined) as Promise<void>, /database down/);
    assert.equal(closed, 2);
    await createRoomsLogController(exporting(async function* () { yield [row()]; yield [row()]; }), () => 0).csv({} as never, leavingResponse(), () => undefined);
    assert.equal(closed, 3);
    // The client closed while the first batch was being read: no header, no byte, the source is closed, no error.
    const gone = sinkResponse();
    gone.res.destroy();
    let started = false;
    await createRoomsLogController(exporting(async function* () { started = true; yield [row()]; }), () => 0).csv({} as never, gone.res, () => undefined);
    assert.deepEqual([closed, started, gone.headers, gone.chunks], [4, false, {}, []]);
  });

  it('treats a response that cannot be piped to as a client that went away', async () => {
    const res = sinkResponse();
    let closed = 0;
    const pipeFailure = Object.assign(new Error('Cannot pipe, not readable'), { code: 'ERR_STREAM_UNABLE_TO_PIPE' });
    const controller = createRoomsLogController({ ...noRows, export: async () => ({ total: 1, close: async () => void (closed += 1), batches: async function* () { throw pipeFailure; } }) }, () => 0);
    await controller.csv({} as never, res.res, () => undefined);
    assert.equal(closed, 1);
  });

  it('allows one export at a time to a user, and frees the place when it ends or fails', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createRoomsLogController({ ...noRows, export: async () => ({ total: 1, close: async () => undefined, batches: async function* () { await gate; yield []; } }) }, () => 0);
    const first = slow.csv({} as never, sinkResponse().res, () => undefined) as Promise<void>;
    await assert.rejects(slow.csv({} as never, sinkResponse().res, () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    await (slow.csv({} as never, sinkResponse().res, () => undefined) as Promise<void>);
  });

  it('streams the same table as an XLSX, named by date, with the total as a number, and closes the source', async () => {
    let closed = 0;
    const { res, headers, bytes } = exportSink(body.locals);
    const controller = createRoomsLogController({ ...noRows, export: async () => ({ total: 1, close: async () => void (closed += 1), batches: async function* () { yield [row()]; } }) }, () => Date.UTC(2026, 11, 4, 23, 0));
    await controller.xlsx({} as never, res, () => undefined);
    assert.deepEqual([headers['Content-Disposition'], closed], ['attachment; filename="registro-sale-2026-12-04.xlsx"', 1]);
    assert.equal(roomsLogBaseName(new Date(Date.UTC(2026, 10, 17, 23, 0, 0))), 'registro-sale-2026-11-17');
    const sheet = sheetsOf(bytes(), ['Registro sale'])['Registro sale']!;
    assert.deepEqual([sheet.length, sheet[0]![0], sheet[1]![0], sheet[1]![9]], [2, 'Data', '2026-12-04T10:00:00.000Z', 1]);
    assert.deepEqual(roomsLogRows([row()])[0]!.slice(9, 10), [1]);
    assert.equal(roomsLogRows([{ ...row(), row: { ...row().row, total: null } }])[0]![9], '');
  });

  it('shares the one-at-a-time gate between the CSV and the XLSX, treats a client that left or cannot be piped to as gone, and lets a failure through', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = createRoomsLogController({ ...noRows, export: async () => ({ total: 1, close: async () => undefined, batches: async function* () { await gate; yield []; } }) }, () => 0);
    const first = slow.csv({} as never, sinkResponse().res, () => undefined) as Promise<void>;
    await assert.rejects(slow.xlsx({} as never, exportSink(body.locals).res, () => undefined) as Promise<void>, (error: unknown) => error instanceof AppError && error.code === 'RATE_LIMITED');
    release();
    await first;
    let closed = 0;
    const exporting = (batches: () => AsyncGenerator<RoomsLogExportRow[]>) => createRoomsLogController({ ...noRows, export: async () => ({ total: 1, close: async () => void (closed += 1), batches }) }, () => 0);
    await exporting(async function* () { yield [row()]; yield [row()]; }).xlsx({} as never, leavingResponse(), () => undefined);
    const gone = sinkResponse();
    gone.res.destroy();
    await exporting(async function* () { yield [row()]; }).xlsx({} as never, gone.res, () => undefined);
    await exporting(async function* () { throw Object.assign(new Error('Cannot pipe'), { code: 'ERR_STREAM_UNABLE_TO_PIPE' }); }).xlsx({} as never, exportSink(body.locals).res, () => undefined);
    await assert.rejects(exporting(async function* () { throw new Error('database down'); }).xlsx({} as never, exportSink(body.locals).res, () => undefined) as Promise<void>, /database down/);
    assert.equal(closed, 4);
  });

  it('stops an export that takes longer than its limit', async () => {
    const stuck = createRoomsLogController({ ...noRows, export: async () => ({ total: 1, close: async () => undefined, batches: async function* () { await new Promise((resolve) => setTimeout(resolve, 200)); } }) }, () => 0, 20);
    await assert.rejects(stuck.csv({} as never, sinkResponse().res, () => undefined) as Promise<void>, (error: unknown) => (error as Error).name === 'TimeoutError' || (error as Error).name === 'AbortError');
  });
});
