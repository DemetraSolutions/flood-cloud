import { FieldTree, ValidationError } from '@angular/forms/signals';
import { ApiErrorDetail } from '../../core/api/api.types';
import { ApiError } from '../../core/api/api-error';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { failureMessage, SERVER_ERROR_KIND, waitText } from '../../shared/forms/form-errors';
import { fieldAt } from '../users/users-errors';
import { TRACKED_ISSUES } from './tracking.types';

/** What a failed write tells the page: the text for the user, and whether the movement has to be read again. */
export interface WriteFailure {
  readonly message: string;
  readonly reread: boolean;
}

/** The `409` the warehouse answers, by `field/issue` of the first detail, with the text that explains each. */
const CONFLICTS: Readonly<Record<string, string>> = {
  'origin/notManual': 'WAREHOUSE.ERROR.NOT_MANUAL',
  'canceled/already': 'WAREHOUSE.ERROR.ALREADY_CANCELED',
  'reversal/impossible': 'WAREHOUSE.ERROR.REVERSAL_IMPOSSIBLE',
  'storageId/resetInProgress': 'WAREHOUSE.ERROR.RESET_IN_PROGRESS',
  'storageId/inventoryOpen': 'WAREHOUSE.ERROR.INVENTORY_OPEN',
  'Idempotency-Key/reused': 'WAREHOUSE.ERROR.KEY_REUSED',
};

/**
 * The message of any failure of a write of the warehouse that has no sentence of its own. The writes of the warehouse have
 * a limit of their own (`429` with `Retry-After`): the text says there were too many operations and how long to wait, and
 * the page keeps what the user typed so that the same request can be sent again. Anything else uses the central texts.
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function writeFailureMessage(i18n: I18nService, error: unknown): string {
  if (error instanceof ApiError && error.code === 'RATE_LIMITED') {
    return error.retryAfterSeconds === null
      ? i18n.t('WAREHOUSE.ERROR.RATE_LIMITED')
      : i18n.t('WAREHOUSE.ERROR.RATE_LIMITED_WAIT', { wait: waitText(i18n, error.retryAfterSeconds) });
  }
  return failureMessage(i18n, error);
}

/**
 * The message of a `409`: a known conflict has its own sentence, any other the central one.
 *
 * @param i18n Translation service.
 * @param error The error, a `409`.
 */
export function conflictText(i18n: I18nService, error: ApiError): string {
  const first = error.details[0];
  const key = first === undefined ? undefined : CONFLICTS[`${first.field}/${first.issue}`];
  if (first !== undefined && key === undefined && TRACKED.has(first.issue)) {
    return problemText(i18n, first);
  }
  return key === undefined ? writeFailureMessage(i18n, error) : i18n.t(key);
}

/**
 * Whether a `409` is the state of the lots or of the serial numbers refusing the lines (a lot with too little stock, a
 * serial number already in stock or not there): the reasons name the lines, so they go under them like a `422`.
 *
 * @param error The error.
 */
export function isTrackedConflict(error: ApiError): boolean {
  return error.code === 'CONFLICT' && error.details.length > 0 && error.details.every((detail) => TRACKED.has(detail.issue));
}

/**
 * The failure of the cancellation of a movement. After a `412`, a `409` or an outcome that is not known the page
 * reads the movement again, so that a retry never carries an old version.
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function cancelFailure(i18n: I18nService, error: unknown): WriteFailure {
  if (error instanceof ApiError) {
    if (error.status === 0 || error.status >= 500) {
      return { message: i18n.t('WAREHOUSE.ERROR.UNCERTAIN_CANCEL'), reread: true };
    }
    if (error.code === 'PRECONDITION_FAILED') {
      return { message: i18n.t('WAREHOUSE.ERROR.STALE'), reread: true };
    }
    if (error.code === 'CONFLICT') {
      return { message: conflictText(i18n, error), reread: true };
    }
  }
  return { message: writeFailureMessage(i18n, error), reread: false };
}

/**
 * The failure of a write that creates movements, other than a `422` (which goes on the fields). A retry is safe: it carries
 * the same `Idempotency-Key`, so a movement already written is not written twice.
 *
 * @param i18n Translation service.
 * @param error The caught error.
 */
