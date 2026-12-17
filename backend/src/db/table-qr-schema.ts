import type { IndexSpec } from './collections.ts';

/** Most tables whose generation (`gens`) one key document keeps: the most tables a place may have (`doc/Tasks.md` 9-quattuorvicies.3-quinquies). A regeneration that would add one more is refused. */
export const MAX_TABLE_QR_GENERATIONS = 1000;

/**
 * Indexes of `common.tableQrKeys` (the keys of the QR codes of the tables; the code must find its group, so they live in the common database):
 * - **the key identifier is unique** (a code is resolved by it, and `kid` is chosen at random);
 * - **one active key per place, guaranteed by the database** (partial unique index on the active ones; a revoked key stays for the history and a new one can be made).
 */
export const TABLE_QR_KEYS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'kid_1', key: { kid: 1 }, unique: true },
  { name: 'groupId_1_placeId_1_active', key: { groupId: 1, placeId: 1 }, unique: true, partialFilterExpression: Object.freeze({ status: 'active' }) },
]);
