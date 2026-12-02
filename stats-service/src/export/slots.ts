import { HttpError } from '../http/errors.ts';

/** Most exports written at the same time by a process: a further one is answered `503 BUSY` before its query runs. */
export const MAX_CONCURRENT_EXPORTS = 2;

/** The slots of the exports a process writes at the same time, shared by every export route (the statistics ones and the advanced report). */
export class ExportSlots {
  readonly #max: number;
  #active = 0;

  /** @param max Most exports at once ({@link MAX_CONCURRENT_EXPORTS} by default). */
  constructor(max: number = MAX_CONCURRENT_EXPORTS) {
    this.#max = max;
  }

  /**
   * Takes a slot. It is checked before the query: a busy process does not start more work than it can finish.
   *
   * @returns The function that gives the slot back (safe to call more than once: only the first call counts).
   * @throws {HttpError} `503 BUSY` with `Retry-After` when every slot is taken.
   */
  reserve(): () => void {
    if (this.#active >= this.#max) {
      throw new HttpError(503, 'BUSY', 'The service is busy, retry shortly', undefined, { 'Retry-After': '1' });
    }
    this.#active += 1;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.#active -= 1;
      }
    };
  }
}
