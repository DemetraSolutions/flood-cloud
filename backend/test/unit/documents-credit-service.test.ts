import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../src/db/databases.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import type { GroupAccess } from '../../src/shared/security/scope/group-access.ts';
import type { StoreCaller } from '../../src/modules/product-catalog/caller.ts';
import { creditFingerprintOf } from '../../src/modules/documents/documents.credit.ts';
import { createDocumentsCreditService } from '../../src/modules/documents/documents.credit.service.ts';
import type { DocumentsCreditDeps } from '../../src/modules/documents/documents.credit.service.ts';
import { createDocumentPreparer } from '../../src/modules/documents/documents.prepare.ts';
import type { DocumentsWriteRepository } from '../../src/modules/documents/documents.write.repository.ts';
import type { DocumentBody } from '../../src/modules/documents/documents.write.schemas.ts';
import { memoryActivityLog } from '../helpers/activity.ts';
import { memoryLogger } from '../helpers/app.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { principalOf } from '../helpers/principal.ts';

/** The paths of the credit notes the HTTP tests cannot reach: a transaction that loses a race, a log that fails, the indexes that are not there, a point of sale with no operator, and the odd shapes a stored credit note can have. */
const group = fixtureId('group', 1);
const COMPANY = new ObjectId();
const PLACE = new ObjectId();
const PRODUCT = new ObjectId();
let ctx: TestDatabases;
let access: GroupAccess;
before(async () => {
  ctx = await openTestDatabases();
  access = (await accessFor(principal(), group))!;
});
after(async () => ctx.cleanup());

const principal = () => principalOf('SA', { groupId: group });
const T22 = { id: 't22', value: 22, natura: null, description: null, department: 1 };
const client = (ip: string | null) => ({ requestId: 'r', ip, userAgent: null });
const store = (operator: StoreCaller['operator']): StoreCaller => ({ kind: 'store', keyId: new ObjectId(), scope: { kind: 'store', groupId: group, companyId: COMPANY, placeId: PLACE }, operator });
const clerk = { id: new ObjectId(), language: 'en' };

const invoice = (values: Document = {}): Document => ({
  _id: new ObjectId(),
  type: 'invoice',
  companyId: COMPANY,
  placeId: PLACE,
  number: 4,
  prefixSuffix: '',
  date: new Date('2026-06-15T10:00:00Z'),
  total: 24.4,
  counterpart: { _id: new ObjectId(), companyName: 'Acme' },
  customerType: 2,
  company: { invoicesPS: 'suffix' },
  records: [{ _id: PRODUCT, qt: 2, name: { it: 'Birra' }, price: { price: 10, discount: 0, taxData: T22, listId: 'pl1', currency: 'EUR' } }],
  ...values,
});
const body = (invoiceId: ObjectId, extra: Document = {}): DocumentBody => ({ type: 'credit-note', companyId: COMPANY, placeId: PLACE, date: new Date('2026-06-20T10:00:00Z'), fromDocumentId: invoiceId, ...extra }) as unknown as DocumentBody;

interface Fixture {
  readonly service: ReturnType<typeof createDocumentsCreditService>;
  readonly logs: ReturnType<typeof memoryLogger>;
  readonly source: Document;
}

