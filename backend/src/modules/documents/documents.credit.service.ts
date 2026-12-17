import { MongoServerError, ObjectId } from 'mongodb';
import { refusing } from '../warehouse/warehouse.tracking.ts';
import { linePrefixOf } from './documents.tracking.ts';
import type { Document, Filter } from 'mongodb';
import { indexedText } from '../../db/indexed-text.ts';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { NumberingService } from '../document-numbering/numbering.service.ts';
import { displayNumber } from '../error-documents/error-documents.mapper.ts';
import { actorOfCaller } from '../product-catalog/caller.ts';
import type { StoreCaller } from '../product-catalog/caller.ts';
import { recordOf, textOrNull } from '../sales/sales.document.ts';
import { salesPerimeter } from '../sales/sales.filters.ts';
import { createInvoiceRepository } from '../sales/sales.invoice.repository.ts';
import type { InvoiceRepository } from '../sales/sales.invoice.repository.ts';
import type { StockActor, StockService } from '../stock/stock.service.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { createdCreditNoteOf, creditFingerprintOf, creditIdempotencyIdOf, creditInvoiceViewOf, creditOverviewOf, creditSaleOf } from './documents.credit.ts';
import type { CreatedCreditNote, CreditChoice, CreditInvoiceView, CreditOverview } from './documents.credit.ts';
import { invoiceChecker } from './documents.invoice.ts';
import { DEFAULT_LANGUAGE } from './documents.prepare.ts';
import type { DocumentPreparer, PreparedDocument } from './documents.prepare.ts';
import type { DocumentsRepository } from './documents.repository.ts';
import { idObjectOf, resendConflictOf, sendStatusOf, wholeNumberOf } from './documents.send.rules.ts';
import { createIdempotencyIndex } from './documents.indexes.ts';
import { createDocumentsQueueHandover } from './documents.send.queue.ts';
import type { DocumentsService } from './documents.service.ts';
import { anomaliesOf, buildCreditDocument, changedFieldsOf, floodCloudOf, movesStock, stockTargetOf } from './documents.write.build.ts';
import type { DocumentAnomaly, DocumentOperation } from './documents.write.build.ts';
import { createDocumentsWriteRepository } from './documents.write.repository.ts';
import type { DocumentGuard, DocumentsWriteRepository } from './documents.write.repository.ts';
import type { DocumentBody, UpdateDocumentBody } from './documents.write.schemas.ts';

/**
 * The credit notes (`doc/Tasks.md` step DOC5): the credit note **of an invoice** (in whole or in part; the server copies the customer, the lines with the price, the discount and the tax rate the invoice saved, and the discount on the whole document) and the **free** one
 * (a customer and lines of its own, through the engine). Both are a document only, **never a sale**: the sale of the invoice is not touched, and the credit note keeps its `saleId` and `saleTimestampId` as the legacy did. A credit note is numbered in its own series, goes to the send
 * queue as an invoice does (a hub that may carry the group's invoices), loads the credited goods back into the warehouse (only with the module of the group, and unless the user chose not to) and tells the invoice it corrects (`toDocumentId`, the latest one). The number, the document,
 * the warehouse and the link are one transaction of the group, as for every document written by hand; the record of the send queue (another database) is handed over after the commit.
 *
 * It serves two kinds of caller with the same rules: a backoffice user (`documents:write`, perimeter of his role) and the server of a point of sale with its store key (only for the credit note of an invoice of its own point of sale).
 *
 * @module
 */

/** Who asks for a credit note: a backoffice user or the server of a point of sale. */
export type CreditCaller = AuthPrincipal | StoreCaller;

/** A credit note judged and calculated, not written. */
export interface CreditPreparation {
  /** The body with the note the credit note has (the default one `Riferimento fattura N del dd-mm-yyyy` when the user wrote none). */
  readonly body: DocumentBody;
  readonly prepared: PreparedDocument;
  /** The invoice it corrects, as stored; `null` for a free credit note. */
  readonly invoice: Document | null;
  /** What the invoice has credited already (the credit note being changed does not count); `null` for a free credit note. */
  readonly overview: CreditOverview | null;
  /** The lines of the invoice it takes back; empty for a free credit note. */
  readonly chosen: readonly CreditChoice[];
}

