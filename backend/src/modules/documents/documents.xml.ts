import type { Document } from 'mongodb';
import { checkFileSize, error, mapQueueRecord, serialize, validateInvoice, warning } from '../../../../fatturapa/src/index.ts';
import type { InvoiceModel, LinkedInvoice, MappingIssue, ValidationIssue } from '../../../../fatturapa/src/index.ts';

/**
 * The transmitter (`IdTrasmittente`) written in the preview of the XML when the company has none of its own: Aruba PEC S.p.A., the one the e-invoicing worker writes for the `aruba` hubs (a public company identifier, not a secret). The XML of the preview is
 * the one the worker would build today; the file that is really sent is built by the worker with the transmitter of the provider it sends through.
 */
export const PREVIEW_TRANSMITTER = Object.freeze({ IdPaese: 'IT', IdCodice: '01879020517' });

/** The progressive a view of the electronic invoice uses for a document that will not be queued (see {@link buildInvoice}). */
const PROVISIONAL_PROGRESSIVE = 1;

/** Most anomalies one document reports. */
export const MAX_ISSUES = 200;

/** One anomaly of the format of the electronic invoice of a document: where, which rule, how serious and what to do, never the value found. */
export interface DocumentIssue {
  /** The path of the element in the names of the FatturaPA schema (`FatturaElettronicaBody[0].DatiGenerali.DatiGeneraliDocumento.Data`) or of the record (`records[2].qt`). */
  readonly field: string;
  /** The code of the rule: the one of the SdI (`00400`), `XSD`, `SIZE`, `FISCAL_ID`, `TOTAL`, `TEXT`, `LINKED`, or `MAPPING` for a datum the XML cannot be built without. */
  readonly code: string;
  readonly severity: 'error' | 'warning';
  /** A short sentence in Italian. */
  readonly message: string;
}

/** The result of building the electronic invoice of a document. */
export type BuiltInvoice =
  | {
      readonly ok: true;
      /** The file, serialized even when the validation found errors (a preview: the worker never sends a file with errors). */
      readonly xml: string;
      /** `IT<seller id>_<progressive>.xml`, the name the SdI convention gives. */
      readonly fileName: string;
      /** Errors first, then warnings. */
      readonly issues: readonly DocumentIssue[];
    }
  | {
      readonly ok: false;
      /** The data the XML cannot be built without: every one is an error of `MAPPING`. */
      readonly issues: readonly DocumentIssue[];
      /** The same data as the `field` and `issue` of the `details` of a `422`: `required` for a missing datum, `format` for an invalid one, `notAllowed` for a value that is not handled. */
      readonly problems: readonly { readonly field: string; readonly issue: 'required' | 'format' | 'notAllowed' }[];
    };

const MAPPING_MESSAGES: Readonly<Record<MappingIssue['issue'], string>> = {
  missing: 'Dato obbligatorio mancante',
  invalid: 'Dato non valido',
  unsupported: 'Valore non gestito',
};

/** The reason of a `422` for each kind of problem of the mapping. */
const PROBLEM_ISSUES = { missing: 'required', invalid: 'format', unsupported: 'notAllowed' } as const;

/** An issue of the shared package as the API shows it. */
const issueOf = (issue: ValidationIssue): DocumentIssue => ({ field: issue.path, code: issue.code, severity: issue.severity, message: issue.message });

/** The original invoice of a credit note as the mapper wants it, or `undefined` when it cannot be used (no digits to write as its number). */
function linkedInvoiceOf(original: Document | null): LinkedInvoice | undefined {
  if (original === null) {
    return undefined;
  }
  const number: unknown = original['number'];
  const digits = typeof number === 'number' && Number.isFinite(number) ? String(number) : number;
  if (typeof digits !== 'string' || digits.trim() === '') {
    return undefined;
  }
  const prefixSuffix: unknown = original['prefixSuffix'];
  const date: unknown = original['date'];
  return { number: digits, prefixSuffix: typeof prefixSuffix === 'string' ? prefixSuffix : '', date: date instanceof Date && !Number.isNaN(date.getTime()) ? date : null };
}

/** The identifier of the seller of a model, country included (`IT01234567890`). */
function sellerOf(model: InvoiceModel): string {
  const id = model.versione === 'FSM10' ? model.FatturaElettronicaHeader.CedentePrestatore.IdFiscaleIVA : model.FatturaElettronicaHeader.CedentePrestatore.DatiAnagrafici.IdFiscaleIVA;
  return `${id.IdPaese}${id.IdCodice}`;
}

