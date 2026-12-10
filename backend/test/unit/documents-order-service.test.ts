import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { createDocumentsOrderService } from '../../src/modules/documents/documents.order.service.ts';
import type { DocumentsOrderDeps } from '../../src/modules/documents/documents.order.service.ts';
import type { DocumentsWriteRepository } from '../../src/modules/documents/documents.write.repository.ts';
import type { StockService } from '../../src/modules/stock/stock.service.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

/** The pieces of the actions of a supplier order (step DOC8a) that the HTTP tests cannot reach: the writes that lose a race, the failures after a commit, the documents of the legacy with odd data and the checks that the routes already made. */
const group = fixtureId('group', 1);
let ctx: TestDatabases;
before(async () => {
  ctx = await openTestDatabases();
});
after(async () => ctx.cleanup());

const principal = () => principalOf('SA', { groupId: group });
const at = new Date('2026-12-04T10:00:00Z');
const client = (ip: string | null) => ({ requestId: 'r', ip, userAgent: null });
const product = new ObjectId();
const storage = new ObjectId();
const place = new ObjectId();
const rules = [{ id: 'l1', type: 'L', quantity: '+' }];
const precondition = (error: unknown) => error instanceof AppError && error.code === 'PRECONDITION_FAILED';
const code = (expected: string) => (error: unknown) => error instanceof AppError && error.code === expected;

const order = (extra: Document = {}): Document => ({
  _id: new ObjectId(),
  type: 'order',
  companyId: new ObjectId(),
  placeId: place,
  number: 3,
  prefixSuffix: '',
  date: at,
  records: [{ _id: product, code: 'A-1', qt: 4 }],
  ...extra,
});

const fixture = (stored: Document, repository: Partial<DocumentsWriteRepository>, extra: Partial<DocumentsOrderDeps> = {}, stock: Partial<StockService> = {}) => {
  const logs = memoryLogger();
  const log = memoryActivityLog();
  const reconciled: unknown[] = [];
  const service = createDocumentsOrderService({
    databases: ctx.databases as Databases,
    reader: { versioned: async () => ({ document: stored, detail: {} as never, etag: 'W/"t"' }) },
    source: { findProducts: async () => [], findStorages: async () => ({ all: [storage], cash: storage }), findContact: async () => ({}) },
    stock: { ensureIndex: async () => undefined, setup: async () => ({ enabled: true, rules }) },
    warehouseIndexes: { ensure: async () => undefined },
    stockOver: () =>
      ({
        hasDocumentMovements: async () => false,
        reconcileOrigin: async (_p: unknown, _a: unknown, _o: unknown, target: unknown) => {
          reconciled.push(target);
          return { movementIds: [new ObjectId()], anomalies: [{ code: 'productMissing', productId: 'p' }] };
        },
        ...stock,
      }) as never,
    activityLog: log,
    logger: logs.logger,
    now: () => at.getTime(),
    repositoryOver: () => repository as DocumentsWriteRepository,
    ...extra,
  });
  return { service, logs, log, reconciled };
};

describe('the export of a supplier order when the write loses a race', () => {
  it('answers 412 and leaves the order unmarked when it changed between the read and the mark', async () => {
    const access = (await accessFor(principal(), group))!;
    await assert.rejects(fixture(order(), { update: async () => false }).service.logistaExport(principal(), access, new ObjectId(), client(null)), precondition);
  });

  it('does not write the mark of an order that is marked already, and names the file after a number that is a number', async () => {
    const access = (await accessFor(principal(), group))!;
    const { service, log } = fixture(order({ downloaded: true, number: 7, company: { invoicesPS: 'suffix' } }), { update: async () => Promise.reject(new Error('never written')) });
    const file = await service.logistaExport(principal(), access, new ObjectId(), client('10.0.0.1'));
    assert.deepEqual([file.fileName, file.skipped, file.etag, log.entries[0]!.ip, log.entries[0]!.metadata], ['order_7.xlsx', [], 'W/"t"', '10.0.0.1', { documentType: 'order', number: '7', lines: 1, skipped: 0 }]);
    const odd = await fixture(order({ downloaded: true, number: 'x' }), {}).service.logistaExport(principal(), access, new ObjectId(), client(null));
    assert.equal(odd.fileName, 'order.xlsx');
  });

  it('logs and goes on when the activity log cannot be built', async () => {
    const access = (await accessFor(principal(), group))!;
    const { service, logs } = fixture(order({ _id: 'not an id', downloaded: true }), {});
    assert.equal((await service.logistaExport(principal(), access, new ObjectId(), client(null))).fileName, 'order_3.xlsx');
    assert.equal(logs.events.filter((event) => JSON.stringify(event).includes('recording the activity of a document failed')).length, 1);
  });
});

