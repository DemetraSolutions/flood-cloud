import type { Db, Document, Filter } from 'mongodb';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';

/** Counts only: the report never carries a user name or an id. */
export interface CrmMigrationReport {
  /** Users with role `SA`, trashed and disabled ones included. */
  readonly saUsers: number;
  /** Group administrators that have the `crm` module in their matrix already (granted by this tool or set by hand: either way they are left as they are). */
  readonly alreadyPresent: number;
  /** Group administrators whose matrix is not an object: nothing can be written into it, they are left as they are. */
  readonly skipped: number;
  /** Group administrators with a matrix that is an object and no crm module, left alone because they do not read the statistics (`permissions.stats.r` is not `true`): who could not read the statistics does not get the customers. */
  readonly skippedWithoutStats: number;
  /** Matrices written (`apply`) or that would be written (dry run). */
  readonly granted: number;
  /** Group administrators that have `crm.r` on and no `crm.w` key at all (a matrix from before step ST13c, `{ r: true }`): they get `crm.w` (step ST13c, `crm.w` now grants `crm:manage` and `crm:tag`). A `crm.w` that is present, `false` included, is never turned on: it may be a refusal made on purpose. Written by `apply`, only counted by the dry run. */
  readonly writeGranted: number;
  /** Users that have `crm.w` on already, by role, **before** the change (release note: since step ST13c the flag is effective, so a company or place administrator that has it gets `crm:tag` the moment the release goes out). The roles with none are left out. */
  readonly writeHolders: Readonly<Record<string, number>>;
  /** Writes that failed (0 or 1: the update is one statement). */
  readonly errors: number;
}

/** Options of {@link migrateCrmPermission}. */
export interface CrmMigrationOptions {
  /** `true` writes; `false` only counts. */
  readonly apply: boolean;
  /** Called with the error name (never the message, which may echo data) of a failed write. */
  readonly onError: (errorName: string) => void;
}

/** The group administrators whose matrix is an object that has no `crm` module: the candidates of the tool. */
const CANDIDATES: Filter<Document> = { role: 'SA', $expr: { $eq: [{ $type: '$permissions' }, 'object'] }, 'permissions.crm': { $exists: false } };

/** The group administrators that read the CRM and have no `crm.w` key at all: the ones the tool gives `crm.w`. A key that is there, `false` included, is a decision (of the first release, or made by hand) and is never overridden, so running the tool again never re-enables a deliberate `w: false`. */
const WRITE_CANDIDATES: Filter<Document> = { role: 'SA', 'permissions.crm.r': true, 'permissions.crm.w': { $exists: false } };

/** The candidates that also read the statistics (`permissions.stats.r` is exactly `true`): the ones the tool grants. */
const GRANTABLE: Filter<Document> = { ...CANDIDATES, 'permissions.stats.r': true };

/**
 * Gives every existing group administrator (`role: 'SA'`) that reads the statistics (`permissions.stats.r` is `true`) the read flag of the CRM module (`permissions.crm = { r: true, w: true }`, the role default of step ST13c): the users stored before the module existed have no such key, and a module that is absent grants nothing (no implicit default), so without this
 * tool no existing group administrator would see the CRM. Only a matrix that has no `crm` key is written, and only for a group administrator who has `stats.r` (the others are counted as `skippedWithoutStats`): one that has it (granted by hand, or refused by hand with `r: false`) is never touched, so running it again changes nothing. Then every group administrator that has `crm.r` on and **no `crm.w` key at all** gets `permissions.crm.w = true` (step ST13c: the SA default is read and write, and `crm.w` now grants the definitions and the manual tags). A `crm.w` that exists, `false` included, is never touched: the matrices written by the first release (`{ r: true, w: false }`) are indistinguishable from a refusal made on purpose, so they keep `w: false` and the group administrator turns it on where wanted; running the tool again never re-enables a deliberate `w: false`. The PSA, the dealers, the company and place administrators and the employees
 * are never touched (the first two cannot hold the module at all; the others get it from a group administrator). Only `users` is written, two `updateMany` that set `permissions.crm` and `permissions.crm.w` and nothing else (the dates of the users are left as they are).
 *
 * @param db The common database.
 * @param options Mode and error callback.
 * @returns The counts.
 */
export async function migrateCrmPermission(db: Db, options: CrmMigrationOptions): Promise<CrmMigrationReport> {
  const users = db.collection('users');
  const count = (filter: Filter<Document>): Promise<number> => users.countDocuments(filter, { maxTimeMS: LIST_MAX_TIME_MS });
  const saUsers = await count({ role: 'SA' });
  const alreadyPresent = await count({ role: 'SA', 'permissions.crm': { $exists: true } });
  const candidates = await count(CANDIDATES);
  const grantable = await count(GRANTABLE);
  const skipped = saUsers - alreadyPresent - candidates;
  const skippedWithoutStats = candidates - grantable;
  const writeGranted = await count(WRITE_CANDIDATES);
  const writeHolders: Record<string, number> = {};
  for (const row of await users.aggregate<{ _id: unknown; count: number }>([{ $match: { 'permissions.crm.w': true } }, { $group: { _id: '$role', count: { $sum: 1 } } }, { $sort: { _id: 1 } }], { maxTimeMS: LIST_MAX_TIME_MS }).toArray()) {
    const role = typeof row._id === 'string' ? row._id : 'other';
    writeHolders[role] = (writeHolders[role] ?? 0) + row.count;
  }
  const counts = { saUsers, alreadyPresent, skipped, skippedWithoutStats, writeHolders };
  if (!options.apply) {
    return { ...counts, granted: grantable, writeGranted, errors: 0 };
  }
  try {
    const result = await users.updateMany(GRANTABLE, { $set: { 'permissions.crm': { r: true, w: true } } });
    const written = await users.updateMany(WRITE_CANDIDATES, { $set: { 'permissions.crm.w': true } });
    return { ...counts, granted: result.modifiedCount, writeGranted: written.modifiedCount, errors: 0 };
  } catch (error) {
    options.onError(error instanceof Error ? error.name : typeof error);
    return { ...counts, granted: 0, writeGranted: 0, errors: 1 };
  }
}
