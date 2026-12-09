import { DocumentDetail, documentsRoute, kindOfSlug, kindOfType } from '../documents.types';
import { EDITOR_RULES } from './editor-rules';

/** A way to start another document from the one on screen: the text, the page and the query parameters of it. */
export interface Conversion {
  /** Dictionary key of the text of the button. */
  readonly labelKey: string;
  readonly route: string[];
  readonly query: Readonly<Record<string, string>>;
}

/** Where the editor opens a new document of a type. */
export function newRoute(groupId: string, slug: string): string[] {
  const kind = kindOfSlug(slug);
  return [...documentsRoute(groupId, kind as NonNullable<typeof kind>), 'new'];
}

/**
 * Where the editor opens a document that exists, when the document may be changed: not a passive
 * invoice, not an invoice that was gathered into or from a state that forbids it (the server says
 * so in `actions.edit`), not a delivery note, estimate or pro forma already invoiced, and not the
 * credit note of an invoice that kept no record of what it took back (one of the legacy: it could not be restored).
 *
 * @param groupId The group.
 * @param detail The document.
 * @param canWrite Whether the user may write documents.
 * @returns The route, `null` when there is nothing to change.
 */
export function editRoute(groupId: string, detail: DocumentDetail, canWrite: boolean): string[] | null {
  const kind = kindOfType(detail.type);
  if (!canWrite || kind === null || EDITOR_RULES[kind.type] === undefined) {
    return null;
  }
  const allowed = kind.fiscal ? detail.actions?.edit === true && !(kind.type === 'credit-note' && detail.links.fromDocument !== null && detail.credit === null) : detail.flags.invoiced !== true && !(kind.type === 'order' && detail.flags.movementCreated === true);
  return allowed ? [...documentsRoute(groupId, kind, detail.id), 'edit'] : null;
}

/**
 * The documents that can be made from this one: an invoice from an estimate or a pro forma that is
 * not invoiced yet, a deferred invoice (`TD24`) from a delivery note that is not invoiced yet, and a
 * credit note from an invoice (the server warns when the invoice has credit notes already).
 *
 * @param groupId The group.
 * @param detail The document.
 * @param canWrite Whether the user may write documents.
 */
export function conversionsOf(groupId: string, detail: DocumentDetail, canWrite: boolean): Conversion[] {
  const invoices = kindOfType('invoice');
  const creditNotes = kindOfType('credit-note');
  if (!canWrite || invoices === null || creditNotes === null) {
    return [];
  }
  const notInvoiced = detail.flags.invoiced === false;
  if ((detail.type === 'estimate' || detail.type === 'proforma') && notInvoiced) {
    return [{ labelKey: 'DOCUMENTS.EDITOR.CONVERT.TO_INVOICE', route: [...documentsRoute(groupId, invoices), 'new'], query: { fromDocumentId: detail.id } }];
  }
  if (detail.type === 'delivery' && notInvoiced) {
    return [{ labelKey: 'DOCUMENTS.EDITOR.CONVERT.DELIVERY_TO_INVOICE', route: [...documentsRoute(groupId, invoices), 'new'], query: { deliveryIds: detail.id } }];
  }
  if (detail.type === 'invoice') {
    return [{ labelKey: 'DOCUMENTS.EDITOR.CONVERT.CREDIT_NOTE', route: [...documentsRoute(groupId, creditNotes), 'new'], query: { fromDocumentId: detail.id } }];
  }
  return [];
}
