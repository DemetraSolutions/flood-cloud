import { DocumentKind, DocumentType } from '../documents.types';

/** The sections of the form of a type of document (decision 14 of `doc/Tasks.md` 9-terdecies.2: the form follows the type). */
export interface EditorRules {
  /** The customer (the supplier for a supplier order) is required; a credit note of an invoice has the one of the invoice. */
  readonly contactRequired: boolean;
  /** The electronic document type (`TD01`, `TD02`…) of an invoice. */
  readonly documentType: boolean;
  /** Split payment: invoices and free credit notes. */
  readonly splitPayment: boolean;
  /** The payments: required (and exact) for an invoice, optional for the types that may have them, `null` for the others. */
  readonly payments: 'required' | 'optional' | null;
  /** The transport data (delivery notes and invoices). */
  readonly transport: boolean;
  /** The purchase order (CUP, CIG) of pro forma invoices and invoices. */
  readonly purchaseOrder: boolean;
  /** The state of a customer order. */
  readonly orderStatus: boolean;
  /** The unit of load of a supplier order. */
  readonly loadUnit: boolean;
  /** The warehouse the goods are taken from (`unload`) or put in (`load`), when the group has the warehouse module. */
  readonly warehouse: 'unload' | 'load' | null;
  /** The discount or surcharge on the whole document. */
  readonly adjustment: boolean;
}

const NONE: EditorRules = {
  contactRequired: false,
  documentType: false,
  splitPayment: false,
  payments: null,
  transport: false,
  purchaseOrder: false,
  orderStatus: false,
  loadUnit: false,
  warehouse: null,
  adjustment: true,
};

/** The rules of each type the backoffice writes by hand. */
export const EDITOR_RULES: Readonly<Partial<Record<DocumentType, EditorRules>>> = {
  invoice: { ...NONE, contactRequired: true, documentType: true, splitPayment: true, payments: 'required', transport: true, purchaseOrder: true, warehouse: 'unload' },
  'credit-note': { ...NONE, contactRequired: true, splitPayment: true, payments: 'optional', warehouse: 'load' },
  delivery: { ...NONE, contactRequired: true, transport: true, warehouse: 'unload' },
  estimate: { ...NONE, payments: 'optional' },
  proforma: { ...NONE, payments: 'optional', purchaseOrder: true },
  'customer-order': { ...NONE, payments: 'optional', orderStatus: true },
  order: { ...NONE, loadUnit: true },
};

/**
 * The rules of the form of a type.
 *
 * @param kind The type.
 * @returns The rules, `null` for a type the backoffice does not write by hand (the passive invoices come from an uploaded file).
 */
export function editorRulesOf(kind: DocumentKind): EditorRules | null {
  return EDITOR_RULES[kind.type] ?? null;
}

/** The electronic document types an invoice made by hand may have (the deferred invoice `TD24` comes from delivery notes). */
export const INVOICE_DOCUMENT_TYPES = ['TD01', 'TD02', 'TD03', 'TD06', 'TD24', 'TD25', 'TD26'] as const;

/** The conditions of payment of the electronic invoice (`TP01` to `TP03`). */
export const PAYMENT_CONDITIONS = ['TP01', 'TP02', 'TP03'] as const;

/** The modes of payment of the electronic invoice (`MP01` to `MP23`). */
export const PAYMENT_METHODS = [
  'MP01',
  'MP02',
  'MP03',
  'MP04',
  'MP05',
  'MP06',
  'MP07',
  'MP08',
  'MP09',
  'MP10',
  'MP11',
  'MP12',
  'MP13',
  'MP14',
  'MP15',
  'MP16',
  'MP17',
  'MP18',
  'MP19',
  'MP20',
  'MP21',
  'MP22',
  'MP23',
] as const;

/** Most lines a document has. */
export const MAX_LINES = 500;

/** Most payment details a document has. */
export const MAX_PAYMENTS = 20;
