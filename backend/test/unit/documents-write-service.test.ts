import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { DOCUMENTS_OWNED_FIELDS } from '../../src/db/collections.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { anomaliesOf, changedFieldsOf, documentFields, floodCloudOf, stockTargetOf } from '../../src/modules/documents/documents.write.build.ts';
import type { DocumentOperation } from '../../src/modules/documents/documents.write.build.ts';
import type { PreparedDocument } from '../../src/modules/documents/documents.prepare.ts';
import { createDocumentsSourceRepository } from '../../src/modules/documents/documents.source.repository.ts';
import { createDocumentsWriteRepository } from '../../src/modules/documents/documents.write.repository.ts';
import type { DocumentsWriteRepository } from '../../src/modules/documents/documents.write.repository.ts';
import { createDocumentsWriteService } from '../../src/modules/documents/documents.write.service.ts';
import type { DocumentsWriteDeps } from '../../src/modules/documents/documents.write.service.ts';
import type { DocumentBody } from '../../src/modules/documents/documents.write.schemas.ts';
import { requireContentIfMatch } from '../../src/shared/http/if-match.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

/** The pieces of the writes of the documents (step DOC3b) that the HTTP tests cannot reach: what the builder does with odd inputs, the refusal of a field the module does not own, and the losses of a race and the failures after a commit in the service. */
const group = fixtureId('group', 1);
let ctx: TestDatabases;
before(async () => {
  ctx = await openTestDatabases();
});
after(async () => ctx.cleanup());

const principal = () => principalOf('SA', { groupId: group });
const at = new Date('2026-12-03T10:00:00Z');
const operation = (kind: DocumentOperation['kind']): DocumentOperation => ({ kind, at, by: { kind: 'user', userId: principal().userId } });

describe('the builders', () => {
  it('maps the anomalies of the sources, keeping a product and a type only when there are', () => {
    assert.deepEqual(anomaliesOf('create', at, 'numbering', [{ code: 'timezoneInvalid' }]), [{ at, operation: 'create', source: 'numbering', code: 'timezoneInvalid' }]);
    assert.deepEqual(anomaliesOf('update', at, 'stock', [{ code: 'ruleMissing', productId: 'p', type: 'D' } as never]), [{ at, operation: 'update', source: 'stock', code: 'ruleMissing', productId: 'p', type: 'D' }]);
  });

  it('gives a document of the legacy a container created by the legacy, keeps the one it has, and keeps at most a few operations', () => {
    const fresh = floodCloudOf(undefined, operation('create'), [], null);
    assert.deepEqual([fresh['revision'], fresh['createdBy'], fresh['warehouseRuleId']], [1, { kind: 'user', userId: principal().userId }, null]);
    const legacy = floodCloudOf(undefined, operation('update'), [], undefined);
    assert.deepEqual([legacy['revision'], legacy['createdBy'], 'warehouseRuleId' in legacy], [1, { kind: 'legacy' }, false]);
    let cloud: Document = fresh;
    for (let index = 0; index < 260; index += 1) {
      cloud = floodCloudOf(cloud, operation('update'), [], undefined);
    }
    assert.deepEqual([(cloud['operations'] as unknown[]).length, cloud['revision']], [200, 261]);
    assert.deepEqual(floodCloudOf({ revision: 'x' }, operation('update'), [], undefined)['revision'], 1);
  });

  it('names the fields that changed, grouping the totals, and nothing of their values', () => {
    const stored = { note: 'a', records: [1], total: 1, totalTax: 1, XML: { a: 1, b: 2 }, counterpart: { x: 1 } };
    assert.deepEqual(changedFieldsOf(stored, { note: 'a', records: [1], total: 1, XML: { b: 2, a: 1 } }), []);
    // A document written before the empty customer and the payment block were always there is the same as one that has them.
    const skeleton = { FatturaElettronicaBody: { DatiPagamento: { CondizioniPagamento: null, DettaglioPagamento: [] } } };
    assert.deepEqual(changedFieldsOf({ counterpart: null, XML: null }, { counterpart: {}, XML: skeleton }), []);
    assert.deepEqual(changedFieldsOf({ counterpart: {}, XML: skeleton }, { counterpart: null, XML: null }), []);
    assert.deepEqual(changedFieldsOf({ XML: [] }, { XML: skeleton }), []);
    assert.deepEqual(changedFieldsOf({ counterpart: 'x', XML: [] }, { counterpart: { _id: 1 }, XML: { FatturaElettronicaBody: { DatiGenerali: { a: 1 } } } }).sort(), ['blocks', 'contact']);
    assert.deepEqual(changedFieldsOf(stored, { note: 'b', records: [2], total: 2, totalTax: 2, XML: { a: 2 }, counterpart: null, date: at }).sort(), ['blocks', 'contact', 'date', 'lines', 'note', 'totals']);
  });

  it('writes no warehouse field for a type that has none, a missing customer type as null, and a stock target without a storage or a rule when none was chosen', () => {
    const prepared = { company: {}, counterpart: null, customerType: null, calculated: { totals: {}, lines: [] }, xml: null, warehouse: { storageId: null, ruleId: null } } as unknown as PreparedDocument;
    const body = { type: 'estimate', date: at, placeId: new ObjectId(), companyId: new ObjectId() } as unknown as DocumentBody;
    const fields = documentFields(body, prepared, undefined);
    const withLines = { ...prepared, calculated: { totals: {}, lines: [{ product: null, quantity: 1 }, { product: { id: new ObjectId() }, quantity: 2 }] } } as unknown as PreparedDocument;
    assert.deepEqual(['storageId' in fields, 'status' in fields, fields['customerType']], [false, false, null]);
    // No customer is an empty object and no blocks is the empty payment block: the legacy reads both with no guard.
    assert.deepEqual([fields['counterpart'], fields['XML']], [{}, { FatturaElettronicaBody: { DatiPagamento: { CondizioniPagamento: null, DettaglioPagamento: [] } } }]);
    const filled = documentFields(body, { ...prepared, counterpart: { _id: 1 }, xml: { FatturaElettronicaBody: { DatiPagamento: { CondizioniPagamento: 'TP02' }, DatiGenerali: { a: 1 } } } } as unknown as PreparedDocument, undefined);
    assert.deepEqual([filled['counterpart'], filled['XML']], [{ _id: 1 }, { FatturaElettronicaBody: { DatiPagamento: { CondizioniPagamento: 'TP02', DettaglioPagamento: [] }, DatiGenerali: { a: 1 } } }]);
    const target = stockTargetOf({ ...body, type: 'delivery' } as DocumentBody, withLines, '7');
    assert.deepEqual([target.unload.length, 'storageId' in target, 'ruleId' in target, target.reference], [1, false, false, { type: 'delivery', date: at, number: '7' }]);
    assert.equal(documentFields({ ...body, type: 'delivery' } as DocumentBody, prepared, undefined)['storageId'], null);
  });
});

