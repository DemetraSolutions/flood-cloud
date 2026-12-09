import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { failureMessage } from '../../shared/forms/form-errors';
import { BadgeTone } from '../../shared/ui/status-badge/status-badge';
import { DocumentFlags, DocumentKind } from './documents.types';

/** An indicator of a row: a word (always written) with the tone that helps the eye. */
export interface Indicator {
  readonly key: string;
  readonly tone: BadgeTone;
  readonly params?: Readonly<Record<string, string | number>>;
}

/**
 * The indicators of a document, from the flags the server gives (the ones that do not apply to
 * the type are `null` and give nothing).
 *
 * @param flags The flags of the row or of the detail.
 */
export function indicatorsOf(flags: DocumentFlags): Indicator[] {
  const list: Indicator[] = [];
  if (flags.hasCreditNote === true) {
    list.push({ key: 'DOCUMENTS.INDICATOR.CREDIT_NOTE', tone: 'warning' });
  }
  if (flags.invoiced !== null) {
    list.push(flags.invoiced ? { key: 'DOCUMENTS.INDICATOR.INVOICED', tone: 'success' } : { key: 'DOCUMENTS.INDICATOR.NOT_INVOICED', tone: 'neutral' });
  }
  if (flags.orderStatus !== null) {
    list.push({ key: 'DOCUMENTS.INDICATOR.ORDER_STATUS', tone: 'info', params: { status: flags.orderStatus } });
  }
  if (flags.downloaded === true) {
    list.push({ key: 'DOCUMENTS.INDICATOR.DOWNLOADED', tone: 'info' });
  }
  if (flags.movementCreated === true) {
    list.push({ key: 'DOCUMENTS.INDICATOR.MOVEMENT_CREATED', tone: 'success' });
  }
  if (flags.queueError === true) {
    list.push({ key: 'DOCUMENTS.INDICATOR.QUEUE_ERROR', tone: 'danger' });
  }
  return list;
}

/** The title of a type of document. */
export function kindTitleKey(kind: DocumentKind): string {
  return `DOCUMENTS.KIND.${kind.key}.TITLE`;
}

/** The conflicts of a write the interface explains (`field/issue` of the first detail of a `409`). */
export const CONFLICT_KEYS: ReadonlySet<string> = new Set([
  'queue/inFlight',
  'type/notAllowed',
  'type/notFiscal',
  'type/fiscal',
  'type/passive',
  'status/invoiced',
  'status/notInvoiced',
  'movementCreated/loaded',
  'sendStatus/notResendable',
  'sendStatus/manually',
  'saleId/missing',
  'company/missing',
  'company/noHub',
  'company/hubMismatch',
  'document/incomplete',
]);

/**
 * Dictionary key of the text of a `409` of a write: the one of the first detail the interface
 * knows, the generic text otherwise.
 *
 * @param error The error.
 */
export function conflictKey(error: ApiError): string {
  const detail = error.details.find((item) => CONFLICT_KEYS.has(`${item.field}/${item.issue}`));
  return detail === undefined ? 'DOCUMENTS.ACTION.CONFLICT' : `DOCUMENTS.CONFLICT.${detail.field.toUpperCase()}_${detail.issue.toUpperCase()}`;
}

/** What went wrong in a write of a document, as the dialog shows it. */
export interface ActionFailure {
  /** The message for the user (already translated). */
  readonly message: string;
  /** The document has to be read again: it changed, or the outcome is not known. */
  readonly reread: boolean;
}

/**
 * Turns the failure of a write into a message and says whether the document must be read again.
 * No answer or a server error leave the outcome unknown; `412` and `409` mean the document is not
 * as it was; the others are the central messages.
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function actionFailure(i18n: I18nService, error: unknown): ActionFailure {
  if (error instanceof ApiError) {
    if (error.status === 0 || error.status >= 500) {
      return { message: i18n.t('DOCUMENTS.ACTION.UNCERTAIN'), reread: true };
    }
    if (error.code === 'PRECONDITION_FAILED') {
      return { message: i18n.t('DOCUMENTS.ACTION.STALE'), reread: true };
    }
    if (error.code === 'CONFLICT') {
      return { message: i18n.t(conflictKey(error)), reread: true };
    }
  }
  return { message: failureMessage(i18n, error), reread: false };
}

/**
 * The message of a failed download: a few statuses have their own text, the rest the central one.
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function downloadFailure(i18n: I18nService, error: unknown): string {
  const keys: Readonly<Record<number, string>> = {
    404: 'DOCUMENTS.DOWNLOAD.NOT_FOUND',
    413: 'DOCUMENTS.DOWNLOAD.TOO_LARGE',
    422: 'DOCUMENTS.DOWNLOAD.NOT_BUILDABLE',
    429: 'DOCUMENTS.DOWNLOAD.TOO_MANY',
  };
  if (error instanceof ApiError && Object.hasOwn(keys, error.status)) {
    return i18n.t(keys[error.status]);
  }
  return failureMessage(i18n, error);
}
