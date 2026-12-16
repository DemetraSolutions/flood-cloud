import { object, objectId, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { storeCreditNoteShape } from '../documents/documents.write.schemas.ts';

/**
 * The credit notes of the server of a point of sale (`doc/Store-API.md`, step DOC5): the schemas of the body and of the path.
 *
 * @module
 */

/** The largest body of the creation of a credit note: the invoice, the lines it takes back and a note. */
export const STORE_CREDIT_NOTE_BODY_LIMIT = '64kb';

/**
 * The body of the credit note of an invoice of the point of sale of the key: the `timestampId` of the till (the key of the request: a repetition gives back the credit note the first one made, even days later), the invoice, what of it is taken back
 * (`creditLines`; all of it when absent), and optionally the date, the note, the sectional and whether the goods go back to the warehouse. The company, the point of sale, the customer and the lines are never sent: they come from the key and from the invoice.
 */
// The key is never only dots, as for sales and refunds (`.` and `..` are path segments to every client).
export const createCreditNoteBody = object({ timestampId: string({ min: 1, max: 64, pattern: /^(?!\.+$)[A-Za-z0-9._:-]+$/ }), ...storeCreditNoteShape });

/** The validated body of the creation of a credit note. */
export type CreateCreditNoteBody = Infer<typeof createCreditNoteBody>;

/** The path of the invoice a credit note is made of. */
export const invoiceIdParams = object({ documentId: objectId() });

/** The validated path of the invoice. */
export type InvoiceIdParams = Infer<typeof invoiceIdParams>;
