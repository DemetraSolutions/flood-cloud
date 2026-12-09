import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { memoryLogger } from '../helpers/app.ts';
import { openTestDatabases } from '../helpers/mongo.ts';
import type { TestDatabases } from '../helpers/mongo.ts';
import { accessOfJob, groupJobCaller } from '../../src/shared/jobs/job-access.ts';
import { claimLease, releaseLease, renewLease } from '../../src/shared/jobs/job-lease.ts';
import { createGroupJobRunner, createJobPointers, GROUP_JOB_KEY_PREFIX, jobKeyOf, MAX_POLLED_JOBS } from '../../src/shared/jobs/group-jobs.ts';
import type { JobHandler, JobRef } from '../../src/shared/jobs/group-jobs.ts';
import { createGroupsRepository } from '../../src/shared/security/scope/groups.repository.ts';

/** The leases and the executor of the background jobs of the groups (the base of the reset of a storage and of the confirmation of an inventory) over a real MongoDB. */
let ctx: TestDatabases;
before(async () => {
  ctx = await openTestDatabases();
});
after(async () => ctx.cleanup());

const refOf = (kind = 'test.kind', groupId = new ObjectId(), jobId = new ObjectId()): JobRef => ({ kind, groupId, jobId });
const collection = () => ctx.databases.common().collection('jobs_under_test');

describe('the lease of a job', () => {
  it('is taken by one owner at a time with the clock of the database, renewed only by its owner, and given back', async () => {
    const _id = new ObjectId();
    await collection().insertOne({ _id, active: true });
    const first = await claimLease(collection(), { _id, active: true }, 'one', 60_000);
    assert.equal((first!['lease'] as { owner: string }).owner, 'one');
    assert.ok((first!['lease'] as { until: Date }).until.getTime() > Date.now());
    // Held: nobody else takes it, and a filter that does not match takes nothing.
    assert.equal(await claimLease(collection(), { _id, active: true }, 'two', 60_000), null);
    assert.equal(await claimLease(collection(), { _id, active: false }, 'one', 60_000), null);
    assert.equal(await renewLease(collection(), _id, 'two', 60_000), false);
    assert.equal(await renewLease(collection(), _id, 'one', 120_000), true);
    await releaseLease(collection(), _id, 'two');
    assert.equal((await collection().findOne({ _id }))!['lease'].owner, 'one');
    await releaseLease(collection(), _id, 'one');
    assert.equal((await collection().findOne({ _id }))!['lease'], null);
    // Free again, and taken over when it has passed.
    assert.equal((await claimLease(collection(), { _id }, 'two', 1))!['lease'].owner, 'two');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await claimLease(collection(), { _id }, 'three', 60_000))!['lease'].owner, 'three');
  });

  it('gives a background job the caller of its own group alone', () => {
    const groupId = new ObjectId();
    assert.deepEqual(groupJobCaller(groupId), { scope: { kind: 'group', groupId } });
  });
});

describe('the access of a job', () => {
  it('is issued for a group that exists and is available, and refused for one that is missing, suspended or in the trash', async () => {
    const groupId = new ObjectId();
    const other = new ObjectId();
    const suspended = new ObjectId();
    await ctx.databases.common().collection('groups').insertMany([
      { _id: groupId, status: true, dataCluster: 'cluster0', settings: {} },
      { _id: other, status: true, dataCluster: 'cluster0', settings: {}, trash: true },
      { _id: suspended, status: false, dataCluster: 'cluster0', settings: {} },
    ]);
    const groups = createGroupsRepository(ctx.databases);
    const access = await accessOfJob(groups, groupJobCaller(groupId), groupId);
    assert.equal(access!.groupId.equals(groupId), true);
    assert.equal(await accessOfJob(groups, groupJobCaller(other), other), null);
    assert.equal(await accessOfJob(groups, groupJobCaller(suspended), suspended), null);
    assert.equal(await accessOfJob(groups, groupJobCaller(new ObjectId()), new ObjectId()), null);
    // A job of another group cannot reach this one.
    assert.equal(await accessOfJob(groups, groupJobCaller(other), groupId), null);
  });
});

