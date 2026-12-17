import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { IntegratorPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import { tableStateKey } from '../store-table-states/store-table-states.document.ts';
import type { TableQrResolver } from '../table-qr/table-qr.resolver.ts';
import { CANONICAL_BILL_ID } from '../table-qr/table-qr.places.ts';
import type { TableQrMode } from '../table-qr/table-qr.types.ts';
import { projectBill, storeAcceptsTablePayments, unsyncedBill } from './table-bills.projection.ts';
import type { TableBill } from './table-bills.projection.ts';
import type { TableBillReader } from './table-bills.repository.ts';

/** What the integrators read of a table by its code: where it is and, if a bill is open, the bill. */
export interface TableBillView {
  readonly place: { readonly id: string; readonly name: string };
  readonly table: { readonly name: string; readonly roomName: string };
  readonly mode: TableQrMode;
  /** Whether the table has an open bill. A table without one answers `open: false` and `bill: null`. */
  readonly open: boolean;
  readonly bill: TableBill | null;
}

/** The answer of the read: the view and the `ETag` of the bill (`"<ref>.<rev>"`, opaque), `null` when there is no bill or it is not one of the new store. */
export interface TableBillRead {
  readonly view: TableBillView;
  readonly etag: string | null;
}

/** The service of the bills of the tables for the integrators. */
export interface TableBillsService {
  /**
   * Reads the bill of the table a code stands for. The code is resolved by the very resolver of `/table-codes/resolution` (the same checks, the same limits and the same uniform `404`); then the open bill of the table is read in the database of the group and projected.
   * In `dynamic` mode the bill must be the one the code was made for: if that bill is gone by now (closed in the meantime) the table answers `open: false`.
   *
   * @param principal The authenticated integrator.
   * @param code The code, any text.
   * @throws {AppError} As the resolution: `NOT_FOUND`, `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.
   */
  read(principal: IntegratorPrincipal, code: string): Promise<TableBillRead>;
}

/** Collaborators of {@link createTableBillsService}. */
export interface TableBillsServiceDeps {
  readonly resolver: Pick<TableQrResolver, 'resolveTarget'>;
  readonly reader: TableBillReader;
  /** The currency code of a company of the group (`readCompanyCurrency`). */
  readonly currency: (holder: ScopeHolder, access: GroupAccess, companyId: ObjectId) => Promise<string | null>;
  /** Whether the server of the point of sale was seen in the last 150 seconds: the presence the orders of the public API use (`createChannelReader`). */
  readonly online: (access: GroupAccess, placeId: ObjectId) => Promise<boolean>;
  /** Whether the store declared the capability to take payments of tables; defaults to {@link storeAcceptsTablePayments}. */
  readonly storeAccepts?: () => boolean;
}

/** The currency of a bill when the company has none (or its code is not three capital letters): the euro, as the orders of the public API. */
const DEFAULT_CURRENCY = 'EUR';

/** The revision of a stored bill, `0` for one written before the revisions existed. */
const revOf = (cloud: Document | undefined): number => (typeof cloud?.['rev'] === 'number' && Number.isSafeInteger(cloud['rev']) && cloud['rev'] >= 0 ? cloud['rev'] : 0);

/**
 * Builds the service of the bills of the tables for the integrators. The group, the place and the table come from the code and the grant, never from the request; a bill that is not the one written by the key of the new store (a document of the legacy, two documents for the table,
 * a bill without a canonical id) is shown as `notSynced` and nothing of it is exposed.
 *
 * @param deps The resolver, the reader of the bills, the currency of a company, the presence of the store and the capability.
 */
export function createTableBillsService(deps: TableBillsServiceDeps): TableBillsService {
  const { resolver, reader } = deps;
  const storeAccepts = deps.storeAccepts ?? storeAcceptsTablePayments;
  return {
    read: async (principal, code) => {
      const target = await resolver.resolveTarget(principal, code);
      const view = { place: target.place, table: target.table, mode: target.mode };
      const documents = await reader.read(target.holder, target.access, target.placeId, target.tableId);
      const stored = documents[0];
      if (stored === undefined) {
        return { view: { ...view, open: false, bill: null }, etag: null };
      }
      const cloud = stored['floodCloud'] as Document | undefined;
      const billId: unknown = cloud?.['billId'];
      const synced = documents.length === 1 && cloud?.['key'] === tableStateKey(target.placeId, target.tableId) && typeof billId === 'string' && CANONICAL_BILL_ID.test(billId);
      if (synced && target.billId !== null && target.billId !== billId) {
        // A variable code is for one bill: the table was closed and opened again since.
        return { view: { ...view, open: false, bill: null }, etag: null };
      }
      const company: unknown = stored['companyId'];
      const code3 = company instanceof ObjectId ? await deps.currency(target.holder, target.access, company) : null;
      const currency = code3 !== null && /^[A-Z]{3}$/.test(code3) ? code3 : DEFAULT_CURRENCY;
      if (!synced) {
        return { view: { ...view, open: true, bill: unsyncedBill(currency) }, etag: null };
      }
      const ref = target.refOf(billId as string);
      const bill = projectBill(stored, { currency, ref, lineIdOf: (timestampId) => target.lineRefOf(billId as string, timestampId), placeOnline: await deps.online(target.access, target.placeId), storeAccepts: storeAccepts() });
      return { view: { ...view, open: true, bill }, etag: `"${ref}.${revOf(cloud)}"` };
    },
  };
}
