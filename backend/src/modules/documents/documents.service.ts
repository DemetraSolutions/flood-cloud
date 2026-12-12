import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { etagOf } from '../../shared/http/etag.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { idOf, localizedOf } from '../sales/sales.mapper.ts';
import { orderedParams, readOrdered } from '../../shared/http/ordered-list.ts';
import { isNonFiscalSale, salesPerimeter } from '../sales/sales.filters.ts';
import type { NonFiscalMode } from '../sales/sales.admin.service.ts';
import type { SalesRepository } from '../sales/sales.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { ExportRow } from '../../shared/export/export-table.ts';
import { CSV_PROJECTION, exportRows, referencedIds } from './documents.csv.ts';
import type { CsvNames } from './documents.csv.ts';
import { HANDLED_TYPES, documentsFilter, isFiscalType } from './documents.filters.ts';
import { either } from '../sales/sales.filters.ts';
import type { DocumentsIndexGuard } from './documents.indexes.ts';
import { ROW_PROJECTION, documentDetail, documentRow, gatheredSaleIdsOf, operatorIdsOf, productIdsOf } from './documents.mapper.ts';
import type { DocumentDetail, DocumentRow } from './documents.mapper.ts';
import type { DocumentsQueue } from './documents.queue.ts';
import type { DocumentsRepository } from './documents.repository.ts';
import { documentActionsOf } from './documents.send.rules.ts';
import { DOCUMENTS_INDEXED_SORT, DOCUMENTS_LIST } from './documents.list.ts';
import { DOCUMENTS_DEFAULT_LIMIT, FISCAL_TYPES } from './documents.schemas.ts';
import type { DocumentsCsvQuery, DocumentsQuery } from './documents.schemas.ts';
import { buildInvoice, romeDay } from './documents.xml.ts';
import type { BuiltInvoice } from './documents.xml.ts';
import { createZip } from './documents.zip.ts';
import type { ZipEntry } from './documents.zip.ts';

/** Most documents one CSV export holds; more is `413`. */
export const MAX_EXPORT_DOCUMENTS = 20_000;

/** Documents read and written at a time while the CSV is streamed. */
export const EXPORT_BATCH_DOCUMENTS = 200;

/** Most bytes of XML one download of several files holds before it is compressed; more is `413`. */
export const MAX_ZIP_BYTES = 20_000_000;

/** Most problems of the format a `422` of the XML download lists. */
const MAX_PROBLEMS = 50;

/** Name of the summary file of an archive. */
export const SUMMARY_NAME = 'riepilogo.txt';

/** A stored document with its detail and the version of the detail (`W/"..."`, as `get` sends it). */
export interface VersionedDocument {
  readonly document: Document;
  readonly detail: DocumentDetail;
  /** The complete tag, `W/` and quotes included. */
  readonly etag: string;
}

/** One page of rows. */
export interface DocumentsPage {
  readonly items: DocumentRow[];
  readonly page: PageInfo;
}

/** The electronic invoice of a document, ready to be downloaded. */
export interface DocumentXmlFile {
  readonly xml: string;
  readonly fileName: string;
  /** How many anomalies of each severity the validator found (a file with errors is still given: the worker would refuse it). */
  readonly errors: number;
  readonly warnings: number;
}

/** The archive of the electronic invoices of some documents. */
export interface DocumentsArchive {
  readonly zip: Buffer;
  readonly fileName: string;
  /** How many documents the archive holds an XML of, and how many are listed in its summary as not built or not available. */
  readonly included: number;
  readonly skipped: number;
}

/** An export that passed its checks: how many documents it has and the generator of its batches of rows, which reads the database as it is consumed. */
export interface DocumentsExport {
  readonly total: number;
  batches(): AsyncGenerator<ExportRow[]>;
}

