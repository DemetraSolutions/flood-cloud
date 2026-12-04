/**
 * The limits of the documents the backoffice writes by hand (`doc/Tasks.md` step DOC3): one place for the numbers the schema of the body, the calculation engine and the documentation share.
 *
 * @module
 */

/** Most lines (products and free lines together) a document has. */
export const MAX_DOCUMENT_LINES = 500;

/** Largest quantity of a line. */
export const MAX_LINE_QUANTITY = 1_000_000;

/** Most decimal digits of a quantity (the legacy form rounded the load quantity to six). */
export const QUANTITY_DECIMALS = 6;

/** Largest unit price of a line, net or with tax. */
export const MAX_UNIT_PRICE = 1_000_000;

/** Most decimal digits of a unit price (`PrezzoUnitario` has eight in the FatturaPA schema). */
export const PRICE_DECIMALS = 8;

/** Most decimal digits of the discount of a line. */
export const LINE_DISCOUNT_DECIMALS = 4;

/** Most decimal digits of the discount or surcharge on the whole document (`RateType` of the schema has two). */
export const ADJUSTMENT_DECIMALS = 2;

/** Largest amount (in absolute value) a line total, a summary or a total of a document may have: the eleven integer digits of `Amount2DecimalType`. */
export const MAX_DOCUMENT_AMOUNT = 99_999_999_999;

/** Longest description of a line. */
export const MAX_LINE_NAME_LENGTH = 1000;

/** Longest note of a document (the legacy form allowed 200). */
export const MAX_NOTE_LENGTH = 200;

/** Most payment details of a document. */
export const MAX_PAYMENT_DETAILS = 20;

/** The first and the last year a document may be dated in (a document outside them is a mistake, and the numbering refuses it). */
export const MIN_DOCUMENT_YEAR = 2000;
export const MAX_DOCUMENT_YEAR = 2100;