/** The service with the real preparer over a group that has one company with `hub`, one place and one product, and a write repository the test can break. */
function fixture(repository: Partial<DocumentsWriteRepository>, overrides: Partial<DocumentsCreditDeps> = {}, options: { readonly hub?: string | null; readonly warehouse?: boolean; readonly source?: Document; readonly contact?: Document; readonly earlier?: Document } = {}): Fixture {
  const logs = memoryLogger();
  const source = options.source ?? invoice();
  const company = { _id: COMPANY, name: 'Bar', fattura_elettronica: { hub: options.hub ?? null }, invoicesPS: 'suffix', invoicesPSValues: [] };
  const preparer = createDocumentPreparer({
    source: { findCompany: async () => company, findContact: async () => options.contact ?? null, findProducts: async () => [], findDealerId: async () => null, findStorages: async () => ({ all: [], cash: null }) },
    directory: { findCompanies: async () => [COMPANY], findPlaces: async () => [{ id: PLACE, companyId: COMPANY }] },
    catalogs: { list: async (catalog) => (catalog.segment === 'taxes' ? [{ id: 't22', rate: 22, department: 1, description: null, vatNature: null }] : []) },
    numbering: { dateOf: async () => ({ day: '2026-06-20', year: 2026, timeZone: 'Europe/Rome' }) },
    stock: { setup: async () => ({ enabled: options.warehouse === true, rules: [] }) },
    users: { findById: async () => null },
    now: () => Date.parse('2026-12-04T10:00:00Z'),
  });
  const numbering = {
    ensureIndexes: async () => undefined,
    dateOf: async () => ({ day: '2026-06-20', year: 2026, timeZone: 'Europe/Rome' }),
    reserveNumber: async () => ({ number: 1, prefixSuffix: '', prefixSuffixPosition: null, year: 2026, anomalies: [] }),
    reserveSendProgressive: async () => ({ progressive: 1 }),
    claimNumber: async () => true,
  };
  const service = createDocumentsCreditService({
    databases: ctx.databases as Databases,
    preparer,
    repository: { findOne: async (_principal, _access, filter) => (JSON.stringify(filter).includes('idempotencyId') ? (options.earlier ?? null) : source), creditsOf: async () => [] },
    users: { findById: async () => null },
    numbering: numbering as never,
    numberingOver: () => numbering as never,
    stock: { ensureIndex: async () => undefined },
    stockOver: () => ({ reconcileOrigin: async () => ({ anomalies: [] }) }) as never,
    activityLog: memoryActivityLog(),
    logger: logs.logger,
    now: () => Date.parse('2026-12-04T10:00:00Z'),
    repositoryOver: () => ({ insert: async () => undefined, linkCreditNote: async () => true, update: async () => true, ...repository }) as DocumentsWriteRepository,
    invoicesOver: () => ({ findDealerId: async () => null }) as never,
    ...overrides,
  });
  return { service, logs, source };
}

const code = (error: unknown): string | null => (error instanceof AppError ? error.code : null);
const duplicate = (keyPattern: Document | undefined) => new MongoServerError({ message: 'E11000', code: 11000, ...(keyPattern === undefined ? {} : { keyPattern }) });

describe('a point of sale', () => {
  it('makes no credit note without an invoice, and none without the operator it declared', async () => {
    const { service, source } = fixture({});
    await assert.rejects(service.prepare(store(clerk), access, { type: 'credit-note', companyId: COMPANY, placeId: PLACE, date: new Date() } as DocumentBody), (error: unknown) => code(error) === 'FORBIDDEN');
    await assert.rejects(service.create(store(null), access, body(source['_id'] as ObjectId), 'k', client(null)), (error: unknown) => code(error) === 'FORBIDDEN');
  });

  it('reads an invoice in the language of the operator, of the user, or in the default one', async () => {
    const { service, source } = fixture({});
    const id = source['_id'] as ObjectId;
    const names = async (caller: Parameters<typeof service.invoiceView>[0]) => (await service.invoiceView(caller, access, id)).lines.map((line) => line.name);
    assert.deepEqual(await names(store(clerk)), [{ it: 'Birra' }]);
    assert.deepEqual(await names(store(null)), [{ it: 'Birra' }]);
    assert.deepEqual(await names(principal()), [{ it: 'Birra' }]);
    const found = fixture({}, { users: { findById: async () => ({ user: { language: 'it' } }) as never } });
    assert.deepEqual((await found.service.invoiceView(principal(), access, id)).lines.map((line) => line.name), [{ it: 'Birra' }]);
    const prepared = await found.service.prepare(principal(), access, body(id));
    assert.equal(prepared.overview!.creditNotes.length, 0);
    const another = fixture({}, { repository: { findOne: async () => null, creditsOf: async () => [] } });
    await assert.rejects(another.service.invoiceView(principal(), access, id), (error: unknown) => code(error) === 'NOT_FOUND');
  });
});

