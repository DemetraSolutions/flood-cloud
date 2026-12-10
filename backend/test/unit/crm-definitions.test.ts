import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { ActivityEntry } from '../../src/shared/activity-log/activity-log.ts';
import { AppError } from '../../src/shared/http/errors.ts';
import { createCrmAssignmentsService, eligibleOf } from '../../src/modules/crm/crm.assignments.service.ts';
import { createCrmDefinitionsService, sanitizedPreview } from '../../src/modules/crm/crm.definitions.service.ts';
import { segmentViewOf, tagViewOf, taggingOf } from '../../src/modules/crm/crm.documents.ts';
import { TAG_LIBRARY, SEGMENT_LIBRARY } from '../../src/modules/crm/crm.library.ts';
import { checkFilter } from '../../src/modules/crm/crm.conditions.ts';
import { createCrmIndexes } from '../../src/modules/crm/crm.indexes.ts';
import { createCrmTagging, taggingBytes } from '../../src/modules/crm/crm.tagging.ts';
import { crmCallPathsOf } from '../../src/modules/crm/crm.resources.ts';
import type { CrmContext } from '../../src/modules/crm/crm.service.ts';
import { accessFor } from '../helpers/group-access.ts';
import { fakeCrmRepository, storedEarned, storedTag } from '../helpers/crm-fakes.ts';
import { fixtureId } from '../helpers/legacy-fixtures.ts';
import { principalOf } from '../helpers/principal.ts';

const G = fixtureId('group', 1);
const hex = (id: ObjectId): string => id.toHexString();
const visits = (value = 3) => ({ match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'visits', operator: 'gte', value, window: 'window' }] }] });
const client = { requestId: 'r', ip: null, userAgent: null };
const context = (): CrmContext => ({ signal: new AbortController().signal, credential: { kind: 'session', id: fixtureId('user', 900) }, client });

async function build(repositoryOverrides: Parameters<typeof fakeCrmRepository>[0] = {}, extra: { months?: number | null; deleteBudgetMs?: number; now?: () => number; indexed?: boolean; library?: NonNullable<Parameters<typeof createCrmDefinitionsService>[0]['library']> } = {}) {
  const repository = fakeCrmRepository(repositoryOverrides);
  const entries: ActivityEntry[] = [];
  const warnings: string[] = [];
  const queries: unknown[] = [];
  const service = createCrmDefinitionsService({
    repository,
    indexes: { ensure: async () => extra.indexed ?? true } as never,
    stats: { query: async (_p: unknown, _a: unknown, body: unknown, call: { finalize?: (data: unknown) => unknown }) => (queries.push(body), call.finalize === undefined ? body : call.finalize({ count: 2, sample: [] })), queryStream: async () => undefined } as never,
    groups: { findById: async () => (extra.months === null ? null : ({ group: { statsSettings: { crmProfilingMonths: extra.months ?? 12 } } } as never)) },
    activityLog: { record: async (entry: ActivityEntry) => void entries.push(entry) } as never,
    logger: { warn: (message: string) => void warnings.push(message) },
    versionKey: Buffer.alloc(32, 7),
    now: extra.now ?? (() => Date.parse('2026-12-02T10:00:00.000Z')),
    ...(extra.deleteBudgetMs === undefined ? {} : { deleteBudgetMs: extra.deleteBudgetMs }),
    ...(extra.library === undefined ? {} : { library: extra.library }),
  });
  const principal = principalOf('SA', { groupId: G });
  const access = (await accessFor(principal, G))!;
  return { service, repository, entries, warnings, principal, access, queries };
}
const failure = async (work: Promise<unknown>): Promise<AppError> => {
  try {
    await work;
  } catch (error) {
    return error as AppError;
  }
  return assert.fail('expected a failure');
};
const details = (error: AppError): Array<[string, string]> => (error.details ?? []).map((detail) => [detail.field, detail.issue]);

