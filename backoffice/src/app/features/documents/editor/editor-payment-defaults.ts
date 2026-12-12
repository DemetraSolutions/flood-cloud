import { EditorModel } from './editor-model';

/** Condition of payment of a document with nothing said by the customer. */
export const DEFAULT_PAYMENT_CONDITIONS = 'TP02';
/** Mode of payment of a document with nothing said by the customer. */
export const DEFAULT_PAYMENT_METHOD = 'MP05';

const TERMS = /^TP-?0?([1-3])$/;
const METHOD = /^MP-?(0?[1-9]|1\d|2[0-3])$/;

/**
 * A condition of payment as the electronic invoice writes it (`TP01` to `TP03`). The old system
 * also stored forms such as `TP-02` or `tp2`: those are brought to the standard form.
 *
 * @param value What the customer holds.
 * @returns The code, or `null` when it is empty or not a known condition.
 */
export function normalizePaymentTerms(value: string | null | undefined): string | null {
  const match = TERMS.exec((value ?? '').trim().toUpperCase());
  return match === null ? null : `TP0${match[1]}`;
}

/**
 * A mode of payment as the electronic invoice writes it (`MP01` to `MP23`), with the same
 * tolerance as {@link normalizePaymentTerms}.
 *
 * @param value What the customer holds.
 * @returns The code, or `null` when it is empty or not a known mode.
 */
export function normalizePaymentMethod(value: string | null | undefined): string | null {
  const match = METHOD.exec((value ?? '').trim().toUpperCase());
  return match === null ? null : `MP${(match[1] as string).padStart(2, '0')}`;
}

/** What the payments of a new document start from. */
export interface PaymentSuggestion {
  /** Condition of payment of the document. */
  readonly conditions: string;
  /** Mode of payment of a payment detail (also of the ones the user adds). */
  readonly method: string;
  /** IBAN of the default bank of the company, `''` for none. */
  readonly iban: string;
  /** Amount of the single detail the document starts with; `null` when it starts with none. */
  readonly amount: string | null;
}

/**
 * The payments a new document starts from: the condition and the mode of the customer (`TP02` and
 * `MP05` when it has none), the IBAN of the default bank of the company and, with the condition
 * `TP02` and a total to pay, one detail for the whole amount with no due date.
 *
 * @param terms Condition of payment the customer holds.
 * @param method Mode of payment the customer holds.
 * @param iban IBAN of the default bank of the company, `null` for none.
 * @param total What the customer has to pay, `null` while unknown.
 */
export function suggestPayment(
  terms: string | null | undefined,
  method: string | null | undefined,
  iban: string | null,
  total: number | null,
): PaymentSuggestion {
  const conditions = normalizePaymentTerms(terms) ?? DEFAULT_PAYMENT_CONDITIONS;
  return {
    conditions,
    method: normalizePaymentMethod(method) ?? DEFAULT_PAYMENT_METHOD,
    iban: iban ?? '',
    amount: conditions === 'TP02' && total !== null && total > 0 ? String(total) : null,
  };
}

/**
 * The form with the suggested payments. The same form is returned when it already has them (so
 * that nothing changes and no new read starts), and the key of a detail already in the form is
 * kept so that its fields are not drawn again.
 *
 * @param model The form.
 * @param suggestion The payments to start from.
 * @param nextKey Gives the key of a new detail.
 */
export function withSuggestedPayments(
  model: EditorModel,
  suggestion: PaymentSuggestion,
  nextKey: () => number,
): EditorModel {
  const wanted =
    suggestion.amount === null
      ? []
      : [{ method: suggestion.method, dueDate: '', amount: suggestion.amount, iban: suggestion.iban }];
  const same =
    model.paymentConditions === suggestion.conditions &&
    model.payments.length === wanted.length &&
    model.payments.every(
      (payment, at) =>
        payment.method === wanted[at].method &&
        payment.dueDate === wanted[at].dueDate &&
        payment.amount === wanted[at].amount &&
        payment.iban === wanted[at].iban,
    );
  return same
    ? model
    : {
        ...model,
        paymentConditions: suggestion.conditions,
        payments: wanted.map((payment, at) => ({
          key: model.payments[at]?.key ?? nextKey(),
          ...payment,
        })),
      };
}