/** The credit notes. */
export interface DocumentsCreditService {
  /**
   * Judges and calculates a credit note without writing anything (the preview, and the first step of the creation).
   *
   * @param caller The caller: a user, or a store for the credit note of an invoice of its point of sale.
   * @param access The verified group access.
   * @param body The validated body: with `fromDocumentId` a credit note of that invoice, without it a free one.
   * @throws {AppError} `NOT_FOUND` when the invoice is not an invoice of this group inside the perimeter of the caller; `FORBIDDEN` when a store asks for a free credit note; `VALIDATION_ERROR` (`422`) as {@link DocumentPreparer.prepare} and {@link DocumentPreparer.prepareCredit}.
   */
  prepare(caller: CreditCaller, access: GroupAccess, body: DocumentBody): Promise<CreditPreparation>;
  /**
   * An invoice and what its credit notes took back, for the server of a point of sale that wants to make one.
   *
   * @param caller The caller.
   * @param access The verified group access.
   * @param id The invoice.
   * @throws {AppError} `NOT_FOUND` when it is not an invoice of this group inside the perimeter of the caller.
   */
  invoiceView(caller: CreditCaller, access: GroupAccess, id: ObjectId): Promise<CreditInvoiceView>;
  /**
   * Makes a credit note: the number in the `credit-note` series (the sectional of the body, else the one of the point of sale), the document, the load of the goods back into the warehouse and the link on the invoice, in one transaction; then the record of the send queue. Before
   * anything is written the electronic invoice is built and validated with the shared FatturaPA package: with errors and a hub that sends it, nothing is made and no number is consumed. An invoice that already has credit notes does not stop it (the preview warns); two at once are both made,
   * with different numbers.
   *
   * @param caller The caller.
   * @param access The verified group access.
   * @param body The validated body.
   * @param key The `Idempotency-Key` of the backoffice, or the `timestampId` of the till: a repetition gives back the credit note the first request made.
   * @param client The client of the request, for the activity log.
   * @param dateDefaulted `true` when the caller filled in the date of the body (the day of a till that names none): the fingerprint of the request leaves it out, so a repetition on another day is the same request.
   * @returns The id of the credit note, whether it was made now (`false` for a repetition) and the credit note as the till needs it.
   * @throws {AppError} as {@link DocumentsCreditService.prepare}, `CONFLICT` (`Idempotency-Key` or `timestampId`, `reused`) when the key was used with another request, `VALIDATION_ERROR` for the anomalies of the electronic invoice (a field and the code of the rule), `CONFLICT` (`fromDocumentId`/`invalid` when the invoice disappeared meanwhile); `SERVICE_UNAVAILABLE` when the indexes of the
   * numbering or of the warehouse are not available.
   */
  create(caller: CreditCaller, access: GroupAccess, body: DocumentBody, key: string, client: ClientContext, dateDefaulted?: boolean): Promise<{ readonly created: boolean; readonly id: ObjectId; readonly creditNote: CreatedCreditNote }>;
  /**
   * Changes a credit note that was refused or never went out and sends it again (`PUT`). One of an invoice changes only the lines it takes back and its header (the date, the note, the sectional, whether the goods go back to the warehouse): the invoice, the customer and the point of sale
   * never change. The warehouse is reconciled by difference (a quantity that changed moves only the difference, never a second load), the number stays unless the body gives one or the sectional or the fiscal year changes, and the record of the send queue is taken out as the last step
   * of the transaction (`409` while the worker holds it) and a new one handed over after the commit.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param stored The credit note as read (its version already checked by the caller).
   * @param body The validated body.
   * @param client The client of the request.
   * @throws {AppError} `CONFLICT` (`sendStatus`/`manually` or `notResendable`, `company`/`hubMismatch`, `queue`/`inFlight`, `number`/`numberTaken`); `PRECONDITION_FAILED`; `VALIDATION_ERROR` (`placeId`, `contactId` and `fromDocumentId` `immutable`, `number` `required`, the problems of the body and the anomalies of the electronic invoice); `SERVICE_UNAVAILABLE`.
   */
  revise(principal: AuthPrincipal, access: GroupAccess, stored: Document, body: UpdateDocumentBody, client: ClientContext): Promise<void>;
}

