import type { Lease } from './lease.ts';
import type { Logger } from './logger.ts';

/**
 * Longest pause between two rounds of jobs while there is nothing to do, in milliseconds. A round in which no job
 * reported work doubles the pause, from `intervalMs` up to this ceiling; the first round that works brings it back to
 * `intervalMs`. It is a constant, not a setting: it only bounds how late a new record is noticed on an idle queue
 * (30 seconds, against provider calls that take seconds and status checks spaced by minutes), and it must stay far below
 * the liveness window (`HEALTH_STALE_MS`, 180 seconds by default) because the heartbeat does not tick during the pause.
 */
export const IDLE_MAX_INTERVAL_MS = 30_000;

/** The idle pause never exceeds this fraction of the liveness window, whatever the window is set to. */
const IDLE_STALE_FRACTION = 4;

/** What a job receives on every run. */
export interface JobContext {
  /** Fencing epoch of the lease currently held: later steps stamp their writes with it. */
  readonly epoch: number;
  /** Aborted when the lease is lost or the worker shuts down: the job must stop promptly. */
  readonly signal: AbortSignal;
  /**
   * Tells the runner that the job found something to do this round (it claimed or analysed a record): the next round
   * comes after the base interval instead of the idle backoff. May be called any number of times.
   */
  readonly worked: () => void;
}

/** A unit of work run on every round while this instance holds the lease. */
export interface Job {
  /** Stable name, used in logs. */
  readonly name: string;
  /**
   * Runs one round of the job. Errors are logged by the runner and never stop the loop.
   *
   * @param context Epoch and abort signal.
   */
  run(context: JobContext): Promise<void>;
}

/** Collaborators and settings of {@link createRunner}. */
export interface RunnerOptions {
  readonly lease: Lease;
  /** Jobs run sequentially on every round; empty in the skeleton step. */
  readonly jobs: readonly Job[];
  /** Current time in milliseconds since the epoch. */
  readonly clock: () => number;
  /**
   * Resolves after `ms` milliseconds, or as soon as `signal` is aborted (it never rejects).
   * Injected so tests run without real waiting.
   */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly logger: Logger;
  /** Pause between two rounds of jobs while there is work; idle rounds stretch it up to {@link IDLE_MAX_INTERVAL_MS}. */
  readonly intervalMs: number;
  /** Period of lease renewal while held and of acquisition attempts in standby. */
  readonly leaseRenewMs: number;
  /** Lease lifetime: renewals failing for longer than `leaseTtlMs - leaseRenewMs` make the runner give the lease up. */
  readonly leaseTtlMs: number;
  /** Maximum age of the last heartbeat for {@link Runner.isAlive}. */
  readonly staleMs: number;
}

/** The run loop. */
export interface Runner {
  /** Starts the lease loop and the jobs loop (idempotent). */
  start(): void;
  /**
   * Stops the loops (aborting the running jobs), waits for the current round up to `graceMs`, then releases the lease.
   *
   * @param graceMs Maximum wait for the running round.
   */
  stop(graceMs: number): Promise<void>;
  /** Whether the loop ticked within the stale window (standby counts as ticking). */
  isAlive(): boolean;
  /** One iteration of the lease loop: acquire in standby, renew while held. Exposed for tests. */
  leaseStep(): Promise<void>;
  /** One round of jobs, run only while the lease is held, then the heartbeat. Exposed for tests. */
  jobsStep(): Promise<void>;
  /** The pause the jobs loop takes before its next round, in milliseconds. Exposed for tests. */
  jobsPauseMs(): number;
}

/** The lease while this instance holds it. */
interface Held {
  readonly epoch: number;
  readonly controller: AbortController;
  lastRenewOkAt: number;
}

/**
 * Creates the run loop. The lease loop acquires (standby) or renews the lease every `leaseRenewMs`; the jobs loop runs the
 * jobs every `intervalMs` only while the lease is held, and records the heartbeat that feeds the liveness probe.
 * The two loops are independent so a long job never delays a renewal. A job error is logged (name, code and message only)
 * and never stops the loop. On lease loss or shutdown the jobs' signal is aborted.
 *
 * **Idle backoff.** A round with the lease held in which no job called `worked()` and none failed doubles the pause
 * before the next one, up to `max(intervalMs, min(IDLE_MAX_INTERVAL_MS, staleMs / 4))`; a round that worked, a round with
 * a failed job and any round in standby put it back to `intervalMs` (so a failure is retried, and a lease just acquired is
 * used, as promptly as without the backoff). The pause is still cut short by the shutdown signal.
 *
 * @param options Lease, jobs, clock, sleep, logger and timings.
 * @returns The runner.
 */
