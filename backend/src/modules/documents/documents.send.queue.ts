import type { Document, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { QueueWithdrawMode } from '../../db/queue-record-rules.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { queueRecordOf } from '../sales/sales.invoice.ts';
import type { InvoiceRepository } from '../sales/sales.invoice.repository.ts';

/**
 * The two things a write of a fiscal document does to the send queue, which is in another database (the common cluster) and so is never part of the transaction of the group (`doc/Tasks.md` steps DOC4c and DOC5): taking the record out as the last step of the transaction, and
 * handing the new one over after the commit.
 *
 * @module
 */

/** The send queue as the writes of the fiscal documents use it. */
export interface DocumentsQueueHandover {
  /**
   * Takes the record of a document out of the queue as the last step of a transaction: the worker holding it (or the file at the provider) undoes the whole operation. A retry of the transaction finds the record gone, which is fine.
   *
   * @param id The document.
   * @param mode Why the record is taken out.
   * @param at The instant the lease of the record is compared with.
   * @throws {AppError} `CONFLICT` (`queue`/`inFlight`) when the worker holds the record or the file may be at the provider.
   */
  withdraw(id: ObjectId, mode: QueueWithdrawMode, at: Date): Promise<void>;
  /**
   * Hands the record of the document to the send queue, after the commit, once, and moves the document to `queued`. Never an error: the document is written. If the queue refuses, the document stays `notQueued` (it can be sent again); if only the move fails, the record is
   * in the queue and the worker moves the state itself.
   *
   * @param caller The caller (the group access is checked again by the repository).
   * @param access The verified group access.
   * @param document The document as stored (with the `groupId` of a document that goes to the queue).
   * @param sale The sale the electronic invoice reads its fields from (`_id` and `fullMeal`).
   * @param dealerId The dealer of the group; `null` when it has none.
   */
  handOver(caller: ScopeHolder, access: GroupAccess, document: Document, sale: Document, dealerId: ObjectId | null): Promise<void>;
}

/** Collaborators of {@link createDocumentsQueueHandover}. */
export interface DocumentsQueueHandoverDeps {
  readonly databases: Databases;
  /** Builds the repository of the invoices of the sales over a database accessor. */
  readonly invoicesOver: (databases: Databases) => InvoiceRepository;
  readonly logger: Logger;
}

/**
 * Builds the handover to the send queue.
 *
 * @param deps The databases, the invoice repository and the logger.
 */
export function createDocumentsQueueHandover(deps: DocumentsQueueHandoverDeps): DocumentsQueueHandover {
  const { databases, invoicesOver, logger } = deps;
  return {
    withdraw: async (id, mode, at) => {
      if ((await databases.queueInbox().withdraw(id, mode, at)) === 'busy') {
        throw new AppError('CONFLICT', { details: [{ field: 'queue', issue: 'inFlight' }] });
      }
    },

    handOver: async (caller, access, document, sale, dealerId) => {
      try {
        await databases.queueInbox().enqueue(queueRecordOf(document, sale, dealerId) as Document & { _id: ObjectId });
      } catch (error) {
        logger.error('handing an invoice to the send queue failed', { error });
        return;
      }
      try {
        await invoicesOver(databases).moveSendStatus(caller, access, document['_id'] as ObjectId, 'notQueued', 'queued');
      } catch (error) {
        logger.error('marking an invoice as queued failed', { error });
      }
    },
  };
}
