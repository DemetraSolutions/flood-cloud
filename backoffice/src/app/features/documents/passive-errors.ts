import { ApiError } from '../../core/api/api-error';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { failureMessage } from '../../shared/forms/form-errors';
import { issueText } from './editor/editor-errors';

/** What went wrong in a step of the upload of a passive invoice, as the dialog shows it. */
export interface PassiveFailure {
  /** The message for the user (already translated). */
  readonly message: string;
  /** The issue of the place, the storage and the rule, when the server refused them. */
  readonly fields: Readonly<Record<string, string>>;
  /** The message of each line the server refused the match of, by index of the line. */
  readonly lines: Readonly<Record<number, string>>;
  /** The message of each line of the stock load the server refused (lot or serial numbers), by position in the `lines` that were sent. */
  readonly stock: Readonly<Record<number, string>>;
  /** The request may have been applied (no answer or a server error): a retry is the same request. */
  readonly uncertain: boolean;
}

/** The fields of the data of the registration are named `data.<field>`; the edit names them without the prefix. */
const MATCH_FIELD = /^(?:data\.)?matches\.(\d+)\.(?:productId|line)$/;
const STOCK_FIELD = /^(?:data\.)?lines\.(\d+)\.(?:lots|lotId|newLot|serials|index)$/;
const DATA_FIELDS: Readonly<Record<string, 'placeId' | 'storageId' | 'warehouseRuleId'>> = {
  placeId: 'placeId',
  storageId: 'storageId',
  warehouseRuleId: 'warehouseRuleId',
};

/** The refusals of the file itself the interface explains (`field/issue` of the first detail). */
export const FILE_ISSUES: ReadonlySet<string> = new Set(['file/required', 'file/multipleInvoices', 'file/duplicate', 'customer/notGroupCompany']);

/**
 * Turns the failure of the preview or of the registration into what the dialog shows:
 * - no answer or a server error: the outcome is not known, the same request can be repeated;
 * - `403`: the supplier has to be created and the user cannot create contacts;
 * - `409`: the invoice is already registered;
 * - `413` and `415`: the file is too large or not an invoice file;
 * - `422`: the issue of the place, the storage, the rule and each match; the refusals of the file
 *   with their own text, any other with the field and the code the server gave;
 * - anything else: the central message.
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function passiveFailure(i18n: I18nService, error: unknown): PassiveFailure {
  const plain = (message: string, uncertain = false): PassiveFailure => ({ message, fields: {}, lines: {}, stock: {}, uncertain });
  if (!(error instanceof ApiError)) {
    return plain(failureMessage(i18n, error));
  }
  if (error.status === 0 || error.status >= 500) {
    return plain(i18n.t('DOCUMENTS.PASSIVE.UNCERTAIN'), true);
  }
  if (error.code === 'CONFLICT' && error.details.length > 0 && error.details.every((detail) => STOCK_FIELD.test(detail.field))) {
    return { message: i18n.t('DOCUMENTS.LOTS.STOCK_REFUSED'), fields: {}, lines: {}, stock: stockMessages(i18n, error), uncertain: false };
  }
  switch (error.code) {
    case 'FORBIDDEN':
      return plain(i18n.t('DOCUMENTS.PASSIVE.FORBIDDEN'));
    case 'CONFLICT':
      return plain(i18n.t('DOCUMENTS.PASSIVE.DUPLICATE'));
    case 'PAYLOAD_TOO_LARGE':
      return plain(i18n.t('DOCUMENTS.PASSIVE.FILE_TOO_LARGE'));
    case 'UNSUPPORTED_MEDIA_TYPE':
      return plain(i18n.t('DOCUMENTS.PASSIVE.FILE_FORMAT'));
    case 'VALIDATION_ERROR':
      return validation(i18n, error);
    default:
      return plain(failureMessage(i18n, error));
  }
}

function stockMessages(i18n: I18nService, error: ApiError): Record<number, string> {
  const stock: Record<number, string> = {};
  for (const detail of error.details) {
    const line = STOCK_FIELD.exec(detail.field);
    if (line !== null) {
      stock[Number(line[1])] ??= issueText(i18n, detail.issue);
    }
  }
  return stock;
}

function validation(i18n: I18nService, error: ApiError): PassiveFailure {
  const stock = stockMessages(i18n, error);
  const fields: Record<string, string> = {};
  const lines: Record<number, string> = {};
  let unmapped: { readonly field: string; readonly issue: string } | null = null;
  for (const detail of error.details) {
    const line = MATCH_FIELD.exec(detail.field);
    const name = detail.field.replace(/^data\./, '');
    if (STOCK_FIELD.test(detail.field)) {
      continue;
    }
    if (line !== null) {
      lines[Number(line[1])] ??= i18n.t(issueMessageKey(detail.issue));
    } else if (Object.hasOwn(DATA_FIELDS, name)) {
      fields[DATA_FIELDS[name]] ??= i18n.t(issueMessageKey(detail.issue));
    } else {
      unmapped ??= detail;
    }
  }
  if (unmapped === null) {
    const mapped = Object.keys(fields).length + Object.keys(lines).length + Object.keys(stock).length > 0;
    return { message: i18n.t(mapped ? 'DOCUMENTS.PASSIVE.FIX_FIELDS' : 'DOCUMENTS.PASSIVE.REFUSED', { detail: '' }), fields, lines, stock, uncertain: false };
  }
  const known = FILE_ISSUES.has(`${unmapped.field}/${unmapped.issue}`);
  const message = known
    ? i18n.t(`DOCUMENTS.PASSIVE.REFUSAL.${unmapped.field.toUpperCase()}_${unmapped.issue.toUpperCase()}`)
    : i18n.t('DOCUMENTS.PASSIVE.REFUSED', { detail: `${unmapped.field}: ${unmapped.issue}` });
  return { message, fields, lines, stock, uncertain: false };
}
