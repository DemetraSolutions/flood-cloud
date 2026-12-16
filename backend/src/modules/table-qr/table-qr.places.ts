import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS } from '../../shared/http/list.ts';
import { bounded } from '../../shared/security/scope/bounded.ts';
import { readTableQrPlace } from '../../shared/security/scope/group-mirror.ts';
import { placesScopeFilter } from '../../shared/security/scope/scope-filters.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { either } from '../sales/sales.filters.ts';
import type { TableQrBill, TableQrPlace, TableQrRoom, TableQrTable } from './table-qr.types.ts';

/** Most tables a place has for the QR codes (a longer list is cut): the bound of the work of a resolution and of a page. */
export const MAX_TABLE_QR_TABLES = 1000;

/** Most open bills of a place a variable code is compared with. */
export const MAX_TABLE_QR_BILLS = 200;

/** The shape of the id of a table or of a bill that can be in a code: letters, digits, dash and underscore, 64 at most (the id of a table is also the name of a field of the key, so no dot, no `$`). */
export const TABLE_QR_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The id of a bill the store may use for a variable code or a payment: the same shape, the `billId` of `doc/Tasks.md` 9-quattuorvicies.3-quinquies. */
export const CANONICAL_BILL_ID = TABLE_QR_ID;

/** What the QR codes read of a place and of its open bills, in the database of the group the access names. Never anything but the fields listed here. */
export interface TableQrPlaceReader {
  /**
   * Reads a place for the QR codes from the copy of the group (a place in the trash, one outside the perimeter of the caller and one that does not exist are the same `null`): its Flood Pay settings and its rooms with their tables (at most {@link MAX_TABLE_QR_TABLES}; a table without a usable id is left out).
   *
   * @param caller Who asks: the scope of a user or the group of a verified key.
   * @param access Verified access to the group.
   * @param placeId The place.
   * @returns The place, or `null` when the group database has no such place.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  read(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId): Promise<TableQrPlace | null>;
  /**
   * The open bills of a place that the new store wrote with a canonical bill id, without the bills of a subtable (`-N`): at most {@link MAX_TABLE_QR_BILLS}, the most recent first (`floodCloud.savedAt` then `_id`, descending), so when a place has more the cut drops the oldest bills and never an arbitrary part.
   *
   * @param caller Who asks.
   * @param access Verified access to the group.
   * @param placeId The place.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  openBills(caller: ScopeHolder, access: GroupAccess, placeId: ObjectId): Promise<readonly TableQrBill[]>;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

const objectsOf = (value: unknown): Document[] => (Array.isArray(value) ? value.filter((item): item is Document => typeof item === 'object' && item !== null && !Array.isArray(item)) : []);

/** The rooms of a place document, with the tables that have a usable id, cut at {@link MAX_TABLE_QR_TABLES} tables overall. */
function roomsOf(value: unknown): TableQrRoom[] {
  let left = MAX_TABLE_QR_TABLES;
  const rooms: TableQrRoom[] = [];
  for (const room of objectsOf(value)) {
    const id = text(room['id']);
    if (TABLE_QR_ID.test(id)) {
      const tables: TableQrTable[] = objectsOf(room['tables'])
        .filter((table) => TABLE_QR_ID.test(text(table['id'])))
        .slice(0, left)
        .map((table) => ({ id: text(table['id']), name: text(table['name']) }));
      left -= tables.length;
      rooms.push({ id, name: text(room['name']), tables });
    }
  }
  return rooms;
}

/**
 * Builds the reader of the places and of the open bills for the QR codes, over the group database of the verified access.
 *
 * @param databases Database accessor.
 */
export function createTableQrPlaceReader(databases: Databases): TableQrPlaceReader {
  return {
    read: async (caller, access, placeId) => {
      const found = await readTableQrPlace(caller, access, databases, placeId, placesScopeFilter(caller.scope));
      if (found === null) {
        return null;
      }
      const floodPay = ((found['integrations'] as Document | undefined)?.['floodPay'] ?? {}) as Document;
      const qr = (floodPay['qrCodePayment'] ?? {}) as Document;
      return {
        id: placeId,
        name: text(found['name']),
        floodPayEnabled: floodPay['status'] === true,
        qrPaymentEnabled: qr['status'] === true,
        mode: qr['type'] === 'dynamic' ? 'dynamic' : 'static',
        rooms: roomsOf(found['rooms']),
      };
    },

    openBills: async (caller, access, placeId) => {
      const found = await bounded(() =>
        groupDatabaseFor(caller, access, databases)
          .collection('rooms')
          .find(
            { placeId: either(placeId), 'floodCloud.billId': { $type: 'string' }, 'table.originalTable.id': { $not: { $regex: '-[0-9]{1,3}$' } } },
            { projection: { 'table.originalTable.id': 1, 'floodCloud.billId': 1 }, sort: { 'floodCloud.savedAt': -1, _id: -1 }, limit: MAX_TABLE_QR_BILLS, maxTimeMS: LIST_MAX_TIME_MS },
          )
          .toArray(),
      );
      return found.flatMap((document): TableQrBill[] => {
        const tableId = text(((document['table'] as Document | undefined)?.['originalTable'] as Document | undefined)?.['id']);
        const billId = text((document['floodCloud'] as Document | undefined)?.['billId']);
        return TABLE_QR_ID.test(tableId) && CANONICAL_BILL_ID.test(billId) ? [{ tableId, billId }] : [];
      });
    },
  };
}
