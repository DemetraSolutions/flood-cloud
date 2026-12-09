import type { Document, ObjectId } from 'mongodb';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { NumberingService } from '../document-numbering/numbering.service.ts';
import { displayNumber } from '../error-documents/error-documents.mapper.ts';
import { actorOfCaller } from '../product-catalog/caller.ts';
import { listOf, textOrNull, recordOf } from '../sales/sales.document.ts';
import { isNonFiscalSale } from '../sales/sales.filters.ts';
import { idOf } from '../sales/sales.mapper.ts';
import { buildInvoiceDocument, hubOf, isHubAllowed } from '../sales/sales.invoice.ts';
import type { SalesWriteService } from '../sales/sales.write.service.ts';
import { createInvoiceRepository } from '../sales/sales.invoice.repository.ts';
import type { InvoiceRepository } from '../sales/sales.invoice.repository.ts';
import { isFiscalType } from './documents.filters.ts';
import { creditSaleOf } from './documents.credit.ts';
import { invoiceChecker, saleBodyOf } from './documents.invoice.ts';
import type { DocumentPreparer, PreparedInvoice } from './documents.prepare.ts';
import { idObjectOf, resendConflictOf, sendStatusOf, wholeNumberOf } from './documents.send.rules.ts';
import { keptLinesOf } from './documents.sources.ts';
import type { UpdateDocumentBody } from './documents.write.schemas.ts';
import type { DocumentsRepository } from './documents.repository.ts';
import type { DocumentsService, VersionedDocument } from './documents.service.ts';
import { changedFieldsOf, floodCloudOf } from './documents.write.build.ts';
import type { DocumentOperation } from './documents.write.build.ts';
import { createDocumentsQueueHandover } from './documents.send.queue.ts';
import { createDocumentsWriteRepository } from './documents.write.repository.ts';
import type { DocumentGuard, DocumentsWriteRepository } from './documents.write.repository.ts';

/**
 * Sending a fiscal document again and handling it by hand (`doc/Tasks.md` step DOC4c). Both change the state of sending of the document in the database of its group **and** the record of the send queue, which is in another database (the common cluster), so they cannot be one
 * transaction. The order makes up for it: inside the transaction of the group the document is written first (conditional on what the caller read, including its `sendStatus`, which the worker writes without touching `updateDate`: of two requests at once only one writes) and, as the last
 * step, the record of the queue is taken out with one conditional delete (`withdraw`, atomic with the claim of the worker); if the worker holds the record the delete says so, the whole transaction is undone and the answer is `409`. Only after the commit is the new record handed to the
 * queue, once (`enqueue` writes a record only if there is none): if that fails the document stays `notQueued` and can be sent again.
 *
 * @module
 */

