import type { IndexSpec } from './collections.ts';

/**
 * Indexes of `common.tablePaymentRefs` (the map from the id of a payment of a table to where it lives: `{ _id: paymentId, groupId, placeId, integratorId, createdAt }`; an operation on a payment names only its id, and the group is found here):
 * - **`_id` is the id of the payment**, unique by itself;
 * - **by group**, for the deletion of a group that is purged and for the groups an integrator is in;
 * - **by integrator and group**, for the release of the holds of an integrator whose access ended;
 * - **by creation and group**, for the release of every hold when the partner API is switched off: only the payments made in the last minutes can still be held, so the walk starts from a range of `createdAt`.
 */
export const TABLE_PAYMENT_REFS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'groupId_1', key: { groupId: 1 } },
  { name: 'integratorId_1_groupId_1', key: { integratorId: 1, groupId: 1 } },
  { name: 'createdAt_1_groupId_1', key: { createdAt: 1, groupId: 1 } },
]);

/** Indexes of `tablePaymentProviders` in the common database: the collections of the payments of the tables an integrator reported, unique per integrator over **all** the groups (a `providerReference` identifies one collection at the provider, whatever the group), and the group for the purge. */
export const TABLE_PAYMENT_PROVIDERS_INDEXES: readonly IndexSpec[] = Object.freeze([
  { name: 'integratorId_1_providerReference_1', key: { integratorId: 1, providerReference: 1 }, unique: true },
  { name: 'groupId_1', key: { groupId: 1 } },
]);