describe('the load of a supplier order', () => {
  const tag = 't';

  it('answers 403 when the group turned the module off after the route checked it', async () => {
    const access = (await accessFor(principal(), group))!;
    const off = { stock: { ensureIndex: async () => undefined, setup: async () => ({ enabled: false, rules }) } };
    await assert.rejects(fixture(order(), {}, off).service.stockLoad(principal(), access, new ObjectId(), {}, tag, client(null)), code('FEATURE_DISABLED'));
  });

  it('answers 409 for an order that has no company or no point of sale, and 412 for a tag that is not the current one', async () => {
    const access = (await accessFor(principal(), group))!;
    for (const [extra, field] of [[{ companyId: null }, 'companyId'], [{ placeId: 'x' }, 'placeId']] as const) {
      await assert.rejects(fixture(order(extra), {}).service.stockLoad(principal(), access, new ObjectId(), {}, tag, client(null)), (error: unknown) => error instanceof AppError && error.code === 'CONFLICT' && JSON.stringify(error.details) === JSON.stringify([{ field, issue: 'missing' }]));
    }
    await assert.rejects(fixture(order(), {}).service.stockLoad(principal(), access, new ObjectId(), {}, 'other', client(null)), precondition);
  });

  it('loads in the unit of the line, with the rule and the warehouse it finds, and keeps what the stock found wrong; the date of an order that is not a date is the day of the load', async () => {
    const access = (await accessFor(principal(), group))!;
    const written: Document[] = [];
    const { service, reconciled, log } = fixture(order({ date: 'last week', storageId: storage, floodCloud: { revision: 2, operations: [], anomalies: [], warehouseRuleId: 'l1' } }), { update: async (_p, _a, _id, _guard, set) => (written.push(set), true) });
    await service.stockLoad(principal(), access, new ObjectId(), {}, tag, client('10.0.0.1'));
    const target = reconciled[0] as Document;
    assert.deepEqual([target['reference'], target['storageId'], target['ruleId'], target['load'], target['unload'], target['date']], [{ type: 'order', date: at, number: '3' }, storage, 'l1', [{ productId: product.toHexString(), quantity: 4, unit: 'sale' }], [], at]);
    assert.deepEqual([written[0]!['movementCreated'], written[0]!['floodCloud'].anomalies.map((anomaly: Document) => [anomaly['operation'], anomaly['source'], anomaly['code']])], [true, [['stockLoad', 'stock', 'productMissing']]]);
    assert.deepEqual([log.entries[0]!.ip, log.entries[0]!.metadata], ['10.0.0.1', { documentType: 'order', number: '3', movements: 1, lines: 1 }]);
  });

  it('asks for the indexes of the warehouse before the load, outside the transaction and without waiting for them', async () => {
    const access = (await accessFor(principal(), group))!;
    const trail: string[] = [];
    // The guard never answers: a load that waited for it would never end.
    const { service } = fixture(order(), { update: async () => true }, { warehouseIndexes: { ensure: (_principal, asked) => (trail.push(`indexes:${String(asked === access)}`), new Promise<void>(() => undefined)) }, stock: { ensureIndex: async () => void trail.push('stockIndex'), setup: async () => ({ enabled: true, rules }) } });
    await service.stockLoad(principal(), access, new ObjectId(), {}, tag, client(null));
    assert.deepEqual(trail, ['indexes:true', 'stockIndex']);
  });

  it('carries the supplier of the order only when it is a contact of the group', async () => {
    const access = (await accessFor(principal(), group))!;
    const supplier = new ObjectId();
    const supplierOf = async (counterpart: unknown, found: boolean): Promise<unknown> => {
      const { service, reconciled } = fixture(order({ counterpart }), { update: async () => true }, { source: { findProducts: async () => [], findStorages: async () => ({ all: [storage], cash: storage }), findContact: async () => (found ? {} : null) } });
      await service.stockLoad(principal(), access, new ObjectId(), {}, tag, client(null));
      return (reconciled[0] as Document)['supplierId'];
    };
    assert.deepEqual(await supplierOf({ _id: supplier }, true), supplier);
    assert.equal(await supplierOf({ _id: supplier }, false), undefined);
    assert.equal(await supplierOf({ _id: 'null' }, true), undefined);
    assert.equal(await supplierOf(undefined, true), undefined);
  });

  it('prints an empty number for an order of the legacy that has none', async () => {
    const access = (await accessFor(principal(), group))!;
    const { service, reconciled } = fixture(order({ number: null }), { update: async () => true });
    await service.stockLoad(principal(), access, new ObjectId(), {}, tag, client(null));
    assert.equal(((reconciled[0] as Document)['reference'] as Document)['number'], '');
  });

  it('answers 412 when the mark is lost to a concurrent change, so the transaction undoes the movements', async () => {
    const access = (await accessFor(principal(), group))!;
    await assert.rejects(fixture(order(), { update: async () => false }).service.stockLoad(principal(), access, new ObjectId(), {}, tag, client(null)), precondition);
  });

  it('prefers the rule of the order, then the default rule for suppliers, then a rule for suppliers, then the default load rule, then the first one', async () => {
    const access = (await accessFor(principal(), group))!;
    const choose = async (all: Document[], stored: unknown): Promise<unknown> => {
      const { service, reconciled } = fixture(order({ floodCloud: { warehouseRuleId: stored } }), { update: async () => true }, { stock: { ensureIndex: async () => undefined, setup: async () => ({ enabled: true, rules: all }) } });
      await service.stockLoad(principal(), access, new ObjectId(), {}, tag, client(null));
      return (reconciled[0] as Document)['ruleId'];
    };
    const load = (id: string, extra: Document = {}): Document => ({ id, type: 'L', quantity: '+', ...extra });
    assert.equal(await choose([load('a'), load('own'), load('s', { counterpart: 'suppliers', default: true })], 'own'), 'own');
    assert.equal(await choose([load('a', { default: true }), load('s1', { counterpart: 'suppliers' }), load('s2', { counterpart: 'suppliers', default: true })], null), 's2');
    assert.equal(await choose([load('a', { default: true }), load('s1', { counterpart: 'suppliers' })], 'gone'), 's1');
    assert.equal(await choose([load('a'), load('d', { default: true }), { id: 'x', type: 'L', quantity: '-', default: true }], undefined), 'd');
    assert.equal(await choose([load('a'), load('b')], undefined), 'a');
  });
});