/** Business rules of the documents: a read only view of what the legacy and the sales module wrote. */
export interface DocumentsService {
  /**
   * A page of the documents of one type the caller may read, the newest first. The perimeter of the role (a company administrator reads the documents of his companies, a place administrator those of his places) is always applied by the server; a company or a
   * place of the filters outside it gives an empty page. For `sendState=error` the send queue of the group is read first, for the ids of the documents it holds an error for.
   *
   * @param principal The authenticated caller (the route already requires `documents:read`).
   * @param access Verified access to the group.
   * @param query Validated query.
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor this server did not issue; `PAYLOAD_TOO_LARGE` when `sendState=error` finds too many ids in the queue; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: DocumentsQuery): Promise<DocumentsPage>;
  /**
   * One document with its lines, totals, blocks of the XML, links, state of sending and, for a fiscal one, the anomalies of the format of its electronic invoice.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id Id of the document.
   * @param nonFiscal `include` when the session has the UM elevation: only then `links.saleId` names a linked sale that is not fiscal (otherwise it is `null`, as for a sale that does not exist).
   * @throws {AppError} `NOT_FOUND` when the document does not exist, is of another group, is outside the perimeter of the caller or is of a type this step does not read; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  get(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, nonFiscal: NonFiscalMode): Promise<DocumentDetail>;
  /**
   * A document as it is stored, with its detail and the version of the detail: the `ETag` of `get` (the content tag of the detail, as the detail is read without the UM elevation) and the one `If-Match` of a write carries. The writes of the documents read the
   * document this way and check the version before they change it.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id Id of the document.
   * @throws {AppError} `NOT_FOUND` as for {@link DocumentsService.get}; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  versioned(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<VersionedDocument>;
  /**
   * The electronic invoice (XML FatturaPA) of a fiscal document.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id Id of the document.
   * @throws {AppError} `NOT_FOUND` as for {@link DocumentsService.get} and for a document that is not fiscal; `VALIDATION_ERROR` (`422`) with the fields when the XML cannot be built from the data of the document; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  xml(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<DocumentXmlFile>;
  /**
   * An archive with the XML of each of the documents and a summary of the ones that could not be built or are not available (not fiscal, of another group, outside the perimeter or not there: the same line for all, nothing of why).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param ids The documents, from 1 to 100 hexadecimal ids without repeats.
   * @throws {AppError} `NOT_FOUND` when none of the ids is a fiscal document the caller may read; `PAYLOAD_TOO_LARGE` when the XML files are more than {@link MAX_ZIP_BYTES}; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  archive(principal: AuthPrincipal, access: GroupAccess, ids: readonly string[]): Promise<DocumentsArchive>;
  /**
   * The CSV and XLSX export: the same documents in the same order, without pagination, a line for each document and one for each of its products.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated filters.
   * @throws {AppError} `PAYLOAD_TOO_LARGE` when the result has more than {@link MAX_EXPORT_DOCUMENTS} documents.
   */
  export(principal: AuthPrincipal, access: GroupAccess, query: DocumentsCsvQuery): Promise<DocumentsExport>;
}

/** Dependencies of {@link createDocumentsService}. */
export interface DocumentsDeps {
  readonly repository: DocumentsRepository;
  readonly queue: DocumentsQueue;
  /** The names of the operators of a page (the users of the group). */
  readonly operators: Pick<SalesRepository, 'operators'>;
  /** The user, for his language (the names of the products and of the categories are shown in it). */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** Creates the indexes of the table. */
  readonly indexes: DocumentsIndexGuard;
  /** Clock in epoch milliseconds: the day of the validation and the name of the archive. */
  readonly now: () => number;
  /** Limits of the export (tests lower them). */
  readonly limits?: { readonly maxExportDocuments?: number; readonly batchDocuments?: number; readonly maxZipBytes?: number };
}

/**
 * Builds the service of the documents.
 *
 * @param deps Repositories, clock and limits.
 */
