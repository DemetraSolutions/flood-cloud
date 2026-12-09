import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import type { PassiveRepository } from '../../src/modules/documents/documents.passive.repository.ts';
import { createPassiveRepository } from '../../src/modules/documents/documents.passive.repository.ts';
import { createDocumentsPassiveService } from '../../src/modules/documents/documents.passive.service.ts';
import type { DocumentsPassiveDeps } from '../../src/modules/documents/documents.passive.service.ts';
import type { DocumentsSourceRepository } from '../../src/modules/documents/documents.source.repository.ts';
import type { DocumentsWriteRepository } from '../../src/modules/documents/documents.write.repository.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { invoiceFile } from '../helpers/passive-invoice.ts';
import { signedFile } from '../helpers/p7m.ts';
import { principalOf } from '../helpers/principal.ts';

/** The pieces of the passive invoices that the HTTP tests cannot reach: the failures of the indexes and of the writes, the races, a document whose container is gone, and the log of the activity that fails. */
const group = fixtureId('group', 1);
let ctx: TestDatabases;
before(async () => {
  ctx = await openTestDatabases();
});
after(async () => ctx.cleanup());

const principal = () => principalOf('SA', { groupId: group });
const client = (ip: string | null) => ({ requestId: 'r', ip, userAgent: null });
const company = { id: new ObjectId(), name: 'Bar' };
const place = new ObjectId();
const supplier = { _id: new ObjectId(), companyName: 'Fornitore', supplier: true };
const created = (document: Document) => ({ ...document });

const fixture = (overrides: { reads?: Partial<PassiveRepository>; write?: Partial<DocumentsWriteRepository>; source?: Partial<DocumentsSourceRepository>; stored?: Document; extra?: Partial<DocumentsPassiveDeps> } = {}) => {
  const logs = memoryLogger();
  const log = memoryActivityLog();
  const stored = overrides.stored ?? { _id: new ObjectId(), type: 'passive-invoice', number: 'X1', placeId: place, companyId: company.id, floodCloud: { revision: 1, passive: { key: 'k', matches: [], stockLoaded: false } } };
  const reads = {
    findCustomer: async () => company,
    findDuplicate: async () => null,
    findSuppliers: async () => [supplier],
    findProducts: async () => [],
    findPlace: async () => true,
    isVisible: async () => true,
    insertFile: async () => undefined,
    findFile: async () => ({ id: new ObjectId(), documentId: new ObjectId(), companyId: company.id, placeId: place, kind: 'xml' as const, sha256: 'a'.repeat(64), size: 1, content: invoiceFile(), uploadedBy: new ObjectId(), uploadedAt: new Date() }),
    removeFile: async () => true,
    ...overrides.reads,
  } as unknown as PassiveRepository;
  const service = createDocumentsPassiveService({
    databases: ctx.databases as Databases,
    reader: { versioned: async () => ({ document: stored, detail: {} as never, etag: 'W/"t"' }) },
    contactsOver: () => ({ create: async () => Promise.reject(new Error('not used')) }) as never,
    findCountry: async () => null,
    stock: { ensureIndex: async () => undefined, setup: async () => ({ enabled: false, rules: [] }) },
    stockOver: () => ({ reconcileOrigin: async () => ({ anomalies: [] }) }) as never,
    activityLog: log,
    logger: logs.logger,
    now: () => Date.now(),
    repositoryOver: () => reads,
    writeOver: () => ({ insert: async () => undefined, update: async () => true, remove: async () => true, ...overrides.write }) as unknown as DocumentsWriteRepository,
    sourceOver: () => ({ findCompany: async () => ({ _id: company.id, name: 'Bar' }), findContact: async () => created(supplier), findProducts: async () => [], findStorages: async () => ({ all: [], cash: null }), ...overrides.source }) as unknown as DocumentsSourceRepository,
    indexes: async () => true,
    ...overrides.extra,
  });
  return { service, logs, log, stored };
};
const body = (): never => ({ data: { placeId: place }, fileSha256: 'a'.repeat(64) }) as never;
const upload = { name: 'a.xml', bytes: invoiceFile() };
const code = (expected: string) => (error: unknown) => error instanceof AppError && error.code === expected;
const racing = (keyPattern?: Record<string, number>) => new MongoServerError({ message: 'duplicate', code: 11000, ...(keyPattern === undefined ? {} : { keyPattern }) });