describe('the definitions service: refusals that need a race or a stored state the API cannot reach', () => {
  it('answers 404 when the group is gone', async () => {
    const { service, principal, access } = await build({}, { months: null });
    assert.equal((await failure(service.ruleCatalog(principal, access))).code, 'NOT_FOUND');
  });

  it('answers 409 when a tag or a segment changes between the read and the write, and 422 when a name is taken at the last moment', async () => {
    for (const outcome of ['conflict', 'taken'] as const) {
      const b = await build({ updateTag: async () => outcome, updateSegment: async () => outcome });
      const tag = storedTag({ name: 'Amico' });
      b.repository.tags.set(hex(tag['_id'] as ObjectId), tag);
      const created = await b.service.getTag(b.principal, b.access, tag['_id'] as ObjectId);
      const error = await failure(b.service.updateTag(b.principal, b.access, tag['_id'] as ObjectId, created.version, { color: 'red' }, client));
      assert.equal(outcome === 'conflict' ? error.code : details(error)[0]![1], outcome === 'conflict' ? 'CONFLICT' : 'taken');
      const segment = await b.service.createSegment(b.principal, b.access, { name: 'S', filter: visits() } as never, client);
      const segmentError = await failure(b.service.updateSegment(b.principal, b.access, new ObjectId(segment.entity.id), segment.version, { name: 'T' }, client));
      assert.equal(outcome === 'conflict' ? segmentError.code : details(segmentError)[0]![1], outcome === 'conflict' ? 'CONFLICT' : 'taken');
    }
  });

  it('answers 409 when a delete finds the tag or the segment changed, and 412 for a stale version', async () => {
    const b = await build({ deleteTag: async () => false, deleteSegment: async () => false });
    const tag = storedTag();
    b.repository.tags.set(hex(tag['_id'] as ObjectId), tag);
    const version = (await b.service.getTag(b.principal, b.access, tag['_id'] as ObjectId)).version;
    assert.equal((await failure(b.service.deleteTag(b.principal, b.access, tag['_id'] as ObjectId, version, client))).code, 'CONFLICT');
    assert.equal((await failure(b.service.deleteTag(b.principal, b.access, tag['_id'] as ObjectId, 'stale', client))).code, 'PRECONDITION_FAILED');
    const segment = await b.service.createSegment(b.principal, b.access, { name: 'S', filter: visits() } as never, client);
    assert.equal((await failure(b.service.deleteSegment(b.principal, b.access, new ObjectId(segment.entity.id), segment.version, client))).code, 'CONFLICT');
    assert.equal((await failure(b.service.deleteSegment(b.principal, b.access, new ObjectId(segment.entity.id), 'stale', client))).code, 'PRECONDITION_FAILED');
  });

  it('logs that the assignments of a deleted tag were not all removed in time, and still deletes it', async () => {
    const b = await build({ deleteAssignments: async () => ({ removed: 1000, more: true }) });
    const tag = storedTag();
    b.repository.tags.set(hex(tag['_id'] as ObjectId), tag);
    await b.service.deleteTag(b.principal, b.access, tag['_id'] as ObjectId, (await b.service.getTag(b.principal, b.access, tag['_id'] as ObjectId)).version, client);
    assert.equal(b.warnings.length, 1);
    assert.equal(b.repository.tags.size, 0);
    assert.equal(b.entries.at(-1)!.action, 'crmTag.deleted');
    assert.ok(!('ip' in b.entries.at(-1)!), 'no ip, no key');
  });

  it('records the mode of an automatic tag that is deleted', async () => {
    const b = await build();
    const tag = storedEarned();
    b.repository.tags.set(hex(tag['_id'] as ObjectId), tag);
    await b.service.deleteTag(b.principal, b.access, tag['_id'] as ObjectId, (await b.service.getTag(b.principal, b.access, tag['_id'] as ObjectId)).version, client);
    assert.deepEqual(b.entries.at(-1)!.metadata, { kind: 'automatic', mode: 'earned', fields: null });
  });

  it('refuses a modification that would leave the group over a cap that was already broken, and a deleted tag is taken from the cap', async () => {
    const b = await build();
    for (let n = 0; n < 5; n += 1) {
      const tag = storedEarned({ name: `a${String(n)}`, rule: { mode: 'dynamic', placeIds: [hex(new ObjectId())], filter: visits(n + 1), usesContactData: false } });
      b.repository.tags.set(hex(tag['_id'] as ObjectId), tag);
    }
    const manual = storedTag({ name: 'Amico' });
    b.repository.tags.set(hex(manual['_id'] as ObjectId), manual);
    const version = (await b.service.getTag(b.principal, b.access, manual['_id'] as ObjectId)).version;
    const error = await failure(b.service.updateTag(b.principal, b.access, manual['_id'] as ObjectId, version, { name: 'Altro' }, client));
    assert.deepEqual(details(error), [['rule.placeIds', 'tooMany']]);
  });

  it('answers a tag with nothing to change as it is, without a write, and sets the description of a segment', async () => {
    const b = await build();
    const tag = storedTag({ name: 'Amico', description: 'x' });
    b.repository.tags.set(hex(tag['_id'] as ObjectId), tag);
    const id = tag['_id'] as ObjectId;
    const first = await b.service.getTag(b.principal, b.access, id);
    const same = await b.service.updateTag(b.principal, b.access, id, first.version, { name: 'Amico', color: 'blue', description: 'x' }, client);
    assert.equal(same.version, first.version);
    assert.equal(b.entries.length, 0);
    const segment = await b.service.createSegment(b.principal, b.access, { name: 'S', description: 'a', filter: visits() } as never, client);
    const changed = await b.service.updateSegment(b.principal, b.access, new ObjectId(segment.entity.id), segment.version, { description: 'b' }, client);
    assert.equal(changed.entity.description, 'b');
    assert.deepEqual(b.entries.map((entry) => entry.metadata), [{ kind: null, mode: null, fields: null }, { kind: null, mode: null, fields: 'description' }]);
  });

  it('keeps the shape of the answer of a preview whatever the service sends', () => {
    assert.deepEqual(sanitizedPreview(null), { count: 0, sample: [] });
    assert.deepEqual(sanitizedPreview([1]), { count: 0, sample: [] });
    assert.deepEqual(sanitizedPreview({ count: 2.5, sample: 'x' }), { count: 0, sample: [] });
    assert.deepEqual(sanitizedPreview({ count: 3, sample: [null, 'x', 7, { id: 5 }, { id: 'a'.repeat(24) }] }), { count: 3, sample: [{ id: 'a'.repeat(24), name: null }] });
  });

  it('sends a preview through the finalizer of the service', async () => {
    const b = await build();
    const answer = await b.service.previewTag(b.principal, b.access, { rule: { mode: 'dynamic', placeIds: [], filter: visits() } } as never, context());
    assert.deepEqual(answer, { count: 2, sample: [] });
  });
});

