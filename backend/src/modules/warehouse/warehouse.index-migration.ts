import type { Collection, Document } from 'mongodb';

/** The `codeName` of the answers that say there is nothing to drop: the index (or its collection) is not there. */
const NOTHING_TO_DROP: readonly string[] = ['IndexNotFound', 'NamespaceNotFound'];

/**
 * Drops an index the warehouse replaced with a new one (the old ones were keyed on the storage id alone, which is ambiguous: a duplicated point of sale has storages with the same ids). It is idempotent: an index that is not there is not a failure. Call it **after** the new
 * index was created, so the collection is never without one.
 *
 * @param collection The collection that held the old index.
 * @param name The name of the old index.
 * @param replacedBy The name of the new index: when given, the old one is dropped only if the new one exists (a build that is still running, or one that failed, leaves the old index where it is).
 * @throws {Error} Any failure other than "there is no such index".
 */
export async function dropReplacedIndex(collection: Collection<Document>, name: string, replacedBy?: string): Promise<void> {
  try {
    if (replacedBy !== undefined && !(await collection.indexExists(replacedBy))) {
      return;
    }
    await collection.dropIndex(name);
  } catch (error) {
    const codeName = (error as { readonly codeName?: unknown } | null)?.codeName;
    if (typeof codeName !== 'string' || !NOTHING_TO_DROP.includes(codeName)) {
      throw error;
    }
  }
}

/** An index that was replaced: its name and the name of the index that replaces it, in the same collection. */
export interface ReplacedIndex {
  readonly name: string;
  readonly replacedBy: string;
}

/**
 * Drops, one by one, the replaced indexes whose replacement exists (see {@link dropReplacedIndex}). It runs after the creation of the new indexes **and** when that creation answered that an index exists already or is being built, so the old indexes go as soon as the new ones are there, not at the next start.
 *
 * @param collection The collection that held the old indexes (named by the caller, with a literal, so the registry of the collections can check it).
 * @param replaced The indexes to drop.
 * @throws {Error} Any failure other than "there is no such index".
 */
export async function dropReplacedIndexes(collection: Collection<Document>, replaced: readonly ReplacedIndex[]): Promise<void> {
  for (const index of replaced) {
    await dropReplacedIndex(collection, index.name, index.replacedBy);
  }
}