describe('the pointers of the jobs', () => {
  it('are written once, listed in the order of their keys and removed, and a pointer that is malformed is left out', async () => {
    const pointers = createJobPointers(ctx.databases, () => 1_000);
    const settings = ctx.databases.common().collection('settings');
    await settings.deleteMany({ key: { $regex: `^${GROUP_JOB_KEY_PREFIX}` } });
    const [a, b] = [refOf('a.kind'), refOf('b.kind')];
    await pointers.add(b);
    await pointers.add(a);
    await pointers.add(a);
    await settings.insertMany([{ key: `${GROUP_JOB_KEY_PREFIX}broken`, value: { kind: 1 } }, { key: `${GROUP_JOB_KEY_PREFIX}empty`, value: null }]);
    assert.deepEqual(await pointers.list(), [a, b]);
    // A page starts after the key it is told to continue from.
    assert.deepEqual(await pointers.list(jobKeyOf(a)), [b]);
    assert.deepEqual(await pointers.list(jobKeyOf(b)), []);
    assert.deepEqual(await pointers.list(null), [a, b]);
    await pointers.remove(a);
    await pointers.remove(a);
    assert.deepEqual(await pointers.list(), [b]);
    await pointers.remove(b);
    await settings.deleteMany({ key: { $regex: `^${GROUP_JOB_KEY_PREFIX}` } });
    assert.ok(MAX_POLLED_JOBS > 0);
  });
});