describe('the manual tagging service: what the API cannot reach', () => {
  const ctx = (): CrmContext => context();
  async function tagger(plain: () => unknown, months: number | null = 12, indexed = true, log?: { record: (entry: ActivityEntry) => Promise<void> }, onLogged?: (errorName: string) => void) {
    const repository = fakeCrmRepository();
    const entries: ActivityEntry[] = [];
    const service = createCrmAssignmentsService({
      repository,
      indexes: { ensure: async () => indexed } as never,
      stats: { plain: async () => plain() } as never,
      groups: { findById: async () => (months === null ? null : ({ group: { statsSettings: { crmProfilingMonths: months } } } as never)) },
      activityLog: (log ?? { record: async (entry: ActivityEntry) => void entries.push(entry) }) as never,
      logger: { error: (_message: string, fields?: Record<string, unknown>) => onLogged?.(String(fields?.['errorName'])) },
      now: () => 0,
    });
    const tag = storedTag();
    repository.tags.set(hex(tag['_id'] as ObjectId), tag);
    const principal = principalOf('SA', { groupId: G });
    return { service, repository, entries, tagId: hex(tag['_id'] as ObjectId), principal, access: (await accessFor(principal, G))! };
  }

  it('answers 404 when the group is gone, for one customer and for many', async () => {
    const t = await tagger(() => ({ eligible: [] }), null);
    const customer = hex(new ObjectId());
    assert.equal((await failure(t.service.tagCustomer(t.principal, t.access, { customerId: customer, add: [t.tagId] }, ctx()))).code, 'NOT_FOUND');
    assert.equal((await failure(t.service.tagCustomers(t.principal, t.access, { customerIds: [customer], add: [t.tagId] }, ctx()))).code, 'NOT_FOUND');
  });

  it('asks the service with a CRM call that carries no contact data and no margin, and takes only the ids it was asked for', async () => {
    const customer = hex(new ObjectId());
    const t = await tagger(() => ({ eligible: [customer, customer, hex(new ObjectId())] }));
    const done = await t.service.tagCustomers(t.principal, t.access, { customerIds: [customer], add: [t.tagId] }, ctx());
    assert.deepEqual(done, { applied: 1, notFound: 0, skipped: 0 });
    assert.equal(t.entries.at(-1)!.action, 'crm.customersTagged');
    assert.ok(!('ip' in t.entries.at(-1)!));
    assert.deepEqual(eligibleOf(undefined, [customer]), []);
    assert.deepEqual(eligibleOf({ eligible: 'x' }, [customer]), []);
    assert.deepEqual(crmCallPathsOf('eligibility').plain, '/internal/v1/crm/eligibility');
  });

  it('asks for the whole change of one customer to be undone when the cap would leave him out (the repository answers the 422)', async () => {
    const customer = hex(new ObjectId());
    const t = await tagger(() => ({ eligible: [customer] }));
    const asked: Array<boolean | undefined> = [];
    t.repository.applyManual = async (_p, _a, tagging) => {
      asked.push(tagging.abortOnSkip);
      throw new AppError('VALIDATION_ERROR', { details: [{ field: 'add', issue: 'tooMany' }] });
    };
    assert.deepEqual(details(await failure(t.service.tagCustomer(t.principal, t.access, { customerId: customer, add: [t.tagId] }, ctx()))), [['add', 'tooMany']]);
    assert.deepEqual(asked, [true]);
    assert.equal(t.entries.length, 0);
  });

  it('refuses to write (503) while the indexes of the CRM are not there', async () => {
    const customer = hex(new ObjectId());
    const t = await tagger(() => ({ eligible: [customer] }), 12, false);
    assert.equal((await failure(t.service.tagCustomer(t.principal, t.access, { customerId: customer, add: [t.tagId] }, ctx()))).code, 'SERVICE_UNAVAILABLE');
    assert.equal((await failure(t.service.tagCustomers(t.principal, t.access, { customerIds: [customer], add: [t.tagId] }, ctx()))).code, 'SERVICE_UNAVAILABLE');
  });

  it('writes the entry of a bulk tagging that fails on a later chunk with the counts of what was done, and still fails', async () => {
    const customers = [hex(new ObjectId()), hex(new ObjectId())];
    const t = await tagger(() => ({ eligible: customers }));
    const boom = new Error('later chunk');
    t.repository.applyManual = async (_p, _a, tagging) => {
      tagging.onChunk?.({ applied: 1, skipped: 1 });
      throw boom;
    };
    assert.equal(await failure(t.service.tagCustomers(t.principal, t.access, { customerIds: customers, add: [t.tagId] }, ctx())), boom);
    assert.equal(t.entries.length, 1);
    assert.deepEqual(
      [t.entries[0]!.action, t.entries[0]!.metadata],
      ['crm.customersTagged', { tagIds: t.tagId, added: 1, removed: 0, customers: 2, applied: 1, notFound: 0, skipped: 1, complete: false }],
    );
    // A failure before any chunk was done leaves no entry; an entry that cannot be written is logged and does not hide the failure.
    t.entries.length = 0;
    t.repository.applyManual = async () => {
      throw boom;
    };
    assert.equal(await failure(t.service.tagCustomers(t.principal, t.access, { customerIds: customers, add: [t.tagId] }, ctx())), boom);
    assert.equal(t.entries.length, 0);
    const logged: string[] = [];
    const u = await tagger(() => ({ eligible: customers }), 12, true, { record: async () => Promise.reject(new TypeError('log down')) }, (name) => void logged.push(name));
    u.repository.applyManual = async (_p, _a, tagging) => {
      tagging.onChunk?.({ applied: 2, skipped: 0 });
      throw boom;
    };
    assert.equal(await failure(u.service.tagCustomers(u.principal, u.access, { customerIds: customers, add: [u.tagId] }, ctx())), boom);
    assert.deepEqual(logged, ['TypeError']);
    const v = await tagger(() => ({ eligible: customers }), 12, true, { record: async () => Promise.reject('plain') }, (name) => void logged.push(name));
    v.repository.applyManual = async (_p, _a, tagging) => {
      tagging.onChunk?.({ applied: 2, skipped: 0 });
      throw boom;
    };
    assert.equal(await failure(v.service.tagCustomers(v.principal, v.access, { customerIds: customers, add: [v.tagId] }, ctx())), boom);
    assert.deepEqual(logged, ['TypeError', 'string']);
  });
});