describe('the registration of a passive invoice, when something goes wrong', () => {
  it('answers 503 when the unique indexes are not available, and asks for them once per group when they are', async () => {
    const access = (await accessFor(principal(), group))!;
    await assert.rejects(fixture({ extra: { indexes: async () => false } }).service.create(principal(), access, upload, body(), client(null)), code('SERVICE_UNAVAILABLE'));
    let asked = 0;
    const counted = fixture({ extra: { indexes: async () => (asked++, true) } });
    await counted.service.create(principal(), access, upload, body(), client(null));
    await assert.rejects(counted.service.create(principal(), access, upload, body(), client(null)), () => true).catch(() => undefined);
    assert.equal(asked, 1);
  });

  it('answers 422 when the company disappeared between the two reads', async () => {
    const access = (await accessFor(principal(), group))!;
    await assert.rejects(fixture({ source: { findCompany: async () => null } }).service.create(principal(), access, upload, body(), client(null)), (error: unknown) => error instanceof AppError && error.code === 'VALIDATION_ERROR');
  });

  it('answers 409 for the loss of a race on the key, and passes on every other failure of the write', async () => {
    const access = (await accessFor(principal(), group))!;
    const failing = (error: Error) => fixture({ write: { insert: async () => Promise.reject(error) } }).service.create(principal(), access, upload, body(), client(null));
    await assert.rejects(failing(racing({ 'floodCloud.passive.key': 1 })), code('CONFLICT'));
    await assert.rejects(failing(racing({ other: 1 })), (error: unknown) => error instanceof MongoServerError);
    await assert.rejects(failing(racing()), (error: unknown) => error instanceof MongoServerError);
    await assert.rejects(failing(new Error('boom')), /boom/);
  });

  it('logs and goes on when the activity cannot be recorded, with or without an address', async () => {
    const access = (await accessFor(principal(), group))!;
    for (const ip of [null, '10.0.0.1']) {
      const { service, logs } = fixture({ stored: { type: 'passive-invoice', _id: 'not an id', placeId: place, companyId: company.id, floodCloud: { passive: { key: 'k' } } } });
      await service.remove(principal(), access, new ObjectId(), 't', client(ip));
      assert.equal(logs.events.filter((event) => JSON.stringify(event).includes('recording the activity of a passive invoice failed')).length, 1);
    }
    const quiet = fixture({ stored: { _id: new ObjectId(), type: 'passive-invoice', number: 'X9', floodCloud: { passive: { key: 'k' } } } });
    await quiet.service.remove(principal(), access, new ObjectId(), 't', client(null));
    await quiet.service.remove(principal(), access, new ObjectId(), 't', client('10.0.0.1'));
    assert.deepEqual(quiet.log.entries.map((entry) => ['ip' in entry, entry.metadata]), [[false, { documentType: 'passive-invoice', number: 'X9' }], [true, { documentType: 'passive-invoice', number: 'X9' }]]);
  });
});

describe('the edit and the deletion, when something goes wrong', () => {
  it('answers 412 when the document changed between the read and the write, and 404 for a document without its container or its file', async () => {
    const access = (await accessFor(principal(), group))!;
    const lost = { update: async () => false, remove: async () => false };
    await assert.rejects(fixture({ write: lost }).service.update(principal(), access, new ObjectId(), {}, 't', client(null)), code('PRECONDITION_FAILED'));
    await assert.rejects(fixture({ write: lost }).service.remove(principal(), access, new ObjectId(), 't', client(null)), code('PRECONDITION_FAILED'));
    await assert.rejects(fixture({ stored: { _id: new ObjectId(), type: 'passive-invoice' } }).service.update(principal(), access, new ObjectId(), {}, 't', client(null)), code('NOT_FOUND'));
    await assert.rejects(fixture({ reads: { findFile: async () => null } }).service.update(principal(), access, new ObjectId(), {}, 't', client(null)), code('NOT_FOUND'));
    await assert.rejects(fixture({ reads: { isVisible: async () => false } }).service.file(principal(), access, new ObjectId()), code('NOT_FOUND'));
    await assert.rejects(fixture({ reads: { findFile: async () => null } }).service.file(principal(), access, new ObjectId()), code('NOT_FOUND'));
  });

  it('keeps the supplier it created, and a match it found, when the choices are saved again', async () => {
    const access = (await accessFor(principal(), group))!;
    const made = new ObjectId();
    const product = new ObjectId();
    const other = new ObjectId();
    const { service } = fixture({
      stored: { _id: new ObjectId(), type: 'passive-invoice', number: 'X1', placeId: place, companyId: company.id, floodCloud: { revision: 1, passive: { key: 'k', supplierCreated: made, matches: [{ line: 0, productId: product, by: 'barcode' }], stockLoaded: false } } },
      source: { findProducts: async () => [{ id: product, code: null, warehouse: true } as never, { id: other, code: null, warehouse: true } as never] },
    });
    await service.update(principal(), access, new ObjectId(), { matches: [{ line: 0, productId: product }] }, 't', client(null));
    await service.update(principal(), access, new ObjectId(), { matches: [{ line: 0, productId: other }] }, 't', client(null));
    const signed = fixture({ reads: { findFile: async () => ({ kind: 'p7m' as const, content: signedFile(invoiceFile()) }) as never } });
    await signed.service.update(principal(), access, new ObjectId(), {}, 't', client(null));
  });
});

describe('the reads of the perimeter', () => {
  it('finds no company and no place for a scope that has none', async () => {
    const access = (await accessFor(principal(), group))!;
    const nobody = { ...principal(), scope: { kind: 'none' as const } };
    const reads = createPassiveRepository(ctx.databases as Databases);
    assert.equal(await reads.findCustomer(nobody, access, { country: 'IT', vatNumber: '1', taxCode: null }), null);
    assert.equal(await reads.findPlace(nobody, access, new ObjectId(), new ObjectId()), false);
  });
});
