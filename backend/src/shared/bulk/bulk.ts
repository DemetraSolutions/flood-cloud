/** What became of one item of a bulk call: done (`Done` names how), or skipped for one reason. */
export type BulkResultItem<Done extends string, Issue extends string> = { readonly id: string; readonly outcome: Done } | { readonly id: string; readonly outcome: 'skipped'; readonly issue: Issue };

/** The answer of a bulk call: one result per distinct item, in the order of the request. */
export interface BulkResults<Done extends string, Issue extends string> {
  readonly results: readonly BulkResultItem<Done, Issue>[];
}

/** An id of any kind that has a hexadecimal form (an `ObjectId`). */
export interface HexId {
  toHexString(): string;
}

/**
 * Runs one operation per item, one after the other, each through the same service function as the single-item route, so that every rule of the single operation (permission, perimeter, state,
 * references, activity entry) applies to each item. A refusal of one item becomes a skipped result and never aborts the others; anything else (a fault, `issueOf` answering `null`) is thrown.
 * The ids are de-duplicated, keeping the first occurrence.
 *
 * @param ids The ids of the items (a route caps them).
 * @param done What a successful item is reported as.
 * @param work The single-item operation.
 * @param issueOf The reason an error of the single operation means that the item is skipped, or `null` when the error is a fault.
 * @returns One result per distinct id, in the order of the request.
 * @throws {unknown} Whatever `issueOf` does not recognise.
 */
export async function bulkEach<T extends HexId, Done extends string, Issue extends string>(
  ids: readonly T[],
  done: Done,
  work: (id: T) => Promise<unknown>,
  issueOf: (error: unknown) => Issue | null,
): Promise<BulkResults<Done, Issue>> {
  const results: BulkResultItem<Done, Issue>[] = [];
  for (const id of [...new Map(ids.map((candidate) => [candidate.toHexString(), candidate])).values()]) {
    const hex = id.toHexString();
    try {
      await work(id);
      results.push({ id: hex, outcome: done });
    } catch (error) {
      const issue = issueOf(error);
      if (issue === null) {
        throw error;
      }
      results.push({ id: hex, outcome: 'skipped', issue });
    }
  }
  return { results };
}