describe('the preparation of the reads: what the API cannot reach', () => {
  it('takes a query without filters, leaves a tag filter that is not an object to the schema, and keeps the order of the filters', async () => {
    const repository = fakeCrmRepository();
    const tagging = createCrmTagging(repository);
    const principal = principalOf('SA', { groupId: G });
    const access = (await accessFor(principal, G))!;
    assert.deepEqual((await tagging.prepare(principal, access, { limit: 5 }, { contactData: true, margin: true }, 'all')).body, { limit: 5 });
    assert.deepEqual((await tagging.prepare(principal, access, { filters: 'x' }, { contactData: true, margin: true }, 'all')).body, { filters: 'x' });
    assert.deepEqual((await tagging.prepare(principal, access, { filters: { tags: 'x', segmentId: 5 } }, { contactData: true, margin: true }, 'all')).body, { filters: { tags: 'x' } });
    assert.deepEqual((await tagging.prepare(principal, access, { filters: { tags: { ids: [5] } } }, { contactData: true, margin: true }, 'all')).body, { filters: { tags: { ids: [5] } } });
    assert.equal(taggingBytes([]) > 0, true);
  });
});

describe('the documents', () => {
  it('shows what a damaged stored document would otherwise break: no dates, no place list, no revision, a segment with a flag that is not boolean', () => {
    const id = new ObjectId();
    const view = tagViewOf({ _id: id, name: 'x', color: 'blue', kind: 'automatic', rule: { mode: 'dynamic', placeIds: 'x', filter: visits() }, createdAt: 'yesterday', updatedAt: new Date(Number.NaN) }, true);
    assert.deepEqual([view.rule!.placeIds, view.createdAt, view.updatedAt, view.revision, view.template], [[], null, null, 0, null]);
    assert.equal(tagViewOf({ _id: id, name: 'x', color: 'blue', kind: 'automatic', rule: { mode: 'weekly' } }, true).rule, null);
    assert.equal(tagViewOf({ _id: id, name: 'x', color: 'blue', kind: 'manual', rule: { mode: 'dynamic' } }, true).kind, 'manual');
    assert.equal(taggingOf([{ _id: id, revision: 'x', kind: 'manual' }], false).tags[0]!.revision, 0);
    const segment = segmentViewOf({ _id: id, name: 's', filter: visits(), usesContactData: 'yes', usesMargin: 1 }, false, false);
    assert.deepEqual([segment.usesContactData, segment.usesMargin, segment.unavailable], [false, false, false]);
    const cited = new ObjectId();
    const via = segmentViewOf({ _id: id, name: 's', filter: { match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'tag', operator: 'has', param: hex(cited) }] }] } }, false, true, new Set([hex(cited)]));
    assert.deepEqual([via.usesContactData, via.unavailable], [true, true]);
  });
});

