import { InjectionToken, Signal } from '@angular/core';
import { StatsComparison } from './stats-compare';
import { StatsProgress } from './stats-stream';

/**
 * The state of the request of a page of the statistics, for the cards the page draws itself and
 * projects in the grid of {@link StatsView} (the trend of the tobaccos, games and monopoly, the
 * sold by hour of each store): while the extraction runs they show it as the other cards do, a
 * failure is their error state with "Riprova", and comparing they read side A beside their data.
 */
export interface StatsRequestState {
  /** The extraction is running. */
  readonly loading: Signal<boolean>;
  /** How far the extraction is, `null` before the first line of the server. */
  readonly progress: Signal<StatsProgress | null>;
  /** The user cancelled the extraction. */
  readonly cancelled: Signal<boolean>;
  /** Message of the failure (already translated), `null` without one (a cancel is not a failure). */
  readonly error: Signal<string | null>;
  /** Request id of the failure, for support. */
  readonly requestId: Signal<string | null>;
  /** The line under the title of every card: the period, the hours and, comparing, the reference. */
  readonly subtitle: Signal<string | null>;
  /** What the comparison says of each row and total of the answers, `null` without one. */
  readonly comparison: Signal<StatsComparison | null>;
  /** Stops the extraction. */
  cancel(): void;
  /** Reads the page again (after a cancel or a failure). */
  retry(): void;
}

/** The state of the request of the {@link StatsView} a card is projected in. */
export const STATS_REQUEST = new InjectionToken<StatsRequestState>('STATS_REQUEST');
