import { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../http/list.ts';
import type { Logger } from '../logging/logger.ts';

/** Prefix of the key of the pointer to a job in `common.settings`. */
export const GROUP_JOB_KEY_PREFIX = 'GROUP_JOB:';

/** The upper bound of the keys of the pointers (the character after `:`), to read them all as a range of the unique index on `key`. */
const GROUP_JOB_KEY_END = 'GROUP_JOB;';

/** The most pointers one poll reads: more jobs than that are served in the following polls, rotating over the order of their keys (a poll continues after the last key the previous one saw), so a group with many jobs never hides the others. */
export const MAX_POLLED_JOBS = 200;

/** A job of a group that a background executor runs: what it is, the group whose database holds it, and its document. */
export interface JobRef {
  /** The kind of job; the executor that handles it is registered under it. */
  readonly kind: string;
  readonly groupId: ObjectId;
  /** The `_id` of the job document in its collection of the group database. */
  readonly jobId: ObjectId;
}

/** The pointers to the jobs that are active. The job itself lives in the database of its group; the pointer only lets an executor find it without looking into every group. */
export interface JobPointers {
  /** Registers a job (idempotent). It is written **before** the job document, so a crash between the two leaves a pointer to nothing, which the executor cleans up, never a job nobody runs. */
  add(ref: JobRef): Promise<void>;
  /** Removes the pointer of a job that is over (idempotent). */
  remove(ref: JobRef): Promise<void>;
  /**
   * One page of the pointers, in the order of their keys, at most {@link MAX_POLLED_JOBS}.
   *
   * @param after The key ({@link jobKeyOf}) of the last pointer of the previous page: the page starts after it. `null` or absent for the first page.
   */
  list(after?: string | null): Promise<JobRef[]>;
}

/** The key of the pointer of a job in `common.settings`: what {@link JobPointers.list} continues after. */
export const jobKeyOf = (ref: JobRef): string => `${GROUP_JOB_KEY_PREFIX}${ref.kind}:${ref.groupId.toHexString()}:${ref.jobId.toHexString()}`;

/**
 * Builds the pointers over `common.settings` (`{ key: 'GROUP_JOB:<kind>:<groupId>:<jobId>', value: { kind, groupId, jobId }, updatedAt }`, unique `key`).
 *
 * @param databases Database accessor.
 * @param now Clock in epoch milliseconds.
 */
export function createJobPointers(databases: Databases, now: () => number = Date.now): JobPointers {
  const settings = () => databases.common().collection('settings');
  return {
    add: async (ref) => {
      await settings().updateOne({ key: jobKeyOf(ref) }, { $set: { value: { kind: ref.kind, groupId: ref.groupId, jobId: ref.jobId }, updatedAt: new Date(now()) } }, { upsert: true });
    },
    remove: async (ref) => {
      await settings().deleteOne({ key: jobKeyOf(ref) });
    },
    list: async (after = null) => {
      const found = await settings().find({ key: after === null ? { $gte: GROUP_JOB_KEY_PREFIX, $lt: GROUP_JOB_KEY_END } : { $gt: after, $lt: GROUP_JOB_KEY_END } }, { projection: { value: 1 }, sort: { key: 1 }, limit: MAX_POLLED_JOBS, maxTimeMS: LIST_MAX_TIME_MS }).toArray();
      return found.flatMap((document) => {
        const value = document['value'] as { kind?: unknown; groupId?: unknown; jobId?: unknown } | null;
        return typeof value?.kind === 'string' && value.groupId instanceof ObjectId && value.jobId instanceof ObjectId ? [{ kind: value.kind, groupId: value.groupId, jobId: value.jobId }] : [];
      });
    },
  };
}

/**
 * What a handler tells the runner: `finished` (the job is over), `later` (it did not run to the end: the group is not available or the process is stopping) or `busy` (another instance holds a valid lease on the job, which is that instance's to run: it is not a failure of
 * this one and never counts toward the quarantine).
 */
export type JobOutcome = 'finished' | 'later' | 'busy';

/** What the runner gives a handler. */
export interface JobContext {
  /** `true` once the process is shutting down: the handler finishes the block it is in, gives the lease back and returns `later`. */
  readonly stopped: () => boolean;
}

/**
 * Runs one job until it is over, or until it cannot go on now. It claims the lease itself, runs its blocks (renewing the lease and pausing between them) and records how it ended in the job document. It returns `finished` when the job is over (done, failed, or gone: the pointer is removed) and `later`
 * when it did not run it to the end (the group is not available, or the process is stopping), or `busy` when another instance holds the lease: the pointer stays and a later poll tries again. It may throw only for a failure it could not record (the database is down): the runner logs it and the next poll tries again.
 */
export type JobHandler = (ref: JobRef, context: JobContext) => Promise<JobOutcome>;

/** The executor of the background jobs of the groups. */
export interface GroupJobRunner {
  /** Starts polling: once now and then every poll interval. The timer never keeps the process alive. */
  start(): void;
  /**
   * Asks for a poll right away (a job was just created or taken up again); never rejects.
   *
   * @param ref The job that was just queued or resumed, if any: its strikes and its quarantine in this process are cleared, so the poll tries it at once.
   */
  kick(ref?: JobRef): void;
  /** One poll: starts the handler of every pointer not already running here, up to the limit of parallel jobs. Resolves when they are started, not when they are over. */
  poll(): Promise<void>;
  /** Waits for the jobs that run now (tests, and the shutdown). */
  idle(): Promise<void>;
  /** Stops polling, tells the running handlers to stop at the end of their block and waits for them. */
  stop(): Promise<void>;
}

/** Consecutive `later` outcomes or failures of one pointer after which it is put in quarantine, by default. */
export const DEFAULT_QUARANTINE_AFTER = 20;

/** How long a pointer in quarantine is left alone, by default. */
export const DEFAULT_QUARANTINE_MS = 300_000;

/** What {@link createGroupJobRunner} needs. */
export interface GroupJobRunnerDeps {
  readonly pointers: JobPointers;
  readonly logger: Logger;
  /** The handlers by kind of job. */
  readonly handlers: Readonly<Record<string, JobHandler>>;
  /** Milliseconds between two polls. */
  readonly pollMs: number;
  /** How many jobs this process runs at once, over all the groups (and never more than one of the same group). */
  readonly maxParallel: number;
  /** Consecutive `later` outcomes or failures of one pointer after which it is put in quarantine ({@link DEFAULT_QUARANTINE_AFTER} when absent). */
  readonly quarantineAfter?: number;
  /** Milliseconds a pointer stays in quarantine ({@link DEFAULT_QUARANTINE_MS} when absent); a pointer of a kind nobody handles stays until the process restarts. */
  readonly quarantineMs?: number;
  /** Clock in epoch milliseconds (tests move it). */
  readonly now?: () => number;
}

/**
 * Builds the executor of the background jobs: a poll reads one page of the pointers and starts a handler for each job that does not run here yet, up to `maxParallel`, **never two of the same group at once** (a group with many jobs takes one slot, not all of them). The pages
 * rotate: each poll continues after the last key the previous one read and starts again from the first when the pointers end, so no group is always last. A pointer whose handler answers `later` or fails `quarantineAfter` times in a row is left alone for `quarantineMs` (one line of
 * log when it enters, none while it stays; the counters of pointers that no longer exist are dropped when a whole rotation over the pointers has not seen them), and a pointer of a kind nobody handles is left alone until the process restarts (one line of log): neither is ever an error at every turn. Nothing is shared between processes but the lease each handler takes on its job document, so any
 * number of instances may poll and each job is run by one of them at a time (a handler that finds the lease of another instance answers `busy`, which is no strike toward the quarantine); a job whose instance dies is taken over when its lease has passed, and resumes from the state saved in its document.
 *
 * @param deps The collaborators.
 */
export function createGroupJobRunner(deps: GroupJobRunnerDeps): GroupJobRunner {
  const running = new Map<string, Promise<void>>();
  const busyGroups = new Set<string>();
  /** Consecutive `later` outcomes or failures by pointer key. */
  const strikes = new Map<string, number>();
  /** Quarantined pointers by key: the instant they are tried again (`Infinity`: never in this process). */
  const quarantined = new Map<string, number>();
  const quarantineAfter = deps.quarantineAfter ?? DEFAULT_QUARANTINE_AFTER;
  const quarantineMs = deps.quarantineMs ?? DEFAULT_QUARANTINE_MS;
  const now = deps.now ?? Date.now;
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  let cursor: string | null = null;
  /** The keys of the pointers read since the rotation started. */
  const seen = new Set<string>();
  const strike = (ref: JobRef, key: string): void => {
    const count = (strikes.get(key) ?? 0) + 1;
    if (count >= quarantineAfter) {
      strikes.delete(key);
      quarantined.set(key, now() + quarantineMs);
      deps.logger.warn('a background job is put in quarantine after repeated outcomes of "later" or failures', { kind: ref.kind, groupId: ref.groupId.toHexString(), jobId: ref.jobId.toHexString(), attempts: count, seconds: Math.round(quarantineMs / 1000) });
    } else {
      strikes.set(key, count);
    }
  };
  const settle = async (ref: JobRef, key: string, handler: JobHandler): Promise<void> => {
    try {
      const outcome = await handler(ref, { stopped: () => stopping });
      if (outcome === 'finished') {
        strikes.delete(key);
        await deps.pointers.remove(ref);
      } else if (outcome === 'later' && !stopping) {
        strike(ref, key);
      }
    } catch (error) {
      deps.logger.error('a background job failed to run, it is tried again at the next poll', { kind: ref.kind, groupId: ref.groupId.toHexString(), error });
      strike(ref, key);
    }
  };
  /** Whether a pointer is left alone now; a quarantine that has passed is lifted. */
  const isQuarantined = (key: string): boolean => {
    const until = quarantined.get(key);
    if (until === undefined) {
      return false;
    }
    if (until > now()) {
      return true;
    }
    quarantined.delete(key);
    return false;
  };
  const poll = async (): Promise<void> => {
    if (stopping) {
      return;
    }
    const page = await deps.pointers.list(cursor);
    cursor = page.length >= MAX_POLLED_JOBS ? jobKeyOf(page[page.length - 1]!) : null;
    for (const ref of page) {
      seen.add(jobKeyOf(ref));
    }
    if (cursor === null) {
      // A whole rotation is over: what it did not see is gone, so its counters go too (the maps never grow past the pointers that exist).
      for (const key of [...strikes.keys(), ...quarantined.keys()]) {
        if (!seen.has(key)) {
          strikes.delete(key);
          quarantined.delete(key);
        }
      }
      seen.clear();
    }
    for (const ref of page) {
      const key = jobKeyOf(ref);
      const group = ref.groupId.toHexString();
      if (running.size >= deps.maxParallel) {
        break;
      }
      if (running.has(key) || busyGroups.has(group) || isQuarantined(key)) {
        continue;
      }
      const handler = deps.handlers[ref.kind];
      if (handler === undefined) {
        quarantined.set(key, Number.POSITIVE_INFINITY);
        deps.logger.error('a background job has a kind nobody handles, it is left alone', { kind: ref.kind, groupId: group });
        continue;
      }
      busyGroups.add(group);
      running.set(key, settle(ref, key, handler).finally(() => {
        running.delete(key);
        busyGroups.delete(group);
      }));
    }
  };
  const kick = (ref?: JobRef): void => {
    if (ref !== undefined) {
      strikes.delete(jobKeyOf(ref));
      quarantined.delete(jobKeyOf(ref));
    }
    poll().catch((error: unknown) => deps.logger.error('polling the background jobs failed', { error }));
  };
  return {
    start: () => {
      kick();
      timer = setInterval(kick, deps.pollMs);
      timer.unref();
    },
    kick,
    poll,
    idle: async () => {
      await Promise.allSettled([...running.values()]);
    },
    stop: async () => {
      stopping = true;
      clearInterval(timer);
      await Promise.allSettled([...running.values()]);
    },
  };
}
