import { computed, inject, linkedSignal, Signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import type { TableSort } from '../ui/data-table/data-table.types';

/** Query parameters to write to the URL; `null` and `undefined` remove a parameter. */
export type QueryChange = Readonly<Record<string, string | null | undefined>>;

/**
 * The navigation of a list page that keeps its state in the URL: filters, sort and page size as
 * query parameters and the cursor of the page shown, with the cursors of the pages before it.
 */
export interface ListNavigation {
  /** Whether there is a page before the one shown. */
  readonly hasPrevious: Signal<boolean>;
  /**
   * Writes query parameters to the URL of the page, merged with the ones it has.
   *
   * @param change The parameters to set or remove.
   */
  navigate(change: QueryChange): Promise<boolean>;
  /**
   * Changes a filter, the sort or the page size: the first page is shown again.
   *
   * @param change The parameters to set or remove (the cursor is removed).
   */
  change(change: QueryChange): Promise<boolean>;
  /**
   * Shows the next page.
   *
   * @param cursor Cursor of the next page, as the backend gave it.
   */
  next(cursor: string): void;
  /** Shows the page before the one shown. */
  previous(): void;
}

/**
 * Creates the {@link ListNavigation} of a list page, bound to its route. Call it in an injection
 * context (a field initializer).
 *
 * @param cursor The cursor of the page shown (the `cursor` query parameter).
 * @param resetOn What the list depends on besides the URL (the group, the request): when its
 * value changes the pages before the one shown are forgotten.
 *
 * @example
 * protected readonly listNav = createListNavigation(() => this.cursor());
 * // <fc-pagination [hasPrevious]="listNav.hasPrevious()" (previousPage)="listNav.previous()" (nextPage)="listNav.next($event)" />
 */
export function createListNavigation(
  cursor: () => string | null | undefined,
  resetOn: () => unknown = () => undefined,
): ListNavigation {
  const router = inject(Router);
  const route = inject(ActivatedRoute);
  const stack = linkedSignal<unknown, readonly (string | null)[]>({
    source: resetOn,
    computation: () => [],
  });
  const navigate = (change: QueryChange): Promise<boolean> =>
    router.navigate([], { relativeTo: route, queryParams: change, queryParamsHandling: 'merge' });
  return {
    hasPrevious: computed(() => stack().length > 0),
    navigate,
    change(change) {
      stack.set([]);
      return navigate({ ...change, cursor: null });
    },
    next(next) {
      stack.update((all) => [...all, cursor() ?? null]);
      void navigate({ cursor: next });
    },
    previous() {
      const all = stack();
      stack.set(all.slice(0, -1));
      void navigate({ cursor: all[all.length - 1] });
    },
  };
}

/**
 * The sort of a table from the `sort` query parameter of the backend (`name`, `-name`).
 *
 * @param value The parameter: a field, with `-` in front for the descending order.
 */
export function tableSortOf(value: string): TableSort {
  return value.startsWith('-')
    ? { key: value.slice(1), direction: 'desc' }
    : { key: value, direction: 'asc' };
}

/**
 * The `sort` query parameter of the backend for the sort of a table.
 *
 * @param sort The sort the user chose.
 */
export function sortParam(sort: TableSort): string {
  return sort.direction === 'desc' ? `-${sort.key}` : sort.key;
}

/**
 * The `sort` of a list from the URL: the value when it is one of the keys the list sorts by (also
 * with `-` in front for the descending order), the default otherwise.
 *
 * @param value The `sort` query parameter, as the URL has it.
 * @param keys The sort keys the backend accepts for the list.
 * @param fallback The default sort of the list (it may start with `-`).
 */
export function validSort(value: string | undefined, keys: readonly string[], fallback: string): string {
  const key = value?.startsWith('-') ? value.slice(1) : value;
  return value !== undefined && key !== undefined && keys.includes(key) ? value : fallback;
}