/** The send of a fiscal document. */
export interface DocumentsSendService {
  /**
   * Sends an invoice again, as it is: the copies of the company and of the customer are read again (a refused invoice is usually refused for what the company or the customer had wrong, and a hub configured later makes a never queued invoice sendable), the progressive of the
   * sending is kept (one is reserved for an invoice that had none), the electronic invoice is built and validated and the record is handed to the send queue. The document goes `notQueued` and then `queued`; the number, the date, the lines and the totals do not change.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param id The document.
   * @param expected The version of `If-Match`.
   * @param client The client of the request.
   * @returns The document as the detail shows it, with its tag.
   * @throws {AppError} `NOT_FOUND` (not a document of this group in the perimeter of the caller); `PRECONDITION_FAILED` (not the version read, or changed while it was written, or sent again by another request); `CONFLICT` (`type`/`notAllowed`, `sendStatus`/`manually` or `notResendable`,
   * `saleId`/`missing` (also for a sale that is not fiscal: the refusal does not reveal it), `company`/`missing`, `noHub` or `hubMismatch`, `document`/`incomplete`, `queue`/`inFlight` when the worker holds the record or the file may be at the provider); `VALIDATION_ERROR` (`422`) for the anomalies of the electronic invoice (nothing changes);
   * `SERVICE_UNAVAILABLE` when the indexes of the numbering are not available.
   */
  resend(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<VersionedDocument>;
  /**
   * Changes an invoice that was refused or never went out and sends it again (`PUT`, step DOC4c). The body is judged and calculated by the engine of the documents as for its creation (payments exact, split payment, the blocks of the electronic invoice) and **the same sale** is revised
   * (`SalesWriteService.reviseInvoice`): its lines and totals, its check, its warehouse and its cards are brought to the new state by difference (a quantity that changed moves only the difference, never a second unload), and the document is written in the same transaction, guarded by what
   * was read (its version and its state of sending). The number stays the same unless the body gives another one or the sectional or the fiscal year changes (it is then claimed on the counter of the series, as for the documents written by hand); the progressive of the sending
   * stays. With a hub the electronic invoice is validated (errors: `422`, nothing changes), the record of the send queue is taken out as the last step of the transaction (`409` while the worker holds it) and a new one is handed over after the commit, as for {@link DocumentsSendService.resend}; without a
   * hub the invoice is only changed. An invoice that gathers delivery notes or sales (step DOC4b) keeps its lines and its sources: only the payments, the transport, the purchase order, the notes and the date change, and sending `lines` is `422`. The customer and the point of sale never change.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param stored The invoice as read (its version already checked by the caller).
   * @param body The validated body.
   * @param client The client of the request.
   * @throws {AppError} `CONFLICT` as for {@link DocumentsSendService.resend} (the states, the hub, the sale, `queue`/`inFlight`) and `records`/`unreadable` when the lines of an invoice that gathers cannot be read, `number`/`numberTaken`; `PRECONDITION_FAILED`; `VALIDATION_ERROR` (`422`) for `placeId` and `contactId` `immutable`,
   * `storageId` and `warehouseRuleId` `immutable` (the warehouse and the rule are the ones the sale moves with: a change never moves the goods to another warehouse),
   * the sources `notAllowed`, `lines` `required` or `notAllowed`, `number` `required`, the problems of the body and the anomalies of the electronic invoice; `FORBIDDEN` without `sales:write` (the preparer decides); `SERVICE_UNAVAILABLE` when the indexes are not available.
   */
  revise(principal: AuthPrincipal, access: GroupAccess, stored: Document, body: UpdateDocumentBody, client: ClientContext): Promise<void>;
  /**
   * Marks a fiscal document as handled by hand (`sendStatus` becomes `manually`) and takes its record out of the send queue, so the worker forgets it. Allowed when the worker has nothing more to do with the record (an error, never claimed, not held, finished) and refused while it holds it
   * or the file may be at the provider (`uploading`, `maybeSent`, asking the provider about it): an invoice that may have reached the SdI is not hidden. Idempotent: a document already `manually` is given back as it is.
   *
   * @throws {AppError} `NOT_FOUND`, `PRECONDITION_FAILED`, `CONFLICT` (`type`/`notFiscal`, `queue`/`inFlight`).
   */
  markManual(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<VersionedDocument>;
}

/** Collaborators of {@link createDocumentsSendService}. */
export interface DocumentsSendDeps {
  readonly databases: Databases;
  /** Reads a document with the version of its detail. */
  readonly reader: Pick<DocumentsService, 'versioned'>;
  /** The sale of an invoice: the electronic invoice reads its `fullMeal` and the send needs it fiscal; an invoice that gathers keeps its lines in it. */
  readonly sales: Pick<DocumentsRepository, 'saleFlag' | 'saleOfInvoice'>;
  /** The numbering that holds no transaction: the indexes are asked for before one opens, and the fiscal year of a date is read. */
  readonly numbering: Pick<NumberingService, 'ensureIndexes' | 'dateOf'>;
  /** Judges and calculates the body of a change. */
  readonly preparer: Pick<DocumentPreparer, 'prepare'>;
  /** The revision of the sale of an invoice. */
  readonly salesWrite: Pick<SalesWriteService, 'reviseInvoice'>;
  /** Builds the numbering joined to a transaction (`nested`). */
  readonly numberingOver: (databases: Databases) => NumberingService;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Builds the repository of the documents over a database accessor (the default builds the real one; a test wraps it). */
  readonly repositoryOver?: (databases: Databases) => DocumentsWriteRepository;
  /** Builds the repository of the invoices of the sales over a database accessor (the default builds the real one; a test wraps it). */
  readonly invoicesOver?: (databases: Databases) => InvoiceRepository;
}

/** What a transaction works with. */
interface Tx {
  readonly repo: DocumentsWriteRepository;
  readonly invoices: InvoiceRepository;
  readonly numbering: NumberingService;
  readonly databases: Databases;
}

const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });
const immutable = (field: string): AppError => new AppError('VALIDATION_ERROR', { details: [{ field, issue: 'immutable' }] });

