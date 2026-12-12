import { emptyModel } from './editor-model';
import { EDITOR_RULES } from './editor-rules';
import {
  PaymentSuggestion,
  normalizePaymentMethod,
  normalizePaymentTerms,
  suggestPayment,
  withSuggestedPayments,
} from './editor-payment-defaults';

describe('normalizePaymentTerms', () => {
  it.each([
    ['TP02', 'TP02'],
    ['TP-02', 'TP02'],
    ['tp2', 'TP02'],
    [' TP1 ', 'TP01'],
    ['TP03', 'TP03'],
  ])('brings %s to %s', (value, expected) => expect(normalizePaymentTerms(value)).toBe(expected));

  it.each(['TP04', 'TP00', 'MP05', 'x', '', '  ', null, undefined])('refuses %s', (value) => expect(normalizePaymentTerms(value)).toBeNull());
});

describe('normalizePaymentMethod', () => {
  it.each([
    ['MP05', 'MP05'],
    ['MP-5', 'MP05'],
    ['mp5', 'MP05'],
    ['MP23', 'MP23'],
    ['MP10', 'MP10'],
    ['MP1', 'MP01'],
  ])('brings %s to %s', (value, expected) => expect(normalizePaymentMethod(value)).toBe(expected));

  it.each(['MP24', 'MP00', 'TP02', '', null, undefined])('refuses %s', (value) => expect(normalizePaymentMethod(value)).toBeNull());
});

describe('suggestPayment', () => {
  it('starts from the customer, the bank and the total', () => {
    expect(suggestPayment('TP02', 'MP08', 'IT00', 12.5)).toEqual({ conditions: 'TP02', method: 'MP08', iban: 'IT00', amount: '12.5' });
  });

  it('falls back to TP02 and MP05, and to no IBAN', () => {
    expect(suggestPayment(null, undefined, null, 3)).toEqual({ conditions: 'TP02', method: 'MP05', iban: '', amount: '3' });
    expect(suggestPayment('TP99', 'MP99', null, 3)).toMatchObject({ conditions: 'TP02', method: 'MP05' });
  });

  it('starts with no detail when the payment is not complete or there is nothing to pay', () => {
    expect(suggestPayment('TP01', 'MP05', null, 10).amount).toBeNull();
    expect(suggestPayment('TP03', 'MP05', null, 10).amount).toBeNull();
    expect(suggestPayment('TP02', 'MP05', null, 0).amount).toBeNull();
    expect(suggestPayment('TP02', 'MP05', null, null).amount).toBeNull();
  });
});

describe('withSuggestedPayments', () => {
  const base = { ...emptyModel(EDITOR_RULES.invoice!, '2026-12-04', 1), paymentConditions: 'TP01' };
  const suggestion: PaymentSuggestion = { conditions: 'TP02', method: 'MP05', iban: 'IT00', amount: '10' };
  const detail = { key: 7, method: 'MP05', dueDate: '', amount: '10', iban: 'IT00' };

  it('gives a new detail the next key', () => {
    const result = withSuggestedPayments(base, suggestion, () => 99);
    expect(result.paymentConditions).toBe('TP02');
    expect(result.payments).toEqual([{ ...detail, key: 99 }]);
  });

  it('keeps the key of the detail it already has', () => {
    const model = { ...base, payments: [{ ...detail, key: 7, amount: '5' }] };
    const next = vi.fn(() => 99);
    expect(withSuggestedPayments(model, suggestion, next).payments).toEqual([detail]);
    expect(next).not.toHaveBeenCalled();
  });

  it('empties the details when there is no amount', () => {
    const model = { ...base, payments: [detail] };
    const result = withSuggestedPayments(model, { ...suggestion, amount: null, conditions: 'TP01' }, () => 99);
    expect(result.payments).toEqual([]);
    expect(result.paymentConditions).toBe('TP01');
  });

  it('returns the same form when it already has the payments', () => {
    const model = { ...base, paymentConditions: 'TP02', payments: [detail] };
    expect(withSuggestedPayments(model, suggestion, () => 99)).toBe(model);
    const none = { ...base, paymentConditions: 'TP01', payments: [] };
    expect(withSuggestedPayments(none, { ...suggestion, conditions: 'TP01', amount: null }, () => 99)).toBe(none);
  });

  it.each([
    ['method', { method: 'MP01' }],
    ['due date', { dueDate: '2026-12-31' }],
    ['amount', { amount: '1' }],
    ['IBAN', { iban: '' }],
  ])('changes the form when the %s differs', (_name, change) => {
    const model = { ...base, paymentConditions: 'TP02', payments: [{ ...detail, ...change }] };
    expect(withSuggestedPayments(model, suggestion, () => 99)).not.toBe(model);
  });

  it('changes the form when the number of details differs', () => {
    const model = { ...base, paymentConditions: 'TP02', payments: [detail, { ...detail, key: 8 }] };
    expect(withSuggestedPayments(model, suggestion, () => 99).payments).toEqual([detail]);
  });
});