describe('the storages of a point of sale', () => {
  it('lists the storages that have an id and the cash ones among them, and nothing for a place without storages', async () => {
    const access = (await accessFor(principal(), group))!;
    const cash = new ObjectId();
    const plain = new ObjectId();
    let place: Document | null = { storages: [{ id: cash, cash: true }, { id: plain, cash: false }, { id: 'not an id', cash: true }, { cash: true }, 'text'] };
    const databases = { common: () => ({ collection: () => ({ findOne: async () => place }) }) } as unknown as Databases;
    const source = createDocumentsSourceRepository(databases);
    assert.deepEqual(await source.findStorages(principal(), access, new ObjectId()), { all: [cash, plain], cash });
    place = { storages: 'none' };
    assert.deepEqual(await source.findStorages(principal(), access, new ObjectId()), { all: [], cash: null });
    place = null;
    assert.deepEqual(await source.findStorages(principal(), access, new ObjectId()), { all: [], cash: null });
  });
});

describe('the repository', () => {
  it('refuses a field it does not own, and matches a document of the legacy that has no date of update or revision', async () => {
    const repository = createDocumentsWriteRepository(ctx.databases);
    const access = (await accessFor(principal(), group))!;
    assert.ok(!DOCUMENTS_OWNED_FIELDS.includes('legacySecret'));
    await assert.rejects(repository.insert(principal(), access, { legacySecret: 1 }), /does not own the field legacySecret/);
    await assert.rejects(repository.update(principal(), access, new ObjectId(), { updateDate: undefined, revision: undefined }, { 'legacySecret.deep': 1 }), /does not own/);
    const id = new ObjectId();
    await ctx.databases.group(group, 'cluster0').collection('documents').insertOne({ _id: id, type: 'estimate' });
    assert.equal(await repository.update(principal(), access, id, { updateDate: undefined, revision: undefined }, { note: 'x' }), true);
    assert.equal(await repository.update(principal(), access, id, { updateDate: at, revision: 1 }, { note: 'y' }), false);
    assert.equal(await repository.remove(principal(), access, id, { updateDate: at, revision: 1 }), false);
    assert.equal(await repository.remove(principal(), access, id, { updateDate: undefined, revision: undefined }), true);
  });
});