export function createRunner(options: RunnerOptions): Runner {
  const { lease, jobs, clock, sleep, logger } = options;
  const shutdown = new AbortController();
  let held: Held | null = null;
  let standbyLogged = false;
  let lastTickAt = clock();
  let loops: Promise<unknown> | null = null;
  const idleCapMs = Math.max(options.intervalMs, Math.min(IDLE_MAX_INTERVAL_MS, Math.floor(options.staleMs / IDLE_STALE_FRACTION)));
  let pauseMs = options.intervalMs;

  /** Gives the lease up locally (the jobs are aborted) after it was lost or could not be renewed in time. */
  const drop = (reason: string): void => {
    (held as Held).controller.abort();
    logger.warn(reason, { epoch: (held as Held).epoch });
    held = null;
  };

  const leaseStep = async (): Promise<void> => {
    if (held === null) {
      let epoch: number | null;
      try {
        epoch = await lease.tryAcquire(clock());
      } catch (error) {
        logger.warn('lease acquisition failed', { error });
        return;
      }
      if (epoch === null) {
        if (!standbyLogged) {
          logger.info('standby: another instance holds the lease');
          standbyLogged = true;
        }
        return;
      }
      held = { epoch, controller: new AbortController(), lastRenewOkAt: clock() };
      standbyLogged = false;
      logger.info('lease acquired', { epoch });
      return;
    }
    let renewed: boolean;
    try {
      renewed = await lease.renew(clock());
    } catch (error) {
      logger.warn('lease renewal failed', { error });
      if (clock() - held.lastRenewOkAt > options.leaseTtlMs - options.leaseRenewMs) {
        drop('lease renewal failing for too long: giving the lease up');
      }
      return;
    }
    if (renewed) {
      held.lastRenewOkAt = clock();
    } else {
      drop('lease lost');
    }
  };

  const jobsStep = async (): Promise<void> => {
    lastTickAt = clock();
    const current = held;
    // Standby rounds cost nothing and keep the base interval, so the jobs start promptly once the lease is acquired.
    let busy = current === null;
    if (current !== null) {
      const worked = (): void => {
        busy = true;
      };
      for (const job of jobs) {
        if (current.controller.signal.aborted) {
          break;
        }
        try {
          await job.run({ epoch: current.epoch, signal: current.controller.signal, worked });
        } catch (error) {
          busy = true;
          logger.error('job failed', { job: job.name, error });
        }
      }
    }
    pauseMs = busy ? options.intervalMs : Math.min(idleCapMs, pauseMs * 2);
    lastTickAt = clock();
  };

  const loop = async (step: () => Promise<void>, periodMs: () => number): Promise<void> => {
    while (!shutdown.signal.aborted) {
      await step();
      await sleep(periodMs(), shutdown.signal);
    }
  };

  return {
    leaseStep,
    jobsStep,
    jobsPauseMs: () => pauseMs,

    start() {
      if (loops !== null) {
        return;
      }
      lastTickAt = clock();
      loops = Promise.all([loop(leaseStep, () => options.leaseRenewMs), loop(jobsStep, () => pauseMs)]);
    },

    isAlive() {
      return clock() - lastTickAt <= options.staleMs;
    },

    async stop(graceMs) {
      shutdown.abort();
      held?.controller.abort();
      if (loops !== null) {
        const graceTimer = new AbortController();
        const timedOut = await Promise.race([loops.then(() => false), sleep(graceMs, graceTimer.signal).then(() => true)]);
        graceTimer.abort();
        if (timedOut) {
          logger.warn('the running round did not finish within the grace period', { graceMs });
        }
      }
      try {
        await lease.release(clock());
      } catch (error) {
        logger.error('lease release failed', { error });
      }
    },
  };
}