export function createFailure(i18n: I18nService, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0 || error.status >= 500) {
      return i18n.t('WAREHOUSE.ERROR.UNCERTAIN_CREATE');
    }
    if (error.code === 'CONFLICT') {
      return conflictText(i18n, error);
    }
  }
  return writeFailureMessage(i18n, error);
}

const TRACKED: ReadonlySet<string> = new Set(TRACKED_ISSUES);

/** The reasons of the warehouse writes that have a text of their own; any other uses the common texts of the forms. */
const OWN_ISSUES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(TRACKED_ISSUES.map((issue) => [issue, `WAREHOUSE.LOTS.ERROR.${issue.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}`])),
  invalidStock: 'WAREHOUSE.ERROR.INVALID_STOCK',
  taxMissing: 'WAREHOUSE.ERROR.TAX_MISSING',
  priceMissing: 'WAREHOUSE.ERROR.PRICE_MISSING',
};

/**
 * The message of a reason the server gave for a field.
 *
 * @param i18n Translation service.
 * @param issue The `issue` of an error detail.
 */
export function issueText(i18n: I18nService, issue: string): string {
  return i18n.t(Object.hasOwn(OWN_ISSUES, issue) ? OWN_ISSUES[issue] : issueMessageKey(issue));
}

/**
 * A problem the server found, as a sentence for the list of problems of the form: a line is named by its position, the
 * other fields by their name in the request.
 *
 * @param i18n Translation service.
 * @param detail The detail of the error.
 */
export function problemText(i18n: I18nService, detail: ApiErrorDetail): string {
  const line = /^lines\.(\d+)(?:\.|$)/.exec(detail.field);
  const text = issueText(i18n, detail.issue);
  return line === null
    ? i18n.t('WAREHOUSE.ERROR.PROBLEM_FIELD', { field: detail.field, text })
    : i18n.t('WAREHOUSE.ERROR.PROBLEM_LINE', { position: Number(line[1]) + 1, text });
}

/** What the server refused in a `422`: the errors to put on the fields, and the sentences for what has no field. */
export interface Rejection {
  readonly errors: ValidationError.WithFieldTree[];
  readonly problems: readonly string[];
}

/**
 * Maps the `details` of a `422` onto the fields of a form: the first reason of each field becomes a server error under
 * it (`lines.2.quantity` is the quantity of the third line); what has no field becomes a sentence.
 *
 * @param i18n Translation service.
 * @param error The error, a `422` with details.
 * @param form The form (root field tree).
 */
export function rejection(i18n: I18nService, error: ApiError, form: FieldTree<unknown>): Rejection {
  const errors: ValidationError.WithFieldTree[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const detail of error.details) {
    const path = formField(detail.field);
    // The list of lines has no place to show a message: a lots or serial numbers reason about all of them goes in the list of problems.
    const tree = path === 'lines' && TRACKED.has(detail.issue) ? undefined : fieldAt(form, path);
    if (tree === undefined) {
      problems.push(problemText(i18n, detail));
    } else if (!seen.has(path)) {
      seen.add(path);
      errors.push({ kind: SERVER_ERROR_KIND, fieldTree: tree, message: issueText(i18n, detail.issue) });
    }
  }
  return { errors, problems };
}

/**
 * Where the form has the field the server names: the quantity counted of a correction is the quantity of the line, and the lots and
 * serial numbers of a line (or of the finished product of a production) are one field, `tracked`.
 *
 * @param field The `field` of an error detail.
 */
function formField(field: string): string {
  return field
    .replace(/^(lines\.\d+)\.countedQuantity$/, '$1.quantity')
    .replace(/^(lines\.\d+)\.(?:lots|newLot|newLots|serials|unassignedCounted)(?:\..*)?$/, '$1.tracked')
    .replace(/^(?:lots|newLot|serials)(?:\..*)?$/, 'tracked');
}