describe('the preparation of what the invoice kept', () => {
  it('keeps the type of customer the invoice had, and none when it had none', async () => {
    const types = [];
    for (const customerType of [1, 2, undefined]) {
      const source = invoice({ customerType });
      types.push((await fixture({}, {}, { source }).service.prepare(principal(), access, body(source['_id'] as ObjectId))).prepared.customerType);
    }
    assert.deepEqual(types, ['private', 'company', null]);
  });

  it('refuses a credit note the engine cannot calculate, with the line it comes from', async () => {
    const source = invoice({ records: [{ _id: PRODUCT, qt: 1_000_000, name: { it: 'Oro' }, price: { price: 999_999_999, discount: 0, taxData: T22 } }] });
    const refused = await fixture({}, {}, { source }).service.prepare(principal(), access, body(source['_id'] as ObjectId)).then(
      () => null,
      (error: unknown) => (error instanceof AppError ? [error.code, error.details as unknown as Array<{ issue: string }>] as const : null),
    );
    assert.equal(refused![0], 'VALIDATION_ERROR');
    assert.equal(refused![1][0]!.issue, 'maximum');
  });
});

describe('the creation that does not go through', () => {
  it('answers 503 when the indexes of the numbering are not available, and logs it', async () => {
    const { service, logs, source } = fixture({}, { numbering: { ensureIndexes: async () => Promise.reject(new Error('no index')), dateOf: async () => ({ day: '2026-06-20', year: 2026, timeZone: 'Europe/Rome' }) } as never });
    await assert.rejects(service.create(principal(), access, body(source['_id'] as ObjectId), 'k', client(null)), (error: unknown) => code(error) === 'SERVICE_UNAVAILABLE');
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 1);
  });

  it('answers 409 when the invoice disappears before the link is written, and writes nothing', async () => {
    const { service, source } = fixture({ linkCreditNote: async () => false });
    await assert.rejects(service.create(principal(), access, body(source['_id'] as ObjectId), 'k', client(null)), (error: unknown) => error instanceof AppError && error.code === 'CONFLICT' && JSON.stringify(error.details) === JSON.stringify([{ field: 'fromDocumentId', issue: 'invalid' }]));
  });

  it('gives back the credit note an earlier request made, as the first answer or when it is made at the same time, and answers 409 to the key used with another request', async () => {
    const { source } = fixture({});
    const request = body(source['_id'] as ObjectId);
    const made = (fingerprint: string): Document => ({ _id: new ObjectId(), number: 3, prefixSuffix: '', date: new Date(), total: 5, sendStatus: 'queued', company: {}, floodCloud: { idempotencyFingerprint: fingerprint } });
    const same = made(creditFingerprintOf(request));
    // Found before anything is judged: no write at all.
    const early = fixture({ insert: async () => Promise.reject(new Error('never')) }, {}, { earlier: same });
    const first = await early.service.create(principal(), access, request, 'k', client(null));
    assert.deepEqual([first.created, first.id, first.creditNote.sendStatus], [false, same['_id'], 'queued']);
    // Made at the same time by another request: found when the insert is refused.
    let reads = 0;
    const raced = fixture({ insert: async () => Promise.reject(duplicate({ 'floodCloud.idempotencyId': 1 })) }, { repository: { findOne: async (_principal, _access, filter) => (JSON.stringify(filter).includes('idempotencyId') ? (reads++ === 0 ? null : same) : source), creditsOf: async () => [] } });
    assert.deepEqual([(await raced.service.create(principal(), access, request, 'k', client(null))).created, reads], [false, 2]);
    // The same key with another body: 409, for a user and for a point of sale.
    const other = fixture({}, {}, { earlier: made('another') });
    await assert.rejects(other.service.create(principal(), access, request, 'k', client(null)), (error: unknown) => error instanceof AppError && error.code === 'CONFLICT' && JSON.stringify(error.details) === JSON.stringify([{ field: 'Idempotency-Key', issue: 'reused' }]));
    await assert.rejects(other.service.create(store(clerk), access, request, 'k', client(null)), (error: unknown) => error instanceof AppError && error.code === 'CONFLICT' && JSON.stringify(error.details) === JSON.stringify([{ field: 'timestampId', issue: 'reused' }]));
    // A date the point of sale filled in is not part of the request.
    const dated = fixture({}, {}, { earlier: made(creditFingerprintOf(request, ['date'])) });
    assert.equal((await dated.service.create(store(clerk), access, { ...request, date: new Date('2030-01-01T00:00:00Z') }, 'k', client(null), true)).created, false);
    // Refused at the same time but not found: the failure is raised as it is; any other failure too.
    const gone = fixture({ insert: async () => Promise.reject(duplicate({ 'floodCloud.idempotencyId': 1 })) });
    await assert.rejects(gone.service.create(principal(), access, request, 'k', client(null)), (error: unknown) => error instanceof MongoServerError);
    for (const failure of [duplicate({ number: 1 }), duplicate({ _id: 1 }), duplicate(undefined), new Error('boom')]) {
      const failing = fixture({ insert: async () => Promise.reject(failure) });
      await assert.rejects(failing.service.create(principal(), access, request, 'k', client(null)), (error: unknown) => error === failure);
    }
  });

  it('makes no credit note in a group whose idempotency index cannot be made, and asks for it once per group', async () => {
    let asked = 0;
    const missing = fixture({}, { idempotencyIndex: async () => false });
    await assert.rejects(missing.service.create(principal(), access, body(missing.source['_id'] as ObjectId), 'k', client(null)), (error: unknown) => code(error) === 'SERVICE_UNAVAILABLE');
    const there = fixture({}, { idempotencyIndex: async () => (asked++, true) });
    await there.service.create(principal(), access, body(there.source['_id'] as ObjectId), 'a', client(null));
    await there.service.create(principal(), access, body(there.source['_id'] as ObjectId), 'b', client(null));
    assert.equal(asked, 1);
  });

  it('logs and goes on when the activity log fails, with or without an address', async () => {
    for (const ip of [null, '10.0.0.1']) {
      const failing = { record: async () => Promise.reject(new Error('no log')) };
      const { service, logs, source } = fixture({}, { activityLog: failing });
      const made = await service.create(principal(), access, body(source['_id'] as ObjectId), `k-${String(ip)}`, client(ip));
      assert.equal(made.created, true);
      assert.equal(logs.events.filter((event) => JSON.stringify(event).includes('recording the activity of a document failed')).length, 1);
    }
  });

  it('records a free credit note with no invoice, and the operator only when it is a point of sale that writes', async () => {
    const log = memoryActivityLog();
    const { service } = fixture({}, { activityLog: log }, { contact: { _id: new ObjectId(), customer: true, companyName: 'Acme', companyCode: 'IT01879020517' } });
    const free = { type: 'credit-note', companyId: COMPANY, placeId: PLACE, date: new Date('2026-06-20T10:00:00Z'), contactId: new ObjectId(), lines: [{ name: 'Reso', net: 5, taxId: 't22', qt: 1 }] } as unknown as DocumentBody;
    const made = await service.create(principal(), access, free, 'free', client(null));
    assert.equal(made.created, true);
    assert.deepEqual([log.entries.length, log.entries[0]!.metadata!['sourceType'], log.entries[0]!.metadata!['operatorId']], [1, undefined, undefined]);
  });
});

