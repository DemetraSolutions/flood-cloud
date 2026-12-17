import { MongoServerError, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { DataAction } from '../../shared/activity-log/catalog.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupDatabaseFor } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { clearText, displayNameOf } from '../contacts/contacts.document.ts';
import type { ContactsService } from '../contacts/contacts.service.ts';
import type { Country } from '../companies/companies.repository.ts';
import { actorOfCaller } from '../product-catalog/caller.ts';
import { listOf, recordOf, textOrNull } from '../sales/sales.document.ts';
import type { StockService } from '../stock/stock.service.ts';
import type { DocumentsService, VersionedDocument } from './documents.service.ts';
import type { CalcProduct } from './documents.calc.ts';
import { counterpartCopy } from './documents.legacy.ts';
import { loadQuantityOf, trackingProblems } from './documents.tracking.ts';
import type { LineTracking } from './documents.tracking.ts';
import { refusing } from '../warehouse/warehouse.tracking.ts';
import { passiveContainerOf, passiveDateOf, passiveRecordsOf, passiveStockTargetOf, passiveTotalsOf, passiveXmlOf, duplicateKeyOf } from './documents.passive.build.ts';
import type { LineChoice } from './documents.passive.build.ts';
import { openPassiveFile, readPassiveInvoice, sha256Of } from './documents.passive.file.ts';
import type { PassiveKind, PassiveSource } from './documents.passive.file.ts';
import { proposeMatches, wantedCodes } from './documents.passive.match.ts';
import type { MatchProposal } from './documents.passive.match.ts';
import { vatNumberOf } from './documents.passive.parse.ts';
import type { ParsedPassiveInvoice } from './documents.passive.parse.ts';
import { createPassiveRepository } from './documents.passive.repository.ts';
import type { PassiveFile, PassiveRepository } from './documents.passive.repository.ts';
import { PASSIVE_DOCUMENT_TYPE } from './documents.passive.schemas.ts';
import type { PassiveCreateBody, PassiveUpdateBody } from './documents.passive.schemas.ts';
import { chooseSupplier, supplierBodyOf } from './documents.passive.supplier.ts';
import type { SupplierResolution } from './documents.passive.supplier.ts';
import { createPassiveIndexes } from './documents.indexes.ts';
import type { DocumentsSourceRepository } from './documents.source.repository.ts';
import { createDocumentsSourceRepository } from './documents.source.repository.ts';
import { anomaliesOf, changedFieldsOf, floodCloudOf } from './documents.write.build.ts';
import type { DocumentAnomaly, DocumentOperation } from './documents.write.build.ts';
import { createDocumentsWriteRepository } from './documents.write.repository.ts';
import type { DocumentGuard, DocumentsWriteRepository } from './documents.write.repository.ts';

/**
 * The passive invoices (`doc/Tasks.md` step DOC6): electronic invoices a supplier issued to a company of the group, loaded by hand from the file (`.xml` or `.xml.p7m`). The preview reads the file and writes nothing; the creation re-reads the file it is given, registers the invoice as a
 * document of the type `passive-invoice`, keeps the original file, creates the supplier when the group does not have it and, when asked, loads the goods of the matched lines into the warehouse; all in one transaction. The signature of a `p7m` file is read and never verified.
 *
 * @module
 */

/** A file as the upload gives it: the name the client sent (only its extension is read) and the bytes. */
export interface UploadedFile {
  readonly name: string;
  readonly bytes: Buffer;
}

/** The proposal of a product for a line, as the preview shows it. */
export interface PreviewMatch {
  readonly productId: string;
  readonly code: string | null;
  readonly name: string | null;
  readonly by: 'supplierCode' | 'barcode';
}

/** The preview of a file: what would be registered, and what the user must decide. Nothing was written. */
export interface PassivePreview {
  readonly file: { readonly kind: PassiveKind; readonly signature: 'none' | 'notVerified'; readonly size: number; readonly sha256: string };
  readonly invoice: {
    readonly format: string | null;
    readonly documentType: string;
    readonly currency: string;
    readonly date: string;
    readonly number: string;
    readonly causes: readonly string[];
    readonly totals: ParsedPassiveInvoice['totals'];
    readonly adjustment: ParsedPassiveInvoice['adjustment'];
    readonly summary: ParsedPassiveInvoice['summary'];
    readonly payments: ParsedPassiveInvoice['payments'];
    readonly issues: ParsedPassiveInvoice['issues'];
  };
  /** The company of the group the invoice is addressed to. */
  readonly company: { readonly id: string; readonly name: string | null };
  readonly supplier: {
    readonly name: string | null;
    readonly vatNumber: string | null;
    readonly taxCode: string | null;
    readonly match:
      | { readonly kind: 'existing'; readonly contactId: string; readonly displayName: string | null; readonly isSupplier: boolean; readonly ambiguous: boolean }
      | { readonly kind: 'create'; readonly canCreate: boolean; readonly contact: Document };
  };
  readonly lines: readonly {
    readonly index: number;
    readonly number: number | null;
    readonly description: string;
    readonly quantity: number;
    readonly unit: string | null;
    readonly unitPrice: number;
    readonly netTotal: number;
    readonly taxRate: number;
    readonly taxNature: string | null;
    readonly codes: readonly { readonly type: string | null; readonly value: string }[];
    /** The product the line is proposed to be matched to; `null` when none is unique. */
    readonly proposal: PreviewMatch | null;
    /** More than one product has the code of the line: the user chooses. */
    readonly ambiguous: boolean;
  }[];
  /** The passive invoice already registered for the same company, supplier, number and year; `id` is `null` when it is out of the perimeter of the caller. */
  readonly duplicate: { readonly id: string | null } | null;
  readonly warehouse: { readonly enabled: boolean };
}

/** The business rules of the passive invoices. */
export interface DocumentsPassiveService {
  /**
   * Reads a file and says what its registration would do. Writes nothing.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param upload The file.
   * @throws {AppError} `UNSUPPORTED_MEDIA_TYPE` (`415`) for a file that is not an `.xml` or `.xml.p7m` (by name or by content); `VALIDATION_ERROR` (`422`) with the field `file` (`required`, `xml.*`, `p7m.*`, `root`, `body`, `documentType`, `date`, `number`, `lines`…) for a file that cannot be read as an invoice, and `customer`/`notGroupCompany` when it is not addressed to a company of the group in the perimeter of the caller.
   */
  preview(principal: AuthPrincipal, access: GroupAccess, upload: UploadedFile): Promise<PassivePreview>;
  /**
   * Registers the invoice of a file: the file is read again (the server never trusts a preview), the supplier is the contact of the group that has its VAT number or tax code, else a supplier contact created from the file (it needs `contacts:write`), the lines are matched as the body says
   * (a line not named is free), the original file is kept and, with `loadStock` in a group that has the warehouse module, the goods of the matched lines are loaded (a credit note of the supplier, `TD04`, unloads them).
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param upload The file.
   * @param body The validated body (the data and the digest of the file).
   * @param client The client of the request, for the activity log.
   * @returns The invoice as the detail shows it, with its tag.
   * @throws {AppError} As {@link DocumentsPassiveService.preview}; `FORBIDDEN` when the supplier must be created and the caller lacks `contacts:write`; `CONFLICT` (`duplicate`) when the invoice is registered already; `VALIDATION_ERROR` for `placeId`, `storageId`, `warehouseRuleId` and `matches.N.line`/`productId` `incorrect`; `SERVICE_UNAVAILABLE` when the indexes are not available.
   */
  create(principal: AuthPrincipal, access: GroupAccess, upload: UploadedFile, body: PassiveCreateBody, client: ClientContext): Promise<VersionedDocument>;
  /**
   * Changes the matches of the lines and whether the goods are loaded (nothing of the invoice itself changes): the choices of the body replace the ones of the document, a line not named is free, and the warehouse is reconciled by difference.
   *
   * @throws {AppError} `NOT_FOUND` (not a passive invoice of this group in the perimeter of the caller); `PRECONDITION_FAILED` (the document is not the one of `expected`, or changed meanwhile); `VALIDATION_ERROR` as {@link DocumentsPassiveService.create} for the choices.
   */
  update(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, body: PassiveUpdateBody, expected: string, client: ClientContext): Promise<VersionedDocument>;
  /**
   * Deletes a passive invoice for good, reversing what it loaded into the warehouse and removing its original file. The supplier it created, if any, stays.
   *
   * @throws {AppError} `NOT_FOUND`, `PRECONDITION_FAILED`.
   */
  remove(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string, client: ClientContext): Promise<void>;
  /**
   * The original file of a passive invoice, as it was uploaded.
   *
   * @throws {AppError} `NOT_FOUND` for a document that is not a passive invoice of this group in the perimeter of the caller, or has no file.
   */
  file(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<PassiveFile>;
}

/** Collaborators of {@link createDocumentsPassiveService}. */
export interface DocumentsPassiveDeps {
  readonly databases: Databases;
  /** Reads a document with the version of its detail. */
  readonly reader: Pick<DocumentsService, 'versioned'>;
  /** Builds the contacts service joined to a transaction (`nested`): the supplier is created through it, with its validation and its events. */
  readonly contactsOver: (databases: Databases) => ContactsService;
  /** Reads a country of the platform by its code. */
  readonly findCountry: (code: string) => Promise<Country | null>;
  /** The stock service that holds no transaction: its index is asked for before one opens, and the setup of the module is read. */
  readonly stock: Pick<StockService, 'ensureIndex' | 'setup'>;
  /** Builds the stock service joined to a transaction (`nested`). */
  readonly stockOver: (databases: Databases) => StockService;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  readonly newId?: () => ObjectId;
  /** Builds the repositories over a database accessor (the default builds the real ones; a test wraps them). */
  readonly repositoryOver?: (databases: Databases) => PassiveRepository;
  readonly writeOver?: (databases: Databases) => DocumentsWriteRepository;
  readonly sourceOver?: (databases: Databases) => DocumentsSourceRepository;
  /** Creates the unique indexes of the passive invoices in a group database (a test makes it fail). */
  readonly indexes?: typeof createPassiveIndexes;
}

/** What a transaction works with. */
interface Tx {
  readonly repo: PassiveRepository;
  readonly write: DocumentsWriteRepository;
  readonly source: DocumentsSourceRepository;
  readonly contacts: ContactsService;
  readonly stock: StockService;
}

/** What a file is, once read and judged: the invoice, the company, the supplier, the duplicate and the products its lines may be matched to. */
interface Analysis {
  readonly source: PassiveSource;
  readonly invoice: ParsedPassiveInvoice;
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly company: { readonly id: ObjectId; readonly name: string | null };
  readonly key: string;
  readonly supplier: SupplierResolution;
  readonly proposals: readonly MatchProposal[];
  readonly duplicate: { readonly id: ObjectId } | null;
}

/** What a body says of the lots and serial numbers of the lines, by position of the line in the file. */
const trackingOf = (lines: PassiveCreateBody['data']['lines']): Map<number, LineTracking> => new Map((lines ?? []).map((line) => [line.index, line]));

/** The prefix of the fields a refusal of the warehouse is about: the first line of the file matched to the product, by its position in the file. */
const prefixOf = (invoice: ParsedPassiveInvoice, choices: ReadonlyMap<number, LineChoice>, at: string) => (productId: string): string => `${at}lines.${String(invoice.lines.find((line) => choices.get(line.index)?.product.id.toHexString() === productId)!.index)}.`;

const invalid = (field: string, issue = 'incorrect'): AppError => new AppError('VALIDATION_ERROR', { details: [{ field, issue }] });

/** A passive invoice that is registered already. */
const duplicate = (): AppError => new AppError('CONFLICT', { details: [{ field: 'file', issue: 'duplicate' }] });

/** The guard of a document as it was read. */
const guardOf = (document: Document): DocumentGuard => ({ updateDate: document['updateDate'], revision: (document['floodCloud'] as Document | undefined)?.['revision'] });

/** The sign a warehouse rule of each kind has on the stock. */
const RULE_SIGNS = Object.freeze({ D: '-', L: '+' } as const);

/**
 * Builds the service of the passive invoices.
 *
 * @param deps The collaborators.
 */
export function createDocumentsPassiveService(deps: DocumentsPassiveDeps): DocumentsPassiveService {
  const { databases, reader, activityLog, logger } = deps;
  const newId = deps.newId ?? (() => new ObjectId());
  const repositoryOver = deps.repositoryOver ?? createPassiveRepository;
  const writeOver = deps.writeOver ?? createDocumentsWriteRepository;
  const sourceOver = deps.sourceOver ?? createDocumentsSourceRepository;
  const indexes = deps.indexes ?? createPassiveIndexes;
  const reads = repositoryOver(databases);
  const sources = sourceOver(databases);
  const nowDate = (): Date => new Date(deps.now());
  /** The groups whose indexes this process has confirmed. */
  const indexed = new Set<string>();

  /** Runs `work` in a transaction on the cluster of the group (the driver may repeat `work`: it keeps nothing between attempts but its result). */
  const run = <T>(principal: AuthPrincipal, access: GroupAccess, work: (tx: Tx) => Promise<T>): Promise<T> =>
    inGroupTransaction(principal, access, databases, (session) => {
      const dbs = sessionDatabases(databases, session, access.groupId);
      return work({ repo: repositoryOver(dbs), write: writeOver(dbs), source: sourceOver(dbs), contacts: deps.contactsOver(dbs), stock: deps.stockOver(dbs) });
    });

  /** The unique indexes of the passive invoices (once per group and process: the duplicates are refused by the database) and the one of the warehouse, outside any transaction. */
  const prepare = async (principal: AuthPrincipal, access: GroupAccess): Promise<void> => {
    const group = access.groupId.toHexString();
    if (!indexed.has(group)) {
      if (!(await indexes(groupDatabaseFor(principal, access, databases), access.groupId, logger))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      indexed.add(group);
    }
    await deps.stock.ensureIndex(principal, access);
  };

  /** The document of an operation: a passive invoice found in the perimeter of the caller and, when the version is not the one the client read, refused. */
  const current = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId, expected: string): Promise<VersionedDocument> => {
    const found = await reader.versioned(principal, access, id);
    if (found.document['type'] !== PASSIVE_DOCUMENT_TYPE) {
      throw new AppError('NOT_FOUND');
    }
    if (found.etag !== `W/"${expected}"`) {
      throw new AppError('PRECONDITION_FAILED');
    }
    return found;
  };

  /** Reads a file and judges it: the invoice, the company it is addressed to, the supplier, the duplicate and the proposals of products. */
  const analyse = async (principal: AuthPrincipal, access: GroupAccess, upload: UploadedFile): Promise<Analysis> => {
    const source = openPassiveFile(upload.name, upload.bytes);
    const invoice = readPassiveInvoice(source);
    const company = await reads.findCustomer(principal, access, invoice.customer.id);
    if (company === null) {
      throw invalid('customer', 'notGroupCompany');
    }
    const key = duplicateKeyOf(company.id, invoice);
    const found = await reads.findDuplicate(principal, access, key);
    const chosen = chooseSupplier(await reads.findSuppliers(principal, access, invoice.supplier.id));
    const supplier: SupplierResolution = chosen === null ? { kind: 'create', body: await supplierBodyOf(invoice.supplier, deps.findCountry) } : { kind: 'existing', ...chosen };
    const candidates = await reads.findProducts(principal, access, { supplierId: chosen === null ? null : (chosen.contact['_id'] as ObjectId), ...wantedCodes(invoice.lines) });
    return { source, invoice, bytes: upload.bytes, sha256: sha256Of(upload.bytes), company, key, supplier, proposals: proposeMatches(invoice.lines, candidates), duplicate: found };
  };

  /** The choices of the user: each line named with a product of the catalog, checked; a line not named is free. `by` is how the proposal found the product, `manual` when the user chose another. */
  const choicesOf = async (principal: AuthPrincipal, access: GroupAccess, invoice: ParsedPassiveInvoice, matches: PassiveCreateBody['data']['matches'], found: (line: number, productId: ObjectId) => LineChoice['by'], at: string): Promise<Map<number, LineChoice>> => {
    const asked = (matches ?? []).flatMap((match, position) => {
      if (match.line >= invoice.lines.length) {
        throw invalid(`${at}matches.${String(position)}.line`);
      }
      return match.productId === null ? [] : [{ line: match.line, productId: match.productId, position }];
    });
    const products = await sources.findProducts(principal, access, [...new Map(asked.map((item) => [item.productId.toHexString(), item.productId])).values()]);
    const byId = new Map<string, CalcProduct>(products.map((product) => [product.id.toHexString(), product]));
    const choices = new Map<number, LineChoice>();
    for (const item of asked) {
      const product = byId.get(item.productId.toHexString());
      if (product === undefined) {
        throw invalid(`${at}matches.${String(item.position)}.productId`);
      }
      choices.set(item.line, { product, by: found(item.line, item.productId) });
    }
    return choices;
  };

  /** The warehouse of a creation or an edit with `loadStock`: `null` when the group does not have the module (the choice is ignored), else the storage and the rule, checked. */
  const warehouseOf = async (principal: AuthPrincipal, access: GroupAccess, invoice: ParsedPassiveInvoice, placeId: ObjectId, body: { readonly loadStock?: boolean | undefined; readonly storageId?: ObjectId | undefined; readonly warehouseRuleId?: string | undefined }, at: string): Promise<{ readonly storageId: ObjectId | null; readonly ruleId: string | null } | null> => {
    if (body.loadStock !== true) {
      return null;
    }
    const setup = await deps.stock.setup(principal, access);
    if (!setup.enabled) {
      return null;
    }
    const kind = invoice.documentType === 'TD04' ? 'D' : 'L';
    const storages = await sources.findStorages(principal, access, placeId);
    // The same answer for a storage that does not exist and one of another point of sale.
    if (body.storageId !== undefined && !storages.all.some((id) => id.equals(body.storageId as ObjectId))) {
      throw invalid(`${at}storageId`);
    }
    if (body.warehouseRuleId !== undefined && !setup.rules.some((rule) => rule['id'] === body.warehouseRuleId && rule['type'] === kind && rule['quantity'] === RULE_SIGNS[kind])) {
      throw invalid(`${at}warehouseRuleId`);
    }
    return { storageId: body.storageId ?? storages.cash, ruleId: body.warehouseRuleId ?? null };
  };

  /**
   * The lots and serial numbers of the matched lines a load (or the unload of a credit note of the supplier) moves, judged as for a manual load (step LT3): refused before anything is written. A position the body names that moves nothing is `incorrect`.
   * Nothing is checked when the document moves no goods.
   */
  const checkTracking = async (principal: AuthPrincipal, access: GroupAccess, invoice: ParsedPassiveInvoice, choices: ReadonlyMap<number, LineChoice>, lines: PassiveCreateBody['data']['lines'], warehouse: unknown, at: string): Promise<void> => {
    if (warehouse === null) {
      return;
    }
    const named = lines ?? [];
    const tracking = trackingOf(named);
    const setup = await deps.stock.setup(principal, access);
    const side = invoice.documentType === 'TD04' ? 'unload' : 'load';
    const entries = invoice.lines.flatMap((line) => {
      const choice = choices.get(line.index);
      return choice === undefined || line.quantity <= 0 ? [] : [{ productId: choice.product.id, prefix: `${at}lines.${String(line.index)}.`, side: side as 'load' | 'unload', quantity: line.quantity, loadQuantity: loadQuantityOf(choice.product, line.quantity, 'sale'), tracking: tracking.get(line.index) }];
    });
    // The position a body names is `index` of a line of the file (the same one `matches.line` names): it must be a matched line that moves goods.
    const moved = new Set(invoice.lines.filter((line) => choices.has(line.index) && line.quantity > 0).map((line) => line.index));
    const stray = named.flatMap((item, position) => (moved.has(item.index) ? [] : [{ field: `${at}lines.${String(position)}.index`, issue: 'incorrect' }]));
    const products = new Map([...choices.values()].map((choice) => [choice.product.id.toHexString(), choice.product]));
    const problems = [...stray, ...trackingProblems(entries, products, setup.stockTracking === true)];
    if (problems.length > 0) {
      throw new AppError('VALIDATION_ERROR', { details: problems });
    }
  };

  const operationOf = (principal: AuthPrincipal, kind: DocumentOperation['kind'], at: Date): DocumentOperation => ({ kind, at, by: { kind: 'user', userId: principal.userId } });

  /** Records what was done in the activity log: ids, the type, the number the supplier gave and the names of the fields that changed, never a value. A failure is logged, never raised: the document is written already. */
  const record = async (principal: AuthPrincipal, access: GroupAccess, client: ClientContext, action: DataAction, document: Document, extra: Readonly<Record<string, string | number>> = {}): Promise<void> => {
    try {
      await recordDataChange(activityLog, {
        action,
        actor: actorOfCaller(principal),
        groupId: access.groupId,
        resource: { type: 'document', id: (document['_id'] as ObjectId).toHexString() },
        before: undefined,
        after: undefined,
        requestId: client.requestId,
        ...(client.ip === null ? {} : { ip: client.ip }),
        metadata: { documentType: textOrNull(document['type']), number: textOrNull(document['number']), ...extra },
      });
    } catch (error) {
      logger.error('recording the activity of a passive invoice failed', { error });
    }
  };

  return {
    preview: async (principal, access, upload) => {
      const analysis = await analyse(principal, access, upload);
      const { invoice, supplier } = analysis;
      const setup = await deps.stock.setup(principal, access);
      const duplicateId = analysis.duplicate === null ? null : (await reads.isVisible(principal, access, analysis.duplicate.id)) ? analysis.duplicate.id.toHexString() : null;
      const contact = supplier.kind === 'existing' ? supplier.contact : null;
      return {
        file: { kind: analysis.source.kind, signature: analysis.source.signature, size: analysis.bytes.length, sha256: analysis.sha256 },
        invoice: {
          format: invoice.format,
          documentType: invoice.documentType,
          currency: invoice.currency,
          date: invoice.date,
          number: invoice.number,
          causes: invoice.causes,
          totals: invoice.totals,
          adjustment: invoice.adjustment,
          summary: invoice.summary,
          payments: invoice.payments,
          issues: invoice.issues,
        },
        company: { id: analysis.company.id.toHexString(), name: analysis.company.name },
        supplier: {
          name: invoice.supplier.name,
          vatNumber: vatNumberOf(invoice.supplier.id),
          taxCode: invoice.supplier.id.taxCode,
          match:
            supplier.kind === 'existing'
              ? { kind: 'existing', contactId: (contact!['_id'] as ObjectId).toHexString(), displayName: displayNameOf(clearText(contact!['companyName']), clearText(contact!['name']), clearText(contact!['surname'])), isSupplier: supplier.isSupplier, ambiguous: supplier.ambiguous }
              : { kind: 'create', canCreate: hasPermission(principal, 'contacts:write'), contact: supplier.body },
        },
        lines: invoice.lines.map((line) => {
          const proposal = analysis.proposals[line.index]!;
          return {
            index: line.index,
            number: line.number,
            description: line.description,
            quantity: line.quantity,
            unit: line.unit,
            unitPrice: line.unitPrice,
            netTotal: line.netTotal,
            taxRate: line.taxRate,
            taxNature: line.taxNature,
            codes: line.codes,
            proposal: proposal.match === null ? null : { productId: proposal.match.productId.toHexString(), code: proposal.match.code, name: proposal.match.name, by: proposal.match.by },
            ambiguous: proposal.ambiguous,
          };
        }),
        duplicate: analysis.duplicate === null ? null : { id: duplicateId },
        warehouse: { enabled: setup.enabled },
      };
    },

    create: async (principal, access, upload, body, client) => {
      const analysis = await analyse(principal, access, upload);
      const { invoice, supplier } = analysis;
      if (analysis.duplicate !== null) {
        throw duplicate();
      }
      if (!(await reads.findPlace(principal, access, body.data.placeId, analysis.company.id))) {
        throw invalid('data.placeId');
      }
      if (supplier.kind === 'create' && !hasPermission(principal, 'contacts:write')) {
        throw new AppError('FORBIDDEN');
      }
      const choices = await choicesOf(principal, access, invoice, body.data.matches, (line, productId) => {
        const proposed = analysis.proposals[line]?.match;
        return proposed !== undefined && proposed !== null && proposed.productId.equals(productId) ? proposed.by : 'manual';
      }, 'data.');
      const warehouse = await warehouseOf(principal, access, invoice, body.data.placeId, body.data, 'data.');
      await checkTracking(principal, access, invoice, choices, body.data.lines, warehouse, 'data.');
      const company = await sources.findCompany(principal, access, analysis.company.id);
      if (company === null) {
        throw invalid('customer', 'notGroupCompany');
      }
      await prepare(principal, access);
      const id = newId();
      const fileId = newId();
      const at = nowDate();
      let stored: Document;
      try {
        stored = await run(principal, access, async (tx) => {
          let created: ObjectId | null = null;
          let contactId: ObjectId;
          if (supplier.kind === 'create') {
            contactId = ObjectId.createFromHexString((await tx.contacts.create(principal, access, supplier.body, client)).entity.id);
            created = contactId;
          } else {
            contactId = supplier.contact['_id'] as ObjectId;
          }
          // The supplier as the other documents copy their contact: read back, so what was just created is the same copy.
          const contact = (await tx.source.findContact(principal, access, contactId))!;
          const found: DocumentAnomaly[] = [];
          const target = warehouse === null ? null : passiveStockTargetOf(invoice, choices, { companyId: analysis.company.id, placeId: body.data.placeId, ...warehouse }, trackingOf(body.data.lines));
          if (target !== null) {
            found.push(...anomaliesOf('create', at, 'stock', (await refusing(() => tx.stock.reconcileOrigin(principal, access, { kind: 'document', id }, target, { userId: principal.userId }), prefixOf(invoice, choices, 'data.'))).anomalies));
          }
          const document: Document = {
            _id: id,
            userId: principal.userId,
            type: PASSIVE_DOCUMENT_TYPE,
            companyId: analysis.company.id,
            placeId: body.data.placeId,
            number: invoice.number,
            prefixSuffix: '',
            date: passiveDateOf(invoice),
            company,
            counterpart: counterpartCopy(contact),
            customerType: null,
            note: invoice.causes.length === 0 ? null : invoice.causes.join(' ').slice(0, 2000),
            ...passiveTotalsOf(invoice),
            records: passiveRecordsOf(invoice.lines, choices),
            XML: passiveXmlOf(invoice),
            fattura_elettronica: { tipo: invoice.documentType },
            ...(warehouse === null ? {} : { storageId: warehouse.storageId }),
            status: null,
            insertDate: at,
            updateDate: at,
            floodCloud: {
              ...floodCloudOf(undefined, operationOf(principal, 'create', at), found, warehouse === null ? undefined : warehouse.ruleId),
              passive: passiveContainerOf({ invoice, key: analysis.key, kind: analysis.source.kind, signature: analysis.source.signature, fileId, sha256: analysis.sha256, size: analysis.bytes.length, choices, stockLoaded: target !== null, supplierCreatedId: created }),
            },
          };
          await tx.write.insert(principal, access, document);
          await tx.repo.insertFile(principal, access, { id: fileId, documentId: id, companyId: analysis.company.id, placeId: body.data.placeId, kind: analysis.source.kind, sha256: analysis.sha256, size: analysis.bytes.length, content: analysis.bytes, uploadedBy: principal.userId, uploadedAt: at });
          return document;
        });
      } catch (error) {
        // The unique index of the key: a request that raced with another one for the same invoice.
        if (error instanceof MongoServerError && error.code === 11000 && 'floodCloud.passive.key' in (error.keyPattern ?? {})) {
          throw duplicate();
        }
        throw error;
      }
      await record(principal, access, client, 'document.created', stored, { lines: invoice.lines.length });
      return reader.versioned(principal, access, id);
    },

    update: async (principal, access, id, body, expected, client) => {
      const { document: stored } = await current(principal, access, id, expected);
      const kept = recordOf(recordOf(stored['floodCloud'])['passive']);
      const file = await reads.findFile(principal, access, id);
      if (file === null || kept['key'] === undefined) {
        throw new AppError('NOT_FOUND');
      }
      // The invoice is read again from the file that was kept: nothing of it can change, only the choices.
      const source = openPassiveFile(file.kind === 'p7m' ? 'invoice.xml.p7m' : 'invoice.xml', file.content);
      const invoice = readPassiveInvoice(source);
      const before = new Map<string, LineChoice['by']>(listOf(kept['matches']).map((match) => [`${String(match['line'])}|${String(match['productId'])}`, match['by'] as LineChoice['by']]));
      const choices = await choicesOf(principal, access, invoice, body.matches, (line, productId) => before.get(`${String(line)}|${productId.toHexString()}`) ?? 'manual', '');
      const warehouse = await warehouseOf(principal, access, invoice, stored['placeId'] as ObjectId, body, '');
      await checkTracking(principal, access, invoice, choices, body.lines, warehouse, '');
      await deps.stock.ensureIndex(principal, access);
      const at = nowDate();
      const { saved, changed } = await run(principal, access, async (tx) => {
        const target = warehouse === null ? null : passiveStockTargetOf(invoice, choices, { companyId: stored['companyId'] as ObjectId, placeId: stored['placeId'] as ObjectId, ...warehouse }, trackingOf(body.lines));
        // The warehouse is reconciled by difference: what was loaded for the old choices is given back, what the new ones load is written.
        const outcome = await refusing(() => tx.stock.reconcileOrigin(principal, access, { kind: 'document', id }, target, { userId: principal.userId }), prefixOf(invoice, choices, ''));
        const records = passiveRecordsOf(invoice.lines, choices);
        const container = passiveContainerOf({
          invoice,
          key: kept['key'] as string,
          kind: file.kind,
          signature: source.signature,
          fileId: file.id,
          sha256: file.sha256,
          size: file.size,
          choices,
          stockLoaded: target !== null,
          supplierCreatedId: kept['supplierCreated'] instanceof ObjectId ? kept['supplierCreated'] : null,
        });
        const set: Document = {
          records,
          ...(warehouse === null ? {} : { storageId: warehouse.storageId }),
          updateDate: at,
          floodCloud: { ...floodCloudOf(stored['floodCloud'], operationOf(principal, 'update', at), anomaliesOf('update', at, 'stock', outcome.anomalies), warehouse === null ? undefined : warehouse.ruleId), passive: container },
        };
        if (!(await tx.write.update(principal, access, id, guardOf(stored), set))) {
          throw new AppError('PRECONDITION_FAILED');
        }
        return { saved: { ...stored, ...set }, changed: [...changedFieldsOf(stored, { records }), ...(kept['stockLoaded'] === true !== (target !== null) ? ['stock'] : [])] };
      });
      await record(principal, access, client, 'document.updated', saved, { fields: changed.join(',') });
      return reader.versioned(principal, access, id);
    },

    remove: async (principal, access, id, expected, client) => {
      const { document: stored } = await current(principal, access, id, expected);
      await deps.stock.ensureIndex(principal, access);
      await run(principal, access, async (tx) => {
        // What the invoice loaded is given back, whether the module is on or not.
        await tx.stock.reconcileOrigin(principal, access, { kind: 'document', id }, null, { userId: principal.userId });
        if (!(await tx.write.remove(principal, access, id, guardOf(stored)))) {
          throw new AppError('PRECONDITION_FAILED');
        }
        await tx.repo.removeFile(principal, access, id);
      });
      await record(principal, access, client, 'document.deleted', stored);
    },

    file: async (principal, access, id) => {
      if (!(await reads.isVisible(principal, access, id))) {
        throw new AppError('NOT_FOUND');
      }
      const found = await reads.findFile(principal, access, id);
      if (found === null) {
        throw new AppError('NOT_FOUND');
      }
      return found;
    },
  };
}