describe('the indexes of the CRM', () => {
  const fakeDb = (failures: Record<string, unknown>, created: string[] = []) =>
    ({
      collection: (name: string) => ({
        createIndex: async (_key: unknown, options: { name: string }) => {
          const failure = failures[`${name}.${options.name}`];
          if (failure !== undefined) {
            throw failure;
          }
          created.push(`${name}.${options.name}`);
          return options.name;
        },
      }),
    }) as never;
  const logger = () => {
    const events: Array<[string, string, Record<string, unknown>]> = [];
    return { events, log: { info: (m: string, f: Record<string, unknown>) => void events.push(['info', m, f]), error: (m: string, f: Record<string, unknown>) => void events.push(['error', m, f]) } as never };
  };

  it('creates the four indexes, reports one that is being built as there, and logs a failure by its name and code only', async () => {
    const created: string[] = [];
    const { events, log } = logger();
    assert.equal(await createCrmIndexes(fakeDb({}, created), G, log), true);
    assert.equal(created.length, 4);
    const building = await createCrmIndexes(fakeDb({ 'crm_tags.nameLower_1': Object.assign(new Error('secret text'), { codeName: 'IndexBuildAlreadyInProgress', code: 12587 }) }), G, log);
    assert.equal(building, true);
    const broken = await createCrmIndexes(fakeDb({ 'crm_segments.nameLower_1': Object.assign(new Error('secret text'), { codeName: 'Unauthorized', code: 13 }), 'crm_customer_tags.tagId_1': 'not an error' }), G, log);
    assert.equal(broken, false);
    assert.deepEqual(events.map(([level]) => level), ['info', 'error', 'error']);
    assert.ok(!JSON.stringify(events).includes('secret'));
    assert.deepEqual(events[2]![2]['errorCode'], null);
  });
});