export function createDocumentsService(deps: DocumentsDeps): DocumentsService {
  const { repository, queue, operators, users, indexes, now } = deps;
  const maxExportDocuments = deps.limits?.maxExportDocuments ?? MAX_EXPORT_DOCUMENTS;
  const batchDocuments = deps.limits?.batchDocuments ?? EXPORT_BATCH_DOCUMENTS;
  const maxZipBytes = deps.limits?.maxZipBytes ?? MAX_ZIP_BYTES;

  /** The documents of the group with an error in the queue, for `sendState=error`; `null` for any other query. */
  const errorIdsOf = (principal: AuthPrincipal, access: GroupAccess, query: DocumentsCsvQuery) =>
    query.sendState === undefined ? Promise.resolve(null) : queue.errorIds(principal, access, query.type, { from: query.from, to: query.to });

  /** The invoices some documents correct, by hexadecimal id, as far as the caller may read them. */
  const originalsOf = async (principal: AuthPrincipal, access: GroupAccess, documents: readonly Document[]): Promise<Map<string, Document>> => {
    const ids = documents.flatMap((document) => (document['fromDocumentId'] instanceof ObjectId ? [document['fromDocumentId']] : typeof document['fromDocumentId'] === 'string' && /^[0-9a-f]{24}$/.test(document['fromDocumentId']) ? [ObjectId.createFromHexString(document['fromDocumentId'])] : []));
    if (ids.length === 0) {
      return new Map();
    }
    const found = await repository.links(principal, access, { $and: [salesPerimeter(principal.scope), { _id: { $in: ids } }] }, ids.length);
    return new Map(found.map((document) => [(document['_id'] as ObjectId).toHexString(), document]));
  };

  /** The original of a document (the invoice a credit note corrects) among the ones read, `null` when it has none or it was not found. */
  const originalOf = (document: Document, originals: ReadonlyMap<string, Document>): Document | null => {
    const from: unknown = document['fromDocumentId'];
    const key = from instanceof ObjectId ? from.toHexString() : typeof from === 'string' ? from : '';
    return originals.get(key) ?? null;
  };

  /** Whether the sale a document is linked to may be named in its detail: it is fiscal, or the UM mode is active; a missing link or a sale that does not exist is not. Reads nothing without a link. */
  const saleVisibleOf = async (principal: AuthPrincipal, access: GroupAccess, document: Document, nonFiscal: NonFiscalMode): Promise<boolean> => {
    const saleId = idOf(document['saleId']);
    if (saleId === null || !ObjectId.isValid(saleId)) {
      return false;
    }
    const sale = await repository.saleFlag(principal, access, ObjectId.createFromHexString(saleId));
    return sale !== null && (nonFiscal === 'include' || !isNonFiscalSale(sale));
  };

  /** The sales an invoice gathered that its detail may not name: the ones that are not fiscal, unless the UM mode is active. Reads nothing with the UM mode or when the invoice gathered no sale. */
  const hiddenSalesOf = async (principal: AuthPrincipal, access: GroupAccess, document: Document, nonFiscal: NonFiscalMode): Promise<ReadonlySet<string>> => {
    // The ids are hexadecimal texts (`idOf`).
    const ids = gatheredSaleIdsOf(document);
    return nonFiscal === 'include' || ids.length === 0 ? new Set<string>() : repository.nonFiscalSales(principal, access, ids.map((id) => ObjectId.createFromHexString(id)));
  };

  /** The language of the user. */
  const languageOf = async (principal: AuthPrincipal): Promise<string | null> => (await users.findById(principal.userId))?.user.language ?? null;

  /**
   * The warehouse rule an invoice moved with, which its sale keeps; `undefined` for another document, when the sale has none, and when the sale is not visible to the caller (`saleVisibleOf`: the rule would tell that a sale that is not fiscal exists; such an invoice is
   * never replaced anyway).
   */
  const ruleOfInvoice = async (principal: AuthPrincipal, access: GroupAccess, document: Document, saleVisible: boolean): Promise<string | undefined> => {
    if (document['type'] !== 'invoice' || !saleVisible) {
      return undefined;
    }
    // A visible sale has a valid id (`saleVisibleOf`).
    const saleId = ObjectId.createFromHexString(idOf(document['saleId'])!);
    const ruleId = ((await repository.saleOfInvoice(principal, access, saleId))?.['floodCloud'] as { readonly warehouse?: { readonly ruleId?: unknown } } | undefined)?.warehouse?.ruleId;
    return typeof ruleId === 'string' && ruleId !== '' ? ruleId : undefined;
  };

  /** The document, whole, and its detail. */
  const load = async (principal: AuthPrincipal, access: GroupAccess, id: ObjectId, nonFiscal: NonFiscalMode): Promise<{ readonly document: Document; readonly detail: DocumentDetail }> => {
    const document = await repository.findOne(principal, access, { $and: [salesPerimeter(principal.scope), { _id: id }, HANDLED_TYPES] });
    if (document === null) {
      throw new AppError('NOT_FOUND');
    }
    const fiscal = isFiscalType(document['type']);
    const [names, language, lastError, state, originals, creditNotes, saleVisible, hiddenSaleIds] = await Promise.all([
      operators.operators(access, operatorIdsOf([document])),
      languageOf(principal),
      fiscal ? queue.lastError(principal, access, id) : Promise.resolve(null),
      fiscal ? queue.state(principal, access, id) : Promise.resolve(null),
      originalsOf(principal, access, [document]),
      document['type'] === 'invoice' ? repository.creditNotes(principal, access, { $and: [salesPerimeter(principal.scope), { type: 'credit-note', fromDocumentId: either(id) }] }) : Promise.resolve([]),
      saleVisibleOf(principal, access, document, nonFiscal),
      hiddenSalesOf(principal, access, document, nonFiscal),
    ]);
    const original = originalOf(document, originals);
    const [genericProductIds, warehouseRuleId] = await Promise.all([repository.genericProducts(principal, access, productIdsOf(document)), ruleOfInvoice(principal, access, document, saleVisible)]);
    // A document that is not queued has no progressive of sending and will not get one: its absence is not an anomaly of the document.
    const queuedStatus = document['sendStatus'] !== undefined && document['sendStatus'] !== null && document['sendStatus'] !== 'notQueued';
    const built = fiscal ? buildInvoice(document, original, romeDay(now()), { provisionalProgressive: !queuedStatus }) : null;
    return { document, detail: documentDetail(document, { operators: names, language, issues: built === null ? null : { buildable: built.ok, list: built.issues }, original, creditNotes, lastError, saleVisible, hiddenSaleIds, actions: documentActionsOf(document, state, new Date(now()), access.features.warehouse), genericProductIds, ...(warehouseRuleId === undefined ? {} : { warehouseRuleId }) }) };
  };

  return {
    list: async (principal, access, query) => {
      const params = orderedParams(query, DOCUMENTS_LIST, DOCUMENTS_DEFAULT_LIMIT);
      void indexes.ensure(principal, access);
      const errorIds = await errorIdsOf(principal, access, query);
      // One more than asked is read, to know whether another page follows.
      const { items: kept, page } = await readOrdered(params, DOCUMENTS_LIST, DOCUMENTS_INDEXED_SORT, documentsFilter(principal.scope, query, errorIds, null), ROW_PROJECTION, {
        find: (filter, sort, size) => repository.page(principal, access, filter, size, ROW_PROJECTION, sort),
        aggregate: (pipeline) => repository.aggregate(principal, access, pipeline),
      });
      const [names, withError] = await Promise.all([operators.operators(access, operatorIdsOf(kept)), isFiscalType(query.type) ? queue.withError(principal, access, kept.map((document) => document['_id'] as ObjectId)) : Promise.resolve(new Set<string>())]);
      return { items: kept.map((document) => documentRow(document, names, withError)), page };
    },

    get: async (principal, access, id, nonFiscal) => (await load(principal, access, id, nonFiscal)).detail,

    versioned: async (principal, access, id) => {
      const { document, detail } = await load(principal, access, id, 'exclude');
      return { document, detail, etag: etagOf(detail) };
    },

    xml: async (principal, access, id) => {
      const document = await repository.findOne(principal, access, { $and: [salesPerimeter(principal.scope), { _id: id, type: { $in: [...FISCAL_TYPES] } }] });
      if (document === null) {
        throw new AppError('NOT_FOUND');
      }
      const built = buildInvoice(document, originalOf(document, await originalsOf(principal, access, [document])), romeDay(now()));
      if (!built.ok) {
        throw new AppError('VALIDATION_ERROR', { message: 'The electronic invoice cannot be built: some data of the document are missing or not valid', details: built.problems.slice(0, MAX_PROBLEMS) });
      }
      return { xml: built.xml, fileName: built.fileName, errors: built.issues.filter((issue) => issue.severity === 'error').length, warnings: built.issues.filter((issue) => issue.severity === 'warning').length };
    },

    archive: async (principal, access, ids) => {
      const wanted = ids.map((id) => ObjectId.createFromHexString(id));
      const documents = await repository.findMany(principal, access, { $and: [salesPerimeter(principal.scope), { _id: { $in: wanted }, type: { $in: [...FISCAL_TYPES] } }] }, wanted.length);
      if (documents.length === 0) {
        throw new AppError('NOT_FOUND');
      }
      const originals = await originalsOf(principal, access, documents);
      const byId = new Map(documents.map((document) => [(document['_id'] as ObjectId).toHexString(), document]));
      const today = romeDay(now());
      const entries: ZipEntry[] = [];
      const names = new Set<string>([SUMMARY_NAME]);
      const lines: string[] = [];
      let bytes = 0;
      let skipped = 0;
      // The order of the request, not the one of the database.
      for (const id of ids) {
        const document = byId.get(id);
        if (document === undefined) {
          skipped += 1;
          lines.push(`${id}: non disponibile`);
          continue;
        }
        const built: BuiltInvoice = buildInvoice(document, originalOf(document, originals), today);
        if (!built.ok) {
          skipped += 1;
          lines.push(`${id}: XML non costruibile`, ...built.issues.map((issue) => `  - ${issue.field}: ${issue.message}`));
          continue;
        }
        bytes += Buffer.byteLength(built.xml, 'utf8');
        if (bytes > maxZipBytes) {
          throw new AppError('PAYLOAD_TOO_LARGE', { message: 'The XML files are too large to download together: choose fewer documents' });
        }
        // Two documents can give the same file name (the same seller and progressive): the id tells them apart.
        const fileName = names.has(built.fileName) ? built.fileName.replace(/\.xml$/, `_${id}.xml`) : built.fileName;
        names.add(fileName);
        entries.push({ name: fileName, data: Buffer.from(built.xml, 'utf8') });
        const problems = built.issues.filter((issue) => issue.severity === 'error');
        lines.push(`${id}: ${fileName}${problems.length === 0 ? '' : ` (con ${String(problems.length)} errori di formato)`}`, ...built.issues.map((issue) => `  - ${issue.severity === 'error' ? 'errore' : 'avviso'} ${issue.code} ${issue.field}: ${issue.message}`));
      }
      const moment = new Date(now());
      const summary = `Documenti richiesti: ${String(ids.length)}\r\nXML inclusi: ${String(entries.length)}\r\nNon inclusi: ${String(skipped)}\r\n\r\n${lines.join('\r\n')}\r\n`;
      return { zip: createZip([...entries, { name: SUMMARY_NAME, data: Buffer.from(summary, 'utf8') }], moment), fileName: `documents_${moment.toISOString().slice(0, 10)}.zip`, included: entries.length, skipped };
    },

    export: async (principal, access, query) => {
      void indexes.ensure(principal, access);
      const errorIds = await errorIdsOf(principal, access, query);
      const total = await repository.count(principal, access, documentsFilter(principal.scope, query, errorIds, null), maxExportDocuments);
      if (total > maxExportDocuments) {
        throw new AppError('PAYLOAD_TOO_LARGE', { message: `The export has more than ${String(maxExportDocuments)} documents: narrow the filters` });
      }
      const language = await languageOf(principal);
      return {
        total,
        batches: async function* () {
          // The count was made before: documents added since then must not make the file larger than the limit.
          let emitted = 0;
          let after: { date: Date; id: ObjectId } | null = null;
          for (;;) {
            const size = Math.min(batchDocuments, maxExportDocuments - emitted);
            const documents = await repository.page(principal, access, documentsFilter(principal.scope, query, errorIds, after), size + 1, CSV_PROJECTION);
            const kept = documents.slice(0, size);
            if (kept.length === 0) {
              return;
            }
            const { places, categories } = referencedIds(kept);
            const [placeNames, operatorNames, categoryDocuments] = await Promise.all([repository.placeNames(principal, access, places), operators.operators(access, operatorIdsOf(kept)), repository.categoryNames(principal, access, categories)]);
            const csvNames: CsvNames = { places: placeNames, operators: operatorNames, categories: new Map([...categoryDocuments].flatMap(([id, category]) => { const name = localizedOf(category['name'], language); return name === null ? [] : [[id, name] as [string, string]]; })) };
            yield exportRows(kept, csvNames, language);
            emitted += kept.length;
            const last = kept[kept.length - 1]!;
            if (documents.length <= size || emitted >= maxExportDocuments) {
              return;
            }
            after = { date: last['date'] as Date, id: last['_id'] as ObjectId };
          }
        },
      };
    },
  };
}
