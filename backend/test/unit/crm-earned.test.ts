import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { EARNED_BUDGET_MS, EARNED_CHUNK, MAX_EARNED_CANDIDATES, createEarnedWriter } from '../../src/modules/crm/crm.earned.ts';
import { fakeCrmRepository, storedEarned, storedTag } from '../helpers/crm-fakes.ts';

const hex = (id: ObjectId): string => id.toHexString();
const ids = (count: number): string[] => Array.from({ length: count }, () => hex(new ObjectId()));
const any = {} as never;

function build(overrides: Parameters<typeof fakeCrmRepository>[0] = {}, now: () => number = () => 1000, budgetMs?: number, indexed = true) {
  const repository = fakeCrmRepository(overrides);
  const warnings: Array<[string, unknown]> = [];
  const failures: Array<[string, unknown]> = [];
  const writer = createEarnedWriter({ repository, indexes: { ensure: async () => indexed }, logger: { warn: (message: string, fields?: unknown) => void warnings.push([message, fields]), error: (message: string, fields?: unknown) => void failures.push([message, fields]) }, now, ...(budgetMs === undefined ? {} : { budgetMs }) });
  const earned = storedEarned();
  repository.tags.set(hex(earned['_id'] as ObjectId), earned);
  const sent = new Map([[hex(earned['_id'] as ObjectId), 1]]);
  const finalize = (candidates: unknown, extra: Record<string, unknown> = {}) => writer.finalize(any, any, sent, { rows: [1], earned: { candidates, truncated: false, ...extra } });
  return { repository, writer, warnings, failures, earned, tagId: hex(earned['_id'] as ObjectId), finalize, sent };
}