describe('the executor of the jobs', () => {
  async function runner(handlers: Record<string, JobHandler>, maxParallel = 4) {
    const logs = memoryLogger();
    const pointers = createJobPointers(ctx.databases);
    await ctx.databases.common().collection('settings').deleteMany({ key: { $regex: `^${GROUP_JOB_KEY_PREFIX}` } });
    return { pointers, logs, executor: createGroupJobRunner({ pointers, logger: logs.logger, handlers, pollMs: 60_000, maxParallel }) };
  }

  it('runs the handler of every pointer once at a time, removes the pointer of a job that finished and keeps the one that is to be run later', async () => {
    const calls: string[] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { pointers, executor } = await runner({
      done: async (ref) => {
        calls.push(`done:${ref.jobId.toHexString()}`);
        await gate;
        return 'finished';
      },
      wait: async () => {
        calls.push('wait');
        return 'later';
      },
    });
    const [done, wait] = [refOf('done'), refOf('wait')];
    await pointers.add(done);
    await pointers.add(wait);
    await executor.poll();
    // A second poll does not start the job that is running here again.
    await executor.poll();
    release!();
    await executor.idle();
    assert.deepEqual([...new Set(calls)].sort(), [`done:${done.jobId.toHexString()}`, 'wait']);
    assert.deepEqual(await pointers.list(), [wait]);
    await pointers.remove(wait);
  });

  it('respects the limit of jobs at once, logs a handler that fails and a kind nobody handles, and goes on', async () => {
    const { pointers, logs, executor } = await runner(
      {
        boom: async () => {
          throw new Error('handler failed');
        },
      },
      1,
    );
    const [boom, unknown] = [refOf('boom'), refOf('unknown')];
    await pointers.add(boom);
    await pointers.add(unknown);
    await executor.poll();
    await executor.idle();
    // Only one was started by the first poll (the limit); once it is over and its pointer is gone, the next poll finds the other, which nobody handles.
    await pointers.remove(boom);
    await executor.poll();
    await executor.idle();
    const errors = logs.events.filter((event) => event['level'] === 'error');
    assert.equal(errors.length, 2, JSON.stringify(logs.events));
    await pointers.remove(boom);
    await pointers.remove(unknown);
  });

  it('starts at once and then by its timer, can be asked to look now, and tells the handlers to stop when it stops', async () => {
    const seen: boolean[] = [];
    let started: (() => void) | undefined;
    const running = new Promise<void>((resolve) => (started = resolve));
    const { pointers, logs, executor } = await runner({
      slow: async (_ref, context) => {
        started!();
        while (!context.stopped()) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        seen.push(context.stopped());
        return 'later';
      },
    });
    const slow = refOf('slow');
    await pointers.add(slow);
    executor.start();
    await running;
    executor.kick();
    await executor.stop();
    assert.deepEqual(seen, [true]);
    // After it stopped it starts nothing.
    await executor.poll();
    assert.deepEqual(logs.events.filter((event) => event['level'] === 'error'), []);
    await pointers.remove(slow);
  });

  it('reports a poll that fails, and the next poll tries again', async () => {
    const logs = memoryLogger();
    const failing = createGroupJobRunner({ pointers: { add: async () => undefined, remove: async () => undefined, list: async () => Promise.reject(new Error('database down')) }, logger: logs.logger, handlers: {}, pollMs: 60_000, maxParallel: 1 });
    failing.kick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 1);
  });

  it('runs at most one job of a group at a time, and a group with many jobs does not keep the others waiting: the pages rotate', async () => {
    const [crowded, other] = [ObjectId.createFromTime(1), ObjectId.createFromTime(2)];
    const started: string[] = [];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { pointers, executor } = await runner({
      work: async (ref) => {
        started.push(ref.groupId.equals(crowded) ? 'crowded' : 'other');
        await gate;
        return 'finished';
      },
    });
    const settings = ctx.databases.common().collection('settings');
    const many = Array.from({ length: MAX_POLLED_JOBS + 50 }, () => refOf('work', crowded));
    await settings.insertMany(many.map((ref) => ({ key: jobKeyOf(ref), value: { kind: ref.kind, groupId: ref.groupId, jobId: ref.jobId }, updatedAt: new Date() })));
    await pointers.add(refOf('work', other));
    // The first page holds the jobs of the crowded group only; one of them starts, and no second one of the group does.
    await executor.poll();
    assert.deepEqual(started, ['crowded']);
    // The next page continues after the last key of the first one and reaches the other group, while the crowded one still has its job running.
    await executor.poll();
    assert.deepEqual(started, ['crowded', 'other']);
    // The third page is the end of the pointers: the next poll starts again from the first key, and the crowded group is still busy.
    await executor.poll();
    await executor.poll();
    assert.deepEqual(started, ['crowded', 'other']);
    release!();
    await executor.idle();
    await settings.deleteMany({ key: { $regex: `^${GROUP_JOB_KEY_PREFIX}` } });
  });

  it('puts a pointer that answers later or fails again and again in quarantine with one line of log, and tries it again when the quarantine is over', async () => {
    let clock = 1_000;
    const logs = memoryLogger();
    const pointers = createJobPointers(ctx.databases);
    await ctx.databases.common().collection('settings').deleteMany({ key: { $regex: `^${GROUP_JOB_KEY_PREFIX}` } });
    const calls: string[] = [];
    const outcomes: Record<string, 'later' | 'fail' | 'finished'> = { later: 'later', fail: 'fail', recover: 'later' };
    const executor = createGroupJobRunner({
      pointers,
      logger: logs.logger,
      handlers: {
        later: async (ref) => (calls.push(ref.kind), outcomes[ref.kind] === 'finished' ? 'finished' : 'later'),
        fail: async (ref) => {
          calls.push(ref.kind);
          throw new Error('boom');
        },
        recover: async (ref) => (calls.push(ref.kind), outcomes['recover'] === 'finished' ? 'finished' : 'later'),
      },
      pollMs: 60_000,
      maxParallel: 4,
      quarantineAfter: 3,
      quarantineMs: 10_000,
      now: () => clock,
    });
    const [later, fail, recover] = [refOf('later'), refOf('fail'), refOf('recover')];
    for (const ref of [later, fail, recover]) {
      await pointers.add(ref);
    }
    for (let turn = 0; turn < 6; turn += 1) {
      await executor.poll();
      await executor.idle();
    }
    // Three tries each, then nothing: the quarantine holds for the six turns.
    assert.deepEqual(calls.sort(), ['fail', 'fail', 'fail', 'later', 'later', 'later', 'recover', 'recover', 'recover']);
    const warnings = logs.events.filter((event) => event['level'] === 'warn');
    assert.equal(warnings.length, 3, JSON.stringify(logs.events));
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 3, 'a failure is logged each time it happens, until the quarantine, never after');
    // The quarantine passes: one try again; a job that finishes by then has its pointer removed and its strikes forgotten.
    clock += 10_001;
    outcomes['recover'] = 'finished';
    await executor.poll();
    await executor.idle();
    assert.equal(calls.filter((call) => call === 'recover').length, 4);
    assert.deepEqual((await pointers.list()).map((ref) => ref.kind).sort(), ['fail', 'later']);
    // A later pointer that is quarantined again keeps its own count: two more turns are not enough to enter it.
    const after = logs.events.filter((event) => event['level'] === 'warn').length;
    await executor.poll();
    await executor.idle();
    assert.equal(logs.events.filter((event) => event['level'] === 'warn').length, after);
    for (const ref of [later, fail]) {
      await pointers.remove(ref);
    }
  });

  /** A runner over clean pointers whose handlers are given, with a clock the test moves. */
  async function quarantineRunner(handlers: Record<string, JobHandler>, quarantineAfter: number) {
    const logs = memoryLogger();
    const pointers = createJobPointers(ctx.databases);
    await ctx.databases.common().collection('settings').deleteMany({ key: { $regex: `^${GROUP_JOB_KEY_PREFIX}` } });
    const clock = { value: 1_000 };
    const executor = createGroupJobRunner({ pointers, logger: logs.logger, handlers, pollMs: 60_000, maxParallel: 4, quarantineAfter, quarantineMs: 10_000, now: () => clock.value });
    const turn = async () => {
      await executor.poll();
      await executor.idle();
    };
    return { logs, pointers, executor, turn, warnings: () => logs.events.filter((event) => event['level'] === 'warn').length };
  }

  it('does not count an outcome of busy (the lease of another instance) toward the quarantine, and keeps the pointer', async () => {
    let calls = 0;
    const { pointers, turn, warnings } = await quarantineRunner({ held: async () => (calls += 1, 'busy') }, 2);
    const ref = refOf('held');
    await pointers.add(ref);
    for (let index = 0; index < 6; index += 1) {
      await turn();
    }
    assert.equal(calls, 6, 'tried at every turn, never put in quarantine');
    assert.equal(warnings(), 0);
    assert.equal((await pointers.list()).length, 1);
    await pointers.remove(ref);
  });

  it('forgets the strikes and the quarantine of the pointers that no longer exist once a whole rotation has not seen them', async () => {
    let calls = 0;
    const { pointers, turn, warnings } = await quarantineRunner({ slow: async () => (calls += 1, 'later') }, 2);
    const [counted, struck] = [refOf('slow'), refOf('slow')];
    await pointers.add(counted);
    await turn();
    await turn();
    await pointers.add(struck);
    await turn();
    // `counted` is in quarantine by now, `struck` has one strike; both pointers are removed and a poll over nothing prunes the maps.
    assert.equal(warnings(), 1);
    await pointers.remove(counted);
    await pointers.remove(struck);
    await turn();
    // The same pointers come back: the one that was in quarantine runs at once, and the one with a strike starts from zero (two more turns are needed for the quarantine).
    const before = calls;
    await pointers.add(counted);
    await pointers.add(struck);
    await turn();
    assert.equal(calls - before, 2, 'both run at once');
    assert.equal(warnings(), 1, 'one strike each: no quarantine yet');
    await pointers.remove(counted);
    await pointers.remove(struck);
  });

  it('lifts the quarantine of a pointer that is queued or resumed again with kick(ref)', async () => {
    let calls = 0;
    const { pointers, executor, turn, warnings } = await quarantineRunner({ stuck: async () => (calls += 1, 'later') }, 1);
    const ref = refOf('stuck');
    await pointers.add(ref);
    await turn();
    await turn();
    assert.deepEqual([calls, warnings()], [1, 1], 'in quarantine after the first try');
    executor.kick(ref);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await executor.idle();
    assert.equal(calls, 2, 'tried again at once');
    await pointers.remove(ref);
  });

  it('leaves alone, with one line of log, a pointer of a kind nobody handles', async () => {
    const { pointers, logs, executor } = await runner({});
    const unknown = refOf('nobody');
    await pointers.add(unknown);
    for (let turn = 0; turn < 4; turn += 1) {
      await executor.poll();
    }
    assert.equal(logs.events.filter((event) => event['level'] === 'error').length, 1);
    await pointers.remove(unknown);
  });

  it('does not count the stop of the process as an outcome of later', async () => {
    const logs = memoryLogger();
    const pointers = createJobPointers(ctx.databases);
    await ctx.databases.common().collection('settings').deleteMany({ key: { $regex: `^${GROUP_JOB_KEY_PREFIX}` } });
    let started: (() => void) | undefined;
    const running = new Promise<void>((resolve) => (started = resolve));
    let tries = 0;
    const executor = createGroupJobRunner({
      pointers,
      logger: logs.logger,
      handlers: {
        stoppable: async (_ref, context) => {
          tries += 1;
          started!();
          while (!context.stopped()) {
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
          return 'later';
        },
      },
      pollMs: 60_000,
      maxParallel: 1,
      quarantineAfter: 2,
    });
    const ref = refOf('stoppable');
    await pointers.add(ref);
    await executor.poll();
    await running;
    await executor.stop();
    assert.equal(tries, 1);
    assert.deepEqual(logs.events.filter((event) => event['level'] === 'warn'), []);
    await pointers.remove(ref);
  });
});
