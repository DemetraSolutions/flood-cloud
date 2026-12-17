import { SetupState } from '../product-categories/category-place-setup';

/** Anything that sits in a storage of a store. */
export interface InStorage {
  readonly placeId: string;
  readonly storageId: string;
}

/**
 * The name of a storage with the name of its store ("Centro › Magazzino"); the id stands in for a
 * name that is not (or not yet) known.
 *
 * @param placeNames Names of the stores by id.
 * @param states What was read of the stores (their storages).
 * @param where Store and storage.
 */
export function storageText(
  placeNames: ReadonlyMap<string, string>,
  states: ReadonlyMap<string, SetupState>,
  where: InStorage,
): string {
  const state = states.get(where.placeId);
  const storage =
    state?.status === 'ready'
      ? state.setup.storages.find((candidate) => candidate.id === where.storageId)
      : undefined;
  return `${placeNames.get(where.placeId) ?? where.placeId} › ${storage?.name ?? where.storageId}`;
}

/** The ids of the stores of some rows, each once. */
export function placeIdsOf(rows: readonly InStorage[]): string[] {
  return [...new Set(rows.map((row) => row.placeId))];
}
