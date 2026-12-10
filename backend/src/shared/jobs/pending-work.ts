/**
 * The work a request starts and does not wait for (the creation of the indexes of a group database, which may take minutes on a collection of the legacy): it is remembered here until it settles, so that whoever stops the process, or a
 * test before it drops its databases, can wait for it. Without it a creation that ends after the databases were dropped creates them again.
 */
export interface PendingWork {
  /**
   * Remembers a piece of work until it settles. Its outcome is not touched: the same promise is given back, and a rejection stays the caller's to handle.
   *
   * @param work The promise of the work.
   * @returns `work` itself.
   */
  track<T>(work: Promise<T>): Promise<T>;
  /**
   * Waits until nothing tracked is running, the work tracked while waiting included. It never rejects: a failed piece of work only counts as settled.
   *
   * @returns A promise fulfilled when no tracked work is left.
   */
  idle(): Promise<void>;
}

/**
 * Builds an empty set of pending work.
 *
 * @returns The set.
 * @example
 * const pending = createPendingWork();
 * void pending.track(guard.ensure(principal, access)); // the request goes on
 * await pending.idle(); // at shutdown, before the database clients are closed
 */
export function createPendingWork(): PendingWork {
  const running = new Set<Promise<void>>();
  return {
    track: (work) => {
      const forget = (): void => {
        running.delete(settled);
      };
      const settled: Promise<void> = work.then(forget, forget);
      running.add(settled);
      return work;
    },
    idle: async () => {
      while (running.size > 0) {
        await Promise.all(running);
      }
    },
  };
}
