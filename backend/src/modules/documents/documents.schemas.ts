import type { ObjectId } from 'mongodb';
import { enumOf, integerString, isoDate, object, objectId, optional, refine, string, transform } from '../../shared/validation/schema.ts';
import type { Infer, Schema } from '../../shared/validation/schema.ts';
import { withPeriodRules } from '../sales/sales.schemas.ts';

/** Largest page of the documents table. */
export const DOCUMENTS_MAX_LIMIT = 100;

/** Default page of the documents table. */
export const DOCUMENTS_DEFAULT_LIMIT = 20;

/** The types of document this step reads: the ones the legacy writes in the `documents` collection of a group. */
export const DOCUMENT_TYPES = ['invoice', 'credit-note', 'delivery', 'estimate', 'proforma', 'customer-order', 'order'] as const;

/** A type of document this step reads. */
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** The fiscal types: the ones with an electronic invoice (an XML FatturaPA, a state of sending). */
export const FISCAL_TYPES = ['invoice', 'credit-note'] as const;

/** The types of electronic document (`fattura_elettronica.tipo`) a request may filter the invoices by. */
export const ELECTRONIC_TYPES = ['TD01', 'TD02', 'TD03', 'TD04', 'TD05', 'TD06', 'TD07', 'TD08', 'TD09', 'TD16', 'TD17', 'TD18', 'TD19', 'TD20', 'TD21', 'TD22', 'TD23', 'TD24', 'TD25', 'TD26', 'TD27', 'TD28', 'TD29'] as const;

/** The states of sending a request may filter the fiscal documents by: the ones of the e-invoicing worker (`NormalizedStatus`) and the two of the queue (`queued`, `notQueued`). */
export const SEND_STATUSES = ['notQueued', 'queued', 'takingCharge', 'sent', 'processingError', 'rejected', 'delivered', 'notDelivered', 'deliveryImpossible', 'accepted', 'refused', 'effectiveDate'] as const;

/** Most ids a download of several XML files takes. */
export const ZIP_MAX_IDS = 100;

/** Longest search text. */
const MAX_SEARCH_LENGTH = 100;

/** The filters that only make sense for some types of document: the types they are allowed for. */
const ONLY_FOR: Readonly<Record<string, readonly DocumentType[]>> = Object.freeze({
  documentType: ['invoice'],
  sendStatus: FISCAL_TYPES,
  sendState: FISCAL_TYPES,
  invoiced: ['delivery', 'estimate', 'proforma'],
  orderStatus: ['customer-order'],
  hasCreditNote: ['invoice'],
});

/** An amount written with at most two decimals (`12`, `12.5`, `-0.05`). */
const AMOUNT = /^-?\d{1,12}(\.\d{1,2})?$/;

/** An amount in a query string, as a number. */
const amount = (): Schema<number, false> =>
  transform(
    string({ min: 1, max: 16, pattern: AMOUNT, normalize: false }),
    (text) => Number(text),
    'format',
  );

/** The filters the table and its CSV share. */
const filters = {
  type: enumOf(DOCUMENT_TYPES),
  companyId: optional(objectId()),
  placeId: optional(objectId()),
  userId: optional(objectId()),
  contactId: optional(objectId()),
  q: optional(string({ min: 1, max: MAX_SEARCH_LENGTH, trim: true })),
  prefixSuffix: optional(string({ max: 20, normalize: false })),
  number: optional(integerString({ min: 0, max: 999_999_999 })),
  totalMin: optional(amount()),
  totalMax: optional(amount()),
  from: optional(isoDate()),
  to: optional(isoDate()),
  documentType: optional(enumOf(ELECTRONIC_TYPES)),
  sendStatus: optional(enumOf(SEND_STATUSES)),
  sendState: optional(enumOf(['error'] as const)),
  invoiced: optional(enumOf(['true', 'false'] as const)),
  orderStatus: optional(integerString({ min: 1, max: 12 })),
  hasCreditNote: optional(enumOf(['true'] as const)),
};

/** The fields of a validated query the rules between the filters look at. */
interface Ruled {
  readonly type: DocumentType;
  readonly contactId?: ObjectId;
  readonly from?: Date;
  readonly to?: Date;
}

/** A filter that is not allowed for the type of the request is `notAllowed`: the paths of the ones that are sent for another type. */
const notAllowedForType = (value: Ruled): string[] => Object.entries(ONLY_FOR).flatMap(([name, types]) => ((value as unknown as Record<string, unknown>)[name] !== undefined && !types.includes(value.type) ? [name] : []));

/** The rules between the filters: the period of the sales (required without a customer, at most a year) and the filters of a type only. */
const withRules = <T extends Ruled>(schema: Schema<T, false>): Schema<T, false> => refine(withPeriodRules(schema), notAllowedForType, 'notAllowed');

/** Query of `GET /v1/groups/{groupId}/documents`: the type, the filters and the cursor pagination. Unknown parameters are refused. */
export const documentsQuery = withRules(
  object({
    limit: optional(integerString({ min: 1, max: DOCUMENTS_MAX_LIMIT })),
    cursor: optional(string({ min: 1, max: 100, normalize: false })),
    ...filters,
  }),
);

/** Validated query of the documents table. */
export type DocumentsQuery = Infer<typeof documentsQuery>;

/** Query of `GET /v1/groups/{groupId}/documents.csv`: the same filters, with no pagination (the whole result is exported, up to the limit of the export). */
export const documentsCsvQuery = withRules(object({ ...filters }));

/** Validated query of the CSV export. */
export type DocumentsCsvQuery = Infer<typeof documentsCsvQuery>;

/** The filters both reads share, after validation. */
export type DocumentsFilters = Omit<DocumentsCsvQuery, never>;

/** Path of `GET /v1/groups/{groupId}/documents/{documentId}` and of its `/xml`; the group was already verified by the route. */
export const documentParams = object({ documentId: objectId() }, { allowUnknown: true });

/** Validated path of one document. */
export type DocumentParams = Infer<typeof documentParams>;

/** The ids of a download of several XML files: `ids=<id>,<id>,…`, from 1 to {@link ZIP_MAX_IDS}, each the text of an id (repeats are read once). */
const idList = transform(
  string({ min: 24, max: ZIP_MAX_IDS * 25 - 1, normalize: false }),
  (text) => {
    const parts = text.split(',');
    return parts.every((part) => /^[0-9a-f]{24}$/.test(part)) ? [...new Set(parts)] : undefined;
  },
  'format',
);

/** Query of `GET /v1/groups/{groupId}/documents.zip`. */
export const documentsZipQuery = object({ ids: idList });

/** Validated query of the XML download of several documents. */
export type DocumentsZipQuery = Infer<typeof documentsZipQuery>;
