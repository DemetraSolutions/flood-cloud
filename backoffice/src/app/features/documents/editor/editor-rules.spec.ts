import { DOCUMENT_KINDS, kindOfType } from '../documents.types';
import { EDITOR_RULES, editorRulesOf, MAX_LINES, MAX_PAYMENTS, PAYMENT_METHODS } from './editor-rules';

describe('editorRulesOf', () => {
  it('gives the sections of every type the backoffice writes by hand', () => {
    const written = DOCUMENT_KINDS.filter((kind) => kind.type !== 'passive-invoice');
    expect(written).toHaveLength(7);
    for (const kind of written) {
      expect(editorRulesOf(kind)).toBe(EDITOR_RULES[kind.type]);
    }
  });

  it('requires the payments of an invoice and lets the others have them or not', () => {
    expect(editorRulesOf(kindOfType('invoice')!)?.payments).toBe('required');
    expect(editorRulesOf(kindOfType('estimate')!)?.payments).toBe('optional');
    expect(editorRulesOf(kindOfType('delivery')!)?.payments).toBeNull();
    expect(editorRulesOf(kindOfType('order')!)).toMatchObject({ loadUnit: true, contactRequired: false });
    expect(editorRulesOf(kindOfType('credit-note')!)?.warehouse).toBe('load');
  });

  it('gives nothing for a passive invoice, which comes from an uploaded file', () => {
    expect(editorRulesOf(kindOfType('passive-invoice')!)).toBeNull();
  });

  it('keeps the limits and the modes of payment of the electronic invoice', () => {
    expect(PAYMENT_METHODS).toHaveLength(23);
    expect(MAX_LINES).toBe(500);
    expect(MAX_PAYMENTS).toBe(20);
  });
});