/** The name of the file of an invoice: `<seller>_<progressive>.xml`, with only the characters a file name is safe with (the progressive, or the id of the document when it has none). */
function fileNameOf(model: InvoiceModel, documentId: string): string {
  const progressive = model.FatturaElettronicaHeader.DatiTrasmissione.ProgressivoInvio.replace(/[^A-Za-z0-9]/g, '');
  return `${sellerOf(model).replace(/[^A-Za-z0-9]/g, '')}_${progressive === '' ? documentId : progressive}.xml`;
}

/**
 * Builds the electronic invoice of a fiscal document of the group, the way the e-invoicing worker would: the document (with its `company` and `counterpart` copies) goes through the shared FatturaPA package (`mapQueueRecord`), then the validator and the writer. A
 * credit note cites the invoice it corrects (`original`), which the caller read from the group database; without it the note has no `DatiFattureCollegate` and a `LINKED` warning says so.
 *
 * Nothing here reads a database or the clock: the day of sending is an input.
 *
 * @param document The stored document, whole.
 * @param original The invoice a credit note corrects, `null` when the document is not a credit note or the original was not found.
 * @param today The day the file would reach the SdI, `YYYY-MM-DD` in the Europe/Rome time zone.
 * @param options `provisionalProgressive`: the document is not queued (it has no progressive of sending and will not get one), so a provisional one is used for the build and the missing progressive is not reported as an anomaly; every other anomaly stays. Only a view (the
 * preview, the detail of a document that is not queued) asks for it: the file that is downloaded or sent never has a made-up progressive.
 * @returns The file and its anomalies, or the data it cannot be built without.
 */
export function buildInvoice(document: Document, original: Document | null, today: string, options: { readonly provisionalProgressive?: boolean } = {}): BuiltInvoice {
  const linkedInvoice = linkedInvoiceOf(original);
  const asksForOriginal = document['fromDocumentId'] !== undefined && document['fromDocumentId'] !== null;
  const sent = document['fattura_elettronica'];
  const sending = typeof sent === 'object' && sent !== null && !Array.isArray(sent) ? (sent as Document) : {};
  const progressive: unknown = sending['progressivo_invio'];
  const provisional = options.provisionalProgressive === true && (progressive === undefined || progressive === null || progressive === '');
  const mapped = mapQueueRecord(provisional ? { ...document, fattura_elettronica: { ...sending, progressivo_invio: PROVISIONAL_PROGRESSIVE } } : document, linkedInvoice === undefined ? { transmitter: PREVIEW_TRANSMITTER } : { transmitter: PREVIEW_TRANSMITTER, linkedInvoice });
  if (!mapped.ok) {
    const found = mapped.issues.slice(0, MAX_ISSUES);
    return { ok: false, issues: found.map((entry) => issueOf(error('MAPPING', entry.path, MAPPING_MESSAGES[entry.issue]))), problems: found.map((entry) => ({ field: entry.path, issue: PROBLEM_ISSUES[entry.issue] })) };
  }
  const { model } = mapped;
  const checked = validateInvoice(model, { sendDate: today, mappingWarnings: mapped.warnings });
  const errors = [...checked.errors];
  const warnings = [...checked.warnings];
  if (asksForOriginal && model.versione !== 'FSM10' && model.FatturaElettronicaBody.DatiGenerali.DatiFattureCollegate === undefined) {
    warnings.push(warning('LINKED', 'FatturaElettronicaBody[0].DatiGenerali.DatiFattureCollegate', 'Fattura originale non trovata: la nota di credito non cita la fattura collegata'));
  }
  const xml = serialize(model);
  const size = checkFileSize(xml);
  if (size !== undefined) {
    // First, so the cap on the anomalies never cuts it off.
    errors.unshift(size);
  }
  return { ok: true, xml, fileName: fileNameOf(model, String(document['_id'])), issues: [...errors, ...warnings].slice(0, MAX_ISSUES).map(issueOf) };
}

/**
 * The day an instant falls on in Italy, `YYYY-MM-DD`: the day the SdI counts a file received at that instant.
 *
 * @param epochMs The instant, in epoch milliseconds.
 */
export function romeDay(epochMs: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(epochMs));
}