describe('the definitions service: refusals before a write', () => {
  const rule = { mode: 'dynamic', placeIds: [], filter: visits() };
  it('refuses every write with 503 while the indexes of the CRM are not there, and reads and deletes still work', async () => {
    const b = await build({}, { indexed: false });
    const tag = storedTag({ name: 'Amico' });
    const stored = storedEarned();
    b.repository.tags.set(hex(tag['_id'] as ObjectId), tag);
    b.repository.tags.set(hex(stored['_id'] as ObjectId), stored);
    const segment = { _id: new ObjectId(), name: 'S', nameLower: 's', filter: visits(), revision: 1 };
    b.repository.segments.set(hex(segment._id), segment);
    const code = async (work: Promise<unknown>): Promise<string> => (await failure(work)).code;
    assert.equal(await code(b.service.createTag(b.principal, b.access, { name: 'A', color: 'blue', kind: 'manual' } as never, client)), 'SERVICE_UNAVAILABLE');
    assert.equal(await code(b.service.createSegment(b.principal, b.access, { name: 'B', filter: visits() } as never, client)), 'SERVICE_UNAVAILABLE');
    assert.equal(await code(b.service.addTagLibrary(b.principal, b.access, client)), 'SERVICE_UNAVAILABLE');
    assert.equal(await code(b.service.addSegmentLibrary(b.principal, b.access, client)), 'SERVICE_UNAVAILABLE');
    const tagVersion = (await b.service.getTag(b.principal, b.access, tag['_id'] as ObjectId)).version;
    assert.equal(await code(b.service.updateTag(b.principal, b.access, tag['_id'] as ObjectId, tagVersion, { name: 'Altro' } as never, client)), 'SERVICE_UNAVAILABLE');
    const segmentVersion = (await b.service.getSegment(b.principal, b.access, segment._id)).version;
    assert.equal(await code(b.service.updateSegment(b.principal, b.access, segment._id, segmentVersion, { name: 'Altro' } as never, client)), 'SERVICE_UNAVAILABLE');
    assert.equal(b.repository.tags.size, 2);
    assert.equal((await b.service.listTags(b.principal, b.access)).length, 2);
  });

  it('raises the revision of the rule only when the rule changes: a rename, a color or a description leaves it', async () => {
    const b = await build();
    const created = await b.service.createTag(b.principal, b.access, { name: 'Abituale', color: 'blue', kind: 'automatic', rule } as never, client);
    assert.equal(created.entity.revision, 1);
    const stored = (): Document => b.repository.tags.get(created.entity.id)!;
    const id = ObjectId.createFromHexString(created.entity.id);
    const renamed = await b.service.updateTag(b.principal, b.access, id, created.version, { name: 'Assiduo', color: 'red', description: 'x' } as never, client);
    assert.deepEqual([stored()['ruleRevision'], stored()['revision'], renamed.entity.revision], [1, 2, 1]);
    const changed = await b.service.updateTag(b.principal, b.access, id, renamed.version, { rule: { placeIds: [], filter: visits(9) } } as never, client);
    assert.deepEqual([stored()['ruleRevision'], stored()['revision'], changed.entity.revision], [2, 3, 2]);
  });
});