describe('the change of a credit note that is not the usual one', () => {
  const stored = (source: Document, values: Document = {}): Document => ({
    _id: new ObjectId(),
    type: 'credit-note',
    companyId: COMPANY,
    placeId: PLACE,
    fromDocumentId: source['_id'],
    counterpart: source['counterpart'],
    number: 1,
    prefixSuffix: '',
    date: new Date('2026-06-20T10:00:00Z'),
    sendStatus: null,
    fattura_elettronica: {},
    floodCloud: { revision: 1, credit: { loadStock: 'yes' } },
    ...values,
  });
  const update = (source: Document, extra: Document = {}) => ({ ...body(source['_id'] as ObjectId, extra) }) as never;

  it('refuses a credit note of the legacy whose number or date it cannot read, asks for the number of one that moves, and keeps the one it has otherwise', async () => {
    const { service, source } = fixture({});
    const odd = stored(source, { number: 'x', date: 'last week' });
    await assert.rejects(service.revise(principal(), access, odd, update(source), client(null)), (error: unknown) => error instanceof AppError && JSON.stringify(error.details) === JSON.stringify([{ field: 'number', issue: 'required' }]));
    const taken = fixture({}, { numberingOver: () => ({ claimNumber: async () => false, reserveSendProgressive: async () => ({ progressive: 1 }) }) as never }, { source });
    await assert.rejects(taken.service.revise(principal(), access, stored(source), update(source, { number: 4 }), client(null)), (error: unknown) => error instanceof AppError && JSON.stringify(error.details) === JSON.stringify([{ field: 'number', issue: 'numberTaken' }]));
    // The number it has is not a number of the series, and the year did not change: it stays as it is, and the credit note is written with the number it has.
    const kept = stored(source, { number: 'x' });
    const writes: Document[] = [];
    const quiet = fixture({ update: async (_principal, _access, _id, _guard, set) => (writes.push(set), true) }, {}, { source });
    await quiet.service.revise(principal(), access, kept, update(source), client('10.0.0.1'));
    assert.deepEqual([writes.length, 'number' in writes[0]!, writes[0]!['fattura_elettronica']], [1, false, { tipo: 'TD04', progressivo_invio: null }]);
  });

  it('keeps the warehouse of a group that has the module, and answers 412 when the credit note changed meanwhile', async () => {
    const { source } = fixture({});
    const moves: unknown[] = [];
    const watched = fixture({ update: async () => false }, { stockOver: () => ({ reconcileOrigin: async (...args: unknown[]) => (moves.push(args[3]), { anomalies: [] }) }) as never }, { warehouse: true, source });
    await assert.rejects(watched.service.revise(principal(), access, stored(source, { number: 'x' }), update(source, { loadStock: false }), client(null)), (error: unknown) => code(error) === 'PRECONDITION_FAILED');
    assert.equal(JSON.stringify(moves), '[null]');
    const loading = fixture({}, { stockOver: () => ({ reconcileOrigin: async (...args: unknown[]) => (moves.push(args[3]), { anomalies: [] }) }) as never }, { warehouse: true, source });
    await loading.service.revise(principal(), access, stored(source, { number: 'x' }), update(source), client(null));
    assert.equal(moves.length, 2);
    assert.notEqual(moves[1], null);
  });

  it('answers 409 when the company sends through a hub that is not the one of the dealer of the group', async () => {
    const { service, source } = fixture({}, {}, { hub: `aruba__${new ObjectId().toHexString()}` });
    await assert.rejects(service.revise(principal(), access, stored(source), update(source), client(null)), (error: unknown) => error instanceof AppError && JSON.stringify(error.details) === JSON.stringify([{ field: 'company', issue: 'hubMismatch' }]));
  });

  it('refuses what a credit note never changes: the invoice it corrects, and its customer when it has none', async () => {
    const { service, source } = fixture({});
    const free = stored(source, { fromDocumentId: undefined, counterpart: { _id: new ObjectId() } });
    await assert.rejects(service.revise(principal(), access, free, update(source), client(null)), (error: unknown) => error instanceof AppError && JSON.stringify(error.details) === JSON.stringify([{ field: 'fromDocumentId', issue: 'immutable' }]));
    const noCustomer = stored(source, { fromDocumentId: undefined, counterpart: null });
    await assert.rejects(service.revise(principal(), access, noCustomer, Object.assign({}, update(source), { fromDocumentId: undefined, contactId: new ObjectId() }) as never, client(null)), (error: unknown) => error instanceof AppError && JSON.stringify(error.details) === JSON.stringify([{ field: 'contactId', issue: 'immutable' }]));
    const noPlace = stored(source, { placeId: null });
    await assert.rejects(service.revise(principal(), access, noPlace, update(source), client(null)), (error: unknown) => error instanceof AppError && JSON.stringify(error.details) === JSON.stringify([{ field: 'placeId', issue: 'immutable' }]));
  });
});
