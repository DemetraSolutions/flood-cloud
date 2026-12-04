/**
 * Public entry point of the shared FatturaPA package.
 *
 * Every consumer (the e-invoicing worker today, the backend later) imports from this module only, with a relative
 * path that keeps the `.ts` extension (`../../fatturapa/src/index.ts`): Node does not apply native type stripping to
 * files under `node_modules`, so the package is never installed as an npm dependency. Anything not re-exported here
 * is internal and may change without notice.
 *
 * The package turns a queue record into a FatturaPA 1.2.x XML document and checks it before sending: the mapper
 * ({@link mapQueueRecord}), the XML writer ({@link serialize}) and the SdI validator ({@link validateInvoice},
 * {@link checkFileSize}, {@link checkDuplicate}). It has no runtime dependency.
 *
 * @module
 */
export { AMOUNT2_SCALE, AMOUNT8_SCALE, allocateProportionally, priceAfterPercent, taxAmount, taxableAmount } from './invoice/amounts.ts';
export { add, compare, decimal, divide, formatDecimal, fromNumber, isZero, mul, negate, parseDecimal, round, sub, ZERO } from './invoice/decimal.ts';
export type { Decimal } from './invoice/decimal.ts';
export { mapQueueRecord } from './invoice/from-queue.ts';
export type { LinkedInvoice, MappingIssue } from './invoice/from-queue.ts';
export type { InvoiceModel } from './invoice/model.ts';
export { serialize } from './invoice/serialize.ts';
export { ORDINARY_RULES } from './validation/schema-rules.ts';
export type { SimpleTypeRule } from './validation/schema-rules.ts';
export { checkDuplicate, duplicateKeyOf } from './validation/duplicates.ts';
export type { DuplicateLookup } from './validation/duplicates.ts';
export { error, sortIssues, warning } from './validation/issue.ts';
export type { ValidationIssue } from './validation/issue.ts';
export { checkFileSize, validateInvoice } from './validation/validate.ts';
