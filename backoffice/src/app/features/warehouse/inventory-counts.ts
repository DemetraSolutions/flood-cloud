import { DestroyRef, inject, signal } from '@angular/core';
import { createDebouncer, Debouncer } from '../../shared/util/debouncer';
import { chunks, CountEntry, MAX_COUNTS_PER_REQUEST } from './inventory.types';

/** Milliseconds between the last count typed and the save. */
export const COUNT_SAVE_DELAY_MS = 800;

/** What {@link CountSaver} needs of the page. */
export interface CountSaverDeps {
  /** Saves one block of counts (at most {@link MAX_COUNTS_PER_REQUEST}). */
  readonly save: (counts: readonly CountEntry[]) => Promise<unknown>;
  /** The message of a failed save. */
  readonly describe: (error: unknown) => string;
  /** A block was saved (the page reads the progress again). */
  readonly saved: () => void;
}

/**
 * Collects the counts the user types and saves them in blocks of at most 500 per request: a pause after the last count (or
 * a call to {@link flush}, on Enter, on leaving a field, before the confirmation) starts the save. Only the last value of a
 * product is sent. A failed block goes back to the queue (unless the user typed a newer value for the product) and the
 * message stays until the next save works, so nothing typed is lost. The pending counts are saved, as far as possible, when
 * the page is destroyed. It needs an injection context.
 */
export class CountSaver {
  /** Counts typed and not saved yet. */
  readonly pending = signal(0);
  /** A save is running. */
  readonly saving = signal(false);
  /** The message of the last failed save, `null` when the last one worked. */
  readonly error = signal<string | null>(null);

  private readonly queue = new Map<string, CountEntry>();
  private readonly debouncer: Debouncer;
  private running: Promise<void> | null = null;

  constructor(private readonly deps: CountSaverDeps, delay: number = COUNT_SAVE_DELAY_MS) {
    this.debouncer = createDebouncer(delay);
    inject(DestroyRef).onDestroy(() => {
      this.debouncer.cancel();
      void this.flush();
    });
  }

  /**
   * Notes the count of a product and schedules the save.
   *
   * @param productId The product.
   * @param quantity The quantity counted, `null` takes the count away.
   */
  set(productId: string, quantity: number | null): void {
    this.setEntry({ productId, countedQuantity: quantity });
  }

  /**
   * Notes a count with its lots or serial numbers and schedules the save.
   *
   * @param entry The count: the lots, the part with no lot or the serial numbers of a tracked product.
   */
  setEntry(entry: CountEntry): void {
    this.queue.set(entry.productId, entry);
    this.pending.set(this.queue.size);
    this.debouncer.schedule(() => void this.flush());
  }

  /**
   * Saves what is pending now (and what is typed while it runs).
   *
   * @returns `true` when nothing is left unsaved, `false` when a block failed (its counts stay pending).
   */
  async flush(): Promise<boolean> {
    this.debouncer.cancel();
    this.running ??= this.drain().finally(() => {
      this.running = null;
    });
    await this.running;
    return this.queue.size === 0;
  }

  private async drain(): Promise<void> {
    this.saving.set(true);
    try {
      while (this.queue.size > 0) {
        const entries = [...this.queue.values()];
        this.queue.clear();
        for (const [index, block] of chunks(entries, MAX_COUNTS_PER_REQUEST).entries()) {
          try {
            await this.deps.save(block);
          } catch (error) {
            this.requeue(chunks(entries, MAX_COUNTS_PER_REQUEST).slice(index).flat());
            this.error.set(this.deps.describe(error));
            return;
          }
          this.deps.saved();
        }
        this.error.set(null);
      }
    } finally {
      this.saving.set(false);
      this.pending.set(this.queue.size);
    }
  }

  /** Puts back the counts of a failed save, except the ones the user changed meanwhile. */
  private requeue(entries: readonly CountEntry[]): void {
    for (const entry of entries) {
      if (!this.queue.has(entry.productId)) {
        this.queue.set(entry.productId, entry);
      }
    }
  }
}