/** The guard of a write on a document as it was read: its version and its state of sending. */
const guardOf = (document: Document): DocumentGuard => ({ updateDate: document['updateDate'], revision: (document['floodCloud'] as Document | undefined)?.['revision'], sendStatus: document['sendStatus'] });

/**
 * Builds the service of the send of the fiscal documents.
 *
 * @param deps The collaborators.
 */
export function createDocumentsSendService(deps: DocumentsSendDeps): DocumentsSendService {
  const { databases, reader, sales, numbering, preparer, salesWrite, activityLog, logger } = deps;
  const repositoryOver = deps.repositoryOver ?? createDocumentsWriteRepository;
  const invoicesOver = deps.invoicesOver ?? createInvoiceRepository;
  const checker = invoiceChecker(deps.now);
  const nowDate = (): Date => new Date(deps.now());
  const { withdraw, handOver } = createDocumentsQueueHandover({ databases, invoicesOver, logger });

  /** Runs `work` in a transaction on the cluster of the group (the driver may repeat `work`: it keeps nothing between attempts but its result). */
  const run = <T>(principal: AuthPrincipal, access: GroupAccess, work: (tx: Tx) => Promise<T>): Promise<T> =>
    inGroupTransaction(principal, access, databases, (session) => {
      const dbs = sessionDatabases(databases, session, access.groupId);
      return work({ repo: repositoryOver(dbs), invoices: invoicesOver(dbs), numbering: deps.numberingOver(dbs), databases: dbs });
    });

  /** The document of an operation: found in the perimeter of the caller and, when the version is not the one the client read, refused. */
  const current = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string): Promise<VersionedDocument> => {
    const found = await reader.versioned(principal, access, id);
    if (found.etag !== `W/"${expected}"`) {
      throw new AppError('PRECONDITION_FAILED');
    }
    return found;
  };

  const operationOf = (principal: AuthPrincipal, kind: DocumentOperation['kind'], at: Date): DocumentOperation => ({ kind, at, by: { kind: 'user', userId: principal.userId } });

  /** Records what was done in the activity log: ids, the type, the number as printed and names, never a value. A failure is logged, never raised: the document is written already. */
  const record = async (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, action: DataAction, document: Document, extra: Readonly<Record<string, string | number | boolean>>): Promise<void> => {
    try {
      const company = recordOf(document['company']);
      await recordDataChange(activityLog, {
        action,
        actor: actorOfCaller(principal),
        groupId: access.groupId,
        resource: { type: 'document', id: (document['_id'] as ObjectId).toHexString() },
        before: undefined,
        after: undefined,
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { documentType: textOrNull(document['type']), number: displayNumber(document['number'], document['prefixSuffix'], company['invoicesPS']), ...extra },
      });
    } catch (error) {
      logger.error('recording the activity of a document failed', { error });
    }
  };

  return {
    resend: async (principal, access, id, expected, client) => {
      const { document: stored } = await current(principal, access, id, expected);
      const refused = resendConflictOf(stored);
      if (refused !== null) {
        throw new AppError('CONFLICT', { details: [refused] });
      }
      const electronic = recordOf(stored['fattura_elettronica']);
      const reserves = typeof electronic['progressivo_invio'] !== 'number';
      // The invoice a credit note corrects: the electronic invoice cites it.
      const credit = stored['type'] === 'credit-note';
      const fromId = credit ? idObjectOf(stored['fromDocumentId']) : null;
      const original = fromId === null ? null : (await reader.versioned(principal, access, fromId)).document;
      if (reserves) {
        // The unique index of the counters: no progressive is given without it.
        try {
          await numbering.ensureIndexes(principal, access);
        } catch (error) {
          logger.error('the indexes of the numbering of the documents are not available', { error });
          throw new AppError('SERVICE_UNAVAILABLE');
        }
      }
      const at = nowDate();
      const sent = await run(principal, access, async (tx) => {
        const companyId = idObjectOf(stored['companyId']);
        const company = companyId === null ? null : await tx.invoices.findCompany(principal, access, companyId);
        if (company === null) {
          throw conflict('company', 'missing');
        }
        // An invoice goes to the queue only through a hub that may carry the invoices of the group (a dealer's hub only for that dealer's groups).
        const hub = hubOf(company);
        if (hub === null) {
          throw conflict('company', 'noHub');
        }
        const dealerId = await tx.invoices.findDealerId(access);
        if (!isHubAllowed(hub, dealerId)) {
          throw conflict('company', 'hubMismatch');
        }
        // The sale the electronic invoice reads its fields from: the one of the invoice, and fiscal.
        // A credit note is a document only: it has no sale to read (the one it keeps is the invoice's, which it does not change).
        const flag = credit ? null : await sales.saleFlag(principal, access, idObjectOf(stored['saleId'])!);
        // A sale that is not fiscal gets the answer of a missing one: without the UM mode the detail does not name it (`links.saleId`), and the refusal does not tell it either.
        if (!credit && (flag === null || isNonFiscalSale(flag))) {
          throw conflict('saleId', 'missing');
        }
        const sale = credit ? creditSaleOf(stored) : flag!;
        // The customer as it is now (what was wrong with it may be what was refused); one that is gone keeps the copy the invoice has.
        const contactId = idObjectOf(recordOf(stored['counterpart'])['_id']);
        const counterpart = (contactId === null ? null : await tx.invoices.findCounterpart(principal, access, contactId)) ?? stored['counterpart'];
        let progressive = electronic['progressivo_invio'];
        if (reserves) {
          const placeId = idObjectOf(stored['placeId']);
          if (placeId === null || !(stored['date'] instanceof Date)) {
            throw conflict('document', 'incomplete');
          }
          progressive = (await tx.numbering.reserveSendProgressive(principal, access, { companyId: companyId!, placeId, date: stored['date'] })).progressive;
        }
        const set: Document = {
          company,
          counterpart,
          fattura_elettronica: { ...electronic, progressivo_invio: progressive },
          groupId: access.groupId,
          sendStatus: 'notQueued',
          updateDate: at,
          floodCloud: floodCloudOf(stored['floodCloud'], operationOf(principal, 'resend', at), [], undefined),
        };
        const document: Document = { ...stored, ...set };
        // The electronic invoice is built and validated as the worker will: errors refuse the resend and nothing changes.
        checker(document, true, original);
        if (!(await tx.repo.update(principal, access, id, guardOf(stored), set))) {
          throw new AppError('PRECONDITION_FAILED');
        }
        await withdraw(id, 'resend', at);
        return { document, sale, dealerId, fields: [...changedFieldsOf(stored, { company, counterpart }), ...(reserves ? ['progressive'] : [])] };
      });
      await handOver(principal, access, sent.document, sent.sale, sent.dealerId);
      await record(principal, access, client, 'document.resent', sent.document, { fields: sent.fields.join(','), previousStatus: sendStatusOf(stored) ?? 'none' });
      return reader.versioned(principal, access, id);
    },

    revise: async (principal, access, stored, body, client) => {
      const refused = resendConflictOf(stored);
      if (refused !== null) {
        throw new AppError('CONFLICT', { details: [refused] });
      }
      const id = stored['_id'] as ObjectId;
      const saleId = idObjectOf(stored['saleId'])!;
      // What an invoice never changes: its point of sale (the series of its number) and its customer.
      const place = idObjectOf(stored['placeId']);
      if (place === null || !place.equals(body.placeId)) {
        throw immutable('placeId');
      }
      const contact = idObjectOf(recordOf(stored['counterpart'])['_id']);
      if (body.contactId !== undefined && (contact === null || !contact.equals(body.contactId))) {
        throw immutable('contactId');
      }
      const metadata = recordOf(stored['metadata']);
      const gathers = [metadata['deliveryIds'], metadata['unpaidIds']].some((ids) => Array.isArray(ids) && ids.length > 0);
      const problems: ErrorDetail[] = [
        // The sources of an invoice are the ones it was made from: they never change.
        ...(['fromDocumentId', 'deliveryIds', 'saleIds'] as const).filter((field) => body[field] !== undefined).map((field) => ({ field, issue: 'notAllowed' })),
        // The lines of an invoice that gathers are the ones of its sources; the others are the request's.
        ...(gathers ? [...(body.lines === undefined ? [] : ['lines']), ...((body.discountPercentage ?? 0) > 0 ? ['discountPercentage'] : []), ...((body.surchargePercentage ?? 0) > 0 ? ['surchargePercentage'] : [])].map((field) => ({ field, issue: 'notAllowed' })) : body.lines === undefined ? [{ field: 'lines', issue: 'required' }] : []),
      ];
      if (problems.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: problems });
      }
      const sale = await sales.saleOfInvoice(principal, access, saleId);
      // The same answer for a sale that is not fiscal and for a missing one (see the resend).
      if (sale === null || isNonFiscalSale(sale)) {
        throw conflict('saleId', 'missing');
      }
      // The warehouse of an invoice is the one its sale moves (`floodCloud.warehouse`, kept by every later operation of the sale): a change cannot move it elsewhere, so the document never names a warehouse the stock was not moved in.
      const storageId = idObjectOf(stored['storageId']);
      const ruleId = textOrNull(recordOf(recordOf(sale['floodCloud'])['warehouse'])['ruleId']);
      const relocated: ErrorDetail[] = [
        ...(body.storageId !== undefined && body.storageId.toHexString() !== idOf(stored['storageId']) ? [{ field: 'storageId', issue: 'immutable' }] : []),
        ...(body.warehouseRuleId !== undefined && body.warehouseRuleId !== ruleId ? [{ field: 'warehouseRuleId', issue: 'immutable' }] : []),
      ];
      if (relocated.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: relocated });
      }
      const kept = gathers ? keptLinesOf(sale) : null;
      if (kept !== null && kept.problems.length > 0) {
        throw conflict('records', 'unreadable');
      }
      const notes = listOf(recordOf(recordOf(recordOf(stored['XML'])['FatturaElettronicaBody'])['DatiGenerali'])['DatiDDT']);
      const prepared = await preparer.prepare(principal, access, body, null, kept === null ? undefined : { lines: kept.lines, adjustment: kept.adjustment, deliveryNotes: notes.length === 0 ? undefined : notes });
      // The payments must add up exactly to what the customer has to pay: the preview warns, the change refuses.
      const wrong = (prepared.invoice as PreparedInvoice).warnings;
      if (wrong.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: wrong.map(({ field, issue }) => ({ field, issue })) });
      }
      const invoice = prepared.invoice as PreparedInvoice & { readonly payments: NonNullable<PreparedInvoice['payments']> };

      // The number: kept unless the body gives one, or the sectional or the fiscal year changes (it is then claimed as a number somebody chose).
      const storedNumber = wholeNumberOf(stored['number']);
      const storedSectional = textOrNull(stored['prefixSuffix']) ?? '';
      const sectional = body.prefixSuffix ?? storedSectional;
      const storedDate = stored['date'];
      const storedYear = storedDate instanceof Date ? (await numbering.dateOf(principal, access, { companyId: body.companyId, placeId: body.placeId, date: storedDate })).year : null;
      const number = body.number ?? storedNumber;
      const moved = sectional !== storedSectional || prepared.moment.year !== storedYear;
      if (number === null && moved) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'number', issue: 'required' }] });
      }
      const electronic = recordOf(stored['fattura_elettronica']);

      /** What the transaction hands over for after the commit. */
      let changed: { readonly document: Document; readonly sale: Document; readonly dealerId: ObjectId | null; readonly send: boolean; readonly fields: string[]; readonly at: Date } | null = null;
      await salesWrite.reviseInvoice(
        { caller: principal, access, companyId: body.companyId, placeId: body.placeId, request: client, store: null },
        saleId,
        {
          body: saleBodyOf(body, { ...prepared, invoice }, String(stored['saleTimestampId'])),
          lines: !gathers,
          extras: { ...(invoice.splitPayment ? { splitPayment: true as const } : {}) },
          writeDocument: async ({ databases: dbs, sale: next, at }) => {
            const tx = { repo: repositoryOver(dbs), invoices: invoicesOver(dbs), numbering: deps.numberingOver(dbs) };
            const company = await tx.invoices.findCompany(principal, access, body.companyId);
            if (company === null) {
              throw conflict('company', 'missing');
            }
            // With a hub the invoice goes to the queue (a dealer's hub only for that dealer's groups); without one it is only changed.
            const hub = hubOf(company);
            const dealerId = hub === null ? null : await tx.invoices.findDealerId(access);
            if (hub !== null && !isHubAllowed(hub, dealerId)) {
              throw conflict('company', 'hubMismatch');
            }
            const send = hub !== null;
            // A number that is new to the series is claimed: free, and locked on the counter of the series until the transaction ends.
            if (number !== null && (moved || number !== storedNumber) && !(await tx.numbering.claimNumber(principal, access, { companyId: body.companyId, placeId: body.placeId, series: 'invoice', date: body.date, prefixSuffix: sectional, number, excludeId: id }))) {
              throw conflict('number', 'numberTaken');
            }
            const reserves = send && typeof electronic['progressivo_invio'] !== 'number';
            const progressive = reserves ? (await tx.numbering.reserveSendProgressive(principal, access, { companyId: body.companyId, placeId: body.placeId, date: body.date })).progressive : (electronic['progressivo_invio'] ?? null);
            // The customer as it is now; one that is gone keeps the copy the invoice has.
            const counterpart = (contact === null ? null : await tx.invoices.findCounterpart(principal, access, contact)) ?? stored['counterpart'];
            const built = buildInvoiceDocument({
              documentId: id,
              sale: next,
              reservation: { number: number ?? 0, prefixSuffix: sectional, prefixSuffixPosition: null, year: prepared.moment.year, anomalies: [] },
              progressive: progressive as number | null,
              type: invoice.documentType,
              company,
              counterpart,
              storageId,
              xml: prepared.xml,
              unpaidIds: [],
              sendStatus: send ? 'notQueued' : null,
              groupId: send ? access.groupId : null,
              now: at,
            });
            // What the invoice keeps of its past is not rebuilt: its identity, the sale it belongs to, what it gathers and when it was inserted.
            const { _id, userId, saleId: _sale, saleTimestampId, metadata: _metadata, insertDate, number: builtNumber, prefixSuffix, ...content } = built;
            const set: Document = {
              ...content,
              ...(number === null ? {} : { number: builtNumber, prefixSuffix }),
              fattura_elettronica: { ...electronic, ...(built['fattura_elettronica'] as Document) },
              updateDate: at,
              floodCloud: floodCloudOf(stored['floodCloud'], operationOf(principal, 'update', at), [], undefined),
            };
            const document: Document = { ...stored, ...set };
            // The electronic invoice is built and validated as the worker will: errors refuse the change and nothing changes.
            checker(document, send);
            if (!(await tx.repo.update(principal, access, id, guardOf(stored), set))) {
              throw new AppError('PRECONDITION_FAILED');
            }
            const { floodCloud: _cloud, updateDate: _date, sendStatus: _status, groupId: _group, fattura_elettronica: _fe, ...shown } = set;
            changed = { document, sale: next, dealerId, send, fields: [...changedFieldsOf(stored, shown), ...(reserves ? ['progressive'] : [])], at };
            return { number, prefixSuffix: sectional, year: prepared.moment.year };
          },
          // The last step: the record of the queue is taken out (`409` while the worker holds it, and the whole change is undone).
          release: () => withdraw(id, 'resend', changed!.at),
        },
      );
      const done = changed!;
      if (done.send) {
        await handOver(principal, access, done.document, done.sale, done.dealerId);
      }
      await record(principal, access, client, 'document.updated', done.document, { fields: done.fields.join(','), resent: done.send, previousStatus: sendStatusOf(stored) ?? 'none' });
    },

    markManual: async (principal, access, id, expected, client) => {
      const found = await current(principal, access, id, expected);
      const { document: stored } = found;
      if (!isFiscalType(stored['type'])) {
        throw conflict('type', 'notFiscal');
      }
      if (sendStatusOf(stored) === 'manually') {
        return found;
      }
      const at = nowDate();
      await run(principal, access, async (tx) => {
        if (!(await tx.repo.update(principal, access, id, guardOf(stored), { sendStatus: 'manually', updateDate: at, floodCloud: floodCloudOf(stored['floodCloud'], operationOf(principal, 'manual', at), [], undefined) }))) {
          throw new AppError('PRECONDITION_FAILED');
        }
        await withdraw(id, 'manual', at);
      });
      await record(principal, access, client, 'document.manual', stored, { previousStatus: sendStatusOf(stored) ?? 'none' });
      return reader.versioned(principal, access, id);
    },
  };
}