describe('the strong or weak tag of If-Match', () => {
  it('accepts both forms of a content tag and refuses the rest', () => {
    const tag = 'a'.repeat(43);
    const run = (header: string | undefined) => {
      const res = { locals: {} as Record<string, unknown> };
      try {
        requireContentIfMatch({ get: () => header } as never, res as never, () => undefined);
        return [null, res.locals['ifMatch']];
      } catch (error) {
        return [error instanceof AppError ? error.code : error, undefined];
      }
    };
    assert.deepEqual(run(`W/"${tag}"`), [null, tag]);
    assert.deepEqual(run(`"${tag}"`), [null, tag]);
    assert.deepEqual(run(undefined)[0], 'VALIDATION_ERROR');
    assert.deepEqual(run('"short"')[0], 'VALIDATION_ERROR');
  });
});

describe('the service when the write loses a race or what follows the commit fails', () => {
  const body = { type: 'estimate', companyId: new ObjectId(), placeId: new ObjectId(), date: at, lines: [] } as unknown as DocumentBody;
  const client = (ip: string | null) => ({ requestId: 'r', ip, userAgent: null });
  const fixture = (stored: Document, repository: Partial<DocumentsWriteRepository>, extra: Partial<DocumentsWriteDeps> = {}) => {
    const logs = memoryLogger();
    const log = memoryActivityLog();
    const service = createDocumentsWriteService({
      databases: ctx.databases as Databases,
      preparer: { prepare: async () => ({ company: {}, warehouse: null, moment: { day: '2027-01-01', year: 2027, timeZone: 'Europe/Rome' } }) as unknown as PreparedDocument, prepareCredit: async () => Promise.reject(new Error('not used')) },
      credit: { create: async () => ({ created: true, id: new ObjectId(), creditNote: {} as never }), revise: async () => undefined },
      reader: { versioned: async () => ({ document: stored, detail: {} as never, etag: 'W/"t"' }) },
      invoices: { create: async () => ({ created: true, id: new ObjectId() }) },
      send: { revise: async () => undefined },
      sources: { resolve: async () => null },
      numbering: { ensureIndexes: async () => undefined, dateOf: async () => ({ day: '2026-12-03', year: 2026, timeZone: 'Europe/Rome' }) },
      numberingOver: () => ({}) as never,
      stock: { ensureIndex: async () => undefined },
      warehouseIndexes: { ensure: async () => undefined },
      stockOver: () => ({ reconcileOrigin: async () => ({ anomalies: [] }) }) as never,
      activityLog: log,
      logger: logs.logger,
      now: () => at.getTime(),
      repositoryOver: () => repository as DocumentsWriteRepository,
      ...extra,
    });
    return { service, logs, log };
  };
  const stored = (extra: Document = {}): Document => ({ _id: new ObjectId(), type: 'estimate', number: 1, prefixSuffix: '', ...extra });

  it('answers 503 when the indexes of the numbering are not available', async () => {
    const { service, logs } = fixture(stored(), {}, { numbering: { ensureIndexes: async () => Promise.reject(new Error('no index')), dateOf: async () => ({ day: '', year: 2026, timeZone: '' }) } });
    const access = (await accessFor(principal(), group))!;
    await assert.rejects(service.create(principal(), access, body, client(null), randomUUID()), (error: unknown) => error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 1);
  });

  it('asks for the indexes of the warehouse before the change and the deletion of a document, never for a creation, outside the transaction and without waiting for them', async () => {
    const access = (await accessFor(principal(), group))!;
    const trail: string[] = [];
    // The guard never answers: an operation that waited for it would never end.
    const tracing = (found: Document) =>
      fixture(found, { remove: async () => true, update: async () => true, insert: async () => undefined } as never, {
        warehouseIndexes: { ensure: (_principal, asked) => (trail.push(`indexes:${String(asked === access)}`), new Promise<void>(() => undefined)) },
        stockOver: () => (trail.push('stock'), { hasDocumentMovements: async () => false, legacyDocumentBaseline: async () => [], reconcileOrigin: async () => ({ movementIds: [], anomalies: [] }) }) as never,
      });
    // What follows the request for the indexes is not what this test is about (the fakes of the fixture do not write a document): only the request and its place are.
    await tracing(stored({ companyId: body.companyId })).service.replace(principal(), access, new ObjectId(), body as never, 't', client(null)).catch(() => undefined);
    assert.deepEqual(trail.filter((entry) => entry.startsWith('indexes')), ['indexes:true']);
    trail.length = 0;
    // A supplier order: the movements of its load are looked for right after the indexes are asked for.
    await tracing({ ...stored({ companyId: body.companyId }), type: 'order' }).service.replace(principal(), access, new ObjectId(), { ...body, type: 'order' } as never, 't', client(null)).catch(() => undefined);
    assert.deepEqual(trail.slice(0, 2), ['indexes:true', 'stock']);
    trail.length = 0;
    await tracing(stored({ type: 'delivery' })).service.remove(principal(), access, new ObjectId(), 't', client(null));
    assert.deepEqual(trail, ['indexes:true', 'stock']);
    trail.length = 0;
    await tracing(stored()).service.create(principal(), access, body, client(null), randomUUID()).catch(() => undefined);
    assert.deepEqual(trail.filter((entry) => entry.startsWith('indexes')), []);
  });

  it('answers 409 for a document of a type that is not written by hand, a fiscal one or a manual one', async () => {
    const access = (await accessFor(principal(), group))!;
    await assert.rejects(fixture({ _id: new ObjectId(), type: 'quote' }, {}).service.replace(principal(), access, new ObjectId(), body as never, 't', client(null)), (error: unknown) => error instanceof AppError && error.code === 'CONFLICT');
  });

  it('answers 412 when the document changed between the read and the delete or the reset, and the write is lost', async () => {
    const access = (await accessFor(principal(), group))!;
    const lost = { remove: async () => false, update: async () => false };
    const precondition = (error: unknown) => error instanceof AppError && error.code === 'PRECONDITION_FAILED';
    await assert.rejects(fixture(stored(), lost).service.remove(principal(), access, new ObjectId(), 't', client(null)), precondition);
    await assert.rejects(fixture(stored({ type: 'delivery', status: 'invoiced' }), lost).service.resetInvoicing(principal(), access, new ObjectId(), 't', client(null)), precondition);
  });

  it('answers 409 when a supplier order is replaced after its goods were loaded, by the flag or by a movement', async () => {
    const access = (await accessFor(principal(), group))!;
    const loaded = (error: unknown) => error instanceof AppError && error.code === 'CONFLICT' && JSON.stringify(error.details) === JSON.stringify([{ field: 'movementCreated', issue: 'loaded' }]);
    const orderBody = { ...body, type: 'order' } as never;
    const found = { type: 'order', companyId: body.companyId };
    await assert.rejects(fixture({ ...found, movementCreated: true }, {}).service.replace(principal(), access, new ObjectId(), orderBody, 't', client(null)), loaded);
    const moved = fixture(found, {}, { stockOver: () => ({ hasDocumentMovements: async () => true }) as never });
    await assert.rejects(moved.service.replace(principal(), access, new ObjectId(), orderBody, 't', client(null)), loaded);
  });

  it('logs and goes on when the activity log of a document cannot be built, with or without an address', async () => {
    const access = (await accessFor(principal(), group))!;
    for (const ip of [null, '10.0.0.1']) {
      const { service, logs } = fixture({ type: 'estimate', _id: 'not an id' }, { remove: async () => true });
      await service.remove(principal(), access, new ObjectId(), 't', client(ip));
      assert.equal(logs.events.filter((event) => JSON.stringify(event).includes('recording the activity of a document failed')).length, 1);
    }
    const { service, log } = fixture({ _id: new ObjectId(), type: 'estimate', company: { invoicesPS: 'suffix' }, number: 2, prefixSuffix: 'B' }, { remove: async () => true });
    await service.remove(principal(), access, new ObjectId(), 't', client('10.0.0.1'));
    assert.deepEqual([log.entries[0]!.metadata, log.entries[0]!.ip], [{ documentType: 'estimate', number: '2B' }, '10.0.0.1']);
    const quiet = fixture({ _id: new ObjectId(), type: 'estimate' }, { remove: async () => true });
    await quiet.service.remove(principal(), access, new ObjectId(), 't', client(null));
    assert.deepEqual([quiet.log.entries.length, 'ip' in quiet.log.entries[0]!], [1, false]);
  });

  it('carries the number of a document whose date is not a date to a new series as a move, and asks for a number it does not have', async () => {
    const access = (await accessFor(principal(), group))!;
    const found = stored({ companyId: body.companyId, date: 'last week', number: 'x', prefixSuffix: null });
    const { service } = fixture(found, {});
    await assert.rejects(service.replace(principal(), access, new ObjectId(), body as never, 't', client(null)), (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR');
  });
});
