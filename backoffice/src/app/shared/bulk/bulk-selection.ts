import { computed, linkedSignal, Signal } from '@angular/core';

/** The selection of the rows of a list page. */
export interface BulkSelection<T> {
  /** The rows that can be selected. */
  readonly selectable: Signal<readonly T[]>;
  /** The selected rows, in the order of the list. */
  readonly selectedRows: Signal<readonly T[]>;
  /** Whether every selectable row is selected (`false` when there is none). */
  readonly allSelected: Signal<boolean>;
  /** Whether a row is selected. */
  isSelected(row: T): boolean;
  /** Selects or deselects a row. */
  toggle(row: T, on: boolean): void;
  /** Selects every selectable row or none. */
  toggleAll(on: boolean): void;
}

/**
 * Creates the selection of a list page. It starts again from nothing whenever the rows change (a
 * new page, a new filter, a reload after an action), so it never holds a row that is gone.
 *
 * @param rows The rows of the page.
 * @param key The id of a row.
 * @param canSelect Whether a row may be selected (all of them by default).
 */
export function createBulkSelection<T>(
  rows: () => readonly T[],
  key: (row: T) => string,
  canSelect: (row: T) => boolean = () => true,
): BulkSelection<T> {
  const ids = linkedSignal<readonly T[], ReadonlySet<string>>({
    source: rows,
    computation: () => new Set<string>(),
  });
  const selectable = computed(() => rows().filter(canSelect));
  const selectedRows = computed(() => selectable().filter((row) => ids().has(key(row))));
  return {
    selectable,
    selectedRows,
    allSelected: computed(
      () => selectable().length > 0 && selectedRows().length === selectable().length,
    ),
    isSelected: (row) => ids().has(key(row)),
    toggle: (row, on) =>
      ids.update((current) => {
        const next = new Set(current);
        if (on) {
          next.add(key(row));
        } else {
          next.delete(key(row));
        }
        return next;
      }),
    toggleAll: (on) => ids.set(new Set(on ? selectable().map(key) : [])),
  };
}