describe('the writer of the earned tags', () => {
  it('has the agreed limits', () => {
    assert.deepEqual([MAX_EARNED_CANDIDATES, EARNED_CHUNK, EARNED_BUDGET_MS], [50_000, 1000, 5000]);
  });

  it('gives back a read without candidates as it came, and one that is not an object too', async () => {
    const { writer, sent } = build();
    assert.deepEqual(await writer.finalize(any, any, sent, { rows: [1] }), { rows: [1] });
    assert.equal(await writer.finalize(any, any, sent, 7), 7);
    assert.equal(await writer.finalize(any, any, sent, null), null);
    assert.deepEqual(await writer.finalize(any, any, sent, [1]), [1]);
  });

  it('writes the candidates of a tag that was sent, in chunks, once each, and answers without them', async () => {
    const { finalize, tagId, repository } = build();
    const customers = ids(2500);
    assert.deepEqual(await finalize([{ tagId, revision: 1, customerIds: [...customers, ...customers.slice(0, 10)] }]), { rows: [1], earnedTruncated: false });
    assert.equal(repository.earnedRows.size, 2500);
    assert.equal(repository.calls.filter((call) => call === 'insertEarned').length, 3);
  });

  it('keeps the truncation the service reported, and an empty list writes nothing', async () => {
    const { finalize, tagId, repository } = build();
    assert.deepEqual(await finalize([{ tagId, revision: 1, customerIds: [] }], { truncated: true }), { rows: [1], earnedTruncated: true });
    assert.equal(repository.calls.length, 0);
  });

  it('refuses what is not in the agreed form and logs the counts, never an id', async () => {
    const { finalize, tagId, repository, warnings, writer, sent } = build();
    const customer = ids(1);
    const dropped = [
      { tagId: hex(new ObjectId()), revision: 1, customerIds: customer },
      { tagId, revision: 9, customerIds: customer },
      { tagId, revision: 1, customerIds: [...customer, 'not-an-id'] },
      { tagId, revision: 1, customerIds: 'nope' },
      { tagId: 5, revision: 1, customerIds: customer },
      'garbage',
      null,
    ];
    assert.deepEqual(await finalize(dropped), { rows: [1], earnedTruncated: false });
    assert.equal(repository.earnedRows.size, 0);
    assert.deepEqual(warnings, [['some earned candidates of a CRM read were not in the agreed form: they were dropped', { dropped: 7 }]]);
    warnings.length = 0;
    assert.deepEqual(await finalize('nonsense'), { rows: [1], earnedTruncated: false });
    assert.deepEqual(warnings, []);
    // The same tag twice: the first entry is taken, the second is dropped.
    assert.deepEqual(await finalize([{ tagId, revision: 1, customerIds: customer }, { tagId, revision: 1, customerIds: ids(3) }]), { rows: [1], earnedTruncated: false });
    assert.equal(repository.earnedRows.size, 1);
    assert.deepEqual(warnings.map((entry) => entry[1]), [{ dropped: 1 }]);
    // An earned member that is not an object at all.
    warnings.length = 0;
    assert.deepEqual(await writer.finalize(any, any, sent, { rows: [], earned: [1] }), { rows: [], earnedTruncated: false });
    assert.deepEqual(warnings.map((entry) => entry[1]), [{ reason: 'shape' }]);
  });

  it('takes at most 50 000 candidates in all and says the rest was left out', async () => {
    const { finalize, tagId, repository } = build();
    const answer = await finalize([{ tagId, revision: 1, customerIds: ids(MAX_EARNED_CANDIDATES + 5) }]);
    assert.deepEqual(answer, { rows: [1], earnedTruncated: true });
    assert.equal(repository.earnedRows.size, MAX_EARNED_CANDIDATES);
  });

  it('writes nothing for a tag that is gone, changed, no longer earned or no longer automatic', async () => {
    const changes: Array<(b: ReturnType<typeof build>) => unknown> = [
      (b: ReturnType<typeof build>) => b.repository.tags.delete(b.tagId),
      (b: ReturnType<typeof build>) => b.repository.tags.set(b.tagId, { ...b.earned, ruleRevision: 2 }),
      (b: ReturnType<typeof build>) => b.repository.tags.set(b.tagId, { ...b.earned, rule: { ...(b.earned['rule'] as object), mode: 'dynamic' } }),
      (b: ReturnType<typeof build>) => b.repository.tags.set(b.tagId, storedTag({ _id: b.earned['_id'] })),
    ];
    for (const change of changes) {
      const b = build();
      change(b);
      assert.deepEqual(await b.finalize([{ tagId: b.tagId, revision: 1, customerIds: ids(3) }]), { rows: [1], earnedTruncated: true });
      assert.equal(b.repository.earnedRows.size, 0);
    }
  });

  it('removes only the rows it inserted when the rule of the tag changes in the middle of the write, and stops', async () => {
    let calls = 0;
    const b = build();
    // The rows another read wrote for the same tag a moment before: they are not this write's to take back.
    const others = await b.repository.insertEarned(any, any, ObjectId.createFromHexString(b.tagId), ids(5).map((id) => ObjectId.createFromHexString(id)), new Date());
    assert.equal(others.length, 5);
    const insert = b.repository.insertEarned;
    b.repository.insertEarned = async (...args) => {
      calls += 1;
      const inserted = await insert(...args);
      b.repository.tags.set(b.tagId, { ...b.earned, ruleRevision: 2 });
      return inserted;
    };
    assert.deepEqual(await b.finalize([{ tagId: b.tagId, revision: 1, customerIds: ids(2500) }]), { rows: [1], earnedTruncated: true });
    assert.equal(calls, 1, 'no chunk after the change');
    assert.equal(b.repository.earnedRows.size, 5, 'only the rows of the other read are left');
    assert.ok(b.repository.calls.includes('deleteRows'));
  });

  it('keeps what it wrote when the tag is only renamed, recolored or described again in the middle of the write', async () => {
    const b = build();
    const insert = b.repository.insertEarned;
    b.repository.insertEarned = async (...args) => {
      const inserted = await insert(...args);
      b.repository.tags.set(b.tagId, { ...b.earned, name: 'Rinominato', color: 'red', description: 'x', revision: 2 });
      return inserted;
    };
    assert.deepEqual(await b.finalize([{ tagId: b.tagId, revision: 1, customerIds: ids(2500) }]), { rows: [1], earnedTruncated: false });
    assert.equal(b.repository.earnedRows.size, 2500);
    assert.ok(!b.repository.calls.includes('deleteRows'));
  });

  it('looks again at the contacts of every chunk, for the tag it wrote', async () => {
    const seen: Array<[number, string[]]> = [];
    const b = build({
      purgeIneligible: async (_p, _a, customers, tagIds) => {
        seen.push([customers.length, tagIds.map(hex)]);
        return 0;
      },
    });
    await b.finalize([{ tagId: b.tagId, revision: 1, customerIds: ids(2500) }]);
    assert.deepEqual(seen, [[1000, [b.tagId]], [1000, [b.tagId]], [500, [b.tagId]]]);
  });

  it('writes nothing while the indexes of the CRM are not there, and says so', async () => {
    const b = build({}, () => 1000, undefined, false);
    assert.deepEqual(await b.finalize([{ tagId: b.tagId, revision: 1, customerIds: ids(3) }]), { rows: [1], earnedTruncated: true });
    assert.equal(b.repository.earnedRows.size, 0);
    assert.deepEqual(b.warnings, [['the earned tags of a CRM read were not written: the indexes of the CRM are not there', { pending: 1 }]]);
    // Nothing to write: the indexes are not even asked about.
    assert.deepEqual(await b.finalize([{ tagId: b.tagId, revision: 1, customerIds: [] }]), { rows: [1], earnedTruncated: false });
  });

  it('stops when its time is over and says so', async () => {
    let clock = 0;
    const b = build({}, () => clock, 100);
    b.repository.insertEarned = async (_p, _a, _tagId, customers) => {
      clock += 500;
      return customers.map(() => new ObjectId());
    };
    assert.deepEqual(await b.finalize([{ tagId: b.tagId, revision: 1, customerIds: ids(3000) }]), { rows: [1], earnedTruncated: true });
  });

  it('never throws: a failing write is logged by the kind of failure alone and the other tags still go on', async () => {
    const other = storedEarned({ name: 'Altro' });
    const b = build({
      findTag: async (_p, _a, id) => {
        if (hex(id) === hex(other['_id'] as ObjectId)) {
          throw Object.assign(new TypeError('secret detail 123'), { code: 1 });
        }
        return b.repository.tags.get(hex(id)) ?? null;
      },
    });
    const otherId = hex(other['_id'] as ObjectId);
    b.repository.tags.set(otherId, other);
    b.sent.set(otherId, 1);
    const answer = await b.finalize([{ tagId: otherId, revision: 1, customerIds: ids(2) }, { tagId: b.tagId, revision: 1, customerIds: ids(2) }]);
    assert.deepEqual(answer, { rows: [1], earnedTruncated: true });
    assert.equal(b.repository.earnedRows.size, 2);
    assert.deepEqual(b.failures, [['the earned tags of a CRM read could not be written', { errorName: 'TypeError', written: 0, failedTags: 1 }]]);
    assert.ok(!JSON.stringify(b.failures).includes('secret'));
    // A thrown value that is not an error is named by its type.
    const c = build({
      insertEarned: async () => {
        throw 'plain text';
      },
    });
    assert.deepEqual(await c.finalize([{ tagId: c.tagId, revision: 1, customerIds: ids(1) }]), { rows: [1], earnedTruncated: true });
    assert.deepEqual(c.failures.map(([, fields]) => (fields as { errorName: string }).errorName), ['string']);
  });
});
