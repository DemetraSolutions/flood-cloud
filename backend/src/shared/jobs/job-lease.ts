import type { Collection, Document, Filter, ObjectId } from 'mongodb';

/** The expiry of a lease, as an expression of the clock of the database (`$$NOW`), never the one of this server: an instance whose clock is ahead cannot take a lease that is still valid. */
const expiry = (leaseMs: number): Document => ({ $dateAdd: { startDate: '$$NOW', unit: 'millisecond', amount: leaseMs } });

/**
 * Takes the lease of one job document with one atomic conditional write: the document must match `filter` and have no lease, or one that has expired (judged on the clock of the database). Two instances that try at the same time cannot both succeed, and a job whose
 * executor died is taken over once its lease has passed, so it resumes by itself.
 *
 * @param collection The collection of the jobs of a group.
 * @param filter Which job (its `_id` and the states that may run).
 * @param owner A random identifier of this claim.
 * @param leaseMs How long the lease lasts when it is taken or renewed.
 * @returns The job as it is now, or `null` when it does not match (not there, finished, or leased to someone else).
 */
export function claimLease(collection: Collection<Document>, filter: Filter<Document>, owner: string, leaseMs: number): Promise<Document | null> {
  return collection.findOneAndUpdate({ $and: [filter, { $expr: { $or: [{ $ne: [{ $type: '$lease.until' }, 'date'] }, { $lte: ['$lease.until', '$$NOW'] }] } }] }, [{ $set: { lease: { owner: { $literal: owner }, until: expiry(leaseMs) } } }], { returnDocument: 'after' });
}

/**
 * Moves the expiry of a lease forward.
 *
 * @returns `false` when the lease is no longer this owner's (it expired and someone took the job): the executor must stop at once.
 */
export async function renewLease(collection: Collection<Document>, id: ObjectId, owner: string, leaseMs: number): Promise<boolean> {
  return (await collection.updateOne({ _id: id, 'lease.owner': owner }, [{ $set: { 'lease.until': expiry(leaseMs) } }])).matchedCount === 1;
}

/** Gives a lease back, so another instance may take the job at once; a lease that is no longer this owner's is not touched. */
export async function releaseLease(collection: Collection<Document>, id: ObjectId, owner: string): Promise<void> {
  await collection.updateOne({ _id: id, 'lease.owner': owner }, { $set: { lease: null } });
}