/** Collaborators of {@link createDocumentsCreditService}. */
export interface DocumentsCreditDeps {
  readonly databases: Databases;
  readonly preparer: Pick<DocumentPreparer, 'prepare' | 'prepareCredit'>;
  /** The invoices and the credit notes are read through it, with the access of the caller. */
  readonly repository: Pick<DocumentsRepository, 'findOne' | 'creditsOf'>;
  /** The language of a user, for the names of the lines. */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** The numbering that holds no transaction: the indexes are asked for before one opens, and the fiscal year of a date is read. */
  readonly numbering: Pick<NumberingService, 'ensureIndexes' | 'dateOf'>;
  /** Builds the numbering joined to a transaction (`nested`). */
  readonly numberingOver: (databases: Databases) => NumberingService;
  /** The stock service that holds no transaction, to ask for its index before one opens. */
  readonly stock: Pick<StockService, 'ensureIndex'>;
  /** Builds the stock service joined to a transaction (`nested`). */
  readonly stockOver: (databases: Databases) => StockService;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Creates the unique index of the idempotency key in a group database (the default is {@link createIdempotencyIndex}; a test makes it fail). */
  readonly idempotencyIndex?: typeof createIdempotencyIndex;
  /** The id of a new credit note (the default is a new `ObjectId`: the send queue is read in `_id` order, which has to be the order of creation). */
  readonly newId?: () => ObjectId;
  /** Builds the repository of the writes over a database accessor (the default builds the real one; a test wraps it). */
  readonly repositoryOver?: (databases: Databases) => DocumentsWriteRepository;
  /** Builds the repository of the invoices of the sales over a database accessor (the dealer of the group, the state of sending). */
  readonly invoicesOver?: (databases: Databases) => InvoiceRepository;
  /** Reads a document with the version of its detail (the credit note given back after a change is not read here: the caller does). */
  readonly reader?: Pick<DocumentsService, 'versioned'>;
}

/** What a transaction works with. */
interface Tx {
  readonly repo: DocumentsWriteRepository;
  readonly numbering: NumberingService;
  readonly stock: StockService;
}

const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });
const immutable = (field: string): AppError => new AppError('VALIDATION_ERROR', { details: [{ field, issue: 'immutable' }] });

/** Whether the caller is the server of a point of sale. */
const isStore = (caller: CreditCaller): caller is StoreCaller => 'kind' in caller && caller.kind === 'store';

/** The user who answers for a write: the user, or the operator the server of a point of sale declared for it (a store write without one is refused). */
const userOf = (caller: CreditCaller): ObjectId => {
  if (!isStore(caller)) {
    return caller.userId;
  }
  if (caller.operator === null) {
    throw new AppError('FORBIDDEN');
  }
  return caller.operator.id;
};

/** The guard of a credit note as it was read: its version and its state of sending (the worker writes `sendStatus` without touching `updateDate`). */
const guardOf = (document: Document): DocumentGuard => ({ updateDate: document['updateDate'], revision: (document['floodCloud'] as Document | undefined)?.['revision'], sendStatus: document['sendStatus'] });

/** The part of the group a caller reads invoices in: the perimeter of the role of a user, the point of sale of a store key. */
const perimeterOf = (caller: CreditCaller): Filter<Document> => (isStore(caller) ? { placeId: { $in: [caller.scope.placeId, caller.scope.placeId.toHexString()] } } : salesPerimeter(caller.scope));

/** Who owns the idempotency key of a request: the user, or the point of sale of the store key. */
const ownerOf = (caller: CreditCaller): string => (isStore(caller) ? `store:${caller.scope.placeId.toHexString()}` : `user:${caller.userId.toHexString()}`);

/** Whether an error is the refusal of an idempotency key that was used already. */
const isTakenKey = (error: unknown): boolean => error instanceof MongoServerError && error.code === 11000 && 'floodCloud.idempotencyId' in (error.keyPattern ?? {});

/**
 * Builds the service of the credit notes.
 *
 * @param deps The collaborators.
 */
