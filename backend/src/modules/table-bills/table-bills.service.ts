import { ObjectId } from 'mongodb';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { createChannelReader } from '../public-orders/public-orders.channel.ts';
import type { IntegratorPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { TableQrResolver, TableTarget } from '../table-qr/table-qr.resolver.ts';
import type { TableQrMode } from '../table-qr/table-qr.types.ts';
import { EMPTY_LEDGER, TABLE_PAYMENTS_CAPABILITY, projectBill, unsyncedBill } from './table-bills.projection.ts';
import type { LedgerFacts, TableBill } from './table-bills.projection.ts';
import type { TableBillReader } from './table-bills.repository.ts';
import { readStoredBill } from './table-bills.stored.ts';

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
  /** What is known of the server of the point of sale: seen in the last 150 seconds (the presence the orders of the public API use, `createChannelReader`), and the capability to take payments of tables it declared. */
  readonly store: (access: GroupAccess, placeId: ObjectId) => Promise<StoreReadiness>;
  /** What the payments of the cloud say about a bill of the table the code was resolved to (the ledger, step PG4); a read that has none sees the bill without payments of the cloud. */
  readonly ledger?: (target: TableTarget, billId: string) => Promise<LedgerFacts>;
}

/** What is known of the server of a point of sale. */
export interface StoreReadiness {
  /** The server was seen in the last 150 seconds. */
  readonly online: boolean;
  /** The server declared the capability to take payments of tables (and it was not forgotten since). */
  readonly acceptsTablePayments: boolean;
  /** The active store key of the place, `null` when it has none: the capability and the gate of the holds belong to it. */
  readonly keyId: ObjectId | null;
}

/**
 * What is known of the server of a point of sale, from its channel: seen in the last 150 seconds, and the capability to take payments of tables it declared (kept in the channel, tied to its store key and forgotten whenever that key ends).
 *
 * @param channelFor The reader of the channel (`createChannelReader`).
 */
export function createStoreReadiness(channelFor: ReturnType<typeof createChannelReader>): TableBillsServiceDeps['store'] {
  return async (access, placeId) => {
    const { channel, presence, keyId } = await channelFor(access, placeId);
    // The capability counts only when the key that declared it is the active one: a late declaration of a key that ended never reaches the key that replaced it.
    const declared = presence?.capabilities.includes(TABLE_PAYMENTS_CAPABILITY) === true && keyId !== null && presence.capabilityKeyId?.equals(keyId) === true;
    return { online: channel.online, acceptsTablePayments: declared, keyId };
  };
}

/** The currency of a bill when the company has none (or its code is not three capital letters): the euro, as the orders of the public API. */
const DEFAULT_CURRENCY = 'EUR';

/**
 * Builds the service of the bills of the tables for the integrators. The group, the place and the table come from the code and the grant, never from the request; a bill that is not the one written by the key of the new store (a document of the legacy, two documents for the table,
 * a bill without a canonical id) is shown as `notSynced` and nothing of it is exposed.
 *
 * @param deps The resolver, the reader of the bills, the currency of a company, the presence of the store and the capability.
 */
export function createTableBillsService(deps: TableBillsServiceDeps): TableBillsService {
  const { resolver, reader } = deps;
  return {
    read: async (principal, code) => {
      const target = await resolver.resolveTarget(principal, code);
      const view = { place: target.place, table: target.table, mode: target.mode };
      const documents = await reader.read(target.holder, target.access, target.placeId, target.tableId);
      const found = readStoredBill(documents, target.placeId, target.tableId);
      if (found.kind === 'none') {
        return { view: { ...view, open: false, bill: null }, etag: null };
      }
      const { stored } = found;
      if (found.kind === 'synced' && target.billId !== null && target.billId !== found.billId) {
        // A variable code is for one bill: the table was closed and opened again since.
        return { view: { ...view, open: false, bill: null }, etag: null };
      }
      const company: unknown = stored['companyId'];
      const code3 = company instanceof ObjectId ? await deps.currency(target.holder, target.access, company) : null;
      const currency = code3 !== null && /^[A-Z]{3}$/.test(code3) ? code3 : DEFAULT_CURRENCY;
      if (found.kind === 'unsynced') {
        return { view: { ...view, open: true, bill: unsyncedBill(currency) }, etag: null };
      }
      const { billId } = found;
      const ref = target.refOf(billId);
      const [readiness, ledger] = await Promise.all([deps.store(target.access, target.placeId), deps.ledger === undefined ? EMPTY_LEDGER : deps.ledger(target, billId)]);
      const bill = projectBill(stored, { currency, ref, lineIdOf: (timestampId) => target.lineRefOf(billId, timestampId), placeOnline: readiness.online, storeAccepts: readiness.acceptsTablePayments, ledger });
      return { view: { ...view, open: true, bill }, etag: `"${ref}.${found.rev}"` };
    },
  };
}
