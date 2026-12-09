import { ApiErrorDetail } from '../../../core/api/api.types';
import { issueMessageKey } from '../../../core/api/field-issues';
import { I18nService } from '../../../core/i18n/i18n.service';

/**
 * The reasons of the document writes that have a text of their own (`DOCUMENTS.EDITOR.ISSUE.<NAME>`):
 * the payments of an invoice, the number, the sources of an invoice and what a credit note may take back.
 * Any other reason uses the common texts of the forms.
 */
export const EDITOR_ISSUES = [
  'priceMissing',
  'numberTaken',
  'amountRequired',
  'exceedsTotal',
  'underTotal',
  'companyMismatch',
  'customerMismatch',
  'canceled',
  'refunded',
  'paid',
  'records',
  'adjustment',
  'adjustmentMismatch',
  'tooManyLines',
  'outOfRange',
  'exceedsInvoiced',
  'invoiced',
] as const;

const KNOWN: ReadonlySet<string> = new Set(EDITOR_ISSUES);

/**
 * The message of a reason the server gave for a field.
 *
 * @param i18n Translation service.
 * @param issue The `issue` of an error detail.
 */
export function issueText(i18n: I18nService, issue: string): string {
  return i18n.t(KNOWN.has(issue) ? `DOCUMENTS.EDITOR.ISSUE.${issue.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}` : issueMessageKey(issue));
}

/**
 * A problem the server found, as a sentence: a line is named by its position, the other fields by
 * their name in the request (the form has no control for some of them: the payments as a whole, the
 * anomalies of the electronic invoice).
 *
 * @param i18n Translation service.
 * @param detail The detail of the error.
 */
export function problemText(i18n: I18nService, detail: ApiErrorDetail): string {
  const line = /^lines\.(\d+)(?:\.|$)/.exec(detail.field);
  const text = issueText(i18n, detail.issue);
  if (line !== null) {
    return i18n.t('DOCUMENTS.EDITOR.PROBLEM.LINE', { position: Number(line[1]) + 1, text });
  }
  return detail.field.startsWith('xml.') ? i18n.t('DOCUMENTS.EDITOR.PROBLEM.XML', { text: `${detail.field.split('.').slice(-1)[0]} (${detail.issue})` }) : i18n.t('DOCUMENTS.EDITOR.PROBLEM.FIELD', { field: detail.field, text });
}
