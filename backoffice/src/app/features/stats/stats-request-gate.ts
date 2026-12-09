import { inject, InjectionToken, Service } from '@angular/core';
import { Observable } from 'rxjs';

/**
 * Statistics answers the backoffice reads at the same time. The backend lets one user have two
 * statistics queries in progress (`STATS_MAX_IN_FLIGHT_PER_USER`) and refuses the third with
 * `429`: a page whose cards each read their own view would show that refusal on a card.
 */
export const STATS_MAX_PARALLEL_READS = 2;

/** The limit {@link StatsRequestGate} applies: {@link STATS_MAX_PARALLEL_READS}, replaced only by the tests of pages that answer their requests in any order. */
export const STATS_PARALLEL_READS = new InjectionToken<number>('STATS_PARALLEL_READS', {
  factory: () => STATS_MAX_PARALLEL_READS,
});

/**
 * Lets at most {@link STATS_PARALLEL_READS} streamed statistics answers run at the same time:
 * the others wait their turn, in the order they were asked, and start as soon as one ends, fails
 * or is cancelled. A read that is cancelled while it waits never starts.
 */
@Service()
export class StatsRequestGate {
  private readonly limit = inject(STATS_PARALLEL_READS);
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  /**
   * Wraps a read so that it starts only when a slot is free.
   *
   * @param read The cold read (nothing is sent before it is subscribed).
   * @returns The same read, subscribed when its turn comes; unsubscribing frees or gives up its slot.
   */
  queued<T>(read: Observable<T>): Observable<T> {
    return new Observable<T>((subscriber) => {
      let release: (() => void) | null = null;
      const start = (): void => {
        this.running += 1;
        const subscription = read.subscribe(subscriber);
        release = () => {
          subscription.unsubscribe();
          this.running -= 1;
          this.waiting.shift()?.();
        };
      };
      if (this.running < this.limit) {
        start();
      } else {
        this.waiting.push(start);
      }
      return () => {
        if (release === null) {
          this.waiting.splice(this.waiting.indexOf(start), 1);
        } else {
          release();
        }
      };
    });
  }
}
