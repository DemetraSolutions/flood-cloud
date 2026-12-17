import type { ClientSession, Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { either } from '../sales/sales.filters.ts';

/** Most documents the read of one table returns: one is the bill, more than one is the sign of a table that is not in order (it is `notSynced`), so two are enough to tell, a third is a margin. */
export const MAX_BILL_DOCUMENTS = 3;

/**
 * The fields of a stored bill the integrators' read asks the database for, nothing else: the company (for the currency), the identity written by the new store (`floodCloud.key`, `billId`, `rev`, `savedAt`), the total, the lines with only the fields the projection of the lines uses, the amounts, the
 * states and the `cloudPaymentId` of the payments (the one a payment of the cloud has once the till applied it), and what tells a split bill (the number of subtables, `separation`, `partition`, `groupsSeparation`, `table.partition.quantity`). No customer, operator, note, device, metadata or raw payment ever leaves the database through this read.
 */
export const BILL_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  companyId: 1,
  'floodCloud.key': 1,
  'floodCloud.billId': 1,
  'floodCloud.rev': 1,
  'floodCloud.savedAt': 1,
  finalTotalCheckout: 1,
  'products.timestampId': 1,
  'products.code': 1,
  'products.name': 1,
  'products.qt': 1,
  'products.price.taxed': 1,
  'products.price.discount': 1,
  'products.menuParentId': 1,
  'products.variantParentId': 1,
  'payments.amount': 1,
  'payments.cloudPaymentId': 1,
  'payments.metadata.status': 1,
  separation: 1,
  partition: 1,
  groupsSeparation: 1,
  'table.partition.quantity': 1,
  subtablesCount: { $cond: [{ $isArray: '$table.subtables' }, { $size: '$table.subtables' }, 0] },
});

/** The read of the stored bill of a table for the integrators. */
export interface TableBillReader {
  /**
   * The documents of the table, at most {@link MAX_BILL_DOCUMENTS}, projected with {@link BILL_PROJECTION}: the filter is the place (as an `ObjectId` or as text, the legacy has both) and the table, in the database of the group of the verified access, with a time limit.
   *
   * @param holder The group of the integrator as a holder of a scope.
   * @param access The verified access to the group.
   * @param placeId The place.
   * @param tableId The id of the table.
   * @param session The session of the transaction the read is part of (a payment reads the bill it decides on inside its transaction), none for a plain read.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  read(holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, tableId: string, session?: ClientSession): Promise<Document[]>;
}

/**
 * Builds the reader of the bills of the tables.
 *
 * @param databases Database accessor.
 */
export function createTableBillReader(databases: Databases): TableBillReader {
  return {
    read: (holder, access, placeId, tableId, session) =>
      bounded(() =>
        groupDatabaseFor(holder, access, databases)
          .collection('rooms')
          .find({ placeId: either(placeId), 'table.originalTable.id': tableId }, { projection: { ...BILL_PROJECTION }, limit: MAX_BILL_DOCUMENTS, maxTimeMS: LIST_MAX_TIME_MS, ...(session === undefined ? {} : { session }) })
          .toArray(),
      ),
  };
}
