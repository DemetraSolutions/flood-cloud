import { ApiErrorDetail } from '../../core/api/api.types';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { writeFailureMessage, conflictText, problemText } from './warehouse-errors';

/** Most problems of a refused order the page lists. */
export const MAX_PROBLEMS = 5;

/** The sentences of the problems of a line the order can have, by `field/issue` of the detail (`lines.N.<field>`), each naming the product. */
const LINE_PROBLEMS: Readonly<Record<string, string>> = {
  'price/taxMissing': 'WAREHOUSE.REORDER.ERROR.TAX_MISSING',
  'price/priceMissing': 'WAREHOUSE.REORDER.ERROR.PRICE_MISSING',
  'productId/notAllowed': 'WAREHOUSE.REORDER.ERROR.NOT_SUPPLIED',
  'productId/incorrect': 'WAREHOUSE.REORDER.ERROR.PRODUCT_GONE',
};

/**
 * A problem of the order as a sentence: a problem of a line the page knows (`lines.N.price` without a tax rate or without a
 * price in the price list, a product the supplier does not supply or that is gone) names the product of that line, any
 * other has the generic sentence of the warehouse (a line by its position).
 */
function problemSentence(i18n: I18nService, detail: ApiErrorDetail, names: readonly string[]): string {
  const line = /^lines\.(\d+)\.(\w+)$/.exec(detail.field);
  const name = line === null ? undefined : names[Number(line[1])];
  const key = line === null ? undefined : LINE_PROBLEMS[`${line[2]}/${detail.issue}`];
  return name === undefined || key === undefined ? problemText(i18n, detail) : i18n.t(key, { name });
}

/**
 * What a failed order of a reorder tells the user: the reasons of a `422` as sentences that name the product (a product
 * the supplier does not supply, a price with no tax rate or no price in the price list, and so on), an outcome that is not
 * known with the advice to retry (the same `Idempotency-Key` keeps the order from being made twice), a `409` explained, and
 * any other failure the central text (with the wait of a `429`).
 *
 * @param i18n Translation service.
 * @param error The caught error.
 * @param names The names of the products of the lines of the request, in the order they were sent (`lines.N` is the N-th).
 * @returns The sentences, at least one.
 */
export function orderFailure(i18n: I18nService, error: unknown, names: readonly string[] = []): readonly string[] {
  if (error instanceof ApiError) {
    if (error.status === 0 || error.status >= 500) {
      return [i18n.t('WAREHOUSE.REORDER.ERROR.UNCERTAIN')];
    }
    if (error.code === 'CONFLICT') {
      return [conflictText(i18n, error)];
    }
    if (error.code === 'VALIDATION_ERROR' && error.details.length > 0) {
      const sentences = error.details.slice(0, MAX_PROBLEMS).map((detail) => problemSentence(i18n, detail, names));
      const more = error.details.length - sentences.length;
      return more > 0 ? [...sentences, i18n.t('WAREHOUSE.REORDER.ERROR.MORE_PROBLEMS', { count: more })] : sentences;
    }
  }
  return [writeFailureMessage(i18n, error)];
}
