import type { ObjectId } from 'mongodb';
import { bulkEach } from '../../shared/bulk/bulk.ts';
import type { BulkResults } from '../../shared/bulk/bulk.ts';
import { AppError } from '../../shared/http/errors.ts';
import { array, object, objectId } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/** Most entries one bulk deletion names: finding the references of an entry can be heavy (a category looks into the products, the promotions and the places), so the batch is small. */
export const MAX_DELETE_MANY = 20;

/** Largest body of the bulk deletion: 20 ids of 24 characters. */
export const DELETE_MANY_BODY_LIMIT = '2kb';

/** Body of `POST …/delete` of a catalog collection: 1 to {@link MAX_DELETE_MANY} ids, nothing else; repeated ids are processed once. */
export const deleteManyBody = object({ ids: array(objectId(), { min: 1, max: MAX_DELETE_MANY }) });

/** Validated body of the bulk deletion. */
export type DeleteManyBody = Infer<typeof deleteManyBody>;

/** Why an entry of the bulk deletion was skipped. */
export type DeleteManyIssue = 'notFound' | 'forbidden' | 'referenced' | 'conflict';

/**
 * The reason an error of the single deletion means that an entry is skipped, or `null` for a fault. `NOT_FOUND` (also an entry outside the perimeter or of another group) is `notFound`,
 * `FORBIDDEN` is `forbidden`, a `CONFLICT` that lists references is `referenced`, a plain `CONFLICT` (the entry changed or went while the request ran) is `conflict`.
 *
 * @param error What the single deletion threw.
 * @returns The issue, or `null` when the error is not a refusal of the deletion.
 */
export function deleteIssueOf(error: unknown): DeleteManyIssue | null {
  if (!(error instanceof AppError)) {
    return null;
  }
  switch (error.code) {
    case 'NOT_FOUND':
      return 'notFound';
    case 'FORBIDDEN':
      return 'forbidden';
    case 'CONFLICT': {
      const detail = error.details?.[0]?.issue;
      if (detail === undefined) {
        return 'conflict';
      }
      return detail === 'referenced' ? 'referenced' : null;
    }
    default:
      return null;
  }
}

/**
 * Deletes several entries, one after the other, each through the very function of the single deletion (permission, perimeter, version read now and checked again atomically, references,
 * activity entry). A refusal of one entry becomes a skipped result and never aborts the others; anything else is thrown. The ids are de-duplicated, keeping the first occurrence.
 *
 * @param ids The ids of the entries (1 to {@link MAX_DELETE_MANY}).
 * @param removeOne The single deletion of one entry.
 * @returns One result per distinct id, in the order of the request.
 * @throws {unknown} Whatever is not a refusal of the single deletion.
 */
export function removeEach(ids: readonly ObjectId[], removeOne: (id: ObjectId) => Promise<void>): Promise<BulkResults<'deleted', DeleteManyIssue>> {
  return bulkEach(ids, 'deleted', removeOne, deleteIssueOf);
}
