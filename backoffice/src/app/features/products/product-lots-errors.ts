import { ApiError } from '../../core/api/api-error';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { failureMessage } from '../../shared/forms/form-errors';

/** The fields of the form of a lot a refusal can land on. */
export type LotField = 'code' | 'expiry' | 'supplierId' | 'barcode';

/** The refusals of the lots of a product that have a message of their own (`error.details[].issue`). */
const ISSUE_TEXTS: Readonly<Record<string, string>> = {
  lotCodeTaken: 'PRODUCT_LOTS.ERROR.CODE_TAKEN',
  barcodeTaken: 'PRODUCT_LOTS.ERROR.BARCODE_TAKEN',
  barcodeGenerationFailed: 'PRODUCT_LOTS.ERROR.BARCODE_GENERATION_FAILED',
  lotHasStock: 'PRODUCT_LOTS.ERROR.HAS_STOCK',
  notLotTracked: 'PRODUCT_LOTS.ERROR.NOT_LOT_TRACKED',
  lotLimitReached: 'PRODUCT_LOTS.ERROR.LIMIT_REACHED',
  lotBarcodeTaken: 'PRODUCT_LOTS.ERROR.LOT_BARCODE_TAKEN',
  trashed: 'PRODUCT_LOTS.ERROR.TRASHED',
};

/** The fields a refusal names, by issue: the message lands on the field and not on the form. */
const ISSUE_FIELDS: Readonly<Record<string, LotField>> = {
  lotCodeTaken: 'code',
  barcodeTaken: 'barcode',
};

/** The text of an expiry the product needs and the lot lacks. */
export const EXPIRY_REQUIRED = 'PRODUCT_LOTS.ERROR.EXPIRY_REQUIRED';

const FIELDS: readonly LotField[] = ['code', 'expiry', 'supplierId', 'barcode'];

/** What a failed write of a lot says to the user. */
export interface LotFailure {
  /** The version of the product is no longer the current one (`412`, or a `409` that says it changed): reading the lots again is the way on. */
  readonly stale: boolean;
  /** The message of the form, `null` when the refusal lands on a field. */
  readonly message: string | null;
  /** The messages of the fields the refusal names. */
  readonly fields: Readonly<Partial<Record<LotField, string>>>;
  /** One line that says it all, for where there are no fields (the form message, or the first field's). */
  readonly summary: string;
}

/**
 * Explains a failed read or write of the lots of a product: the refusals of the server
 * (`lotCodeTaken`, `barcodeTaken`, `barcodeGenerationFailed`, `lotHasStock`, `notLotTracked`,
 * `lotLimitReached`, `lotBarcodeTaken`, a product in the trash) have their own text, the fields of
 * the form (`code`, `expiry`, `supplierId`, `barcode`) get the message of their issue, a `412` asks
 * to read again and everything else uses the central mapping.
 *
 * @param i18n Translation service.
 * @param error What the call threw.
 */
export function lotFailure(i18n: I18nService, error: unknown): LotFailure {
  if (!(error instanceof ApiError)) {
    const message = failureMessage(i18n, error);
    return { stale: false, message, fields: {}, summary: message };
  }
  if (error.code === 'PRECONDITION_FAILED') {
    const message = i18n.t('PRODUCT_LOTS.ERROR.STALE');
    return { stale: true, message, fields: {}, summary: message };
  }
  const fields: Partial<Record<LotField, string>> = {};
  let message: string | null = null;
  for (const { field, issue } of error.details) {
    const text = Object.hasOwn(ISSUE_TEXTS, issue)
      ? i18n.t(ISSUE_TEXTS[issue])
      : field === 'expiry' && issue === 'required'
        ? i18n.t(EXPIRY_REQUIRED)
        : null;
    const target = Object.hasOwn(ISSUE_FIELDS, issue)
      ? ISSUE_FIELDS[issue]
      : FIELDS.find((name) => name === field);
    if (target !== undefined) {
      fields[target] ??= text ?? i18n.t(issueMessageKey(issue));
    } else {
      message ??= text ?? i18n.t(issueMessageKey(issue));
    }
  }
  const shown = error.details.length === 0 ? failureMessage(i18n, error) : message;
  return {
    stale: false,
    message: shown,
    fields,
    summary: shown ?? Object.values(fields)[0],
  };
}
