import type { Document, ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { DocumentDate, NumberingService } from '../document-numbering/numbering.service.ts';
import { priceLists } from '../groups/catalogs/price-lists.ts';
import type { PriceList } from '../groups/catalogs/price-lists.ts';
import type { CatalogsService } from '../groups/catalogs/catalogs.service.ts';
import { taxes } from '../groups/catalogs/taxes.ts';
import type { Tax } from '../groups/catalogs/taxes.ts';
import { listOf, recordOf } from '../sales/sales.document.ts';
import { hubOf, invoiceWindowOf, isHubAllowed } from '../sales/sales.invoice.ts';
import { reduceInvoiceXml, withDeliveryNotes } from '../sales/sales.invoice.xml.ts';
import type { StockService } from '../stock/stock.service.ts';
import type { GroupDirectoryRepository } from '../users/group-directory.repository.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { round2 } from '../loyalty/loyalty.compute.ts';
import { calculateDocument } from './documents.calc.ts';
import type { CalcOutput, CalcProblem, CopiedLine, DocumentAdjustment } from './documents.calc.ts';
import { invoicePaymentsOf } from './documents.invoice.ts';
import type { InvoicePayments, InvoiceWarning } from './documents.invoice.ts';
import { counterpartCopy, legacyXml } from './documents.legacy.ts';
import { copiedLinesOfDeliveries, copiedLinesOfSales, deliveryNotesOf } from './documents.sources.ts';
import { SOURCE_FIELDS } from './documents.sources.service.ts';
import type { InvoiceSources } from './documents.sources.service.ts';
import { MAX_DOCUMENT_LINES } from './documents.limits.ts';
import type { DocumentsSourceRepository } from './documents.source.repository.ts';
import { CREDIT_NOTE_DOCUMENT_TYPE, INVOICE_DOCUMENT_TYPE } from './documents.write.schemas.ts';
import { CREDIT_NOTE_TYPE, creditLinesOf, creditNoteOf, creditXmlOf, withSplitPayment } from './documents.credit.ts';
import type { CreditChoice } from './documents.credit.ts';
import { idObjectOf } from './documents.send.rules.ts';
import type { BodyDocumentType, DocumentBody, InvoiceDocumentType } from './documents.write.schemas.ts';

/**
 * Everything a document written by hand is made of before it is numbered: the checks of what the client named (the company, the point of sale, the customer or the supplier, the sectional, the price list, the warehouse and its rule), the reads of the catalog and the
 * calculation. The preview (step DOC3a) shows it and the creation and the replacement (step DOC3b) save it, so the two can never disagree: there is one place that judges a body.
 *
 * @module
 */

/** The language the name of a free line is written in when the user has none. */
export const DEFAULT_LANGUAGE = 'it';

/** The types of document that name a warehouse, and the kind of rule each moves the stock with: `D` takes goods out (the delivery note), `L` puts them in (the supplier order, whose load comes in step DOC8, and the credit note, whose goods come back). */
export const WAREHOUSE_RULE_TYPES: Readonly<Partial<Record<BodyDocumentType, 'D' | 'L'>>> = Object.freeze({ delivery: 'D', order: 'L', invoice: 'D', 'credit-note': 'L' });

/** The sign a warehouse rule of each kind has on the stock. */
const RULE_SIGNS = Object.freeze({ D: '-', L: '+' } as const);

/** What the document needs of the warehouse of the group, decided when the module is on: where the goods are and with which rule they move. */
export interface WarehouseChoice {
  /** The warehouse the client chose, else the one of the cash desks of the point of sale (`null` when it has none: the movements are not written, the anomaly says so). */
  readonly storageId: ObjectId | null;
  /** The warehouse rule the client chose; `null` for the rule of the cash desks. */
  readonly ruleId: string | null;
}

/** What an invoice made by hand needs besides the lines and the totals, decided by the server (step DOC4a). */
export interface PreparedInvoice {
  /** The electronic document type (`TD01`…, `TD04` for a credit note). */
  readonly documentType: InvoiceDocumentType | typeof CREDIT_NOTE_TYPE;
  /** Split payment: `EsigibilitaIVA` `S`. */
  readonly splitPayment: boolean;
  /** The hub of electronic invoicing of the company; `null` when it has none. */
  readonly hub: string | null;
  /** Whether the invoice will go to the send queue: the company has a hub that may carry the invoices of the group. */
  readonly queued: boolean;
  /** What the sale of the invoice is paid with, by kind (`null` when the lines could not be calculated or the payments are wrong: see `warnings`). With split payment it is the total less the tax. */
  readonly payments: Extract<InvoicePayments, { readonly ok: true }>['payments'] | null;
  /** What the customer has to pay: the total, or the total less the tax with split payment (`null` when the lines could not be calculated). */
  readonly amountDue: number | null;
  /** What is wrong with the payments (see {@link InvoiceWarning}): the preview shows it so the user can fix it before saving, and the creation refuses the invoice (`422`, the same `field` and `issue`). */
  readonly warnings: readonly InvoiceWarning[];
}

/** A body that was judged, with what was read and calculated for it. */
export interface PreparedDocument {
  /** The copy of the company the document keeps. */
  readonly company: Document;
  /** The contact as read (with the price list and the flags); `null` for none. */
  readonly contact: Document | null;
  /** The copy of the contact the document keeps; `null` for none. */
  readonly counterpart: Document | null;
  /** `private` or `company`; `null` when the document has no customer and the body did not say. */
  readonly customerType: 'private' | 'company' | null;
  /** The price list the prices come from; `null` when the group has none. */
  readonly priceListId: string | null;
  readonly calculated: CalcOutput;
  /** The `XML` block of the document (`null` when the body has nothing for it). */
  readonly xml: Document | null;
  /** The day, the fiscal year and the time zone of the date of the document. */
  readonly moment: DocumentDate;
  /** `null` when the type does not move the warehouse or the group does not have the module: the fields of the body are then ignored. */
  readonly warehouse: WarehouseChoice | null;
  /** Whether the group has the warehouse module on. */
  readonly warehouseEnabled: boolean;
  /** What the invoice needs; `null` for any other type. */
  readonly invoice: PreparedInvoice | null;
  /** The records a total credit note copies verbatim from its invoice (step DOC5), written in place of the ones of the calculation; absent for any other document. */
  readonly mirror?: readonly Document[];
}

/** The lines of an invoice that gathers delivery notes or sales, as it keeps them when it is changed (step DOC4c): they are not the request's and not read from their sources again, so the calculation gives the totals the invoice already has. */
export interface KeptLines {
  readonly lines: readonly CopiedLine[];
  /** The discount or surcharge on the whole document the invoice has. */
  readonly adjustment: DocumentAdjustment | null;
  /** The delivery notes the invoice cites (`DatiDDT`), as it has them; `undefined` for the invoice of sales. */
  readonly deliveryNotes: readonly Document[] | undefined;
}

/** What a credit note of an invoice adds to a prepared document (step DOC5). */
export interface PreparedCredit extends PreparedDocument {
  /** The lines of the invoice it takes back, as `floodCloud.credit.lines` keeps them. */
  readonly chosen: readonly CreditChoice[];
  /** The note the credit note has when the user wrote none (`Riferimento fattura N del dd-mm-yyyy`). */
  readonly note: string;
}

/** The checks, the reads and the calculation of a document. */
export interface DocumentPreparer {
  /**
   * Judges a body and calculates it. Writes nothing.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param body The validated body.
   * @param sources What an invoice is made from (step DOC4b), as `DocumentsSources.resolve` read it: for delivery notes and sales the lines are the ones the server copies from them (never the ones of the body); `null` for any other document.
   * @param frozen The lines of an invoice that gathers documents and is being changed (step DOC4c), in place of the ones its sources would give; `undefined` otherwise.
   * @returns What the document is made of.
   * @throws {AppError} `VALIDATION_ERROR` (`422`): `companyId`, `placeId` or `contactId` `incorrect` (the same answer whether it does not exist, is of another group, is in the trash or is outside the perimeter of the caller; a customer that is not a customer of the group,
   * a supplier that is not a supplier for the supplier order, a company in the trash); `priceListId`, `prefixSuffix`, `storageId` or `warehouseRuleId` `incorrect`; the problems of the lines and of the payments. `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  prepare(principal: AuthPrincipal, access: GroupAccess, body: DocumentBody, sources?: InvoiceSources | null, frozen?: KeptLines): Promise<PreparedDocument>;
  /**
   * Judges and calculates a credit note of an invoice (step DOC5), for a user or for the server of a point of sale: the customer, the lines (in whole or in part), the discount on the whole and the split payment are the invoice's, copied by the server with the price, the
   * discount and the tax rate they were saved with; the company is read again (its hub decides whether the credit note is sent); the warehouse is the one of the invoice. Writes nothing.
   *
   * @param caller The authenticated caller: a user or the store of the point of sale of the invoice.
   * @param access The verified group access.
   * @param body The validated body (a credit note with `fromDocumentId`), or the one the store route builds from its own body.
   * @param invoice The invoice as read inside the perimeter of the caller (`type` `invoice`).
   * @param language The language of the caller, `null` when it has none (a store).
   * @returns What the credit note is made of, with the lines it takes back.
   * @throws {AppError} `VALIDATION_ERROR` (`422`): `placeId` or `companyId` `incorrect` (not the ones of the invoice, or not reachable), `fromDocumentId` `records` or `adjustment` (the invoice cannot be copied: its discount on the whole has no percentage and no type or taxable amount to prorate), `creditLines.N.index` `incorrect` and `creditLines.N.qt` `exceedsInvoiced`,
   * `date` `outOfRange`; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  prepareCredit(caller: ScopeHolder, access: GroupAccess, body: DocumentBody, invoice: Document, language: string | null, credits?: readonly Document[]): Promise<PreparedCredit>;
}

/** Collaborators of {@link createDocumentPreparer}. */
export interface DocumentPreparerDeps {
  readonly source: DocumentsSourceRepository;
  /** The companies and the points of sale inside the perimeter of the caller. */
  readonly directory: Pick<GroupDirectoryRepository, 'findCompanies' | 'findPlaces'>;
  /** The tax rates and the price lists of the group. */
  readonly catalogs: Pick<CatalogsService, 'list'>;
  /** The date of the document in the time zone of its point of sale. */
  readonly numbering: Pick<NumberingService, 'dateOf'>;
  /** Whether the group has the warehouse module, and its rules. */
  readonly stock: Pick<StockService, 'setup'>;
  /** The language of the user. */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** Clock in epoch milliseconds: the window of the dates of an invoice is judged on it. */
  readonly now?: () => number;
}

const invalid = (field: string, issue = 'incorrect'): AppError => new AppError('VALIDATION_ERROR', { details: [{ field, issue }] });

/** The names of the sectionals of a company (`invoicesPSValues`). */
const sectionalsOf = (company: Document): string[] => listOf(company['invoicesPSValues']).flatMap((value) => (typeof value['name'] === 'string' ? [value['name']] : []));

/**
 * Builds the preparer of the documents written by hand.
 *
 * @param deps The reads, the numbering and the warehouse setup.
 */
export function createDocumentPreparer(deps: DocumentPreparerDeps): DocumentPreparer {
  const { source, directory, catalogs, numbering, stock, users } = deps;
  const now = deps.now ?? Date.now;

  /** The warehouse of a document of a type that moves it, in a group that has the module: the storage must be one of the point of sale and the rule a rule of the group of the right kind. */
  const warehouseOf = async (principal: AuthPrincipal, access: GroupAccess, body: DocumentBody, rules: readonly Readonly<Record<string, unknown>>[]): Promise<WarehouseChoice> => {
    const kind = WAREHOUSE_RULE_TYPES[body.type] as 'D' | 'L';
    const storages = await source.findStorages(principal, access, body.placeId);
    // The same answer for a storage that does not exist and one of another point of sale.
    if (body.storageId !== undefined && !storages.all.some((id) => id.equals(body.storageId as ObjectId))) {
      throw invalid('storageId');
    }
    if (body.warehouseRuleId !== undefined && !rules.some((rule) => rule['id'] === body.warehouseRuleId && rule['type'] === kind && rule['quantity'] === RULE_SIGNS[kind])) {
      throw invalid('warehouseRuleId');
    }
    return { storageId: body.storageId ?? storages.cash, ruleId: body.warehouseRuleId ?? null };
  };

  /**
   * What an invoice needs and what its road refuses: the document type (`TD24` only for the invoice that gathers delivery notes or sales, step DOC4b, where it is the only one), the date inside the window of the invoices, the split payment (never for a private customer, only for a customer that has it), the blocks of the
   * `XML` checked by domain as the invoice of a sale does, and the hub the invoice would go through.
   */
  const invoiceOf = async (
    access: GroupAccess,
    body: DocumentBody,
    company: Document,
    counterpart: Document,
    customerType: 'private' | 'company' | null,
    xml: Document | null,
    moment: DocumentDate,
    totals: { readonly total: number; readonly tax: number } | null,
    deferred: boolean,
  ): Promise<{ readonly invoice: PreparedInvoice; readonly xml: Document | null; readonly problems: CalcProblem[] }> => {
    const problems: CalcProblem[] = [];
    // The invoice that gathers delivery notes or sales is a deferred one (`TD24`, as the legacy opened it) and only that; every other invoice is not.
    const documentType = deferred ? 'TD24' : (body.documentType ?? 'TD01');
    if (deferred ? body.documentType !== undefined && body.documentType !== 'TD24' : documentType === 'TD24') {
      problems.push({ field: 'documentType', issue: 'incorrect' });
    }
    const window = invoiceWindowOf(new Date(now()), moment.timeZone);
    if (body.date.getTime() < window.from.getTime() || body.date.getTime() > window.to.getTime()) {
      problems.push({ field: 'date', issue: 'outOfRange' });
    }
    // Split payment: automatic for a customer that has it, never for a private customer; asking for it where it does not apply is refused.
    const available = customerType !== 'private' && recordOf(counterpart['fattura_elettronica'])['split_payment'] === true;
    if (body.splitPayment === true && !available) {
      problems.push({ field: 'splitPayment', issue: 'notAllowed' });
    }
    const splitPayment = available && body.splitPayment !== false;
    const general = recordOf(xml?.['FatturaElettronicaBody']);
    // What the sale is paid with: an invoice needs payment details that add up exactly to what the customer has to pay (the total, less the tax with split payment), as in the legacy. A mismatch is not a problem of the body here: the preview shows it as a
    // warning and the creation refuses it (see `PreparedInvoice.warnings`).
    const paid = totals === null ? null : invoicePaymentsOf(body.payments?.details ?? [], totals.total, splitPayment ? totals.tax : 0);
    const payment = recordOf(general['DatiPagamento']);
    const rows = Array.isArray(payment['DettaglioPagamento']) ? (payment['DettaglioPagamento'] as Document[]) : [];
    const withAmounts = paid !== null && paid.ok && rows.length === paid.amounts.length ? { DatiPagamento: { ...payment, DettaglioPagamento: rows.map((row, index) => ({ ...row, ImportoPagamento: (paid.amounts as readonly number[])[index] })) } } : {};
    const asked: Document = { FatturaElettronicaBody: { ...general, ...withAmounts, ...(splitPayment ? { DatiBeniServizi: { DatiRiepilogo: { EsigibilitaIVA: 'S' } } } : {}) } };
    const reduced = reduceInvoiceXml(asked, { company, counterpart });
    // The bank of a payment and the split payment were checked above, so what is left is a value out of the domain of the electronic invoice (a text with a character the file cannot carry).
    problems.push(...reduced.issues.map((found) => ({ field: `xml.${found.path}`, issue: 'incorrect' })));
    const hub = hubOf(company);
    const queued = hub !== null && isHubAllowed(hub, await source.findDealerId(access));
    const warnings: readonly InvoiceWarning[] = paid !== null && !paid.ok ? paid.problems : [];
    const amountDue = totals === null ? null : round2(totals.total - (splitPayment ? totals.tax : 0));
    return { invoice: { documentType, splitPayment, hub, queued, payments: paid !== null && paid.ok ? paid.payments : null, amountDue, warnings }, xml: reduced.xml, problems };
  };

  /**
   * Judges where a document is written: the point of sale and the company. The perimeter is the one of the point of sale, which every role has: a place administrator reaches no company of his own, only his points of sale. The same answer whether the point of sale does not
   * exist, is of another group, is in the trash or is outside the perimeter of the caller (`placeId`), and whether the company does not exist, is of another group, is in the trash or is not the one of the point of sale (`companyId`). A company in the trash is refused whoever
   * asks, a place administrator included (his perimeter has no company to check).
   */
  const homeOf = async (caller: ScopeHolder, access: GroupAccess, body: DocumentBody): Promise<Document> => {
    const [place] = await directory.findPlaces(caller, access, [body.placeId]);
    if (place === undefined) {
      throw invalid('placeId');
    }
    // The company of a place administrator or of a store is the one of its point of sale: it has no company in its perimeter to check.
    const scope = caller.scope;
    if (place.companyId === null || !place.companyId.equals(body.companyId) || (scope.kind !== 'places' && scope.kind !== 'store' && !(await directory.findCompanies({ scope }, access, [body.companyId])).some((id) => id.equals(body.companyId)))) {
      throw invalid('companyId');
    }
    const company = await source.findCompany(caller, access, body.companyId);
    if (company === null) {
      throw invalid('companyId');
    }
    return company;
  };

  /**
   * What a credit note needs and what its road refuses (step DOC5): the date inside the window of the invoices, a total above zero (`total` `incorrect`), and the hub the credit note would go through (an invoice and a credit note go to the send queue the same way). It never needs payments.
   */
  const creditOf = async (access: GroupAccess, date: Date, moment: DocumentDate, company: Document, splitPayment: boolean, total: number | null): Promise<{ readonly invoice: PreparedInvoice; readonly problems: CalcProblem[] }> => {
    const window = invoiceWindowOf(new Date(now()), moment.timeZone);
    const problems: CalcProblem[] = date.getTime() < window.from.getTime() || date.getTime() > window.to.getTime() ? [{ field: 'date', issue: 'outOfRange' }] : [];
    // A credit note has a positive total: a note that takes back only negative lines (or nothing) is not one (negative lines are fine inside a note whose total is positive).
    if (total !== null && !(total > 0)) {
      problems.push({ field: 'total', issue: 'incorrect' });
    }
    const hub = hubOf(company);
    const queued = hub !== null && isHubAllowed(hub, await source.findDealerId(access));
    return { invoice: { documentType: CREDIT_NOTE_TYPE, splitPayment, hub, queued, payments: null, amountDue: total, warnings: [] }, problems };
  };

  return {
    prepare: async (principal, access, body, sources = null, frozen) => {
      // The invoice is also a sale: writing one needs the permission of the sales besides the one of the documents (both come from `documents.w`, but a role may be capped differently).
      if (body.type === INVOICE_DOCUMENT_TYPE && !hasPermission(principal, 'sales:write')) {
        throw new AppError('FORBIDDEN');
      }
      const company = await homeOf(principal, access, body);
      const contact = body.contactId === undefined ? null : await source.findContact(principal, access, body.contactId);
      // A supplier order names a supplier, every other document a customer: the flags the contacts have (`supplier`, `customer`).
      if (body.contactId !== undefined && (contact === null || contact[body.type === 'order' ? 'supplier' : 'customer'] !== true)) {
        throw invalid('contactId');
      }
      const sectional = body.prefixSuffix;
      if (sectional !== undefined && !sectionalsOf(company).includes(sectional)) {
        throw invalid('prefixSuffix');
      }

      const [taxList, lists, user, moment, setup] = await Promise.all([
        catalogs.list(taxes, access) as Promise<Tax[]>,
        catalogs.list(priceLists, access) as Promise<PriceList[]>,
        users.findById(principal.userId),
        numbering.dateOf(principal, access, { companyId: body.companyId, placeId: body.placeId, date: body.date }),
        stock.setup(principal, access),
      ]);
      const language = user?.user.language ?? DEFAULT_LANGUAGE;
      // The lines an invoice copies from the delivery notes or the sales it gathers (step DOC4b): the server makes them, with the prices they were saved with.
      const gathered =
        frozen !== undefined
          ? { lines: frozen.lines, adjustment: frozen.adjustment, problems: [] }
          : sources?.kind === 'deliveries'
            ? copiedLinesOfDeliveries(sources.documents, language)
            : sources?.kind === 'sales'
              ? copiedLinesOfSales(sources.documents, moment.timeZone, language)
              : null;
      const copiedProblems: CalcProblem[] = gathered === null || sources === null ? [] : gathered.problems.map((problem) => ({ field: `${SOURCE_FIELDS[sources.kind]}.${String(problem.index)}`, issue: problem.issue }));
      if (gathered !== null && sources !== null && gathered.lines.length > MAX_DOCUMENT_LINES) {
        copiedProblems.push({ field: SOURCE_FIELDS[sources.kind], issue: 'tooManyLines' });
      }
      const lines = body.lines ?? [];
      const productList = await source.findProducts(principal, access, [
        ...new Map([...lines.map((line) => line.productId), ...(gathered?.lines ?? []).map((line: CopiedLine) => line.productId)].flatMap((id) => (id === undefined || id === null ? [] : [[id.toHexString(), id] as const]))).values(),
      ]);
      // The price list: the one asked for, else the one of the customer (when it still exists and is enabled), else the default one of the group. A group with none has only explicit prices.
      const usable = lists.filter((list) => list.enabled);
      const asked = body.priceListId === undefined ? null : (usable.find((list) => list.id === body.priceListId) ?? null);
      if (body.priceListId !== undefined && asked === null) {
        throw invalid('priceListId');
      }
      const ofContact = contact !== null && typeof contact['listId'] === 'string' ? (usable.find((list) => list.id === contact['listId']) ?? null) : null;
      const priceListId = (asked ?? ofContact ?? usable.find((list) => list.isDefault) ?? null)?.id ?? null;

      // The module decides: with it off the storage and the rule of the body are not even looked at.
      const warehouse = setup.enabled && WAREHOUSE_RULE_TYPES[body.type] !== undefined ? await warehouseOf(principal, access, body, setup.rules) : null;

      const discountLines = recordOf(recordOf(company['settings'])['global'])['discountLines'] === true;
      const calculated = calculateDocument({
        type: body.type,
        lines,
        ...(gathered === null ? {} : { copied: gathered.lines }),
        products: new Map(productList.map((product) => [product.id.toHexString(), product])),
        taxes: new Map(taxList.map((tax) => [tax.id, tax])),
        priceListId,
        day: moment.day,
        timeZone: moment.timeZone,
        language,
        adjustment:
          gathered !== null
            ? gathered.adjustment
            : body.discountPercentage !== undefined && body.discountPercentage > 0
              ? { type: 'discount', percentage: body.discountPercentage }
              : body.surchargePercentage !== undefined && body.surchargePercentage > 0
                ? { type: 'surcharge', percentage: body.surchargePercentage }
                : null,
        discountLines,
        useLoadMeasureUnit: body.useLoadMeasureUnit === true,
        stockTracking: setup.stockTracking === true,
        stockMoves: warehouse !== null && (body.type === 'delivery' || body.type === INVOICE_DOCUMENT_TYPE || (body.type === CREDIT_NOTE_DOCUMENT_TYPE && body.loadStock !== false)),
      });
      const problems: CalcProblem[] = [...copiedProblems, ...(calculated.ok ? [] : calculated.problems)];
      const xml = legacyXml(body, company);
      if (!xml.ok) {
        problems.push(...xml.problems);
      }
      const isCompany = contact !== null && typeof contact['companyName'] === 'string' && contact['companyName'].trim() !== '';
      const customerType = body.customerType ?? (contact === null ? null : isCompany ? 'company' : 'private');
      const counterpart = contact === null ? null : counterpartCopy(contact);
      // The invoice (step DOC4a) is also a sale: what the road of the invoice of a sale refuses is refused here, so the preview and the creation say the same.
      let invoice: PreparedInvoice | null = null;
      let kept = xml.ok ? xml.xml : null;
      if (body.type === CREDIT_NOTE_DOCUMENT_TYPE) {
        // A free credit note (the one of an invoice is prepared by `prepareCredit`): its customer and its lines are the request's; it needs no payments.
        if (counterpart === null) {
          throw invalid('contactId', 'required');
        }
        const available = customerType !== 'private' && recordOf(counterpart['fattura_elettronica'])['split_payment'] === true;
        if (body.splitPayment === true && !available) {
          problems.push({ field: 'splitPayment', issue: 'notAllowed' });
        }
        const splitPayment = available && body.splitPayment !== false;
        const judged = await creditOf(access, body.date, moment, company, splitPayment, calculated.ok ? calculated.value.totals.total : null);
        invoice = judged.invoice;
        kept = splitPayment ? withSplitPayment(kept) : kept;
        problems.push(...judged.problems);
      }
      if (body.type === INVOICE_DOCUMENT_TYPE) {
        if (counterpart === null) {
          throw invalid('contactId', 'required');
        }
        const judged = await invoiceOf(access, body, company, counterpart, customerType, kept, moment, calculated.ok ? { total: calculated.value.totals.total, tax: calculated.value.totals.totalTax } : null, gathered !== null);
        invoice = judged.invoice;
        // The delivery notes a deferred invoice gathers are cited by the electronic invoice (`DatiDDT`): the server writes them from the notes it read.
        kept = withDeliveryNotes(judged.xml, sources?.kind === 'deliveries' ? deliveryNotesOf(sources.documents, moment.timeZone) : frozen?.deliveryNotes);
        problems.push(...judged.problems);
      }
      if (!calculated.ok || !xml.ok || problems.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: problems.map(({ field, issue }) => ({ field, issue })) });
      }
      return {
        company,
        contact,
        counterpart,
        customerType,
        priceListId,
        calculated: calculated.value,
        xml: kept,
        moment,
        warehouse,
        warehouseEnabled: setup.enabled,
        invoice,
      };
    },

    prepareCredit: async (caller, access, body, invoice, language, credits = []) => {
      const placeId = idObjectOf(invoice['placeId']);
      const companyId = idObjectOf(invoice['companyId']);
      if (placeId === null || !placeId.equals(body.placeId)) {
        throw invalid('placeId');
      }
      if (companyId === null || !companyId.equals(body.companyId)) {
        throw invalid('companyId');
      }
      const company = await homeOf(caller, access, body);
      // The sectional is one of the company, as for every other document: an unknown one would number the credit note in a series of its own (the change of a credit note claims the number in the sectional of the body as it is).
      if (body.prefixSuffix !== undefined && !sectionalsOf(company).includes(body.prefixSuffix)) {
        throw invalid('prefixSuffix');
      }
      // The customer is the one of the invoice, as it was invoiced.
      const counterpart = recordOf(invoice['counterpart']);
      if (Object.keys(counterpart).length === 0) {
        throw invalid('fromDocumentId', 'records');
      }
      const [moment, setup] = await Promise.all([numbering.dateOf(caller, access, { companyId, placeId, date: body.date }), stock.setup(caller, access)]);
      const names = language ?? DEFAULT_LANGUAGE;
      const credit = creditLinesOf(invoice, body.creditLines, names, credits);
      if (credit.problems.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: credit.problems.map(({ field, issue }) => ({ field, issue })) });
      }
      const productList = await source.findProducts(caller, access, [...new Map(credit.lines.flatMap((line) => (line.productId === null ? [] : [[line.productId.toHexString(), line.productId] as const]))).values()]);
      const calculated = calculateDocument({
        type: body.type,
        lines: [],
        copied: credit.lines,
        products: new Map(productList.map((product) => [product.id.toHexString(), product])),
        taxes: new Map(),
        priceListId: null,
        day: moment.day,
        timeZone: moment.timeZone,
        language: names,
        adjustment: credit.adjustment,
        discountLines: recordOf(recordOf(company['settings'])['global'])['discountLines'] === true,
        useLoadMeasureUnit: false,
      });
      // A total credit note equals its invoice to the cent: the totals (and the records, below) are the stored ones, not the engine's.
      const value = calculated.ok && credit.mirror !== null ? { ...calculated.value, totals: credit.mirror.totals } : calculated.ok ? calculated.value : null;
      const { xml, splitPayment } = creditXmlOf(invoice, value === null ? null : value.totals.adjustmentType);
      const judged = await creditOf(access, body.date, moment, company, splitPayment, value === null ? null : value.totals.total);
      const problems: CalcProblem[] = [...(calculated.ok ? [] : calculated.problems), ...judged.problems];
      if (value === null || problems.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: problems.map(({ field, issue }) => ({ field, issue })) });
      }
      const kind = invoice['customerType'];
      return {
        company,
        contact: null,
        counterpart: invoice['counterpart'] as Document,
        customerType: kind === 2 ? 'company' : kind === 1 ? 'private' : null,
        priceListId: null,
        calculated: value,
        ...(credit.mirror === null ? {} : { mirror: credit.mirror.records }),
        xml,
        moment,
        // The goods go back where the invoice took them from (the rule is the one of the cash desks of the point of sale).
        warehouse: setup.enabled ? { storageId: idObjectOf(invoice['storageId']), ruleId: null } : null,
        warehouseEnabled: setup.enabled,
        invoice: judged.invoice,
        chosen: credit.chosen,
        note: creditNoteOf(invoice, moment.timeZone),
      };
    },
  };
}