export function createDocumentsCreditService(deps: DocumentsCreditDeps): DocumentsCreditService {
  const { databases, preparer, repository, users, numbering, activityLog, logger } = deps;
  const repositoryOver = deps.repositoryOver ?? createDocumentsWriteRepository;
  const invoicesOver = deps.invoicesOver ?? createInvoiceRepository;
  const checker = invoiceChecker(deps.now);
  const queue = createDocumentsQueueHandover({ databases, invoicesOver, logger });
  const nowDate = (): Date => new Date(deps.now());
  const idempotencyIndex = deps.idempotencyIndex ?? createIdempotencyIndex;
  const newId = deps.newId ?? ((): ObjectId => new ObjectId());
  /** The groups whose idempotency index this process has confirmed. */
  const indexed = new Set<string>();

  /** Runs `work` in a transaction on the cluster of the group (the driver may repeat `work`: it keeps nothing between attempts but its result). */
  const run = <T>(caller: CreditCaller, access: GroupAccess, work: (tx: Tx) => Promise<T>): Promise<T> =>
    inGroupTransaction(caller, access, databases, (session) => {
      const dbs = sessionDatabases(databases, session, access.groupId);
      return work({ repo: repositoryOver(dbs), numbering: deps.numberingOver(dbs), stock: deps.stockOver(dbs) });
    });

  /** The unique counters of the numbering and the index of the warehouse, outside any transaction: no number is given and nothing is moved without them. */
  const prepareIndexes = async (caller: CreditCaller, access: GroupAccess): Promise<void> => {
    try {
      await numbering.ensureIndexes(caller, access);
    } catch (error) {
      logger.error('the indexes of the numbering of the documents are not available', { error });
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    await deps.stock.ensureIndex(caller, access);
    // The uniqueness of the idempotency key is what a repeated request rests on: the credit note is not made without it (once per group and process).
    const group = access.groupId.toHexString();
    if (!indexed.has(group)) {
      if (!(await idempotencyIndex(groupDatabaseFor(caller, access, databases), access.groupId, logger))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      indexed.add(group);
    }
  };

  /** What the warehouse rule of a prepared document is: the one chosen, `undefined` for a document that names none. */
  const ruleOf = (prepared: PreparedDocument): string | null | undefined => (prepared.warehouse === null ? undefined : prepared.warehouse.ruleId);

  /** Who moves the warehouse and is written in the movements. */
  const actorOf = (caller: CreditCaller): StockActor => (isStore(caller) ? { userId: userOf(caller), storeKeyId: caller.keyId } : { userId: caller.userId });

  const operationOf = (caller: CreditCaller, kind: DocumentOperation['kind'], at: Date): DocumentOperation => ({ kind, at, by: { kind: 'user', userId: userOf(caller) } });

  /** The invoice a credit note corrects, inside the perimeter of the caller. The same answer whether it does not exist, is of another group or point of sale, or is not an invoice. */
  const invoiceOf = async (caller: CreditCaller, access: GroupAccess, id: ObjectId): Promise<Document> => {
    const invoice = await repository.findOne(caller, access, { $and: [perimeterOf(caller), { _id: id, type: 'invoice' }] });
    if (invoice === null) {
      throw new AppError('NOT_FOUND');
    }
    return invoice;
  };

  const prepare = async (caller: CreditCaller, access: GroupAccess, body: DocumentBody, skip: ObjectId | null = null): Promise<CreditPreparation> => {
    if (body.fromDocumentId === undefined) {
      // The server of a point of sale makes the credit note of an invoice of its own point of sale and nothing else (the route has no other body: this is the second lock).
      if (isStore(caller)) {
        throw new AppError('FORBIDDEN');
      }
      return { body, prepared: await preparer.prepare(caller, access, body), invoice: null, overview: null, chosen: [] };
    }
    const invoice = await invoiceOf(caller, access, body.fromDocumentId);
    const language = isStore(caller) ? null : ((await users.findById(caller.userId))?.user.language ?? null);
    const credits = await repository.creditsOf(caller, access, body.fromDocumentId);
    const prepared = await preparer.prepareCredit(caller, access, body, invoice, language, credits.filter((note) => skip === null || !skip.equals(note['_id'] as ObjectId)));
    return { body: { ...body, notes: body.notes ?? prepared.note }, prepared, invoice, overview: creditOverviewOf(invoice, credits, skip), chosen: prepared.chosen };
  };

  /** Records what was done in the activity log: only ids, the type, the number as printed and the names of the fields that changed, never a value. A failure is logged, never raised: the document is written already. */
  const record = async (caller: CreditCaller, access: GroupAccess, client: ClientContext, action: DataAction, document: Document, extra: Readonly<Record<string, string | number | boolean>>): Promise<void> => {
    try {
      await recordDataChange(activityLog, {
        action,
        actor: actorOfCaller(caller),
        groupId: access.groupId,
        resource: { type: 'document', id: (document['_id'] as ObjectId).toHexString() },
        before: undefined,
        after: undefined,
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { documentType: textOrNull(document['type']), number: displayNumber(document['number'], document['prefixSuffix'], recordOf(document['company'])['invoicesPS']), ...extra },
      });
    } catch (error) {
      logger.error('recording the activity of a document failed', { error });
    }
  };

  /** What `floodCloud.credit` keeps: the lines of the invoice the credit note took back and whether the goods went back to the warehouse. */
  const creditOf = (chosen: readonly CreditChoice[], loadStock: boolean): Document => ({ lines: chosen.map(({ index, quantity, serials }) => ({ index, quantity, ...(serials === undefined ? {} : { serials }) })), loadStock });

  /** The credit note a request made before, when the key was used: the same request gives it back (`created: false`), another request with the same key is `409`. `null` when the key is new. */
  const replayOf = async (caller: CreditCaller, access: GroupAccess, idempotencyId: string, fingerprint: string, keyField: string): Promise<{ readonly created: false; readonly id: ObjectId; readonly creditNote: CreatedCreditNote } | null> => {
    const made = await repository.findOne(caller, access, { $and: [perimeterOf(caller), { type: 'credit-note', 'floodCloud.idempotencyId': indexedText(idempotencyId) }] });
    if (made === null) {
      return null;
    }
    if (recordOf(made['floodCloud'])['idempotencyFingerprint'] !== fingerprint) {
      throw conflict(keyField, 'reused');
    }
    return { created: false, id: made['_id'] as ObjectId, creditNote: createdCreditNoteOf(made) };
  };

  return {
    prepare: (caller, access, body) => prepare(caller, access, body),

    invoiceView: async (caller, access, id) => {
      const invoice = await invoiceOf(caller, access, id);
      const language = isStore(caller) ? (caller.operator?.language ?? DEFAULT_LANGUAGE) : ((await users.findById(caller.userId))?.user.language ?? DEFAULT_LANGUAGE);
      return creditInvoiceViewOf(invoice, await repository.creditsOf(caller, access, id), language);
    },

    create: async (caller, access, body, key, client, dateDefaulted = false) => {
      // A write of a point of sale needs the operator it declared: refused before anything is read.
      userOf(caller);
      // The indexes first: the lookup of the key below reads by the one that is unique.
      await prepareIndexes(caller, access);
      const idempotencyId = creditIdempotencyIdOf(access.groupId, ownerOf(caller), key);
      const fingerprint = creditFingerprintOf(body, dateDefaulted ? ['date'] : []);
      const keyField = isStore(caller) ? 'timestampId' : 'Idempotency-Key';
      // The same request again (even long after the record of its key expired): the credit note it made is the answer, as it was, whatever the invoice and the window of dates are now.
      const earlier = await replayOf(caller, access, idempotencyId, fingerprint, keyField);
      if (earlier !== null) {
        return earlier;
      }
      const { body: final, prepared, invoice, chosen } = await prepare(caller, access, body);
      const id = newId();
      const at = nowDate();
      const send = prepared.invoice!.queued;
      const dealerId = send ? await invoicesOver(databases).findDealerId(access) : null;
      const loadStock = final.loadStock !== false;
      let document: Document;
      try {
        document = await run(caller, access, async (tx) => {
          const reservation = await tx.numbering.reserveNumber(caller, access, { companyId: final.companyId, placeId: final.placeId, series: 'credit-note', date: final.date, ...(final.prefixSuffix === undefined ? {} : { prefixSuffix: final.prefixSuffix }) });
          const progressive = send ? (await tx.numbering.reserveSendProgressive(caller, access, { companyId: final.companyId, placeId: final.placeId, date: final.date })).progressive : null;
          const found: DocumentAnomaly[] = anomaliesOf('create', at, 'numbering', reservation.anomalies);
          const built = buildCreditDocument({ id, userId: userOf(caller), body: final, prepared, invoice, reservation, progressive, groupId: send ? access.groupId : null, now: at });
          // The electronic invoice is built and validated as the worker will: errors with a hub refuse the credit note, before anything is written.
          checker(built, send, invoice);
          if (movesStock(final, prepared)) {
            const printed = displayNumber(reservation.number, reservation.prefixSuffix, prepared.company['invoicesPS'])!;
            const outcome = await refusing(() => tx.stock.reconcileOrigin(caller, access, { kind: 'document', id }, stockTargetOf(final, prepared, printed), actorOf(caller)), linePrefixOf(prepared));
            found.push(...anomaliesOf('create', at, 'stock', outcome.anomalies));
          }
          const stored: Document = { ...built, floodCloud: { ...floodCloudOf(undefined, operationOf(caller, 'create', at), found, ruleOf(prepared)), credit: creditOf(chosen, loadStock), idempotencyId, idempotencyFingerprint: fingerprint } };
          await tx.repo.insert(caller, access, stored);
          // The invoice learns of the latest credit note (the legacy field the lists and the detail read).
          if (invoice !== null && !(await tx.repo.linkCreditNote(caller, access, invoice['_id'] as ObjectId, id))) {
            throw conflict('fromDocumentId', 'invalid');
          }
          return stored;
        });
      } catch (error) {
        // The same request at the same time: the credit note the other one made is the answer (the number it reserved was undone with the transaction).
        if (isTakenKey(error)) {
          const made = await replayOf(caller, access, idempotencyId, fingerprint, keyField);
          if (made === null) {
            throw error;
          }
          return made;
        }
        throw error;
      }
      if (send) {
        await queue.handOver(caller, access, document, creditSaleOf(document), dealerId);
      }
      await record(caller, access, client, 'document.created', document, { ...(invoice === null ? {} : { sourceType: 'invoice', sourceCount: 1, sourceId: (invoice['_id'] as ObjectId).toHexString() }), ...(isStore(caller) ? { operatorId: userOf(caller).toHexString() } : {}) });
      return { created: true, id, creditNote: createdCreditNoteOf(document) };
    },

    revise: async (principal, access, stored, body, client) => {
      const refused = resendConflictOf(stored);
      if (refused !== null) {
        throw new AppError('CONFLICT', { details: [refused] });
      }
      const id = stored['_id'] as ObjectId;
      // What a credit note never changes: its point of sale (the series of its number), its customer and the invoice it corrects.
      const place = idObjectOf(stored['placeId']);
      if (place === null || !place.equals(body.placeId)) {
        throw immutable('placeId');
      }
      const fromId = idObjectOf(stored['fromDocumentId']);
      if (fromId === null ? body.fromDocumentId !== undefined : body.fromDocumentId === undefined || !body.fromDocumentId.equals(fromId)) {
        throw immutable('fromDocumentId');
      }
      const contact = idObjectOf(recordOf(stored['counterpart'])['_id']);
      if (fromId === null && (contact === null || !contact.equals(body.contactId!))) {
        throw immutable('contactId');
      }
      const electronic = recordOf(stored['fattura_elettronica']);
      const kept = recordOf(recordOf(stored['floodCloud'])['credit']);
      const loadStock = body.loadStock ?? (typeof kept['loadStock'] === 'boolean' ? kept['loadStock'] : true);
      const effective: DocumentBody = { ...body, loadStock };
      const { body: final, prepared, invoice, chosen } = await prepare(principal, access, effective, id);
      await prepareIndexes(principal, access);
      const hub = prepared.invoice!.hub;
      const send = prepared.invoice!.queued;
      if (hub !== null && !send) {
        throw conflict('company', 'hubMismatch');
      }
      const dealerId = send ? await invoicesOver(databases).findDealerId(access) : null;

      // The number: kept unless the body gives one, or the sectional or the fiscal year changes (it is then claimed as a number somebody chose).
      const storedNumber = wholeNumberOf(stored['number']);
      const storedSectional = textOrNull(stored['prefixSuffix']) ?? '';
      const sectional = body.prefixSuffix ?? storedSectional;
      const storedDate = stored['date'];
      const storedYear = storedDate instanceof Date ? (await numbering.dateOf(principal, access, { companyId: body.companyId, placeId: body.placeId, date: storedDate })).year : null;
      const number = body.number ?? storedNumber;
      const moved = sectional !== storedSectional || prepared.moment.year !== storedYear;
      if (number === null && (moved || body.number !== undefined)) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'number', issue: 'required' }] });
      }
      const at = nowDate();
      const changed = await run(principal, access, async (tx) => {
        // A number that is new to the series is claimed: free, and locked on the counter of the series until the transaction ends.
        if (number !== null && (moved || number !== storedNumber) && !(await tx.numbering.claimNumber(principal, access, { companyId: body.companyId, placeId: body.placeId, series: 'credit-note', date: body.date, prefixSuffix: sectional, number, excludeId: id }))) {
          throw conflict('number', 'numberTaken');
        }
        const reserves = send && typeof electronic['progressivo_invio'] !== 'number';
        const progressive = reserves ? (await tx.numbering.reserveSendProgressive(principal, access, { companyId: body.companyId, placeId: body.placeId, date: body.date })).progressive : (electronic['progressivo_invio'] ?? null);
        const built = buildCreditDocument({ id, userId: null, body: final, prepared, invoice, reservation: { number: number ?? 0, prefixSuffix: sectional, prefixSuffixPosition: null, year: prepared.moment.year, anomalies: [] }, progressive: progressive as number | null, groupId: send ? access.groupId : null, now: at });
        // What the credit note keeps of its past is not rebuilt: its identity, who made it, the invoice and the sale it belongs to, and when it was inserted.
        const { _id, userId, type, companyId, saleId, saleTimestampId, fromDocumentId, status, insertDate, number: builtNumber, prefixSuffix, sendStatus, ...content } = built;
        const found: DocumentAnomaly[] = [];
        if (prepared.warehouseEnabled) {
          // The goods are brought to the new state by difference: what the credit note loaded stays loaded, only the quantity that changed moves (a credit note that does not load any more gives the goods back).
          const outcome = await refusing(() => tx.stock.reconcileOrigin(principal, access, { kind: 'document', id }, movesStock(final, prepared) ? stockTargetOf(final, prepared, displayNumber(number, sectional, prepared.company['invoicesPS']) ?? '') : null, actorOf(principal)), linePrefixOf(prepared));
          found.push(...anomaliesOf('update', at, 'stock', outcome.anomalies));
        }
        const set: Document = {
          ...content,
          ...(number === null ? {} : { number: builtNumber, prefixSuffix }),
          sendStatus: hub === null ? null : 'notQueued',
          fattura_elettronica: { ...electronic, ...(built['fattura_elettronica'] as Document) },
          updateDate: at,
          floodCloud: { ...floodCloudOf(stored['floodCloud'], operationOf(principal, 'update', at), found, ruleOf(prepared)), credit: creditOf(chosen, loadStock) },
        };
        const document: Document = { ...stored, ...set };
        // The electronic invoice is built and validated as the worker will: errors with a hub refuse the change and nothing changes.
        checker(document, send, invoice);
        if (!(await tx.repo.update(principal, access, id, guardOf(stored), set))) {
          throw new AppError('PRECONDITION_FAILED');
        }
        // The last step: the record of the queue is taken out (`409` while the worker holds it, and the whole change is undone).
        await queue.withdraw(id, 'resend', at);
        const { floodCloud: _cloud, updateDate: _date, sendStatus: _status, groupId: _group, fattura_elettronica: _fe, ...shown } = set;
        return { document, fields: [...changedFieldsOf(stored, shown), ...(reserves ? ['progressive'] : [])] };
      });
      if (send) {
        await queue.handOver(principal, access, changed.document, creditSaleOf(changed.document), dealerId);
      }
      await record(principal, access, client, 'document.updated', changed.document, { fields: changed.fields.join(','), resent: send, previousStatus: sendStatusOf(stored) ?? 'none' });
    },
  };
}