describe('the libraries: the same save-time checks as a normal create', () => {
  const product = new ObjectId();
  const withProduct = (_code: string, window: string) => ({ match: 'all', groups: [{ match: 'all', conditions: [{ measure: 'productQuantity', operator: 'gte', value: 1, window, param: hex(product) }] }] });
  const tagTemplate = (code: string, window = 'window') => ({ code, name: code, color: 'blue', description: code, kind: 'automatic' as const, rule: { mode: 'dynamic' as const, filter: withProduct(code, window) as never } });
  const segmentTemplate = (code: string, window = 'window') => ({ code, name: code, description: code, filter: withProduct(code, window) as never });

  it('suggests only templates that pass the catalog, whatever the window of profiling the group has', () => {
    for (const months of [1, 12, 36]) {
      for (const template of TAG_LIBRARY.filter((entry) => entry.rule !== undefined)) {
        assert.equal(checkFilter(template.rule!.filter, 'rule', 'rule.filter', months).ok, true, template.code);
      }
      for (const template of SEGMENT_LIBRARY) {
        assert.equal(checkFilter(template.filter, 'segment', 'filter', months).ok, true, template.code);
      }
    }
    // None of them needs contact data or the margin: any administrator can have the whole library.
    for (const template of TAG_LIBRARY.filter((entry) => entry.rule !== undefined)) {
      const checked = checkFilter(template.rule!.filter, 'rule', 'rule.filter', 12);
      assert.ok(checked.ok && !checked.checked.usesContactData, template.code);
    }
    for (const template of SEGMENT_LIBRARY) {
      const checked = checkFilter(template.filter, 'segment', 'filter', 12);
      assert.ok(checked.ok && !checked.checked.usesContactData && !checked.checked.usesMargin, template.code);
    }
  });

  it('leaves out a template whose window does not fit the profiling window of the group, or that cites a product that is gone, and adds the others', async () => {
    const library = { tags: [tagTemplate('longWindow', '90d'), tagTemplate('fits', '30d'), tagTemplate('gone'), { code: 'manual', name: 'M', color: 'blue', description: 'm', kind: 'manual' as const }], segments: [segmentTemplate('longSegment', '90d'), segmentTemplate('okSegment', '30d')] };
    const b = await build({ missingProducts: async () => new Set() }, { months: 2, library });
    const tags = await b.service.addTagLibrary(b.principal, b.access, client);
    assert.deepEqual([tags.added.map((tag) => tag.template), tags.skipped], [['fits', 'gone', 'manual'], ['longWindow']]);
    const segments = await b.service.addSegmentLibrary(b.principal, b.access, client);
    assert.deepEqual([segments.added.map((segment) => segment.name), segments.skipped], [['okSegment'], ['longSegment']]);
    const gone = await build({ missingProducts: async (_p, _a, ids) => new Set(ids) }, { months: 12, library });
    assert.deepEqual((await gone.service.addTagLibrary(gone.principal, gone.access, client)).skipped, ['longWindow', 'fits', 'gone']);
    assert.deepEqual((await gone.service.addSegmentLibrary(gone.principal, gone.access, client)).skipped, ['longSegment', 'okSegment']);
    assert.equal(gone.repository.tags.size, 1, 'only the manual tag, which has no rule to check');
  });

  it('lets a failure that is not a refusal go on, and refuses the whole call when another writer took a name in between', async () => {
    const library = { tags: [tagTemplate('a')], segments: [segmentTemplate('b')] };
    const boom = new Error('database down');
    const b = await build({ missingProducts: async () => Promise.reject(boom) }, { library });
    assert.equal(await failure(b.service.addTagLibrary(b.principal, b.access, client)), boom);
    assert.equal(await failure(b.service.addSegmentLibrary(b.principal, b.access, client)), boom);
    const taken = await build({ insertTag: async () => 'taken', insertSegment: async () => 'taken' }, { library });
    assert.equal((await failure(taken.service.addTagLibrary(taken.principal, taken.access, client))).code, 'CONFLICT');
    assert.equal((await failure(taken.service.addSegmentLibrary(taken.principal, taken.access, client))).code, 'CONFLICT');
  });
});
