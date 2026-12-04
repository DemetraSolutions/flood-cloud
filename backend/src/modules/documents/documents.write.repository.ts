import type { Document, Filter, ObjectId } from 'mongodb';
import { DOCUMENTS_OWNED_FIELDS } from '../../db/collections.ts';
import type { Databases } from '../../db/databases.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';

/**
 * The writes of the documents written by hand (`doc/Tasks.md` step DOC3b) on the `documents` collection of a group database, in the shape of the legacy. It runs in the transaction of the write service (it is built over `sessionDatabases`), names only the fields this
 * backend owns (`DOCUMENTS_OWNED_FIELDS`), and changes or deletes a document **only if nobody changed it since it was read**: the guard is the date of its last update and its revision, so a write that lost a race matches nothing and the service answers `412`.
 *
 * @module
 */

/** What a document had when it was read: the two values a conditional write is made on (`updateDate` and `floodCloud.revision`, either may be missing in a document of the legacy). */
export interface DocumentGuard {
  readonly updateDate: unknown;
  readonly revision: unknown;
  /** When present, the document must also still have this state of sending (the e-invoicing worker writes it without touching `updateDate`): a missing one is matched as `null`. Step DOC4c. */
  readonly sendStatus?: unknown;
}

/** What a document must be to be gathered by an invoice (step DOC4b): of one of the types, of the company of the invoice, within the perimeter of the writer, and still the document the writer read. */
export interface GatherCriteria {
  readonly types: readonly string[];
  readonly companyId: ObjectId;
  /** The perimeter of the role of the writer (`salesPerimeter`). */
  readonly perimeter: Filter<Document>;
  /** Each document of `ids` as it was read (by hexadecimal id): it is gathered only if it is still so (not changed since, not invoiced). */
  readonly guards: ReadonlyMap<string, DocumentGuard>;
}

/** The writes of the documents. */
export interface DocumentsWriteRepository {
  /**
   * Inserts a whole new document.
   *
   * @throws {Error} When the document has a field this backend does not own (a bug, not a business case).
   */
  insert(principal: ScopeHolder, access: GroupAccess, document: Document): Promise<void>;
  /**
   * Sets some fields of a document that has not changed since it was read.
   *
   * @param id The document.
   * @param guard What it had when it was read.
   * @param set The fields to set (dot paths allowed, the first segment of each owned by this backend).
   * @returns `false` when no document matches: it was changed or deleted in the meantime.
   * @throws {Error} When a field is not owned by this backend.
   */
  update(principal: ScopeHolder, access: GroupAccess, id: ObjectId, guard: DocumentGuard, set: Document): Promise<boolean>;
  /**
   * Which of the documents `ids` an invoice may still gather: they match {@link GatherCriteria} and are not invoiced.
   *
   * @returns The ids that qualify, in no particular order.
   */
  findGatherable(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[], criteria: GatherCriteria): Promise<ObjectId[]>;
  /**
   * Marks the documents `ids` as invoiced (`status: 'invoiced'`), only the ones that still match {@link GatherCriteria} when the write is made, and with `toDocumentId` the invoice when it is given (an estimate or a pro forma invoice keeps the link, as the legacy kept it).
   *
   * @returns How many it marked.
   * @throws {Error} When a field is not owned by this backend.
   */
  markInvoiced(principal: ScopeHolder, access: GroupAccess, ids: readonly ObjectId[], criteria: GatherCriteria, set: { readonly at: Date; readonly toDocumentId?: ObjectId }): Promise<number>;
  /**
   * Records on an invoice that a credit note corrects it (`toDocumentId`, the latest credit note, as the legacy did). It touches nothing else of the invoice (neither its version nor its state of sending), so a change of the invoice in progress is not undone.
   *
   * @returns `false` when there is no such invoice.
   * @throws {Error} When `toDocumentId` is not a field this backend owns.
   */
  linkCreditNote(principal: ScopeHolder, access: GroupAccess, invoiceId: ObjectId, creditNoteId: ObjectId): Promise<boolean>;
  /**
   * Deletes for good a document that has not changed since it was read.
   *
   * @returns `false` when no document matches: it was changed or deleted in the meantime.
   */
  remove(principal: ScopeHolder, access: GroupAccess, id: ObjectId, guard: DocumentGuard): Promise<boolean>;
}

/** The filter of a conditional write: the id and the values read. A missing value is matched as `null` (MongoDB reads a missing field as `null`). */
function guarded(id: ObjectId, guard: DocumentGuard): Document {
  return { _id: id, updateDate: guard.updateDate ?? null, 'floodCloud.revision': guard.revision ?? null, ...('sendStatus' in guard ? { sendStatus: guard.sendStatus ?? null } : {}) };
}

/** The condition of a gathering: each id with the version it was read at, the type, the company, the perimeter, and not invoiced. */
function gatherable(ids: readonly ObjectId[], criteria: GatherCriteria): Filter<Document> {
  return {
    $and: [
      criteria.perimeter,
      { type: { $in: [...criteria.types] }, companyId: criteria.companyId, status: { $ne: 'invoiced' } },
      { $or: ids.map((id) => guarded(id, criteria.guards.get(id.toHexString())!)) },
    ],
  };
}

/**
 * Builds the repository over a database accessor: the one bound to the session of a transaction (`sessionDatabases`).
 *
 * @param databases Database accessor.
 */
export function createDocumentsWriteRepository(databases: Databases): DocumentsWriteRepository {
  const documents = (principal: ScopeHolder, access: GroupAccess) => groupDatabaseFor(principal, access, databases).collection('documents');
  /** The fields a write names must be owned by this backend. */
  const assertOwned = (names: readonly string[]): void => {
    const stray = names.filter((name) => name !== '_id' && !DOCUMENTS_OWNED_FIELDS.includes(name.split('.')[0]!));
    if (stray.length > 0) {
      throw new Error(`The documents module does not own the field ${stray[0]!} of a document`);
    }
  };
  return {
    insert: async (principal, access, document) => {
      assertOwned(Object.keys(document));
      await documents(principal, access).insertOne({ ...document });
    },

    update: async (principal, access, id, guard, set) => {
      assertOwned(Object.keys(set));
      return (await documents(principal, access).updateOne(guarded(id, guard), { $set: { ...set } })).matchedCount === 1;
    },

    findGatherable: async (principal, access, ids, criteria) => (await documents(principal, access).find(gatherable(ids, criteria), { projection: { _id: 1 }, limit: ids.length }).toArray()).map((found) => found['_id'] as ObjectId),

    markInvoiced: async (principal, access, ids, criteria, set) => {
      assertOwned(['status', 'updateDate', ...(set.toDocumentId === undefined ? [] : ['toDocumentId'])]);
      const change: Document = { status: 'invoiced', updateDate: set.at, ...(set.toDocumentId === undefined ? {} : { toDocumentId: set.toDocumentId }) };
      return (await documents(principal, access).updateMany(gatherable(ids, criteria), { $set: change })).modifiedCount;
    },

    linkCreditNote: async (principal, access, invoiceId, creditNoteId) => {
      assertOwned(['toDocumentId']);
      return (await documents(principal, access).updateOne({ _id: invoiceId, type: 'invoice' }, { $set: { toDocumentId: creditNoteId } })).matchedCount === 1;
    },

    remove: async (principal, access, id, guard) => (await documents(principal, access).deleteOne(guarded(id, guard))).deletedCount === 1,
  };
}
