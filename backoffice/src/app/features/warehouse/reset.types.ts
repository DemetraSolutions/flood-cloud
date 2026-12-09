import { BadgeTone } from '../../shared/ui/status-badge/status-badge';

/** The states of the reset of a storage (`doc/API.md`, "Azzeramento di un deposito"). */
export const RESET_STATES = ['queued', 'running', 'completed', 'failed'] as const;

/** State of a reset job. */
export type ResetState = (typeof RESET_STATES)[number];

/** The phases of a reset job, in the order they happen. */
export const RESET_PHASES = ['queued', 'movements', 'stock', 'done'] as const;

/** Phase of a reset job. */
export type ResetPhase = (typeof RESET_PHASES)[number];

/** A reset job (`POST|GET …/warehouse/storage-resets`). */
export interface ResetJob {
  readonly id: string;
  readonly placeId: string;
  readonly storageId: string;
  /** The name of the storage when the reset was asked for. */
  readonly storageName: string;
  readonly state: ResetState;
  /** A phase the client does not know reads as the last one it knows of the state. */
  readonly phase: string;
  readonly cutoff: string | null;
  readonly progress: {
    readonly movementsDeleted: number;
    /** An estimate, `null` when the server could not make it. */
    readonly movementsTotal: number | null;
    readonly productsProcessed: number;
    readonly productsTotal: number | null;
  };
  /** The id of the user who asked for it, `null` when unknown. */
  readonly requestedBy: string | null;
  /** The name of that user; `null` when the user is gone, has no name or is not one of the group. */
  readonly requestedByName: string | null;
  readonly createdAt: string | null;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  /** The generic code of a failure (`internal`, `inventoryOpen`, `featureDisabled`, `placeGone`); `null` for a job that did not fail. */
  readonly error: { readonly code: string } | null;
}

/** How often a running job is read again, in milliseconds. */
export const RESET_POLL_MS = 2000;

/** Size of the page of the history of the resets. */
export const RESET_HISTORY_LIMIT = 10;

const PHASES: ReadonlySet<string> = new Set(RESET_PHASES);

/**
 * Whether a job is still going (waiting or running): the page keeps reading it.
 *
 * @param job The job.
 */
export function isActive(job: Pick<ResetJob, 'state'>): boolean {
  return job.state === 'queued' || job.state === 'running';
}

/**
 * Dictionary key of the label of the phase of a job; an unknown phase reads "queued".
 *
 * @param phase The `phase` of the job.
 */
export function phaseKey(phase: string): string {
  return `WAREHOUSE.RESET.PHASE.${(PHASES.has(phase) ? phase : 'queued').toUpperCase()}`;
}

/**
 * Dictionary key of the label of the state of a job.
 *
 * @param state The `state` of the job.
 */
export function stateKey(state: ResetState): string {
  return `WAREHOUSE.RESET.STATE.${state.toUpperCase()}`;
}

/**
 * Tone of the badge of a state.
 *
 * @param state The `state` of the job.
 */
export function stateTone(state: ResetState): BadgeTone {
  return state === 'completed' ? 'success' : state === 'failed' ? 'danger' : state === 'running' ? 'info' : 'neutral';
}

/** The sentences of the failures that have a code of their own; any other code is an internal error. */
const ERROR_KEYS: Readonly<Record<string, string>> = {
  inventoryOpen: 'WAREHOUSE.RESET.ERROR_INVENTORY_OPEN',
  featureDisabled: 'WAREHOUSE.RESET.ERROR_FEATURE_DISABLED',
  placeGone: 'WAREHOUSE.RESET.ERROR_PLACE_GONE',
};

/**
 * Dictionary key of the sentence that explains why a job failed: the code is generic, the cause is in the log of the
 * server. An internal failure in the recalculation of the stock (the movements are already deleted) says that a new reset
 * of the same storage completes the work.
 *
 * @param error The `error` of the job.
 * @param phase The `phase` the job stopped in.
 */
export function errorKey(error: { readonly code: string }, phase: string): string {
  if (Object.hasOwn(ERROR_KEYS, error.code)) {
    return ERROR_KEYS[error.code];
  }
  return phase === 'stock' ? 'WAREHOUSE.RESET.ERROR_STOCK' : 'WAREHOUSE.RESET.ERROR_INTERNAL';
}

/** A fraction of a total, between 0 and 1; `null` when the total is not known or is not positive. */
function fraction(done: number, total: number | null): number | null {
  return total === null || total <= 0 ? null : Math.min(1, Math.max(0, done / total));
}

/**
 * How far a job is, from 0 to 100: the deletion of the movements is the first half, the recalculation of the stock the
 * second. The totals are estimates, so each half is kept between its bounds. `null` while it cannot be said (queued, or a
 * total that is not known): the bar is then indeterminate.
 *
 * @param job The job.
 */
export function percentOf(job: ResetJob): number | null {
  if (job.state === 'completed' || job.phase === 'done') {
    return 100;
  }
  if (job.phase === 'movements') {
    const part = fraction(job.progress.movementsDeleted, job.progress.movementsTotal);
    return part === null ? null : Math.round(part * 50);
  }
  if (job.phase === 'stock') {
    const part = fraction(job.progress.productsProcessed, job.progress.productsTotal);
    return part === null ? null : 50 + Math.round(part * 50);
  }
  return null;
}
